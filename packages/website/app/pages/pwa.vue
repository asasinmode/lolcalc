<script setup lang="ts">
import { PATCH_VERSION } from '@lolcalc/data';
import { APP_VERSION } from '~/utils/version';

useHashTargetHighlighting();

function formatDisplayPatch(semver: string): string {
	return `26${semver.slice(semver.indexOf('.'))}`;
}

const { vSemver } = PATCH_VERSION;
const displayPatch = formatDisplayPatch(vSemver);

const {
	isOnline,
	isSwSupported,
	isDevMode,
	isStandalone,
	updateAvailable,
	isUpdating,
	updateError,
	activePatchVersion,
	offlineManifest,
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
	isPersistentStorage,
	applyUpdate,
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

const totalManifestLocalBytes = computed(() => {
	const sizes = offlineManifest.value?.estimatedSizes;
	if (!sizes) {
		return undefined;
	}
	return sizes.coreShellBytes + sizes.localAssetsBytes;
});

const totalManifestFileCount = computed(() => {
	const manifest = offlineManifest.value;
	if (!manifest) {
		return undefined;
	}
	return manifest.coreShell.length + manifest.localAssets.length + manifest.cdnImages.length;
});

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
	return 'download offline version';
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
</script>

<template>
	<main id="pwa">
		<h1>app / offline</h1>
		<p><strong>lolcalc</strong> doesn't have a traditional app (and there are no plans for making one at the moment), but you can <i>download the website</i> so that it works offline, as if it were one.</p>
		<p class="alert warning">
			There are 2 steps for full offline support, please read the guide below carefully.
			<Icon class="i-ph:warning" />
		</p>

		<TextPageToc>
			<li><NuxtLink to="#status">status</NuxtLink></li>
			<li>
				<NuxtLink to="#install">install guide</NuxtLink>
				<ul>
					<li><NuxtLink to="#install-android">Android</NuxtLink></li>
					<li><NuxtLink to="#install-ios">iOS</NuxtLink></li>
					<li><NuxtLink to="#install-desktop">Desktop</NuxtLink></li>
				</ul>
			</li>
			<li><NuxtLink to="#how-it-works">how offline caching works</NuxtLink></li>
		</TextPageToc>

		<TextPageHeading id="status" text="current status" />
		<p v-if="updateAvailable || isUpdating || updateError" class="alert warning">
			<template v-if="updateError">
				{{ updateError }}
			</template>
			<template v-else-if="isUpdating"> Updating to the new version... </template>
			<template v-else>
				A new version of <strong>lolcalc</strong> is ready.
				<button type="button" class="link-like" @click="applyUpdate">update to new version</button>
			</template>
			<Icon class="i-ph:warning" />
		</p>
		<dl>
			<dt>app version</dt>
			<dd>{{ APP_VERSION }}</dd>
			<dt>LoL patch</dt>
			<dd>{{ displayPatch }}</dd>
			<dt>connection</dt>
			<dd :data-state="isOnline ? 'ok' : 'warn'">{{ isOnline ? 'online' : 'offline' }}</dd>
			<dt>mode</dt>
			<dd>{{ isStandalone ? 'installed app (standalone)' : 'browser tab' }}</dd>
			<dt>offline bundle</dt>
			<dd>{{ offlineStatusLabel }}</dd>
			<dt>storage used</dt>
			<dd>
				<template v-if="storageEstimate.usage !== undefined">
					{{ formatBytes(storageEstimate.usage) }}
					<span v-if="storageEstimate.quota !== undefined" class="muted">/ {{ formatBytes(storageEstimate.quota) }}</span>
				</template>
				<template v-else>unavailable</template>
				<span>{{ isPersistentStorage ? ' (persistent)' : ' (standard)' }}</span>
			</dd>
		</dl>

		<p v-if="offlineManifest" class="manifest-summary">
			Full offline bundle includes <strong>{{ totalManifestFileCount }}</strong> files ({{ offlineManifest.coreShell.length }} core shell, {{ offlineManifest.localAssets.length }} lazy chunks/media at ~{{
				formatBytes(totalManifestLocalBytes)
			}}
			total local, plus {{ offlineManifest.cdnImages.length }} external CDN icons).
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

		<p v-if="isStandalone" class="muted-note">Already running as an installed app.</p>
		<p v-else class="muted-note">Follow the <NuxtLink to="#install">install guide below</NuxtLink> to install as a standalone app.</p>

		<div v-if="downloadProgress.phase !== 'idle'" class="pwa-progress" role="status" aria-live="polite">
			<div class="pwa-progress-header">
				<span>{{ downloadPhaseLabel }}</span>
				<span class="progress-stats">{{ downloadProgress.completed }} / {{ downloadProgress.total }} ({{ downloadPercent }}%)</span>
			</div>
			<progress :value="downloadProgress.completed" :max="downloadProgress.total || 1" />
			<p class="progress-meta">
				Downloaded {{ formatBytes(downloadProgress.bytesDownloaded) }} this run
				<template v-if="downloadProgress.skipped > 0"> - {{ downloadProgress.skipped }} already cached</template>
				<template v-if="downloadProgress.failed > 0"> - {{ downloadProgress.failed }} failed</template>
			</p>
		</div>

		<div v-if="downloadError" class="alert warning pwa-error-box">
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

		<TextPageHeading id="install" text="install guide" />
		<p><strong>lolcalc</strong> works as a standalone app with no app store required. Follow the steps for your device and browser below.</p>

		<dl>
			<dt id="install-android">Android <TextPageSectionLink target="install-android" text="Android install" /></dt>
			<dd>
				<ul>
					<li><strong>Chrome:</strong> open the three-dot menu in the top right and tap <b>Install app</b> (or <b>Add to Home screen</b>).</li>
					<li><strong>Firefox:</strong> open the three-dot menu and tap <b>Add to Home screen</b>.</li>
				</ul>
				<!-- screenshot slot: Android Chrome / Firefox install menu -->
			</dd>

			<dt id="install-ios">iOS <TextPageSectionLink target="install-ios" text="iOS install" /></dt>
			<dd>
				<ul>
					<li><strong>Safari:</strong> tap the <b>Share</b> button, scroll down, and tap <b>Add to Home Screen</b>.</li>
					<li>
						<strong>Firefox:</strong> tap the menu or <b>Share</b> button and choose <b>Add to Home Screen</b>. All iOS browsers use Apple's WebKit engine, and the home screen app keeps its own separate storage from regular browser tabs.
					</li>
				</ul>
				<!-- screenshot slot: iOS Safari Add to Home Screen -->
			</dd>

			<dt id="install-desktop">Desktop <TextPageSectionLink target="install-desktop" text="Desktop install" /></dt>
			<dd>
				<ul>
					<li><strong>Chrome / Edge:</strong> click the install icon in the right side of the address bar, or open the browser menu and select <b>Install lolcalc</b>.</li>
					<li><strong>Safari (macOS):</strong> open the menu bar and click <b>File &gt; Add to Dock</b>.</li>
					<li><strong>Firefox (macOS / Windows):</strong> Firefox desktop does not provide native standalone PWA installation. You can bookmark the page and still use the offline bundle download above.</li>
				</ul>
				<!-- screenshot slot: Desktop Chrome/Edge address bar install or macOS Safari Add to Dock -->
			</dd>
		</dl>

		<TextPageHeading id="how-it-works" text="how offline caching works" />
		<ul>
			<li>
				<strong>Automatic caching:</strong> the core app shell (calculator, guide, about, and app pages plus core scripts and fonts) is cached automatically in the background, and any champions, items, guide images, or icons you view are
				saved as you browse.
			</li>
			<li>
				<strong>Full offline bundle:</strong> downloads every remaining lazy champion module, guide screenshot, tutorial video, and external CDN icon up front. If you have opted into offline data, future patch or app updates automatically
				refresh missing files in the background after you update.
			</li>
			<li><strong>Safe updates:</strong> new versions never force-reload an open tab. When an update is ready, click <b>update to new version</b> in the header (or mobile menu) to switch cleanly.</li>
		</ul>
	</main>
</template>

<style>
@layer page {
	#pwa {
	}
}
</style>
