import { browser } from '$app/environment';
import type { Lang, LoadProgress, PhonemeCoach } from 'phoneme-engine';

export const PHONEME_CACHE_NAME = 'phoneme-engine-v1';
export const PHONEME_CORE_SIZE_MB = 80;

export interface PhonemeLanguageInfo {
	lang: 'en' | 'de' | 'it';
	title: string;
	approxSizeMb: number;
}

export const PHONEME_LANGUAGES: PhonemeLanguageInfo[] = [
	{ lang: 'en', title: 'Angol', approxSizeMb: 11 },
	{ lang: 'de', title: 'Német', approxSizeMb: 13 },
	{ lang: 'it', title: 'Olasz', approxSizeMb: 5 }
];

export interface PhonemeCacheStatus {
	coreCached: boolean;
	languages: Record<'en' | 'de' | 'it', boolean>;
}

let sharedCoach: PhonemeCoach | null = null;
const loadedLangs = new Set<Lang>();
const loadingPromises = new Map<Lang, Promise<void>>();

export function getPhonemeAssetBaseUrl(): string {
	const custom = import.meta.env.VITE_PHONEME_ASSETS_URL as string | undefined;
	return (custom && custom.trim() ? custom.trim() : '/phoneme-assets').replace(/\/+$/, '');
}

function absoluteAssetBaseUrl(): string {
	const base = getPhonemeAssetBaseUrl();
	if (!browser) return base;
	return new URL(base, window.location.href).href.replace(/\/+$/, '');
}

function resetSharedCoach(): void {
	try {
		sharedCoach?.destroy();
	} catch {
		// figyelmen kívül hagyva
	}
	sharedCoach = null;
	loadedLangs.clear();
}

const PHONEME_CORE_FILES = [
	'meta/contrast_meta.json',
	'feedback_hu.json',
	'starter_words.json',
	'wasm/pronunciada-wasm-main.js',
	'wasm/pronunciada-wasm-main.wasm',
	'ort/ort-wasm-simd-threaded.wasm',
	'models/model.q4.scoring.onnx'
] as const;

export async function getPhonemeCacheStatus(): Promise<PhonemeCacheStatus> {
	const empty: PhonemeCacheStatus = {
		coreCached: false,
		languages: { en: false, de: false, it: false }
	};
	if (!browser || typeof caches === 'undefined') return empty;
	try {
		const cache = await caches.open(PHONEME_CACHE_NAME);
		const base = absoluteAssetBaseUrl();
		const lexFile = (l: 'en' | 'de' | 'it') => `${base}/lex/${l}.tsv.gz`;
		const [modelHit, wasmHit, ortHit, enHit, deHit, itHit, enLex, deLex, itLex] = await Promise.all([
			cache.match(`${base}/models/model.q4.scoring.onnx`),
			cache.match(`${base}/wasm/pronunciada-wasm-main.wasm`),
			cache.match(`${base}/ort/ort-wasm-simd-threaded.wasm`),
			cache.match(`${base}/models/pronunciada-en.bin`),
			cache.match(`${base}/models/pronunciada-de.bin`),
			cache.match(`${base}/models/pronunciada-it.bin`),
			cache.match(lexFile('en')),
			cache.match(lexFile('de')),
			cache.match(lexFile('it'))
		]);
		return {
			coreCached: Boolean(modelHit && wasmHit && ortHit),
			languages: {
				en: Boolean(enHit && enLex),
				de: Boolean(deHit && deLex),
				it: Boolean(itHit && itLex)
			}
		};
	} catch {
		return empty;
	}
}

/** Az összes közös alapmodell-fájl letöltése a Cache Storage-ba (nyelv letöltése nélkül). */
export async function downloadPhonemeCore(onProgress?: (fraction: number) => void): Promise<void> {
	if (!browser || typeof caches === 'undefined') {
		throw new Error('A böngésző nem támogatja a helyi gyorsítótárat.');
	}
	const cache = await caches.open(PHONEME_CACHE_NAME);
	const base = absoluteAssetBaseUrl();
	// Közelítő összméret (bájt), hogy a folyamatsáv egyenletesen haladjon a fájlok között.
	const estTotal = 80_475_000;
	let completedBytes = 0;

	for (const rel of PHONEME_CORE_FILES) {
		const url = `${base}/${rel}`;
		const hit = await cache.match(url);
		if (hit) {
			const buf = await hit.arrayBuffer();
			completedBytes += buf.byteLength;
			onProgress?.(Math.min(0.99, completedBytes / estTotal));
			continue;
		}
		const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
		if (!resp.ok) {
			throw new Error(`Nem sikerült letölteni: ${rel} (HTTP ${resp.status})`);
		}
		if (!resp.body) {
			const buf = new Uint8Array(await resp.arrayBuffer());
			await cache.put(url, new Response(buf.slice()));
			completedBytes += buf.byteLength;
			onProgress?.(Math.min(0.99, completedBytes / estTotal));
			continue;
		}
		const reader = resp.body.getReader();
		const chunks: Uint8Array[] = [];
		let got = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			got += value.byteLength;
			onProgress?.(Math.min(0.99, (completedBytes + got) / estTotal));
		}
		const merged = new Uint8Array(got);
		let offset = 0;
		for (const c of chunks) {
			merged.set(c, offset);
			offset += c.byteLength;
		}
		await cache.put(url, new Response(merged.slice()));
		completedBytes += got;
		onProgress?.(Math.min(0.99, completedBytes / estTotal));
	}
	onProgress?.(1);
}

export async function removePhonemeLanguage(lang: 'en' | 'de' | 'it'): Promise<void> {
	if (!browser || typeof caches === 'undefined') return;
	resetSharedCoach();
	const cache = await caches.open(PHONEME_CACHE_NAME);
	const base = absoluteAssetBaseUrl();
	await Promise.all([
		cache.delete(`${base}/models/pronunciada-${lang}.bin`),
		cache.delete(`${base}/adapters/${lang}.json`),
		cache.delete(`${base}/adapters/${lang}.f32`),
		cache.delete(`${base}/lex/${lang}.tsv.gz`)
	]);
}

export async function clearAllPhonemeCache(): Promise<void> {
	if (!browser || typeof caches === 'undefined') return;
	resetSharedCoach();
	await caches.delete(PHONEME_CACHE_NAME);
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
			resetSharedCoach();
			throw err;
		})
		.finally(() => {
			loadingPromises.delete(lang);
		});
	loadingPromises.set(lang, task);
	await task;
	return coach;
}
