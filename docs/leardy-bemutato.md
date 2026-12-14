# Leardy - Mi ez, hogyan működik, és miért nem egy sima jegyzetapp?

Ez a doksi arról szól, hogyan raktuk össze a **Leardy**-t a **Ferences Ösztöndíj Program** keretében a 2026/2027-es tanévben (fejlesztők: Dezső Benedek Péter és Fidrich Bercel). A célunk az volt, hogy ne füzetekből, szétszórt PDF-ekből meg tíz különböző appból kelljen tanulni, hanem egy helyen legyen a tananyag, a kvíz, a szókártya és az órai gyakorlás - gyorsan, mobilon is kényelmesen, és ha kell, akár internet nélkül is.

---

## 1. Alapkoncepció és felépítés

A Leardy nem egy általános jegyzetelő, hanem kifejezetten iskolai tantárgyakra és tanulási folyamatra szabott rendszer.

A tananyag hierarchiája négy szintre épül:
`Tantárgy -> Szint (pl. évfolyam vagy nyelvi szint) -> Témakör -> Lecke`

Alapból hét tantárgy van az adatbázisban (`english`, `german`, `italian`, `history`, `literature`, `grammar`, `mathematics`), és a felületen egy egységes, lépésről lépésre szűrő választó (`ContentPicker`) segít gyorsan eljutni a keresett leckéig.

---

## 2. Főbb funkciók

### Leckeolvasó és szerkesztő
- **Lépéses olvasás (`LessonReader`):** A leckék nem végtelen hosszú szövegfalak, hanem bekezdésekre (`section_slug`) vannak osztva. Egy-egy bekezdés után rögtön jöhetnek ellenőrző kérdések, a végén pedig a teljes lecke kvíze.
- **Komoly szöveg- és képletszerkesztés:** A szerkesztő **TipTap** alapú, támogatja a Markdown-szerű formázást, táblázatokat, kiemeléseket, és beépített matekos támogatása van (**KaTeX** megjelenítés + **MathLive** vizuális képletszerkesztő).
- **JSON import és AI-segéd:** Nagyobb anyagoknál nem kell mindent kézzel kattintgatni: van JSON-alapú leckeimport, illetve külső OpenAI-kompatibilis végponton keresztül AI-val is lehet kvíz- és kártyapiszkozatot generáltatni a lecke szövegéből (`/api/ai`).

### 7 különböző kérdéstípus (`src/lib/question-types`)
A kvízmotor elég sokoldalú, nem csak A/B/C/D választás van:
1. **Feleletválasztós (`choice`)** - egy vagy több jó válasszal.
2. **Igaz-hamis (`true-false`)** - gyors állításellenőrzés.
3. **Szöveges válasz (`text`)** - beírós ellenőrzés.
4. **Szövegkiegészítés (`gap`)** - hiányzó részek pótlása szövegben.
5. **Párosítós (`match`)** - fogalmak és jelentések összekötése.
6. **Sorbarakós (`order`)** - események, lépések sorrendbe tétele.
7. **Térképes / képes (`map`)** - vizuális elemekhez kötött feladatok.

Minden kérdéshez csatolható kép is (R2 tárolóval), a kvíz végén pedig részletes visszajelzést kapsz arról, mit rontottál el.

### Szókártyák, szógyakorlás és SM-2 algoritmus
- **Hivatalos és saját paklik:** A leckékhez tartozhatnak előre elkészített paklik, de bárki összerakhat saját kártyacsomagot is.
- **Gyors beillesztés (`deck-paste`):** Ha már van egy szószedeted valahol, egyben be tudod másolni soronként, elválasztójelekkel, és a rendszer szétszedi kártyákra.
- **SM-2 ismétlés (`src/lib/deck/sm2.ts`):** Nem csak véletlenszerűen dobálja a kártyákat, hanem az SM-2 spaced repetition algoritmus számolja, mikor érdemes újra elővenni egy-egy lapot aszerint, mennyire ment könnyen.
- **Szógyakorló (`/szavak`):** Külön gyakorlófelület a szavak begyakorlásához, napi aktivitás- és szériakövetéssel.

### Tanterem és Élő dolgozat (`/tanterem`, `/elo`)
- **Osztályok:** A tanár létrehoz egy osztályt, kap egy csatlakozókódot, a diákok belépnek, és látják a kiosztott feladatokat, beadandókat.
- **Élő mód (`LiveRoom`):** Van valós idejű, közös kvíz/dolgozat mód is WebSocketeken keresztül. Nem külső szolgáltatóval oldottuk meg, hanem saját **Cloudflare Durable Object** fut mögötte, így minden szoba állapota egy helyen, alacsony késleltetéssel kezelhető.

### Testreszabás és diákbarát extrák
- **15 választható betűtípus:** A klasszikus sans-serifek mellett vannak kifejezetten olvasássegítő fontok is, mint a **Lexend** vagy az **Atkinson Hyperlegible**, plusz kereshető betűtípus-választó.
- **Téma és értesítések:** Sötét/világos mód, Web Push alapú napi tanulási emlékeztető (percenként futó Cloudflare Cron Trigger figyeli az ütemezést).
- **Interaktív tutorial (`src/lib/tutorial`):** Első használatkor végigvezeti a diákot a felületen (tanulás, bekezdés, kvíz, tanterem), hogy ne vesszen el az appban.

---

## 3. A motorháztető alatt (Tech stack és működés)

Az egész projekt úgy lett összerakva, hogy olcsón, gyorsan és szerverüzemeltetés nélkül fusson a peremhálózaton (edge):

- **Frontend:** SvelteKit + **Svelte 5** (runes alapú reaktivitás: `$state`, `$derived`, `$effect`), TypeScript, Tailwind CSS v4, Lucide ikonok.
- **Backend és futtatókörnyezet:** **Cloudflare Workers** (`worker.ts`), ami kiszolgálja a SvelteKit alkalmazást, kezeli a WebSocket-hitelesítést és a cron feladatokat.
- **Adatbázis:** **Cloudflare D1** (SQLite az edge-en), tiszta SQL migrációkkal (`migrations/` mappa).
- **Fájltárolás:** **Cloudflare R2** a feltöltött lecke- és kvízképekhez.
- **Valós idő:** **Cloudflare Durable Objects** (`LiveRoom`) az élő órai kvízekhez.
- **E-mail:** Amazon SES az elfelejtett jelszavak visszaállításához.
- **Publikus API és Admin:** Saját `/api/v1` végpontok API-kulcsos hozzáféréssel, valamint szerepkör-kezelés és moderáció (felfüggesztés, némítás) az `/admin` felületen.

---

## 4. Egyedi technikai megoldások, amikre büszkék vagyunk

### 1. Valódi offline tanulás és eredmény-szinkronizálás (`CONTENT_CACHE.md`)
Sok webes tanulóapp elhasal, ha a vonaton vagy az iskolai alagsorban elmegy a térerő. Mi ezt külön mérnöki problémaként kezeltük:
- **PWA + Service Worker:** A már megnyitott leckék és a felület váza bekerülnek a helyi cache-be (legfeljebb 300 bejegyzés / 50 MiB korláttal), így a `/tanulas` és a leckeoldalak net nélkül is betöltenek.
- **Verziózott D1-triggerek és ETag:** Nem kell másodpercenként pollingolni a szervert. Ha egy tanár módosít egy leckét, D1-triggerek frissítik a verziószámot, és visszatéréskor vagy újracsatlakozáskor a kliens azonnal átveszi a frissítést (304-es válaszokkal spórolva a sávszélességet).
- **IndexedDB Outbox (`progress-outbox.svelte.ts`):** Ha offline módban töltesz ki egy kvízt, az eredmény elmentődik a böngésző IndexedDB-jébe egyedi `eventId`-vel, a kitöltés pontos idejével és a kvíz verziójával. Amint visszajön a net, a kliens sorrendben beküldi a szervernek, a D1 pedig egy tranzakcióban könyveli el - így az ismételt küldés sem dupláz, és egy régebbi offline kitöltés nem írja felül az újabbat.

### 2. Edge WebSocket hitelesítés a Durable Object előtt (`worker.ts`)
Az élő dolgozatoknál a kliens által küldött névben vagy azonosítóban sosem bízunk meg. Mielőtt a kérés egyáltalán eljutna a `LiveRoom` Durable Objecthez, a `worker.ts` az edge-en kiolvassa a `leardy_session` sütit, ellenőrzi a D1 adatbázisban a munkamenetet, a tiltást (`suspended_until`) és az osztálytagságot, és csak hitelesített adatokkal engedi tovább a WebSocket-kapcsolatot.

### 3. Egységes, hibabiztos választókomponensek
Mobilon a natív `<select>` elemek sokszor rondák és kényelmetlenek, főleg ha hierarchikus tananyagról van szó. Ezért építettünk egy saját `Sheet` / `Drawer` alapú választórendszert (`SubjectPicker`, `ContentPicker`), ahol a Drawer belsejében nyíló lapok portálozva (`portal` akció) kerülnek a `body`-ba, hogy a CSS transzformációk ne vágják le a fix pozicionált paneleket.

### 4. Biztonságos kvízlezárás folyamatban lévő kitöltésnél
Ha egy tanár épp akkor írja át a kérdéseket, amikor egy diák már kitölti a kvízt, az olvasó nem rántja ki alóla a talajt: a megkezdett kvíz az induláskor kapott kérdéssorral fejeződik be, az outbox pedig ellenőrzi a `quizVersion`-t, így nem keverednek össze a régi és új válaszok.
