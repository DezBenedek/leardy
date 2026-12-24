import { json, type RequestHandler } from '@sveltejs/kit';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { getDb, requireUser } from '$lib/server/infra/db';
import { ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';
import { isQuestionType } from '$lib/question-types/registry';

function newQuestionId(): string {
	return `pqq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function guardQuiz(event: Parameters<RequestHandler>[0], db: D1Database) {
	const user = await requireUser(event, db);
	if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
	if (((user.muted_until ?? 0) > Date.now()) && user.role !== 'admin' && user.role !== 'developer' && !user.is_admin) {
		return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
	}
	const quizId = event.params.id ?? '';
	const owned = await db
		.prepare(`SELECT id FROM personal_quizzes WHERE id = ? AND user_id = ?`)
		.bind(quizId, user.id)
		.first<{ id: string }>();
	if (!owned) return json({ error: 'Nincs ilyen kvíz.' }, { status: 404 });
	return { user, quizId };
}

function cleanQuestionInput(raw: Record<string, unknown>) {
	const question_text = String(raw.question_text ?? '').trim().slice(0, 1000);
	const rawType = typeof raw.type === 'string' ? raw.type : 'choice';
	const type = isQuestionType(rawType) ? rawType : 'choice';
	const options_json = typeof raw.options_json === 'string' ? raw.options_json : '[]';
	const correct_answer = String(raw.correct_answer ?? '');
	const section_slug = typeof raw.sectionSlug === 'string' ? raw.sectionSlug.trim().slice(0, 100) : '';
	return { question_text, type, options_json, correct_answer, section_slug };
}

/** POST: kérdés létrehozása / frissítése, tömeges beszúrás vagy másolás. */
export const POST: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const g = await guardQuiz(event, db);
		if (g instanceof Response) return g;
		const body = await event.request.json().catch(() => ({}));
		const now = Math.floor(Date.now() / 1000);

		// Másolás
		if (typeof body?.duplicateId === 'string' && body.duplicateId) {
			const src = await db
				.prepare(
					`SELECT question_text, type, options_json, correct_answer, section_slug, sort
					 FROM personal_quiz_questions WHERE id = ? AND quiz_id = ?`
				)
				.bind(body.duplicateId, g.quizId)
				.first<{
					question_text: string;
					type: string;
					options_json: string;
					correct_answer: string;
					section_slug: string;
					sort: number;
				}>();
			if (!src) return json({ error: 'Nincs ilyen kérdés.' }, { status: 404 });
			const newId = newQuestionId();
			await db.batch([
				db
					.prepare(
						`INSERT INTO personal_quiz_questions (id, quiz_id, question_text, type, options_json, correct_answer, section_slug, sort)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
					)
					.bind(newId, g.quizId, src.question_text, src.type, src.options_json, src.correct_answer, src.section_slug, (src.sort ?? 0) + 1),
				db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId)
			]);
			return json({ ok: true, id: newId });
		}

		// Tömeges mentés
		if (Array.isArray(body?.questions)) {
			const items = body.questions.slice(0, 100) as Record<string, unknown>[];
			const maxRow = await db
				.prepare(`SELECT COALESCE(MAX(sort), -1) AS maxSort FROM personal_quiz_questions WHERE quiz_id = ?`)
				.bind(g.quizId)
				.first<{ maxSort: number }>();
			const startSort = (maxRow?.maxSort ?? -1) + 1;
			const ids: string[] = [];
			const stmts: D1PreparedStatement[] = [];
			items.forEach((raw, idx) => {
				const q = cleanQuestionInput(raw);
				const id = newQuestionId();
				ids.push(id);
				stmts.push(
					db
						.prepare(
							`INSERT INTO personal_quiz_questions (id, quiz_id, question_text, type, options_json, correct_answer, section_slug, sort)
							 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
						)
						.bind(id, g.quizId, q.question_text, q.type, q.options_json, q.correct_answer, q.section_slug, startSort + idx)
				);
			});
			stmts.push(db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId));
			await db.batch(stmts);
			return json({ ok: true, quizId: g.quizId, ids });
		}

		// Egyetlen kérdés mentése / frissítése
		const q = cleanQuestionInput(body ?? {});
		if (!q.question_text) return json({ error: 'Add meg a kérdés szövegét!' }, { status: 400 });
		const questionId = typeof body?.questionId === 'string' && body.questionId ? body.questionId : '';
		if (questionId) {
			const existing = await db
				.prepare(`SELECT id FROM personal_quiz_questions WHERE id = ? AND quiz_id = ?`)
				.bind(questionId, g.quizId)
				.first<{ id: string }>();
			if (!existing) return json({ error: 'Nincs ilyen kérdés.' }, { status: 404 });
			await db.batch([
				db
					.prepare(
						`UPDATE personal_quiz_questions
						 SET question_text = ?, type = ?, options_json = ?, correct_answer = ?, section_slug = ?
						 WHERE id = ? AND quiz_id = ?`
					)
					.bind(q.question_text, q.type, q.options_json, q.correct_answer, q.section_slug, questionId, g.quizId),
				db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId)
			]);
			return json({ ok: true, id: questionId });
		}

		const maxRow = await db
			.prepare(`SELECT COALESCE(MAX(sort), -1) AS maxSort FROM personal_quiz_questions WHERE quiz_id = ?`)
			.bind(g.quizId)
			.first<{ maxSort: number }>();
		const id = newQuestionId();
		await db.batch([
			db
				.prepare(
					`INSERT INTO personal_quiz_questions (id, quiz_id, question_text, type, options_json, correct_answer, section_slug, sort)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.bind(id, g.quizId, q.question_text, q.type, q.options_json, q.correct_answer, q.section_slug, (maxRow?.maxSort ?? -1) + 1),
			db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId)
		]);
		return json({ ok: true, id });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült menteni a kérdést.' },
			{ status: 500 }
		);
	}
};

/** PUT: kérdések átrendezése. */
export const PUT: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const g = await guardQuiz(event, db);
		if (g instanceof Response) return g;
		const body = await event.request.json().catch(() => ({}));
		const ids = Array.isArray(body?.ids) ? body.ids.filter((x: unknown): x is string => typeof x === 'string') : [];
		const now = Math.floor(Date.now() / 1000);
		const stmts: D1PreparedStatement[] = ids.map((id: string, idx: number) =>
			db.prepare(`UPDATE personal_quiz_questions SET sort = ? WHERE id = ? AND quiz_id = ?`).bind(idx, id, g.quizId)
		);
		stmts.push(db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId));
		await db.batch(stmts);
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült átrendezni a kérdéseket.' },
			{ status: 500 }
		);
	}
};

/** DELETE: kérdés törlése. */
export const DELETE: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const g = await guardQuiz(event, db);
		if (g instanceof Response) return g;
		const body = await event.request.json().catch(() => ({}));
		const questionId = typeof body?.questionId === 'string' ? body.questionId : '';
		if (!questionId) return json({ error: 'Hiányzik a kérdés.' }, { status: 400 });
		const now = Math.floor(Date.now() / 1000);
		await db.batch([
			db.prepare(`DELETE FROM personal_quiz_questions WHERE id = ? AND quiz_id = ?`).bind(questionId, g.quizId),
			db.prepare(`UPDATE personal_quizzes SET updated_at = ? WHERE id = ?`).bind(now, g.quizId)
		]);
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült törölni a kérdést.' },
			{ status: 500 }
		);
	}
};
