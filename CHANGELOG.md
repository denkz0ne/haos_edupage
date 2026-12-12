# Changelog

Verzie tohto forku používajú formát `YYYY.MM.N`, kde `N` je poradové číslo vydania v danom mesiaci. Každá používateľsky viditeľná aktualizácia má zvýšiť verziu v `manifest.json` a pridať krátky záznam sem.

## 2026.12.8

- Keeps school messages and operational notices together in one newest-first feed. Notice types remain visually distinct through icons and colors matched to EduPage references.

## 2026.12.7

- Adds an inline canteen panel below the timetable, with today's or the next available menu after lessons and an expandable full week.
- Displays school-recorded meal pickup times by pupil and date, separately from serving hours. Missing pickup data never implies a missed meal.
- Divides the notice board into messages from people and operational notices, with distinct icons. The desktop columns are independent; attendance and substitutions remain visible.
- Gives the timetable a flat look with centered subjects and room labels in the bottom-left. The mobile day selector still fits without horizontal scrolling.
- Preserves day-to-day homework display while the optional completion status is temporarily unavailable.

## 2026.12.6

- Focuses the school board on one pupil at a time: timetable and compact messages on the left, nearest assignments and expandable details on the right.
- On narrow screens the timetable uses weekday buttons and a full-width day view without horizontal scrolling. The desktop week remains a table. Added week navigation.
- Preserves EduPage's official period numbers, including period zero, without shifting the first regular lesson.
- Uses readable labels for known commendation codes and distinguishes unavailable attendance data from an empty history.

## 2026.12.5

- Consolidated release for upgrades directly from earlier versions. Keeps the timetable intact, compacts messages and fixes the rendering of long homework and textual grades.
- Both profiles use the same responsive layout and quick navigation. Timetable badges use pupil-scoped EduPage tasks matched by subject and due date, with the old calendar as a fallback.
- Adds native entities and dashboard details for the school's reported absence totals, recorded entry/exit times, and the separate text assessment feed. These sources update at most hourly and stay separate from the 30-day count of attendance records.
- An empty or unsupported optional source does not interrupt the timetable, homework, messages, or grades. Does not import the older notification archive or school-wide directories.

## 2026.12.4

- Rozvrh bez zmien; pod ním sú úlohy a známky, kompaktné rozbaľovacie správy a zbalené školské detaily.
- Samostatné entity pre priame zadania EduPage a záznamy absencie za posledných 30 dní. Nedostupná dochádzka sa nezobrazuje ako nula.

## 2026.12.3

- Zadania z EduPage využívajú celú šírku karty a lámu sa po slovách.
- Slovné hodnotenia sa zobrazujú v textovom stĺpci; dátum a číselné známky ostávajú samostatne.

## 2026.12.2

- Nástenka využíva samostatný zoznam DÚ a písomiek EduPage API 0.15.0 aj pri prázdnych oznámeniach. Priamo načítané zadania nemajú umelý stav splnenia; načítané oznámenia ho zachovávajú.
- Najnovšie zadané úlohy sú hore, termín sa zobrazuje samostatne.
- Jedáleň obnovuje dáta a pri zmene HA spojenia ignoruje staré odpovede.
- Profily s rovnakým prihlasovaním na rovnakej škole nenačítavajú dáta súbežne.

- Opravené upozornenie Core pri registrácii zariadenia žiaka cez staré rozhranie DeviceInfo.

## 2026.12.1

- Aktualizovaná knižnica EduPage API na 0.15.0; overovanie a výber dieťaťa ďalej používajú podporované rozhranie knižnice.
- Pri zlyhaní celého načítania už koordinátor nehlási falošný úspech s prázdnymi dátami.
- Nástenka rešpektuje oprávnenia Home Assistanta pri výpise žiakov a ich entít.

## 2026.10.5

- Označenia DÚ a SUPL priamo v bunke rozvrhu sú väčšie a majú tooltip s textom úlohy, správou o suplovaní a menom učiteľa z rozvrhu.
- Suplovanie sa páruje s hodinou podľa dátumu, čísla hodiny a triedy z API EduPage.

## 2026.10.4

- Dnešný riadok rozvrhu je jemne modrý, aktuálna hodina výraznejšia a nasledujúca nemá osobitné označenie; správy sa pred rozbalením zobrazia najviac v počte 10.
- Skratka predmetu sa preberá z poľa `short` v EduPage API (napr. VLA); popis hodiny obsahuje API triedy a skupiny.
- Trieda dieťaťa sa pri chýbajúcom výsledku `get_classes()` doplní z jeho rozvrhu. Triedne správy a úlohy bez potvrdenej zhody triedy sa nezdieľajú medzi deťmi.
- Pridaný senzor dochádzky so stavom a posledným príchodom/odchodom; udalosti rozlišujú oba smery.

## 2026.10.3

- Opravené obnovenie uloženej EduPage relácie po aktualizácii `edupage-api` 0.13.1: knižnica presunula `reload_data()` z `Login` do `LoginSession`.
- Rovnaká oprava sa používa po dokončení dvojfaktorového prihlásenia.

## 2026.10.2

- Aktualizovaná knižnica `edupage-api` na 0.13.1 vrátane opráv detského kontextu, nových typov udalostí a prázdneho jedálneho lístka.
- Pri rodičovskom účte sa pred načítaním dát prepne API na nakonfigurované dieťa; udalosti s konkrétnym príjemcom sa filtrujú podľa dieťaťa aj v senzoroch a event entite.
- Chyba rozvrhu v jednom dni už nepreruší načítanie ostatných dní; čiastočne načítaný týždeň sa označí.
- Správy v sidepaneli sa radia podľa skutočného času zostupne, pri rovnakom čase stabilne podľa ID a položky bez platného dátumu zostanú na konci.

## 2026.10.1

- Prepracované zobrazenie podľa mocku: jedna stránka bez vnútornej navigácie a uvítacieho bloku, väčšie písmo, kompaktné sekcie a neutrálny rozvrh.
- Správy zobrazujú celé znenie aj pri samostatnom nadpise; ďalšie správy, úlohy a známky sa rozbaľujú priamo na stránke.
- Hlavičky, správy a známky sa zobrazia hneď. Rozvrhy a úlohy sa dopĺňajú nezávisle pre každé dieťa, pri opakovanom otvorení sa využijú už načítané údaje.
- Opravená mriežka pre rozdielne časy zvonenia a dvojhodinovky, prázdny rozvrh má jasné vysvetlenie. Odstránené zobrazenie `undefined` pri priemeroch.
- Zvýšená verzia frontendového súboru pre obnovenie cache po aktualizácii.

## 2026.10.0

- Pridaný vlastný natívny EduPage panel v sidebare Home Assistanta podľa návrhu rodinnej nástenky.
- Panel zobrazuje týždenný rozvrh, správy, úlohy, známky a školské súhrny pre nakonfigurovaných žiakov.
- Rozvrh sa načítava od pondelka, aby sa zachoval celý týždeň aj po obnove uprostred týždňa.

## 2026.09.2

- Skrátené predvolené názvy entít na formát `[IN] Názov` podľa iniciál dieťaťa, napr. `[PE] Dejepis` alebo `[PE] Nesplnené DÚ`.
- Odstránené opakujúce sa reťazce `EduPage`, celé meno dieťaťa a zbytočne dlhé názvy entít bez zmeny ich identity v Home Assistante.
- Upratané GitHub Actions tak, aby sa validácie nespúšťali duplicitne ani zbytočne každý deň.

## 2026.09.1

- Prvé vlastné vydanie slovenského forku.
- Doplnená a zjednotená slovenská lokalizácia názvov, entít, kalendárov a akcií.
- Pridaná privacy-safe diagnostika schopností a dostupných údajov EduPage účtu.
- Upravená dokumentácia a HACS metadata pre repozitár `denkz0ne/haos_edupage`.
