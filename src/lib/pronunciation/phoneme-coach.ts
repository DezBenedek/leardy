import { browser } from '$app/environment';
import type { Lang, LoadProgress, PhonemeCoach } from 'phoneme-engine';

let sharedCoach: PhonemeCoach | null = null;
const loadedLangs = new Set<Lang>();
const loadingPromises = new Map<Lang, Promise<void>>();

export function getPhonemeAssetBaseUrl(): string {
	const custom = import.meta.env.VITE_PHONEME_ASSETS_URL as string | undefined;
	return (custom && custom.trim() ? custom.trim() : '/phoneme-assets').replace(/\/+$/, '');
}

export async function getSharedPhonemeCoach(): Promise<PhonemeCoach> {
	if (!browser) throw new Error('A kiejtésgyakorló csak böngészőben érhető el.');
	if (!sharedCoach) {
		const { createPhonemeCoach } = await import('phoneme-engine');
		sharedCoach = createPhonemeCoach({ assetBaseUrl: getPhonemeAssetBaseUrl() });
	}
	return sharedCoach;
}

export function isPhonemeLangLoaded(lang: Lang): boolean {
	return loadedLangs.has(lang);
}

export async function ensurePhonemeLanguage(
	lang: Lang,
	onProgress?: (p: LoadProgress) => void
): Promise<PhonemeCoach> {
	const coach = await getSharedPhonemeCoach();
	if (loadedLangs.has(lang)) return coach;
	const existing = loadingPromises.get(lang);
	if (existing) {
		await existing;
		return coach;
	}
	const task = coach
		.loadLanguage(lang, onProgress)
		.then(() => {
			loadedLangs.add(lang);
		})
		.catch((err) => {
			// Hibánál ne maradjon bent sérült worker-példány újrapróbáláskor.
			try {
				sharedCoach?.destroy();
			} catch {
				// figyelmen kívül hagyva
			}
			sharedCoach = null;
			loadedLangs.clear();
			throw err;
		})
		.finally(() => {
			loadingPromises.delete(lang);
		});
	loadingPromises.set(lang, task);
	await task;
	return coach;
}
