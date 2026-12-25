import {
	SAMPLE_RATE,
	resampleTo16k,
	trimAndNormalize,
	type ProcessedRecording,
	type TrimOptions
} from 'phoneme-engine/core';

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

export interface StableMicRecorder {
	readonly isRecording: boolean;
	start(optsOrOnLevel?: StableMicStartOptions | ((sample: MicLevelSample) => void)): Promise<void>;
	stop(opts?: TrimOptions): Promise<StableMicResult>;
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
			// Engedély- vagy hardverhiány esetén felesleges tovább próbálkozni.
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
 * Stabil mikrofonrögzítő 16 kHz mono Float32Array kimenettel:
 * - 80 Hz-es felüláteresztő szűrő az asztali dübörgés és ventilátorzaj ellen,
 * - 2048 mintás puffer az alacsonyabb késleltetéshez,
 * - valós idejű hangerő-visszajelzés,
 * - megszakítható 220 ms-os lecsengési farok a szóvégi mássalhangzókhoz,
 * - csend-, túl rövid felvétel- és túlvezérlés-felismerés.
 */
export function createStableMicRecorder(defaultOpts: TrimOptions = {}): StableMicRecorder {
	let ctx: AudioContext | null = null;
	let stream: MediaStream | null = null;
	let source: MediaStreamAudioSourceNode | null = null;
	let highpass: BiquadFilterNode | null = null;
	let processor: ScriptProcessorNode | null = null;
	let silentGain: GainNode | null = null;
	let chunks: Float32Array[] = [];
	let inputSampleRate = SAMPLE_RATE;
	let recording = false;
	let stopping = false;
	let sessionId = 0;

	const closeContext = () => {
		if (ctx && ctx.state !== 'closed') {
			void ctx.close().catch(() => {});
		}
		ctx = null;
	};

	const cleanup = (keepContext = true) => {
		try {
			processor?.disconnect();
		} catch {
			// már bontva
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
		processor = null;
		highpass = null;
		silentGain = null;
		source = null;
		stream = null;
		recording = false;
		stopping = false;
	};

	return {
		get isRecording() {
			return recording;
		},

		async start(
			optsOrOnLevel?: StableMicStartOptions | ((sample: MicLevelSample) => void)
		): Promise<void> {
			if (recording) return;
			const startOpts: StableMicStartOptions =
				typeof optsOrOnLevel === 'function' ? { onLevel: optsOrOnLevel } : (optsOrOnLevel ?? {});
			const { onLevel, onChunk } = startOpts;
			const mySession = ++sessionId;
			chunks = [];
			try {
				const gotStream = await requestMicStream();
				if (mySession !== sessionId) {
					for (const track of gotStream.getTracks()) track.stop();
					return;
				}
				stream = gotStream;
				const AudioCtx =
					globalThis.AudioContext ||
					(globalThis as unknown as { webkitAudioContext: typeof AudioContext })
						.webkitAudioContext;
				// A nyitott AudioContext újrafelhasználása csökkenti az indítási késleltetést.
				if (!ctx || ctx.state === 'closed') {
					ctx = new AudioCtx();
				}
				if (ctx.state === 'suspended') {
					await ctx.resume();
				}
				if (mySession !== sessionId) {
					cleanup();
					return;
				}
				inputSampleRate = ctx.sampleRate;
				source = ctx.createMediaStreamSource(stream);
				// A 80 Hz alatti mély zajok (kopogás, szél, búgás) rontják a VAD-et és a hangsúlymérést.
				highpass = ctx.createBiquadFilter();
				highpass.type = 'highpass';
				highpass.frequency.value = 80;
				highpass.Q.value = 0.707;

				// Kisebb (1024) puffer: feleakkora késleltetés az első hangminta rögzítéséig.
				processor = ctx.createScriptProcessor(1024, 1, 1);
				processor.onaudioprocess = (ev) => {
					if (!recording || mySession !== sessionId) return;
					const data = ev.inputBuffer.getChannelData(0);
					const copy = data.slice();
					chunks.push(copy);

					if (onChunk) {
						onChunk(resampleTo16k(copy, inputSampleRate));
					}

					if (onLevel) {
						let sumSq = 0;
						let peak = 0;
						for (let i = 0; i < copy.length; i++) {
							const v = copy[i];
							sumSq += v * v;
							const av = Math.abs(v);
							if (av > peak) peak = av;
						}
						const rms = Math.sqrt(sumSq / Math.max(1, copy.length));
						const chunkMs = (copy.length / inputSampleRate) * 1000;
						// Enyhén logaritmikus skála, hogy normál beszédhangerőn jól látszódjon a mozgás.
						const level = Math.min(1, Math.max(0, Math.sqrt(rms * 5.2)));
						onLevel({ level, rms, peak, chunkMs });
					}
				};

				// A silentGain megakadályozza, hogy a böngésző szemétgyűjtője leállítsa a hanggráfot.
				silentGain = ctx.createGain();
				silentGain.gain.value = 0;
				// A recording zászlót még a gráf bekötése előtt beállítjuk, így az első puffer sem vész el.
				recording = true;
				source.connect(highpass);
				highpass.connect(processor);
				processor.connect(silentGain);
				silentGain.connect(ctx.destination);
			} catch (err) {
				if (mySession === sessionId) cleanup();
				throw err;
			}
		},

		async stop(opts?: TrimOptions): Promise<StableMicResult> {
			const mergedOpts = { ...defaultOpts, ...opts, sampleRate: SAMPLE_RATE };
			if (!recording || stopping) {
				return emptyResult(mergedOpts, false);
			}
			const mySession = sessionId;
			stopping = true;

			// Rövid lecsengési farok, hogy a szóvégi mássalhangzók (pl. -s, -z, -t) ne vágódjanak le.
			await new Promise((r) => setTimeout(r, 220));
			if (mySession !== sessionId) {
				return emptyResult(mergedOpts, true);
			}

			recording = false;
			const sr = inputSampleRate;
			const total = chunks.reduce((acc, c) => acc + c.length, 0);
			const merged = new Float32Array(total);
			let off = 0;
			for (const c of chunks) {
				merged.set(c, off);
				off += c.length;
			}
			chunks = [];
			cleanup();

			const pcm16k = await resampleBrowserTo16k(merged, sr);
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

		cancel(): void {
			sessionId += 1;
			chunks = [];
			cleanup(true);
		},

		dispose(): void {
			sessionId += 1;
			chunks = [];
			cleanup(false);
		}
	};
}
