import { browser } from '$app/environment';
import type { Progress, VoiceId } from '@mintplex-labs/piper-tts-web';
import { loadSettings } from '$lib/state/settings';
import { toast } from '$lib/state/toast.svelte';
import { runAiExclusive } from './ai-gate';
import { padWavWithSilence } from './wav-pad';
import {
	PIPER_LANGUAGE_GROUPS,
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

interface GlobalPiperPlayer {
	audio: HTMLAudioElement | null;
	seq: number;
	cancel: (() => void) | null;
}

const PLAYER_KEY = '__leardyPiperPlayer';

function getPlayer(): GlobalPiperPlayer {
	const g = globalThis as unknown as Record<string, GlobalPiperPlayer | undefined>;
	if (!g[PLAYER_KEY]) {
		g[PLAYER_KEY] = { audio: null, seq: 0, cancel: null };
	}
	return g[PLAYER_KEY];
}

let activeSession: CachedSession | null = null;
const blobUrlCache = new Map<string, string>();
const MAX_CACHED_CLIPS = 80;
// A telepített onnxruntime-web verzióval egyező CDN útvonal (a piper-tts-web alapértelmezett 1.18.0-s URL-je 404-et ad).
const PIPER_WASM_PATHS = {
	onnxWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
	piperData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
	piperWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm'
};

/* A csomag hanglistájában nem szereplő, egyedi forrásból töltendő hangok (a serena csak a rhasspy fő ágán érhető el). */
const CUSTOM_VOICE_BASE_URL = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';
const CUSTOM_VOICE_PATHS: Record<string, string> = {
	'it_IT-serena-medium': 'it/it_IT/serena/medium/it_IT-serena-medium.onnx'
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
	const player = getPlayer();
	player.seq += 1;
	if (player.cancel) {
		const done = player.cancel;
		player.cancel = null;
		done();
	}
	if (player.audio) {
		try {
			player.audio.onended = null;
			player.audio.onerror = null;
			player.audio.pause();
			player.audio.currentTime = 0;
			player.audio.removeAttribute('src');
			player.audio.load();
		} catch {
			// figyelmen kívül hagyva
		}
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
		const piper = await import('@mintplex-labs/piper-tts-web');
		const { TtsSession } = piper;
		const customPath = CUSTOM_VOICE_PATHS[voiceId];
		if (customPath) {
			// A csomag a modellfájlt az OPFS-ből olvassa, ha ott van; a hiányzó egyedi hangot előbb letöltjük a saját forrásából.
			piper.PATH_MAP[voiceId] = customPath;
			const files = await listPiperOpfsFiles();
			const modelFile = files.find((f) => f.name === `${voiceId}.onnx`);
			const configFile = files.find((f) => f.name === `${voiceId}.onnx.json`);
			if (!modelFile || modelFile.size === 0 || !configFile || configFile.size === 0) {
				await downloadPiperVoice(voiceId, onProgress);
			}
		}
		const session = new TtsSession({
			voiceId,
			progress: throttled,
			wasmPaths: PIPER_WASM_PATHS
		});
		// A konstruktor már elindította az initet (waitReady); az init() újrahívása
		// második modelltöltést és szivárgó ONNX-munkamenetet jelentene.
		await session.waitReady;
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

async function playAudioUrl(url: string, expectedSeq?: number): Promise<void> {
	const player = getPlayer();
	if (expectedSeq !== undefined && expectedSeq !== player.seq) return;
	stopPiperPlayback();
	const mySeq = player.seq;
	const audio = (player.audio ??= new Audio());

	await new Promise<void>((resolve, reject) => {
		const finish = () => {
			if (player.seq === mySeq) {
				audio.onended = null;
				audio.onerror = null;
				if (player.cancel === finish) player.cancel = null;
			}
			resolve();
		};
		player.cancel = finish;
		audio.onended = finish;
		audio.onerror = () => {
			if (player.seq !== mySeq) {
				resolve();
				return;
			}
			audio.onended = null;
			audio.onerror = null;
			if (player.cancel === finish) player.cancel = null;
			reject(new Error('Nem sikerült lejátszani a hangot.'));
		};
		audio.src = url;
		audio.currentTime = 0;
		audio.play().catch((err) => {
			if (player.seq !== mySeq) {
				resolve();
				return;
			}
			audio.onended = null;
			audio.onerror = null;
			if (player.cancel === finish) player.cancel = null;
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
	// Hosszú szöveg helyi inferenciája percekig terhelné a gépet; arra ott a
	// rendszerhang, amely hardveres gyorsítással, szinte terhelés nélkül szól.
	if (clean.length > 600) {
		fallbackSpeak(clean, speechLangForVoiceLang(lang));
		return 'browser';
	}
	const voiceId = selectedVoiceId(lang, opts.gender);
	const cacheKey = `${voiceId}|${clean.toLowerCase()}`;
	const requestSeq = getPlayer().seq;
	const cachedUrl = blobUrlCache.get(cacheKey);
	if (cachedUrl) {
		await playAudioUrl(cachedUrl, requestSeq);
		return 'piper';
	}
	// Sorosítjuk az inferenciákat: amíg egy predikció fut, a következő kérést
	// nem indítjuk el párhuzamosan, a sorban elavulttá válót pedig a futtatás
	// előtt eldobjuk, így nem halmozódik föl CPU-terhelés kattintásokból.
	return runAiExclusive(async (): Promise<'piper' | 'browser'> => {
		if (requestSeq !== getPlayer().seq) return 'piper';
		const queuedUrl = blobUrlCache.get(cacheKey);
		if (queuedUrl) {
			await playAudioUrl(queuedUrl, requestSeq);
			return 'piper';
		}
		// Külső folyamatjelzés nélkül a modellletöltés felugró toastban látszik, és csak akkor jelenik meg, ha tényleg töltődik valami.
		let downloadToastId: number | null = null;
		const showDownloadProgress = (fraction: number) => {
			if (downloadToastId === null) {
				downloadToastId = toast.progress(
					'Felolvasó hang letöltése…',
					'A modell letöltése után azonnal felolvasom a szöveget.',
					fraction
				);
			} else {
				toast.updateProgress(downloadToastId, fraction);
			}
		};
		const dismissDownloadToast = () => {
			if (downloadToastId !== null) {
				toast.dismiss(downloadToastId);
				downloadToastId = null;
			}
		};
		try {
			const session = await getSession(voiceId, opts.onProgress ?? showDownloadProgress);
			dismissDownloadToast();
			if (requestSeq !== getPlayer().seq) return 'piper';
			// Rövid szónál a Piper csonkán kezdi és fejezi be a hangot: mondatvégi írásjel
			// ad a modellnek rendes lezárást, a kész hangot pedig csenddel párnázzuk mindkét végén.
			const isShortText = clean.length <= 60;
			const synthText = isShortText && !/[.!?…]$/.test(clean) ? `${clean}.` : clean;
			const wav = await session.predict(synthText);
			const finalWav = isShortText
				? new Blob([padWavWithSilence(await wav.arrayBuffer())], { type: 'audio/x-wav' })
				: wav;
			const url = cacheClipUrl(cacheKey, finalWav);
			if (requestSeq !== getPlayer().seq) return 'piper';
			await playAudioUrl(url, requestSeq);
			return 'piper';
		} catch (err) {
			dismissDownloadToast();
			if (opts.fallbackToBrowser === false) throw err;
			if (requestSeq !== getPlayer().seq) return 'piper';
			fallbackSpeak(clean, speechLangForVoiceLang(lang));
			return 'browser';
		}
	});
}

interface OpfsFileInfo {
	name: string;
	size: number;
}

function piperDirectory(): Promise<FileSystemDirectoryHandle> | null {
	if (!browser || typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
		return null;
	}
	return navigator.storage.getDirectory();
}

/** A Piper OPFS mappa („piper”) fájljai mérettel; a könyvtár saját listázása megbízhatóbb, mint a csomag stored() függvénye. */
async function listPiperOpfsFiles(): Promise<OpfsFileInfo[]> {
	const rootPromise = piperDirectory();
	if (!rootPromise) return [];
	try {
		const root = await rootPromise;
		const dir = await root.getDirectoryHandle('piper', { create: false });
		const valuesFn = (dir as FileSystemDirectoryHandle & { values?: unknown }).values;
		if (typeof valuesFn === 'function') {
			const files: OpfsFileInfo[] = [];
			const iterable = (dir as unknown as { values(): AsyncIterableIterator<FileSystemHandle> }).values();
			for await (const handle of iterable) {
				if (handle.kind !== 'file') continue;
				const file = await (handle as FileSystemFileHandle).getFile();
				files.push({ name: handle.name, size: file.size });
			}
			return files;
		}
		// Régi böngészőkben az ismert hangok fájljait kérjük le egyenként.
		const files: OpfsFileInfo[] = [];
		for (const group of PIPER_LANGUAGE_GROUPS) {
			for (const spec of Object.values(group.voices)) {
				for (const suffix of ['.onnx', '.onnx.json'] as const) {
					try {
						const fileHandle = await dir.getFileHandle(`${spec.id}${suffix}`);
						const file = await fileHandle.getFile();
						files.push({ name: `${spec.id}${suffix}`, size: file.size });
					} catch {
						// ez a fájl még nincs letöltve
					}
				}
			}
		}
		return files;
	} catch {
		return [];
	}
}

/** A letöltött Piper hangmodellek összes mérete bájtban (OPFS). */
export async function getStoredPiperVoiceBytes(): Promise<number> {
	const files = await listPiperOpfsFiles();
	return files
		.filter((f) => f.name.endsWith('.onnx') || f.name.endsWith('.onnx.json'))
		.reduce((sum, f) => sum + f.size, 0);
}

/** Az összes letöltött Piper hang törlése az OPFS-ből. */
export async function clearStoredPiperVoices(): Promise<void> {
	activeSession = null;
	for (const [k, url] of blobUrlCache.entries()) {
		URL.revokeObjectURL(url);
		blobUrlCache.delete(k);
	}
	const rootPromise = piperDirectory();
	if (!rootPromise) return;
	try {
		const root = await rootPromise;
		await root.removeEntry('piper', { recursive: true });
	} catch {
		// nincs „piper” mappa, vagy a böngésző nem engedte a törlést
	}
}

export async function downloadPiperVoice(
	voiceId: VoiceId,
	onProgress?: (fraction: number) => void
): Promise<void> {
	if (!browser) return;
	const rootPromise = piperDirectory();
	if (!rootPromise) {
		throw new Error('Ez a böngésző nem támogatja a hangok helyi mentését.');
	}
	const { HF_BASE, PATH_MAP } = await import('@mintplex-labs/piper-tts-web');
	const customPath = CUSTOM_VOICE_PATHS[voiceId];
	const path = customPath ?? PATH_MAP[voiceId];
	if (!path) throw new Error('Ismeretlen Piper hangmodell.');
	if (customPath) PATH_MAP[voiceId] = customPath;
	const baseUrl = customPath ? CUSTOM_VOICE_BASE_URL : HF_BASE;
	const throttled = makeThrottledProgress(onProgress);
	const root = await rootPromise;
	const dir = await root.getDirectoryHandle('piper', { create: true });

	// A csomag download() függvénye nem várja meg az OPFS-be írást, ezért itt magunk írjuk a fájlokat, és csak a kész írás után térünk vissza.
	const fetchAndStore = async (url: string, reportProgress: boolean) => {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`Nem sikerült letölteni a modellt (HTTP ${res.status}).`);
		const total = Number(res.headers.get('content-length') ?? 0);
		const fileName = url.split('/').at(-1) ?? '';
		const fileHandle = await dir.getFileHandle(fileName, { create: true });
		const writable = await fileHandle.createWritable();
		try {
			if (res.body) {
				const reader = res.body.getReader();
				let loaded = 0;
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					loaded += value.byteLength;
					await writable.write(value);
					if (reportProgress) throttled?.({ url, total, loaded });
				}
			} else {
				const buffer = await res.arrayBuffer();
				await writable.write(new Uint8Array(buffer));
				if (reportProgress) throttled?.({ url, total: total || buffer.byteLength, loaded: buffer.byteLength });
			}
			await writable.close();
		} catch (err) {
			try {
				await writable.abort();
			} catch {
				// már lezárva
			}
			throw err;
		}
	};

	await Promise.all([
		fetchAndStore(`${baseUrl}/${path}`, true),
		fetchAndStore(`${baseUrl}/${path}.json`, false)
	]);

	const files = await listPiperOpfsFiles();
	const storedFile = files.find((f) => f.name === `${voiceId}.onnx`);
	if (!storedFile || storedFile.size === 0) {
		throw new Error('A böngésző nem tudta elmenteni a hangot a helyi tárhelyre.');
	}
}

export async function listStoredPiperVoices(): Promise<VoiceId[]> {
	const files = await listPiperOpfsFiles();
	const fromOpfs = files
		.filter((f) => f.name.endsWith('.onnx') && f.size > 0)
		.map((f) => f.name.slice(0, -'.onnx'.length)) as VoiceId[];
	if (files.length > 0) return fromOpfs;
	if (!browser) return [];
	try {
		const { stored } = await import('@mintplex-labs/piper-tts-web');
		return await stored();
	} catch {
		return fromOpfs;
	}
}

export async function removePiperVoice(voiceId: VoiceId): Promise<void> {
	if (activeSession?.voiceId === voiceId) activeSession = null;
	for (const [k, url] of blobUrlCache.entries()) {
		if (k.startsWith(`${voiceId}|`)) {
			URL.revokeObjectURL(url);
			blobUrlCache.delete(k);
		}
	}
	if (!browser) return;
	// A csomag remove() függvénye sem várja meg a törlést, ezért itt magunk törlünk, és csak utána térünk vissza.
	const rootPromise = piperDirectory();
	if (rootPromise) {
		try {
			const root = await rootPromise;
			const dir = await root.getDirectoryHandle('piper', { create: false });
			for (const suffix of ['.onnx', '.onnx.json'] as const) {
				try {
					await dir.removeEntry(`${voiceId}${suffix}`);
				} catch {
					// ez a fájl nem létezik
				}
			}
			return;
		} catch {
			// a csomag törlésére esünk vissza
		}
	}
	try {
		const { remove } = await import('@mintplex-labs/piper-tts-web');
		await remove(voiceId);
	} catch {
		// OPFS nem érhető el
	}
}
