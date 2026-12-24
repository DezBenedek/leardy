-- Személyes kvízek és gondolattérképek a Feladataim oldalhoz.
-- Elkülönített táblák a meglévő decks/SM-2 logika biztonságos megőrzéséhez.
CREATE TABLE IF NOT EXISTS personal_quizzes (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	subject_id TEXT,
	level_id TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_quiz_questions (
	id TEXT PRIMARY KEY,
	quiz_id TEXT NOT NULL REFERENCES personal_quizzes(id) ON DELETE CASCADE,
	question_text TEXT NOT NULL DEFAULT '',
	type TEXT NOT NULL DEFAULT 'choice',
	options_json TEXT NOT NULL DEFAULT '[]',
	correct_answer TEXT NOT NULL DEFAULT '',
	section_slug TEXT NOT NULL DEFAULT '',
	sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mindmaps (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	subject_id TEXT,
	level_id TEXT,
	data_json TEXT NOT NULL DEFAULT '{}',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_personal_quizzes_user ON personal_quizzes(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_quiz_questions_quiz ON personal_quiz_questions(quiz_id, sort);
CREATE INDEX IF NOT EXISTS idx_mindmaps_user ON mindmaps(user_id, updated_at DESC);
