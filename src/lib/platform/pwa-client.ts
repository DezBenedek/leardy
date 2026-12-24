/** Frissítés-ellenőrzés látható alkalmazásnál; új kiadás vezérlőváltásakor egyszer újratölt, hogy ne fusson tovább a régi kód. */
export function startPwaUpdates(): () => void {
	if (!navigator.serviceWorker) return () => {};
	let registration: ServiceWorkerRegistration | undefined;
	let stopped = false;
	let updating = false;
	let refreshing = false;
	let checkedAt = Date.now();
	// Csak akkor töltünk újra, ha már volt vezérlő worker (első telepítésnél nem kell).
	const hadController = !!navigator.serviceWorker.controller;
	const onControllerChange = () => {
		if (!hadController || refreshing) return;
		refreshing = true;
		window.location.reload();
	};
	navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
	const check = () => {
		if (!registration || stopped || updating || document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - checkedAt < 60_000) return;
		checkedAt = Date.now();
		updating = true;
		void registration.update().catch(() => undefined).finally(() => { updating = false; });
	};
	// A register már ellenőrzi a kiadást; utána nem kérjük le rögtön másodszor.
	void navigator.serviceWorker.register('/service-worker.js', { scope: '/', updateViaCache: 'none' })
		.then((value) => { if (!stopped) registration = value; })
		.catch((error: unknown) => { console.warn('PWA-regisztrációs hiba', error); });
	document.addEventListener('visibilitychange', check);
	window.addEventListener('online', check);
	return () => {
		stopped = true;
		document.removeEventListener('visibilitychange', check);
		window.removeEventListener('online', check);
		navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
	};
}
