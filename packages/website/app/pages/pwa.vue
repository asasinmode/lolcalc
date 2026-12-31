<script setup lang="ts">
import { linkedFormattedChampionImage } from '@lolcalc/core/misc';
import '~/assets/text-page.css';
import { APP_VERSION } from '~/utils/version';

useHashTargetHighlighting();

const {
	isOnline,
	isSwSupported,
	isDevMode,
	isStandalone,
	offlineOptIn,
	isOfflineDownloaded,
	isOfflineRefreshPending,
	isDownloading,
	isBackgroundRefreshing,
	isUpdating,
	updateError,
	updateAvailable,
	downloadProgress,
	downloadError,
	storageEstimate,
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

const offlineStatusLabel = computed(() => {
	if (downloadError.value) {
		return 'incomplete download';
	}
	if (isDevMode.value) {
		return 'disabled in dev mode';
	}
	if (!isSwSupported.value) {
		return 'not supported in this browser';
	}
	if (isDownloading.value) {
		return isBackgroundRefreshing.value || isOfflineRefreshPending.value ? 'updating...' : 'downloading...';
	}
	if (offlineOptIn.value && !isOfflineDownloaded.value) {
		return 'incomplete download';
	}
	if (isOfflineRefreshPending.value) {
		return 'outdated';
	}
	if (isOfflineDownloaded.value) {
		return 'all assets downloaded';
	}
	return 'on-demand caching (default)';
});

const downloadPhaseLabel = computed(() => {
	const phase = downloadProgress.value.phase;
	if (phase === 'lolcalcData') {
		return 'downloading game data...';
	}
	if (phase === 'externalData') {
		return 'downloading images...';
	}
	if (phase === 'done') {
		return 'download complete';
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
		return 'retry failed files';
	}
	if (isOfflineRefreshPending.value) {
		return 'update downloaded assets';
	}
	return 'download assets';
});

const downloadPercent = computed(() => {
	const { completed, total } = downloadProgress.value;
	if (!total) {
		return 0;
	}
	return Math.round((completed / total) * 100);
});

const assetDownloadUnavailable = computed(() => isDevMode.value || !isSwSupported.value || !isOnline.value);
const downloadProgressOngoing = computed(() => downloadProgress.value.phase === 'lolcalcData' || downloadProgress.value.phase === 'externalData' || undefined);
const showDownloadBtn = computed(() => !isOfflineDownloaded.value || isOfflineRefreshPending.value || Boolean(downloadError.value));
const canStartAssetUpdate = computed(() => isOfflineRefreshPending.value && !isDevMode.value && !assetDownloadUnavailable.value && !isDownloading.value && !downloadError.value && !updateAvailable.value);
const isIncompleteDownload = computed(() => !downloadError.value && !isDevMode.value && isSwSupported.value && !isDownloading.value && offlineOptIn.value && !isOfflineDownloaded.value);

onMounted(() => {
	loadOfflineManifest();
	refreshStorageEstimate();
});

const downloadedAssetsDownloadErrorTooltip = `Check the <a href="#download-assets">step 2 section</a> for more details`;
const incompleteDownloadTooltip = `Not all of the assets have been downloaded. Until these update, some things might break or work incorrectly while you're offline.<br> The missing files will download automatically once you're online.`;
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
			<dt>lolcalc version</dt>
			<dd :aria-busy="isUpdating || undefined">
				<template v-if="isUpdating">updating...</template>
				<template v-else>
					{{ APP_VERSION }}
					<span v-if="updateError" class="error">update failed: {{ updateError }}</span>
					<button v-else-if="updateAvailable" class="link-like" @click="applyUpdate">update available</button>
				</template>
			</dd>
			<dt>mode</dt>
			<dd>{{ isStandalone ? 'installed app' : 'browser tab' }}</dd>
			<dt>downloaded assets</dt>
			<dd id="pwa-status-assets" :aria-busy="isDownloading || undefined" :class="{ warning: isDevMode || !isSwSupported }">
				{{ offlineStatusLabel }}
				<InfoTooltip v-if="downloadError" key="download-error" id-prefix="pwa" id-suffix="downloaded-assets" icon-name="i-ph:warning-circle-fill" :tooltip="downloadedAssetsDownloadErrorTooltip" />
				<InfoTooltip v-else-if="isIncompleteDownload" key="incomplete-download" id-prefix="pwa" id-suffix="incomplete-download" icon-name="i-ph:warning-fill" :tooltip="incompleteDownloadTooltip" />
				<button v-else-if="canStartAssetUpdate" class="link-like" @click="downloadOfflineBundle()">update available</button>
			</dd>
			<dt>storage used</dt>
			<dd :class="{ warning: storageEstimate.usage === undefined }">
				{{ storageEstimate.usage === undefined ? 'unavailable' : formatBytes(storageEstimate.usage) }}
				<InfoTooltip v-if="storageEstimate.usage !== undefined" id-prefix="pwa" id-suffix="storage-used" :tooltip="storageUsedTooltip" />
			</dd>
			<dt>connection</dt>
			<dd>{{ isOnline ? 'online' : 'offline' }}</dd>
		</dl>

		<TextPageHeading id="download-website" text="step 1: download website" />
		<p>The first step is to <i>download the website</i>. The instructions depend on the platform you're on.</p>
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
		<p>The second step is <i>downloading the assets</i> <strong>lolcalc</strong> uses (like champion data, ability images, items).</p>
		<p class="alert warning">
			If you <i>downloaded the website</i> in the previous step, make sure to do this one in the downloaded version. Close the browser and open the one added to your home screen/taskbar/dock.
			<Icon class="i-ph:warning" />
		</p>
		<button v-if="isDownloading" class="other-ui-btn download-assets-btn" aria-describedby="download-assets-btn-label" @click="cancelDownload">cancel download</button>
		<button v-else-if="showDownloadBtn" class="other-ui-btn download-assets-btn" aria-describedby="download-assets-btn-label" :disabled="assetDownloadUnavailable" @click="downloadOfflineBundle()">
			{{ downloadButtonLabel }}
			<Icon v-if="assetDownloadUnavailable" class="i-ph:warning-circle-fill" />
		</button>
		<button
			v-if="!isDownloading && (isOfflineDownloaded || offlineOptIn || downloadError)"
			class="other-ui-btn download-assets-btn remove"
			aria-describedby="download-assets-btn-label"
			:disabled="isDevMode || !isSwSupported || isDownloading"
			@click="clearOfflineData"
		>
			delete downloaded assets
		</button>
		<p v-if="assetDownloadUnavailable && (showDownloadBtn || isDevMode || !isSwSupported)" id="download-assets-btn-lbl">your browser thinks you're offline or asset download is not supported on this device</p>
		<section v-if="downloadProgress.phase !== 'idle'" id="download-assets-status" role="status" aria-live="polite">
			<h3 :aria-busy="downloadProgressOngoing">{{ downloadPhaseLabel }}</h3>
			<span>
				{{ downloadPercent }}%
				<span>({{ downloadProgress.completed }} / {{ downloadProgress.total }})</span>
			</span>
			<p v-if="downloadError">
				{{ downloadError }}
			</p>
		</section>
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
				anchor-scope: all;

				> * {
					--at-apply: 'text-base font-400';
				}

				&.warning {
					--at-apply: 'italic text-amber-400';
				}

				.info-tooltip-trigger {
					--at-apply: 'ms-0';
				}

				.error {
					--at-apply: 'text-red-500';
				}

				&[aria-busy] {
					animation: chill-opacity-blink 2s linear infinite;
				}
			}
		}

		.download-assets-btn {
			--at-apply: 'inline-max px-2 my-[1em]';

			& + .download-assets-btn {
				--at-apply: '-mbs-2';
			}

			&.remove:not(:disabled) {
				--at-apply: 'hoverable:bg-red-500';
			}

			&:not(.remove):disabled > .icon {
				--at-apply: 'text-red-500 align-[-2px] size-4 brightness-160';
			}
		}

		#download-assets-btn-lbl {
			--at-apply: 'text-red-500 leading-[1.33] -mbs-3 mbe-[1em] italic';
		}

		#download-assets-status {
			/* same border as `img.content` has in `~/assets/text-page.css` */
			--at-apply: 'b b-dashed b-2 b-[--ui-btn-border-clr]/40 p-2 flex flex-wrap items-center';

			> h3 {
				--at-apply: 'text-[length:--fluid-22-24] font-600 text-white me-auto';

				&[aria-busy] {
					animation: chill-opacity-blink 2s linear infinite;
				}
			}

			> span {
				--at-apply: 'text-lg';

				> span {
					--at-apply: 'text-neutral-400 text-base leading-[--text-lg-lineHeight]';
				}
			}

			> p {
				--at-apply: 'basis-full text-red-500';
			}
		}
	}
}

@layer overrides {
	#pwa-status-assets {
		[aria-describedby='pwa-tooltip-downloaded-assets'] > .icon {
			--at-apply: 'text-red-500';
		}

		[aria-describedby='pwa-tooltip-incomplete-download'] > .icon {
			--at-apply: 'text-amber-400';
		}
	}
}
</style>
