/**
 * Kézi frissítés a névjegykártyáról: rákeresi az új kiadást, majd újratölti az oldalt.
 * Új worker aktiválódásakor a controllerchange figyelő hamarabb újratölt; ha nem történt
 * változás, a biztonsági időzítő tölti újra néhány másodperc múlva.
 */
export async function refreshAppNow(): Promise<void> {
	if (!navigator.serviceWorker) {
		window.location.reload();
		return;
	}
	const wasControlled = !!navigator.serviceWorker.controller;
	try {
		const registration = await navigator.serviceWorker.getRegistration('/');
		await registration?.update();
	} catch {
		// a frissítéskeresés hibája nem akadályozza meg az újratöltést
	}
	if (!wasControlled) {
		window.location.reload();
		return;
	}
	setTimeout(() => window.location.reload(), 6000);
}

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
