import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import { ensureCurriculumSchema, parseQuestion, type QuestionRow } from '$lib/server/curriculum/curriculum';

const NOSTORE = { 'cache-control': 'private, no-store' };

export const GET: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		const id = event.params.id ?? '';
		const quiz = await db
			.prepare(
				`SELECT q.id, q.title, COALESCE(q.description, '') AS description,
					q.subject_id AS subjectId, q.level_id AS levelId,
					COALESCE(s.title, '') AS subjectTitle,
					COALESCE(l.title, '') AS levelTitle,
					q.created_at AS createdAt, q.updated_at AS updatedAt
				 FROM personal_quizzes q
				 LEFT JOIN subjects s ON s.id = q.subject_id
				 LEFT JOIN levels l ON l.id = q.level_id
				 WHERE q.id = ? AND q.user_id = ?`
			)
			.bind(id, user.id)
			.first<{
				id: string;
				title: string;
				description: string;
				subjectId: string | null;
				levelId: string | null;
				subjectTitle: string;
				levelTitle: string;
				createdAt: number;
				updatedAt: number;
			}>();
		if (!quiz) return json({ error: 'Nincs ilyen kvíz.' }, { status: 404 });
		const qRes = await db
			.prepare(
				`SELECT id, quiz_id, question_text, COALESCE(type, 'choice') AS type,
					COALESCE(options_json, '[]') AS options_json,
					COALESCE(correct_answer, '') AS correct_answer,
					COALESCE(section_slug, '') AS section_slug,
					COALESCE(sort, 0) AS sort
				 FROM personal_quiz_questions
				 WHERE quiz_id = ?
				 ORDER BY sort ASC, id ASC`
			)
			.bind(id)
			.all<QuestionRow & { sort: number }>();
		const questions = (qRes.results ?? []).map((row) => ({
			...parseQuestion(row),
			sort: row.sort ?? 0
		}));
		return json({ quiz: { ...quiz, questions } }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a kvízt.' },
			{ status: 500 }
		);
	}
};

export const PATCH: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		if (((user.muted_until ?? 0) > Date.now()) && user.role !== 'admin' && user.role !== 'developer' && !user.is_admin) {
			return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
		}
		const id = event.params.id ?? '';
		const owned = await db
			.prepare(`SELECT id FROM personal_quizzes WHERE id = ? AND user_id = ?`)
			.bind(id, user.id)
			.first<{ id: string }>();
		if (!owned) return json({ error: 'Nincs ilyen kvíz.' }, { status: 404 });
		const body = await event.request.json().catch(() => ({}));
		const sets: string[] = [];
		const args: (string | number | null)[] = [];
		if (body?.title !== undefined) {
			const title = String(body.title ?? '').trim().slice(0, 80);
			if (!title) return json({ error: 'Add meg a kvíz címét!' }, { status: 400 });
			sets.push('title = ?');
			args.push(title);
		}
		if (body?.description !== undefined) {
			sets.push('description = ?');
			args.push(String(body.description ?? '').trim().slice(0, 500));
		}
		if (body?.subjectId !== undefined) {
			sets.push('subject_id = ?');
			args.push(body.subjectId || null);
		}
		if (body?.levelId !== undefined) {
			sets.push('level_id = ?');
			args.push(body.levelId || null);
		}
		if (sets.length === 0) return json({ error: 'Nincs módosítás.' }, { status: 400 });
		sets.push('updated_at = ?');
		args.push(Math.floor(Date.now() / 1000));
		await db
			.prepare(`UPDATE personal_quizzes SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
			.bind(...args, id, user.id)
			.run();
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült menteni a kvízt.' },
			{ status: 500 }
		);
	}
};

export const DELETE: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		if (((user.muted_until ?? 0) > Date.now()) && user.role !== 'admin' && user.role !== 'developer' && !user.is_admin) {
			return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
		}
		const id = event.params.id ?? '';
		const owned = await db
			.prepare(`SELECT id FROM personal_quizzes WHERE id = ? AND user_id = ?`)
			.bind(id, user.id)
			.first<{ id: string }>();
		if (!owned) return json({ error: 'Nincs ilyen kvíz.' }, { status: 404 });
		await db.batch([
			db.prepare(`DELETE FROM personal_quiz_questions WHERE quiz_id = ?`).bind(id),
			db.prepare(`DELETE FROM personal_quizzes WHERE id = ? AND user_id = ?`).bind(id, user.id),
			db.prepare(`DELETE FROM collection_items WHERE user_id = ? AND item_key = ?`).bind(user.id, `pquiz:${id}`)
		]);
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült törölni a kvízt.' },
			{ status: 500 }
		);
	}
};
