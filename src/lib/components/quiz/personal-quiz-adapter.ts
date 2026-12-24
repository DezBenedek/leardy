import { mutationFetch } from '$lib/platform/mutation-fetch';
import { draftCorrectAnswer, draftOptionsJson } from '$lib/quiz/quiz-editor';
import type { QuizAdapter } from './quiz-adapter';

async function readJson<T>(res: Response, fallback: string): Promise<T> {
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error((data as { error?: string }).error ?? fallback);
	return data as T;
}

/** Személyes kvíz adapter a /api/personal-quizzes/[id]/questions végpontra. */
export function createPersonalQuizAdapter(quizId: string): QuizAdapter {
	const base = `/api/personal-quizzes/${encodeURIComponent(quizId)}/questions`;
	return {
		ensureQuiz: async () => ({ id: quizId }),
		saveQuestion: async (_quizId, draft, questionId) => {
			const res = await mutationFetch(base, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					questionId: questionId ?? '',
					question_text: draft.question_text.trim(),
					type: draft.type,
					options_json: draftOptionsJson(draft),
					correct_answer: draftCorrectAnswer(draft),
					sectionSlug: ''
				})
			});
			return readJson<{ id: string }>(res, 'Nem sikerült menteni a kérdést.');
		},
		saveQuestions: async (drafts) => {
			const res = await mutationFetch(base, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					questions: drafts.map((draft) => ({
						question_text: draft.question_text.trim(),
						type: draft.type,
						options_json: draftOptionsJson(draft),
						correct_answer: draftCorrectAnswer(draft),
						sectionSlug: ''
					}))
				})
			});
			return readJson<{ quizId: string; ids: string[] }>(res, 'Nem sikerült menteni a kérdéseket.');
		},
		deleteQuestion: async (questionId) => {
			const res = await mutationFetch(base, {
				method: 'DELETE',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ questionId })
			});
			await readJson(res, 'Nem sikerült törölni a kérdést.');
		},
		duplicateQuestion: async (questionId) => {
			const res = await mutationFetch(base, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ duplicateId: questionId })
			});
			return readJson<{ id: string }>(res, 'Nem sikerült másolni a kérdést.');
		},
		reorderQuestions: async (_quizId, ids) => {
			const res = await mutationFetch(base, {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ids })
			});
			await readJson(res, 'Nem sikerült átrendezni a kérdéseket.');
		}
	};
}
