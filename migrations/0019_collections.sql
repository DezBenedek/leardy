-- Felhasználói gyűjtemények a Feladataim oldal rendezéséhez.
-- Egy gyűjteménybe bármilyen saját vagy mentett elem bekerülhet (deck:, pack:, cards: stb.),
-- egy elem egyszerre több gyűjteményben is szerepelhet.
CREATE TABLE IF NOT EXISTS collections (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	sort INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_items (
	collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	item_key TEXT NOT NULL,
	added_at INTEGER NOT NULL,
	PRIMARY KEY (collection_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, sort, created_at);
CREATE INDEX IF NOT EXISTS idx_collection_items_user ON collection_items(user_id, collection_id);
CREATE INDEX IF NOT EXISTS idx_collection_items_key ON collection_items(user_id, item_key);
