export default defineNuxtPlugin((nuxtApp) => {
	const router = useRouter();
	setPwaBaseUrl(useRuntimeConfig().app.baseURL);
	nuxtApp.hook('app:mounted', () => {
		initPwa({
			onLaunchNavigate(path) {
				void router.push(path);
			},
		});
	});
});
