import { APP_SHELL_CACHE_PREFIX, CDN_IMAGES_CACHE_PREFIX, DATA_ASSETS_CACHE_PREFIX, normalizeBaseUrl, OFFLINE_MANIFEST_FILENAME } from '~~/shared/pwa.ts';
import type { IOfflineManifest, ISwInfo, ISwMessageFromWorker, ISwMessageToWorker } from '~~/shared/pwa.ts';

const OFFLINE_STORAGE_KEY = 'lolcalc-pwa-offline';
const UPDATE_CHECK_MIN_INTERVAL_MS = 60_000;
const UPDATE_CHECK_PERIODIC_MS = 30 * 60_000;
const UPDATE_TIMEOUT_MS = 8_000;
const ENABLE_APP_SHELL_TIMEOUT_MS = 60_000;
const DOWNLOAD_CONCURRENCY = 8;

interface IPersistedOfflineState {
	optIn: boolean;
	scope?: 'assets' | 'full';
	buildId?: string;
	assetsId?: string;
	patchVersion?: string;
	downloadedAt?: number;
}

export interface IOfflineDownloadProgress {
	completed: number;
	total: number;
	skipped: number;
	failed: number;
	bytesDownloaded: number;
	phase: 'idle' | 'lolcalcData' | 'externalData' | 'done' | 'cancelled' | 'error';
}

export interface IStorageEstimate {
	usage?: number;
	quota?: number;
}

interface ILaunchParams {
	readonly targetURL?: string;
}

interface ILaunchQueue {
	setConsumer(consumer: (launchParams: ILaunchParams) => void): void;
}

export interface IInitPwaOptions {
	onLaunchNavigate?: (path: string) => void;
}

const isOnline = ref(true);
const isSwSupported = ref(false);
const isDevMode = ref(import.meta.dev);
const isStandalone = ref(false);
const isAppShellEnabled = ref(false);
const updateAvailable = ref(false);
const isUpdating = ref(false);
const updateError = ref<string>();

const activeBuildId = ref<string>();
const activeAssetsId = ref<string>();
const activePatchVersion = ref<string>();
const offlineManifest = shallowRef<IOfflineManifest>();

const offlineOptIn = ref(false);
const offlineDownloadedScope = ref<'assets' | 'full'>();
const offlineDownloadedBuildId = ref<string>();
const offlineDownloadedAssetsId = ref<string>();
const offlineDownloadedPatch = ref<string>();

const isDownloading = ref(false);
/** downloading and caching the game data when offline is opted in */
const isBackgroundRefreshing = ref(false);
const downloadProgress = ref<IOfflineDownloadProgress>({
	completed: 0,
	total: 0,
	skipped: 0,
	failed: 0,
	bytesDownloaded: 0,
	phase: 'idle',
});
const downloadError = ref<string>();
const failedUrls = shallowRef<string[]>([]);

const storageEstimate = ref<IStorageEstimate>({});
const isPersistentStorage = ref(false);

const isOfflineDownloaded = computed(() => offlineOptIn.value && Boolean(offlineDownloadedAssetsId.value || offlineDownloadedBuildId.value));
const isOfflineRefreshPending = computed(() => {
	if (!isOfflineDownloaded.value) {
		return false;
	}
	if (isAppShellEnabled.value) {
		return Boolean(activeBuildId.value) && (offlineDownloadedScope.value !== 'full' || offlineDownloadedBuildId.value !== activeBuildId.value);
	}
	return Boolean(activeAssetsId.value) && offlineDownloadedAssetsId.value !== activeAssetsId.value;
});

let initialized = false;
let baseUrl = '/';
let registration: ServiceWorkerRegistration | undefined;
let activeAbortController: AbortController | undefined;
let activeDownloadPromise: Promise<void> | undefined;
let enableAppShellInFlight: Promise<boolean> | undefined;
let lastUpdateCheckAt = 0;
let userRequestedUpdate = false;
let externalUpdateActivated = false;
let hasReloadedForUpdate = false;
let updateTimeoutId: number | undefined;
let updateIntervalId: number | undefined;

/** sets the normalized base URL before hydration without mutating reactive state. */
export function setPwaBaseUrl(rawBaseUrl: string): void {
	baseUrl = normalizeBaseUrl(rawBaseUrl);
}

function readPersistedOfflineState(): IPersistedOfflineState {
	try {
		const raw = window.localStorage.getItem(OFFLINE_STORAGE_KEY);
		if (!raw) {
			return { optIn: false };
		}
		const parsed = JSON.parse(raw) as Partial<IPersistedOfflineState>;
		return {
			optIn: parsed.optIn === true,
			scope: parsed.scope === 'assets' || parsed.scope === 'full' ? parsed.scope : undefined,
			buildId: typeof parsed.buildId === 'string' ? parsed.buildId : undefined,
			assetsId: typeof parsed.assetsId === 'string' ? parsed.assetsId : undefined,
			patchVersion: typeof parsed.patchVersion === 'string' ? parsed.patchVersion : undefined,
			downloadedAt: typeof parsed.downloadedAt === 'number' ? parsed.downloadedAt : undefined,
		};
	} catch {
		return { optIn: false };
	}
}

function writePersistedOfflineState(state: IPersistedOfflineState): void {
	try {
		window.localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(state));
	} catch {
		/* ignore quota or privacy mode errors */
	}
}

function removePersistedOfflineState(): void {
	try {
		window.localStorage.removeItem(OFFLINE_STORAGE_KEY);
	} catch {
		/* ignore quota or privacy mode errors */
	}
}

export function isStandaloneDisplayMode(): boolean {
	if (typeof window === 'undefined') {
		return false;
	}
	return window.matchMedia('(display-mode: standalone)').matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function updateStandaloneStatus(): void {
	isStandalone.value = isStandaloneDisplayMode();
}

function buildCacheResponseFromBlob(response: Response, blob: Blob): Response {
	const headers = new Headers(response.headers);
	headers.delete('content-encoding');
	headers.set('content-length', blob.size.toString());
	return new Response(blob, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function sendMessageToWorker(worker: ServiceWorker, message: ISwMessageToWorker, timeoutMs = 5_000): Promise<ISwMessageFromWorker | undefined> {
	return new Promise((resolve) => {
		const channel = new MessageChannel();
		let settled = false;

		const timer = window.setTimeout(() => {
			if (!settled) {
				settled = true;
				resolve(undefined);
			}
		}, timeoutMs);

		channel.port1.onmessage = (event) => {
			if (!settled) {
				settled = true;
				window.clearTimeout(timer);
				resolve(event.data as ISwMessageFromWorker);
			}
		};

		try {
			worker.postMessage(message, [channel.port2]);
		} catch {
			if (!settled) {
				settled = true;
				window.clearTimeout(timer);
				resolve(undefined);
			}
		}
	});
}

function watchInstallingWorker(worker: ServiceWorker): void {
	worker.addEventListener('statechange', () => {
		if (worker.state === 'installed' && navigator.serviceWorker.controller && isAppShellEnabled.value) {
			updateAvailable.value = true;
			updateError.value = undefined;
		}
	});
}

async function queryActiveSwInfo(): Promise<ISwInfo | undefined> {
	const controller = navigator.serviceWorker.controller ?? registration?.active;
	if (!controller) {
		return undefined;
	}
	const reply = await sendMessageToWorker(controller, { type: 'GET_INFO' });
	if (reply?.type === 'INFO') {
		activeBuildId.value = reply.info.buildId;
		activePatchVersion.value = reply.info.patchVersion;
		isAppShellEnabled.value = reply.info.appShellEnabled;
		return reply.info;
	}
	return undefined;
}

async function ensureAppShellEnabled(): Promise<boolean> {
	if (!import.meta.client || import.meta.dev || !isStandalone.value) {
		return false;
	}
	if (isAppShellEnabled.value) {
		return true;
	}
	if (enableAppShellInFlight) {
		return enableAppShellInFlight;
	}
	enableAppShellInFlight = (async () => {
		const activeWorker = navigator.serviceWorker.controller ?? registration?.active ?? (await navigator.serviceWorker.ready).active;
		if (!activeWorker) {
			return false;
		}
		const reply = await sendMessageToWorker(activeWorker, { type: 'ENABLE_APP_SHELL' }, ENABLE_APP_SHELL_TIMEOUT_MS);
		if (reply?.type === 'APP_SHELL_ENABLED' && reply.enabled) {
			isAppShellEnabled.value = true;
			await refreshStorageEstimate();
			return true;
		}
		return false;
	})().finally(() => {
		enableAppShellInFlight = undefined;
	});
	return enableAppShellInFlight;
}

async function checkForUpdate(force = false): Promise<void> {
	if (!registration || !navigator.onLine) {
		return;
	}
	const now = Date.now();
	if (!force && now - lastUpdateCheckAt < UPDATE_CHECK_MIN_INTERVAL_MS) {
		return;
	}
	lastUpdateCheckAt = now;
	try {
		await registration.update();
		if (isAppShellEnabled.value && registration.waiting) {
			updateAvailable.value = true;
		}
	} catch {
		/* ignore transient network errors during update checks */
	}
}

async function loadOfflineManifest(): Promise<IOfflineManifest | undefined> {
	if (!import.meta.client || import.meta.dev) {
		return undefined;
	}
	try {
		const response = await fetch(`${baseUrl}${OFFLINE_MANIFEST_FILENAME}`);
		if (!response.ok) {
			return undefined;
		}
		const manifest = (await response.json()) as IOfflineManifest;
		offlineManifest.value = manifest;
		activeAssetsId.value = manifest.assetsId;
		if (!activeBuildId.value) {
			activeBuildId.value = manifest.buildId;
		}
		if (!activePatchVersion.value) {
			activePatchVersion.value = manifest.patchVersion;
		}
		return manifest;
	} catch {
		return undefined;
	}
}

async function refreshStorageEstimate(): Promise<void> {
	if (!import.meta.client || !('storage' in navigator)) {
		return;
	}
	try {
		if (typeof navigator.storage.estimate === 'function') {
			const estimate = await navigator.storage.estimate();
			storageEstimate.value = {
				usage: estimate.usage,
				quota: estimate.quota,
			};
		}
		if (typeof navigator.storage.persisted === 'function') {
			isPersistentStorage.value = await navigator.storage.persisted();
		}
	} catch {
		/* ignore storage API errors */
	}
}

async function clearCachesDirectly(manifest: IOfflineManifest | undefined, targetBuildId: string | undefined, keepAppShell: boolean): Promise<void> {
	if (!('caches' in window)) {
		return;
	}
	const keys = await caches.keys();
	const coreShellSet = new Set<string>(manifest?.coreShell ?? []);
	const coreDefaultAssetsSet = new Set<string>(manifest?.coreDefaultAssets ?? []);
	const targetAppShellCache = targetBuildId ? `${APP_SHELL_CACHE_PREFIX}${targetBuildId}` : undefined;
	const targetDataAssetsCache = manifest?.patchVersion ? `${DATA_ASSETS_CACHE_PREFIX}${manifest.patchVersion}` : undefined;
	const deletions: Promise<unknown>[] = [];

	for (const key of keys) {
		if (key.startsWith(CDN_IMAGES_CACHE_PREFIX)) {
			deletions.push(caches.delete(key));
		} else if (!keepAppShell) {
			if (key.startsWith(DATA_ASSETS_CACHE_PREFIX) || key.startsWith(APP_SHELL_CACHE_PREFIX)) {
				deletions.push(caches.delete(key));
			}
		} else if (key.startsWith(DATA_ASSETS_CACHE_PREFIX)) {
			if (targetDataAssetsCache && key !== targetDataAssetsCache) {
				deletions.push(caches.delete(key));
			} else if (coreDefaultAssetsSet.size === 0) {
				deletions.push(caches.delete(key));
			} else {
				const cache = await caches.open(key);
				const requests = await cache.keys();
				for (const req of requests) {
					if (!coreDefaultAssetsSet.has(new URL(req.url).pathname)) {
						deletions.push(cache.delete(req));
					}
				}
			}
		} else if (key.startsWith(APP_SHELL_CACHE_PREFIX)) {
			if (targetAppShellCache && key !== targetAppShellCache) {
				deletions.push(caches.delete(key));
			} else if (coreShellSet.size === 0) {
				deletions.push(caches.delete(key));
			} else {
				const cache = await caches.open(key);
				const requests = await cache.keys();
				for (const req of requests) {
					if (!coreShellSet.has(new URL(req.url).pathname)) {
						deletions.push(cache.delete(req));
					}
				}
			}
		}
	}

	await Promise.all(deletions);
}

async function maybeAutoRefreshOfflineBundle(): Promise<void> {
	if (!import.meta.client || import.meta.dev || !navigator.onLine || !offlineOptIn.value || isDownloading.value || updateAvailable.value) {
		return;
	}
	const manifest = offlineManifest.value ?? (await loadOfflineManifest());
	if (!manifest) {
		return;
	}
	const needsRefresh = isAppShellEnabled.value ? offlineDownloadedScope.value !== 'full' || offlineDownloadedBuildId.value !== manifest.buildId : offlineDownloadedAssetsId.value !== manifest.assetsId;
	if (needsRefresh) {
		await downloadOfflineBundle({ background: true });
	}
}

/** triggers activation of the waiting service worker and reloads once it takes control. */
function applyUpdate(): void {
	if (!import.meta.client || isUpdating.value) {
		return;
	}

	if (!registration?.waiting) {
		if (externalUpdateActivated && !hasReloadedForUpdate) {
			isUpdating.value = true;
			hasReloadedForUpdate = true;
			window.location.reload();
		}
		return;
	}

	isUpdating.value = true;
	updateError.value = undefined;
	userRequestedUpdate = true;

	if (updateTimeoutId !== undefined) {
		window.clearTimeout(updateTimeoutId);
	}
	updateTimeoutId = window.setTimeout(() => {
		if (!hasReloadedForUpdate) {
			isUpdating.value = false;
			userRequestedUpdate = false;
			updateError.value = 'Update timed out. Close other lolcalc tabs or reload the page manually';
		}
	}, UPDATE_TIMEOUT_MS);

	const message: ISwMessageToWorker = { type: 'SKIP_WAITING' };
	registration.waiting.postMessage(message);
}

/** downloads default game assets, external CDN icons, and (when installed PWA shell caching is enabled) app-shell/logic assets. */
async function downloadOfflineBundle(options?: { background?: boolean }): Promise<void> {
	if (!import.meta.client || import.meta.dev || isDownloading.value) {
		return;
	}
	if (!('caches' in window)) {
		downloadError.value = 'cache storage is not available';
		return;
	}

	const isBackground = options?.background === true;
	isDownloading.value = true;
	isBackgroundRefreshing.value = isBackground;
	downloadError.value = undefined;
	failedUrls.value = [];

	const abortController = new AbortController();
	activeAbortController = abortController;

	offlineOptIn.value = true;
	writePersistedOfflineState({
		optIn: true,
		scope: offlineDownloadedScope.value,
		buildId: offlineDownloadedBuildId.value,
		assetsId: offlineDownloadedAssetsId.value,
		patchVersion: offlineDownloadedPatch.value,
	});

	if (!isBackground && navigator.storage?.persist) {
		navigator.storage
			.persist()
			.then((persisted) => {
				isPersistentStorage.value = persisted;
			})
			.catch(() => {
				/* ignore persist denial */
			});
	}

	const run = (async () => {
		try {
			if (isStandalone.value && !isAppShellEnabled.value) {
				await ensureAppShellEnabled();
			}

			const manifest = await loadOfflineManifest();
			if (!manifest) {
				throw new Error('Could not load offline-manifest.json.');
			}

			const includeAppShell = isAppShellEnabled.value;
			const dataAssetsCache = await caches.open(`${DATA_ASSETS_CACHE_PREFIX}${manifest.patchVersion}`);
			const cdnCache = await caches.open(`${CDN_IMAGES_CACHE_PREFIX}${manifest.patchVersion}`);
			const appShellCache = includeAppShell ? await caches.open(`${APP_SHELL_CACHE_PREFIX}${manifest.buildId}`) : undefined;

			const [existingDataReqs, existingCdnReqs, existingLocalReqs] = await Promise.all([dataAssetsCache.keys(), cdnCache.keys(), appShellCache ? appShellCache.keys() : Promise.resolve([])]);
			const existingDataPaths = new Set<string>(existingDataReqs.map((req) => new URL(req.url).pathname));
			const existingCdnUrls = new Set<string>(existingCdnReqs.map((req) => req.url));
			const existingLocalPaths = new Set<string>(existingLocalReqs.map((req) => new URL(req.url).pathname));

			const defaultAssets = manifest.defaultAssets;
			const appShellUrls = includeAppShell ? [...manifest.coreShell, ...manifest.localLogicAssets] : [];

			const missingDefaultAssets = defaultAssets.filter((url) => !existingDataPaths.has(url));
			const missingAppShell = appShellUrls.filter((url) => !existingLocalPaths.has(url));
			const missingCdn = manifest.cdnImages.filter((url) => !existingCdnUrls.has(url));

			const skipped = defaultAssets.length - missingDefaultAssets.length + (appShellUrls.length - missingAppShell.length) + (manifest.cdnImages.length - missingCdn.length);
			const total = defaultAssets.length + appShellUrls.length + manifest.cdnImages.length;

			let completed = skipped;
			let failed = 0;
			let bytesDownloaded = 0;
			const failures: string[] = [];

			downloadProgress.value = {
				completed,
				total,
				skipped,
				failed,
				bytesDownloaded,
				phase: missingDefaultAssets.length > 0 || missingAppShell.length > 0 ? 'lolcalcData' : missingCdn.length > 0 ? 'externalData' : 'done',
			};

			async function runPool(queue: string[], targetCache: Cache, phase: 'lolcalcData' | 'externalData'): Promise<void> {
				if (!queue.length || abortController.signal.aborted) {
					return;
				}
				downloadProgress.value = { ...downloadProgress.value, phase };
				let nextIndex = 0;

				async function worker(): Promise<void> {
					while (nextIndex < queue.length && !abortController.signal.aborted) {
						const url = queue[nextIndex]!;
						nextIndex += 1;

						try {
							const response =
								phase === 'externalData'
									? await fetch(new Request(url, { mode: 'cors', credentials: 'omit', signal: abortController.signal }))
									: await fetch(url, {
											cache: url.includes('/_nuxt/') ? 'default' : 'reload',
											credentials: 'same-origin',
											signal: abortController.signal,
										});

							if (!response.ok || response.status !== 200 || (phase === 'externalData' && response.type === 'opaque')) {
								throw new Error(`HTTP ${response.status}`);
							}

							const blob = await response.blob();
							if (abortController.signal.aborted) {
								return;
							}

							const cacheResponse = buildCacheResponseFromBlob(response, blob);
							await targetCache.put(url, cacheResponse);
							bytesDownloaded += blob.size;
						} catch {
							if (abortController.signal.aborted) {
								return;
							}
							failed += 1;
							failures.push(url);
						}

						completed += 1;
						downloadProgress.value = {
							completed,
							total,
							skipped,
							failed,
							bytesDownloaded,
							phase,
						};
					}
				}

				const workerCount = Math.min(DOWNLOAD_CONCURRENCY, queue.length);
				await Promise.all(Array.from({ length: workerCount }, () => worker()));
			}

			await runPool(missingDefaultAssets, dataAssetsCache, 'lolcalcData');
			if (appShellCache) {
				await runPool(missingAppShell, appShellCache, 'lolcalcData');
			}
			await runPool(missingCdn, cdnCache, 'externalData');

			if (abortController.signal.aborted) {
				if (!offlineDownloadedAssetsId.value && !offlineDownloadedBuildId.value) {
					offlineOptIn.value = false;
					removePersistedOfflineState();
				}
				downloadProgress.value = {
					completed,
					total,
					skipped,
					failed,
					bytesDownloaded,
					phase: 'cancelled',
				};
				return;
			}

			failedUrls.value = failures;
			if (failed === 0) {
				const scope: 'assets' | 'full' = includeAppShell ? 'full' : 'assets';
				offlineDownloadedScope.value = scope;
				offlineDownloadedBuildId.value = manifest.buildId;
				offlineDownloadedAssetsId.value = manifest.assetsId;
				offlineDownloadedPatch.value = manifest.patchVersion;
				writePersistedOfflineState({
					optIn: true,
					scope,
					buildId: manifest.buildId,
					assetsId: manifest.assetsId,
					patchVersion: manifest.patchVersion,
					downloadedAt: Date.now(),
				});
				downloadProgress.value = {
					completed,
					total,
					skipped,
					failed: 0,
					bytesDownloaded,
					phase: 'done',
				};
			} else {
				downloadError.value = `${failed} ${failed === 1 ? 'file' : 'files'} failed to download`;
				downloadProgress.value = {
					completed,
					total,
					skipped,
					failed,
					bytesDownloaded,
					phase: 'error',
				};
			}
		} catch (error) {
			if (!abortController.signal.aborted) {
				downloadError.value = error instanceof Error ? error.message : 'offline download failed';
				downloadProgress.value = {
					...downloadProgress.value,
					phase: 'error',
				};
			} else if (!offlineDownloadedAssetsId.value && !offlineDownloadedBuildId.value) {
				offlineOptIn.value = false;
				removePersistedOfflineState();
			}
		} finally {
			activeAbortController = undefined;
			activeDownloadPromise = undefined;
			isDownloading.value = false;
			isBackgroundRefreshing.value = false;
			await refreshStorageEstimate();
		}
	})();

	activeDownloadPromise = run;
	await run;
}

/** aborts an in-progress offline bundle download. */
function cancelDownload(): void {
	activeAbortController?.abort();
}

/** removes cached offline bundle assets and CDN images while keeping the core app shell available. */
async function clearOfflineData(): Promise<void> {
	if (!import.meta.client) {
		return;
	}
	cancelDownload();
	if (activeDownloadPromise) {
		await activeDownloadPromise.catch(() => undefined);
	}
	offlineOptIn.value = false;
	offlineDownloadedScope.value = undefined;
	offlineDownloadedBuildId.value = undefined;
	offlineDownloadedAssetsId.value = undefined;
	offlineDownloadedPatch.value = undefined;
	downloadError.value = undefined;
	failedUrls.value = [];
	downloadProgress.value = {
		completed: 0,
		total: 0,
		skipped: 0,
		failed: 0,
		bytesDownloaded: 0,
		phase: 'idle',
	};
	removePersistedOfflineState();

	const activeWorker = navigator.serviceWorker?.controller ?? registration?.active;
	if (activeWorker) {
		const reply = await sendMessageToWorker(activeWorker, { type: 'CLEAR_CACHES', scope: 'offline-bundle' });
		if (reply?.type !== 'CACHES_CLEARED') {
			await clearCachesDirectly(offlineManifest.value, activeBuildId.value, isAppShellEnabled.value);
		}
	} else {
		await clearCachesDirectly(offlineManifest.value, activeBuildId.value, isAppShellEnabled.value);
	}

	await refreshStorageEstimate();
}

/** uses native Web Share on touch devices when supported, falling back to clipboard copy. */
async function shareOrCopy(url: string, title: string): Promise<'shared' | 'aborted' | 'copied' | 'failed'> {
	const isTouchDevice = !window.matchMedia('(hover: hover) and (pointer: fine)').matches;
	if (isTouchDevice && typeof navigator.share === 'function') {
		try {
			await navigator.share({ url, title });
			return 'shared';
		} catch (error) {
			if ((error instanceof DOMException || error instanceof Error) && error.name === 'AbortError') {
				return 'aborted';
			}
			/* fall back to clipboard if share is unavailable or fails */
		}
	}
	try {
		if (typeof navigator.clipboard?.writeText !== 'function') {
			return 'failed';
		}
		await navigator.clipboard.writeText(url);
		return 'copied';
	} catch {
		return 'failed';
	}
}

/** handles PWA launch_handler URLs when focus-existing focuses an already-open window. */
function setupLaunchQueueConsumer(onLaunchNavigate?: (path: string) => void): void {
	const launchQueue = (window as Window & { launchQueue?: ILaunchQueue }).launchQueue;
	if (!launchQueue || typeof launchQueue.setConsumer !== 'function') {
		return;
	}

	launchQueue.setConsumer((launchParams) => {
		if (!launchParams.targetURL) {
			return;
		}

		let targetUrl: URL;
		try {
			targetUrl = new URL(launchParams.targetURL);
		} catch {
			return;
		}

		if (targetUrl.origin !== window.location.origin) {
			return;
		}

		const baseNoSlash = baseUrl === '/' ? '' : baseUrl.slice(0, -1);
		const inScope = baseUrl === '/' || targetUrl.pathname === baseNoSlash || targetUrl.pathname.startsWith(baseUrl);
		if (!inScope) {
			return;
		}

		const relativePath = targetUrl.pathname === baseNoSlash ? '/' : targetUrl.pathname.startsWith(baseUrl) ? `/${targetUrl.pathname.slice(baseUrl.length)}` : targetUrl.pathname;

		/* bare app icon launch: focus existing window without disturbing the current page or build. */
		if ((relativePath === '/' || relativePath === '/index.html') && !targetUrl.search && !targetUrl.hash) {
			return;
		}

		if (targetUrl.href === window.location.href) {
			return;
		}

		/* shared build (?v=) links hydrate on initial mount, so do a clean navigation. */
		if (targetUrl.searchParams.has('v')) {
			window.location.assign(targetUrl.href);
			return;
		}

		if (onLaunchNavigate) {
			onLaunchNavigate(`${relativePath}${targetUrl.search}${targetUrl.hash}`);
		} else {
			window.location.assign(targetUrl.href);
		}
	});
}

/** initializes browser listeners, service worker registration, update checks, and offline auto-refresh. */
export function initPwa(options?: IInitPwaOptions): void {
	if (!import.meta.client || initialized) {
		return;
	}
	initialized = true;

	baseUrl = normalizeBaseUrl(useRuntimeConfig().app.baseURL);
	isOnline.value = navigator.onLine;
	isSwSupported.value = 'serviceWorker' in navigator;

	const persisted = readPersistedOfflineState();
	offlineOptIn.value = persisted.optIn;
	offlineDownloadedScope.value = persisted.scope;
	offlineDownloadedBuildId.value = persisted.buildId;
	offlineDownloadedAssetsId.value = persisted.assetsId;
	offlineDownloadedPatch.value = persisted.patchVersion;

	updateStandaloneStatus();
	const standaloneMedia = window.matchMedia('(display-mode: standalone)');
	standaloneMedia.addEventListener('change', () => {
		updateStandaloneStatus();
		if (!import.meta.dev && isStandalone.value && !isAppShellEnabled.value) {
			ensureAppShellEnabled().then(() => maybeAutoRefreshOfflineBundle());
		}
	});

	window.addEventListener('online', () => {
		isOnline.value = true;
		if (!import.meta.dev) {
			if (isStandalone.value && !isAppShellEnabled.value) {
				ensureAppShellEnabled().then(() => maybeAutoRefreshOfflineBundle());
			}
			checkForUpdate();
			maybeAutoRefreshOfflineBundle();
		}
	});
	window.addEventListener('offline', () => {
		isOnline.value = false;
	});

	setupLaunchQueueConsumer(options?.onLaunchNavigate);

	refreshStorageEstimate();

	if (!('serviceWorker' in navigator)) {
		return;
	}

	if (import.meta.dev) {
		navigator.serviceWorker
			.register(`${baseUrl}sw.js`, { scope: baseUrl, updateViaCache: 'none' })
			.then((reg) => {
				registration = reg;
				refreshStorageEstimate();
			})
			.catch((error) => {
				isSwSupported.value = false;
				console.warn('[pwa] dev service worker registration failed', error);
			});
		return;
	}

	navigator.serviceWorker.addEventListener('controllerchange', () => {
		if (userRequestedUpdate && !hasReloadedForUpdate) {
			hasReloadedForUpdate = true;
			if (updateTimeoutId !== undefined) {
				window.clearTimeout(updateTimeoutId);
			}
			window.location.reload();
			return;
		}
		if (isAppShellEnabled.value && updateAvailable.value) {
			externalUpdateActivated = true;
			return;
		}
		updateAvailable.value = false;
		Promise.all([queryActiveSwInfo(), loadOfflineManifest()]).then(() => maybeAutoRefreshOfflineBundle());
	});

	window.addEventListener('focus', () => {
		checkForUpdate();
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) {
			checkForUpdate();
		}
	});
	if (updateIntervalId === undefined) {
		updateIntervalId = window.setInterval(() => {
			checkForUpdate();
		}, UPDATE_CHECK_PERIODIC_MS);
	}

	navigator.serviceWorker
		.register(`${baseUrl}sw.js`, { scope: baseUrl, updateViaCache: 'none' })
		.then(async (reg) => {
			registration = reg;
			if (reg.installing) {
				watchInstallingWorker(reg.installing);
			}
			reg.addEventListener('updatefound', () => {
				if (reg.installing) {
					watchInstallingWorker(reg.installing);
				}
			});

			await navigator.serviceWorker.ready;
			await Promise.all([queryActiveSwInfo(), loadOfflineManifest()]);
			if (isAppShellEnabled.value && reg.waiting) {
				updateAvailable.value = true;
			}
			if (isStandalone.value && !isAppShellEnabled.value) {
				await ensureAppShellEnabled();
			}
			await maybeAutoRefreshOfflineBundle();
		})
		.catch((error) => {
			isSwSupported.value = false;
			console.warn('[pwa] service worker registration failed', error);
		});
}

export function usePwa() {
	return {
		isOnline,
		isSwSupported,
		isDevMode,
		isStandalone,
		isAppShellEnabled,
		updateAvailable,
		isUpdating,
		updateError,
		activeBuildId,
		activeAssetsId,
		activePatchVersion,
		offlineManifest,
		offlineOptIn,
		isOfflineDownloaded,
		offlineDownloadedPatch,
		offlineDownloadedBuildId,
		isOfflineRefreshPending,
		isDownloading,
		isBackgroundRefreshing,
		downloadProgress,
		downloadError,
		failedUrls,
		storageEstimate,
		isPersistentStorage,
		checkForUpdate,
		applyUpdate,
		loadOfflineManifest,
		refreshStorageEstimate,
		downloadOfflineBundle,
		cancelDownload,
		clearOfflineData,
		shareOrCopy,
	};
}
