#!/usr/bin/env node
/* Helyi D1 adatbázis feltöltése bőséges példa tananyagokkal,
   bekezdésenkénti kvízekkel, kártyacsomagokkal és tantermekkel.
   Használat: node scripts/seed-local-demo.mjs */

import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ACCENTS = {
	á: 'a', é: 'e', í: 'i', ó: 'o', ö: 'o', ő: 'o', ú: 'u', ü: 'u', ű: 'u'
};

function slugify(text) {
	return text
		.toLowerCase()
		.split('')
		.map((ch) => ACCENTS[ch] ?? ch)
		.join('')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

function sqlStr(v) {
	if (v === null || v === undefined) return 'NULL';
	return `'${String(v).replace(/'/g, "''")}'`;
}

const now = Math.floor(Date.now() / 1000);
const DAY = 86400;
const TEACHER_ID = 'system';
const STUDENT_ID = '05d0235c-ae99-45ef-a39a-a48d15e91aae';

const sql = [];

function addLevel(id, subjectId, title, sort) {
	sql.push(
		`INSERT OR REPLACE INTO levels (id, subject_id, title, sort) VALUES (${sqlStr(id)}, ${sqlStr(subjectId)}, ${sqlStr(title)}, ${sort});`
	);
}

function addMaterial(id, levelId, title, sort) {
	sql.push(
		`INSERT OR REPLACE INTO materials (id, level_id, title, sort) VALUES (${sqlStr(id)}, ${sqlStr(levelId)}, ${sqlStr(title)}, ${sort});`
	);
}

function choiceQ(text, options, correct) {
	return { type: 'choice', text, options: JSON.stringify(options), correct };
}
function tfQ(text, isTrue) {
	return { type: 'tf', text, options: JSON.stringify(['Igaz', 'Hamis']), correct: isTrue ? 'Igaz' : 'Hamis' };
}
function textQ(text, correct) {
	return { type: 'text', text, options: '[]', correct };
}
function matchQ(text, pairs) {
	return {
		type: 'match',
		text,
		options: JSON.stringify({ pairs: pairs.map(([left, right]) => ({ left, right })) }),
		correct: JSON.stringify(pairs.map(([, right]) => right))
	};
}
function orderQ(text, items) {
	return {
		type: 'order',
		text,
		options: JSON.stringify(items),
		correct: JSON.stringify(items)
	};
}

let lessonCount = 0;
let questionCount = 0;
let deckCount = 0;
let cardCount = 0;

function addLesson(id, materialId, title, sort, sections) {
	lessonCount++;
	const usedSlugs = new Set();
	const bodyParts = [];
	const resolvedSections = [];

	for (const sec of sections) {
		let base = slugify(sec.title) || 'bekezdes';
		let slug = base;
		let suffix = 2;
		while (usedSlugs.has(slug)) slug = `${base}-${suffix++}`;
		usedSlugs.add(slug);
		bodyParts.push(`## ${sec.title}\n\n${sec.body.trim()}`);
		resolvedSections.push({ ...sec, slug });
	}

	const bodyMd = bodyParts.join('\n\n');
	sql.push(
		`INSERT OR REPLACE INTO lessons (id, material_id, title, body_md, sort, content_json, content_revision) VALUES (${sqlStr(id)}, ${sqlStr(materialId)}, ${sqlStr(title)}, ${sqlStr(bodyMd)}, ${sort}, NULL, 1);`
	);

	const allQuestions = [];
	for (const sec of resolvedSections) {
		for (const q of sec.questions ?? []) {
			allQuestions.push({ ...q, sectionSlug: sec.slug });
		}
	}

	if (allQuestions.length > 0) {
		const quizId = `quiz-${id}`;
		sql.push(
			`INSERT OR REPLACE INTO quizzes (id, lesson_id, section_slug, title, sort) VALUES (${sqlStr(quizId)}, ${sqlStr(id)}, '', ${sqlStr(`${title}: kvíz`)}, 0);`
		);
		sql.push(`DELETE FROM quiz_questions WHERE quiz_id = ${sqlStr(quizId)};`);
		allQuestions.forEach((q, idx) => {
			questionCount++;
			const qid = `qq-${id}-${idx + 1}`;
			sql.push(
				`INSERT OR REPLACE INTO quiz_questions (id, quiz_id, question_text, type, options_json, correct_answer, sort, section_slug) VALUES (${sqlStr(qid)}, ${sqlStr(quizId)}, ${sqlStr(q.text)}, ${sqlStr(q.type)}, ${sqlStr(q.options)}, ${sqlStr(q.correct)}, ${idx}, ${sqlStr(q.sectionSlug)});`
			);
		});
	}
}

function addDeck({ id, userId, title, cardKind, subjectId, levelId = null, materialId = null, lessonIds = [], isPublic = 1, isLesson = 0, saveForStudent = false, cards }) {
	deckCount++;
	sql.push(
		`INSERT OR REPLACE INTO decks (id, user_id, title, kind, card_kind, subject_id, level_id, material_id, lesson_id, is_public, created_at, is_lesson, created_by) VALUES (${sqlStr(id)}, ${sqlStr(userId)}, ${sqlStr(title)}, 'cards', ${sqlStr(cardKind)}, ${sqlStr(subjectId)}, ${sqlStr(levelId)}, ${sqlStr(materialId)}, ${sqlStr(lessonIds[0] ?? null)}, ${isPublic}, ${now - deckCount * 300}, ${isLesson}, ${sqlStr(userId)});`
	);
	sql.push(`DELETE FROM deck_cards WHERE deck_id = ${sqlStr(id)};`);
	cards.forEach(([front, back], idx) => {
		cardCount++;
		sql.push(
			`INSERT OR REPLACE INTO deck_cards (id, deck_id, front, back, sort, section_slug) VALUES (${sqlStr(`dc-${id}-${idx + 1}`)}, ${sqlStr(id)}, ${sqlStr(front)}, ${sqlStr(back)}, ${idx}, '');`
		);
	});
	sql.push(`DELETE FROM deck_lessons WHERE deck_id = ${sqlStr(id)};`);
	lessonIds.forEach((lid, idx) => {
		sql.push(
			`INSERT OR REPLACE INTO deck_lessons (deck_id, lesson_id, sort) VALUES (${sqlStr(id)}, ${sqlStr(lid)}, ${idx});`
		);
	});
	if (saveForStudent) {
		sql.push(
			`INSERT OR REPLACE INTO library (user_id, quiz_id, added_at) VALUES (${sqlStr(STUDENT_ID)}, ${sqlStr(`deck:${id}`)}, ${now - deckCount * 120});`
		);
	}
}

// ============================================================================
// 1. TÖRTÉNELEM (9., 10., 11., 12. évfolyam)
// ============================================================================
addLevel('hist-9', 'history', '9. évfolyam', 0);
addLevel('hist-10', 'history', '10. évfolyam', 1);
addLevel('hist-11', 'history', '11. évfolyam', 2);
addLevel('hist-12', 'history', '12. évfolyam', 3);

addMaterial('hist-9-okor', 'hist-9', 'Az ókori civilizációk', 0);
addMaterial('hist-9-kozepkor', 'hist-9', 'A középkori Európa', 1);
addMaterial('hist-9-arpad', 'hist-9', 'Az Árpád-kor', 2);
addMaterial('hist-10-felfedezes', 'hist-10', 'Földrajzi felfedezések és reformáció', 0);
addMaterial('hist-10-torok', 'hist-10', 'Három részre szakadt ország', 1);
addMaterial('hist-10-felvilagosodas', 'hist-10', 'Felvilágosodás és forradalmak', 2);
addMaterial('hist-11-reformkor', 'hist-11', 'Reformkor és 1848-49', 0);
addMaterial('hist-11-dualizmus', 'hist-11', 'A dualizmus kora', 1);
addMaterial('hist-12-vh1', 'hist-12', 'Az első világháború és Trianon', 0);
addMaterial('hist-12-hideghaboru', 'hist-12', 'A hidegháború és 1956', 1);

addLesson('hist-gorog-demokracia', 'hist-9-okor', 'Az athéni demokrácia kialakulása', 0, [
	{
		title: 'A polisz és a reformok kezdete',
		body: `Az ókori Görögország alapvető államformája a **polisz** (városállam) volt. Athénban a Kr. e. 7-6. században az arisztokrácia és a démosz (köznép) ellentéte súlyos társadalmi válsághoz vezetett.

- **Drakón (Kr. e. 621):** első írásba foglalt, szigorú törvények.
- **Szolón (Kr. e. 594):** eltörölte az adósrabszolgaságot, és vagyoni cenzus alapján négy csoportba (timokrácia) sorolta a polgárokat.
- **Peiszisztratosz:** türannoszként támogatta a parasztságot és a kereskedelmet.`,
		questions: [
			choiceQ('Melyik athéni reformátor törölte el az adósrabszolgaságot Kr. e. 594-ben?', ['Szolón', 'Drakón', 'Kleiszthenész', 'Periklész'], 'Szolón'),
			tfQ('Szolón reformja után a politikai jogokat kizárólag a származás döntötte el.', false),
			textQ('Hogyan nevezték az ókori görög városállamot?', 'polisz')
		]
	},
	{
		title: 'Kleiszthenész és a területi felosztás',
		body: `**Kleiszthenész (Kr. e. 508)** felszámolta a nemzetségi alapot, és **területi phülékre** osztotta Attikát (10 phülé). Mindegyik phülé tartalmazott városi, tengerparti és belső vidéki területeket is, így megtörte az arisztokrácia helyi befolyását.

Bevezette a **cserépszavazást (osztrakiszmosz)**, amellyel 10 évre száműzni lehetett azt, aki veszélyeztette a demokráciát.`,
		questions: [
			choiceQ('Hány területi phülére osztotta Kleiszthenész Attikát?', ['10', '4', '12', '500'], '10'),
			choiceQ('Mi volt a cserépszavazás (osztrakiszmosz) célja?', ['A türannisz visszatérésének megakadályozása', 'Az adók kivetése', 'A hadvezérek megválasztása', 'A bírák sorsolása'], 'A türannisz visszatérésének megakadályozása'),
			tfQ('A cserépszavazással száműzött polgár vagyonát elkobozták.', false)
		]
	},
	{
		title: 'Periklész kora és a közvetlen demokrácia',
		body: `A **Kr. e. 5. század közepén**, Periklész sztratégosz működése idején teljesedett ki a klasszikus athéni demokrácia:

| Intézmény | Feladata | Tagság módja |
| --- | --- | --- |
| Népgyűlés (ekklészia) | Törvényhozás, háború és béke | Minden 20 év feletti athéni férfi polgár |
| Ötszázak tanácsa (bulé) | Napirend előkészítése, végrehajtás | Sorsolás (50 fő / phülé) |
| Esküdtbíróság (héliaia) | Igazságszolgáltatás | Sorsolás (6000 fő) |
| Sztratégoszok (10 fő) | Hadsereg és külügy vezetése | Választás (újraválaszthatók) |

A szegényebb polgárok részvételét **napidíj** biztosította. Nők, metoikoszok (betelepülők) és rabszolgák azonban nem rendelkeztek polgárjoggal.`,
		questions: [
			matchQ('Párosítsd az athéni intézményeket a feladatukkal!', [
				['Népgyűlés (ekklészia)', 'Törvényhozás'],
				['Ötszázak tanácsa (bulé)', 'Napirend előkészítése'],
				['Esküdtbíróság (héliaia)', 'Igazságszolgáltatás'],
				['Sztratégoszok', 'Hadsereg vezetése']
			]),
			orderQ('Tedd időrendbe az athéni politikusokat!', ['Drakón', 'Szolón', 'Kleiszthenész', 'Periklész']),
			tfQ('A sztratégoszokat sorsolással jelölték ki az athéni demokráciában.', false)
		]
	}
]);

addLesson('hist-roma-koztarsasag', 'hist-9-okor', 'A Római Köztársaság és a pun háborúk', 1, [
	{
		title: 'Patríciusok és plebejusok küzdelme',
		body: `Róma Kr. e. 509-ben űzte el az utolsó királyt, és megalapította a **köztársaságot**. A politikai hatalom kezdetben a **patríciusok** (ősi nemzetségek) kezében volt, míg a **plebejusok** (köznép) csak adóztak és katonáskodtak.

A plebejusok kivonulásokkal (secessio) kiharcolták:
- a **néptribunus** tisztségét (vétójog, sérthetetlenség),
- a **XII táblás törvényeket** (Kr. e. 451),
- a **Licinius-Sextius-féle törvényeket** (Kr. e. 367: az egyik consul plebejus is lehet).`,
		questions: [
			choiceQ('Melyik jog illette meg a néptribunust a szenátus döntéseivel szemben?', ['Vétójog', 'Háborúindítás joga', 'Pénzverés joga', 'Törvényhozási monopólium'], 'Vétójog'),
			textQ('Hány táblára vésték fel Róma első írott törvényeit Kr. e. 451-ben? (római vagy arab számmal)', '12')
		]
	},
	{
		title: 'A pun háborúk és Hannibál hadjárata',
		body: `Itália meghódítása után Róma a Földközi-tenger nyugati medencéjének urával, **Karthágóval** került szembe.

1. **Első pun háború (Kr. e. 264-241):** harc Szicíliáért, Róma kiépíti flottáját és megszerzi első provinciáját.
2. **Második pun háború (Kr. e. 218-201):** a karthágói **Hannibál** átkelt az Alpokon, és **Cannaenél (Kr. e. 216)** megsemmisítő vereséget mért a rómaiakra. Végül **Scipio Africanus** Zama mellett (Kr. e. 202) legyőzte Hannibált.
3. **Harmadik pun háború (Kr. e. 149-146):** Karthágó teljes elpusztítása.`,
		questions: [
			choiceQ('Hol aratta Hannibál leghíresebb győzelmét a rómaiak felett Kr. e. 216-ban?', ['Cannae', 'Zama', 'Actium', 'Pharszalosz'], 'Cannae'),
			choiceQ('Melyik római hadvezér győzte le Hannibált Zama mellett?', ['Scipio Africanus', 'Julius Caesar', 'Pompeius', 'Sulla'], 'Scipio Africanus'),
			tfQ('Szicília lett Róma legelső provinciája az első pun háború után.', true)
		]
	}
]);

addLesson('hist-huberiseg', 'hist-9-kozepkor', 'A nyugat-európai hűbériség és uradalom', 0, [
	{
		title: 'A hűbéri lánc működése',
		body: `A Frank Birodalom korában alakult ki a **hűbériség (feudalizmus)**. A király (hűbérúr) földet (benefícium, később örökölhető feudum) adott a nemesnek (**vazallus**), aki cserébe hűséggel és katonai szolgálattal tartozott.

> „Vazallusom vazallusa nem az én vazallusom” - a hűbéri láncban mindenki csak a közvetlen urának tartozott engedelmességgel.`,
		questions: [
			choiceQ('Mit kapott a vazallus a hűbérúrtól a katonai szolgálatért cserébe?', ['Földet (hűbérbirtokot)', 'Pénzbeli zsoldot', 'Városi polgárjogot', 'Céhszabadalmat'], 'Földet (hűbérbirtokot)'),
			tfQ('A hűbéri láncon belül a király közvetlenül parancsolt minden kisnemesnek.', false)
		]
	},
	{
		title: 'Az önellátó uradalom és a jobbágyság',
		body: `A középkori gazdaság alapja a földesúri **uradalom** volt, amely két részből állt:
- **Majorság (allódium):** a földesúr saját kezelésében lévő föld, amelyet a jobbágyok robotmunkával műveltek.
- **Jobbágytelkek:** a jobbágyok használatában lévő földek, amelyek után terményjáradékot (kilenced), pénzadót és ajándékokat fizettek. Az egyháznak emellett **tizedet** adtak.

A termelést a **háromnyomásos gazdálkodás** (őszi vetés, tavaszi vetés, ugar) és a nehézeke tette hatékonyabbá.`,
		questions: [
			choiceQ('Mi volt a neve a földesúr saját kezelésében maradt birtokrésznek?', ['Majorság (allódium)', 'Jobbágytelek', 'Céh', 'Közlegelő'], 'Majorság (allódium)'),
			choiceQ('Melyik adót fizették a jobbágyok az egyháznak?', ['Tized', 'Kilenced', 'Kapuadó', 'Harmincadvám'], 'Tized')
		]
	}
]);

addLesson('hist-szent-istvan', 'hist-9-arpad', 'Szent István államalapítása', 0, [
	{
		title: 'A keresztény királyság születése',
		body: `Géza fejedelem megkezdte a nyugati orientációt, fia, **Vajk (István)** pedig befejezte az államalapítást. A hatalomért meg kellett küzdenie a szeniorátus elvére hivatkozó **Koppánnyal (997)**, akit német lovagok segítségével győzött le.

**1000 karácsonyán (vagy 1001. január 1-jén)** II. Szilveszter pápa koronájával magyar királlyá koronázták.`,
		questions: [
			choiceQ('Milyen öröklési elvre hivatkozott Koppány Istvánnal szemben?', ['Szeniorátus (a legidősebb férfi rokon örököl)', 'Primogenitúra (az elsőszülött fiú örököl)', 'Szabad királyválasztás', 'Nőági öröklés'], 'Szeniorátus (a legidősebb férfi rokon örököl)'),
			textQ('Melyik évben koronázták meg Szent Istvánt? (elfogadott évszám)', '1000')
		]
	},
	{
		title: 'Vármegyerendszer és egyházszervezet',
		body: `István a nemzetségi szervezet helyett területi alapon **királyi vármegyéket** hozott létre (élükön az **ispánnal**). Az ispán beszedte az adókat (kétharmada a királyé, egyharmada az övé maradt), bíráskodott és vezette a vármegye haderejét.

Az egyházat 10 püspökségre és 2 érsekségre (**Esztergom** és **Kalocsa**) osztotta, és elrendelte, hogy **minden tíz falu építsen egy templomot**.`,
		questions: [
			choiceQ('Melyik két város lett érseki központ Szent István idején?', ['Esztergom és Kalocsa', 'Székesfehérvár és Veszprém', 'Eger és Pécs', 'Győr és Vác'], 'Esztergom és Kalocsa'),
			tfQ('Szent István törvénye szerint minden tíz falunak közösen kellett egy templomot építenie.', true),
			choiceQ('Ki állt a királyi vármegye élén?', ['Az ispán', 'A nádor', 'Az országbíró', 'A vajda'], 'Az ispán')
		]
	}
]);

addLesson('hist-aranybulla', 'hist-9-arpad', 'Az Aranybulla és a tatárjárás', 1, [
	{
		title: 'II. András és az 1222-es Aranybulla',
		body: `II. András „új intézkedései” (birtokadományozások, pénzrontás) elégedetlenséget szültek a királyi szerviensek körében. **1222-ben** kiadta az **Aranybullát**, amely a nemesi jogok alapokmánya lett:
- A szerviensek **adómentessége** és személyes szabadsága (bírói ítélet nélkül nem foghatók el).
- Külföldi hadjáratban csak a király pénzén kötelesek részt venni.
- **Ellenállási záradék:** ha a király megszegi a törvényt, a nemesek hűtlenség vádja nélkül ellentmondhatnak neki.`,
		questions: [
			textQ('Melyik évben adta ki II. András az Aranybullát?', '1222'),
			tfQ('Az Aranybulla szerint a királyi szerviensek csak bírói ítélettel voltak elfoghatók.', true)
		]
	},
	{
		title: 'A tatárjárás (1241-1242) és IV. Béla újjáépítése',
		body: `Batu kán mongol seregei **1241. április 11-én a muhi csatában** legyőzték IV. Béla seregét. A király Dalmáciába menekült, az ország lakosságának jelentős része elpusztult.

A mongolok 1242 tavaszán kivonultak (Ögödej nagykán halála miatt). **IV. Béla**, a „második honalapító” ezután:
- kővárakat építtetett (birtokadományokkal ösztönözve a bárókat),
- hospeseket (telepeseket) és kunokat hívott az országba,
- megerősítette a városokat (pl. Buda várhegye).`,
		questions: [
			choiceQ('Hol szenvedett vereséget IV. Béla a mongoloktól 1241-ben?', ['Muhi', 'Mohács', 'Kenyérmező', 'Nándorfehérvár'], 'Muhi'),
			choiceQ('Miért nevezzük IV. Bélát második honalapítónak?', ['Újjáépítette az országot, kővárakat emeltetett és telepeseket hívott', 'Ő fogadta el az Aranybullát', 'Ő alapította az esztergomi érsekséget', 'Ő vezette be az aranyforintot'], 'Újjáépítette az országot, kővárakat emeltetett és telepeseket hívott')
		]
	}
]);

addLesson('hist-felfedezesek', 'hist-10-felfedezes', 'A nagy földrajzi felfedezések', 0, [
	{
		title: 'Okok és technikai feltételek',
		body: `A 15. század végén az Oszmán Birodalom elzárta a levantei kereskedelmi utakat, ezért Európa új tengeri utat keresett India fűszerei felé.

A nyílt óceáni hajózást új találmányok tették lehetővé:
- **Karavella:** magas oldalfalú, háromárbócos, jól kormányozható vitorlás.
- **Iránytű és asztrolábium:** pontos tájékozódás a nyílt vízen.
- A Föld gömb alakjának elfogadása.`,
		questions: [
			choiceQ('Melyik új hajótípus tette lehetővé az óceánok átszelését?', ['Karavella', 'Gálya', 'Triérész', 'Gőzhajó'], 'Karavella'),
			tfQ('A levantei kereskedelem megdrágulása az oszmán terjeszkedés következménye volt.', true)
		]
	},
	{
		title: 'Portugál és spanyol expedíciók',
		body: `A felfedezések élén Portugália és Spanyolország állt. A két hatalom az **1494-es tordesillasi szerződésben** felosztotta egymás között az újonnan felfedezett világot.

- **Bartolomeu Dias (1487):** elérte Afrika déli csúcsát (Jóreménység foka).
- **Kolumbusz Kristóf (1492):** nyugati irányban elhajózva elérte Amerikát.
- **Vasco da Gama (1498):** Afrika megkerülésével eljutott Indiába.
- **Magellán expedíciója (1519-1522):** az első Föld körüli út.`,
		questions: [
			matchQ('Párosítsd a felfedezőket az eredményükkel!', [
				['Kolumbusz Kristóf', 'Amerika elérése (1492)'],
				['Vasco da Gama', 'Tengeri út Indiába (1498)'],
				['Bartolomeu Dias', 'Jóreménység foka (1487)'],
				['Magellán', 'Első Föld körüli hajóút']
			]),
			orderQ('Tedd időrendbe a felfedezéseket!', ['Jóreménység foka', 'Amerika felfedezése', 'India elérése', 'Föld körüli út'])
		]
	}
]);

addLesson('hist-reformacio', 'hist-10-felfedezes', 'A reformáció és ellenreformáció', 1, [
	{
		title: 'Luther Márton és a 95 tétel',
		body: `A 16. század elején a katolikus egyházban elterjedt a **búcsúcédulák** árusítása. **1517. október 31-én Luther Márton** Wittenbergben közzétette 95 tételét.

Luther fő tanításai:
- **Sola fide:** egyedül hit által üdvözülhet az ember.
- **Sola scriptura:** a hit egyetlen forrása a Biblia (lefordította németre).
- Olcsó egyház, cölibátus eltörlése, két szentség (keresztség, úrvacsora).`,
		questions: [
			textQ('Melyik évben tette közzé Luther Márton a 95 tételt?', '1517'),
			choiceQ('Mit jelent a „sola scriptura” elve?', ['A hit egyetlen forrása a Biblia', 'A pápa tévedhetetlensége', 'A bűnbocsánat megvásárolhatósága', 'Az eleve elrendelés tana'], 'A hit egyetlen forrása a Biblia')
		]
	},
	{
		title: 'Kálvin és a katolikus megújulás',
		body: `**Kálvin János** Genfben dolgozta ki a református irányzatot, amelynek központi tanítása a **predesztináció** (eleve elrendelés). A szorgalmas munkát és a puritán életmódot Isten áldásának jelének tekintette.

A katolikus egyház válaszul összehívta a **tridenti zsinatot (1545-1563)**, megerősítette a pápai hatalmat, papneveldéket alapított, és megalakult a **jezsuita rend** (Loyolai Szent Ignác).`,
		questions: [
			choiceQ('Melyik irányzat központi tanítása a predesztináció?', ['Kálvinizmus (református)', 'Evangélikus', 'Anglikán', 'Ortodox'], 'Kálvinizmus (református)'),
			choiceQ('Melyik zsinat fogalmazta meg a katolikus megújulás programját?', ['Tridenti zsinat', 'Niceai zsinat', 'Konstanzi zsinat', 'Második vatikáni zsinat'], 'Tridenti zsinat')
		]
	}
]);

addLesson('hist-mohacs-1541', 'hist-10-torok', 'Mohácstól Buda elestéig (1526-1541)', 0, [
	{
		title: 'A mohácsi csata (1526. augusztus 29.)',
		body: `I. Szulejmán szultán túlerőben lévő serege **1526. augusztus 29-én** Mohácsnál megsemmisítő vereséget mért a II. Lajos és Tomori Pál vezette magyar hadra. A király menekülés közben a Csele-patakba fulladt.

A csatát követően **kettős királyválasztás** történt: a rendek egyik része **Szapolyai Jánost**, a másik **Habsburg Ferdinándot** választotta királlyá.`,
		questions: [
			textQ('Melyik évben zajlott a mohácsi csata?', '1526'),
			choiceQ('Ki volt a két egymással szemben álló magyar király Mohács után?', ['Szapolyai János és Habsburg Ferdinánd', 'Hunyadi Mátyás és III. Frigyes', 'Bocskai István és Rudolf', 'Bethlen Gábor és II. Ferdinánd'], 'Szapolyai János és Habsburg Ferdinánd')
		]
	},
	{
		title: 'Buda eleste és az ország három részre szakadása',
		body: `Szapolyai János halála (1540) után Ferdinánd ostrom alá vette Budát. Szulejmán felmentette a várost, majd **1541. augusztus 29-én** csellel elfoglalta.

Az ország 150 évre **három részre szakadt**:
1. **Királyi Magyarország** (Habsburg-kézen, központja Pozsony).
2. **Török hódoltság** (az ország középső része, budai vilajet).
3. **Erdélyi Fejedelemség** (oszmán vazallus, de belső önállósággal).`,
		questions: [
			textQ('Melyik évben foglalta el a török Budát csellel?', '1541'),
			choiceQ('Melyik város lett a Királyi Magyarország fővárosa Buda eleste után?', ['Pozsony', 'Gyulafehérvár', 'Eger', 'Debrecen'], 'Pozsony')
		]
	}
]);

addLesson('hist-francia-forr', 'hist-10-felvilagosodas', 'A francia forradalom (1789)', 0, [
	{
		title: 'A rendi társadalom válsága és a Bastille ostroma',
		body: `1789-re Franciaország államcsőd szélére jutott. A társadalom három rendre oszlott, de az adókat szinte kizárólag a **harmadik rend** (polgárság, parasztság) fizette.

XVI. Lajos összehívta a rendi gyűlést, ahol a harmadik rend **Alkotmányozó Nemzetgyűléssé** nyilvánította magát. **1789. július 14-én** a párizsi nép megostromolta a **Bastille** börtönerődöt.`,
		questions: [
			choiceQ('Melyik eseményt tekintjük a francia forradalom jelképes kezdetének?', ['A Bastille ostroma (1789. július 14.)', 'A waterlooi csata', 'A bécsi kongresszus', 'A bostoni teadélután'], 'A Bastille ostroma (1789. július 14.)'),
			tfQ('A francia rendi társadalomban a nemesség és a papság fizette az adók többségét.', false)
		]
	},
	{
		title: 'Emberi és Polgári Jogok Nyilatkozata',
		body: `1789 augusztusában a Nemzetgyűlés eltörölte a feudális kiváltságokat és elfogadta az **Emberi és Polgári Jogok Nyilatkozatát**:
- Minden ember szabadon és egyenlő jogokkal születik.
- A népszuverenitás elve: minden hatalom a nemzettől származik.
- A szabadság, a tulajdon, a biztonság és az elnyomással szembeni ellenállás alapvető jogok.
- A hatalmi ágak szétválasztása (Montesquieu nyomán).`,
		questions: [
			choiceQ('Melyik felvilágosult gondolkodó nevéhez fűződik a hatalmi ágak szétválasztásának elve?', ['Montesquieu', 'Hobbes', 'Machiavelli', 'Marx'], 'Montesquieu'),
			tfQ('Az 1789-es nyilatkozat kimondta a törvény előtti egyenlőséget.', true)
		]
	}
]);

addLesson('hist-reformkor', 'hist-11-reformkor', 'Széchenyi és Kossuth a reformkorban', 0, [
	{
		title: 'Széchenyi István programja',
		body: `A reformkor kezdetét **Széchenyi István** 1830-as *Hitel* című művéhez kötjük. Széchenyi szerint a polgári átalakulás legnagyobb akadálya az **ősiség** törvénye, mert a nemesek nem tudnak birtokaikra hitelt felvenni.

Fő törekvései:
- Bécs támogatásával, fokozatos gazdasági modernizáció.
- Az arisztokrácia vezető szerepe.
- Gyakorlati alkotások: **MTA (1825)**, **Lánchíd**, gőzhajózás, lóversenyzés, kaszinó.`,
		questions: [
			choiceQ('Melyik 1830-as művével indította el Széchenyi a reformkort?', ['Hitel', 'Kelet Népe', 'Pesti Hírlap', 'Nemzeti dal'], 'Hitel'),
			choiceQ('Mi akadályozta Széchenyi szerint a nemesi birtokok hitelképességét?', ['Az ősiség törvénye', 'A tized', 'A robot', 'A céhrendszer'], 'Az ősiség törvénye')
		]
	},
	{
		title: 'Kossuth Lajos és a kötelező örökváltság',
		body: `**Kossuth Lajos** a *Pesti Hírlap* (1841) szerkesztőjeként a gyors, radikálisabb reformok szószólója lett.

| Szempont | Széchenyi István | Kossuth Lajos |
| --- | --- | --- |
| Ütem | Lassú, fokozatos | Gyors, átfogó |
| Vezető réteg | Arisztokrácia | Köznemesség |
| Jobbágyfelszabadítás | Önkéntes örökváltság | Kötelező örökváltság állami kárpótlással |
| Viszony Bécshez | Együttműködés | Önálló magyar gazdaság (Védegylet) |`,
		questions: [
			choiceQ('Melyik lapot szerkesztette Kossuth Lajos 1841-től?', ['Pesti Hírlap', 'Magyar Hírmondó', 'Nyugat', 'Népszava'], 'Pesti Hírlap'),
			tfQ('Kossuth Lajos a kötelező örökváltságot állami kárpótlással képzelte el.', true)
		]
	}
]);

addLesson('hist-1848', 'hist-11-reformkor', 'Az 1848-49-es forradalom és szabadságharc', 1, [
	{
		title: '1848. március 15. és az áprilisi törvények',
		body: `A párizsi és bécsi forradalmak hírére **1848. március 15-én** Pesten a márciusi ifjak (Petőfi, Vasvári, Jókai) kinyomtatták a **12 pontot** és a *Nemzeti dalt*, kiszabadították Táncsics Mihályt.

V. Ferdinánd **április 11-én** szentesítette az **áprilisi törvényeket**:
- Felelős magyar kormány (**Batthyány Lajos** miniszterelnök).
- Népképviseleti országgyűlés (vagyoni cenzussal).
- Közteherviselés és **jobbágyfelszabadítás** állami kárpótlással.
- Sajtószabadság, unió Erdéllyel.`,
		questions: [
			choiceQ('Ki lett az első felelős magyar kormány miniszterelnöke 1848-ban?', ['Batthyány Lajos', 'Kossuth Lajos', 'Deák Ferenc', 'Széchenyi István'], 'Batthyány Lajos'),
			tfQ('Az áprilisi törvények eltörölték a jobbágyságot és bevezették a közteherviselést.', true)
		]
	},
	{
		title: 'A tavaszi hadjárat és Világos',
		body: `1848 őszén Jellasics horvát bán támadása elindította a szabadságharcot (**pákozdi győzelem**, szeptember 29.). **1849 tavaszán** Görgei Artúr vezetésével a honvédsereg felszabadította az ország nagy részét (Hatvan, Tápióbicske, Isaszeg, Vác, Nagysalló, Buda bevétele).

1849. április 14-én Debrecenben kimondták a **Függetlenségi Nyilatkozatot**. Ferenc József azonban I. Miklós orosz cár segítségét kérte, és a túlerővel szemben Görgei **1849. augusztus 13-án Világosnál** letette a fegyvert.`,
		questions: [
			orderQ('Tedd időrendbe az 1848-49-es eseményeket!', ['Áprilisi törvények', 'Pákozdi csata', 'Függetlenségi Nyilatkozat', 'Világosi fegyverletétel']),
			choiceQ('Ki vezette a magyar honvédsereget a tavaszi hadjáratban?', ['Görgei Artúr', 'Bem József', 'Klapka György', 'Damjanich János'], 'Görgei Artúr')
		]
	}
]);

addLesson('hist-kiegyezes', 'hist-11-dualizmus', 'Az 1867-es kiegyezés és a dualizmus', 0, [
	{
		title: 'A kiegyezés tartalma és közös ügyek',
		body: `Deák Ferenc 1865-ös *húsvéti cikkével* megindultak a tárgyalások, majd a porosz-osztrák háború (Königgrätz, 1866) után létrejött az **1867-es kiegyezés** és az **Osztrák-Magyar Monarchia**.

A két államfél (Ciszlajtánia és Transzlajtánia) közös uralkodó alatt működött, **három közös üggyel**:
1. Külügy
2. Hadügy
3. Az ezeket fedező pénzügy (kvóta arányában, kezdetben 70% Ausztria, 30% Magyarország).

Magyarország miniszterelnöke **gróf Andrássy Gyula** lett.`,
		questions: [
			choiceQ('Melyik NEM tartozott a három közös ügy közé az 1867-es kiegyezésben?', ['Oktatásügy', 'Külügy', 'Hadügy', 'Közös pénzügy'], 'Oktatásügy'),
			choiceQ('Ki lett a kiegyezés utáni első magyar miniszterelnök?', ['Andrássy Gyula', 'Deák Ferenc', 'Tisza Kálmán', 'Tisza István'], 'Andrássy Gyula')
		]
	},
	{
		title: 'Gazdasági fellendülés és nemzetiségi kérdés',
		body: `A dualizmus fél évszázada alatt Magyarország látványosan modernizálódott:
- Kiépült a vasúthálózat és a malomipar (Budapest a világ egyik legnagyobb malomipari központja lett).
- **1873-ban** egyesült Pest, Buda és Óbuda.
- **1896-ban** ünnepelték a millenniumot (ekkor nyílt meg a kontinentális Európa első földalattija).

Ugyanakkor a nemzetiségi feszültségek és a szociális különbségek továbbra is megoldatlanok maradtak.`,
		questions: [
			textQ('Melyik évben egyesült Pest, Buda és Óbuda?', '1873'),
			tfQ('A kontinentális Európa első földalatti vasútja Budapesten nyílt meg 1896-ban.', true)
		]
	}
]);

addLesson('hist-trianon', 'hist-12-vh1', 'Az első világháború és a trianoni béke', 0, [
	{
		title: 'A háború kirobbanása és a szövetségi rendszerek',
		body: `A 20. század elejére Európa két fegyveres tömbre szakadt:
- **Központi hatalmak:** Németország, Osztrák-Magyar Monarchia (később Oszmán Birodalom, Bulgária).
- **Antant:** Nagy-Britannia, Franciaország, Oroszország (később Olaszország, USA).

A háború közvetlen ürügye az **1914. június 28-i szarajevói merénylet** volt, amelyben meggyilkolták Ferenc Ferdinánd trónörököst.`,
		questions: [
			choiceQ('Melyik városban történt az 1914. június 28-i merénylet?', ['Szarajevó', 'Bécs', 'Belgrád', 'Berlin'], 'Szarajevó'),
			tfQ('Olaszország végig a központi hatalmak oldalán harcolt az első világháborúban.', false)
		]
	},
	{
		title: 'A trianoni békediktátum (1920. június 4.)',
		body: `A világháborús vereség és a Monarchia felbomlása után **1920. június 4-én** a versailles-i Nagy-Trianon palotában írták alá a magyar békeszerződést:
- Magyarország területe **282 ezer km²-ről 93 ezer km²-re** (közel harmadára) csökkent.
- Lakossága 18,2 millióról **7,6 millióra** esett vissza; több mint **3 millió magyar** került a határokon túlra.
- A hadsereget 35 000 főben korlátozták, az általános hadkötelezettséget betiltották.`,
		questions: [
			textQ('Melyik évben írták alá a trianoni békediktátumot?', '1920'),
			choiceQ('Körülbelül hány magyar került az új határokon túlra Trianon következtében?', ['Több mint 3 millió', 'Körülbelül 500 ezer', 'Kevesebb mint 1 millió', 'Több mint 8 millió'], 'Több mint 3 millió')
		]
	}
]);

addLesson('hist-1956', 'hist-12-hideghaboru', 'Az 1956-os forradalom és szabadságharc', 0, [
	{
		title: 'Október 23. és a forradalom győzelme',
		body: `A Rákosi-diktatúra, a gazdasági nyomor és a lengyelországi események hatására **1956. október 23-án** egyetemisták tüntetést szerveztek Budapesten (16 pont). Este a tömeg ledöntötte a Sztálin-szobrot, a Magyar Rádió épületénél pedig eldördültek az első lövések.

A következő napokban megalakult **Nagy Imre** kormánya, létrejöttek a munkástanácsok, visszaállították a többpártrendszert, és **november 1-jén** Magyarország kinyilvánította semlegességét és kilépését a Varsói Szerződésből.`,
		questions: [
			choiceQ('Ki vezette a forradalom idején alakult magyar kormányt?', ['Nagy Imre', 'Rákosi Mátyás', 'Kádár János', 'Gerő Ernő'], 'Nagy Imre'),
			tfQ('1956. november 1-jén Magyarország bejelentette kilépését a Varsói Szerződésből.', true)
		]
	},
	{
		title: 'November 4. és a megtorlás',
		body: `A szovjet vezetés a szuezi válság árnyékában katonai beavatkozás mellett döntött. **1956. november 4-én hajnalban** megindult a „Forgószél” hadművelet: a szovjet csapatok túlereje napok alatt leverte a fegyveres ellenállást.

A hatalmat **Kádár János** vette át. A forradalmat súlyos megtorlás követte: mintegy 200 ezer ember elhagyta az országot, több száz főt kivégeztek, köztük **Nagy Imrét (1958. június 16.)**.`,
		questions: [
			choiceQ('Melyik napon indult meg a szovjet támadás a forradalom leverésére?', ['1956. november 4.', '1956. október 23.', '1956. október 25.', '1958. június 16.'], '1956. november 4.'),
			choiceQ('Körülbelül hány magyar menekült külföldre 1956 után?', ['200 ezer', '20 ezer', '1 millió', '50 ezer'], '200 ezer')
		]
	}
]);

// ============================================================================
// 2. ANGOL (A2, B1, B2)
// ============================================================================
addLevel('eng-a2', 'english', 'A2 - Alapszint', 0);
addLevel('eng-b1', 'english', 'B1 - Középszint', 1);
addLevel('eng-b2', 'english', 'B2 - Emelt szint', 2);

addMaterial('eng-a2-tenses', 'eng-a2', 'Alapvető igeidők', 0);
addMaterial('eng-a2-daily', 'eng-a2', 'Mindennapi helyzetek', 1);
addMaterial('eng-b1-perfect', 'eng-b1', 'Befejezett igeidők és passzív', 0);
addMaterial('eng-b1-travel', 'eng-b1', 'Utazás és kommunikáció', 1);
addMaterial('eng-b2-cond', 'eng-b2', 'Feltételes mód és függő beszéd', 0);

addLesson('eng-present-simple-cont', 'eng-a2-tenses', 'Present Simple vs. Present Continuous', 0, [
	{
		title: 'Present Simple - szokások és általános igazságok',
		body: `A **Present Simple** igeidőt rendszeres cselekvésekre, szokásokra, menetrendekre és általános tényekre használjuk.

- Állítás: *I work / She work**s*** (E/3-ban \`-s\` vagy \`-es\`!)
- Tagadás: *I **don't** work / She **doesn't** work*
- Kérdés: ***Do** you work? / **Does** she work?*
- Jellemző időhatározók: *always, usually, often, sometimes, never, every day*.`,
		questions: [
			choiceQ('Válaszd ki a helyes mondatot!', ['She goes to school by bus every day.', 'She go to school by bus every day.', 'She is go to school by bus every day.', 'She going to school by bus every day.'], 'She goes to school by bus every day.'),
			choiceQ('Melyik segédige kell E/3-ban tagadáshoz Present Simple-ben?', ['doesn\'t', 'don\'t', 'isn\'t', 'didn\'t'], 'doesn\'t'),
			tfQ('A „usually” és az „every day” jellemzően a Present Simple időhatározói.', true)
		]
	},
	{
		title: 'Present Continuous - ami éppen most történik',
		body: `A **Present Continuous** (\`am / is / are + V-ing\`) a beszéd pillanatában zajló vagy átmeneti cselekvéseket fejez ki.

- *Look! It **is raining**.* (Nézd, épp esik!)
- *I **am reading** a great book these days.* (Mostanában egy jó könyvet olvasok.)
- **Állapotigék** (*know, like, want, believe, understand*) általában NEM állnak folyamatos alakban.`,
		questions: [
			choiceQ('Egészítsd ki: „Be quiet! The baby ___.”', ['is sleeping', 'sleeps', 'sleep', 'sleeping'], 'is sleeping'),
			tfQ('Az „I am knowing the answer” nyelvtanilag helyes angol mondat.', false),
			textQ('Írd be a helyes alakot (1 szó): „Look! They are ___ (run) in the park.”', 'running')
		]
	}
]);

addLesson('eng-past-simple', 'eng-a2-tenses', 'Past Simple és rendhagyó igék', 1, [
	{
		title: 'Szabályos és rendhagyó alakok',
		body: `A **Past Simple** lezárt múltbeli eseményekre szolgál (*yesterday, last week, in 2020, two days ago*).

- Szabályos igék: \`-ed\` végződés (*watched, played, studied*).
- Rendhagyó igék: a 2. alakot használjuk (*go -> went, buy -> bought, see -> saw, write -> wrote*).
- Kérdésben és tagadásban a ***did / didn't*** után az ige **szótári alakba** (V1) kerül! (*Did you go? I didn't see him.*)`,
		questions: [
			choiceQ('Melyik mondat helyes?', ['Did you buy the tickets yesterday?', 'Did you bought the tickets yesterday?', 'Bought you the tickets yesterday?', 'Were you buy the tickets yesterday?'], 'Did you buy the tickets yesterday?'),
			matchQ('Párosítsd az igéket a múlt idejű (V2) alakjukkal!', [
				['go', 'went'],
				['buy', 'bought'],
				['write', 'wrote'],
				['take', 'took']
			])
		]
	},
	{
		title: 'A „be” ige múlt ideje (was / were)',
		body: `A létige múlt idejéhez NEM használunk *did* segédigét:
- *I / he / she / it **was** (wasn't)*
- *you / we / they **were** (weren't)*
- Kérdés szórendcserével: ***Were** you at home last night?*`,
		questions: [
			choiceQ('Egészítsd ki: „We ___ very tired after the trip.”', ['were', 'was', 'did', 'are'], 'were'),
			tfQ('A „Did you be at school yesterday?” helyes angol kérdés.', false)
		]
	}
]);

addLesson('eng-present-perfect', 'eng-b1-perfect', 'Present Perfect Simple', 0, [
	{
		title: 'Képzés és használat',
		body: `Képzése: **\`have / has + V3\`** (harmadik alak). Akkor használjuk, ha a múltbeli cselekvésnek **van jelene, eredménye**, vagy az időszak még nem zárult le.

- Tapasztalatok: *Have you **ever** been to London?*
- Friss események: *I have **just** finished my homework.*
- Még nem lezárt idő: *We have lived here **since** 2018 / **for** six years.*`,
		questions: [
			choiceQ('Melyik elöljárószót használjuk időpont előtt (pl. 2019)?', ['since', 'for', 'during', 'from'], 'since'),
			choiceQ('Egészítsd ki: „She ___ never ___ sushi.”', ['has / eaten', 'have / eaten', 'has / ate', 'did / eat'], 'has / eaten'),
			tfQ('Ha pontos múltbeli időpont van a mondatban (pl. yesterday), Present Perfect helyett Past Simple-t használunk.', true)
		]
	},
	{
		title: 'Already, yet és just',
		body: `A három leggyakoribb kísérőszó helye:
- **already** (már): állító mondatban, a *have/has* és a V3 között (*I have already seen it*).
- **just** (éppen most): állító mondatban, a *have/has* és a V3 között (*She has just arrived*).
- **yet** (még / már): tagadásban és kérdésben, a mondat **végén** (*Haven't you finished yet?*).`,
		questions: [
			choiceQ('Hová kerül a „yet” a kérdő és tagadó mondatokban?', ['A mondat végére', 'A mondat elejére', 'A have és a V3 közé', 'Az alany elé'], 'A mondat végére'),
			choiceQ('Válaszd ki a helyes mondatot!', ['I have already sent the email.', 'I already have send the email.', 'I have sent already the email.', 'I yet have sent the email.'], 'I have already sent the email.')
		]
	}
]);

addLesson('eng-passive', 'eng-b1-perfect', 'A szenvedő szerkezet (Passive Voice)', 1, [
	{
		title: 'Hogyan képezzük a szenvedő szerkezetet?',
		body: `A szenvedő szerkezet képlete minden igeidőben: **\`be\` (a megfelelő igeidőben) + V3**.

| Igeidő | Cselekvő (Active) | Szenvedő (Passive) |
| --- | --- | --- |
| Present Simple | They make cars here. | Cars **are made** here. |
| Past Simple | Fleming discovered penicillin. | Penicillin **was discovered** by Fleming. |
| Future Simple | They will build a bridge. | A bridge **will be built**. |

A cselekvőt (ha fontos) a **\`by\`** elöljárószóval adjuk meg.`,
		questions: [
			choiceQ('Alakítsd át szenvedőbe: „Shakespeare wrote Hamlet.”', ['Hamlet was written by Shakespeare.', 'Hamlet is written by Shakespeare.', 'Hamlet was wrote by Shakespeare.', 'Hamlet were written by Shakespeare.'], 'Hamlet was written by Shakespeare.'),
			choiceQ('Melyik elöljárószóval adjuk meg a cselekvőt szenvedő szerkezetben?', ['by', 'from', 'with', 'of'], 'by')
		]
	}
]);

addLesson('eng-conditionals', 'eng-b2-cond', 'Feltételes mondatok (Conditionals 0-3)', 0, [
	{
		title: 'Zero, First és Second Conditional',
		body: `Az angol négy fő feltételes típust különböztet meg:

- **0. típus (általános törvény):** *If + Present Simple, Present Simple* (*If you heat ice, it melts.*)
- **1. típus (reális jövő):** *If + Present Simple, will + V1* (*If it rains, we will stay home.*)
- **2. típus (irreális jelen/jövő):** *If + Past Simple, would + V1* (*If I won the lottery, I would travel the world.*)`,
		questions: [
			choiceQ('Melyik mondat helyes 1. típusú feltételes mondat?', ['If I see Tom, I will tell him.', 'If I will see Tom, I tell him.', 'If I saw Tom, I will tell him.', 'If I see Tom, I would tell him.'], 'If I see Tom, I will tell him.'),
			choiceQ('Egészítsd ki (2. típus): „If I ___ you, I would apologize.”', ['were', 'am', 'will be', 'had been'], 'were')
		]
	},
	{
		title: 'Third Conditional - meg nem történt múlt',
		body: `A **3. típus** a múltbeli, már meg nem változtatható feltételekre szolgál:
**\`If + Past Perfect (had + V3), would have + V3\`**

- *If we **had left** earlier, we **would have caught** the train.* (Ha korábban indultunk volna, elértük volna a vonatot.)`,
		questions: [
			choiceQ('Egészítsd ki (3. típus): „If she had studied harder, she ___ the exam.”', ['would have passed', 'would pass', 'will pass', 'passed'], 'would have passed'),
			tfQ('A 3. típusú feltételes mondat tagmondatában az „if” után „would have” áll.', false)
		]
	}
]);

// ============================================================================
// 3. NÉMET (A2, B1)
// ============================================================================
addLevel('ger-a2', 'german', 'A2 - Alapszint', 0);
addLevel('ger-b1', 'german', 'B1 - Középszint', 1);
addMaterial('ger-a2-cases', 'ger-a2', 'Névelők és esetek', 0);
addMaterial('ger-b1-syntax', 'ger-b1', 'Szórend és mellékmondatok', 0);

addLesson('ger-akkusativ-dativ', 'ger-a2-cases', 'Akkusativ és Dativ alapjai', 0, [
	{
		title: 'A határozott névelő ragozása',
		body: `A német főneveknek három neme van (**der, die, das**), és négy esete. Tárgyesetben (**Akkusativ**) csak a hímnem változik (\`der -> den\`), részes esetben (**Dativ**) viszont mindegyik:

| Eset | Hímnem | Nőnem | Semleges | Többes |
| --- | --- | --- | --- | --- |
| Nominativ | der | die | das | die |
| Akkusativ | **den** | die | das | die |
| Dativ | **dem** | **der** | **dem** | **den (+n)** |`,
		questions: [
			choiceQ('Melyik a helyes mondat? (Ich sehe ... Hund - der Hund)', ['Ich sehe den Hund.', 'Ich sehe der Hund.', 'Ich sehe dem Hund.', 'Ich sehe das Hund.'], 'Ich sehe den Hund.'),
			choiceQ('Melyik a nőnemű határozott névelő Dativban?', ['der', 'die', 'dem', 'den'], 'der'),
			tfQ('Akkusativban a semlegesnemű „das” névelő megváltozik.', false)
		]
	},
	{
		title: 'Kétirányú elöljárószók (Wechselpräpositionen)',
		body: `Az *in, an, auf, unter, über, vor, hinter, neben, zwischen* elöljárószók:
- **Hol? (Wo?)** kérdésre -> **Dativ** (*Das Buch liegt auf **dem** Tisch.*)
- **Hová? (Wohin?)** kérdésre -> **Akkusativ** (*Ich lege das Buch auf **den** Tisch.*)`,
		questions: [
			choiceQ('Egészítsd ki: „Ich gehe heute in ___ Kino.” (das Kino, hová?)', ['das', 'dem', 'den', 'der'], 'das'),
			choiceQ('Egészítsd ki: „Wir sitzen in ___ Schule.” (die Schule, hol?)', ['der', 'die', 'den', 'dem'], 'der')
		]
	}
]);

addLesson('ger-nebensatz', 'ger-b1-syntax', 'Mellékmondati szórend (weil, dass, obwohl)', 0, [
	{
		title: 'KATI-szórend: a ragozott ige a végére kerül',
		body: `A *weil* (mert), *dass* (hogy), *wenn* (ha/amikor) és *obwohl* (bár) kötőszók **mellékmondati szórendet** vonzanak: a ragozott ige a tagmondat legvégére kerül.

- *Ich bleibe zu Hause, **weil** ich krank **bin**.*
- *Er sagt, **dass** er morgen **kommt**.*
- Ha a mellékmondat áll elöl, a főmondat rögtön a ragozott igével kezdődik: *Weil ich krank bin, **bleibe** ich zu Hause.*`,
		questions: [
			choiceQ('Válaszd ki a helyes mondatot!', ['Ich lerne Deutsch, weil ich in Wien arbeiten möchte.', 'Ich lerne Deutsch, weil ich möchte in Wien arbeiten.', 'Ich lerne Deutsch, weil möchte ich in Wien arbeiten.', 'Ich lerne Deutsch, weil in Wien ich arbeiten möchte.'], 'Ich lerne Deutsch, weil ich in Wien arbeiten möchte.'),
			tfQ('A „denn” kötőszó is a mondat végére küldi a ragozott igét.', false)
		]
	}
]);

// ============================================================================
// 4. OLASZ (A1, A2)
// ============================================================================
addLevel('ita-a1', 'italian', 'A1 - Kezdő', 0);
addLevel('ita-a2', 'italian', 'A2 - Alapszint', 1);
addMaterial('ita-a1-basics', 'ita-a1', 'Alapok és jelen idő', 0);
addMaterial('ita-a2-past', 'ita-a2', 'Múlt idő és mindennapok', 0);

addLesson('ita-presente', 'ita-a1-basics', 'Az olasz jelen idő (-are, -ere, -ire)', 0, [
	{
		title: 'A három szabályos igeragozás',
		body: `Az olasz igék főnévi igeneve \`-are\`, \`-ere\` vagy \`-ire\` végű. A jelen idejű (Presente) ragozásnál levágjuk a végződést, és hozzáadjuk a személyragot:

- **parlare** (beszélni): *parlo, parli, parla, parliamo, parlate, parlano*
- **vedere** (látni): *vedo, vedi, vede, vediamo, vedete, vedono*
- **dormire** (aludni): *dormo, dormi, dorme, dormiamo, dormite, dormono*`,
		questions: [
			choiceQ('Mi a „parlare” ige T/1 (noi) alakja jelen időben?', ['parliamo', 'parlate', 'parlano', 'parlo'], 'parliamo'),
			matchQ('Párosítsd az olasz igéket a jelentésükkel!', [
				['parlare', 'beszélni'],
				['vedere', 'látni'],
				['dormire', 'aludni'],
				['mangiare', 'enni']
			])
		]
	},
	{
		title: 'Az essere és avere létigék',
		body: `A két legfontosabb rendhagyó ige az **essere** (lenni) és az **avere** (birtokolni):
- **essere:** *sono, sei, è, siamo, siete, sono*
- **avere:** *ho, hai, ha, abbiamo, avete, hanno* (a kezdő \`h\` betűt nem ejtjük!).`,
		questions: [
			choiceQ('Hogyan mondjuk olaszul: „Olasz vagyok”?', ['Sono italiano.', 'Ho italiano.', 'Sei italiano.', 'Siamo italiano.'], 'Sono italiano.'),
			tfQ('Az olasz „ho, hai, ha, hanno” alakokban a kezdő h betűt nem ejtjük ki.', true)
		]
	}
]);

// ============================================================================
// 5. IRODALOM (9., 10., 11. évfolyam)
// ============================================================================
addLevel('lit-9', 'literature', '9. évfolyam', 0);
addLevel('lit-10', 'literature', '10. évfolyam', 1);
addLevel('lit-11', 'literature', '11. évfolyam', 2);

addMaterial('lit-9-antik', 'lit-9', 'Antik irodalom', 0);
addMaterial('lit-10-romantika', 'lit-10', 'A magyar romantika', 0);
addMaterial('lit-11-nyugat', 'lit-11', 'A Nyugat első nemzedéke', 0);

addLesson('lit-homerosz', 'lit-9-antik', 'Homérosz: Iliász és Odüsszeia', 0, [
	{
		title: 'Az eposz és az eposzi kellékek',
		body: `Az **eposz** nagy terjedelmű, verses epikai mű, amely egy egész közösség sorsára kiható hőstettet beszél el.

Fő eposzi kellékek:
- **Invokáció:** a múzsa segítségül hívása.
- **Propozíció:** a téma megjelölése az elején.
- **In medias res:** a dolgok közepébe vágó kezdés.
- **Állandó jelzők (epitheton ornans):** pl. *gyorslábú Akhilleusz*, *leleményes Odüsszeusz*.
- **Deus ex machina:** isteni beavatkozás.`,
		questions: [
			matchQ('Párosítsd az eposzi kellékeket a jelentésükkel!', [
				['Invokáció', 'A múzsa megszólítása'],
				['In medias res', 'A dolgok közepébe vágó kezdés'],
				['Propozíció', 'A téma megnevezése'],
				['Epitheton ornans', 'Állandó jelző']
			]),
			choiceQ('Melyik versformában íródtak a homéroszi eposzok?', ['Hexameter', 'Szonett', 'Felező tizenkettes', 'Jambus'], 'Hexameter')
		]
	},
	{
		title: 'Iliász vs. Odüsszeia',
		body: `Mindkét eposz a trójai mondakörhöz kapcsolódik:
- Az **Iliász** Trója ostromának 10. évében játszódik, mindössze 52 napot ölel fel; fő témája **Akhilleusz haragja** és Hektórral vívott párviadala.
- Az **Odüsszeia** a háború utáni 10 éves bolyongást és hazatérést beszéli el; főhőse a furfangos, kíváncsi **Odüsszeusz**, aki végül visszaszerzi Ithaka trónját.`,
		questions: [
			choiceQ('Mi az Iliász központi témája?', ['Akhilleusz haragja', 'Trója falóval történő bevétele', 'Odüsszeusz hazatérése', 'Róma alapítása'], 'Akhilleusz haragja'),
			tfQ('Az Odüsszeia 52 nap eseményeit beszéli el lineáris időrendben.', false)
		]
	}
]);

addLesson('lit-petofi', 'lit-10-romantika', 'Petőfi Sándor költészete', 0, [
	{
		title: 'Népies helyzetdalok és tájköltészet',
		body: `Petőfi Sándor a magyar romantika és a népiesség legnagyobb alakja. A **népdal** formavilágát emelte a magas irodalomba (*Befordúltam a konyhára...*, *A virágnak megtiltani nem lehet*).

Tájköltészetének újítása az **Alföld** szépségének felfedezése (*Az Alföld*, *A puszta, télen*): a síkság nála a **szabadság** jelképe.`,
		questions: [
			choiceQ('Mit jelképez az Alföld Petőfi tájköltészetében?', ['A szabadságot', 'A melankóliát', 'Az elmúlást', 'A városi modernitást'], 'A szabadságot'),
			tfQ('Petőfi Sándor a népdalok formavilágát használta fel helyzetdalaiban.', true)
		]
	},
	{
		title: 'Forradalmi látomásköltészet',
		body: `1846-tól felerősödött költészetében a világszabadság eszméje (*Egy gondolat bánt engemet...*). A **vátesz-költő** (próféta-költő) szerepét vállalta, aki népét a szabadság felé vezeti (*A XIX. század költői*).

1848. március 15-én született a **Nemzeti dal**, amely a forradalom mozgósító indulója lett.`,
		questions: [
			choiceQ('Melyik szerepfelfogás jellemzi Petőfit „A XIX. század költői” című versben?', ['Vátesz (próféta) költő', 'Elefántcsonttorony-költő', 'Szimbolista látnok', 'Avantgárd művész'], 'Vátesz (próféta) költő'),
			textQ('Melyik Petőfi-vers kezdődik így: „Talpra magyar, hí a haza!”?', 'Nemzeti dal')
		]
	}
]);

addLesson('lit-ady', 'lit-11-nyugat', 'Ady Endre és a modern magyar líra', 0, [
	{
		title: 'Az Új versek (1906) fordulópontja',
		body: `Ady Endre **1906-os Új versek** című kötete a modern magyar költészet nyitánya. Szakított a 19. századi népi-nemzeti hagyománnyal, és a francia **szimbolizmus** eszközeit honosította meg.

Jellemző ciklusai és motívumai:
- **Góg és Magóg fia vagyok én...:** ars poetica, az újítás és magyarság összekapcsolása.
- **Léda-versek:** ellentmondásos, harcos szerelem (*Héja-nász az avaron*).
- **A Magyar Ugaron:** a magyar elmaradottság bírálata (*A magyar Ugaron*, *A Hortobágy poétája*).`,
		questions: [
			textQ('Melyik évben jelent meg Ady Endre „Új versek” című kötete?', '1906'),
			choiceQ('Melyik stílusirányzat jellemzi leginkább Ady költészetét?', ['Szimbolizmus', 'Klasszicizmus', 'Realizmus', 'Rokokó'], 'Szimbolizmus')
		]
	}
]);

// ============================================================================
// 6. NYELVTAN (9., 10. évfolyam)
// ============================================================================
addLevel('gram-9', 'grammar', '9. évfolyam', 0);
addLevel('gram-10', 'grammar', '10. évfolyam', 1);
addMaterial('gram-9-hangtan', 'gram-9', 'Hangtan és helyesírás', 0);
addMaterial('gram-10-mondattan', 'gram-10', 'Mondattan', 0);

addLesson('gram-hangtorvenyek', 'gram-9-hangtan', 'Mássalhangzótörvények', 0, [
	{
		title: 'Részleges és teljes hasonulás',
		body: `Beszéd közben az egymás mellé kerülő mássalhangzók hatnak egymásra, miközben a helyesírás többnyire a **szóelemzés elvét** követi:

- **Zöngésség szerinti részleges hasonulás:** pl. *ké**pz**el* (b->p), *a**df**el* / *ho**z**ta* (z->sz).
- **Írásban nem jelölt teljes hasonulás:** pl. *a**dj**a* [aggya], *kő**zs**ég* / *község* [kösség], *bará**ts**ág* [barácság].
- **Írásban jelölt teljes hasonulás:** pl. *kéz + vel = ké**zz**el*, *az + ban = a**bb**an*.`,
		questions: [
			choiceQ('Melyik hangtörvény érvényesül a „képzel” (ejtve: képzel) vagy „dobta” (ejtve: dopta) szóban?', ['Zöngésség szerinti részleges hasonulás', 'Összeolvadás', 'Rövidülés', 'Kiesés'], 'Zöngésség szerinti részleges hasonulás'),
			choiceQ('Melyik példa írásban JELÖLT teljes hasonulásra?', ['kézzel (kéz + vel)', 'adja', 'egészség', 'mondja'], 'kézzel (kéz + vel)')
		]
	},
	{
		title: 'Összeolvadás, rövidülés és kiesés',
		body: `További gyakori mássalhangzótörvények:
- **Összeolvadás:** két különböző hangból egy harmadik hosszú hang lesz (*lá**tj**a* [láttya], *tu**dj**a* [tuggya], *ba**ráts**ág* [baráccság]).
- **Mássalhangzó-rövidülés:** három mássalhangzó találkozásakor a kettőzött megrövidül (*o**tth**on* [othon], *jo**bbr**a* [jobra]).
- **Mássalhangzó-kiesés:** három különböző mássalhangzó közül a középső kiesik (*mo**ndt**a* [monta], *a**szt**al* helyett *a**zt**án*, *mindnyájan*).`,
		questions: [
			choiceQ('Melyik mássalhangzótörvény hallható a „látja” [láttya] szóban?', ['Összeolvadás', 'Kiesés', 'Rövidülés', 'Nyúlás'], 'Összeolvadás'),
			choiceQ('Melyik mássalhangzótörvény érvényesül a „mondta” [monta] szó kiejtésében?', ['Kiesés', 'Összeolvadás', 'Teljes hasonulás', 'Hangrend'], 'Kiesés')
		]
	}
]);

// ============================================================================
// 7. MATEMATIKA (9., 10., 11. évfolyam)
// ============================================================================
addLevel('math-9', 'mathematics', '9. évfolyam', 0);
addLevel('math-10', 'mathematics', '10. évfolyam', 1);
addLevel('math-11', 'mathematics', '11. évfolyam', 2);

addMaterial('math-9-algebra', 'math-9', 'Algebra és egyenletek', 0);
addMaterial('math-10-masodfoku', 'math-10', 'Másodfokú egyenletek és függvények', 0);
addMaterial('math-10-geometria', 'math-10', 'Síkmértan és trigonometria', 1);
addMaterial('math-11-kombinatorika', 'math-11', 'Kombinatorika és valószínűség', 0);

addLesson('math-nevezetes-azonossagok', 'math-9-algebra', 'Nevezetes azonosságok', 0, [
	{
		title: 'Kéttagú kifejezések négyzete',
		body: `A két leggyakrabban használt algebrai azonosság:

- Összeg négyzete: $(a + b)^2 = a^2 + 2ab + b^2$
- Különbség négyzete: $(a - b)^2 = a^2 - 2ab + b^2$

Példa: $(x + 3)^2 = x^2 + 6x + 9$, illetve $(2x - 5)^2 = 4x^2 - 20x + 25$.`,
		questions: [
			choiceQ('Mi az (x + 4)² kifejtett alakja?', ['x² + 8x + 16', 'x² + 16', 'x² + 4x + 16', 'x² + 8x + 8'], 'x² + 8x + 16'),
			tfQ('Az (a - b)² egyenlő a² - b²-tel.', false)
		]
	},
	{
		title: 'Négyzetek különbsége',
		body: `Két tag összegének és különbségének szorzata a négyzetek különbségét adja:

$$(a + b)(a - b) = a^2 - b^2$$

Ez szorzattá alakításhoz is kiváló: $x^2 - 49 = (x + 7)(x - 7)$.`,
		questions: [
			choiceQ('Hogyan alakítható szorzattá az x² - 25 kifejezés?', ['(x + 5)(x - 5)', '(x - 5)²', '(x + 5)²', 'x(x - 25)'], '(x + 5)(x - 5)'),
			textQ('Számítsd ki fejben az azonossággal: 51 · 49 = ?', '2499')
		]
	}
]);

addLesson('math-masodfoku', 'math-10-masodfoku', 'A másodfokú egyenlet megoldóképlete', 0, [
	{
		title: 'A megoldóképlet és a diszkrimináns',
		body: `Az $ax^2 + bx + c = 0$ ($a \\neq 0$) egyenlet gyökeit a megoldóképlet adja meg:

$$x_{1,2} = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$

A gyökjel alatti kifejezés a **diszkrimináns** ($D = b^2 - 4ac$), amely megmutatja a valós gyökök számát:
- $D > 0$: **két különböző** valós gyök.
- $D = 0$: **egy** (kétszeres) valós gyök.
- $D < 0$: **nincs** valós megoldás.`,
		questions: [
			choiceQ('Hány valós megoldása van a másodfokú egyenletnek, ha a diszkrimináns negatív (D < 0)?', ['0 (nincs valós gyök)', '1', '2', 'Végtelen sok'], '0 (nincs valós gyök)'),
			choiceQ('Mennyi az x² - 5x + 6 = 0 egyenlet két gyöke?', ['2 és 3', '-2 és -3', '1 és 6', '-1 és 6'], '2 és 3')
		]
	},
	{
		title: 'Viète-formulák',
		body: `Ha az $ax^2 + bx + c = 0$ egyenletnek létezik $x_1$ és $x_2$ gyöke, akkor:

- A gyökök összege: $x_1 + x_2 = -\\frac{b}{a}$
- A gyökök szorzata: $x_1 \\cdot x_2 = \\frac{c}{a}$

Ezzel gyorsan ellenőrizhetjük a megoldásainkat, vagy fejben is megoldhatunk egyszerűbb egyenleteket.`,
		questions: [
			textQ('Mennyi az x² - 7x + 10 = 0 egyenlet két gyökének összege?', '7'),
			textQ('Mennyi az x² - 7x + 10 = 0 egyenlet két gyökének szorzata?', '10')
		]
	}
]);

addLesson('math-pitagorasz', 'math-10-geometria', 'Pitagorasz-tétel és szögfüggvények', 0, [
	{
		title: 'A Pitagorasz-tétel',
		body: `Derékszögű háromszögben a két befogó ($a, b$) négyzetének összege egyenlő az átfogó ($c$) négyzetével:

$$a^2 + b^2 = c^2$$

Gyakori pitagoraszi számhármasok: **(3, 4, 5)**, **(5, 12, 13)**, **(6, 8, 10)**.`,
		questions: [
			textQ('Egy derékszögű háromszög befogói 6 cm és 8 cm. Hány cm az átfogó?', '10'),
			tfQ('A (5, 12, 13) oldalhosszúságú háromszög derékszögű.', true)
		]
	},
	{
		title: 'Szinusz, koszinusz és tangens',
		body: `Derékszögű háromszögben egy $\\alpha$ hegyesszögre:
- $\\sin \\alpha = \\frac{\\text{szemközti befogó}}{\\text{átfogó}}$
- $\\cos \\alpha = \\frac{\\text{melletti befogó}}{\\text{átfogó}}$
- $\\operatorname{tg} \\alpha = \\frac{\\text{szemközti befogó}}{\\text{melletti befogó}}$`,
		questions: [
			choiceQ('Melyik hányados adja meg a hegyesszög szinuszát derékszögű háromszögben?', ['szemközti befogó / átfogó', 'melletti befogó / átfogó', 'szemközti befogó / melletti befogó', 'átfogó / szemközti befogó'], 'szemközti befogó / átfogó'),
			choiceQ('Mennyi a sin 30° pontos értéke?', ['0,5', '1', '0', '√3 / 2'], '0,5')
		]
	}
]);

addLesson('math-kombinatorika', 'math-11-kombinatorika', 'Permutáció, variáció és kombináció', 0, [
	{
		title: 'Permutáció (sorba rendezés)',
		body: `$n$ különböző elem összes lehetséges sorrendjének száma az ismétlés nélküli **permutáció**:

$$P_n = n! = 1 \\cdot 2 \\cdot 3 \\cdots n$$

Például 4 könyvet $4! = 24$ féleképpen rakhatunk sorba egy polcon.`,
		questions: [
			textQ('Hányféleképpen állhat sorba 4 különböző ember?', '24'),
			choiceQ('Mennyi 5! (5 faktoriális) értéke?', ['120', '25', '60', '720'], '120')
		]
	},
	{
		title: 'Kombináció (kiválasztás sorrend nélkül)',
		body: `Ha $n$ elemből $k$ darabot választunk ki úgy, hogy a **sorrend nem számít**, akkor ismétlés nélküli **kombinációról** beszélünk:

$$\\binom{n}{k} = \\frac{n!}{k!(n-k)!}$$

Példa: 5 diákból $\\binom{5}{2} = \\frac{5 \\cdot 4}{2} = 10$ különböző párt alkothatunk.`,
		questions: [
			textQ('5 diákból hány különböző 2 fős párt lehet kiválasztani?', '10'),
			tfQ('Kombinációnál számít a kiválasztott elemek sorrendje.', false)
		]
	}
]);

// ============================================================================
// 8. KÁRTYACSOMAGOK (Szókártyák és Tanulókártyák, publikált + saját)
// ============================================================================
addDeck({
	id: 'demo-eng-travel',
	userId: TEACHER_ID,
	title: 'Utazás és repülőtér (B1)',
	cardKind: 'word',
	subjectId: 'english',
	levelId: 'eng-b1',
	lessonIds: ['eng-present-perfect'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['boarding pass', 'beszállókártya'],
		['departure gate', 'beszállókapu'],
		['luggage claim', 'poggyászkiadás'],
		['customs', 'vámvizsgálat'],
		['delayed flight', 'késő járat'],
		['round-trip ticket', 'retúrjegy'],
		['window seat', 'ablak melletti ülés'],
		['passport control', 'útlevél-ellenőrzés'],
		['hand luggage', 'kézipoggyász'],
		['check-in desk', 'utasfelvételi pult'],
		['accommodation', 'szállás'],
		['sightseeing', 'városnézés']
	]
});

addDeck({
	id: 'demo-eng-irregular',
	userId: TEACHER_ID,
	title: 'Rendhagyó igék - alap (A2)',
	cardKind: 'word',
	subjectId: 'english',
	levelId: 'eng-a2',
	lessonIds: ['eng-past-simple'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['go - went - gone', 'menni'],
		['buy - bought - bought', 'vásárolni'],
		['write - wrote - written', 'írni'],
		['see - saw - seen', 'látni'],
		['take - took - taken', 'vinni, elvenni'],
		['give - gave - given', 'adni'],
		['know - knew - known', 'tudni, ismerni'],
		['think - thought - thought', 'gondolni'],
		['bring - brought - brought', 'hozni'],
		['teach - taught - taught', 'tanítani'],
		['catch - caught - caught', 'elkapni'],
		['speak - spoke - spoken', 'beszélni']
	]
});

addDeck({
	id: 'demo-eng-student-own',
	userId: STUDENT_ID,
	title: 'Saját angol szavaim - 1. egység',
	cardKind: 'word',
	subjectId: 'english',
	isPublic: 0,
	saveForStudent: true,
	cards: [
		['reliable', 'megbízható'],
		['ambitious', 'ambiciózus, törtető'],
		['stubborn', 'makacs'],
		['generous', 'nagylelkű'],
		['curious', 'kíváncsi'],
		['cheerful', 'vidám'],
		['patient', 'türelmes'],
		['honest', 'őszinte'],
		['creative', 'kreatív'],
		['confident', 'magabiztos']
	]
});

addDeck({
	id: 'demo-ger-everyday',
	userId: TEACHER_ID,
	title: 'Mindennapi német főnevek névelővel',
	cardKind: 'word',
	subjectId: 'german',
	levelId: 'ger-a2',
	lessonIds: ['ger-akkusativ-dativ'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['der Tisch', 'az asztal'],
		['die Schule', 'az iskola'],
		['das Buch', 'a könyv'],
		['der Bahnhof', 'a pályaudvar'],
		['die Wohnung', 'a lakás'],
		['das Fenster', 'az ablak'],
		['der Schlüssel', 'a kulcs'],
		['die Zeit', 'az idő'],
		['das Wetter', 'az időjárás'],
		['der Freund', 'a barát']
	]
});

addDeck({
	id: 'demo-ita-basics',
	userId: TEACHER_ID,
	title: 'Olasz alapszókincs (A1)',
	cardKind: 'word',
	subjectId: 'italian',
	levelId: 'ita-a1',
	lessonIds: ['ita-presente'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['buongiorno', 'jó napot / jó reggelt'],
		['grazie mille', 'köszönöm szépen'],
		['per favore', 'kérem'],
		['il caffè', 'a kávé'],
		['la casa', 'a ház'],
		['il treno', 'a vonat'],
		['parlare', 'beszélni'],
		['mangiare', 'enni'],
		['dormire', 'aludni'],
		['amicizia', 'barátság']
	]
});

addDeck({
	id: 'demo-hist-dates',
	userId: TEACHER_ID,
	title: 'Fontos évszámok - Magyar történelem',
	cardKind: 'study',
	subjectId: 'history',
	levelId: 'hist-11',
	lessonIds: ['hist-1848', 'hist-kiegyezes', 'hist-trianon', 'hist-1956'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['1000', 'Szent István megkoronázása'],
		['1222', 'II. András Aranybullája'],
		['1241-1242', 'Tatárjárás (muhi csata)'],
		['1456', 'Nándorfehérvári diadal'],
		['1526', 'Mohácsi csata'],
		['1541', 'Buda eleste, az ország három részre szakadása'],
		['1848. március 15.', 'Pesti forradalom kitörése'],
		['1867', 'Osztrák-magyar kiegyezés'],
		['1920. június 4.', 'Trianoni békediktátum'],
		['1956. október 23.', '1956-os forradalom és szabadságharc']
	]
});

addDeck({
	id: 'demo-hist-athens',
	userId: TEACHER_ID,
	title: 'Athéni demokrácia fogalmak',
	cardKind: 'study',
	subjectId: 'history',
	levelId: 'hist-9',
	lessonIds: ['hist-gorog-demokracia'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: false,
	cards: [
		['polisz', 'Ókori görög városállam'],
		['démosz', 'A köznép Athénban'],
		['osztrakiszmosz', 'Cserépszavazás, 10 éves száműzetés a türannisz ellen'],
		['ekklészia', 'Athéni népgyűlés (törvényhozás)'],
		['bulé', 'Ötszázak tanácsa (napirend előkészítése)'],
		['héliaia', 'Esküdtbíróság (6000 sorsolt bíró)'],
		['sztratégosz', 'Választott hadvezér (10 fő)']
	]
});

addDeck({
	id: 'demo-math-formulas',
	userId: STUDENT_ID,
	title: 'Matek képletek dolgozatra',
	cardKind: 'study',
	subjectId: 'mathematics',
	isPublic: 0,
	saveForStudent: true,
	cards: [
		['(a + b)²', 'a² + 2ab + b²'],
		['(a - b)²', 'a² - 2ab + b²'],
		['(a + b)(a - b)', 'a² - b²'],
		['Pitagorasz-tétel', 'a² + b² = c²'],
		['Másodfokú diszkrimináns', 'D = b² - 4ac'],
		['Viète: x₁ + x₂', '-b / a'],
		['Viète: x₁ · x₂', 'c / a'],
		['Permutáció (ism. nélkül)', 'Pn = n!']
	]
});

addDeck({
	id: 'demo-lit-terms',
	userId: TEACHER_ID,
	title: 'Irodalmi fogalmak (9-11. évfolyam)',
	cardKind: 'study',
	subjectId: 'literature',
	levelId: 'lit-9',
	lessonIds: ['lit-homerosz', 'lit-petofi', 'lit-ady'],
	isPublic: 1,
	isLesson: 1,
	saveForStudent: true,
	cards: [
		['invokáció', 'A múzsa segítségül hívása az eposz elején'],
		['in medias res', 'A dolgok közepébe vágó kezdés'],
		['epitheton ornans', 'Állandó jelző (pl. gyorslábú Akhilleusz)'],
		['vátesz-költő', 'Prófétai, népvezető költőszerep'],
		['szimbolizmus', 'Jelképekre, sejtetésre épülő modern stílusirányzat'],
		['ars poetica', 'Költői hitvallás']
	]
});

// ============================================================================
// 9. TANTERMEK, ÜZENETEK, FELADATOK, BEADANDÓK
// ============================================================================
const classrooms = [
	{ id: 'demo-cls-hist', code: 'TORI10A', name: '10.A Történelem', subject: 'Történelem', desc: 'Középiskolai történelem gyakorlócsoport és határidős feladatok.' },
	{ id: 'demo-cls-eng', code: 'ENG2026', name: 'Angol B1-B2 csoport', subject: 'Angol', desc: 'Nyelvtani ismétlés, szókártyák és heti kvízek.' },
	{ id: 'demo-cls-math', code: 'MATEK10', name: '10.A Matematika', subject: 'Matematika', desc: 'Másodfokú egyenletek, geometria és érettségi előkészítő.' },
	{ id: 'demo-cls-lit', code: 'IROD11B', name: '11.B Irodalom', subject: 'Irodalom', desc: 'Műelemzések, verstan és fogalomgyakorlás.' }
];

for (const c of classrooms) {
	sql.push(
		`INSERT OR REPLACE INTO classrooms (id, teacher_id, code, name, subject, description, created_at) VALUES (${sqlStr(c.id)}, ${sqlStr(TEACHER_ID)}, ${sqlStr(c.code)}, ${sqlStr(c.name)}, ${sqlStr(c.subject)}, ${sqlStr(c.desc)}, ${now - 10 * DAY});`
	);
	sql.push(
		`INSERT OR REPLACE INTO classroom_members (classroom_id, user_id, joined_at) VALUES (${sqlStr(c.id)}, ${sqlStr(STUDENT_ID)}, ${now - 8 * DAY});`
	);
}

// Üzenetek
const msgs = [
	['demo-msg-1', 'demo-cls-hist', 'Témazáró előkészítő', 'A jövő heti témazáróhoz nézzétek át az athéni demokrácia és a reformkor leckéit, és gyakoroljátok a csatolt kártyákat!', 'lesson', 'hist-reformkor', 'Széchenyi és Kossuth a reformkorban', now - 2 * DAY],
	['demo-msg-2', 'demo-cls-eng', 'Heti szókincs gyakorlás', 'Mentsétek el a könyvtáratokba az Utazás és repülőtér szókártyacsomagot, péntekig érdemes legalább kétszer átvenni.', null, null, null, now - 1 * DAY],
	['demo-msg-3', 'demo-cls-math', 'Másodfokú egyenletek összefoglaló', 'A megoldóképlet és a Viète-formulák leckében már bekezdésenként is tudjátok ellenőrizni magatokat.', 'lesson', 'math-masodfoku', 'A másodfokú egyenlet megoldóképlete', now - 12 * 3600]
];

for (const [id, cid, title, body, refType, refId, refTitle, createdAt] of msgs) {
	sql.push(
		`INSERT OR REPLACE INTO messages (id, classroom_id, teacher_id, title, body, link_url, ref_type, ref_id, ref_title, created_at) VALUES (${sqlStr(id)}, ${sqlStr(cid)}, ${sqlStr(TEACHER_ID)}, ${sqlStr(title)}, ${sqlStr(body)}, NULL, ${sqlStr(refType)}, ${sqlStr(refId)}, ${sqlStr(refTitle)}, ${createdAt});`
	);
}

// Határidős kvízfeladatok
const tasks = [
	['demo-task-1', 'demo-cls-hist', 'Reformkor és 1848 ellenőrző kvíz', ['hist-reformkor', 'hist-1848'], 8, 80, now + 3 * DAY],
	['demo-task-2', 'demo-cls-eng', 'Present Simple, Past Simple és Present Perfect', ['eng-present-simple-cont', 'eng-past-simple', 'eng-present-perfect'], 10, 75, now + 2 * DAY],
	['demo-task-3', 'demo-cls-math', 'Nevezetes azonosságok és másodfokú egyenlet', ['math-nevezetes-azonossagok', 'math-masodfoku'], 8, 80, now + 5 * DAY]
];

for (const [id, cid, title, lessonIds, qCount, targetPct, dueDate] of tasks) {
	sql.push(
		`INSERT OR REPLACE INTO classroom_tasks (id, classroom_id, teacher_id, title, lesson_ids_json, question_count, target_pct, shuffle, due_date, created_at) VALUES (${sqlStr(id)}, ${sqlStr(cid)}, ${sqlStr(TEACHER_ID)}, ${sqlStr(title)}, ${sqlStr(JSON.stringify(lessonIds))}, ${qCount}, ${targetPct}, 1, ${dueDate}, ${now - 2 * DAY});`
	);
}

// Beadandók
const assignments = [
	['demo-asgn-1', 'demo-cls-hist', 'Forráselemzés: Az 1848-as 12 pont', 'Foglald össze 6-8 mondatban, melyik három pontot tartod a legfontosabbnak a polgári átalakulás szempontjából, és indokold meg!', now + 4 * DAY, 1, 120, 0],
	['demo-asgn-2', 'demo-cls-eng', 'Rövid fogalmazás: My Best Trip', 'Írj 80-100 szavas angol beszámolót egy emlékezetes utazásodról Past Simple és Present Perfect igeidők használatával.', now + 6 * DAY, 1, 100, 0],
	['demo-asgn-3', 'demo-cls-math', 'Házi feladat fotózása - Pitagorasz-tétel', 'Oldd meg a füzetben a munkafüzet 42. oldalának 1-3. feladatát, és töltsd fel a megoldásod fotóját!', now + 3 * DAY, 0, 0, 1]
];

for (const [id, cid, title, desc, dueDate, reqText, minChars, reqImg] of assignments) {
	sql.push(
		`INSERT OR REPLACE INTO classroom_assignments (id, classroom_id, teacher_id, title, description, due_date, require_text, min_chars, require_images, max_images, require_files, max_files, require_audio, created_at) VALUES (${sqlStr(id)}, ${sqlStr(cid)}, ${sqlStr(TEACHER_ID)}, ${sqlStr(title)}, ${sqlStr(desc)}, ${dueDate}, ${reqText}, ${minChars}, ${reqImg}, 3, 0, 5, 0, ${now - DAY});`
	);
}

// Cache revíziók léptetése
const scopes = ['catalog', 'subject:english', 'subject:german', 'subject:italian', 'subject:history', 'subject:literature', 'subject:grammar', 'subject:mathematics'];
for (const scope of scopes) {
	sql.push(
		`INSERT INTO curriculum_revisions (scope, revision) VALUES (${sqlStr(scope)}, 2) ON CONFLICT(scope) DO UPDATE SET revision = revision + 1;`
	);
}

const tmpFile = join(tmpdir(), `leardy-seed-${Date.now()}.sql`);
writeFileSync(tmpFile, sql.join('\n'), 'utf8');

try {
	console.log(`Feltöltés indul: ${lessonCount} lecke, ${questionCount} kvízkérdés, ${deckCount} kártyacsomag (${cardCount} kártya), ${classrooms.length} tanterem...`);
	execFileSync('npx', ['wrangler', 'd1', 'execute', 'leardy-fop-db', '--local', '--file', tmpFile], {
		stdio: 'inherit'
	});
	console.log('Kész! A lokális adatbázis sikeresen feltöltve.');
} finally {
	try { unlinkSync(tmpFile); } catch { /* nem kritikus */ }
}
