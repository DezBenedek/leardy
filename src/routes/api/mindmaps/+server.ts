import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import { ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';
import { countMindmapNodes, createDefaultMindmap, mindmapSearchText, normalizeMindmapTree } from '$lib/mindmap/mindmap';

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
				`SELECT m.id, m.title, COALESCE(m.description, '') AS description,
					m.subject_id AS subjectId, m.level_id AS levelId,
					COALESCE(s.title, '') AS subjectTitle,
					COALESCE(l.title, '') AS levelTitle,
					COALESCE(m.data_json, '{}') AS dataJson,
					m.created_at AS createdAt, m.updated_at AS updatedAt
				 FROM mindmaps m
				 LEFT JOIN subjects s ON s.id = m.subject_id
				 LEFT JOIN levels l ON l.id = m.level_id
				 WHERE m.user_id = ?
				 ORDER BY m.updated_at DESC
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
				dataJson: string;
				createdAt: number;
				updatedAt: number;
			}>();
		const mindmaps = (res.results ?? []).map((row) => {
			let parsed: unknown = null;
			try {
				parsed = JSON.parse(row.dataJson || '{}');
			} catch {
				parsed = null;
			}
			const root = normalizeMindmapTree(parsed, row.title);
			return {
				id: row.id,
				title: row.title,
				description: row.description,
				subjectId: row.subjectId,
				levelId: row.levelId,
				subjectTitle: row.subjectTitle,
				levelTitle: row.levelTitle,
				createdAt: row.createdAt,
				updatedAt: row.updatedAt,
				nodeCount: countMindmapNodes(root),
				searchText: mindmapSearchText(root)
			};
		});
		return json({ mindmaps }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a gondolattérképeket.' },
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
		if (!title) return json({ error: 'Add meg a gondolattérkép címét!' }, { status: 400 });
		const root = body?.root ? normalizeMindmapTree(body.root, title) : createDefaultMindmap(title);
		const id = newId('mm');
		const now = Math.floor(Date.now() / 1000);
		await db
			.prepare(
				`INSERT INTO mindmaps (id, user_id, title, description, subject_id, level_id, data_json, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.bind(id, user.id, title, description, subjectId, levelId, JSON.stringify(root), now, now)
			.run();
		return json({ ok: true, id }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült létrehozni a gondolattérképet.' },
			{ status: 500 }
		);
	}
};
