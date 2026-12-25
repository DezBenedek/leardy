import { browser } from '$app/environment';
import type { CoachingResult, Lang, LoadProgress, PhonemeCoach, ScoreOptions } from 'phoneme-engine';
import { runAiExclusive } from './ai-gate';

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

/* Tétlenség után a worker ONNX szálkészletével együtt leáll: addig csak a
   memóriát foglalja, és a gépet is feleslegesen tartja ébren. */
const PHONEME_IDLE_RELEASE_MS = 60_000;
let idleReleaseTimer: ReturnType<typeof setTimeout> | null = null;

function cancelIdleRelease(): void {
	if (idleReleaseTimer !== null) {
		clearTimeout(idleReleaseTimer);
		idleReleaseTimer = null;
	}
}

/** A fonéma worker 60 másodperc tétlenség utáni automatikus leállításának ütemezése. */
export function schedulePhonemeCoachRelease(): void {
	cancelIdleRelease();
	if (!sharedCoach) return;
	idleReleaseTimer = setTimeout(() => {
		idleReleaseTimer = null;
		resetSharedCoach();
	}, PHONEME_IDLE_RELEASE_MS);
}

export function getPhonemeAssetBaseUrl(): string {
	const custom = import.meta.env.VITE_PHONEME_ASSETS_URL as string | undefined;
	// Alapból a Leardy repó models mappájából tölti a böngésző (ráadásul a Cache Storage-ba gyorsítótárazza);
	// helyi fejlesztéshez a .env-ben a VITE_PHONEME_ASSETS_URL=/phoneme-assets felülírja a Vite helyi kiszolgálására.
	return (
		custom && custom.trim()
			? custom.trim()
			: 'https://raw.githubusercontent.com/DezBenedek/leardy/main/models'
	).replace(/\/+$/, '');
}

function absoluteAssetBaseUrl(): string {
	const base = getPhonemeAssetBaseUrl();
	if (!browser) return base;
	return new URL(base, window.location.href).href.replace(/\/+$/, '');
}

function resetSharedCoach(): void {
	cancelIdleRelease();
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
		// Végződésre keresünk, így az alap-URL esetleges eltérése (relatív vagy CDN cím) sem töri meg a felismerést.
		const urls = (await cache.keys()).map((request) => request.url);
		const has = (relativePath: string) => urls.some((url) => url.endsWith(`/${relativePath}`));
		return {
			coreCached:
				has('models/model.q4.scoring.onnx') &&
				has('wasm/pronunciada-wasm-main.wasm') &&
				has('ort/ort-wasm-simd-threaded.wasm'),
			languages: {
				en: has('models/pronunciada-en.bin') && has('lex/en.tsv.gz'),
				de: has('models/pronunciada-de.bin') && has('lex/de.tsv.gz'),
				it: has('models/pronunciada-it.bin') && has('lex/it.tsv.gz')
			}
		};
	} catch {
		return empty;
	}
}

/** A fonéma modellek összes mérete bájtban (Cache Storage). */
export async function getPhonemeCacheBytes(): Promise<number> {
	if (!browser || typeof caches === 'undefined') return 0;
	try {
		const cache = await caches.open(PHONEME_CACHE_NAME);
		let total = 0;
		for (const request of await cache.keys()) {
			const response = await cache.match(request);
			if (response) total += (await response.blob()).size;
		}
		return total;
	} catch {
		return 0;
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
	cancelIdleRelease();
	if (!sharedCoach) {
		const { createPhonemeCoach } = await import('phoneme-engine');
		// Egy szál elég a rövid szavak pontozásához; a több szál csak a terhelést növeli.
		sharedCoach = createPhonemeCoach({ assetBaseUrl: getPhonemeAssetBaseUrl(), preferredThreads: 1 });
	}
	return sharedCoach;
}

export function isPhonemeLangLoaded(lang: Lang): boolean {
	return loadedLangs.has(lang);
}

export function resetPhonemeCoach(): void {
	resetSharedCoach();
}

export function isFatalCoachError(err: unknown): boolean {
	const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
	return (
		msg.includes('crashed') ||
		msg.includes('destroyed') ||
		msg.includes('wasm abort') ||
		msg.includes('out of memory') ||
		msg.includes('memory access out of bounds')
	);
}

export async function ensurePhonemeLanguage(
	lang: Lang,
	onProgress?: (p: LoadProgress) => void
): Promise<PhonemeCoach> {
	const coach = await getSharedPhonemeCoach();
	if (loadedLangs.has(lang) && sharedCoach === coach) return coach;
	const existing = loadingPromises.get(lang);
	if (existing) {
		await existing;
		return await getSharedPhonemeCoach();
	}
	const task = coach
		.loadLanguage(lang, onProgress)
		.then(() => {
			if (sharedCoach === coach) {
				loadedLangs.add(lang);
			}
		})
		.catch((err) => {
			// Hibánál ne maradjon bent sérült worker-példány újrapróbáláskor.
			if (sharedCoach === coach) resetSharedCoach();
			throw err;
		})
		.finally(() => {
			if (loadingPromises.get(lang) === task) {
				loadingPromises.delete(lang);
			}
		});
	loadingPromises.set(lang, task);
	await task;
	if (sharedCoach !== coach) {
		return ensurePhonemeLanguage(lang, onProgress);
	}
	schedulePhonemeCoachRelease();
	return coach;
}

/** Pontozás a közös AI-kapun át, a nyelv szükség szerinti újratöltésével és
 *  tétlenségi időzítővel: a közvetlen coach.scoreAudio helyett használandó. */
export async function scoreWithPhonemeCoach(
	audio: Float32Array,
	word: string,
	lang: Lang,
	opts?: ScoreOptions
): Promise<CoachingResult> {
	cancelIdleRelease();
	try {
		return await runAiExclusive(async () => {
			const coach = await ensurePhonemeLanguage(lang);
			cancelIdleRelease();
			return coach.scoreAudio(audio, word, lang, opts);
		});
	} finally {
		schedulePhonemeCoachRelease();
	}
}
