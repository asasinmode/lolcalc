<script setup lang="ts">
import { linkedFormattedChampionImage } from '@lolcalc/core/misc';
import '~/assets/text-page.css';
import { PATCH_VERSION } from '@lolcalc/data';
import { APP_VERSION } from '~/utils/version';

useHashTargetHighlighting();

function formatDisplayPatch(semver: string): string {
	return `26${semver.slice(semver.indexOf('.'))}`;
}

const { vSemver } = PATCH_VERSION;

const {
	isOnline,
	isSwSupported,
	isDevMode,
	isStandalone,
	activePatchVersion,
	offlineOptIn,
	isOfflineDownloaded,
	offlineDownloadedPatch,
	isOfflineRefreshPending,
	isDownloading,
	isBackgroundRefreshing,
	downloadProgress,
	downloadError,
	failedUrls,
	storageEstimate,
	loadOfflineManifest,
	refreshStorageEstimate,
	downloadOfflineBundle,
	cancelDownload,
	clearOfflineData,
} = usePwa();

function formatBytes(bytes: number | undefined): string {
	if (bytes === undefined || Number.isNaN(bytes)) {
		return 'unknown';
	}
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	const kb = bytes / 1024;
	if (kb < 1024) {
		return `${kb.toFixed(1)} KB`;
	}
	const mb = kb / 1024;
	if (mb < 1024) {
		return `${mb.toFixed(1)} MB`;
	}
	return `${(mb / 1024).toFixed(2)} GB`;
}

const offlineStatusLabel = computed(() => {
	if (isDevMode.value) {
		return 'disabled in dev mode';
	}
	if (!isSwSupported.value) {
		return 'not supported in this browser';
	}
	if (isDownloading.value) {
		return isBackgroundRefreshing.value ? 'refreshing in background' : 'downloading';
	}
	if (isOfflineDownloaded.value && !isOfflineRefreshPending.value) {
		const downloadedSemver = offlineDownloadedPatch.value ?? activePatchVersion.value ?? vSemver;
		return `downloaded (patch ${formatDisplayPatch(downloadedSemver)} (${downloadedSemver}))`;
	}
	if (isOfflineRefreshPending.value) {
		return 'update available for offline data';
	}
	if (offlineOptIn.value && downloadError.value) {
		return 'incomplete download';
	}
	return 'core app only (auto-caches as you browse)';
});

const downloadPhaseLabel = computed(() => {
	const phase = downloadProgress.value.phase;
	if (phase === 'local') {
		return 'downloading app assets';
	}
	if (phase === 'cdn') {
		return 'downloading game icons';
	}
	if (phase === 'done') {
		return 'offline download complete';
	}
	if (phase === 'cancelled') {
		return 'download cancelled';
	}
	if (phase === 'error') {
		return 'finished with errors';
	}
	return '';
});

const downloadButtonLabel = computed(() => {
	if (downloadError.value) {
		return 'retry missing files';
	}
	if (isOfflineRefreshPending.value) {
		return 'update offline data';
	}
	if (isOfflineDownloaded.value) {
		return 'verify / re-download offline data';
	}
	return 'download offline data';
});

const downloadPercent = computed(() => {
	const { completed, total } = downloadProgress.value;
	if (!total) {
		return 0;
	}
	return Math.round((completed / total) * 100);
});

onMounted(() => {
	loadOfflineManifest();
	refreshStorageEstimate();
});

const storageUsedTooltip = `Even if you don't download the website, <strong>lolcalc</strong> caches used data.<br> For example if you load ${linkedFormattedChampionImage('Aatrox')}, his data and ability images are saved for later, contributing to the size shown here.`;
</script>

<template>
	<main id="pwa" class="text-page">
		<h1>app / offline</h1>
		<p><strong>lolcalc</strong> doesn't have a traditional app (and there are no plans for making one at the moment), but you can <i>download the website</i> so that it works offline, as if it were one.</p>
		<p class="alert warning">
			There are 2 steps for full offline support. Lock in when reading the guide.
			<Icon class="i-ph:warning" />
		</p>

		<TextPageToc>
			<li><NuxtLink to="#status">status</NuxtLink></li>
			<li>
				<NuxtLink to="#download-website">step 1: download website</NuxtLink>
				<ul>
					<li><NuxtLink to="#download-android">Android</NuxtLink></li>
					<li><NuxtLink to="#download-ios">iOS</NuxtLink></li>
					<li><NuxtLink to="#download-desktop">Desktop</NuxtLink></li>
				</ul>
			</li>
			<li><NuxtLink to="#download-assets">step 2: download assets</NuxtLink></li>
		</TextPageToc>

		<TextPageHeading id="status" text="status" />
		<p>This is what you are currently using.</p>
		<dl id="pwa-status-list">
			<dt>app version</dt>
			<dd>{{ APP_VERSION }}</dd>
			<dt>mode</dt>
			<dd>{{ isStandalone ? 'installed app' : 'browser tab' }}</dd>
			<dt>cached assets</dt>
			<dd>{{ offlineStatusLabel }}</dd>
			<dt>storage used</dt>
			<dd>
				{{ storageEstimate.usage === undefined ? 'unavailable' : formatBytes(storageEstimate.usage) }}
				<InfoTooltip id-prefix="pwa" id-suffix="storage-used" :tooltip="storageUsedTooltip" />
			</dd>
			<dt>connection</dt>
			<dd>{{ isOnline ? 'online' : 'offline' }}</dd>
		</dl>

		<div v-if="downloadProgress.phase !== 'idle'" role="status" aria-live="polite">
			<div>
				<span>{{ downloadPhaseLabel }}</span>
				<span>{{ downloadProgress.completed }} / {{ downloadProgress.total }} ({{ downloadPercent }}%)</span>
			</div>
			<progress :value="downloadProgress.completed" :max="downloadProgress.total || 1" />
			<p>
				Downloaded {{ formatBytes(downloadProgress.bytesDownloaded) }} this run
				<template v-if="downloadProgress.skipped > 0"> - {{ downloadProgress.skipped }} already cached</template>
				<template v-if="downloadProgress.failed > 0"> - {{ downloadProgress.failed }} failed</template>
			</p>
		</div>

		<div v-if="downloadError" class="alert warning">
			<p>
				{{ downloadError }}
				<button type="button" class="link-like" :disabled="!isOnline || isDownloading" @click="downloadOfflineBundle()">retry</button>
			</p>
			<details v-if="failedUrls.length">
				<summary>failed files ({{ failedUrls.length }})</summary>
				<ul>
					<li v-for="url in failedUrls.slice(0, 10)" :key="url" class="code-like">{{ url }}</li>
					<li v-if="failedUrls.length > 10" class="muted">...and {{ failedUrls.length - 10 }} more</li>
				</ul>
			</details>
			<Icon class="i-ph:warning" />
		</div>

		<TextPageHeading id="download-website" text="step 1: download website" />
		<p>The first step is to <i>download the website</i>. The instructions depend on the platform you're on.</p>
		<p class="alert error">
			Unverified slop below, currently working on verifying and writing the instructions myself.
			<Icon class="i-ph:warning-circle-light" />
		</p>
		<dl>
			<dt id="download-android">Android <TextPageSectionLink target="install-android" text="Android install" /></dt>
			<dd>
				<ul>
					<li><strong>Chrome:</strong> open the three-dot menu in the top right and tap <b>Install app</b> (or <b>Add to Home screen</b>).</li>
					<li><strong>Firefox:</strong> open the three-dot menu and tap <b>Add to Home screen</b>.</li>
				</ul>
				<!-- screenshot slot: Android Chrome / Firefox install menu -->
			</dd>
			<dt id="download-ios">iOS <TextPageSectionLink target="install-ios" text="iOS install" /></dt>
			<dd>
				<ul>
					<li><strong>Safari:</strong> tap the <b>Share</b> button, scroll down, and tap <b>Add to Home Screen</b>.</li>
					<li>
						<strong>Firefox:</strong> tap the menu or <b>Share</b> button and choose <b>Add to Home Screen</b>. All iOS browsers use Apple's WebKit engine, and the home screen app keeps its own separate storage from regular browser tabs.
					</li>
				</ul>
				<!-- screenshot slot: iOS Safari Add to Home Screen -->
			</dd>
			<dt id="download-desktop">Desktop <TextPageSectionLink target="install-desktop" text="Desktop install" /></dt>
			<dd>
				<ul>
					<li><strong>Chrome / Edge:</strong> click the install icon in the right side of the address bar, or open the browser menu and select <b>Install lolcalc</b>.</li>
					<li><strong>Safari (macOS):</strong> open the menu bar and click <b>File &gt; Add to Dock</b>.</li>
					<li>
						<strong>Firefox:</strong> on Windows, click the <strong>Add to taskbar</strong> icon in the right side of the address bar. On macOS / Linux, native web app installation is not available by default (you can still bookmark the
						page and use the offline bundle download above).
					</li>
				</ul>
				<!-- screenshot slot: Desktop Chrome/Edge address bar install or macOS Safari Add to Dock -->
			</dd>
		</dl>

		<TextPageHeading id="download-assets" text="step 2: download assets" />
		<p>The second step is <i>downloading the assets</i> <strong>lolcalc</strong> uses (champion data, ability images, items, etc.).</p>
		<p class="alert warning">
			If you <i>downloaded the website</i> in the previous step, make sure to do this one in the downloaded version. Close the browser and open the one added to your home screen/taskbar/dock.
			<Icon class="i-ph:warning" />
		</p>
		<div class="pwa-actions">
			<button v-if="!isDownloading" type="button" class="pretend-ui-btn" :disabled="!isSwSupported || !isOnline" @click="downloadOfflineBundle()">
				{{ downloadButtonLabel }}
				<Icon class="i-ph:cloud-arrow-down-bold" />
			</button>
			<button v-else type="button" class="other-ui-btn" @click="cancelDownload">cancel download</button>
			<button v-if="isOfflineDownloaded || offlineOptIn || downloadError" type="button" class="pretend-ui-btn remove" :disabled="!isSwSupported || isDownloading" @click="clearOfflineData">
				delete offline data
				<Icon class="i-ph:trash-bold" />
			</button>
		</div>
	</main>
</template>

<style>
@layer page {
	#pwa {
		/* there are 2 steps alert */
		> p:nth-child(3) {
			@media (width <= 1504px) {
				& {
					--at-apply: 'mbs-0 mbe-[1em]';
				}
			}
		}

		#pwa-status-list {
			--at-apply: 'mbs-[0.5em]';

			> dt {
				--at-apply: 'mbe-0 mbs-[0.5em] text-base text-neutral-400 font-400 leading-none';
			}

			> dd {
				--at-apply: 'm-0 text-white text-lg font-600';

				> * {
					--at-apply: 'text-base font-400';
				}
			}
		}
	}
}
</style>
