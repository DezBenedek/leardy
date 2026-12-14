-- Kártyacsomag leírás: a saját csomagokhoz rövid szöveges leírás adható,
-- a részletezőn és a könyvtár keresőben is látszik.
ALTER TABLE decks ADD COLUMN description TEXT NOT NULL DEFAULT '';
