import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import {
	cleanCollectionTitle,
	createUserCollection,
	ensureCurriculumSchema,
	listUserCollections
} from '$lib/server/curriculum/curriculum';

const NOSTORE = { 'cache-control': 'private, no-store' };

export const GET: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const user = await requireUser(event, db);
		if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
		const collections = await listUserCollections(db, user.id);
		return json({ collections }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a gyűjteményeket.' },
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
		const title = cleanCollectionTitle(body?.title);
		if (!title) return json({ error: 'Add meg a gyűjtemény nevét!' }, { status: 400 });
		const created = await createUserCollection(db, user.id, title);
		if ('error' in created) return json({ error: created.error }, { status: created.status });
		return json({ ok: true, collection: created }, { headers: NOSTORE });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült létrehozni a gyűjteményt.' },
			{ status: 500 }
		);
	}
};
