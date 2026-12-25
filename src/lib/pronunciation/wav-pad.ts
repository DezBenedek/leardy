/**
 * WAV hangminta elejére és végére csend kipárnázása, rövid fel- és lefutással.
 * A Piper rövid, elszigetelt szavaknál gyakran csonkán kezdi és fejezi be a hangot;
 * a csendkeret és a mondatvégi prosódia ezt enyhíti.
 */
export function padWavWithSilence(
	wav: ArrayBuffer,
	padStartMs = 120,
	padEndMs = 180,
	fadeMs = 8
): ArrayBuffer {
	const view = new DataView(wav);
	if (wav.byteLength < 44) return wav;

	// A fejrészekben (RIFF/WAVE, fmt, data) megkeressük a formátumot és az adathalmazt.
	let sampleRate = 0;
	let numChannels = 0;
	let bitsPerSample = 0;
	let dataOffset = -1;
	let dataLength = 0;
	for (let offset = 12; offset + 8 <= view.byteLength; ) {
		const id = String.fromCharCode(
			view.getUint8(offset),
			view.getUint8(offset + 1),
			view.getUint8(offset + 2),
			view.getUint8(offset + 3)
		);
		const size = view.getUint32(offset + 4, true);
		if (id === 'fmt ' && size >= 16) {
			numChannels = view.getUint16(offset + 10, true);
			sampleRate = view.getUint32(offset + 12, true);
			bitsPerSample = view.getUint16(offset + 22, true);
		} else if (id === 'data') {
			dataOffset = offset + 8;
			dataLength = Math.min(size, view.byteLength - dataOffset);
			break;
		}
		if (size === 0) break;
		offset += 8 + size + (size % 2);
	}
	if (dataOffset < 0 || sampleRate === 0 || bitsPerSample !== 16 || numChannels < 1) {
		return wav;
	}

	const bytesPerSample = 2 * numChannels;
	const sourceFrames = Math.floor(dataLength / bytesPerSample);
	if (sourceFrames === 0) return wav;
	const source = new Int16Array(wav, dataOffset, sourceFrames * numChannels);

	const startFrames = Math.round((sampleRate * padStartMs) / 1000);
	const endFrames = Math.round((sampleRate * padEndMs) / 1000);
	const fadeFrames = Math.min(Math.round((sampleRate * fadeMs) / 1000), sourceFrames);
	const outFrames = startFrames + sourceFrames + endFrames;

	const out = new ArrayBuffer(44 + outFrames * bytesPerSample);
	const outView = new DataView(out);
	const writeId = (offset: number, id: string) => {
		for (let i = 0; i < 4; i++) outView.setUint8(offset + i, id.charCodeAt(i));
	};
	writeId(0, 'RIFF');
	outView.setUint32(4, out.byteLength - 8, true);
	writeId(8, 'WAVE');
	writeId(12, 'fmt ');
	outView.setUint32(16, 16, true);
	outView.setUint16(20, 1, true);
	outView.setUint16(22, numChannels, true);
	outView.setUint32(24, sampleRate, true);
	outView.setUint32(28, sampleRate * bytesPerSample, true);
	outView.setUint16(32, bytesPerSample, true);
	outView.setUint16(34, 16, true);
	writeId(36, 'data');
	outView.setUint32(40, outFrames * bytesPerSample, true);

	const target = new Int16Array(out, 44);
	target.set(source, startFrames * numChannels);
	// Rövid lineáris rá- és lefutás a csatlakozásoknál kattanás nélkül.
	for (let f = 0; f < fadeFrames; f++) {
		const gainIn = f / Math.max(1, fadeFrames);
		const gainOut = (fadeFrames - f) / Math.max(1, fadeFrames);
		const inIndex = (startFrames + f) * numChannels;
		const outIndex = (startFrames + sourceFrames - fadeFrames + f) * numChannels;
		for (let ch = 0; ch < numChannels; ch++) {
			target[inIndex + ch] = Math.round(target[inIndex + ch] * gainIn);
			target[outIndex + ch] = Math.round(target[outIndex + ch] * gainOut);
		}
	}
	return out;
}
