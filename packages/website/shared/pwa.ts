export const APP_SHELL_CACHE_PREFIX = 'app-shell-';
export const DATA_ASSETS_CACHE_PREFIX = 'lolcalc-assets-';
export const CDN_IMAGES_CACHE_PREFIX = 'cdn-images-';
export const PWA_STATE_CACHE_NAME = 'pwa-state';
export const PWA_APP_SHELL_STATE_KEY = '__pwa_app_shell_enabled__';
export const OFFLINE_MANIFEST_FILENAME = 'offline-manifest.json';
export const WEB_MANIFEST_FILENAME = 'manifest.webmanifest';
/** tailwind `mauve-950` */
export const PWA_THEME_COLOR = '#0c090c';
export const CDN_HOSTS = ['ddragon.leagueoflegends.com', 'raw.communitydragon.org', 'wiki.leagueoflegends.com'] as const;

export interface IOfflineManifest {
	buildId: string;
	assetsId: string;
	appVersion: string;
	patchVersion: string;
	baseUrl: string;
	/** core HTML/logic/CSS/font/public files required to boot the installed PWA offline (excludes URLs in defaultAssets) */
	coreShell: string[];
	/** subset of defaultAssets required alongside coreShell to boot the installed PWA offline (e.g. static data-json chunk) */
	coreDefaultAssets: string[];
	/** non-core logic JS, lazy CSS, and local videos (downloaded for installed PWA only) */
	localLogicAssets: string[];
	/** pure game-data JSON chunks and content-hashed local images (cached on-demand everywhere in prod, downloaded in Step 2 everywhere) */
	defaultAssets: string[];
	cdnImages: string[];
	estimatedSizes: {
		coreShellBytes: number;
		localLogicAssetsBytes: number;
		defaultAssetsBytes: number;
	};
}

export interface ISwInfo {
	buildId: string;
	appVersion: string;
	patchVersion: string;
	baseUrl: string;
	appShellCache: string;
	dataAssetsCache: string;
	cdnImagesCache: string;
	appShellEnabled: boolean;
	isDev: boolean;
}

export type ISwMessageToWorker =
	| { type: 'SKIP_WAITING' }
	| { type: 'GET_INFO' }
	| { type: 'ENABLE_APP_SHELL' }
	| {
			type: 'CLEAR_CACHES';
			scope: 'offline-bundle' | 'all';
	  };

export type ISwMessageFromWorker = { type: 'INFO'; info: ISwInfo } | { type: 'APP_SHELL_ENABLED'; enabled: boolean } | { type: 'CACHES_CLEARED' };

/** ensures baseUrl always starts and ends with a single forward slash. */
export function normalizeBaseUrl(baseUrl: string): string {
	let normalized = baseUrl.trim();
	if (!normalized || normalized === '/') {
		return '/';
	}
	if (!normalized.startsWith('/')) {
		normalized = `/${normalized}`;
	}
	if (!normalized.endsWith('/')) {
		normalized = `${normalized}/`;
	}
	return normalized;
}

/** returns true only for cacheable external League CDN asset URLs (excluding wiki articles). */
export function isCacheableCdnUrl(url: URL): boolean {
	if (url.protocol !== 'https:') {
		return false;
	}
	if (url.hostname === 'ddragon.leagueoflegends.com') {
		return url.pathname.startsWith('/cdn/');
	}
	if (url.hostname === 'raw.communitydragon.org') {
		return true;
	}
	if (url.hostname === 'wiki.leagueoflegends.com') {
		return url.pathname.startsWith('/en-us/images/');
	}
	return false;
}

const IMAGE_EXTENSION_RE = /\.(?:png|webp|svg|jpe?g|gif|avif)$/i;

/** returns true if a URL pathname ends with a supported raster or vector image extension. */
export function isValidImagePathname(pathname: string): boolean {
	return IMAGE_EXTENSION_RE.test(pathname);
}

/** returns true for versioned caches owned by this service worker or the legacy monthly CDN cache. */
export function isLegacyOrAppCache(cacheName: string): boolean {
	return cacheName.startsWith(APP_SHELL_CACHE_PREFIX) || cacheName.startsWith(CDN_IMAGES_CACHE_PREFIX);
}
