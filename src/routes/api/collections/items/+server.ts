import { json, type RequestHandler } from '@sveltejs/kit';
import { getDb, requireUser } from '$lib/server/infra/db';
import {
	ensureCurriculumSchema,
	isValidItemKey,
	setItemCollections
} from '$lib/server/curriculum/curriculum';

export const PUT: RequestHandler = async (event) => {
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
		const itemKey = typeof body?.itemKey === 'string' ? body.itemKey.trim() : '';
		if (!isValidItemKey(itemKey)) return json({ error: 'Érvénytelen elem.' }, { status: 400 });
		const rawIds = Array.isArray(body?.collectionIds) ? body.collectionIds : [];
		const collectionIds = rawIds.filter((id: unknown): id is string => typeof id === 'string');
		const saved = await setItemCollections(db, user.id, itemKey, collectionIds);
		return json({ ok: true, itemKey, collectionIds: saved });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült menteni a besorolást.' },
			{ status: 500 }
		);
	}
};
