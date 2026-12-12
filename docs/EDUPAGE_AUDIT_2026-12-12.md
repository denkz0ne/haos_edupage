# Audit EduPage – 12. 12. 2026

## Rozsah a zistený stav

- Východisko: `main` na `f8309bf`, integrácia 2026.10.5, `edupage-api==0.13.1`. Najnovšie vydanie knižnice je [0.15.0 na PyPI](https://pypi.org/project/edupage-api/0.15.0/). Ide o komunitnú knižnicu, nie o garanciu verejného API od EduPage.
- Porovnané distribuované balíky 0.13.1 a 0.15.0: nová verzia rozširuje výber škôl/detí a načítanie kontextu rodičovskej relácie; zachováva použitú metódu `LoginSession.reload_data`. Pribudli rozhrania pre domáce úlohy a dochádzku. Správanie konkrétnej školy ani kompatibilitu jej 2FA toku nemožno odvodzovať len z vydania knižnice.
- Živé prihlásenie ani dáta školy neboli použité na testy tohto kandidáta.

## Opravené v kandidátovi

| Oblasť | Zmena |
|---|---|
| Závislosti | 0.15.0 používa HACS aj CI z rovnakého manifestu. CI používa Python 3.14 a explicitnú verziu HA testovacieho nástroja. |
| Celý refresh | Neúspešný dotaz už nevytvorí úspešný prázdny snapshot. HA označí update ako neúspešný, posledné potvrdené dáta zostanú v pamäti koordinátora. Pri skutočnej expirácii ostáva existujúci reauth. |
| Prístup na nástenku | WS mapovanie kontroluje HA oprávnenia na čítanie entít. Nevráti metadáta dieťaťa bez dostupnej entity a odfiltruje neprístupné ID a predmety. |
| Logy | Runtime debug už nevypisuje celé objekty rozvrhu, notifikácií ani prihlasovacie meno pri obnovení relácie. |

## Najbližšie opravy backendu

1. **Rodičovská relácia a oddelenie detí.** `__init__.py` zamyká po položke, no prepnutie dieťaťa mutuje stav serverovej relácie. Ak dve položky používajú rovnaký cookie a školu, treba spoločné zamykanie pre reláciu aj opätovný výber dieťaťa pred akciou nad jedálňou. Doplní sa test dvoch súbežných refreshov a akcie s dvoma deťmi na tej istej relácii. Zámky viazať na interný odtlačok relácie, nie vypisovať cookie. Akcie aktivovať až po overení správneho kontextu. Prihlásenie nech ostane iba čítacie, bez automatického opakovania hesla a 2FA.
2. **Sieťové zlyhania a náklady.** `_collect_data` pri každom 30-minútovom cykle pýta 14 dní rozvrhu a 14 dní jedálne **pre každé dieťa**, plus ďalšie sekcie. Najprv merať počty a časy bez obsahu. Rozdeliť TTL na aktuálny rozvrh, budúce dni, jedáleň a statické dáta. Žiadne paralelné volania cez rovnakú reláciu pred opravou bodu 1. Pridať timeout, odstup pri 429/5xx s rešpektovaním servera, a odlíšiť expiráciu od dočasného výpadku. Neprepísať predchádzajúce údaje prázdnymi pri čiastkovom zlyhaní; pri skutočnom prázdnom úspechu ich vymazať.
3. **Suplovanie ([#14](https://github.com/denkz0ne/haos_edupage/issues/14)).** Súčasný zber explicitných zmien sa týka jediného dňa, hoci rozvrh je dvojtýždňový. Zjednotiť normalizovanú zmenu pre senzor aj kalendár. Poradie dôvery: rozvrh konkrétneho dieťaťa, párovanie hodina/čas + trieda alebo skupina, potom oznam o publikovaní ako signál na refresh (nie dôkaz suplovanej hodiny). Pridať budúci dátum, skupinovú hodinu, cudziu triedu, zrušenú hodinu a deduplikáciu ako anonymné testy.
4. **Bezpečná diagnostika.** Pridávať len trvanie, chybu podľa typu, tabuľku freshness sekcií a počty položiek; žiadne surové payloady, cookies, správy, známky ani 2FA RPC odpovede. Doplniť test redakcie chýb z upstreamu a nevypisovať reťazce zo servera. Práva citlivých zapisovacích služieb pokryť samostatne bez vykonávania skutočnej akcie.

## Frontend a dashboard

- **Oddeliť stav podľa HA pripojenia a školy.** V JS resetovať canteen state pri zmene pripojenia, zachytiť generáciu v async requeste a ignorovať oneskorené odpovede zo starej relácie. Dátumový TTL použiť pri každom znovuotvorení. Pri dvoch školách má výber dieťaťa určovať jedáleň.
- **Pravdivý stav na prvý pohľad.** „Načítané HH:mm“ teraz znamená čítanie mapy HA, nie dotaz na školu. Zobrazovať čas posledného úspechu pre rozvrh, úlohy a jedáleň aj na mobile. Rozlíšiť „žiadna úloha“, „neaktuálne“, „nedostupné“. Tlačidlo pre obnovu nástenky neoznačiť ako EduPage sync.
- **Čas a význam udalostí.** „TERAZ“ počítať pre jednotlivú hodinu, nie celú bunku so zlúčenými skupinami. Dátum bez času zostáva školským dňom v časovom pásme HA. Predmety/úlohy spájať podľa ID a typu, nie podľa preloženého textu. Zachovať všetky existujúce entity a ich ID.
- **Mobil a klávesnica.** Na mobile na úvod rýchla voľba dieťaťa a agenda „Dnes / najbližší školský deň“, tabuľkový týždeň na druhom klepnutí. Desktop ponechá porovnanie vedľa seba. Detaily hodiny na klik/ťuknutie, nie iba hover; jedálny lístok potrebuje Escape, presun a návrat fokusu. Zachovať nástenku priamo v HA a light/dark farby.

## Akceptácia pred nasadením

1. Zelená CI, testy iba so syntetickými žiakmi. Existujúca relácia, expirácia, 2FA fixtures, čiastočné zlyhanie a anonymné overenie hraníc prístupu. Závislosti z manifestu.
2. Po odsúhlasení overiť kandidáta na HA s jednou položkou a iba na čítanie: prihlásenie/obnovenie relácie v rozhraní, odlíšiť školský víkend od výpadku, skontrolovať rozvrh a dostupnosť jedálne. Bez posielania správ či zmien objednávok.
3. Až potom sprístupniť obe položky a overiť oddelenie kontextov. Pred zásahom uložiť pôvodnú verziu komponentu, nezasahovať do entity registry a neprepisovať uložené účty. Návrat = vrátiť pôvodný balík, zachovať možnosti a pôvodný stav oboch položiek.

### Follow-up: Home Assistant verification and dashboard behavior

- Two configured entries loaded on HA Core 2026.12.2 using the 2026.12.1 release. The native panel WebSocket supplied distinct entity mappings and calendar responses; these checks did not establish exact parity with the school's mobile view. Expired prior sessions had required reauthentication before both entries loaded.
- A timeline-derived to-do list can be empty even when the school's dedicated homework page has entries. The follow-up reads the bounded homework page after confirming the selected pupil, keeps publication time distinct from due date, and leaves completion to the timeline source.
- Calendar/timetable and todo remain independent. Old canteen responses are ignored after a connection change. The board coalesces entity-driven draws using requestAnimationFrame and reuses time-zone formatters; no production timing benchmark is claimed. The clock badge is applied to individual subjects rather than every concurrent subject in the cell.
- Remaining work: compare direct homework with a real multi-pupil account after updating, then normalize substitution/lesson identities; distinguish partial coordinator refreshes from the last successful school fetch and reduce repetitive term/timetable/canteen requests without guessing school-specific capabilities. Add lesson-level attendance only after checking whether each school/account exposes it; do not treat absent data as perfect attendance.
