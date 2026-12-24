import { browser } from '$app/environment';
import type { Progress, VoiceId } from '@mintplex-labs/piper-tts-web';
import { loadSettings } from '$lib/state/settings';
import {
	getVoiceSpec,
	speechLangForVoiceLang,
	voiceLangForSpeechLang,
	type SupportedVoiceLang,
	type VoiceGender
} from './piper-voices';

interface CachedSession {
	voiceId: VoiceId;
	promise: Promise<import('@mintplex-labs/piper-tts-web').TtsSession>;
}

let activeSession: CachedSession | null = null;
let currentAudio: HTMLAudioElement | null = null;
let cancelCurrentAudio: (() => void) | null = null;
const blobUrlCache = new Map<string, string>();
const MAX_CACHED_CLIPS = 80;
// A telepített onnxruntime-web verzióval egyező CDN útvonal (a piper-tts-web alapértelmezett 1.18.0-s URL-je 404-et ad).
const PIPER_WASM_PATHS = {
	onnxWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
	piperData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
	piperWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm'
};

export function selectedVoiceGender(lang: SupportedVoiceLang): VoiceGender {
	const s = loadSettings();
	if (lang === 'hu') return s.aiVoiceHu;
	if (lang === 'de') return s.aiVoiceDe;
	if (lang === 'it') return s.aiVoiceIt;
	return s.aiVoiceEn;
}

export function selectedVoiceId(lang: SupportedVoiceLang, genderOverride?: VoiceGender): VoiceId {
	return getVoiceSpec(lang, genderOverride ?? selectedVoiceGender(lang)).id;
}

export function stopPiperPlayback(): void {
	if (cancelCurrentAudio) {
		const done = cancelCurrentAudio;
		cancelCurrentAudio = null;
		done();
	}
	if (currentAudio) {
		try {
			currentAudio.pause();
			currentAudio.currentTime = 0;
		} catch {
			// figyelmen kívül hagyva
		}
		currentAudio = null;
	}
	if (browser && typeof window.speechSynthesis !== 'undefined') {
		try {
			window.speechSynthesis.cancel();
		} catch {
			// figyelmen kívül hagyva
		}
	}
}

function makeThrottledProgress(onProgress?: (fraction: number) => void) {
	if (!onProgress) return undefined;
	let lastAt = 0;
	let lastPct = -1;
	return (p: Progress) => {
		const frac = p.total > 0 ? Math.min(1, Math.max(0, p.loaded / p.total)) : 0;
		const pct = Math.round(frac * 100);
		const now = performance.now();
		if (pct === 100 || (now - lastAt >= 120 && pct !== lastPct)) {
			lastAt = now;
			lastPct = pct;
			onProgress(frac);
		}
	};
}

async function getSession(
	voiceId: VoiceId,
	onProgress?: (fraction: number) => void
): Promise<import('@mintplex-labs/piper-tts-web').TtsSession> {
	if (activeSession && activeSession.voiceId === voiceId) {
		return activeSession.promise;
	}
	const throttled = makeThrottledProgress(onProgress);
	const promise = (async () => {
		const { TtsSession } = await import('@mintplex-labs/piper-tts-web');
		const session = new TtsSession({
			voiceId,
			progress: throttled,
			wasmPaths: PIPER_WASM_PATHS
		});
		await session.init();
		return session;
	})().catch((err) => {
		if (activeSession?.voiceId === voiceId) activeSession = null;
		throw err;
	});
	activeSession = { voiceId, promise };
	return promise;
}

function fallbackSpeak(text: string, speechLang: string): void {
	if (!browser || typeof window.speechSynthesis === 'undefined') return;
	try {
		window.speechSynthesis.cancel();
		const utter = new SpeechSynthesisUtterance(text);
		utter.lang = speechLang;
		utter.rate = 0.95;
		window.speechSynthesis.speak(utter);
	} catch {
		// TTS nem támogatott
	}
}

function cacheClipUrl(key: string, blob: Blob): string {
	const existing = blobUrlCache.get(key);
	if (existing) return existing;
	const url = URL.createObjectURL(blob);
	blobUrlCache.set(key, url);
	if (blobUrlCache.size > MAX_CACHED_CLIPS) {
		const oldest = blobUrlCache.keys().next().value;
		if (oldest) {
			const oldUrl = blobUrlCache.get(oldest);
			blobUrlCache.delete(oldest);
			if (oldUrl) URL.revokeObjectURL(oldUrl);
		}
	}
	return url;
}

async function playAudioUrl(url: string): Promise<void> {
	stopPiperPlayback();
	const audio = new Audio(url);
	currentAudio = audio;
	await new Promise<void>((resolve, reject) => {
		const finish = () => {
			if (currentAudio === audio) currentAudio = null;
			if (cancelCurrentAudio === finish) cancelCurrentAudio = null;
			resolve();
		};
		cancelCurrentAudio = finish;
		audio.onended = finish;
		audio.onerror = () => {
			if (currentAudio === audio) currentAudio = null;
			if (cancelCurrentAudio === finish) cancelCurrentAudio = null;
			reject(new Error('Nem sikerült lejátszani a hangot.'));
		};
		audio.play().catch((err) => {
			if (currentAudio !== audio) {
				resolve();
				return;
			}
			currentAudio = null;
			if (cancelCurrentAudio === finish) cancelCurrentAudio = null;
			reject(err);
		});
	});
}

/** Rövid MP3 hangminta lejátszása a teljes modell letöltése nélkül. */
export async function playVoiceSample(sampleUrl: string): Promise<void> {
	if (!browser || !sampleUrl) return;
	await playAudioUrl(sampleUrl);
}

/** Piper TTS lejátszás; ha a nyelv nem támogatott vagy hiba történik, biztonságos böngészős TTS tartalék. */
export async function speakWithPiper(
	text: string,
	langOrSpeechLang: string,
	opts: {
		gender?: VoiceGender;
		onProgress?: (fraction: number) => void;
		fallbackToBrowser?: boolean;
	} = {}
): Promise<'piper' | 'browser'> {
	const clean = text.trim();
	if (!browser || !clean) return 'browser';
	const lang = voiceLangForSpeechLang(langOrSpeechLang);
	if (!lang) {
		fallbackSpeak(clean, langOrSpeechLang || 'hu-HU');
		return 'browser';
	}
	const voiceId = selectedVoiceId(lang, opts.gender);
	const cacheKey = `${voiceId}|${clean.toLowerCase()}`;
	const cachedUrl = blobUrlCache.get(cacheKey);
	if (cachedUrl) {
		await playAudioUrl(cachedUrl);
		return 'piper';
	}
	try {
		const session = await getSession(voiceId, opts.onProgress);
		const wav = await session.predict(clean);
		const url = cacheClipUrl(cacheKey, wav);
		await playAudioUrl(url);
		return 'piper';
	} catch (err) {
		if (opts.fallbackToBrowser === false) throw err;
		fallbackSpeak(clean, speechLangForVoiceLang(lang));
		return 'browser';
	}
}

export async function downloadPiperVoice(
	voiceId: VoiceId,
	onProgress?: (fraction: number) => void
): Promise<void> {
	if (!browser) return;
	const { download } = await import('@mintplex-labs/piper-tts-web');
	const throttled = makeThrottledProgress(onProgress);
	await download(voiceId, throttled);
}

export async function listStoredPiperVoices(): Promise<VoiceId[]> {
	if (!browser) return [];
	try {
		const { stored } = await import('@mintplex-labs/piper-tts-web');
		return await stored();
	} catch {
		return [];
	}
}

export async function removePiperVoice(voiceId: VoiceId): Promise<void> {
	if (!browser) return;
	const { remove } = await import('@mintplex-labs/piper-tts-web');
	if (activeSession?.voiceId === voiceId) activeSession = null;
	await remove(voiceId);
	for (const [k, url] of blobUrlCache.entries()) {
		if (k.startsWith(`${voiceId}|`)) {
			URL.revokeObjectURL(url);
			blobUrlCache.delete(k);
		}
	}
}
