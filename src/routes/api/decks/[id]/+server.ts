import { json, type RequestHandler } from '@sveltejs/kit';
import type { D1Database } from '@cloudflare/workers-types';
import { getDb, requireUser, type PublicUser } from '$lib/server/infra/db';
import { canPublishDeck, ensureCurriculumSchema } from '$lib/server/curriculum/curriculum';
import { cardKindForSubject } from '$lib/deck/sm2';

/* Saját csomag lekérése, módosítása, törlése.
   Mindhárom requireUser + ownership-ellenőrzéssel (idegen id → 404). */

/** A csomag ownerének user_id-je, vagy null ha nincs ilyen csomag. */
async function ownerOf(db: D1Database, deckId: string): Promise<string | null> {
	const row = await db
		.prepare(`SELECT user_id AS userId FROM decks WHERE id = ?`)
		.bind(deckId)
		.first<{ userId: string }>();
	return row?.userId ?? null;
}

async function guard(
	event: Parameters<RequestHandler>[0],
	db: D1Database
): Promise<{ user: PublicUser; deckId: string } | ReturnType<typeof json>> {
	const user = await requireUser(event, db);
	if (!user) return json({ error: 'Jelentkezz be!' }, { status: 401 });
	const deckId = event.params.id ?? '';
	const owner = await ownerOf(db, deckId);
	if (!owner || owner !== user.id) return json({ error: 'Nincs ilyen csomag.' }, { status: 404 });
	return { user, deckId };
}

export const GET: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const g = await guard(event, db);
		if (g instanceof Response) return g;
		const 		deck = await db
			.prepare(
				`SELECT id, title, COALESCE(description, '') AS description, COALESCE(kind, 'cards') AS kind,
					COALESCE(card_kind, 'word') AS cardKind,
					subject_id AS subjectId, level_id AS levelId,
					material_id AS materialId, lesson_id AS lessonId,
					COALESCE(is_public, 0) AS isPublic,
					COALESCE(is_lesson, 0) AS isLesson
				 FROM decks WHERE id = ?`
			)
			.bind(g.deckId)
			.first<{
				id: string;
				title: string;
				description: string;
				kind: string;
				cardKind: string;
				subjectId: string | null;
				levelId: string | null;
				materialId: string | null;
				lessonId: string | null;
				isPublic: number;
				isLesson: number;
			}>();
		if (!deck) return json({ error: 'Nincs ilyen csomag.' }, { status: 404 });
		// Hivatalos lecke csomag a Kártyák felől nem szerkeszthető: a lecke alatti oldalra mutatunk.
		if ((deck.isLesson ?? 0) === 1) {
			let lessonId: string | null = deck.lessonId;
			try {
				const link = await db.prepare(`SELECT lesson_id AS id FROM deck_lessons WHERE deck_id = ? ORDER BY sort LIMIT 1`).bind(g.deckId).first<{ id: string }>();
				if (link?.id) lessonId = link.id;
			} catch {
				// kapcsoló nélkül marad a régi mező
			}
			return json({ error: 'Ezt a csomagot a lecke szerkesztőben szerkesztheted.', isLesson: true, lessonId }, { status: 403 });
		}
		const cardsRes = await db
			.prepare(
				`SELECT id, COALESCE(front, '') AS front, COALESCE(back, '') AS back,
					COALESCE(section_slug, '') AS sectionSlug
				 FROM deck_cards WHERE deck_id = ? ORDER BY sort, id`
			)
			.bind(g.deckId)
			.all<{ id: string; front: string; back: string; sectionSlug: string }>();
		let lessonIds: string[] = [];
		let lessons: { id: string; title: string }[] = [];
		try {
			const linkRes = await db
				.prepare(
					`SELECT dl.lesson_id AS id, COALESCE(le.title, '') AS title
					 FROM deck_lessons dl LEFT JOIN lessons le ON le.id = dl.lesson_id
					 WHERE dl.deck_id = ?`
				)
				.bind(g.deckId)
				.all<{ id: string; title: string }>();
			const rows = (linkRes.results ?? []).filter((r) => r.id);
			if (deck.lessonId && !rows.some((r) => r.id === deck.lessonId)) {
				rows.unshift({ id: deck.lessonId, title: '' });
			}
			if (rows.length > 0) {
				const ids = rows.map((r) => r.id);
				try {
					const tRes = await db
						.prepare(`SELECT id, title FROM lessons WHERE id IN (${ids.map(() => '?').join(', ')})`)
						.bind(...ids)
						.all<{ id: string; title: string }>();
					const byId = new Map((tRes.results ?? []).map((l) => [l.id, l.title]));
					lessons = ids
						.filter((id) => byId.has(id))
						.map((id) => ({ id, title: byId.get(id) ?? '' }));
				} catch {
					lessons = rows.map((r) => ({ id: r.id, title: r.title ?? '' }));
				}
			} else if (deck.lessonId) {
				lessons = [{ id: deck.lessonId, title: '' }];
			}
			lessonIds = lessons.map((l) => l.id);
		} catch {
			lessonIds = deck.lessonId ? [deck.lessonId] : [];
		}
		return json({
			deck: {
				id: deck.id,
				title: deck.title,
				description: deck.description ?? '',
				kind: deck.kind === 'quiz' ? 'quiz' : 'cards',
				cardKind: deck.cardKind === 'study' ? 'study' : 'word',
				subjectId: deck.subjectId,
				levelId: deck.levelId,
				materialId: deck.materialId,
				lessonId: deck.lessonId,
				lessonIds,
				lessons,
				isPublic: (deck.isPublic ?? 0) === 1,
				cards: cardsRes.results ?? []
			}
		});
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült betölteni a csomagot.' },
			{ status: 500 }
		);
	}
};

export const PATCH: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	let body: {
		title?: string;
		description?: string;
		kind?: string;
		cardKind?: string;
		subjectId?: string | null;
		levelId?: string | null;
		materialId?: string | null;
		lessonId?: string | null;
		lessonIds?: string[];
		isPublic?: boolean;
	};
	try {
		body = await event.request.json();
	} catch {
		return json({ error: 'Hibás kérés.' }, { status: 400 });
	}
	try {
		await ensureCurriculumSchema(db);
		const g = await guard(event, db);
		if (g instanceof Response) return g;
		if (((g.user.muted_until ?? 0) > Date.now()) && g.user.role !== 'admin' && g.user.role !== 'developer' && !g.user.is_admin) {
			return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
		}
		// Hivatalos lecke csomag a Kártyák felől nem írható.
		try {
			const flag = await db
				.prepare(`SELECT COALESCE(is_lesson, 0) AS isLesson FROM decks WHERE id = ?`)
				.bind(g.deckId)
				.first<{ isLesson: number }>();
			if (flag && flag.isLesson === 1) {
				return json({ error: 'Ezt a csomagot a lecke szerkesztőben szerkesztheted.' }, { status: 403 });
			}
		} catch {
			// jelölő nélkül folytatjuk
		}
		// Csatolás és publikálás csak tanárnak: diák kérése 403-mal elutasítva,
		// hogy a felület se tudjon csendben mást mutatni a valóságnál.
		const mayPublish = canPublishDeck(g.user);
		// Leckéhez csatolni csak a lecke szerkesztőből lehet.
		if (body.lessonIds !== undefined || body.lessonId !== undefined)
			return json({ error: 'Leckéhez csak a lecke szerkesztőből csatolhatsz csomagot.' }, { status: 403 });
		if (!mayPublish && body.isPublic !== undefined)
			return json({ error: 'Publikálni csak tanár tud.' }, { status: 403 });
		const sets: string[] = [];
		const args: (string | number | null)[] = [];
		if (body.title !== undefined) {
			const title = body.title.trim().slice(0, 80);
			if (!title) return json({ error: 'Add meg a csomag címét!' }, { status: 400 });
			sets.push('title = ?');
			args.push(title);
		}
		if (body.description !== undefined) {
			sets.push('description = ?');
			args.push(String(body.description ?? '').trim().slice(0, 500));
		}
		if (body.kind !== undefined) {
			if (body.kind !== 'cards')
				return json({ error: 'Már csak kártyacsomag van, kvízcsomag nem.' }, { status: 400 });
		}
		// Típus automatikus: kézi cardKind nem számít, a tantárgy dönt.
		// Nyelvnél Szókártya, máshol Tanulókártya, besorolatlanból Szókártya.
		if (body.subjectId !== undefined) {
			sets.push('subject_id = ?');
			args.push(body.subjectId || null);
		}
		if (body.levelId !== undefined) {
			sets.push('level_id = ?');
			args.push(body.levelId || null);
		}
		if (body.materialId !== undefined) {
			sets.push('material_id = ?');
			args.push(body.materialId || null);
		}
		if (body.isPublic !== undefined) {
			sets.push('is_public = ?');
			args.push(body.isPublic === true ? 1 : 0);
		}
		// Tantárgyváltáskor az automatikus típus is frissül ugyanabban az írásban.
		if (body.subjectId !== undefined) {
			try {
				const newSubjectId = body.subjectId || null;
				let auto: 'word' | 'study' = 'word';
				if (newSubjectId) {
					const subj = await db
						.prepare(`SELECT title, COALESCE(icon, 'book') AS icon FROM subjects WHERE id = ?`)
						.bind(newSubjectId)
						.first<{ title: string; icon: string }>();
					auto = cardKindForSubject(subj?.title ?? '', subj?.icon ?? 'book', newSubjectId);
				}
				sets.push('card_kind = ?');
				args.push(auto);
			} catch {
				// típus nélkül is menthető a besorolás
			}
		}
		if (sets.length === 0) return json({ error: 'Nincs módosítás.' }, { status: 400 });
		if (sets.length > 0) {
			await db
				.prepare(`UPDATE decks SET ${sets.join(', ')} WHERE id = ?`)
				.bind(...args, g.deckId)
				.run();
		}
		// Visszavont publikálás: a mentett példányok sem nyithatók többé.
		if (body.isPublic === false) {
			try {
				await db
					.prepare(`DELETE FROM library WHERE quiz_id = ?`)
					.bind(`deck:${g.deckId}`)
					.run();
			} catch {
				// a könyvtár best-effort takarítása
			}
		}
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült menteni a csomagot.' },
			{ status: 500 }
		);
	}
};

export const DELETE: RequestHandler = async (event) => {
	const db = getDb(event);
	if (!db) return json({ error: 'Az adatbázis most nem elérhető.' }, { status: 503 });
	try {
		await ensureCurriculumSchema(db);
		const g = await guard(event, db);
		if (g instanceof Response) return g;
		if (((g.user.muted_until ?? 0) > Date.now()) && g.user.role !== 'admin' && g.user.role !== 'developer' && !g.user.is_admin) {
			return json({ error: 'A fiókod ideiglenesen némítva van, ezért most nem módosíthatsz.' }, { status: 403 });
		}
		// Hivatalos lecke csomag a Kártyák felől nem törölhető.
		try {
			const flag = await db
				.prepare(`SELECT COALESCE(is_lesson, 0) AS isLesson FROM decks WHERE id = ?`)
				.bind(g.deckId)
				.first<{ isLesson: number }>();
			if (flag && flag.isLesson === 1) {
				return json({ error: 'Ezt a csomagot a lecke szerkesztőben törölheted.' }, { status: 403 });
			}
		} catch {
			// jelölő nélkül folytatjuk
		}
		// CASCADE mellett is explicit töröljük a kártyákat (D1 FK-kikapcsolás ellen).
		await db.batch([
			db.prepare(`DELETE FROM deck_cards WHERE deck_id = ?`).bind(g.deckId),
			db.prepare(`DELETE FROM decks WHERE id = ?`).bind(g.deckId)
		]);
		try {
			await db.prepare(`DELETE FROM deck_lessons WHERE deck_id = ?`).bind(g.deckId).run();
		} catch {
			// kapcsoló még nincs
		}
		try {
			await db.prepare(`DELETE FROM library WHERE quiz_id = ?`).bind(`deck:${g.deckId}`).run();
		} catch {
			// a könyvtár best-effort takarítása
		}
		try {
			await db.prepare(`DELETE FROM collection_items WHERE item_key = ?`).bind(`deck:${g.deckId}`).run();
		} catch {
			// gyűjtemény-kapcsolatok best-effort takarítása
		}
		return json({ ok: true });
	} catch (e) {
		return json(
			{ error: e instanceof Error ? e.message : 'Nem sikerült törölni a csomagot.' },
			{ status: 500 }
		);
	}
};
