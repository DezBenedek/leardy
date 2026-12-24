import type {
	CoachingResult,
	GraphemeSegment,
	PhoneDiagnosis,
	PronunciadaTarget,
	ScoreColor,
	SegmentStatus,
	TargetSyllable,
	WordCheckResult
} from 'phoneme-engine';

export interface SegmentDetail {
	index: number;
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

export interface PronunciationSummary {
	verdict: string;
	scorePct: number;
	okPhones: number;
	totalPhones: number;
	issueCount: number;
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

export interface PhraseToken {
	token: string;
	offset: number;
}

/** Szavakra bontás a szövegben elfoglalt kezdőpozícióval (több szavas kifejezéshez). */
export function splitPhraseTokens(text: string): PhraseToken[] {
	return Array.from(text.matchAll(/\S+/g)).map((m) => ({ token: m[0], offset: m.index ?? 0 }));
}

/**
 * Szavankénti ellenőrzésekből egy több szavas célállomány összeállítása.
 * A motor a checkWord-et egyetlen szóra értelmezi, ezért a kifejezést
 * (pl. „boarding pass”) szóról szóra kell ellenőrizni és összerakni.
 */
export function combineWordChecks(phrase: string, checks: WordCheckResult[]): WordCheckResult {
	const lang = checks[0]?.lang ?? 'en';
	const tokens = splitPhraseTokens(phrase);
	const warnings = [...new Set(checks.flatMap((c) => c.warnings))];
	const words = checks.map((c, i) => {
		const src = c.target.words[0];
		const tok = tokens[i];
		const text = src?.text ?? tok?.token ?? c.word;
		const offset = tok?.offset ?? 0;
		return {
			text,
			char_span: [offset, offset + text.length] as [number, number],
			syllables: src?.syllables ?? [],
			alternatives: src?.alternatives ?? [],
			uncertain: src?.uncertain ?? c.oov,
			oov: src?.oov ?? c.oov
		};
	});
	const target: PronunciadaTarget = {
		format: 'pronunciada-target',
		version: 1,
		lang,
		text: phrase,
		warnings,
		words
	};
	return {
		word: phrase,
		lang,
		inDictionary: checks.every((c) => c.inDictionary),
		oov: checks.some((c) => c.oov),
		usedFallback: checks.some((c) => c.usedFallback),
		ipaPreview: checks.map((c) => c.ipaPreview).join(' '),
		phones: checks.flatMap((c) => c.phones),
		warnings,
		target
	};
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
	return {
		verdict: verdictForScore(result.overallScore),
		scorePct: Math.round(result.overallScore * 100),
		okPhones,
		totalPhones,
		issueCount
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

export function buildSegmentDetails(result: CoachingResult): SegmentDetail[] {
	const allPhones = result.debug.phones;
	return result.segments.map((seg, index) => {
		const phones = seg.phoneIndices
			.map((pi) => allPhones[pi])
			.filter((p): p is PhoneDiagnosis => Boolean(p));
		const worst = pickWorstPhone(phones);
		const heardIpa =
			worst && worst.status !== 'ok' && worst.heard && worst.heard !== worst.ipa
				? worst.heard
				: null;
		const tip = seg.status === 'ok' ? null : buildEnrichedTip(result.word, seg, worst, seg.tipHu);

		return {
			index,
			text: seg.text,
			phoneIndices: seg.phoneIndices,
			color: seg.color,
			probPct: Math.round(seg.prob * 100),
			status: seg.status,
			statusLabel: segmentStatusLabel(seg.status),
			expectedIpa: seg.ipas.join(''),
			heardIpa,
			tip,
			phones
		};
	});
}

/** A legfontosabb tippek összegyűjtése duplikáció és a külön hangsúly-tipp nélkül. */
export function buildPrioritizedTips(
	result: CoachingResult,
	details: SegmentDetail[],
	maxCount = 3
): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const stressTip = result.stress.tipHu ? sanitizeTipText(result.stress.tipHu) : null;

	const pushUnique = (tip: string | null) => {
		if (!tip) return;
		const clean = sanitizeTipText(tip);
		if (!clean || clean === stressTip || seen.has(clean)) return;
		seen.add(clean);
		out.push(clean);
	};

	// Először a legrosszabb (piros/sárga) szegmensek dúsított tippjeit mutatjuk.
	const problematic = [...details]
		.filter((d) => d.status !== 'ok' && d.tip)
		.sort((a, b) => a.probPct - b.probPct);
	for (const d of problematic) {
		pushUnique(d.tip);
		if (out.length >= maxCount) return out;
	}

	// Tartalékként a motor egyéb tippjei (pl. olasz kettős mássalhangzó).
	for (const rawTip of result.tips) {
		const clean = sanitizeTipText(rawTip);
		if (isGenericFallbackTip(clean)) continue;
		pushUnique(clean);
		if (out.length >= maxCount) return out;
	}

	return out;
}

/** Relatív szótag-hangosság (0..100%) a felvételből - minden szótaghoz azonos egységgel. */
export function computeSyllableLevels(
	result: CoachingResult | null,
	audio: Float32Array | null,
	sampleRate = 16000
): number[] {
	if (!result || !audio || result.stress.syllables.length < 2) return [];
	const dbs = result.stress.syllables.map((s) => {
		const i0 = Math.max(0, Math.floor(s.start * sampleRate));
		const i1 = Math.min(audio.length, Math.floor(s.end * sampleRate));
		if (i1 - i0 < 320) return -90;
		let sumSq = 0;
		for (let i = i0; i < i1; i++) sumSq += audio[i] * audio[i];
		const rms = Math.sqrt(sumSq / (i1 - i0) + 1e-12);
		return 20 * Math.log10(rms + 1e-9);
	});
	const maxDb = Math.max(...dbs);
	if (maxDb <= -80) return dbs.map(() => 0);
	return dbs.map((db) => Math.max(10, Math.round(Math.pow(10, (db - maxDb) / 20) * 100)));
}
