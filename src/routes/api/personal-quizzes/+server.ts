import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import { ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';

const NOSTORE = { 'cache-control': 'private, no-store' };

function newId(prefix: string): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const GET: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		const res = await db
			.prepare(
				`SELECT q.id, q.title, COALESCE(q.description, '') AS description,
					q.subject_id AS subjectId, q.level_id AS levelId,
					COALESCE(s.title, '') AS subjectTitle,
					COALESCE(l.title, '') AS levelTitle,
					q.created_at AS createdAt, q.updated_at AS updatedAt,
					(SELECT COUNT(*) FROM personal_quiz_questions qq WHERE qq.quiz_id = q.id) AS questionCount
				 FROM personal_quizzes q
				 LEFT JOIN subjects s ON s.id = q.subject_id
				 LEFT JOIN levels l ON l.id = q.level_id
				 WHERE q.user_id = ?
				 ORDER BY q.updated_at DESC
				 LIMIT 300`
			)
			.bind(user.id)
			.all<{
				id: string;
				title: string;
				description: string;
				subjectId: string | null;
				levelId: string | null;
				subjectTitle: string;
				levelTitle: string;
				createdAt: number;
				updatedAt: number;
				questionCount: number;
			}>();
		return json({ quizzes: res.results ?? [] }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a kvízeket.' },
			{ status: 500 }
		);
	}
};

export const POST: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		if (((user.muted_until ?? 0) > Date.now()) && user.role !== 'admin' && user.role !== 'developer' && !user.is_admin) {
			return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
		}
		const body = await event.request.json().catch(() => ({}));
		const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 80) : '';
		const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 500) : '';
		const subjectId = typeof body?.subjectId === 'string' && body.subjectId ? body.subjectId : null;
		const levelId = typeof body?.levelId === 'string' && body.levelId ? body.levelId : null;
		if (!title) return json({ error: 'Add meg a kvíz címét!' }, { status: 400 });
		const id = newId('pquiz');
		const now = Math.floor(Date.now() / 1000);
		await db
			.prepare(
				`INSERT INTO personal_quizzes (id, user_id, title, description, subject_id, level_id, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(id, user.id, title, description, subjectId, levelId, now, now)
			.run();
		return json({ ok: true, id }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült létrehozni a kvízt.' },
			{ status: 500 }
		);
	}
};
