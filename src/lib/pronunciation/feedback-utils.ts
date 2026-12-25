import type {
	CoachingResult,
	GraphemeSegment,
	PhoneDiagnosis,
	ScoreColor,
	SegmentStatus,
	StressResult,
	TargetSyllable
} from 'phoneme-engine';

export interface SegmentDetail {
	index: number;
	wordIndex: number;
	wordText: string;
	text: string;
	phoneIndices: number[];
	color: ScoreColor;
	probPct: number;
	status: SegmentStatus;
	statusLabel: string;
	expectedIpa: string;
	heardIpa: string | null;
	tip: string | null;
	phones: PhoneDiagnosis[];
}

export interface WordDetail {
	index: number;
	text: string;
	scorePct: number;
	color: ScoreColor;
	omitted: boolean;
	start: number;
	end: number;
	segments: SegmentDetail[];
	stress: StressResult;
	tips: string[];
}

export interface PronunciationSummary {
	verdict: string;
	scorePct: number;
	okPhones: number;
	totalPhones: number;
	issueCount: number;
	wordCount: number;
	omittedWordCount: number;
	stressIssueCount: number;
}

/** Tiltott em dash (U+2014) és felesleges kötőjel-szóköz normalizálása a visszajelzésekben. */
export function sanitizeTipText(text: string): string {
	return text
		.replace(/\s*\u2014\s*/g, ' - ')
		.replace(/\s*\u2013\s*/g, ' - ')
		// A motor néha üres mezőt ad ki „undefined” szövegként: ilyet soha ne lásson a felhasználó.
		.replace(/\(\s*undefined\s*\)/g, '')
		.replace(/\bundefined\b/g, '')
		.replace(/\s{2,}/g, ' ')
		.replace(/\s+,/g, ',')
		.replace(/\s+:/g, ':')
		.replace(/\(\s*\)/g, '')
		.trim();
}

export function syllablePhonesIpa(s: { phones: Array<{ ipa: string }> }): string {
	return s.phones.map((p) => p.ipa).join('');
}

export function formatIpaWithStress(
	syllables: TargetSyllable[],
	fallbackPreview: string | null
): string | null {
	if (syllables.length === 0) return fallbackPreview;
	const parts = syllables
		.map((s) => {
			const mark = s.stress === 1 ? 'ˈ' : s.stress === 2 ? 'ˌ' : '';
			return `${mark}${syllablePhonesIpa(s)}`;
		})
		.filter(Boolean);
	return parts.length > 0 ? parts.join('·') : fallbackPreview;
}

export function verdictForScore(score: number): string {
	if (score >= 0.85) return 'Szép kiejtés!';
	if (score >= 0.75) return 'Jó, érthető';
	if (score >= 0.5) return 'Majdnem jó';
	return 'Gyakorold még';
}

export function segmentStatusLabel(status: SegmentStatus): string {
	switch (status) {
		case 'ok':
			return 'Rendben';
		case 'weak':
			return 'Finomítható';
		case 'substituted':
			return 'Más hangnak hallatszott';
		case 'omitted':
			return 'Alig hallatszott';
		case 'geminate_short':
			return 'Túl rövid kettős hang';
		case 'geminate_borderline':
			return 'Határeset kettős hang';
	}
}

export function buildPronunciationSummary(result: CoachingResult): PronunciationSummary {
	const phones = result.debug.phones;
	const okPhones = phones.filter((p) => p.status === 'ok').length;
	const totalPhones = phones.length;
	const issueCount = Math.max(0, totalPhones - okPhones);
	const words = result.words ?? [];
	const omittedWordCount = words.filter((w) => w.omitted).length;
	const stressIssueCount = words.filter((w) => w.stress?.issue).length;
	return {
		verdict: verdictForScore(result.overallScore),
		scorePct: Math.round(result.overallScore * 100),
		okPhones,
		totalPhones,
		issueCount,
		wordCount: words.length,
		omittedWordCount,
		stressIssueCount
	};
}

function isGenericFallbackTip(tip: string | null): boolean {
	if (!tip) return false;
	return (
		tip.includes('rész más hangnak hallatszott') ||
		tip.includes('rész alig hallatszott') ||
		tip.includes('rész még bizonytalan')
	);
}

function buildEnrichedTip(
	word: string,
	seg: GraphemeSegment,
	worstPhone: PhoneDiagnosis | null,
	rawTip: string | null
): string | null {
	if (rawTip && !isGenericFallbackTip(rawTip)) {
		return sanitizeTipText(rawTip);
	}
	// Hiányzó szónál (pl. motorhiba) ne kerüljön „undefined” a szövegbe.
	const wordLabel = word && word !== 'undefined' ? ` (${word})` : '';
	if (!worstPhone || worstPhone.status === 'ok') {
		return rawTip ? sanitizeTipText(rawTip) : null;
	}
	const heard = worstPhone.heard;
	if (worstPhone.status === 'substituted' && heard && heard !== worstPhone.ipa) {
		return `„${seg.text}”${wordLabel}: /${worstPhone.ipa}/ helyett /${heard}/ hanghoz állt közelebb. Hallgasd meg a mintát, és próbáld újra!`;
	}
	if (worstPhone.status === 'omitted') {
		return `„${seg.text}”${wordLabel}: a /${worstPhone.ipa}/ hang alig hallatszott - ejtsd ki határozottabban!`;
	}
	if (rawTip) {
		return sanitizeTipText(rawTip);
	}
	return `„${seg.text}”${wordLabel}: a /${worstPhone.ipa}/ hang még bizonytalan, finomítható a kiejtése.`;
}

function pickWorstPhone(phones: PhoneDiagnosis[]): PhoneDiagnosis | null {
	if (phones.length === 0) return null;
	return phones.reduce((worst, cur) => (cur.prob < worst.prob ? cur : worst), phones[0]);
}

function toSegmentDetail(
	seg: GraphemeSegment,
	index: number,
	wordIndex: number,
	wordText: string,
	allPhones: PhoneDiagnosis[],
	wordOmitted: boolean
): SegmentDetail {
	const phones = seg.phoneIndices
		.map((pi) => allPhones[pi])
		.filter((p): p is PhoneDiagnosis => Boolean(p));
	const worst = pickWorstPhone(phones);
	const heardIpa =
		!wordOmitted && worst && worst.status !== 'ok' && worst.heard && worst.heard !== worst.ipa
			? worst.heard
			: null;
	const tip =
		seg.status === 'ok'
			? null
			: wordOmitted
				? `Kimaradt a(z) „${wordText}” szó a mondatból!`
				: buildEnrichedTip(wordText, seg, worst, seg.tipHu);

	return {
		index,
		wordIndex,
		wordText,
		text: seg.text,
		phoneIndices: seg.phoneIndices,
		color: seg.color,
		probPct: Math.round(seg.prob * 100),
		status: seg.status,
		statusLabel: wordOmitted ? 'Kimaradt szó' : segmentStatusLabel(seg.status),
		expectedIpa: seg.ipas.join(''),
		heardIpa,
		tip,
		phones
	};
}

/** Szavankénti strukturált részletnézet a motor új `result.words` mezőjéből. */
export function buildWordDetails(result: CoachingResult): WordDetail[] {
	const allPhones = result.debug.phones;
	const words = result.words ?? [];
	let segIdx = 0;

	if (words.length > 0) {
		return words.map((w, wi) => {
			const segments = w.segments.map((seg) =>
				toSegmentDetail(seg, segIdx++, wi, w.text, allPhones, w.omitted)
			);
			return {
				index: wi,
				text: w.text,
				scorePct: Math.round(w.score * 100),
				color: w.color,
				omitted: w.omitted,
				start: w.start,
				end: w.end,
				segments,
				stress: w.stress,
				tips: (w.tips ?? []).map(sanitizeTipText).filter(Boolean)
			};
		});
	}

	// Tartalék ág, ha valamiért üres a `words` mező.
	return [
		{
			index: 0,
			text: result.word,
			scorePct: Math.round(result.overallScore * 100),
			color: result.color,
			omitted: false,
			start: 0,
			end: 0,
			segments: result.segments.map((seg, i) =>
				toSegmentDetail(seg, i, 0, result.word, allPhones, false)
			),
			stress: result.stress,
			tips: result.tips.map(sanitizeTipText).filter(Boolean)
		}
	];
}

export function buildSegmentDetails(result: CoachingResult): SegmentDetail[] {
	return buildWordDetails(result).flatMap((w) => w.segments);
}

/** Az elcsúszott szóhangsúlyokhoz tartozó tippek deduplikált listája. */
export function buildStressTips(result: CoachingResult): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const pushUnique = (tip: string | null | undefined) => {
		if (!tip) return;
		const clean = sanitizeTipText(tip);
		if (!clean || seen.has(clean)) return;
		seen.add(clean);
		out.push(clean);
	};
	for (const w of result.words ?? []) {
		if (w.stress?.issue && w.stress.tipHu) {
			pushUnique(w.stress.tipHu);
		}
	}
	if (result.stress?.issue && result.stress.tipHu) {
		pushUnique(result.stress.tipHu);
	}
	return out;
}

/** A legfontosabb tippek összegyűjtése duplikáció nélkül (kimaradt szavak, opcionálisan hangsúly és fonémák, valamint kettős hang). */
export function buildPrioritizedTips(
	result: CoachingResult,
	details: SegmentDetail[],
	maxCount = 3,
	includeStress = true,
	includePhonemes = true
): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const stressTipSet = includeStress ? null : new Set(buildStressTips(result));

	const pushUnique = (tip: string | null) => {
		if (!tip) return;
		const clean = sanitizeTipText(tip);
		if (!clean || seen.has(clean)) return;
		if (stressTipSet && (stressTipSet.has(clean) || clean.toLowerCase().includes('szóhangsúly'))) return;
		seen.add(clean);
		out.push(clean);
	};

	// 1. Kimaradt szavak (a legfontosabb mondatszintű hiba).
	for (const w of result.words ?? []) {
		if (w.omitted) {
			pushUnique(`Kimaradt a(z) „${w.text}” szó a mondatból!`);
			if (out.length >= maxCount) return out;
		}
	}

	// 2. Elcsúszott szóhangsúly (opcionálisan, ha nem külön jelvényből nyílik).
	if (includeStress) {
		for (const tip of buildStressTips(result)) {
			pushUnique(tip);
			if (out.length >= maxCount) return out;
		}
	}

	// 3. A legrosszabb (piros/sárga) szegmensek dúsított tippjei (opcionálisan, ha nem a karakterre koppintva nyílnak).
	if (includePhonemes) {
		const problematic = [...details]
			.filter((d) => d.status !== 'ok' && d.tip)
			.sort((a, b) => a.probPct - b.probPct);
		for (const d of problematic) {
			pushUnique(d.tip);
			if (out.length >= maxCount) return out;
		}
	}

	// 4. Tartalékként a motor egyéb tippjei (pl. olasz kettős mássalhangzó).
	for (const rawTip of result.tips) {
		const clean = sanitizeTipText(rawTip);
		if (isGenericFallbackTip(clean)) continue;
		if (!includePhonemes && !clean.toLowerCase().includes('kettős mássalhangzó')) continue;
		pushUnique(clean);
		if (out.length >= maxCount) return out;
	}

	return out;
}

/** Relatív szótag-hangosság (0..100%) a leghangosabb 40 ms-os magánhangzó-mag alapján
 *  (a motor checkAcousticStress mérésével összhangban, hogy a zárhangok ne torzítsák). */
export function computeSyllableLevels(
	result: CoachingResult | null,
	audio: Float32Array | null,
	sampleRate = 16000
): number[] {
	if (!result || !audio || result.stress.syllables.length < 2) return [];
	const winSamples = Math.max(1, Math.round(0.04 * sampleRate));
	const hopSamples = Math.max(1, Math.round(0.005 * sampleRate));
	const dbs = result.stress.syllables.map((s) => {
		const i0 = Math.max(0, Math.floor(s.start * sampleRate));
		const i1 = Math.min(audio.length, Math.floor(s.end * sampleRate));
		const len = i1 - i0;
		if (len < 320) return -90;
		let bestMeanSq = 0;
		if (len <= winSamples) {
			let sumSq = 0;
			for (let i = i0; i < i1; i++) sumSq += audio[i] * audio[i];
			bestMeanSq = sumSq / len;
		} else {
			for (let start = i0; start + winSamples <= i1; start += hopSamples) {
				let sumSq = 0;
				for (let k = 0; k < winSamples; k++) {
					const v = audio[start + k];
					sumSq += v * v;
				}
				const meanSq = sumSq / winSamples;
				if (meanSq > bestMeanSq) bestMeanSq = meanSq;
			}
		}
		const rms = Math.sqrt(bestMeanSq + 1e-12);
		return 20 * Math.log10(rms + 1e-9);
	});
	const maxDb = Math.max(...dbs);
	if (maxDb <= -80) return dbs.map(() => 0);
	return dbs.map((db) => Math.max(10, Math.round(Math.pow(10, (db - maxDb) / 20) * 100)));
}
