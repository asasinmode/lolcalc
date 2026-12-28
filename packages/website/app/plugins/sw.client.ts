export default defineNuxtPlugin((nuxtApp) => {
	const router = useRouter();
	setPwaBaseUrl(useRuntimeConfig().app.baseURL);
	nuxtApp.hook('app:mounted', () => {
		initPwa({
			onLaunchNavigate(path) {
				router.push(path);
			},
		});
	});
});
