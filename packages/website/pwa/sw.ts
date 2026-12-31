import { APP_SHELL_CACHE_PREFIX, CDN_IMAGES_CACHE_PREFIX, DATA_ASSETS_CACHE_PREFIX, isCacheableCdnUrl, isLegacyOrAppCache, isValidImagePathname, PWA_APP_SHELL_STATE_KEY, PWA_STATE_CACHE_NAME } from '../shared/pwa.ts';
import type { ISwInfo, ISwMessageFromWorker, ISwMessageToWorker } from '../shared/pwa.ts';

declare const self: ServiceWorkerGlobalScope;
declare const __PWA_DEV__: boolean;
declare const __PWA_BUILD_ID__: string;
declare const __PWA_APP_VERSION__: string;
declare const __PWA_PATCH_VERSION__: string;
declare const __PWA_BASE_URL__: string;
declare const __PWA_CORE_SHELL_URLS__: readonly string[];
declare const __PWA_CORE_DEFAULT_ASSET_URLS__: readonly string[];
declare const __PWA_DEFAULT_ASSET_URLS__: readonly string[];

const APP_SHELL_CACHE = `${APP_SHELL_CACHE_PREFIX}${__PWA_BUILD_ID__}`;
const DATA_ASSETS_CACHE = `${DATA_ASSETS_CACHE_PREFIX}${__PWA_PATCH_VERSION__}`;
const CDN_IMAGES_CACHE = `${CDN_IMAGES_CACHE_PREFIX}${__PWA_PATCH_VERSION__}`;
const APP_SHELL_STATE_URL = `${__PWA_BASE_URL__}${PWA_APP_SHELL_STATE_KEY}`;
const CORE_SHELL_SET = new Set<string>(__PWA_CORE_SHELL_URLS__);
const CORE_DEFAULT_ASSETS_SET = new Set<string>(__PWA_CORE_DEFAULT_ASSET_URLS__);
const DEFAULT_ASSETS_SET = new Set<string>(__PWA_DEFAULT_ASSET_URLS__);
const PRECACHE_CONCURRENCY = 8;

let appShellEnabled: boolean | undefined = __PWA_DEV__ ? false : undefined;
let appShellStatePromise: Promise<boolean> | undefined;
let enableAppShellPromise: Promise<boolean> | undefined;

/** reads whether installed-PWA app-shell caching is enabled from persistent cache storage. */
function isAppShellEnabled(): Promise<boolean> {
	if (__PWA_DEV__) {
		return Promise.resolve(false);
	}
	if (appShellEnabled !== undefined) {
		return Promise.resolve(appShellEnabled);
	}
	if (!appShellStatePromise) {
		appShellStatePromise = (async () => {
			try {
				const stateCache = await caches.open(PWA_STATE_CACHE_NAME);
				const enabled = Boolean(await stateCache.match(APP_SHELL_STATE_URL));
				appShellEnabled = enabled;
				return enabled;
			} catch {
				appShellStatePromise = undefined;
				return false;
			}
		})();
	}
	return appShellStatePromise;
}

if (!__PWA_DEV__) {
	isAppShellEnabled();
}

/** removes the redirected flag from responses so cached navigations work reliably offline. */
function stripRedirect(response: Response): Response {
	if (!response.redirected) {
		return response;
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers: response.headers,
	});
}

/** resolves an in-scope navigation pathname to its canonical precached HTML key. */
function resolveNavigationCacheUrl(pathname: string): string {
	const baseNoSlash = __PWA_BASE_URL__ === '/' ? '' : __PWA_BASE_URL__.slice(0, -1);
	const withoutBase = pathname === baseNoSlash ? '' : pathname.startsWith(__PWA_BASE_URL__) ? pathname.slice(__PWA_BASE_URL__.length) : pathname.replace(/^\/+/, '');
	const trimmed = withoutBase.replace(/^\/+|\/+$/g, '');
	if (!trimmed || trimmed === 'index.html') {
		return `${__PWA_BASE_URL__}index.html`;
	}
	if (trimmed.endsWith('.html')) {
		return `${__PWA_BASE_URL__}${trimmed}`;
	}
	return `${__PWA_BASE_URL__}${trimmed}/index.html`;
}

/** returns true when a pathname falls inside this app's configured baseURL scope. */
function isInScopePathname(pathname: string): boolean {
	if (__PWA_BASE_URL__ === '/') {
		return true;
	}
	return pathname === __PWA_BASE_URL__.slice(0, -1) || pathname.startsWith(__PWA_BASE_URL__);
}

/** slices a cached 200 response into a 206 Partial Content response for offline video playback. */
async function createRangeResponse(cachedResponse: Response, rangeHeader: string): Promise<Response> {
	const buffer = await cachedResponse.arrayBuffer();
	const total = buffer.byteLength;
	const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
	if (!match) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		});
	}

	const startRaw = match[1];
	const endRaw = match[2];
	if (!startRaw && !endRaw) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		});
	}
	let start: number;
	let end: number;

	if (!startRaw && endRaw) {
		const suffixLength = Number.parseInt(endRaw, 10);
		if (Number.isNaN(suffixLength) || suffixLength <= 0) {
			return new Response(null, {
				status: 416,
				headers: { 'Content-Range': `bytes */${total}` },
			});
		}
		start = Math.max(0, total - suffixLength);
		end = total - 1;
	} else {
		start = startRaw ? Number.parseInt(startRaw, 10) : 0;
		end = endRaw ? Number.parseInt(endRaw, 10) : total - 1;
	}

	if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || end < start) {
		return new Response(null, {
			status: 416,
			headers: { 'Content-Range': `bytes */${total}` },
		});
	}

	const clampedEnd = Math.min(end, total - 1);
	const slice = buffer.slice(start, clampedEnd + 1);
	const headers = new Headers(cachedResponse.headers);
	headers.delete('content-encoding');
	headers.set('Accept-Ranges', 'bytes');
	headers.set('Content-Range', `bytes ${start}-${clampedEnd}/${total}`);
	headers.set('Content-Length', slice.byteLength.toString());

	return new Response(slice, {
		status: 206,
		statusText: 'Partial Content',
		headers,
	});
}

/** precaches core app-shell URLs and core default assets with bounded concurrency, failing if any file fails. */
async function precacheCoreShell(): Promise<void> {
	const [appShellCache, dataAssetsCache] = await Promise.all([caches.open(APP_SHELL_CACHE), caches.open(DATA_ASSETS_CACHE)]);
	const queue: Array<{ cache: Cache; url: string }> = [...__PWA_CORE_SHELL_URLS__.map((url) => ({ cache: appShellCache, url })), ...__PWA_CORE_DEFAULT_ASSET_URLS__.map((url) => ({ cache: dataAssetsCache, url }))];
	let nextIndex = 0;

	async function worker(): Promise<void> {
		while (nextIndex < queue.length) {
			const entry = queue[nextIndex]!;
			nextIndex += 1;

			const existing = await entry.cache.match(entry.url);
			if (existing) {
				continue;
			}

			const response = await fetch(entry.url, {
				cache: entry.url.includes('/_nuxt/') ? 'default' : 'reload',
			});
			if (!response.ok) {
				throw new Error(`Failed to precache ${entry.url}: HTTP ${response.status}`);
			}
			await entry.cache.put(entry.url, stripRedirect(response));
		}
	}

	const workerCount = Math.min(PRECACHE_CONCURRENCY, queue.length);
	await Promise.all(Array.from({ length: workerCount }, () => worker()));
}

/** precaches the core shell and persists app-shell caching enablement only after precache succeeds. */
function enableAppShell(): Promise<boolean> {
	if (__PWA_DEV__) {
		return Promise.resolve(false);
	}
	if (enableAppShellPromise) {
		return enableAppShellPromise;
	}
	enableAppShellPromise = (async () => {
		await precacheCoreShell();
		if (appShellEnabled !== true) {
			const stateCache = await caches.open(PWA_STATE_CACHE_NAME);
			await stateCache.put(APP_SHELL_STATE_URL, new Response('1'));
			appShellEnabled = true;
			appShellStatePromise = Promise.resolve(true);
		}
		return true;
	})().finally(() => {
		enableAppShellPromise = undefined;
	});
	return enableAppShellPromise;
}

/** serves external CDN images cache-first using CORS mode to avoid opaque responses, falling back if CORS fails. */
async function handleCdnImage(request: Request, url: URL): Promise<Response> {
	const normalizedUrl = new URL(url.href);
	normalizedUrl.pathname = normalizedUrl.pathname.replace(/\/{2,}/g, '/');
	const href = normalizedUrl.href;

	const cache = await caches.open(CDN_IMAGES_CACHE);
	const cached = await cache.match(href);
	if (cached) {
		return cached;
	}

	try {
		const response = await fetch(new Request(href, { mode: 'cors', credentials: 'omit', signal: request.signal }));
		if (response.ok && response.type !== 'opaque') {
			await cache.put(href, response.clone());
		}
		return response;
	} catch (error) {
		if (request.signal.aborted) {
			throw error;
		}
		const fallback = await fetch(request);
		if (fallback.ok && fallback.type !== 'opaque') {
			await cache.put(href, fallback.clone());
		}
		return fallback;
	}
}

/** serves default game-data JSON chunks and hashed local images cache-first. */
async function handleDefaultAsset(request: Request, url: URL): Promise<Response> {
	const cache = await caches.open(DATA_ASSETS_CACHE);
	const cacheKey = url.pathname;
	const cached = await cache.match(cacheKey);
	if (cached) {
		return cached;
	}

	const response = await fetch(request);
	if (response.ok && response.status === 200) {
		await cache.put(cacheKey, stripRedirect(response.clone()));
	}
	return response;
}

/** serves cached HTML navigations ignoring calculator query parameters, falling back cleanly offline. */
async function handleNavigation(request: Request, url: URL): Promise<Response> {
	const cache = await caches.open(APP_SHELL_CACHE);
	const canonicalUrl = resolveNavigationCacheUrl(url.pathname);
	const cached = await cache.match(canonicalUrl);
	if (cached) {
		return cached;
	}

	try {
		const response = await fetch(request);
		if (response.type === 'opaqueredirect') {
			return response;
		}
		const contentType = response.headers.get('content-type') ?? '';
		if (response.ok && contentType.includes('text/html')) {
			await cache.put(canonicalUrl, stripRedirect(response.clone()));
		}
		if (response.ok) {
			return response;
		}
	} catch {
		/* fall through to offline shell fallback */
	}

	const fallback200 = await cache.match(`${__PWA_BASE_URL__}200.html`);
	if (fallback200) {
		return fallback200;
	}
	const fallbackIndex = await cache.match(`${__PWA_BASE_URL__}index.html`);
	if (fallbackIndex) {
		return fallbackIndex;
	}
	return Response.error();
}

/** serves same-origin static assets cache-first, caching lazy chunks and guide media on demand. */
async function handleSameOriginAsset(request: Request, url: URL): Promise<Response> {
	const cache = await caches.open(APP_SHELL_CACHE);
	const cacheKey = url.pathname;
	const rangeHeader = request.headers.get('range');
	const cached = await cache.match(cacheKey);

	if (cached) {
		if (rangeHeader) {
			return createRangeResponse(cached, rangeHeader);
		}
		return cached;
	}

	if (rangeHeader) {
		return fetch(request);
	}

	const response = await fetch(request);
	if (response.ok && response.status === 200) {
		await cache.put(cacheKey, stripRedirect(response.clone()));
	}
	return response;
}

/** delegates same-origin requests to app-shell handlers once persisted enablement resolves. */
async function handleAppShellOrPassthrough(request: Request, url: URL): Promise<Response> {
	if (!(await isAppShellEnabled())) {
		return fetch(request);
	}
	return request.mode === 'navigate' ? handleNavigation(request, url) : handleSameOriginAsset(request, url);
}

/** clears cached CDN images and either non-core offline bundle assets or all app-shell and data caches. */
async function clearCaches(scope: 'offline-bundle' | 'all'): Promise<void> {
	const keys = await caches.keys();
	const deletions: Promise<boolean>[] = [];

	for (const key of keys) {
		if (key.startsWith(CDN_IMAGES_CACHE_PREFIX)) {
			deletions.push(caches.delete(key));
		}
	}

	if (__PWA_DEV__) {
		await Promise.all(deletions);
		return;
	}

	const enabled = await isAppShellEnabled();

	if (scope === 'all') {
		for (const key of keys) {
			if (key.startsWith(APP_SHELL_CACHE_PREFIX) || key.startsWith(DATA_ASSETS_CACHE_PREFIX) || key === PWA_STATE_CACHE_NAME) {
				deletions.push(caches.delete(key));
			}
		}
		appShellEnabled = false;
		appShellStatePromise = Promise.resolve(false);
		await Promise.all(deletions);
		return;
	}

	if (!enabled) {
		for (const key of keys) {
			if (key.startsWith(DATA_ASSETS_CACHE_PREFIX) || key.startsWith(APP_SHELL_CACHE_PREFIX)) {
				deletions.push(caches.delete(key));
			}
		}
		await Promise.all(deletions);
		return;
	}

	for (const key of keys) {
		if (key.startsWith(DATA_ASSETS_CACHE_PREFIX) && key !== DATA_ASSETS_CACHE) {
			deletions.push(caches.delete(key));
		} else if (key.startsWith(APP_SHELL_CACHE_PREFIX) && key !== APP_SHELL_CACHE) {
			deletions.push(caches.delete(key));
		}
	}

	if (keys.includes(DATA_ASSETS_CACHE)) {
		const dataCache = await caches.open(DATA_ASSETS_CACHE);
		const requests = await dataCache.keys();
		for (const req of requests) {
			const pathname = new URL(req.url).pathname;
			if (!CORE_DEFAULT_ASSETS_SET.has(pathname)) {
				deletions.push(dataCache.delete(req));
			}
		}
	}

	if (keys.includes(APP_SHELL_CACHE)) {
		const appShellCache = await caches.open(APP_SHELL_CACHE);
		const requests = await appShellCache.keys();
		for (const req of requests) {
			const pathname = new URL(req.url).pathname;
			if (!CORE_SHELL_SET.has(pathname)) {
				deletions.push(appShellCache.delete(req));
			}
		}
	}

	await Promise.all(deletions);
}

function getSwInfo(enabled: boolean): ISwInfo {
	return {
		buildId: __PWA_BUILD_ID__,
		appVersion: __PWA_APP_VERSION__,
		patchVersion: __PWA_PATCH_VERSION__,
		baseUrl: __PWA_BASE_URL__,
		appShellCache: APP_SHELL_CACHE,
		dataAssetsCache: DATA_ASSETS_CACHE,
		cdnImagesCache: CDN_IMAGES_CACHE,
		appShellEnabled: enabled,
		isDev: __PWA_DEV__,
	};
}

self.addEventListener('install', (event) => {
	if (__PWA_DEV__) {
		self.skipWaiting();
		return;
	}
	event.waitUntil(
		(async () => {
			const enabled = await isAppShellEnabled();
			if (enabled) {
				/* do not call skipWaiting() here so open tabs never mix mismatched hashed chunks. */
				await precacheCoreShell();
			} else {
				await self.skipWaiting();
			}
		})(),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			if (__PWA_DEV__) {
				await Promise.all(keys.filter((key) => key.startsWith(CDN_IMAGES_CACHE_PREFIX) && key !== CDN_IMAGES_CACHE).map((key) => caches.delete(key)));
				await self.clients.claim();
				return;
			}

			const enabled = await isAppShellEnabled();
			const keepAppShell = enabled ? APP_SHELL_CACHE : undefined;
			await Promise.all(keys.filter((key) => isLegacyOrAppCache(key) && key !== keepAppShell && key !== CDN_IMAGES_CACHE && key !== DATA_ASSETS_CACHE).map((key) => caches.delete(key)));

			if (keys.includes(DATA_ASSETS_CACHE)) {
				const dataCache = await caches.open(DATA_ASSETS_CACHE);
				const requests = await dataCache.keys();
				await Promise.all(requests.filter((req) => !DEFAULT_ASSETS_SET.has(new URL(req.url).pathname)).map((req) => dataCache.delete(req)));
			}

			await self.clients.claim();
		})(),
	);
});

self.addEventListener('message', (event) => {
	const data = event.data as ISwMessageToWorker | undefined;
	if (!data || typeof data !== 'object' || !('type' in data)) {
		return;
	}

	const replyPort = event.ports[0];

	if (data.type === 'SKIP_WAITING') {
		self.skipWaiting();
		return;
	}

	if (data.type === 'GET_INFO') {
		event.waitUntil(
			(async () => {
				const message: ISwMessageFromWorker = { type: 'INFO', info: getSwInfo(await isAppShellEnabled()) };
				replyPort?.postMessage(message);
			})(),
		);
		return;
	}

	if (data.type === 'ENABLE_APP_SHELL') {
		event.waitUntil(
			(async () => {
				let enabled = false;
				try {
					enabled = await enableAppShell();
				} catch {
					enabled = false;
				}
				const message: ISwMessageFromWorker = { type: 'APP_SHELL_ENABLED', enabled };
				replyPort?.postMessage(message);
			})(),
		);
		return;
	}

	if (data.type === 'CLEAR_CACHES') {
		event.waitUntil(
			(async () => {
				await clearCaches(data.scope);
				const message: ISwMessageFromWorker = { type: 'CACHES_CLEARED' };
				replyPort?.postMessage(message);
			})(),
		);
	}
});

self.addEventListener('fetch', (event) => {
	if (event.request.method !== 'GET') {
		return;
	}

	let url: URL;
	try {
		url = new URL(event.request.url);
	} catch {
		return;
	}

	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		return;
	}

	if (isCacheableCdnUrl(url) && isValidImagePathname(url.pathname)) {
		event.respondWith(handleCdnImage(event.request, url));
		return;
	}

	if (__PWA_DEV__) {
		return;
	}

	if (url.origin !== self.location.origin || !isInScopePathname(url.pathname)) {
		return;
	}

	if (url.pathname === `${__PWA_BASE_URL__}report-issue` || url.pathname === `${__PWA_BASE_URL__}sw.js`) {
		return;
	}

	if (DEFAULT_ASSETS_SET.has(url.pathname)) {
		event.respondWith(handleDefaultAsset(event.request, url));
		return;
	}

	if (appShellEnabled === false) {
		return;
	}

	if (appShellEnabled === true) {
		event.respondWith(event.request.mode === 'navigate' ? handleNavigation(event.request, url) : handleSameOriginAsset(event.request, url));
		return;
	}

	event.respondWith(handleAppShellOrPassthrough(event.request, url));
});
