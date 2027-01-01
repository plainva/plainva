# Dokumentacja formatu plików

Stan na: 2026-12-31

Ta strona to precyzyjny kontrakt formatu na dysku dla **każdego pliku w vaulcie Plainva**. Jest napisana tak, aby narzędzie — inny program, skrypt lub asystent AI — mógł czytać i bezpiecznie edytować pliki vaultu bezpośrednio, bez przechodzenia przez interfejs użytkownika Plainva. Jeśli używasz tylko aplikacji, ta strona nigdy nie jest Ci potrzebna; [pozostałe strony podręcznika](README.md) opisują zwykłe użycie.

Wszystko tutaj to zwykły tekst UTF-8. Notatki to Markdown z frontmatter YAML; bazy danych to YAML. Nic nie jest zastrzeżone i nic nie jest ukryte.

## Zasady podstawowe (przeczytaj najpierw)

1. **Notatka jest źródłem prawdy. `.base` to tylko widok.** *Wartości* właściwości znajdują się we frontmatter poszczególnych notatek — nigdy w `.base`. Aby zmienić wartość, edytujesz notatkę.
2. **Notatki pozostają Obsidian-natywne.** We frontmatter notatki zapisuj wyłącznie proste skalary i listy (string, liczba, boolean, data ISO, lista YAML). Nigdy nie zapisuj zagnieżdżonego obiektu ani flagi „aktywne/wybrane” w notatce.
3. **`.base` używa tylko pięciu kluczy najwyższego poziomu Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian nie rozumie żadnego innego klucza najwyższego poziomu. Dlatego wszystkie dane specyficzne dla Plainva znajdują się pod zagnieżdżonymi podkluczami `plainva:`.
4. **Zachowaj to, czego nie rozumiesz.** Nieznane klucze muszą przetrwać cykl odczytu/zapisu bez zmian. Nie „porządkuj” kluczy, których nie rozpoznajesz.
5. **Zapisuj UTF-8. Nowy plik dostaje zakończenia linii LF i nie ma BOM; plik, który już istnieje, zachowuje to, co ma.** Plainva robi tak samo: to, co tworzy, zaczyna się od LF i bez BOM, a to, co zastaje, zachowuje swoje zakończenia linii i swój BOM — gdy edytujesz notatkę, zmieniają się tylko linie, które zmienisz. Plik, w którym mieszają się oba rodzaje zakończeń linii, przy pierwszej edycji dostaje w całości ten rodzaj, który ma większość jego linii. Sam znak powrotu karetki (CR) jako zakończenie linii — tak kończą się linie w starych plikach z Maca — jest odczytywany, ale nie jest zachowywany: przy pierwszej zmianie takiego pliku Plainva zapisuje go z LF (z CRLF, jeśli większość pozostałych zakończeń linii to CRLF) i informuje Cię o tym.

## Vault w skrócie

Vault to zwykły folder. Typy plików, które napotkasz:

| Plik | Co to jest | Edytowalny jako tekst |
|---|---|---|
| `*.md` | Notatka: frontmatter YAML + treść Markdown | Tak |
| `*.base` | Widok bazy danych na notatkach (YAML) | Tak |
| `index.md` | Zarządzany spis treści folderu (nazwa zarezerwowana) | Tak, z rozwagą — patrz [index.md](#indexmd-spis-treści-folderu) |
| `log.md` | Nazwa zarezerwowana, obecnie nieużywana | Zostaw w spokoju |
| obrazy, PDF-y, … | Załączniki | Nie (binarne) |
| `.plainva/` | Wewnętrzny folder Plainva (kopie zapasowe, stan) | **Nie — nigdy nie dotykaj** |

Zarezerwowane nazwy `index.md` i `log.md` nigdy nie są zwykłymi notatkami; nie twórz zwykłej treści pod tymi nazwami.

Pliki i foldery, których nazwa zaczyna się od kropki — np. `.notatki.md` lub `.attachments/` — należą do sejfu: Plainva trzyma je w indeksie i synchronizuje jak każdy inny plik, ale ich nie pokazuje, tak jak Obsidian. Nie pojawiają się w żadnym wyszukiwaniu, liście plików, grafie, podpowiedzi, liście linków zwrotnych, liście tagów lub zadań ani w bazie danych. Link, który wskazuje taki plik, nadal go otwiera. Własny folder Plainva `.plainva/` i folder Obsidian `.obsidian/` mają własne reguły.

---

## Notatki (`.md`)

Notatka to plik Markdown. Opcjonalny blok frontmatter YAML (między dwiema liniami `---`) na samej górze zawiera jej właściwości; po nim następuje treść Markdown.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

Blok może być pusty: `---`, po którym bezpośrednio następuje `---`, to blok bez właściwości, a nie dwa separatory — treść notatki zaczyna się w następnej linii. Plainva nie zostawia pustego bloku: gdy usuwana jest ostatnia właściwość, obie linie `---` znikają razem z nią. Pozostają tylko wtedy, gdy sama treść zaczyna się od linii `---`, która w przeciwnym razie zostałaby odczytana jako początek bloku. Blok, w którym został tylko komentarz, zostaje razem z komentarzem.

Blok, którego Plainva nie potrafi odczytać jako właściwości, pozostaje dokładnie taki, jaki jest: tekst między dwiema liniami `---`, który nie jest YAML-em, albo YAML będący listą zamiast linii `klucz: wartość`. Pojedynczy wiersz tekstu, liczba lub zbiór (`!!set`) między dwiema liniami to również taki blok: także wyszukiwanie, linki i bazy danych nie odczytują z niego żadnej właściwości. Sekcja **Właściwości** mówi o tym, zamiast nie pokazywać żadnych właściwości, a zmiana właściwości takiej notatki — tam, w bazie danych, na tablicy korkowej, na liście zadań albo jej ikony i koloru — niczego nie zmienia, a Plainva o tym informuje: **Nie udało się zapisać właściwości**, a dalej przyczyna. Popraw blok w treści notatki, a zmiana zostanie zapisana. Pojedyncza wartość w nieoczekiwanej postaci nie czyni bloku nieczytelnym: Plainva odczytuje ją tak, jak jest zapisana — puste `tags:` to notatka bez tagów, liczba wśród tagów (`- 2024`) to tag `2024`, liczba jako `title` to ten tytuł, a `timestamp` będący datą to zwykła właściwość. `tag` i `alias` w liczbie pojedynczej to zwykłe właściwości — jak w Obsidianie od wersji 1.9 —, więc tagiem jest tylko to, co stoi pod `tags`.

### Pola frontmatter OKF

Plainva stosuje się do OKF (Open Knowledge Format), minimalnej konwencji — obecnie w **wersji 0.2**. Jedno pole najwyższego poziomu jest wymagane, wszystko inne jest opcjonalne:

| Pole | Typ | Znaczenie |
|---|---|---|
| `type` | string | Jakiego rodzaju to dokument (`Note`, `Daily Note`, `Project`, …). Jedyne pole, którego OKF rzeczywiście wymaga. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | patrz niżej | Pola zaufania i cyklu życia OKF 0.2 — wszystkie opcjonalne; patrz „Zaufanie i cykl życia” zaraz po tej sekcji. |
| `okf_version` | string | **Tylko główna `index.md`**: wersja konwencji, którą przestrzega cały vault, np. `”0.2”` (w cudzysłowie, aby YAML zachował ją jako string). Do OKF 0.1 Plainva zapisywał to pole w poszczególnych notatkach; od 0.2 już tego nie robi. Istniejące wpisy nie są błędem — podniesienie wersji pakietu może je na życzenie usunąć. |

Plik **bez** `type` nadal otwiera się bez problemu; jest po prostu „niezgodny z OKF”. `okf_version` brakujące w notatce — lub wciąż w niej obecne — nie jest naruszeniem. Gdy tworzysz nową notatkę, dodanie `type` jest dobrą praktyką — nic więcej nie potrzeba. Pełne uzasadnienie znajdziesz w [OKF](OKF.md).

### Zaufanie i cykl życia (OKF 0.2)

OKF 0.2 dodaje pięć **opcjonalnych** pól najwyższego poziomu, którymi notatka mówi, skąd pochodzi, czy ktoś ją sprawdził i czy nadal jest aktualna. Plainva odczytuje je wszystkie; zapisuje je według stałych reguł (patrz niżej).

| Pole | Kształt | Znaczenie |
|---|---|---|
| `generated` | obiekt `{ by, at }` | Kto wygenerował notatkę i kiedy. `at` to moment w formacie ISO 8601 w UTC (`2026-08-21T10:11:12Z`). |
| `verified` | lista `{ by, at }` | Kto sprawdził notatkę. Lista, ponieważ każda weryfikacja jest dopisywana — historia sprawdzeń zostaje; liczy się najnowszy wpis. |
| `sources` | lista `{ resource, id?, title?, … }` | Z czego powstała notatka. `resource` to identyfikator (URL, `mid:<Message-ID>` e-maila, ścieżka pliku); dalsze klucze są dozwolone. |
| `stale_after` | data (`2026-12-31`) lub moment | Od kiedy treść liczy się jako nieaktualna. Czysta informacja — Plainva pokazuje podpowiedź i niczego nie zmienia. |
| `status` | `draft` \| `stable` \| `deprecated` | Stan cyklu życia. Dokładnie te trzy wartości; `draft` i `deprecated` pojawiają się jako odznaka, `stable` pozostaje ciche. |

**Aktorzy** (`by` w `generated` i `verified`) stosują konwencję: osoba to `human:<imię>`, program to `<producent>/<wersja>`. Plainva zapisuje `plainva-import/<wersja>`, `plainva-mail-capture/<wersja>`, `plainva-task-sync/<wersja>`, a dla AI `plainva-ai/<model>` — a przy sprawdzeniu `human:<Twoje imię>`. Gdy notatkę tworzy inny autor, stoi tam jego identyfikator na tym urządzeniu: `mcp:<klient>` dla programu przez serwer MCP Plainva, `acp:<agent>` dla zewnętrznego agenta, `script:<nazwa>` dla skryptu.

Przykład zaimportowanej, później sprawdzonej notatki:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Reguły zapisu — kto ustawia co:**

- `generated` i `sources` są zapisywane wyłącznie przez **maszynowe** ścieżki zapisu Plainva: importer (jeden moment na przebieg — raport importu też go niesie), przechwytywanie e-maili (z `sources: [{ resource: “mid:<Message-ID>” }]`, gdy wiadomość ma stabilny Message-ID), synchronizacja zadań (tylko gdy tworzy notatkę — kolejna synchronizacja zostawia znacznik bez zmian), **Zachowaj jako notatkę** przy odpowiedzi AI (z przeczytanymi stronami, notatkami i obrazami jako `sources`) oraz każda notatka i każdy wpis bazy danych, które AI, program przez serwer MCP lub skrypt tworzy jako szkic — niezależnie od tego, czy szkic tworzysz Ty, czy powstaje od razu przez **Zastosuj od razu** (z `sources`, gdy szkic je podaje). Notatka utworzona przez zewnętrznego agenta ma tylko `generated`. Zmiana istniejącej notatki nigdy nie dodaje znacznika.
- `verified` jest zapisywane wyłącznie przez **Oznacz jako sprawdzoną** (komputer: sekcja **Zaufanie i pochodzenie** panelu właściwości; telefon: karta kontekstowa notatki) — i dopisuje, zamiast nadpisywać.
- Edytor nigdy sam nie dotyka żadnego z tych pól, a **istniejące notatki nigdy nie są oznaczane z mocą wsteczną**. Brakujące pole oznacza po prostu: brak stwierdzenia.
- `status` i `stale_after` ustawiasz sam (jako właściwość albo wprost we frontmatter). Wartość spoza `draft`/`stable`/`deprecated` — powiedzmy kolumna `status: Open` w bazie zadań — **nie jest** stanem cyklu życia, tylko zwykłą właściwością; Plainva nie pokazuje dla niej odznaki.
- Narzędzia i skrypty tworzące notatki powinny ustawiać `generated` z własnym aktorem (`<Twoje-narzędzie>/<wersja>`) i przenosić nieznane im pola zaufania bez zmian.

### Serializacja wartości właściwości

Każdy klucz frontmatter to jedna właściwość. Zapisz wartość w natywnej formie YAML odpowiadającej jej typowi:

| Typ właściwości | Forma YAML | Przykład |
|---|---|---|
| Tekst | skalar string | `title: Hello` |
| Liczba | liczba | `priority: 3` |
| Pole wyboru | boolean | `done: true` |
| Data | string daty ISO | `due: 2026-07-20` |
| Data i godzina | string daty i godziny ISO | `at: 2026-07-20T14:30:00` |
| Lista | lista YAML ze stringami | `authors: [Ada, Alan]` |
| Tagi | lista YAML ze stringami | `tags: [project, active]` |
| Wybór / Status | pojedynczy skalar string | `status: Done` |
| Wielokrotny wybór | lista YAML ze stringami | `labels: [urgent, later]` |
| URL / E-mail / Telefon | skalar string | `site: https://example.org` |
| Relacja (pojedyncza) | **string** linku wiki | `project: "[[Project Alpha]]"` |
| Relacja (wielokrotna) | lista YAML ze stringami linków wiki | `related: ["[[A]]", "[[B]]"]` |

„Aktywna” wartość właściwości typu Wybór/Status to po prostu ten zwykły skalar. *Paleta dozwolonych opcji* i ich kolory **nie** znajdują się w notatce — znajdują się w nadrzędnym pliku `.base` (patrz [Opcje i kolory](#opcje-i-kolory)). Dzięki temu notatka pozostaje w 100% Obsidian-natywna.

> Ujmuj wartości linków wiki w cudzysłów (`"[[X]]"`). Nieocudzysłowione `[[X]]` to w YAML sekwencja flow i nie zostanie sparsowane tak, jak zamierzasz.

### Przestrzeń nazw `plainva:` w notatkach

Specyficzne dla Plainva dodatki do notatek są zgrupowane pod jednym kluczem `plainva:`, dzięki czemu inne edytory mogą je ignorować:

| Klucz | Wartość | Znaczenie |
|---|---|---|
| `icon` | grafem emoji lub `lucide:<nazwa-kebab>` | Ikona dokumentu (w stylu Notion) |
| `icon_color` | kolor hex (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tonacja ikony `lucide:` (emoji ją ignorują) |
| `header_color` | kolor hex | Pasek nagłówka na pełną szerokość |
| `tasks` | `false` | Wyklucza pola wyboru tej notatki z [widoku Zadania](Tasks.md) |
| `templateFor` | lista linków wiki do plików `.base` | Przypisuje **szablon** do wymienionych baz danych (istotne tylko dla notatek wewnątrz folderu szablonów) |
| `pim` | mapowanie (patrz niżej) | Kotwica wiążąca notatkę z zewnętrznym wydarzeniem kalendarza, zadaniem lub e-mailem |
| `events` | lista mapowań (patrz niżej) | Wiąże wpis bazy danych z wydarzeniem, jako które został wpisany do kalendarza |
| `ai` | mapa `{cloud, web}`, każde `allow` lub `deny` | Reguła prywatności AI tej notatki (patrz niżej) |

Wszystkie te pola są opcjonalne. Jeśli nie zapisujesz żadnego z nich, pomiń klucz `plainva:` całkowicie. Nieprawidłowe wartości są ignorowane przy odczycie, nigdy traktowane jako błąd.

`pim` to kotwica integracji PIM (patrz [Kalendarz i zewnętrzne zadania](Calendar_and_Tasks.md) i [Przechwytywanie e-maili](Email_Capture.md)). To małe mapowanie zapisywane przez Plainva, gdy notatka odzwierciedla zewnętrzny obiekt: `uid` plus informacja o pochodzeniu, a w zależności od rodzaju `calendar` (notatki ze spotkań), `kind: task` + `list` (zsynchronizowane zadania) lub `kind: email` + `mailbox` (przechwycone e-maile). Narzędzia powinny zachowywać je bez zmian; usunięcie kotwicy jedynie odłącza notatkę od jej zdalnego obiektu (nic nie jest przez to usuwane zdalnie). Przykład:

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**Co opisuje pochodzenie.** Dla zadania liczą się `uid` i `list` — `uid` jest unikalne u JEDNEGO dostawcy, nie u dwóch naraz. `provider` (`google`, `microsoft`, `caldav`) i `identity` (zweryfikowana tożsamość konta, jeśli dostawca ją udostępnia) zawężają to dalej, i oba przetrwają ponowne połączenie. `account` to LOKALNY identyfikator konta: Plainva nadal go zapisuje, aby starsze wersje mogły odczytać kotwicę, ale już go nie porównuje — jest on nadawany na nowo przy każdym połączeniu, i to właśnie dlatego ponownie połączone konto importowało kiedyś swoje zadania po raz drugi. Jeśli sam zapisujesz kotwice, ustaw `uid` i `list`; `provider`/`identity` są zalecane, `account` nie jest potrzebny. `recurring: true` Plainva dopisuje do kotwicy zadania, gdy zobaczy, że dostawca przywraca zadanie (ukończone, a potem ponownie otwarte pod tym samym `uid` z późniejszą datą — albo, gdy sam dostawca podaje, że zadanie się powtarza, jak przypomnienie na iPhonie, po prostu otwarte pod tym samym `uid` z późniejszą datą). Klucz ma charakter czysto informacyjny, nigdy nie jest porównywany i można go usunąć.

**Nazwa pliku nie jest częścią tożsamości.** Odzwierciedlone zadanie nosi nazwę swojego tytułu (`<tytuł>.md`, przy tym samym tytule `<tytuł> 2.md` itd.); przypisanie odbywa się wyłącznie przez kotwicę. Narzędzia mogą zmieniać nazwę pliku i go przenosić, dopóki kotwica pozostaje. Nazwy w postaci `<tytuł> — <16 lub 64 znaki szesnastkowe>.md` pochodzą z wersji Plainva z 12–24 września 2026: znaki to początek skrótu SHA-256 z dostawcy, tożsamości, listy i `uid`. Widok zadań jednorazowo proponuje zmianę ich nazw na tytuły — tylko gdy znaki pasują do kotwicy w tym samym pliku.

`events` zapisuje **Dodaj do kalendarza** (patrz [Kalendarz i zewnętrzne zadania](Calendar_and_Tasks.md)): jedno mapowanie na każde wydarzenie, jako które wpis został wpisany do kalendarza. Przykład:

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` to identyfikator wydarzenia u dostawcy, `account` lokalny identyfikator konta, a `calendar` kalendarz, w którym je utworzono. `dateField` wskazuje właściwość z datą wpisu: gdy wydarzenie zostanie przesunięte, Plainva zapisuje tam nową datę. `start` to data (`YYYY-MM-DD`) lub data z godziną (`YYYY-MM-DD HH:MM`) zapisana tam ostatnio, w czasie lokalnym urządzenia, które ją zapisało. `at` to początek wydarzenia jako moment w UTC, z dokładnością do minuty, dokładnie w postaci `YYYY-MM-DDTHH:MM:00Z`. Plainva zapisuje go tylko dla wydarzenia z godziną, którego początek jest stałym momentem, i nigdy dla wydarzenia całodniowego ani takiego bez własnej strefy czasowej. O przesunięciu decyduje `at`, więc to samo wydarzenie odczytane w innej strefie czasowej nie jest przesunięciem. Plainva bierze `at` tylko z samego wydarzenia, nigdy ze `start`.

Narzędzia powinny zostawiać `at` bez zmian. Wpis bez `at` został zapisany, zanim `at` istniało: Plainva porównuje `start` z godziną wydarzenia i tam, gdzie się zgadzają, uzupełnia `at` z wydarzenia. Wartość, która nie ma dokładnie tej postaci, liczy się jako brak. Wartości w tej postaci, ale zmienionej na inny moment, nie da się odróżnić od prawdziwej: następna synchronizacja uzna ją za przesunięcie i zapisze rzeczywistą datę wydarzenia, `start` i `at`. Zmieniona wartość nigdy nie staje się datą. Ręczna zmiana właściwości daty lub `start` niczego nie zapisuje w wydarzeniu. Jeśli wpis ma `at`, następna synchronizacja zostawia oba, dopóki samo wydarzenie się nie przesunie. Bez `at` (wydarzenie całodniowe, wydarzenie bez własnej strefy czasowej, starszy wpis) Plainva porównuje `start` z godziną wydarzenia i przy rozbieżności zapisuje z powrotem datę wydarzenia. Wpis bez prawidłowego `uid` lub `dateField` jest pomijany. Usunięcie wpisu z `events` tylko odłącza notatkę od jej wydarzenia; u dostawcy nic nie jest usuwane.

`templateFor` to kontrakt pola przypisania szablonu (patrz [Bazy danych (.base)](Databases_Base.md)): na notatce wewnątrz folderu szablonów wymienia bazy danych, w których menu **Wpis** domyślnie pokazuje ten szablon. Wartości to całe linki wiki wraz z rozszerzeniem `.base` — w formie gołej (`"[[Tasks.base]]"` pasuje do pliku o tej nazwie w dowolnym folderze, więc przetrwa samo przeniesienie folderu) albo kwalifikowanej ścieżką (`"[[Projekte/Tasks.base]]"` pasuje dokładnie do tej ścieżki). Plainva zapisuje gołe linki i kwalifikuje je tylko wtedy, gdy istnieją dwa pliki `.base` o tej samej nazwie. Skalar zamiast listy jest tolerowany. Gdy wpis jest tworzony z szablonu, `templateFor` — w odróżnieniu od pozostałych kluczy `plainva:` — **nie** jest kopiowany do nowej notatki.

### Reguła prywatności AI (`plainva.ai` i `.agent/`)

`plainva: { ai: … }` określa, dokąd może trafić treść notatki, gdy w grę wchodzi AI:

- `cloud: deny` — nigdy do odbiorcy AI w chmurze: ani tekst, ani tytuł, nazwa pliku, tekst linku czy streszczenie. Modele lokalne na urządzeniu pozostają dozwolone.
- `web: deny` — nigdy w zadaniu, które korzysta też z internetu.

```yaml
plainva:
  ai:
    cloud: deny
```

Reguły dla całych folderów znajdują się w `.agent/policy.yml`. Wygrywa własna wartość notatki, a w przeciwnym razie najbliższa reguła folderu:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Oprócz `cloud` i `web` folder może mieć `write: direct` — **Zmieniaj bez pytania**: asystent AI może tam od razu zmieniać i tworzyć notatki. `write: ask` cofa to dla podfolderu; bez tego klucza każdy folder pyta. To nie jest reguła prywatności i nie występuje w żadnej notatce.

`true`/`false` są odczytywane jako `allow`/`deny`; każda inna wartość jest pomijana i nigdy niczego nie otwiera. Reszta ukrytego folderu `.agent/` — skille (`skills/<name>/SKILL.md`), pamięć i notatki z rozmów — należy do asystenta Plainva. Plainva stosuje się do nowego lub zmienionego pliku w tym miejscu dopiero wtedy, gdy użytkownik zatwierdzi go na danym urządzeniu; narzędzie powinno więc zapisywać w `.agent/` tylko wtedy, gdy użytkownik dokładnie o to prosi.

### Pamięć asystenta (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Dwa pliki Markdown przechowują to, co asystent powinien wiedzieć o użytkowniku: `.agent/active_memory.md` trafia do każdej nowej rozmowy, `.agent/MEMORY.md` jest przeszukiwany, gdy pytanie tego wymaga. Wpis to element listy najwyższego poziomu (`-`, `*` lub `+`); wcięte wiersze go kontynuują, nagłówki grupują wpisy, a blok YAML na początku pliku i bloki kodu są pomijane. To, co Plainva wie o wpisie, jest zapisane w jednym komentarzu HTML za nim:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — dzień dodania wpisu (`YYYY-MM-DD`).
- `by` — `user` albo `assistant` dla szkicu zaakceptowanego przez użytkownika.
- `source` — tytuł rozmowy, z której pochodzi szkic.
- `deny` — `cloud`, `web` lub oba: odbiorcy, od których wpis jest trzymany z dala, tak jak w notatce.

Narzędzie zapisujące wpis trzyma go w jednym wierszu o długości do 500 znaków i zostawia komentarze innych wpisów bez zmian. Uszkodzony komentarz — niezamknięty, występujący dwa razy albo wymieniający regułę, której Plainva nie zna — sprawia, że wpis nie trafia do żadnego modelu. Wpis bez komentarza nie ma własnej reguły, więc narzędzie nigdy nie może pominąć komentarza wpisu, który przepisuje. To, co asystent ma robić, nie jest tu zapisane: reguły są wierszami `AGENTS.md`.

### Dziennik uczenia się (`.agent/logs/learning.md`)

Do dziennika trafia jeden wiersz za każdą zaakceptowaną propozycję asystenta — nową umiejętność, inne instrukcje dla umiejętności, regułę w `AGENTS.md` — i za każdy powrót do wcześniejszej wersji umiejętności: czas z dokładnością do minuty, co się zmieniło i tytuł rozmowy, z której to pochodzi. Plainva dopisuje wiersze, ale żadnego z nich później nie odczytuje.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

Plik jest listą pod nagłówkiem i można go skrócić albo usunąć. Nie zawiera ani słowa modelu, który przygotował propozycję, i nigdy nie podaje jego nazwy. Po przekroczeniu 100 000 znaków Plainva usuwa najstarsze wiersze listy.

### Linki

- **Link wiki:** `[[Nazwa notatki]]` — rozwiązywany według nazwy notatki w całym vaulcie. Z kotwicą nagłówka: `[[Notatka#Sekcja]]` — kliknięcie otwiera notatkę **przy tym nagłówku**; `[[#Sekcja]]` przeskakuje w bieżącej notatce, a slug w stylu GitHuba (`[[Notatka#cool-header]]`) również jest rozwiązywany. Z odwołaniem do bloku: `[[Notatka#^id]]` dla wiersza kończącego się na `^id`. Z tekstem wyświetlanym: `[[Notatka|pokazywany tekst]]`.
- **Jak rozwiązywany jest cel linku wiki** — tak samo dla kliknięcia, osadzenia, relacji, grafu i linków zwrotnych, na komputerze i na telefonie. W tej kolejności: (1) jawna ścieżka — `/Folder/Notatka` od katalogu głównego vaultu, `./Notatka` lub `../Folder/Notatka` od folderu notatki z linkiem — i nic poza tym dla takiego celu; (2) ścieżka w vaulcie tak, jak została zapisana — plik zapisany dokładnie tak —, potem notatka pod tą ścieżką (`.md`); (3) końcówka ścieżki notatki: sama nazwa pliku albo z folderami przed nią (`Klienci/List` znajduje `Projekty/Klienci/List.md`); (4) plik, który nie jest notatką (`plan.pdf`, `Tasks.base`, `LICENSE`), przez swoją ścieżkę lub jej końcówkę — po notatkach, więc cel bez rozszerzenia oznacza notatkę wszędzie tam, gdzie taka istnieje; (5) `title` z właściwości notatki. Nazwy są porównywane bez rozróżniania wielkich i małych liter, a złożona i rozłożona postać litery liczą się jako ta sama nazwa. Gdy pasuje kilka plików: najpierw pisownia dokładnie taka jak zapisana, potem ścieżka odczytana od folderu notatki z linkiem (dla samej nazwy — notatka obok), potem najkrótsza ścieżka, potem kolejność alfabetyczna. Kroki od 1 do 4 to także sposób, w jaki Obsidian znajduje plik, choć może wybrać inny, gdy kilka ma tę samą nazwę; link przez `title` (krok 5) działa tylko w Plainvie — dlatego listy wyboru Plainvy zapisują nazwę pliku.
- **Link Markdown:** `[tekst](cel)`. Cel jest czytany najpierw od folderu notatki z linkiem — plik zapisany dokładnie tak, potem notatka pod tą ścieżką (`.md`); jeśli tam niczego nie ma, jest rozwiązywany jak cel linku wiki (kroki od 2 do 5 powyżej: ścieżka od katalogu głównego vaultu, końcówka ścieżki, plik, który nie jest notatką, `title`). Jawna ścieżka — `/Folder/Plik`, `./Plik`, `../Folder/Plik` — wskazuje jedno miejsce i nic poza tym nie jest dla niej próbowane. Cel kończący się na `/` wskazuje folder i prowadzi do jego `index.md`. Kodowanie procentowe jest dekodowane (`Mój%20list.md`), nawiasy ostre i tytuł są odczytywane jak w CommonMark (`[x](<Mój list.md> "Tytuł")`), a pierwszy zapisany `#` zaczyna fragment: z `[tekst](#cool-header)` lub `[tekst](inna.md#cool-header)` kliknięcie trafia na nagłówek; `#`, który należy do nazwy pliku, zapisuje się jako `%23`. Linki w każdym z trzech formatów, których używa Obsidian — najkrótsza ścieżka, ścieżka względna, ścieżka bezwzględna w vaulcie — są rozwiązywane w ten sposób; gdy jeden plik leży pod ścieżką od folderu notatki z linkiem, a inny pod tą samą ścieżką od katalogu głównego vaultu, Plainva bierze pierwszy, tak jak robi to czytnik Markdown poza aplikacją. Sama Plainva zapisuje względne, zakodowane procentowo linki Markdown (przeglądy folderów, przygotowane przeglądy). Odpowiedź jest taka sama dla kliknięcia, grafu i linków zwrotnych, na komputerze i na telefonie.
- **Linki zwrotne** są wyprowadzane automatycznie, także z linków wiki we frontmatter (to właśnie sprawia, że relacje pojawiają się jako linki zwrotne).

---

### Zależności (`blockedBy`)

Zwykła właściwość notatki — poza przestrzenią nazw `plainva:` — zgodna z **RFC 9253**, słownictwem, które zapisuje także wtyczka TaskNotes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # link wiki do poprzednika
    reltype: FINISHTOSTART        # słownictwo z RFC 9253
    gap: P1D                      # opcjonalny odstęp, ISO 8601
```

- Zapisuj **tylko jeden kierunek** (następnik wymienia swoich poprzedników). Odwrotność jest wyprowadzana; zapisana para to dwa fakty, które mogą sobie przeczyć.
- `reltype` może mieć wartość `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` lub `STARTTOFINISH`. Plainva **ocenia i rysuje wyłącznie `FINISHTOSTART`**; pozostałe zachowuje bez zmian.
- `gap` to czas trwania w formacie ISO-8601, opcjonalny.
- Nie zapisuj cyklu. Plainva go odrzuca i wskazuje ścieżkę, którą by zamknął.

## Bazy danych (`.base`)

Plik `.base` to YAML. Przechowuje *widok* na notatki — jakie notatki (źródła), jak je pokazywać (widoki), jak filtrować i sortować oraz schemat kolumn. Nie przechowuje **żadnych wartości notatek**. Format jest zgodny z wtyczką Bases w Obsidian.

### Zasady twarde — złamanie jednej sprawia, że Obsidian odrzuca cały plik

- **Tylko te klucze najwyższego poziomu:** `filters`, `formulas`, `properties`, `summaries`, `views`. Nigdy nie dodawaj innego klucza najwyższego poziomu. (Historycznie klucz najwyższego poziomu `columns:` psuł każdy plik — nie wprowadzaj ponownie tego wzorca.)
- **Każdy widok potrzebuje niepustego stringa `name`.**
- **Obiekt `filters` niesie dokładnie jedno z `and` / `or` / `not` na każdym poziomie** — nigdy dwa obok siebie.

Sam Plainva naprawia starsze pliki naruszające dwie ostatnie zasady przy następnym zapisie, ale narzędzie piszące bezpośrednio musi je od razu zastosować poprawnie.

### Identyfikatory właściwości: kiedy używać przedrostka `note.`

To najczęstsza pułapka, więc wprost:

| Gdzie | Forma | Przykład |
|---|---|---|
| Klucze mapy `properties:` | z przedrostkiem | `note.status`, `file.name` |
| Lista `order:` widoku | z przedrostkiem | `[file.name, note.status]` |
| `sort[].property` widoku | z przedrostkiem | `note.due` |
| Wewnątrz wyrażeń **filtra** | **bez przedrostka** | `status == "Done"` |
| Wewnątrz podkluczy `plainva` (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **bez przedrostka** | `groupBy: status` |

Reguła praktyczna: pola strukturalne *zwrócone do Obsidian* używają `note.<key>` (i `file.<x>` dla wbudowanych, jak `file.name`, `file.folder`, `file.mtime`); wszystko wewnątrz **formuły filtra** lub **bloku `plainva`** używa gołego klucza frontmatter.

### Klucze najwyższego poziomu

- **`filters`** — które notatki należą do tej bazy danych. W Plainva ten klucz zawiera wyłącznie **źródła** (folder/tag); warunki właściwości są przechowywane osobno dla każdego widoku, w `views[i].filters`. Patrz [Filtry](#filtry).
- **`properties`** — schemat kolumn, indeksowany według id właściwości. Natywne podklucze Obsidian, jak `displayName` (etykieta nagłówka kolumny), są dozwolone i zachowywane; cała bogatość Plainva znajduje się pod `properties[id].plainva`.
- **`views`** — uporządkowana lista widoków. Każdy potrzebuje `name` i `type`.
- **`formulas`** — funkcja Obsidian. Plainva ich nie tworzy, ale zachowuje bez zmian.

### Mapa podkluczy `plainva:`

Wszystko, co specyficzne dla Plainva, ma nadaną przestrzeń nazw. Trzy miejsca:

**`properties[<note.key>].plainva`** — na kolumnę:

| Klucz | Wartość | Znaczenie |
|---|---|---|
| `input` | jeden z typów wejścia poniżej | Typ pola kolumny |
| `options` | lista obiektów opcji | Kuratorowane wartości dla wybór/status/wielokrotny wybór |
| `relationBase` | ścieżka `.base` względna do vaultu | Docelowa baza danych relacji (patrz [Relacje](#relacje-kontrakt-dwustronny)) |
| `relationLimit` | `one` | Kardynalność: pojedynczy link. Pomiń dla braku ograniczeń. |
| `reverseOf` | `{ base, property }` | Oznacza kolumnę **obliczanej relacji odwrotnej** (bez `input`) |
| `rollup` | `{ through, of, fn, where }` | Oznacza kolumnę **obliczanej agregacji** (bez `input`) — patrz niżej |
| `previousKeys` | lista wcześniejszych gołych kluczy (maks. 8) | Ślad zmiany nazwy: komentarz przypięty do tej kolumny odnajduje ją po zmianie nazwy. Zachowaj; nigdy nie wymyślaj wpisów. |

**`views[i].plainva`** — na widok:

| Klucz | Wartość | Znaczenie |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Rodzaj widoku dostępny tylko w Plainva (patrz niżej) |
| `groupBy` | goły klucz właściwości | Kolumna grupowania tablicy |
| `dateField` | goły klucz właściwości | Data początkowa kalendarza/osi czasu |
| `endField` | goły klucz właściwości | Data końcowa osi czasu |
| `coverImage` | goły klucz właściwości | Właściwość okładki galerii |
| `subItemsProperty` | goły klucz właściwości | Kolumna nadrzędna relacji do samej siebie do zagnieżdżania elementów podrzędnych |
| `widths` | mapa id → px | Szerokości kolumn |
| `dateFormat` | string | Format daty per widok (`default` jest domyślny — pomiń go) |
| `boardColorMode` | `column` | Tablica: zabarwia całą kolumnę kolorem jej grupy (`chip` — tylko etykieta w nagłówku — jest domyślne; pomiń) |
| `boardLaneBy` | goły klucz właściwości | Tory tablicy: druga oś grupowania |
| `boardWipLimits` | mapa wartość grupy → liczba | Tablica: limit pracy w toku na kolumnę |
| `colorBy` | goły klucz właściwości | Paski osi czasu i karty tablicy przyjmują kolor opcji tej właściwości (na tablicy wygrywa własny kolor notatki) |
| `pinboardOrder` | lista ścieżek względnych do vaultu | Ręczna kolejność NIEPRZYPIĘTYCH kart na tablicy korkowej |
| `pinboardPinned` | lista ścieżek względnych do vaultu | Przypięte karty; kolejność na liście odpowiada kolejności w sekcji |
| `pinboardFilterBy` | `tags` lub goły klucz wielokrotnego wyboru | Źródło etykiet paska chipów tablicy korkowej (`tags` jest domyślne — pomiń ten klucz) |

Oprócz bloku `plainva`, widok może nieść natywny obiekt **`views[i].filters`** — **filtry właściwości dla poszczególnych widoków** (ta sama jednokorzeniowa gramatyka `and`/`or`/`not` co `filters` na poziomie pliku). Plainva przechowuje tu reguły filtrów właściwości, po jednym zestawie na widok, dzięki czemu każdy widok filtruje niezależnie; `filters` na poziomie pliku zachowuje wtedy tylko źródła. Obsidian stosuje `views[i].filters` natywnie dla każdego widoku.

**`views[0].plainva`** — klucze dotyczące całego pliku, dozwolone **wyłącznie na pierwszym widoku**:

| Klucz | Wartość | Znaczenie |
|---|---|---|
| `fileIconColor` | kolor hex | Tonacja ikony bazy danych (drzewo/karty/nagłówek) |
| `newItemFolder` | folder względny do vaultu | Gdzie przycisk „Nowy” zapisuje nowe elementy |
| `newItemTemplate` | ścieżka `.md` względna do vaultu | Domyślny szablon nowych elementów |
| `contextFilters` | lista prostych kluczy właściwości | Filtry samoodniesienia („Ta notatka”) — patrz niżej |
| `taskList` | `"<id konta> <id listy>"` | Lista zadań u dostawcy, na której też tworzone są nowe zadania — patrz niżej |

`contextFilters` to odpowiednik filtra „ta strona” z Notion w Plainva. Każdy wpis to klucz właściwości; gdy baza danych jest osadzona w notatce, jej wiersze są ograniczane do tej notatki głównej za pośrednictwem tej właściwości (rozwiązywane przez indeks linków: właściwość relacji, czyli strona właścicielska, lub zwykła właściwość z linkiem wiki dopasowuje wiersze wskazujące na notatkę główną, a obliczana kolumna odwrotna dopasowuje to, na co wskazuje notatka główna). Celowo **nie** jest zapisywany w natywnym `filters`, więc Obsidian go ignoruje i pokazuje wszystkie wiersze; przy samodzielnym otwarciu w Plainva jest on również pomijany (brak notatki głównej) i pokazywane są wszystkie wiersze. Wiele wpisów łączy się logiką AND.

`taskList` wskazuje listę zadań u dostawcy, na której również tworzone jest zadanie **utworzone w Plainva** (Google Tasks, przypomnienia iCloud, Microsoft). Wartość to id konta i id listy rozdzielone **pierwszą** spacją — sam id listy CalDAV może zawierać spacje. Bez tego klucza nowe zadanie pozostaje zwykłą notatką. Jeśli wartość przestanie się rozwiązywać (konto usunięte, lista usunięta), Plainva zachowuje się tak, jakby klucza nie było, zamiast zgadywać inną listę. Obsidian go ignoruje.

### Typy wejścia

`plainva.input` to jeden z:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Obliczana kolumna **odwrotna** **nie ma** `input` — jest identyfikowana wyłącznie przez `reverseOf`.
Kolumna **`rating`** trzyma w pliku zwykłą **liczbę** — `nastroj: 4` — a rysowana jest jako kropki. Sterują tym dwa opcjonalne podklucze:

```yaml
    note.nastroj:
      plainva:
        input: rating
        ratingMax: 5        # od 1 do 10, domyślnie 5
        ratingGlyph: "★"      # jeden znak, domyślnie kropka
```

Sortowanie i filtrowanie działają jak dla `number`. Obsidian nie zna `rating` i pokazuje kolumnę jako liczbę — czym ona jest.

**`file.day`** to pole wirtualne: dzień, który oznacza **nazwa pliku** notatki dziennej, według folderu i formatu sejfu. Nie stoi w **żadnej** notatce, jest wyliczane przy zapytaniu i tylko do odczytu; jedyne miejsce, w którym służy, to `dateField` widoku kalendarza albo osi czasu. Obsidian go nie zna — widok, który go używa, pozostaje tam pusty.

### Agregacja

Kolumna **agregacji** też **nie ma** `input`. Oblicza wartość na podstawie notatek, na które wskazuje kolumna linku TEJ bazy danych:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # kolumna relacji LUB odwrotna tej bazy danych
        of: status             # właściwość powiązanych notatek
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` to jedno z: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` jest pomijane tylko dla `count`. `where` jest dozwolone tylko dla `countWhere` i `percentWhere`, gdzie jest wymagane.
- Pusty operand (`value: ""`) to operator jest-puste, dokładnie jak w filtrach.
- **Wartość nie znajduje się w żadnym pliku.** Nigdy nie zapisuj jej we frontmatter — jest przeliczana przy każdym zapytaniu, a zapisana wartość byłaby błędna już od pierwszej zmiany.
- Niekompletna lub nieznana agregacja jest przy odczycie **pomijana**, a nie traktowana jako błąd: kolumna pozostaje pusta, plik się otwiera.
- Obsidian nie zna tego klucza i pokazuje pustą kolumnę. Plik pozostaje ważny.

### Opcje i kolory

Kolumny Wybór/Status/Wielokrotny wybór mogą nieść kuratorowaną listę opcji. Każda opcja:

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` to **nazwa palety**, nie kolor CSS. Prawidłowe nazwy: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Nieznany kolor przechodzi na kolor wyprowadzony z wartości.

### Typy widoków

`views[i].type` na dysku to natywny typ Obsidian. Widoki dostępne tylko w Plainva są zapisywane jako `type: table` plus wskazówka `plainva.render`, dzięki czemu Obsidian degraduje je do zwykłej tabeli:

| Chcesz | `type` na dysku | `plainva.render` |
|---|---|---|
| Tabela | `table` | — |
| Lista | `list` | — |
| Galeria | `cards` | — |
| Tablica | `table` | `board` |
| Kalendarz | `table` | `calendar` |
| Oś czasu | `table` | `timeline` |

### Filtry

`filters` wybiera, które notatki znajdują się w bazie danych, i zawęża je.

**Warunki źródła** decydują o przynależności:

- Folder: `file.folder == "Path/To/Folder"` (względny do vaultu; folder główny to `""`).
- Tag: `file.hasTag("project")` (bez wiodącego `#`).

Wiele źródeł to po prostu wiele wpisów. Brak `filters` w ogóle = każda notatka w vaulcie.

**Gdzie znajdują się warunki właściwości:** na poziomie pliku `filters` obowiązuje dla każdego widoku. Plainva zamiast tego przechowuje reguły filtrów właściwości **dla każdego widoku osobno** w `views[i].filters` (ta sama jednokorzeniowa struktura) i zachowuje na poziomie pliku tylko źródła, dzięki czemu każdy widok może filtrować niezależnie. Oba warianty są zgodne z formatem Obsidian; narzędzie może zapisać dowolny z nich. Starszy plik z warunkami właściwości na poziomie pliku nadal działa — Plainva rozdziela je do poszczególnych widoków przy najbliższym zapisie.

**Warunki właściwości** używają gołych nazw właściwości i tych operatorów:

| Operator | Wyrażenie |
|---|---|
| jest równe | `status == "Done"` |
| nie jest równe | `status != "Done"` |
| zawiera | `contains(labels, "urgent")` |
| nie zawiera | `!contains(labels, "urgent")` |
| większe / mniejsze | `priority > "2"`, `priority < "5"` |
| co najmniej / co najwyżej | `priority >= "2"`, `priority <= "5"` |
| jest puste | `status == ""` |
| nie jest puste | `status != ""` |

**Struktura (jednokorzeniowa!):** jedno z `and` / `or` / `not`, którego wpisy są stringami warunków — lub jeden poziom zagnieżdżonych obiektów grup `{and:[...]}` / `{or:[...]}` (grupy w stylu Notion). Przykład łączący źródło, warunek i grupę OR:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Kompletna, opisana `.base`

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # source: notes in the Projects folder
properties:
  note.status:                             # column id is note.-prefixed
    displayName: Status                    # optional Obsidian column label
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # first view: also carries file-wide keys
    name: All projects                     # every view needs a name
    order: [file.name, note.status]        # order uses note.-prefixed ids
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # a board is a native table + render hint
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy uses the BARE key
```

---

## Relacje (kontrakt dwustronny)

Relacja łączy notatki ze sobą. To najbardziej podatna na błędy rzecz do napisania ręcznie, ponieważ obejmuje **trzy** miejsca. Utrzymaj wszystkie trzy spójne.

1. **Wartość znajduje się we frontmatter notatki źródłowej**, jako link wiki (lub ich lista):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **Źródłowa `.base` deklaruje kolumnę relacji** (`relationBase` = docelowa baza danych; `relationLimit: one` dla pojedynczego linku):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **Docelowa `.base` może pokazać relację odwrotną** za pomocą kolumny **obliczanej**. Jej wartości **nie są** nigdzie przechowywane — są wyprowadzane z linków notatek źródłowych:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Przykład krok po kroku: Zadania ↔ Projekty

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Wynik: w `Projects.base` obliczana kolumna `tasks` dla **Project Alpha** wymienia „Write proposal”, ponieważ pole `project` tego zadania linkuje z powrotem do niej. Zauważ, że `Project Alpha.md` **nie ma** klucza `tasks:` — strona odwrotna jest obliczana, nigdy przechowywana.

### Czego NIE robić w relacjach

- **Nie zapisuj wartości odwrotnych w notatkach.** Kolumna `reverseOf` jest obliczana. Zapisanie klucza `tasks:` w `Project Alpha.md` jest błędne i nie przetrwa cyklu odczytu/zapisu.
- **Zadbaj, aby cele linków się rozwiązywały.** `"[[Project Alpha]]"` musi pasować do istniejącej nazwy notatki, w przeciwnym razie link pokazuje się jako uszkodzony.
- **Utrzymuj ścieżki względne do vaultu** z ukośnikami do przodu i bez wiodącego `./` (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` to goły klucz źródłowy** (`project`), nie `note.project`.

### Relacje do samej siebie i elementy podrzędne

Dla relacji, której celem jest ta sama baza danych, skieruj `relationBase` na tę samą `.base`. Aby zagnieździć dzieci pod rodzicami w widoku tabeli, ustaw `views[i].plainva.subItemsProperty` na goły klucz relacji nadrzędnej. Cykle są obsługiwane; przy wyłączonych elementach podrzędnych wiersze pozostają płaskie, a wartości są zachowane.

---

## `index.md` (spis treści folderu)

`index.md` to zarezerwowana nazwa dla spisu treści folderu.

- **Tylko główna `index.md` może nieść frontmatter**, i tylko `okf_version` — wersję konwencji, którą przestrzega vault (obecnie `"0.2"`; oznacza to vault jako aktywny w OKF). Vault, który wciąż deklaruje `"0.1"`, jest podnoszony w **Ustawienia → Vault → Konserwacja → Format OKF → Wersja pakietu → Podnieś…**; w tym samym kroku można usunąć przestarzałe pole `okf_version` z notatek. `index.md` poza folderem głównym musi być **wolna od frontmatter** — frontmatter tam jest naruszeniem nazwy zarezerwowanej.
- **Zarządzana** przez Plainva `index.md` kończy się znacznikiem `<!-- plainva:index generated -->` (komentarz HTML, niewidoczny w trybie czytania). Jego obecność oznacza, że Plainva automatycznie utrzymuje plik aktualny. Jeśli edytujesz taki plik ręcznie, albo zachowaj znacznik (i utrzymaj wygenerowany kształt), albo usuń go świadomie, aby na stałe przejąć plik.
- Generowane listingi to sekcje linków w formie `* [Tytuł](względny/url) - opis`.

Jeśli generujesz przegląd folderu ręcznie, bezpiecznym wyborem jest **nie** dodawać znacznika — wtedy Plainva nigdy go nie nadpisze.

---

### Widoki grafu (`plainva.render: "graph"`)

Widok grafu jest przechowywany tak jak każdy niekative widok: `type: table` plus wskazówka render. Jego opcje żyją w TEJ SAMEJ przestrzeni nazw `views[i].plainva`:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # klucze właściwości relacji rysowane jako krawędzie
      graphColorBy: status         # właściwość wybór/status -> kolor węzła
      graphSizeBy: prio            # właściwość liczbowa -> rozmiar węzła
      graphShowExternal: true      # dołącz cele relacji spoza widoku
      graphShowIncoming: true      # relacje z INNYCH baz danych, które tu wskazują (np. zadania projektu)
```

Wszystkie klucze opcji grafu są opcjonalne; pomiń je całkowicie, gdy nieustawione. Obsidian renderuje ten sam plik jako zwykłą tabelę i nie może zgłosić błędu.

Widok **Tablica** (`plainva.render: "board"`) może dodatkowo nieść `views[i].plainva.boardColumnOrder` — listę kluczy kolumn grupujących (`__UNGROUPED__` oznacza kolumnę bez wartości), która zapamiętuje ręczną kolejność kolumn. Tablice Wybór/Status zamiast tego zmieniają kolejność `options` właściwości. Pomiń klucz, gdy nieustawiony.

### Widok tablicy korkowej (`plainva.render: "pinboard"`)

Tablica korkowa jest przechowywana tak jak każdy nienatywny widok: `type: table` plus wskazówka render. Jej klucze znajdują się w tej samej przestrzeni nazw `views[i].plainva`:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # ręczna kolejność nieprzypiętych kart
        - "Notes/Groceries.md"
      pinboardPinned:                 # przypięte; kolejność listy = kolejność sekcji
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # źródło etykiet paska chipów; pomiń = tags
```

Zasady: przypięte ścieżki nie powtarzają się w `pinboardOrder`. Karty spoza obu list renderują się na górze, od najnowszych (czas utworzenia). Wpisy, których plik już nie istnieje lub opuścił zestaw źródłowy, są ignorowane i usuwane przy najbliższym zapisie. Gdy notatka zostanie przemianowana lub przeniesiona, Plainva automatycznie przekierowuje ścieżki na obu listach; narzędzia zewnętrzne muszą robić to samo. Obsidian ignoruje te klucze i pokazuje widok jako tabelę.

## Nie dotykaj i bezpieczeństwo

- **`.plainva/`** przechowuje kopie zapasowe i stan wewnętrzny. Nigdy nie czytaj z niego logiki programu ani do niego nie zapisuj.
- **`.agent/`** zawiera reguły AI, skille i pamięć Plainva. Zmieniaj go tylko wtedy, gdy użytkownik dokładnie o to prosi, i przestrzegaj `cloud: deny` oraz `web: deny` (patrz reguła prywatności AI wyżej).
- **Nieznane klucze są święte.** Gdy przepisujesz `.base` lub notatkę, przenieś każdy klucz, którego nie zamierzałeś zmienić, bez zmian. Sam Plainva zachowuje nieznane klucze `.base` przez wewnętrzną surową kopię; zewnętrzny program piszący powinien robić to samo (sparsuj → zmień tylko to, co zamierzasz → zserializuj).
- **Wartości zmieniają się w notatce, nie w `.base`.** Aby ustawić komórkę, edytuj frontmatter notatki. `.base` decyduje tylko o tym, które notatki i kolumny są pokazywane.
- **Nie dodawaj kluczy najwyższego poziomu `.base`** poza `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Kodowanie:** UTF-8. Nowe pliki: zakończenia linii LF, bez BOM. Notatka lub plik tekstowy, który ma już zakończenia linii CRLF albo BOM, zachowuje je — Plainva ich nie zmienia i narzędzie też nie powinno. Jedynym wyjątkiem jest `.base`: Plainva zapisuje go na nowo, z LF i bez BOM, za każdym razem, gdy zmienia się jego konfiguracja. Sam znak powrotu karetki (CR) jako zakończenie linii (stare pliki z Maca) jest odczytywany, ale nie jest zachowywany: przy pierwszej zmianie takiego pliku Plainva zapisuje go z LF.

## Zobacz też

- [Notatki i Markdown](Notes_and_Markdown.md) — ten sam materiał z perspektywy pisania ręcznego w aplikacji
- [Bazy danych (.base)](Databases_Base.md) — bazy danych wyjaśnione dla codziennego użytku
- [OKF](OKF.md) — `type`, wersja pakietu, pola zaufania OKF 0.2, index.md i konwersja vaultu

## Pasek koloru / Ikona / Tagi · cała notatka

Filtruj według paska koloru, ikony, tagów całej notatki lub właściwości etykiet wybranej dla tablicy. Tagi pasują dokładnie: #work nie pasuje do #workshop ani #work/child. Tekst i frontmatter są łączone. Wartości są dostępne z całego źródła także bez wyników; nieznane nazwy ikon zostają zachowane.

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `nie zawiera`: `!file.tags.contains("#work")`
- `jest puste`: `file.tags.isEmpty()`
- `nie jest puste`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Właściwości zadania: godzina, priorytet, przypomnienie, stany

- **Godzina terminu.** Właściwość terminu zadania — kolumna daty w bazie danych, `termin` w polskim vaulcie — może nosić godzinę: `termin: 2026-09-21T14:00`. Plainva odczytuje godzinę niezależnie od typu kolumny; sam dzień (`2026-09-21`) i północ (`T00:00`) oznaczają oba „brak godziny”. Baza zadań utworzona przez Plainvę typuje tę kolumnę jako data i godzina; starsza zachowuje zwykłą kolumnę daty, dopóki nie przyjmiesz jednorazowej propozycji przełączenia. W stronę Google, Microsoft i CalDAV zadanie nadal podróżuje tylko ze swoim dniem.
- **Priorytet.** Kolumna wyboru, której nazwa w jednym z dziesięciu języków Plainvy oznacza „priorytet” (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). Ranga to pozycja opcji: pierwsza = wysoki, druga = średni, trzecia = niski; pusta = brak. Treść opcji zależy od Ciebie.
- **Wyjątek przypomnienia.** `remind: off` wycisza przypomnienie jednego zadania; `remind: 30` przypomina 30 minut przed jego godziną (ma sens tylko dla zadania z godziną). Bez tej właściwości obowiązują ustawienia.
- **Stany pola wyboru.** `- [ ]` otwarte, `- [x]` ukończone, `- [/]` w toku, `- [-]` anulowane. W toku liczy się jako otwarte, anulowane jako zamknięte; anulowane podzadanie opuszcza licznik `file.tasks`. Plainva zapisuje `[/]` i `[-]` tylko wtedy, gdy wybierzesz **Ustaw stan**.
- **Znaczniki priorytetu na polu wyboru.** Odczyt: 🔺 ⏫ (wysoki), 🔼 (średni), 🔽 ⏬ (niski). Zapis: ⏫, 🔼 lub 🔽, umieszczony przed pierwszym polem z datą.

<!-- journal-2026-09-20 -->
## Wpisy dziennika

- **Gdzie.** Pod nagłówkiem notatki dziennej, którego tekst jest nagłówkiem dziennika vaulta (ustawienie **Nagłówek dziennika**, domyślnie `Journal`); poziom nagłówka (`#` do `######`) nie ma znaczenia. Sekcja kończy się na następnym nagłówku najwyższego poziomu notatki. Wiersze wewnątrz bloków kodu i komentarzy HTML nie są wpisami.
- **Forma zapisu.** `- HH:mm Tekst` — 24-godzinny czas lokalny urządzenia, jedna spacja, potem tekst. Kolejne wiersze tego samego wpisu to wiersze kontynuacji, wcięte do tekstu. Wpis zadania niesie pole wyboru przed godziną: `- [ ] HH:mm Tekst`.
- **Odczytywane również.** `HH:mm:ss`, jednocyfrowa godzina (`9:05`), znaczniki `*` i `+`, każdy stan pola wyboru (`[ ]`, `[x]`, `[/]`, `[-]`) oraz listy z pustymi liniami między wpisami. Wiersz listy bez godziny nie jest wpisem i pozostaje nietknięty.
- **Kolejność.** Nowe wpisy są dopisywane na końcu sekcji, przed końcowymi pustymi liniami; lista zachowuje znacznik i odstępy, których notatka już używa. Brakujący nagłówek jest dodawany ze skonfigurowanym tekstem jako `## Journal` na końcu notatki, w odstępie jednej pustej linii. Żaden istniejący wiersz nie jest przeformatowywany; zakończenia linii (LF lub CRLF) i frontmatter pozostają takie, jakie są.
- **Scalanie.** Gdy dwa urządzenia dopisały do tej samej sekcji, synchronizacja jednoczy wpisy według godziny — całe wpisy, nigdy pojedyncze wiersze; identyczne wiersze raz, przy równych godzinach najpierw lokalny. Dotyczy to też sytuacji, gdy oba urządzenia utworzyły notatkę. Każda inna różnica jest konfliktem jak dotychczas.
- **Ustawienie.** `journalHeading` jest częścią profilu ustawień vaulta, obok folderu i formatu notatek dziennych, dzięki czemu każde urządzenie odczytuje ten sam nagłówek.
