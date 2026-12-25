import { browser } from '$app/environment';
import type {
	CoachingResult,
	Lang,
	LiveOptions,
	LiveSession,
	LoadProgress,
	PhonemeCoach,
	ScoreOptions,
	SileroTrimOptions,
	SileroVadOptions,
	VadSegment,
	VadStream
} from 'phoneme-engine';
import {
	LOW_VOLUME_RAW_PEAK,
	SAMPLE_RATE,
	trimAndNormalize,
	type ProcessedRecording
} from 'phoneme-engine/core';
import { loadSettings, saveSettings, type PronRecordMode } from '$lib/state/settings';
import { runAiExclusive } from './ai-gate';

export const PHONEME_CACHE_NAME = 'phoneme-engine-v1';
export const PHONEME_CORE_SIZE_MB = 80;
export const SILERO_VAD_MODEL_PATH = 'models/silero_vad_v5.onnx';
export const SILERO_VAD_SIZE_MB = 2.1;

export type PronunciationRecordMode = PronRecordMode;

const RECORD_MODE_STORAGE_KEY = 'leardy-pronunciation-record-mode';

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
	vadCached: boolean;
	languages: Record<'en' | 'de' | 'it', boolean>;
}

let sharedCoach: PhonemeCoach | null = null;
const loadedLangs = new Set<Lang>();
const loadingPromises = new Map<Lang, Promise<void>>();
let activeLiveSessions = 0;
let activeVadStreams = 0;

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
	if (!sharedCoach || activeLiveSessions > 0 || activeVadStreams > 0) return;
	idleReleaseTimer = setTimeout(() => {
		idleReleaseTimer = null;
		if (activeLiveSessions === 0 && activeVadStreams === 0) resetSharedCoach();
	}, PHONEME_IDLE_RELEASE_MS);
}

export function getPhonemeAssetBaseUrl(): string {
	const custom = import.meta.env.VITE_PHONEME_ASSETS_URL as string | undefined;
	// Alapból a saját /phoneme-assets proxyn át töltődik a Leardy repó models mappájából
	// (a raw GitHub a modul és wasm fájlokat hibás MIME-típussal adja, ezért kell a proxy).
	// Helyi fejlesztésben ugyanezt az utat a Vite szolgálja ki a project_phoneme mappából.
	return (custom && custom.trim() ? custom.trim() : '/phoneme-assets').replace(/\/+$/, '');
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
	activeLiveSessions = 0;
	activeVadStreams = 0;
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
		vadCached: false,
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
			vadCached: has(SILERO_VAD_MODEL_PATH),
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

/** Ellenőrzi, hogy a Silero VAD v5 modell már le van-e töltve a helyi gyorsítótárba. */
export async function isSileroVadCached(): Promise<boolean> {
	if (!browser || typeof caches === 'undefined') return false;
	try {
		const cache = await caches.open(PHONEME_CACHE_NAME);
		const urls = (await cache.keys()).map((request) => request.url);
		return urls.some((url) => url.endsWith(`/${SILERO_VAD_MODEL_PATH}`));
	} catch {
		return false;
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

/** A Silero VAD v5 modell (~2,1 MB) külön letöltése a Cache Storage-ba. */
export async function downloadSileroVad(onProgress?: (fraction: number) => void): Promise<void> {
	if (!browser || typeof caches === 'undefined') {
		throw new Error('A böngésző nem támogatja a helyi gyorsítótárat.');
	}
	const cache = await caches.open(PHONEME_CACHE_NAME);
	const base = absoluteAssetBaseUrl();
	const url = `${base}/${SILERO_VAD_MODEL_PATH}`;
	const hit = await cache.match(url);
	if (hit) {
		onProgress?.(1);
		return;
	}
	const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
	if (!resp.ok) {
		throw new Error(`Nem sikerült letölteni a Silero VAD v5 modellt (HTTP ${resp.status}).`);
	}
	const estTotal = Number(resp.headers.get('content-length')) || 2_204_103;
	if (!resp.body) {
		const buf = new Uint8Array(await resp.arrayBuffer());
		await cache.put(url, new Response(buf.slice()));
		onProgress?.(1);
		return;
	}
	const reader = resp.body.getReader();
	const chunks: Uint8Array[] = [];
	let got = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		got += value.byteLength;
		onProgress?.(Math.min(0.99, got / estTotal));
	}
	const merged = new Uint8Array(got);
	let offset = 0;
	for (const c of chunks) {
		merged.set(c, offset);
		offset += c.byteLength;
	}
	await cache.put(url, new Response(merged.slice()));
	onProgress?.(1);
}

/** A Silero VAD v5 modell törlése a helyi gyorsítótárból és a futó workerből. */
export async function removeSileroVad(): Promise<void> {
	if (!browser || typeof caches === 'undefined') return;
	resetSharedCoach();
	const cache = await caches.open(PHONEME_CACHE_NAME);
	const base = absoluteAssetBaseUrl();
	await cache.delete(`${base}/${SILERO_VAD_MODEL_PATH}`);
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
		// Egy szál elég a rövid szavak és mondatok pontozásához; a keepSingleLanguage nyelvváltáskor felszabadítja az előző nyelvet.
		sharedCoach = createPhonemeCoach({
			assetBaseUrl: getPhonemeAssetBaseUrl(),
			preferredThreads: 1,
			keepSingleLanguage: true
		});
	}
	return sharedCoach;
}

export function isPhonemeLangLoaded(lang: Lang): boolean {
	return loadedLangs.has(lang);
}

/**
 * Eldönti, hogy az eszközön alapértelmezettként érdemes-e bekapcsolni a kéz nélküli
 * (automatikus Silero VAD) figyelést. Csak a kifejezetten gyenge telefonokon indul
 * kézi felvétel gombbal, de a felhasználó bármikor átválthat.
 */
export function canUseHandsFreeDefault(): boolean {
	if (!browser || typeof navigator === 'undefined') return false;
	const cores = navigator.hardwareConcurrency ?? 0;
	const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
	if (typeof mem === 'number' && mem <= 2) return false;
	if (cores > 0 && cores <= 2) return false;
	if (isMobile && typeof mem === 'number' && mem <= 3 && cores > 0 && cores <= 4) return false;
	return true;
}

export function resolvePronunciationRecordMode(
	saved: PronRecordMode | null | undefined
): PronunciationRecordMode {
	if (saved === 'auto' || saved === 'manual') return saved;
	if (browser) {
		try {
			const legacy = localStorage.getItem(RECORD_MODE_STORAGE_KEY);
			if (legacy === 'auto' || legacy === 'manual') return legacy;
		} catch {
			// localStorage nem érhető el
		}
	}
	return canUseHandsFreeDefault() ? 'auto' : 'manual';
}

export function loadPronunciationRecordMode(): PronunciationRecordMode {
	if (!browser) return 'auto';
	return resolvePronunciationRecordMode(loadSettings().pronRecordMode);
}

export function savePronunciationRecordMode(mode: PronunciationRecordMode): void {
	if (!browser) return;
	const current = loadSettings();
	saveSettings({ ...current, pronRecordMode: mode });
	try {
		localStorage.setItem(RECORD_MODE_STORAGE_KEY, mode);
	} catch {
		// localStorage nem érhető el
	}
}

/**
 * Eldönti, hogy az eszköz elég erős-e a valós idejű (live) mondatkövetéshez.
 * Gyengébb gépeken vagy kevés RAM-mal rendelkező mobilokon kikapcsoljuk a live
 * inferenciát, hogy felvétel közben ne akadjon meg a hangrögzítés.
 */
export function canUseLiveTracking(): boolean {
	if (!browser || typeof navigator === 'undefined') return false;
	const cores = navigator.hardwareConcurrency ?? 0;
	const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
	if (typeof mem === 'number' && mem <= 4) return false;
	if (cores <= 4) return false;
	if (isMobile && cores <= 6) return false;
	return true;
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
				// A keepSingleLanguage miatt egyszerre mindig csak az utoljára betöltött nyelv marad a memóriában.
				loadedLangs.clear();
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

/** Valós idejű mondatkövető munkamenet indítása tétlenségvédelemmel.
 *  A visszaadott session finish()/cancel() hívása engedi el a worker-védelmet. */
export async function startLiveWithPhonemeCoach(
	text: string,
	lang: Lang,
	opts?: LiveOptions
): Promise<LiveSession> {
	cancelIdleRelease();
	activeLiveSessions += 1;
	let released = false;
	const release = () => {
		if (released) return;
		released = true;
		activeLiveSessions = Math.max(0, activeLiveSessions - 1);
		schedulePhonemeCoachRelease();
	};
	try {
		const raw = await runAiExclusive(async () => {
			const coach = await ensurePhonemeLanguage(lang);
			cancelIdleRelease();
			return coach.startLive(text, lang, opts);
		});
		return {
			sessionId: raw.sessionId,
			initialState: raw.initialState,
			feed: (chunk16k) => raw.feed(chunk16k),
			async finish(strictness?: number) {
				try {
					return await raw.finish(strictness);
				} finally {
					release();
				}
			},
			async cancel() {
				try {
					await raw.cancel();
				} finally {
					release();
				}
			}
		};
	} catch (err) {
		release();
		throw err;
	}
}

/** Streaming Silero VAD v5 munkamenet létrehozása tétlenségvédelemmel.
 *  A visszaadott stream close() hívása engedi el a worker-védelmet. */
export async function createVadStreamWithPhonemeCoach(opts?: SileroVadOptions): Promise<VadStream> {
	cancelIdleRelease();
	activeVadStreams += 1;
	let released = false;
	const release = () => {
		if (released) return;
		released = true;
		activeVadStreams = Math.max(0, activeVadStreams - 1);
		schedulePhonemeCoachRelease();
	};
	try {
		const raw = await runAiExclusive(async () => {
			const coach = await getSharedPhonemeCoach();
			cancelIdleRelease();
			return coach.createVadStream(opts);
		});
		return {
			streamId: raw.streamId,
			feed: (chunk16k) => raw.feed(chunk16k),
			reset: () => raw.reset(),
			async close() {
				try {
					await raw.close();
				} finally {
					release();
				}
			}
		};
	} catch (err) {
		release();
		throw err;
	}
}

/** Offline Silero VAD v5 beszédszakasz-keresés a közös AI-kapun keresztül. */
export async function detectSpeechWithPhonemeCoach(
	pcm16k: Float32Array,
	opts?: SileroTrimOptions
): Promise<VadSegment[]> {
	cancelIdleRelease();
	try {
		return await runAiExclusive(async () => {
			const coach = await getSharedPhonemeCoach();
			cancelIdleRelease();
			return coach.detectSpeech(pcm16k, opts);
		});
	} finally {
		schedulePhonemeCoachRelease();
	}
}

export interface PreparedSpeechAudio extends ProcessedRecording {
	/** Valódi beszéd becsült hossza másodpercben (csend-párnázás nélkül). */
	speechDurationS: number;
	/** Igaz, ha nem érzékelhető értékelhető beszéd. */
	noSpeech: boolean;
	/** Igaz, ha a jel túlvezérelt volt. */
	clipping: boolean;
	/** Igaz, ha Silero VAD v5 szegmentálás alapján készült a vágás. */
	usedSilero: boolean;
}

function roundTo(val: number, decimals: number): number {
	const f = 10 ** decimals;
	return Math.round(val * f) / f;
}

/**
 * A Silero VAD által talált beszédszakaszok körüli pontos vágás, 0,25 s pre/post-roll
 * védelemmel a szóeleji (/θ, f, s, h, p, t, k/) és szóvégi mássalhangzókhoz,
 * lágy peak normalizálással és 0,15 s csend-párnázással.
 * Kliens oldalon fut, így a visszajátszható `lastAudio` és a pontozott jel időben 1:1 egyezik.
 */
function trimAndNormalizeWithSegments(
	rawInput: Float32Array,
	segments: VadSegment[],
	opts: SileroTrimOptions = {}
): ProcessedRecording & { speechDurationS: number } {
	const prePadS = opts.prePadS ?? 0.25;
	const postPadS = opts.postPadS ?? 0.25;
	const silencePadS = opts.silencePadS ?? 0.15;
	const targetPeak = opts.targetPeak ?? 0.7;
	const maxGain = opts.maxGain ?? 6.0;
	const minSpeechPeak = 0.015;

	const rawDurationS = roundTo(rawInput.length / SAMPLE_RATE, 3);
	let rawPeak = 0;
	let sum = 0;
	for (let i = 0; i < rawInput.length; i++) {
		const v = rawInput[i];
		const av = Math.abs(v);
		if (av > rawPeak) rawPeak = av;
		sum += v;
	}

	const raw = new Float32Array(rawInput.length);
	const mean = rawInput.length > 0 ? sum / rawInput.length : 0;
	for (let i = 0; i < rawInput.length; i++) {
		raw[i] = rawInput[i] - mean;
	}

	const firstStart = segments[0].startS;
	const lastEnd = segments[segments.length - 1].endS;
	const s0 = Math.max(0, Math.floor((firstStart - prePadS) * SAMPLE_RATE));
	const s1 = Math.min(raw.length, Math.ceil((lastEnd + postPadS) * SAMPLE_RATE));

	const speech = raw.slice(s0, s1);
	const trimmed = s0 > 0 || s1 < raw.length;

	let speechPeak = 0;
	for (let i = 0; i < speech.length; i++) {
		const av = Math.abs(speech[i]);
		if (av > speechPeak) speechPeak = av;
	}

	let gain = 1.0;
	if (speechPeak >= minSpeechPeak) {
		if (speechPeak < targetPeak) {
			gain = Math.min(maxGain, targetPeak / speechPeak);
		} else if (speechPeak > 0.95) {
			gain = 0.9 / speechPeak;
		}
		if (gain !== 1.0) {
			for (let i = 0; i < speech.length; i++) speech[i] *= gain;
		}
	}

	// 10 ms szélső be-/kiúszás a kattanások elkerülésére.
	const fadeN = Math.min(Math.floor(0.01 * SAMPLE_RATE), Math.floor(speech.length / 2));
	if (fadeN > 0) {
		for (let i = 0; i < fadeN; i++) {
			const ramp = fadeN === 1 ? 0 : i / (fadeN - 1);
			speech[i] *= ramp;
			speech[speech.length - 1 - i] *= ramp;
		}
	}

	const padN = Math.round(silencePadS * SAMPLE_RATE);
	const totalLen = speech.length + 2 * padN;
	const audio = new Float32Array(totalLen);
	let peak = 0;
	let rmsAcc = 0;
	for (let i = 0; i < speech.length; i++) {
		const clamped = Math.max(-1, Math.min(1, speech[i]));
		audio[padN + i] = clamped;
		const av = Math.abs(clamped);
		if (av > peak) peak = av;
		rmsAcc += speech[i] * speech[i];
	}
	const rms = speech.length > 0 ? Math.sqrt(rmsAcc / speech.length) : 0;

	return {
		audio,
		sampleRate: SAMPLE_RATE,
		durationS: roundTo(totalLen / SAMPLE_RATE, 3),
		rawDurationS,
		rawPeak: roundTo(rawPeak, 4),
		peak: roundTo(peak, 4),
		rms: roundTo(rms, 4),
		padS: silencePadS,
		trimmed,
		normalizedGain: roundTo(gain, 2),
		lowVolumeWarning: rawPeak < LOW_VOLUME_RAW_PEAK,
		speechDurationS: roundTo(Math.max(0, lastEnd - firstStart), 3)
	};
}

/**
 * Nyers 16 kHz mono felvétel előkészítése pontozáshoz és visszahallgatáshoz:
 * elsődlegesen Silero VAD v5 szegmentálással (0,25 s pre/post-roll védelemmel),
 * hiba vagy offline állapot esetén zökkenőmentes RMS tartalékkal.
 */
export async function preprocessAudioForScoring(
	rawPcm16k: Float32Array,
	opts: SileroTrimOptions & { useSilero?: boolean } = {}
): Promise<PreparedSpeechAudio> {
	if (!rawPcm16k || rawPcm16k.length === 0) {
		const empty = trimAndNormalize(new Float32Array(0), { sampleRate: SAMPLE_RATE });
		return {
			...empty,
			speechDurationS: 0,
			noSpeech: true,
			clipping: false,
			usedSilero: false
		};
	}

	let rawPeak = 0;
	for (let i = 0; i < rawPcm16k.length; i++) {
		const av = Math.abs(rawPcm16k[i]);
		if (av > rawPeak) rawPeak = av;
	}

	const trySilero = opts.useSilero !== false;
	if (trySilero) {
		try {
			const segments = await detectSpeechWithPhonemeCoach(rawPcm16k, opts);
			if (segments.length > 0) {
				const processed = trimAndNormalizeWithSegments(rawPcm16k, segments, opts);
				return {
					...processed,
					noSpeech: processed.rawPeak < 0.015 || processed.speechDurationS < 0.12,
					clipping: processed.rawPeak >= 0.98,
					usedSilero: true
				};
			}
			// A Silero nem talált emberi beszédet: ha a jel ráadásul halk, tényleg csend/zaj volt.
			if (rawPeak < 0.035) {
				const empty = trimAndNormalize(new Float32Array(0), { sampleRate: SAMPLE_RATE });
				return {
					...empty,
					rawDurationS: roundTo(rawPcm16k.length / SAMPLE_RATE, 3),
					rawPeak: roundTo(rawPeak, 4),
					speechDurationS: 0,
					noSpeech: true,
					clipping: false,
					usedSilero: true
				};
			}
		} catch {
			// Silero VAD nem elérhető (pl. offline régi gyorsítótár): esik vissza RMS-re.
		}
	}

	const fallback = trimAndNormalize(rawPcm16k, { sampleRate: SAMPLE_RATE });
	const speechDurationS = roundTo(Math.max(0, fallback.durationS - 2 * fallback.padS), 3);
	return {
		...fallback,
		speechDurationS,
		noSpeech: fallback.rawPeak < 0.015 || speechDurationS < 0.14,
		clipping: fallback.rawPeak >= 0.98,
		usedSilero: false
	};
}
