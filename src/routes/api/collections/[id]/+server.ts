import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import {
	cleanCollectionTitle,
	deleteUserCollection,
	ensureCurriculumSchema,
	renameUserCollection
} from '$lib/server/curriculum/curriculum';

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
		if (!id) return json({ error: 'Hiányzik a gyűjtemény.' }, { status: 400 });
		const body = await event.request.json().catch(() => ({}));
		const title = cleanCollectionTitle(body?.title);
		if (!title) return json({ error: 'Add meg a gyűjtemény nevét!' }, { status: 400 });
		const ok = await renameUserCollection(db, user.id, id, title);
		if (!ok) return json({ error: 'Nincs ilyen gyűjtemény.' }, { status: 404 });
		return json({ ok: true, id, title });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült módosítani a gyűjteményt.' },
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
		if (!id) return json({ error: 'Hiányzik a gyűjtemény.' }, { status: 400 });
		const ok = await deleteUserCollection(db, user.id, id);
		if (!ok) return json({ error: 'Nincs ilyen gyűjtemény.' }, { status: 404 });
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült törölni a gyűjteményt.' },
			{ status: 500 }
		);
	}
};
