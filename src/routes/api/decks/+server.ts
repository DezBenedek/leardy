import { json, type RequestHandler } from '@sveltejs/kit';
import type { D1PreparedStatement } from '@cloudflare/workers-types';
import { getDb, requireUser } from '$lib/server/infra/db';
import { canPublishDeck, ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';
import { cardKindForSubject } from '$lib/deck/sm2';

/* Saját kártyacsomag létrehozása: csak bejelentkezve, csak magának.
   Típus automatikus: nyelvi tantárgynál (Angol, Német, Olasz, Spanyol)
   mindig Szókártya, minden más tantárgynál mindig Tanulókártya.
   Body: { title, subjectId?, levelId?, materialId?, lessonId?, lessonIds?, isPublic?, cards?: [{front, back}] }
   Több leckéhez csatolás és publikálás csak tanárnak: diák kérése
   csendben privát, csatolás nélküli csomagot hoz létre. */

interface DeckCardInput {
	front?: string;
	back?: string;
}

function newId(prefix: string): string {
	const r = Math.random().toString(36).slice(2, 10);
	return `${prefix}-${Date.now().toString(36)}-${r}`;
}

export const POST: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	const user = await requireUser(event, db);
	if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
	if (((user.muted_until ?? 0) > Date.now()) && user.role !== 'admin' && user.role !== 'developer' && !user.is_admin) return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
	let body: {
		title?: string;
		description?: string;
		kind?: string;
		cardKind?: string;
		subjectId?: string;
		levelId?: string;
		materialId?: string;
		lessonId?: string;
		lessonIds?: string[];
		isPublic?: boolean;
		cards?: DeckCardInput[];
	};
	try {
		body = await event.request.json();
	} catch {
		return json({ error: 'Hibás kérés.' }, { status: 400 });
	}
	const title = body.title?.trim() ?? '';
	const description = String(body.description ?? '').trim().slice(0, 500);
	const kind = 'cards';
	const cards = (body.cards ?? [])
		.map((c) => ({ front: c.front?.trim() ?? '', back: c.back?.trim() ?? '' }))
		.filter((c) => c.front && c.back);
	if (!title) return json({ error: 'Add meg a csomag címét!' }, { status: 400 });
	if (cards.length > 200) return json({ error: 'Legfeljebb 200 kártya lehet egy csomagban.' }, { status: 400 });
	try {
		await ensureCurriculumSchema(db);
		// Leckéhez csatolni csak a lecke szerkesztőből lehet: a Kártyák felől
		// érkező lessonIds/lessonId kérést elutasítjuk.
		if (body.lessonIds !== undefined || body.lessonId) {
			return json({ error: 'Leckéhez csak a lecke szerkesztőből csatolhatsz csomagot.' }, { status: 403 });
		}
		// Automatikus típus a tantárgy alapján, a kliens választása nem számít.
		let cardKind: 'word' | 'study' = 'word';
		try {
			if (body.subjectId) {
				const subj = await db
					.prepare(`SELECT title, COALESCE(icon, 'book') AS icon FROM subjects WHERE id = ?`)
					.bind(body.subjectId)
					.first<{ title: string; icon: string }>();
				cardKind = cardKindForSubject(subj?.title ?? '', subj?.icon ?? 'book', body.subjectId);
			} else {
				cardKind = 'word';
			}
		} catch {
			cardKind = 'word';
		}
		const deckId = newId('deck');
		const now = Math.floor(Date.now() / 1000);
		// Csatolás és publikálás csak tanárnak jár, a diák csomagja privát marad.
		const mayPublish = canPublishDeck(user);
		const lessonIds: string[] = [];
		const isPublic = mayPublish && body.isPublic === true ? 1 : 0;
		const primaryLesson = null;
		const batch: D1PreparedStatement[] = [
			db
				.prepare(
					`INSERT INTO decks (id, user_id, title, description, kind, card_kind, subject_id, level_id, material_id, lesson_id, is_public, is_lesson, created_by, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
				)
				.bind(
					deckId,
					user.id,
					title,
					description,
					kind,
					cardKind,
					body.subjectId || null,
					body.levelId || null,
					body.materialId || null,
					primaryLesson,
					isPublic,
					user.id,
					now
				)
		];
		cards.forEach((c, i) => {
			batch.push(
				db
					.prepare(
						`INSERT INTO deck_cards (id, deck_id, front, back, sort) VALUES (?, ?, ?, ?, ?)`
					)
					.bind(newId('dc'), deckId, c.front, c.back, i)
			);
		});
		await db.batch(batch);
		return json({ ok: true, id: deckId });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült létrehozni a csomagot.' },
			{ status: 500 }
		);
	}
};
