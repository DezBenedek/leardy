import type { QuizQuestion } from '$lib/curriculum/curriculum';
import { normHu } from '$lib/deck/deck-history';

export type PracticeModeId = 'cards' | 'choice' | 'type' | 'match';

export interface PracticeModeOption {
	id: PracticeModeId;
	title: string;
	desc: string;
}

export const PRACTICE_MODES: PracticeModeOption[] = [
	{ id: 'cards', title: 'Kártya', desc: 'Átfordítós SM-2 ismétlés' },
	{ id: 'choice', title: 'Választós', desc: 'Gyors 4-ből 1 kikérdezés' },
	{ id: 'type', title: 'Beírós', desc: 'Helyesírás, ékezet-toleranciával' },
	{ id: 'match', title: 'Párosítós', desc: 'Párok összekötése gyorsan' }
];

const MODE_STORAGE_KEY = 'leardy-practice-mode';

export function isPracticeMode(v: unknown): v is PracticeModeId {
	return v === 'cards' || v === 'choice' || v === 'type' || v === 'match';
}

export function practiceModeLabel(id: PracticeModeId): string {
	return PRACTICE_MODES.find((m) => m.id === id)?.title ?? 'Kártya';
}

export function loadPracticeMode(): PracticeModeId {
	if (typeof localStorage === 'undefined') return 'cards';
	try {
		const raw = localStorage.getItem(MODE_STORAGE_KEY);
		return isPracticeMode(raw) ? raw : 'cards';
	} catch {
		return 'cards';
	}
}

export function savePracticeMode(mode: PracticeModeId) {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(MODE_STORAGE_KEY, mode);
	} catch {
		// tiltott tároló
	}
}

/** Nyelvi kód kitalálása böngészős kiejtéshez (TTS). */
export function speechLangForSubject(title?: string | null, subjectId?: string | null): string {
	const raw = normHu(`${title ?? ''} ${subjectId ?? ''}`);
	if (raw.includes('angol') || raw.includes('english')) return 'en-GB';
	if (raw.includes('nemet') || raw.includes('german')) return 'de-DE';
	if (raw.includes('olasz') || raw.includes('italian')) return 'it-IT';
	if (raw.includes('spanyol') || raw.includes('spanish')) return 'es-ES';
	return 'hu-HU';
}

export function promptOf(q: QuizQuestion, swapped: boolean): string {
	return (swapped ? q.correct_answer : q.question_text) ?? '';
}

export function answerOf(q: QuizQuestion, swapped: boolean): string {
	return (swapped ? q.question_text : q.correct_answer) ?? '';
}

export function shuffleArr<T>(arr: T[]): T[] {
	const out = [...arr];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** 4 válaszlehetőség összeállítása a pakli többi eleméből. */
export function buildChoiceOptions(
	target: QuizQuestion,
	pool: QuizQuestion[],
	swapped: boolean,
	maxOptions = 4
): string[] {
	const correct = answerOf(target, swapped).trim();
	const correctNorm = normHu(correct);
	const seen = new Set<string>([correctNorm]);
	const distractors: string[] = [];

	for (const candidate of shuffleArr(pool)) {
		if (candidate.id === target.id) continue;
		const text = answerOf(candidate, swapped).trim();
		const key = normHu(text);
		if (!text || seen.has(key)) continue;
		seen.add(key);
		distractors.push(text);
		if (distractors.length >= maxOptions - 1) break;
	}

	return shuffleArr([correct, ...distractors]);
}

function normalizeTyped(s: string): string {
	return s
		.trim()
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.replace(/[.,!?;:]+$/g, '');
}

export interface TypedCheckResult {
	correct: boolean;
	exact: boolean;
	expected: string;
}

/** Beírós válasz ellenőrzése: kis/nagybetű- és ékezet-toleráns, de jelzi a pontos alakot. */
export function checkTypedAnswer(input: string, expected: string): TypedCheckResult {
	const cleanInput = normalizeTyped(input);
	const cleanExpected = normalizeTyped(expected);
	if (!cleanInput) return { correct: false, exact: false, expected };

	// Ha több szinonimát tartalmaz vesszővel/perjellel elválasztva, bármelyik teljes alak elfogadott.
	const variants = expected
		.split(/[/;]/)
		.map((part) => part.trim())
		.filter(Boolean);
	const targets = variants.length > 0 ? [expected, ...variants] : [expected];

	for (const t of targets) {
		const normT = normalizeTyped(t);
		if (cleanInput === normT) return { correct: true, exact: true, expected };
	}
	const inputNoAccent = normHu(cleanInput);
	for (const t of targets) {
		const tNoAccent = normHu(normalizeTyped(t));
		if (tNoAccent && inputNoAccent === tNoAccent) {
			return { correct: true, exact: false, expected: t };
		}
	}
	return { correct: false, exact: false, expected: cleanExpected ? expected : '' };
}

/** Párosítós körök létrehozása (alapból 5-6 pár / kör). */
export function buildMatchRounds(
	items: QuizQuestion[],
	roundSize = 5
): QuizQuestion[][] {
	const size = Math.max(2, roundSize);
	const rounds: QuizQuestion[][] = [];
	for (let i = 0; i < items.length; i += size) {
		const chunk = items.slice(i, i + size);
		if (chunk.length === 1 && rounds.length > 0 && rounds[rounds.length - 1].length < size + 2) {
			rounds[rounds.length - 1].push(chunk[0]);
		} else {
			rounds.push(chunk);
		}
	}
	return rounds;
}
