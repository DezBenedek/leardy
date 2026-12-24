import { byteSize } from './settings-ui';
import { clearStoredPiperVoices, getStoredPiperVoiceBytes } from '$lib/pronunciation/piper-tts';
import { clearAllPhonemeCache, getPhonemeCacheBytes } from '$lib/pronunciation/phoneme-coach';

export interface StorageInfo {
	lib: number;
	scope: number;
	seen: number;
	/* Letöltött Piper felolvasó hangok (OPFS), bájtban. */
	aiVoices: number;
	/* Letöltött fonéma analizáló modellek (Cache Storage), bájtban. */
	aiPhoneme: number;
	total: number;
}

export function emptyStorageInfo(): StorageInfo {
	return { lib: 0, scope: 0, seen: 0, aiVoices: 0, aiPhoneme: 0, total: 0 };
}

export async function refreshStorageInfo(): Promise<StorageInfo> {
	if (typeof localStorage === 'undefined') return emptyStorageInfo();
	let lib = 0;
	let scope = 0;
	let seen = 0;
	try {
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i) ?? '';
			const size = byteSize(localStorage.getItem(k));
			// Az offline könyvtár kulcsa felhasználónként változik (leardy-library:<owner>).
			if (k.startsWith('leardy-library')) {
				lib += size;
			} else if (k === 'leardy-scope') {
				scope += size;
			} else if (
				k.startsWith('leardy-seen-') ||
				k.startsWith('leardy-seen') ||
				k.startsWith('leardy-reminder-') ||
				k.startsWith('leardy-notif-')
			) {
				seen += size;
			}
		}
	} catch {
		// a helyi tárhely nem olvasható, az AI-részeket azért még megpróbáljuk lekérni
	}
	const [aiVoices, aiPhoneme] = await Promise.all([
		getStoredPiperVoiceBytes().catch(() => 0),
		getPhonemeCacheBytes().catch(() => 0)
	]);
	return { lib, scope, seen, aiVoices, aiPhoneme, total: lib + scope + seen + aiVoices + aiPhoneme };
}

export function clearOfflineLibrary(): void {
	try {
		const keys: string[] = [];
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (k && k.startsWith('leardy-library')) keys.push(k);
		}
		for (const k of keys) localStorage.removeItem(k);
	} catch {
		// tárhely nem elérhető
	}
}

export async function clearAllCache(): Promise<void> {
	try {
		const keys: string[] = [];
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (k && k.startsWith('leardy-')) keys.push(k);
		}
		for (const k of keys) {
			if (k === 'leardy-settings' || k === 'leardy-theme' || k === 'leardy-whatsnew-seen') continue;
			localStorage.removeItem(k);
		}
	} catch {
		// tárhely nem elérhető
	}
	// Az AI-modelleket is töröljük, különben a „teljes ürítés” után is megmaradnának.
	await Promise.allSettled([clearAllPhonemeCache(), clearStoredPiperVoices()]);
}
