let activeCtx: AudioContext | null = null;
let activeSrc: AudioBufferSourceNode | null = null;
let playbackSeq = 0;

/** A folyamatban lévő saját hang visszajátszás azonnali leállítása. */
export function stopOwnAudioPlayback(): void {
	playbackSeq += 1;
	if (activeSrc) {
		try {
			activeSrc.onended = null;
			activeSrc.stop();
			activeSrc.disconnect();
		} catch {
			// már leállt
		}
		activeSrc = null;
	}
}

function ensureAudioContext(): AudioContext {
	if (activeCtx && activeCtx.state !== 'closed') return activeCtx;
	const AudioCtx =
		globalThis.AudioContext ||
		(globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
	if (!AudioCtx) {
		throw new Error('A böngésző nem támogatja a hang visszajátszását.');
	}
	activeCtx = new AudioCtx();
	return activeCtx;
}

export interface OwnAudioRange {
	/** Kezdő időpont másodpercben. */
	startS: number;
	/** Befejező időpont másodpercben. */
	endS: number;
}

/** 16 kHz mono Float32Array felvétel (vagy egy megadott szórészlet) lejátszása átfedés nélkül, megszakíthatóan. */
export async function playOwnPcm16k(
	pcm: Float32Array,
	rate = 1.0,
	range?: OwnAudioRange
): Promise<void> {
	if (!pcm || pcm.length === 0) return;
	stopOwnAudioPlayback();
	const mySeq = playbackSeq;
	const ctx = ensureAudioContext();
	if (ctx.state === 'suspended') {
		await ctx.resume();
	}
	if (mySeq !== playbackSeq) return;

	const buf = ctx.createBuffer(1, pcm.length, 16000);
	buf.getChannelData(0).set(pcm);
	const src = ctx.createBufferSource();
	src.buffer = buf;
	src.playbackRate.value = Math.max(0.5, Math.min(2.0, rate));
	src.connect(ctx.destination);
	activeSrc = src;

	const padS = 0.06;
	const hasRange = range && Number.isFinite(range.startS) && Number.isFinite(range.endS) && range.endS > range.startS;
	const offsetS = hasRange ? Math.max(0, range.startS - padS) : 0;
	const durationS = hasRange
		? Math.max(0.08, Math.min(buf.duration - offsetS, range.endS - range.startS + 2 * padS))
		: undefined;

	await new Promise<void>((resolve) => {
		const done = () => {
			if (activeSrc === src) activeSrc = null;
			try {
				src.disconnect();
			} catch {
				// figyelmen kívül hagyva
			}
			resolve();
		};
		src.onended = done;
		try {
			if (durationS !== undefined) {
				src.start(0, offsetS, durationS);
			} else {
				src.start(0);
			}
		} catch {
			done();
		}
	});
}
