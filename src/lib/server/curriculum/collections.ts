import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

export interface UserCollection {
	id: string;
	title: string;
	sort: number;
	createdAt: number;
	itemKeys: string[];
}

export const MAX_COLLECTIONS_PER_USER = 50;
export const MAX_COLLECTION_TITLE_LEN = 60;

export function isValidItemKey(key: string): boolean {
	return key.length > 0 && key.length <= 200 && (
		key.startsWith('deck:') ||
		key.startsWith('pack:') ||
		key.startsWith('cards:') ||
		key.startsWith('pquiz:') ||
		key.startsWith('mindmap:')
	);
}

export function cleanCollectionTitle(raw: unknown): string {
	return typeof raw === 'string' ? raw.trim().slice(0, MAX_COLLECTION_TITLE_LEN) : '';
}

function newCollectionId(): string {
	const r = Math.random().toString(36).slice(2, 10);
	return `col-${Date.now().toString(36)}-${r}`;
}

export async function listUserCollections(db: D1Database, userId: string): Promise<UserCollection[]> {
	const [colRes, itemRes] = await Promise.all([
		db
			.prepare(
				`SELECT id, title, COALESCE(sort, 0) AS sort, created_at AS createdAt
				 FROM collections
				 WHERE user_id = ?
				 ORDER BY sort ASC, created_at ASC`
			)
			.bind(userId)
			.all<{ id: string; title: string; sort: number; createdAt: number }>(),
		db
			.prepare(
				`SELECT collection_id AS collectionId, item_key AS itemKey
				 FROM collection_items
				 WHERE user_id = ?
				 LIMIT 5000`
			)
			.bind(userId)
			.all<{ collectionId: string; itemKey: string }>()
	]);
	const byCol = new Map<string, string[]>();
	for (const row of itemRes.results ?? []) {
		const list = byCol.get(row.collectionId) ?? [];
		list.push(row.itemKey);
		byCol.set(row.collectionId, list);
	}
	return (colRes.results ?? []).map((c) => ({
		id: c.id,
		title: c.title,
		sort: c.sort,
		createdAt: c.createdAt,
		itemKeys: byCol.get(c.id) ?? []
	}));
}

export async function createUserCollection(
	db: D1Database,
	userId: string,
	title: string
): Promise<UserCollection | { error: string; status: number }> {
	const countRow = await db
		.prepare(`SELECT COUNT(*) AS cnt, COALESCE(MAX(sort), -1) AS maxSort FROM collections WHERE user_id = ?`)
		.bind(userId)
		.first<{ cnt: number; maxSort: number }>();
	if ((countRow?.cnt ?? 0) >= MAX_COLLECTIONS_PER_USER) {
		return { error: `Legfeljebb ${MAX_COLLECTIONS_PER_USER} gyűjteményed lehet.`, status: 400 };
	}
	const id = newCollectionId();
	const now = Math.floor(Date.now() / 1000);
	const sort = (countRow?.maxSort ?? -1) + 1;
	await db
		.prepare(`INSERT INTO collections (id, user_id, title, sort, created_at) VALUES (?, ?, ?, ?, ?)`)
		.bind(id, userId, title, sort, now)
		.run();
	return { id, title, sort, createdAt: now, itemKeys: [] };
}

export async function renameUserCollection(
	db: D1Database,
	userId: string,
	collectionId: string,
	title: string
): Promise<boolean> {
	const row = await db
		.prepare(`SELECT id FROM collections WHERE id = ? AND user_id = ?`)
		.bind(collectionId, userId)
		.first<{ id: string }>();
	if (!row) return false;
	await db
		.prepare(`UPDATE collections SET title = ? WHERE id = ? AND user_id = ?`)
		.bind(title, collectionId, userId)
		.run();
	return true;
}

export async function deleteUserCollection(
	db: D1Database,
	userId: string,
	collectionId: string
): Promise<boolean> {
	const row = await db
		.prepare(`SELECT id FROM collections WHERE id = ? AND user_id = ?`)
		.bind(collectionId, userId)
		.first<{ id: string }>();
	if (!row) return false;
	await db.batch([
		db.prepare(`DELETE FROM collection_items WHERE collection_id = ? AND user_id = ?`).bind(collectionId, userId),
		db.prepare(`DELETE FROM collections WHERE id = ? AND user_id = ?`).bind(collectionId, userId)
	]);
	return true;
}

export async function setItemCollections(
	db: D1Database,
	userId: string,
	itemKey: string,
	collectionIds: string[]
): Promise<string[]> {
	const wanted = [...new Set(collectionIds.filter((id) => typeof id === 'string' && id.length > 0))];
	let allowed: string[] = [];
	if (wanted.length > 0) {
		const res = await db
			.prepare(
				`SELECT id FROM collections WHERE user_id = ? AND id IN (${wanted.map(() => '?').join(', ')})`
			)
			.bind(userId, ...wanted)
			.all<{ id: string }>();
		allowed = (res.results ?? []).map((r) => r.id);
	}
	const now = Math.floor(Date.now() / 1000);
	const stmts: D1PreparedStatement[] = [
		db.prepare(`DELETE FROM collection_items WHERE user_id = ? AND item_key = ?`).bind(userId, itemKey)
	];
	for (const colId of allowed) {
		stmts.push(
			db
				.prepare(
					`INSERT OR IGNORE INTO collection_items (collection_id, user_id, item_key, added_at)
					 VALUES (?, ?, ?, ?)`
				)
				.bind(colId, userId, itemKey, now)
		);
	}
	await db.batch(stmts);
	return allowed;
}
