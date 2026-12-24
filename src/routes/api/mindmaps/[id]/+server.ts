import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import { ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';
import { normalizeMindmapTree } from '$lib/mindmap/mindmap';

const NOSTORE = { 'cache-control': 'private, no-store' };

export const GET: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		const id = event.params.id ?? '';
		const row = await db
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
				 WHERE m.id = ? AND m.user_id = ?`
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
				dataJson: string;
				createdAt: number;
				updatedAt: number;
			}>();
		if (!row) return json({ error: 'Nincs ilyen gondolattérkép.' }, { status: 404 });
		let parsed: unknown = null;
		try {
			parsed = JSON.parse(row.dataJson || '{}');
		} catch {
			parsed = null;
		}
		const root = normalizeMindmapTree(parsed, row.title);
		return json(
			{
				mindmap: {
					id: row.id,
					title: row.title,
					description: row.description,
					subjectId: row.subjectId,
					levelId: row.levelId,
					subjectTitle: row.subjectTitle,
					levelTitle: row.levelTitle,
					root,
					createdAt: row.createdAt,
					updatedAt: row.updatedAt
				}
			},
			{ headers: NOSTORE }
		);
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a gondolattérképet.' },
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
		const current = await db
			.prepare(`SELECT id, title FROM mindmaps WHERE id = ? AND user_id = ?`)
			.bind(id, user.id)
			.first<{ id: string; title: string }>();
		if (!current) return json({ error: 'Nincs ilyen gondolattérkép.' }, { status: 404 });
		const body = await event.request.json().catch(() => ({}));
		const sets: string[] = [];
		const args: (string | number | null)[] = [];
		let effectiveTitle = current.title;
		if (body?.title !== undefined) {
			const title = String(body.title ?? '').trim().slice(0, 80);
			if (!title) return json({ error: 'Add meg a gondolattérkép címét!' }, { status: 400 });
			sets.push('title = ?');
			args.push(title);
			effectiveTitle = title;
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
		if (body?.root !== undefined) {
			const normalized = normalizeMindmapTree(body.root, effectiveTitle);
			sets.push('data_json = ?');
			args.push(JSON.stringify(normalized));
		}
		if (sets.length === 0) return json({ error: 'Nincs módosítás.' }, { status: 400 });
		sets.push('updated_at = ?');
		args.push(Math.floor(Date.now() / 1000));
		await db
			.prepare(`UPDATE mindmaps SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
			.bind(...args, id, user.id)
			.run();
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült menteni a gondolattérképet.' },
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
			.prepare(`SELECT id FROM mindmaps WHERE id = ? AND user_id = ?`)
			.bind(id, user.id)
			.first<{ id: string }>();
		if (!owned) return json({ error: 'Nincs ilyen gondolattérkép.' }, { status: 404 });
		await db.batch([
			db.prepare(`DELETE FROM mindmaps WHERE id = ? AND user_id = ?`).bind(id, user.id),
			db.prepare(`DELETE FROM collection_items WHERE user_id = ? AND item_key = ?`).bind(user.id, `mindmap:${id}`)
		]);
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült törölni a gondolattérképet.' },
			{ status: 500 }
		);
	}
};
