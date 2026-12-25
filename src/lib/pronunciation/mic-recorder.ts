import {
	SAMPLE_RATE,
	resampleTo16k,
	trimAndNormalize,
	type ProcessedRecording,
	type TrimOptions
} from 'phoneme-engine/core';
import type { VadChunkResult, VadStreamLike } from 'phoneme-engine';

export interface MicLevelSample {
	/** Normalizált RMS hangerő 0..1 között a vizuális szintjelzőhöz. */
	level: number;
	/** Nyers RMS érték 0..1 között (csend- és beszédérzékeléshez). */
	rms: number;
	/** Aktuális ablak csúcsértéke 0..1 között. */
	peak: number;
	/** Az aktuális hangablak hossza milliszekundumban. */
	chunkMs: number;
}

export interface StableMicResult extends ProcessedRecording {
	/** Valódi beszéd becsült hossza másodpercben (csend levágása után, padding nélkül). */
	speechDurationS: number;
	/** Igaz, ha nem érzékelhető használható beszéd (túl halk vagy üres felvétel). */
	noSpeech: boolean;
	/** Igaz, ha a mikrofon jele túlvezérelt (torzíthatja az értékelést). */
	clipping: boolean;
	/** Igaz, ha a felvételt közben megszakították. */
	cancelled: boolean;
}

export interface StableMicStartOptions {
	/** Valós idejű hangerő-visszajelzés a szintjelzőhöz. */
	onLevel?: (sample: MicLevelSample) => void;
	/** Valós idejű 16 kHz mono chunk-stream (pl. élő mondatkövetéshez). */
	onChunk?: (chunk16k: Float32Array) => void;
}

export interface StableMicStopOptions extends TrimOptions {
	/** Ha igaz, nyers 16 kHz PCM-et ad vissza vágás nélkül (pl. Silero VAD vágáshoz). */
	skipTrim?: boolean;
	/** Lecsengési farok hossza ms-ban kézi stopnál (alap: 220 ms). */
	tailCaptureMs?: number;
}

export type HandsFreePhase = 'idle' | 'listening' | 'speaking' | 'paused';

export interface HandsFreeUtterance {
	/** Nyers 16 kHz mono felvétel (benne a pre-roll és a beszédvégi csend is). */
	rawPcm16k: Float32Array;
	/** Nyers csúcsérték 0..1 között. */
	rawPeak: number;
	/** A VAD által mért aktív beszédidő ms-ban. */
	speechMs: number;
	/** Igaz, ha túlvezérelt volt a mikrofon jele. */
	clipping: boolean;
	/** Igaz, ha a maximális felvételi idő korlátja miatt zárult le. */
	hitMaxDuration: boolean;
}

export interface HandsFreeMicOptions {
	/** Opcionális Silero VAD v5 stream; hiányában vagy lassulásnál adaptív RMS VAD fut. */
	vad?: VadStreamLike | null;
	/** Pre-roll gyűrűpuffer hossza ms-ban a szóeleji mássalhangzók védelmére (alap: 650 ms). */
	preRollMs?: number;
	/** Minimális aktív beszédhossz ms-ban; ez alatt téves triggerként csendben eldobjuk (alap: 150 ms). */
	minUtteranceSpeechMs?: number;
	/** Dinamikus beszédvégi csendküszöb ms-ban (pl. 700 ms szóra, 1350 ms mondatra). */
	getAutoStopSilenceMs?: () => number;
	/** Biztonsági felső korlát ms-ban a beszéd kezdetétől számítva (alap: 10000 ms). */
	maxSpeechMs?: number;
	/** Tétlenségi korlát ms-ban listening állapotban: lejárta után szünetel (alap: 60000 ms). */
	idlePauseMs?: number;
	/** Valós idejű hangerő-visszajelzés a szintjelzőhöz. */
	onLevel?: (sample: MicLevelSample) => void;
	/** Valós idejű Silero VAD valószínűség-visszajelzés (0..1). */
	onVadProb?: (prob: number, res: VadChunkResult) => void;
	/** Állapotváltozás értesítés (listening / speaking / paused / idle). */
	onPhaseChange?: (phase: HandsFreePhase) => void;
	/** Beszéd kezdete (átadja a 16 kHz-es pre-roll hangot is pl. élő mondatkövetés indításához). */
	onSpeechStart?: (preRoll16k: Float32Array) => void | Promise<void>;
	/** Beszéd közbeni 16 kHz chunk, szigorúan a VAD hívás után sorosítva. */
	onSpeechChunk?: (chunk16k: Float32Array) => void | Promise<void>;
	/** Lezárt, értékelhető megszólalás elkészültekor hívódik (ekkor a figyelés automatikusan szünetel). */
	onUtterance: (utterance: HandsFreeUtterance) => void;
	/** Túl rövid zaj / kattanás csendes eldobásakor (zajvédelmi javaslathoz). */
	onFalseTrigger?: () => void;
	/** Ha a Silero VAD futás közben lassú vagy hibázik, és az adaptív RMS VAD veszi át. */
	onVadFallback?: (reason: 'slow' | 'error') => void;
	/** Ha a felhasználó hosszú ideig nem szólal meg és a mikrofon energiatakarékos szünetre állt. */
	onIdlePause?: () => void;
	/** Ha a mikrofon stream váratlanul megszakad (pl. Bluetooth füles lecsatlakozása, bejövő hívás). */
	onStreamEnded?: () => void;
}

export interface StableMicRecorder {
	readonly isRecording: boolean;
	readonly isHandsFree: boolean;
	readonly handsFreePhase: HandsFreePhase;
	/** Kézi mód: felvétel indítása. */
	start(optsOrOnLevel?: StableMicStartOptions | ((sample: MicLevelSample) => void)): Promise<void>;
	/** Kézi mód: felvétel lezárása. */
	stop(opts?: StableMicStopOptions): Promise<StableMicResult>;
	/** Kéz nélküli mód: folyamatos pre-roll figyelés indítása Silero VAD-dal (vagy RMS tartalékkal). */
	startHandsFree(opts: HandsFreeMicOptions): Promise<void>;
	/** Kéz nélküli mód: beszéd figyelésének szüneteltetése (pl. pontozás vagy hang lejátszás alatt). */
	pauseHandsFree(): Promise<void>;
	/** Kéz nélküli mód: figyelés folytatása opcionális visszhang-védő vakidővel (ms). */
	resumeHandsFree(guardMs?: number): Promise<void>;
	/** Kéz nélküli mód: folyamatban lévő beszéd azonnali lezárása (pl. Kész gomb vagy Space). */
	forceFinishUtterance(): Promise<void>;
	/** Megvárja a sorosított VAD / chunk feldolgozó lánc kifutását (worker-ütközés ellen). */
	flushPending(): Promise<void>;
	/** Azonnali megszakítás és mikrofon-stream elengedése (AudioContext maradhat újrahasználatra). */
	cancel(): void;
	/** A gyorsítótárazott AudioContext végleges bezárása (pl. modal bezárásakor). */
	dispose(): void;
}

/** A mikrofonhibák emberi, magyar nyelvű üzenetté alakítása. */
export function formatMicErrorHu(err: unknown): string {
	const name =
		err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
	const msg = err instanceof Error ? err.message : '';

	if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
		return 'Nincs mikrofonengedély. Engedélyezd a mikrofont a böngésző címsorában, majd próbáld újra!';
	}
	if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
		return 'Nem található mikrofon ezen az eszközön.';
	}
	if (name === 'NotReadableError' || name === 'TrackStartError') {
		return 'A mikrofont jelenleg egy másik alkalmazás használja, vagy nem indítható el.';
	}
	if (name === 'OverconstrainedError') {
		return 'A kiválasztott mikrofon nem támogatja a kért beállításokat.';
	}
	if (name === 'SecurityError') {
		return 'A mikrofon csak biztonságos (HTTPS vagy localhost) kapcsolaton érhető el.';
	}
	if (msg) return msg;
	return 'Nem sikerült elindítani a mikrofont. Ellenőrizd az engedélyt!';
}

export function isMicPermissionError(err: unknown): boolean {
	const name =
		err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
	return name === 'NotAllowedError' || name === 'PermissionDeniedError';
}

const WORKLET_PROCESSOR_NAME = 'leardy-pcm-capture';

const WORKLET_SOURCE = `
class LeardyPcmCaptureProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		const target = (options && options.processorOptions && options.processorOptions.chunkSize) || 2048;
		this._chunkSize = Math.max(256, target | 0);
		this._buf = new Float32Array(this._chunkSize);
		this._offset = 0;
	}
	process(inputs) {
		const input = inputs[0];
		if (!input || !input[0]) return true;
		const ch = input[0];
		let i = 0;
		while (i < ch.length) {
			const take = Math.min(ch.length - i, this._chunkSize - this._offset);
			this._buf.set(ch.subarray(i, i + take), this._offset);
			this._offset += take;
			i += take;
			if (this._offset >= this._chunkSize) {
				const out = this._buf;
				this.port.postMessage(out, [out.buffer]);
				this._buf = new Float32Array(this._chunkSize);
				this._offset = 0;
			}
		}
		return true;
	}
}
registerProcessor('${WORKLET_PROCESSOR_NAME}', LeardyPcmCaptureProcessor);
`;

const registeredWorkletContexts = new WeakSet<AudioContext>();

async function ensurePcmWorklet(ctx: AudioContext): Promise<boolean> {
	if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
	if (registeredWorkletContexts.has(ctx)) return true;
	const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
	const url = URL.createObjectURL(blob);
	try {
		await ctx.audioWorklet.addModule(url);
		registeredWorkletContexts.add(ctx);
		return true;
	} catch {
		return false;
	} finally {
		URL.revokeObjectURL(url);
	}
}

/** Jó minőségű böngészős újramintavételezés 16 kHz-re (tartalék: lineáris). */
async function resampleBrowserTo16k(input: Float32Array, fromRate: number): Promise<Float32Array> {
	if (fromRate === SAMPLE_RATE || input.length === 0) return input.slice();
	const OfflineCtx =
		globalThis.OfflineAudioContext ||
		(globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
			.webkitOfflineAudioContext;
	if (!OfflineCtx) return resampleTo16k(input, fromRate);
	try {
		const outLen = Math.max(1, Math.ceil((input.length / fromRate) * SAMPLE_RATE));
		const off = new OfflineCtx(1, outLen, SAMPLE_RATE);
		const buf = off.createBuffer(1, input.length, fromRate);
		buf.getChannelData(0).set(input);
		const src = off.createBufferSource();
		src.buffer = buf;
		src.connect(off.destination);
		src.start(0);
		const rendered = await off.startRendering();
		return rendered.getChannelData(0).slice();
	} catch {
		return resampleTo16k(input, fromRate);
	}
}

/**
 * Mikrofonstream kérése fokozatos tartalékkal: a nyers jel megőrzi a szóhangsúly-arányt
 * és a lágy mássalhangzókat, de ha egy böngésző elutasítja a részletes megkötéseket,
 * alapbeállítással is elindul.
 */
async function requestMicStream(): Promise<MediaStream> {
	const mediaDevices = globalThis.navigator?.mediaDevices;
	if (!mediaDevices?.getUserMedia) {
		throw new Error('A mikrofon nem érhető el ebben a böngészőben.');
	}
	const attempts: MediaStreamConstraints[] = [
		{
			audio: {
				channelCount: 1,
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false
			}
		},
		{ audio: { channelCount: 1 } },
		{ audio: true }
	];
	let lastErr: unknown = null;
	for (const constraints of attempts) {
		try {
			return await mediaDevices.getUserMedia(constraints);
		} catch (err) {
			lastErr = err;
			const name =
				err && typeof err === 'object' && 'name' in err
					? String((err as { name: unknown }).name)
					: '';
			if (
				name === 'NotAllowedError' ||
				name === 'PermissionDeniedError' ||
				name === 'NotFoundError' ||
				name === 'SecurityError'
			) {
				throw err;
			}
		}
	}
	throw lastErr ?? new Error('Nem sikerült elindítani a mikrofont.');
}

function mergeChunks(list: Float32Array[]): Float32Array {
	let total = 0;
	for (const c of list) total += c.length;
	const merged = new Float32Array(total);
	let off = 0;
	for (const c of list) {
		merged.set(c, off);
		off += c.length;
	}
	return merged;
}

function measureSample(data: Float32Array, sampleRate: number): MicLevelSample {
	let sumSq = 0;
	let peak = 0;
	for (let i = 0; i < data.length; i++) {
		const v = data[i];
		sumSq += v * v;
		const av = Math.abs(v);
		if (av > peak) peak = av;
	}
	const rms = Math.sqrt(sumSq / Math.max(1, data.length));
	const chunkMs = (data.length / sampleRate) * 1000;
	// Enyhén logaritmikus skála, hogy normál beszédhangerőn jól látszódjon a mozgás.
	const level = Math.min(1, Math.max(0, Math.sqrt(rms * 5.2)));
	return { level, rms, peak, chunkMs };
}

function emptyResult(opts: TrimOptions, cancelled: boolean): StableMicResult {
	const base = trimAndNormalize(new Float32Array(0), opts);
	return {
		...base,
		speechDurationS: 0,
		noSpeech: true,
		clipping: false,
		cancelled
	};
}

/**
 * Stabil mikrofonrögzítő 16 kHz mono Float32Array kimenettel, két üzemmóddal:
 * - AudioWorkletNode külön hangszálon (automatikus ScriptProcessorNode tartalékkal),
 * - 80 Hz-es felüláteresztő szűrő az asztali dübörgés és ventilátorzaj ellen,
 * - kézi mód (start / stop) és kéz nélküli mód (startHandsFree) 650 ms pre-roll gyűrűpufferrel,
 * - szigorúan sorosított Silero VAD v5 feldolgozás futásidejű lassulásvédelemmel és RMS tartalékkal.
 */
export function createStableMicRecorder(defaultOpts: TrimOptions = {}): StableMicRecorder {
	let ctx: AudioContext | null = null;
	let stream: MediaStream | null = null;
	let source: MediaStreamAudioSourceNode | null = null;
	let highpass: BiquadFilterNode | null = null;
	let workletNode: AudioWorkletNode | null = null;
	let scriptProcessor: ScriptProcessorNode | null = null;
	let silentGain: GainNode | null = null;

	let inputSampleRate = SAMPLE_RATE;
	let manualChunks: Float32Array[] = [];
	let recording = false;
	let stopping = false;
	let sessionId = 0;

	// Kéz nélküli (hands-free) állapot
	let handsFreeActive = false;
	let hfPhase: HandsFreePhase = 'idle';
	let hfOpts: HandsFreeMicOptions | null = null;
	let hfVad: VadStreamLike | null = null;
	let hfPreRoll: Float32Array[] = [];
	let hfPreRollSamples = 0;
	let hfPreRollMaxSamples = 0;
	let hfSpeechChunks: Float32Array[] = [];
	let hfSpeechPeak = 0;
	let hfSpeechStartedAt = 0;
	let hfActiveSpeechMs = 0;
	let hfSilenceMs = 0;
	let hfNoiseFloor = 0.006;
	let hfRmsCandidateMs = 0;
	let hfResumeGuardUntil = 0;
	let hfLastActivityAt = 0;
	let hfProcessChain: Promise<void> = Promise.resolve();
	let hfPendingChunks = 0;
	let hfSlowVadStreak = 0;
	let hfFinalizing = false;
	let hfIdleTimer: ReturnType<typeof setInterval> | null = null;

	const setHfPhase = (next: HandsFreePhase) => {
		if (hfPhase === next) return;
		hfPhase = next;
		hfOpts?.onPhaseChange?.(next);
	};

	const stopIdleTimer = () => {
		if (hfIdleTimer !== null) {
			clearInterval(hfIdleTimer);
			hfIdleTimer = null;
		}
	};

	const closeContext = () => {
		if (ctx && ctx.state !== 'closed') {
			void ctx.close().catch(() => {});
		}
		ctx = null;
	};

	const disconnectGraph = (keepContext = true) => {
		stopIdleTimer();
		if (workletNode) {
			try {
				workletNode.port.onmessage = null;
				workletNode.disconnect();
			} catch {
				// már bontva
			}
			workletNode = null;
		}
		if (scriptProcessor) {
			try {
				scriptProcessor.onaudioprocess = null;
				scriptProcessor.disconnect();
			} catch {
				// már bontva
			}
			scriptProcessor = null;
		}
		try {
			highpass?.disconnect();
		} catch {
			// már bontva
		}
		try {
			silentGain?.disconnect();
		} catch {
			// már bontva
		}
		try {
			source?.disconnect();
		} catch {
			// már bontva
		}
		if (stream) {
			for (const track of stream.getTracks()) {
				try {
					track.stop();
				} catch {
					// figyelmen kívül hagyva
				}
			}
		}
		if (!keepContext) {
			closeContext();
		}
		highpass = null;
		silentGain = null;
		source = null;
		stream = null;
		recording = false;
		stopping = false;
		handsFreeActive = false;
		hfVad = null;
		hfOpts = null;
		hfPreRoll = [];
		hfPreRollSamples = 0;
		hfSpeechChunks = [];
		hfPendingChunks = 0;
		hfSlowVadStreak = 0;
		hfFinalizing = false;
		hfPhase = 'idle';
	};

	/** Közös mikrofon + AudioContext + 80 Hz felüláteresztő + Worklet/ScriptProcessor felépítés. */
	const openAudioCapture = async (
		mySession: number,
		targetChunkMs: number,
		onRawChunk: (chunk: Float32Array) => void
	): Promise<void> => {
		const gotStream = await requestMicStream();
		if (mySession !== sessionId) {
			for (const track of gotStream.getTracks()) track.stop();
			return;
		}
		stream = gotStream;
		const AudioCtx =
			globalThis.AudioContext ||
			(globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
		if (!ctx || ctx.state === 'closed') {
			ctx = new AudioCtx();
		}
		if (ctx.state === 'suspended') {
			await ctx.resume();
		}
		if (mySession !== sessionId) {
			disconnectGraph(true);
			return;
		}

		inputSampleRate = ctx.sampleRate;
		source = ctx.createMediaStreamSource(stream);

		// A 80 Hz alatti mély zajok (kopogás, szél, búgás) rontják a VAD-et és a hangsúlymérést.
		highpass = ctx.createBiquadFilter();
		highpass.type = 'highpass';
		highpass.frequency.value = 80;
		highpass.Q.value = 0.707;

		silentGain = ctx.createGain();
		silentGain.gain.value = 0;

		const chunkSize = Math.max(512, Math.round((inputSampleRate * targetChunkMs) / 1000));
		const canWorklet = await ensurePcmWorklet(ctx);
		if (mySession !== sessionId) {
			disconnectGraph(true);
			return;
		}

		source.connect(highpass);

		if (canWorklet) {
			workletNode = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
				numberOfInputs: 1,
				numberOfOutputs: 1,
				channelCount: 1,
				processorOptions: { chunkSize }
			});
			workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
				if (mySession !== sessionId) return;
				if (ev.data && ev.data.length > 0) {
					onRawChunk(ev.data);
				}
			};
			highpass.connect(workletNode);
			workletNode.connect(silentGain);
			silentGain.connect(ctx.destination);
		} else {
			const spSize = chunkSize <= 1024 ? 1024 : 2048;
			scriptProcessor = ctx.createScriptProcessor(spSize, 1, 1);
			scriptProcessor.onaudioprocess = (ev) => {
				if (mySession !== sessionId) return;
				const data = ev.inputBuffer.getChannelData(0);
				onRawChunk(data.slice());
			};
			highpass.connect(scriptProcessor);
			scriptProcessor.connect(silentGain);
			silentGain.connect(ctx.destination);
		}
	};

	const resetHandsFreeBuffers = () => {
		hfPreRoll = [];
		hfPreRollSamples = 0;
		hfSpeechChunks = [];
		hfSpeechPeak = 0;
		hfSpeechStartedAt = 0;
		hfActiveSpeechMs = 0;
		hfSilenceMs = 0;
		hfRmsCandidateMs = 0;
	};

	const finalizeHandsFreeUtterance = async (
		mySession: number,
		hitMaxDuration: boolean,
		forced = false
	): Promise<void> => {
		if (!handsFreeActive || mySession !== sessionId || hfPhase !== 'speaking' || hfFinalizing) return;
		const opts = hfOpts;
		if (!opts) return;

		const minSpeech = opts.minUtteranceSpeechMs ?? 150;
		const captured = hfSpeechChunks;
		const peak = hfSpeechPeak;
		const speechMs = Math.round(hfActiveSpeechMs);
		const sr = inputSampleRate;

		// Rövid kattanás / köhintés csendes eldobása (kézi lezárásnál nem dobjuk el).
		if (!forced && (speechMs < minSpeech || peak < 0.015 || captured.length === 0)) {
			resetHandsFreeBuffers();
			hfLastActivityAt = performance.now();
			setHfPhase('listening');
			if (hfVad) {
				try {
					await hfVad.reset();
				} catch {
					// zárt stream
				}
			}
			opts.onFalseTrigger?.();
			return;
		}

		hfFinalizing = true;
		resetHandsFreeBuffers();
		setHfPhase('paused');

		if (hfVad) {
			try {
				await hfVad.reset();
			} catch {
				// zárt stream
			}
		}

		const merged = mergeChunks(captured);
		const rawPcm16k = await resampleBrowserTo16k(merged, sr);
		hfFinalizing = false;

		if (mySession !== sessionId || !handsFreeActive) return;

		opts.onUtterance({
			rawPcm16k,
			rawPeak: Math.round(peak * 10000) / 10000,
			speechMs,
			clipping: peak >= 0.98,
			hitMaxDuration
		});
	};

	return {
		get isRecording() {
			return recording;
		},

		get isHandsFree() {
			return handsFreeActive;
		},

		get handsFreePhase() {
			return hfPhase;
		},

		async start(
			optsOrOnLevel?: StableMicStartOptions | ((sample: MicLevelSample) => void)
		): Promise<void> {
			if (recording) return;
			if (handsFreeActive) {
				sessionId += 1;
				disconnectGraph(true);
			}
			const startOpts: StableMicStartOptions =
				typeof optsOrOnLevel === 'function' ? { onLevel: optsOrOnLevel } : (optsOrOnLevel ?? {});
			const { onLevel, onChunk } = startOpts;
			const mySession = ++sessionId;
			manualChunks = [];
			recording = true;
			try {
				await openAudioCapture(mySession, 32, (copy) => {
					if (!recording || mySession !== sessionId) return;
					manualChunks.push(copy);
					if (onChunk) {
						onChunk(resampleTo16k(copy, inputSampleRate));
					}
					if (onLevel) {
						onLevel(measureSample(copy, inputSampleRate));
					}
				});
			} catch (err) {
				if (mySession === sessionId) disconnectGraph(true);
				throw err;
			}
		},

		async stop(opts?: StableMicStopOptions): Promise<StableMicResult> {
			const mergedOpts = { ...defaultOpts, ...opts, sampleRate: SAMPLE_RATE };
			if (!recording || stopping) {
				return emptyResult(mergedOpts, false);
			}
			const mySession = sessionId;
			stopping = true;

			// Rövid lecsengési farok kézi leállításnál, hogy a szóvégi mássalhangzók (-s, -z, -t) ne vágódjanak le.
			const tailMs = opts?.tailCaptureMs ?? 220;
			if (tailMs > 0) {
				await new Promise((r) => setTimeout(r, tailMs));
			}
			if (mySession !== sessionId) {
				return emptyResult(mergedOpts, true);
			}

			recording = false;
			const sr = inputSampleRate;
			const merged = mergeChunks(manualChunks);
			manualChunks = [];
			disconnectGraph(true);

			const pcm16k = await resampleBrowserTo16k(merged, sr);
			if (opts?.skipTrim) {
				let peak = 0;
				let sumSq = 0;
				for (let i = 0; i < pcm16k.length; i++) {
					const av = Math.abs(pcm16k[i]);
					if (av > peak) peak = av;
					sumSq += pcm16k[i] * pcm16k[i];
				}
				const dur = Math.round((pcm16k.length / SAMPLE_RATE) * 1000) / 1000;
				return {
					audio: pcm16k,
					sampleRate: SAMPLE_RATE,
					durationS: dur,
					rawDurationS: dur,
					rawPeak: Math.round(peak * 10000) / 10000,
					peak: Math.round(peak * 10000) / 10000,
					rms: Math.round(Math.sqrt(sumSq / Math.max(1, pcm16k.length)) * 10000) / 10000,
					padS: 0,
					trimmed: false,
					normalizedGain: 1.0,
					lowVolumeWarning: peak < 0.08,
					speechDurationS: dur,
					noSpeech: peak < 0.015 || dur < 0.12,
					clipping: peak >= 0.98,
					cancelled: false
				};
			}

			const processed = trimAndNormalize(pcm16k, mergedOpts);
			const speechDurationS = Math.max(0, processed.durationS - 2 * processed.padS);
			const noSpeech = processed.rawPeak < 0.015 || speechDurationS < 0.14;
			const clipping = processed.rawPeak >= 0.98;

			return {
				...processed,
				speechDurationS: Math.round(speechDurationS * 1000) / 1000,
				noSpeech,
				clipping,
				cancelled: false
			};
		},

		async startHandsFree(opts: HandsFreeMicOptions): Promise<void> {
			if (recording || handsFreeActive) {
				sessionId += 1;
				disconnectGraph(true);
			}
			const mySession = ++sessionId;
			hfOpts = opts;
			hfVad = opts.vad ?? null;
			hfNoiseFloor = 0.006;
			hfResumeGuardUntil = 0;
			hfProcessChain = Promise.resolve();
			hfPendingChunks = 0;
			hfSlowVadStreak = 0;
			hfFinalizing = false;
			resetHandsFreeBuffers();

			if (hfVad) {
				try {
					await hfVad.reset();
				} catch {
					hfVad = null;
				}
			}
			if (mySession !== sessionId) return;

			const preRollMs = opts.preRollMs ?? 650;
			const maxSpeechMs = opts.maxSpeechMs ?? 10_000;
			const idlePauseMs = opts.idlePauseMs ?? 60_000;

			handsFreeActive = true;
			hfLastActivityAt = performance.now();

			const promotePreRollToSpeech = async (chunk16k: Float32Array) => {
				if (mySession !== sessionId || hfPhase !== 'listening') return;
				const preRollMerged = mergeChunks(hfPreRoll);
				hfSpeechChunks = hfPreRoll;
				hfPreRoll = [];
				hfPreRollSamples = 0;
				hfSpeechPeak = 0;
				for (const c of hfSpeechChunks) {
					for (let i = 0; i < c.length; i++) {
						const av = Math.abs(c[i]);
						if (av > hfSpeechPeak) hfSpeechPeak = av;
					}
				}
				hfSpeechStartedAt = performance.now();
				hfSilenceMs = 0;
				hfLastActivityAt = hfSpeechStartedAt;
				setHfPhase('speaking');
				const preRoll16k =
					preRollMerged.length > 0 ? resampleTo16k(preRollMerged, inputSampleRate) : chunk16k;
				if (hfOpts?.onSpeechStart) {
					await hfOpts.onSpeechStart(preRoll16k);
				}
			};

			const processChunkWithRms = async (sample: MicLevelSample, chunk16k: Float32Array) => {
				if (mySession !== sessionId || !handsFreeActive || hfPhase === 'paused') return;
				if (sample.rms < 0.024) {
					hfNoiseFloor = hfNoiseFloor * 0.92 + sample.rms * 0.08;
				}
				const startThr = Math.min(0.065, Math.max(0.018, hfNoiseFloor * 3.0));
				const keepThr = startThr * 0.65;

				if (hfPhase === 'listening') {
					if (sample.rms >= startThr) {
						hfRmsCandidateMs += sample.chunkMs;
						if (hfRmsCandidateMs >= 96) {
							hfActiveSpeechMs = hfRmsCandidateMs;
							hfRmsCandidateMs = 0;
							await promotePreRollToSpeech(chunk16k);
						}
					} else {
						hfRmsCandidateMs = 0;
					}
					return;
				}

				if (hfPhase === 'speaking') {
					if (hfOpts?.onSpeechChunk) {
						await hfOpts.onSpeechChunk(chunk16k);
					}
					if (mySession !== sessionId || hfPhase !== 'speaking') return;

					if (sample.rms >= keepThr) {
						hfActiveSpeechMs += sample.chunkMs;
						hfSilenceMs = 0;
					} else {
						hfSilenceMs += sample.chunkMs;
					}
					const stopSilenceMs = hfOpts?.getAutoStopSilenceMs?.() ?? 750;
					const elapsed = performance.now() - hfSpeechStartedAt;
					if (hfSilenceMs >= stopSilenceMs || elapsed >= maxSpeechMs) {
						await finalizeHandsFreeUtterance(mySession, elapsed >= maxSpeechMs, false);
					}
				}
			};

			const handleRawChunk = (copy: Float32Array) => {
				if (mySession !== sessionId || !handsFreeActive) return;
				const sample = measureSample(copy, inputSampleRate);
				hfOpts?.onLevel?.(sample);

				const now = performance.now();
				if (hfPhase === 'paused' || hfFinalizing || now < hfResumeGuardUntil) {
					return;
				}

				// Szinkron pufferelés: egyetlen minta sem vész el és semmi sem duplázódik az async VAD alatt.
				if (hfPhase === 'listening') {
					hfPreRoll.push(copy);
					hfPreRollSamples += copy.length;
					while (hfPreRoll.length > 1 && hfPreRollSamples - hfPreRoll[0].length >= hfPreRollMaxSamples) {
						const dropped = hfPreRoll.shift();
						if (dropped) hfPreRollSamples -= dropped.length;
					}
				} else if (hfPhase === 'speaking') {
					hfSpeechChunks.push(copy);
					if (sample.peak > hfSpeechPeak) hfSpeechPeak = sample.peak;
				}

				const chunk16k = resampleTo16k(copy, inputSampleRate);
				hfPendingChunks += 1;

				hfProcessChain = hfProcessChain.then(async () => {
					hfPendingChunks = Math.max(0, hfPendingChunks - 1);
					const isStoppedOrPaused = () =>
						mySession !== sessionId || !handsFreeActive || hfPhase === 'paused' || hfFinalizing;

					if (isStoppedOrPaused()) {
						return;
					}
					if (performance.now() < hfResumeGuardUntil) return;

					const activeVad = hfVad;
					if (!activeVad) {
						await processChunkWithRms(sample, chunk16k);
						return;
					}

					const t0 = performance.now();
					let res: VadChunkResult;
					try {
						res = await activeVad.feed(chunk16k);
					} catch {
						if (mySession !== sessionId) return;
						hfVad = null;
						hfOpts?.onVadFallback?.('error');
						await processChunkWithRms(sample, chunk16k);
						return;
					}
					if (isStoppedOrPaused()) {
						return;
					}

					const tookMs = performance.now() - t0;
					hfOpts?.onVadProb?.(res.prob, res);

					// Futásidejű lassulásvédelem: ha gyenge telefonon a Silero VAD lemarad,
					// átváltunk a könnyű adaptív RMS VAD-ra, hogy ne akadjon meg a rögzítés.
					if (tookMs > Math.max(120, sample.chunkMs * 0.75) || hfPendingChunks >= 8) {
						hfSlowVadStreak += 1;
						if (hfSlowVadStreak >= 5) {
							hfVad = null;
							hfOpts?.onVadFallback?.('slow');
						}
					} else {
						hfSlowVadStreak = 0;
					}

					if (hfPhase === 'listening') {
						if (res.speechStarted || res.isSpeech) {
							hfActiveSpeechMs = Math.max(res.speechMs, sample.chunkMs);
							await promotePreRollToSpeech(chunk16k);
						}
						return;
					}

					if (hfPhase === 'speaking') {
						if (hfOpts?.onSpeechChunk) {
							await hfOpts.onSpeechChunk(chunk16k);
						}
						if (mySession !== sessionId || hfPhase !== 'speaking') return;

						if (res.speechMs > hfActiveSpeechMs) {
							hfActiveSpeechMs = res.speechMs;
						} else if (res.isSpeech || res.maxProb >= 0.35) {
							hfActiveSpeechMs += sample.chunkMs;
						}
						hfSilenceMs =
							res.framesProcessed > 0
								? res.silenceMs
								: res.isSpeech
									? 0
									: hfSilenceMs + sample.chunkMs;

						const stopSilenceMs = hfOpts?.getAutoStopSilenceMs?.() ?? 750;
						const elapsed = performance.now() - hfSpeechStartedAt;
						if (hfSilenceMs >= stopSilenceMs || elapsed >= maxSpeechMs) {
							await finalizeHandsFreeUtterance(mySession, elapsed >= maxSpeechMs, false);
						}
					}
				});
			};

			try {
				// 64 ms ablak = pontosan 2 db 32 ms-es Silero VAD v5 frame egyetlen worker RPC-ben.
				await openAudioCapture(mySession, 64, handleRawChunk);
				if (mySession !== sessionId) return;
				const track = stream?.getAudioTracks()[0];
				if (track) {
					track.onended = () => {
						if (mySession !== sessionId || !handsFreeActive) return;
						const onEnded = hfOpts?.onStreamEnded;
						sessionId += 1;
						disconnectGraph(true);
						onEnded?.();
					};
				}
				hfPreRollMaxSamples = Math.ceil((preRollMs / 1000) * inputSampleRate);
				setHfPhase('listening');

				if (idlePauseMs > 0) {
					hfIdleTimer = setInterval(() => {
						if (mySession !== sessionId || !handsFreeActive) return;
						if (hfPhase === 'listening' && performance.now() - hfLastActivityAt >= idlePauseMs) {
							const onIdle = hfOpts?.onIdlePause;
							sessionId += 1;
							disconnectGraph(true);
							onIdle?.();
						}
					}, 1000);
				}
			} catch (err) {
				if (mySession === sessionId) disconnectGraph(true);
				throw err;
			}
		},

		async pauseHandsFree(): Promise<void> {
			if (!handsFreeActive) return;
			resetHandsFreeBuffers();
			setHfPhase('paused');
			await hfProcessChain.catch(() => {});
			if (hfVad) {
				try {
					await hfVad.reset();
				} catch {
					// figyelmen kívül hagyva
				}
			}
		},

		async resumeHandsFree(guardMs = 0): Promise<void> {
			if (!handsFreeActive || !stream) return;
			const liveTrack = stream.getAudioTracks().some((t) => t.readyState === 'live');
			if (!liveTrack) return;
			if (ctx && ctx.state === 'suspended') {
				try {
					await ctx.resume();
				} catch {
					// figyelmen kívül hagyva
				}
			}
			resetHandsFreeBuffers();
			hfResumeGuardUntil = guardMs > 0 ? performance.now() + guardMs : 0;
			hfLastActivityAt = performance.now();
			if (hfVad) {
				try {
					await hfVad.reset();
				} catch {
					// figyelmen kívül hagyva
				}
			}
			setHfPhase('listening');
		},

		async forceFinishUtterance(): Promise<void> {
			if (!handsFreeActive || hfPhase !== 'speaking') return;
			const mySession = sessionId;
			const task = hfProcessChain.then(() => finalizeHandsFreeUtterance(mySession, false, true));
			hfProcessChain = task.catch(() => {});
			await task;
		},

		async flushPending(): Promise<void> {
			await hfProcessChain.catch(() => {});
		},

		cancel(): void {
			sessionId += 1;
			manualChunks = [];
			disconnectGraph(true);
		},

		dispose(): void {
			sessionId += 1;
			manualChunks = [];
			disconnectGraph(false);
		}
	};
}
