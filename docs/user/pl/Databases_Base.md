# Bazy danych (.base)

Stan na: 2026-12-29

Dzięki plikom `.base` zamieniasz notatki w bazy danych: tabele, tablice, kalendarze — z filtrami, typowanymi właściwościami i relacjami między bazami danych. Koncepcja przypomina bazy danych Notion, z jedną decydującą różnicą: **dane nie znajdują się w bazie danych, lecz w Twoich notatkach.**

> **Wskazówka:** Jeśli utworzysz nowy vault z szablonu **PARA**, **GTD**, **Zettelkasten** lub **Journal** (patrz [Pierwsze kroki](Getting_Started.md)), pasujące bazy danych są już przygotowane i powiązane ze sobą — to dobry punkt wyjścia, aby zobaczyć, jak wszystko do siebie pasuje.

## Koncepcja podstawowa

Plik `.base` przechowuje wyłącznie *widok* na Twoje notatki: jakie źródła (foldery, tagi), jakie widoki, jakie filtry i kolumny. Rzeczywiste wartości znajdują się we frontmatter poszczególnych notatek Markdown — każdy wiersz tabeli *jest* notatką.

Konkretnie oznacza to:

- Edytujesz komórkę w tabeli, a Plainva zapisuje wartość we frontmatter notatki.
- Usuwasz plik `.base` i tracisz tylko widok — wszystkie dane pozostają w notatkach.
- Te same notatki mogą pojawiać się jednocześnie w dowolnej liczbie baz danych.

Format pliku jest zgodny z formatem Bases Obsidian (szczegóły na końcu strony).

## Tworzenie bazy danych

- **Drzewo plików**: kliknij prawym przyciskiem → **Nowa baza danych (.base)** — lub przez przycisk **Nowy** paska bocznego (**Nowa baza danych (.base)**).
- Kreator **Nowa baza danych** pyta o dwie rzeczy: **źródło danych** (co najmniej jeden **folder** lub jeden **tag**; łączenie ich zawęża wynik — licznik na żywo pokazuje, ile notatek pasuje) oraz kolumny (właściwości znalezione w pasujących notatkach, gotowe do przejęcia). Następnie **Utwórz bazę danych**.
- **Wewnątrz notatki**: polecenie slash **Osadź bazę danych** (pokaż istniejącą `.base` inline) lub **Utwórz osadzoną bazę danych** (utwórz nową `.base` w folderze i osadź ją).

Każda baza danych może mieć własną ikonę z **kolorem ikony bazy danych** — widoczną w drzewie plików, kartach i nagłówku.

Baza danych może też służyć jako **Domyślna baza zadań** vaultu (**Ustawienia → Vault → Notatki i archiwizacja**): [widok Zadania](Tasks.md) pokazuje wtedy jej wpisy jako osobną sekcję i może przenosić do niej pola wyboru z notatek.

## Widoki

Baza danych może mieć dowolną liczbę widoków; każdy ma **typ widoku**:

| Widok | Do czego służy |
|---|---|
| **Tabela** | Klasyczna siatka, sortowalna, z edycją inline i opcjonalnymi elementami podrzędnymi |
| **Lista** | Jeden blok na wpis: tytuł, a pod nim każda widoczna kolumna z etykietą i wartością, z zawijaniem, na komputerze i na telefonie. Na telefonie brakuje jeszcze właściwości pliku, takich jak rozmiar i data modyfikacji. |
| **Galeria** | Karty z opcjonalną **okładką** |
| **Tablica** | Kolumny kanban zgrupowane według właściwości (**Grupuj według**) — przeciąganie kart między kolumnami zmienia wartość; przeciągnięcie **nagłówka kolumny** zmienia kolejność kolumn |
| **Kalendarz** | Wpisy według **pola daty** w widoku **Miesiąc**, **Tydzień** lub **Dzień**, przeciągalne |
| **Oś czasu** | Oś czasu z **datą początkową** i opcjonalną **datą końcową** |
| **Tablica korkowa** | Tablica karteczek samoprzylepnych w stylu Google Keep — karty pokazują wyrenderowaną treść notatki (osobna sekcja poniżej) |

**Dodaj widok** tworzy kolejne; **Opcje widoku** oferują **Zmień nazwę**, **Duplikuj**, **Usuń** oraz zmianę kolejności przez przeciąganie. Plainva zapamiętuje ostatnio aktywny widok dla każdego pliku. Kalendarz i Oś czasu wymagają pola daty (**Tylko data** lub **Data i godzina** jako **Format**); wpisy pokazują pola włączone w **Właściwościach**.

## Konfiguracja: karty dla widoku, kolumn, filtra, sortowania, źródła danych

Przycisk **Konfiguruj** (w prawym górnym rogu) otwiera panel **obok** aktywnego widoku, dzięki czemu każda zmiana od razu widać w tabeli lub na tablicy. **Karty** u góry pozwalają wybrać jeden obszar — zawsze widoczny jest tylko jeden, zamiast długiej listy. Mały znacznik pokazuje przy każdym obszarze, czy jest to **Ten widok**, czy **Cała baza**:

- **Widok** — **typ widoku** jako wybór kafelków z ikonami (Tabela, Lista, Karta, Tablica, Galeria, Kalendarz, Oś czasu, Tablica korkowa) wraz z opcjami właściwymi dla danego typu: grupowanie i kolor kolumn tablicy, pole daty dla kalendarza/osi czasu, okładka galerii, elementy podrzędne, format daty. Te selektory pokazują wyłącznie właściwości **pasującego typu**: **pole daty** tylko właściwości dat, **Grupuj według** tylko właściwości Wybór/Status/Wielokrotny wybór/Relacja, **okładka** tylko właściwości Tekst/URL. Dla typu widoku **Graf** karta **Właściwości** jest wyłączona — graf nie pokazuje żadnych kolumn właściwości (kolor, rozmiar i krawędzie ustawia się we własnym pasku narzędzi).
- **Kolumny** — właściwości widoku, podzielone na **Widoczne** i **Ukryte**. Kliknij ikonę oka, aby pokazać lub ukryć kolumnę; przeciągnij uchwyt, aby zmienić kolejność. Każdy wiersz pokazuje odznakę typu pola, ikona koła zębatego otwiera edytor kolumny, **Nowa właściwość** dodaje kolejną.
- **Filtr** — każda reguła wyświetla się jako czytelne zdanie w formie **chipu** (np. „Status nie jest Ukończone”); kliknięcie rozwija edytor (właściwość, operator, wartość). Operatory dostosowują się do typu pola: **jest** / **nie jest** / **zawiera** / **nie zawiera** / **jest puste** / **nie jest puste**, dla liczb **większe niż** / **mniejsze niż** / **co najmniej** / **co najwyżej**, dla dat **po** / **przed** / **od** / **do**. **Logika** na górze decyduje, czy muszą pasować **Wszystkie** warunki (AND), czy **Dowolny** (OR). **Dodaj grupę** buduje grupy filtrów w stylu Notion: ramkę z własną logiką AND/OR wewnątrz logiki głównej. Głęboko zagnieżdżone filtry z Obsidian pojawiają się jako **Filtr złożony (bez możliwości edycji)** — są zachowywane i stosowane. Filtry są zapisywane **osobno dla każdego widoku**; wszystko znajduje się w pliku `.base`, a nie w osobnym magazynie danych.
- **Sortowanie** — wiele reguł sortowania (**Rosnąco**/**Malejąco**); priorytet zmieniasz przez przeciąganie.
- **Źródło danych** — źródła folderów i tagów bazy danych (można też wybrać **Folder główny**). Brak źródła = wszystkie pliki. Dotyczy całej bazy danych, nie tylko aktywnego widoku.

Na telefonie **Konfiguruj** otwiera te same obszary jako listę; dotknięcie jednego z nich wchodzi w odpowiedni obszar szczegółów, a strzałka wstecz z niego wychodzi.

## Właściwości i typy pól

Kliknięcie nagłówka kolumny otwiera edytor właściwości (**Właściwość: X**):

- **Nazwa** — zmiana nazwy wpływa na notatki: po zapisaniu właściwość jest zmieniana we frontmatter każdej pasującej notatki (z potwierdzeniem i wskaźnikiem postępu). Plainva najpierw sprawdza każdą notatkę: jeśli któraś nie może przyjąć nowej nazwy — ma już właściwość o tej nazwie albo bloku na jej początku nie da się odczytać jako właściwości — nic nie zostaje zmienione, a komunikat wskazuje te notatki.
- **Typ pola** — Tekst, Liczba, Ocena, Pole wyboru, Data, Data i godzina, Lista, Tagi, Wybór, Status, Wielokrotny wybór, URL, E-mail, Telefon, Relacja (to samo pogrupowane menu typów co w panelu **Właściwości** notatek). Właściwość typu URL, e-mail lub telefon otwiera tylko linki internetowe, e-mailowe i telefoniczne ([Notatki i Markdown](Notes_and_Markdown.md), „Linki na zewnątrz”). Gdy kolumna zmienia się między **Data** a **Data i godzina**, Plainva przepisuje wartości w notatkach: dzień otrzymuje 12:00, a zanim godziny przepadną, Plainva pyta — w edytorze kolumny, w polu **Format** widoku kalendarza lub osi czasu i na telefonie.
  **Ocena** to liczba rysowana jako kropki (pięć, jeśli kolumna nie mówi inaczej). W pliku stoi `nastroj: 4` — zwykła liczba, którą przeczyta też Obsidian i każdy arkusz; sortowanie i filtrowanie działają jak dla liczby. Naciskasz kropkę, która ma się liczyć; naciśnięcie bieżącej wartości ją kasuje.
- **Dzień z nazwy pliku** (`file.day`) — kalendarze i osie czasu mogą umieszczać notatki dzienne według ich **nazwy pliku**, bez zapisywania daty także we frontmatterze. Pole pojawia się w wyborze pola daty, gdy tylko sejf nazywa notatki dzienne (folder i format w **Ustawienia → Twój sejf → Notatki dzienne i dziennik**); jest wyliczane z nazwy, nie stoi w żadnej notatce i nie da się go edytować — karty umieszczonej w ten sposób nie przeciągniesz też na inny dzień (to zmieniłoby nazwę pliku). Obsidian nie zna tego pola: widok, który go używa, pozostaje tam pusty.
- **Opcje** (dla Wybór/Status/Wielokrotny wybór) — stałe wartości z **kolorem** i, dla **Status**, **grupą**/etapem (np. do zrobienia → w toku → gotowe); zmiana kolejności przez przeciąganie. Po otwarciu edytora kolumny lista opcji jest już wypełniona wartościami używanymi w bazie danych, dzięki czemu możesz nadać każdej z nich kolor bez konieczności wpisywania jej od nowa.
- **Usuń właściwość** — usuwa kolumnę, schemat, filtry i reguły sortowania z bazy danych. Checkbox **Usuń również z frontmatter notatek** (domyślnie włączony) dodatkowo czyści notatki źródłowe. Notatka, której nie da się zmienić, zachowuje właściwość; jeden komunikat podaje liczbę notatek zmienionych i tych, których nie udało się zmienić. Notatka, której już nie ma, gdy przychodzi jej kolej, liczy się jako pominięta, a nie jako nieudana — także przy zmianie nazwy.

Uwagi dotyczące zachowania:

- Jeśli właściwości brakuje w niektórych notatkach, Plainva oferuje **dodanie jej (pustej) do N plików źródłowych**. Na telefonie arkusz właściwości oferuje to samo w sekcji **Brakujące wartości**. W **Konfiguruj** pole daty kalendarza lub osi czasu oraz grupowanie tablicy oferują opcję **Utwórz nowe pole**: Plainva tworzy właściwość i wpisuje ją (pustą) do pokazanych notatek.
- Dla **Wybór**, **Status**, **Wielokrotny wybór**, **Lista** i **Tagi** przecinek w wartości oddziela wiele wpisów; w typie **Tekst** przecinek pozostaje zwykłym tekstem.
- Pola systemowe OKF `type` i `okf_version` są tu również chronione: nazwa, typ pola i usuwanie są zablokowane, a komórki `okf_version` są tylko do odczytu (kontekst: [OKF](OKF.md)).

## Relacje

Relacje łączą notatki ze sobą — jak w Notion, ale zapisywane jako zupełnie zwykłe `[[linki wiki]]` we frontmatter (widoczne w Obsidian jako klikalne linki właściwości).

- **Tworzenie**: dodaj właściwość typu pola **Relacja**. Opcjonalnie wybierz **docelową bazę danych (.base)** — wtedy wybór podpowiada tylko notatki z tej bazy danych (puste = **dowolna notatka**; **ta baza danych** włącza relacje do samej siebie). **Kardynalność** ogranicza do **dokładnie 1** lub pozwala na **brak ograniczeń**.
- **Ustawianie wartości**: wybór przeszukuje notatki, wyklucza bieżący wpis i może utworzyć cel w locie przez **Utwórz nową notatkę**. Chip „Powiązana notatka nie istnieje” oznacza zerwany link (cel usunięty/zmieniona nazwa poza Plainva).
- **Otwieranie powiązanej notatki**: kliknięcie chipa otwiera jego notatkę; kliknięcie obok chipów otwiera wybór. Na telefonie dotknięcie działa tak samo, w tabeli i na karcie. Wartość w kolumnie typu e-mail lub telefon również otwiera się jednym kliknięciem lub dotknięciem, podobnie adres URL; na komputerze musi on zaczynać się od `http://` lub `https://`.
- **Relacja odwrotna**: opcja **Pokaż w „X”** tworzy w docelowej bazie danych obliczaną kolumnę pokazującą linki w drugą stronę — jest bezpośrednio edytowalna (edycje zapisują się w linkujących notatkach). Usunięcie relacji usuwa też jej kolumnę odwrotną. Na telefonie dotknięcie obok chipów takiej komórki otwiera wybór spośród notatek bazy danych, która tworzy powiązanie; wybór zapisuje link w tej notatce.
- **Elementy podrzędne**: dla relacji do samej siebie można **Włączyć elementy podrzędne** — wpisy z relacją do rodzica pojawiają się w tabeli jako rozwijane pod wpisem nadrzędnym (cykle są obsługiwane; po wyłączeniu lista pozostaje płaska, a wartości są zachowane).
- **Tablica według relacji**: tablice mogą grupować według relacji; przeciąganie kart między kolumnami przepisuje link.
- **Filtrowanie na relacjach**: zawiera / nie zawiera / jest puste / nie jest puste, z wyborem notatki.
- Linki zwrotne też się liczą: linki frontmatter pojawiają się w panelu **Linki zwrotne**, a zmiana nazwy pliku automatycznie aktualizuje linki relacji.

## Agregacje

**Agregacja** oblicza wartość na podstawie notatek, do których wskazuje link — „ile zadań tego projektu jest jeszcze otwartych”, „ile pracy w sumie w to włożono”, „kiedy przypada termin ostatniego z nich”.

- **Tworzenie**: nowa właściwość typu pola **Agregacja**. Wybierasz trzy rzeczy: **link**, przez który ma być liczone (relację lub relację odwrotną tej bazy danych), **właściwość** połączonych notatek oraz **obliczenie**. **Liczba z warunkiem** i **Procent z warunkiem** dodają **warunek** — z tymi samymi operatorami co filtry.
- **Obliczenia**: liczba · liczba z warunkiem · procent z warunkiem · suma · średnia · mediana · najmniejsza i największa wartość · najwcześniejsza i najpóźniejsza data · zaznaczone i niezaznaczone · z wartością i bez wartości · różne wartości.
- **Podgląd**: podczas konfigurowania edytor pokazuje wartości, jakie wynikałyby z tego dla pierwszych wpisów. Przebiegają tą samą ścieżką co gotowa kolumna, więc podgląd nie może pokazać niczego innego niż to, co pokaże tabela.
- **Wartość nigdy nie jest zapisywana.** Jest obliczana na nowo za każdym razem, gdy jest wyświetlana — tak jak relacja odwrotna. Żadna notatka nie zawiera „12 otwartych zadań”, więc żadna synchronizacja nie może wlec za sobą nieaktualnej liczby, a żadne urządzenie nie może twierdzić czegoś innego. Komórka jest więc **nieedytowalna**: to, co chcesz zmienić, zmieniasz w połączonych notatkach.
- **Nic do zmierzenia nie oznacza zera**: suma bez ani jednej wartości liczbowej pozostaje pusta, zamiast wskazywać 0. **Liczba**, przeciwnie, liczy notatki — projekt bez zadań ma uczciwie 0.
- **W Obsidian** kolumna pozostaje pusta: Obsidian nie zna agregacji i pokazuje bazę danych jako tabelę bez tych wartości. Plik pozostaje prawidłowy, nic nie ginie.
- **Ograniczenie**: agregacja nie liczy na podstawie innej agregacji. Jeśli wybrany link wskazuje na obliczoną kolumnę, nowa kolumna pozostaje pusta.

## Podsumowanie

Pod kolumną tabeli może stać wiersz, który ją podsumowuje — **Suma** nakładu pracy, **Najwcześniejsza** data albo liczba wierszy mających w ogóle jakąś wartość.

- **Konfiguruj → Właściwości → Podsumowanie**: Nazwa każdej widocznej właściwości pozostaje nad wyborem. Poniżej wybierz podsumowanie; Brak podsumowania je usuwa. Działa na komputerze i telefonie. Własne formuły zachowują nazwę i treść w pliku; Plainva ich nie oblicza.
- **Obliczenia**: Średnia · Min · Maks · Suma · Rozstęp · Mediana · Odch. std. · Najwcześniejsza · Najpóźniejsza · Zaznaczone · Niezaznaczone · Bez wartości · Z wartością · Różne.
- **Stopka liczy po wierszach, które pokazuje widok** — a nie po całym vaulcie. Filtr zmienia więc też liczbę poniżej.
- **Nic do zmierzenia nie oznacza zera**: kolumna bez choćby jednej użytecznej wartości zostawia swoją stopkę pustą, zamiast wskazywać 0. Kolumna bez własnej stopki pozostaje pusta i nigdy nie pożycza liczby sąsiedniej kolumny.
- **Widoczne w Obsidianie**: stopki kolumn to funkcja samego Obsidiana, a nie dodatek Plainvy. To, co ustawisz tutaj, zobaczysz tam — i odwrotnie. Własne wyrażenia formuł napisane w Obsidianie zostają zachowane w pliku; Plainva po prostu nie pokazuje dla nich żadnej wartości.

## Planowanie projektów: kamienie milowe, zależności, nakład

Widok osi czasu zamienia bazę w plan. Niosą to cztery rzeczy i wszystkie mieszkają w notatkach, a nie w pliku `.base`:

- **Kamień milowy** to wpis z datą i **bez końca**. Oś czasu rysuje go jako romb zamiast paska — moment, nie okres. Nie ma czego włączać: zostaw właściwość końca pustą.
- **Zależności** mówią „to nie może się zacząć, dopóki tamto nie jest skończone". Właściwość nazywa się `blockedBy`, a jej kształt jest zgodny z **RFC 9253** — tym samym słownictwem, które zapisuje już wtyczka TaskNotes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"
    reltype: FINISHTOSTART
    gap: P1D
```

  Zapisywany jest tylko **jeden** kierunek: zapisana para to dwa fakty, które mogą sobie przeczyć. Oceniany i rysowany jest wyłącznie `FINISHTOSTART`; pozostałe typy pozostają w pliku nietknięte. Cykl jest odrzucany przy zapisie, ze wskazaniem ścieżki, którą by zamknął.
- **Konflikt jest zgłaszany, nigdy poprawiany.** Jeśli zadanie zaczyna się przed zakończeniem tego, na które czeka, strzałka robi się czerwona i taka zostaje. Daty są Twoim stwierdzeniem — Plainva mówi tylko, że dwie z nich do siebie nie pasują.
- **Nakład** to zwykła liczba minut we właściwości wedle Twojego wyboru (szablon **Projekt** nazywa ją `effort`). Podsumowanie go sumuje; podsumowanie zlicza go po zadaniach projektu.
- **Czas rzeczywisty** *nie* jest zapisywany. Odczytuje się go z wydarzeń, które zadanie zablokowało, więc pozostaje poprawny, gdy przesuniesz lub wydłużysz wydarzenie. Bez konta kalendarza kolumna pokazuje myślnik zamiast zera: „nie zmierzono" i „zmierzono i było zero" to różne stwierdzenia.

## Do czego należy ta notatka? (kontekst bazy danych)

Gdy otwierasz wpis bazy danych bezpośrednio — z drzewa plików, z wyszukiwania lub przez `[[link]]` — Plainva mówi Ci teraz, czego jest częścią:

- Nad notatką znajduje się **wiersz kontekstu**: bazy danych, do których należy notatka, jako klikalne chipy (kliknięcie otwiera bazę danych), a po nich ścieżka `element nadrzędny / ta notatka`, gdy baza danych korzysta z elementów podrzędnych. Jeśli notatka należy do **kilku** baz danych, pojawiają się wszystkie — wiersz zawija się, zamiast pomijać którąś z nich.
- W prawym pasku bocznym sekcja **Bazy danych** pokazuje to, co o notatce wie tylko baza danych. Każda baza danych, do której notatka należy, ma jeden wiersz z nazwą i widokiem — kliknięcie ją otwiera — oraz pozycję w widoku (**12 / 34**) ze strzałkami do poprzedniego i następnego wpisu. Poniżej stoją pola, które baza danych **oblicza** dla tej notatki i których nie ma w żadnym pliku: agregacje, relacje odwrotne oraz informacje o pliku, takie jak czas ostatniej zmiany. Kolumny, które notatka niesie sama, nie są powtarzane: jeden wiersz je wymienia (**We Właściwościach: …**), a edytujesz je raz, w sekcji **Właściwości**. Notatka należąca do kilku baz danych dostaje osobny blok dla każdej z nich. Poniżej następują **element nadrzędny**, **elementy podrzędne** (rozwijane) oraz wpisy **powiązane** przez relacje — każdy klikalny. Na telefonie to samo znajduje się na karcie **Bazy danych** w arkuszu kontekstowym notatki.
- Pozycja pojawia się tylko wtedy, gdy notatka rzeczywiście **jest** w widoku: przynależność do bazy danych celowo nie zależy od filtrów widoku, więc obie te rzeczy mogą się zasadnie różnić.
- Sekcja **Właściwości** jest miejscem tych wartości: każde pole frontmattera notatki jako jeden wiersz, edytowalne na miejscu.
- Jeśli notatka nie należy do żadnej bazy danych, nie pojawia się ani wiersz, ani sekcja. Nic z tego nie jest zapisywane w notatce: kontekst jest obliczany na nowo przy każdym otwarciu na podstawie plików `.base` i Twoich linków, a sama notatka pozostaje zwykłym Markdownem.

## Tworzenie nowych wpisów

Przycisk **Wpis** w lewym górnym rogu (dawniej **Nowy**; wyraźnie oddzielony od globalnego przycisku **Nowy** paska bocznego) tworzy nowy element:

- Nazwa pliku podąża za wzorem `{nazwa bazy danych}_{numer kolejny}` (spacje zamieniają się na `_`); notatka zaczyna się od pasującego nagłówka i dziedziczy tagowe źródła oraz proste wartości filtrów bazy danych, dzięki czemu od razu pojawia się w widoku. Następnie otwiera się okno podglądu do wypełnienia.
- **Folder zapisu**: nowe elementy trafiają na stałe do wyznaczonego folderu. Jeśli baza danych nie ma źródła folderowego, dialog jednorazowo przeprowadzi Cię przez jego utworzenie; przy kilku źródłach folderowych wybierasz raz. Można to zmienić w każdej chwili przez menu strzałki przy przycisku → **Zmień folder zapisu…**.
- **Szablony**: menu strzałki (**Szablony i folder zapisu**) wyświetla szablony z folderu szablonów Twojego vaultu — użyj jednorazowo, ustaw gwiazdką **Jako domyślny** (wtedy każde kliknięcie **Wpis** dla tej bazy danych go użyje) lub **Utwórz nowy szablon** (nowy szablon zaczyna się od nagłówka `# {{title}}`, dzięki czemu wpisy utworzone na jego podstawie dziedziczą swoją nazwę pliku jako H1). To samo menu oferuje również **Otwórz folder szablonów**, które pokazuje folder szablonów w drzewie plików — szablony to zwykłe notatki, które możesz tam edytować, zmieniać ich nazwy lub usuwać. Bez szablonu domyślnego **Wpis** zaczyna się od szablonu, który **Szablony dla folderów** wskazują dla jego folderu zapisu lub **Szablony dla typów notatek** dla jego typu — jak każda nowa notatka, na komputerze i na telefonie.
- **Szablony dla poszczególnych baz danych**: szablony można przypisywać do baz danych. Domyślnie menu strzałki pokazuje tylko szablony przypisane do tej bazy danych (plus jej szablon domyślny); wszystkie pozostałe są dostępne przez **Pokaż wszystkie szablony (n)**. Przypisujesz bezpośrednio tam — ikona bazy danych przy każdym wierszu nosi napis **Przypisz do tej bazy danych** lub **Usuń przypisanie do tej bazy danych** — albo na samym szablonie: menu **⋮** edytora oferuje **Docelowe bazy danych…**, okno dialogowe z polem wyszukiwania, w którym przypisujesz szablon do dowolnej liczby baz danych. Szablon utworzony z bazy danych przez **Utwórz nowy szablon** od razu jest do niej przypisany. Przypisanie jest zapisywane jako lista `plainva.templateFor` we frontmatter szablonu (patrz [Dokumentacja formatu plików](File_Format_Reference.md)); nigdy nie jest kopiowane do wpisów tworzonych na podstawie szablonu, a gdy plik `.base` lub jego folder zostanie przemianowany albo przeniesiony, przypisania przechodzą automatycznie — na komputerze i na telefonie. Polecenie slash **Wstaw szablon** celowo pozostaje nieprzefiltrowane — wstawia tekst do istniejącej notatki i nie ma kontekstu bazy danych.
- **Listy zadań**: jeśli baza danych jest bazą zadań i masz połączone konto kalendarza/zadań, **Konfiguruj → Źródło danych** pokazuje wiersz **Twórz też nowe zadania w**. Wybierz tam listę, a każde zadanie utworzone w Plainva zostanie utworzone też na tej liście u dostawcy — z **+ Nowe zadanie**, z przeniesionego pola wyboru i z e-maila przechwyconego jako zadanie, tak samo; bez wyboru pozostaje zwykłą notatką, dokładnie jak dotychczas. Wybór należy do bazy danych (zapisany jako `plainva.taskList`, patrz [Dokumentacja formatu plików](File_Format_Reference.md)), a nie do pojedynczego zadania, i wiersz pojawia się tylko wtedy, gdy konto rzeczywiście oferuje listę zadań. Jeśli wybrana lista później zniknie (konto usunięte, lista usunięta), Plainva nie tworzy zadania gdzie indziej — traktuje bazę danych tak, jakby nic nie zostało wybrane. Nowe zadanie zapamiętuje, jakiemu zadaniu u dostawcy odpowiada; bez tej notatki kolejna synchronizacja utworzyłaby drugą notatkę dla tego samego zadania. Jeśli utworzenie u dostawcy się nie powiedzie, notatka pozostaje, a Plainva o tym informuje — notatka jest rezultatem, zadanie u dostawcy zaś dodatkiem.
- **Symbole zastępcze szablonów**: szablony interpolują `{{title}}`, `{{date}}` i `{{time}}`. Kiedy *wstawiasz* szablon do notatki (polecenie slash **Wstaw szablon** / `Mod+Alt+T`), rozwiązywane są jeszcze dwa: `{{cursor}}` oznacza miejsce, w którym po wstawieniu znajdzie się kursor, a `{{prompt:Etykieta}}` prosi Cię o wartość (oznaczoną jako *Etykieta*) i wstawia Twoją odpowiedź. Utworzenie *nowej* notatki z szablonu działa od tego czasu tak samo: Plainva pyta o wszystkie wartości `{{prompt:…}}` naraz i ustawia kursor na `{{cursor}}`, gdy tylko notatka się otworzy. Tylko w tle (synchronizacja zadań, przechwytywanie e-maili) nic się nie pyta — tam odpowiedzi pozostają puste. Pełny wykaz symboli zastępczych zawiera [Notatki i Markdown](Notes_and_Markdown.md).
- **Zmiana nazwy, duplikowanie, usuwanie**: kliknięcie prawym przyciskiem na wpisie oferuje w każdym widoku (tabela, lista, karty, tablica, kalendarz, oś czasu) **Otwórz**, **Otwórz w podziale**, **Zmień nazwę…**, **Duplikuj** i **Usuń…** — usuwanie przechodzi przez znany dialog kaskadowy. Te same akcje są w menu ⋮ okna podglądu, a dwuklik na jego tytule też zmienia nazwę. Jeśli nagłówek wciąż odzwierciedla nazwę pliku (stan świeżego wpisu `{nazwa bazy}_{numer}`), zmienia się razem z nią; nagłówka napisanego przez Ciebie nic nie rusza.

## Tablica korkowa (karteczki samoprzylepne jak w Google Keep)

Typ widoku **Tablica korkowa** pokazuje notatki bazy danych jako karty z ich wyrenderowaną treścią — tablicę pełną karteczek samoprzylepnych. Karty renderują tekst, listy i klikalne pola wyboru (kliknięcie odhacza zadanie bezpośrednio w notatce), obrazy i formatowanie; tabele, formuły i osadzenia pojawiają się jako subtelne symbole zastępcze. Kliknięcie karty otwiera notatkę w oknie podglądu.

- **Nowy wpis**: na tablicy korkowej **Wpis** otwiera okno **Nowy wpis**: pole tytułu i pełny edytor w widoku na żywo — ten sam edytor co w każdej notatce, z podpowiadaniem, wklejanymi obrazami i poleceniami z ukośnikiem. Notatka powstaje w folderze zapisu bazy danych już przy otwarciu okna (ze znacznikiem czasu jako nazwą). **Zapisz** lub Ctrl/Cmd+Enter ją zachowuje: tytuł staje się nazwą pliku i pierwszym nagłówkiem; bez tytułu zostaje nazwa ze znacznikiem czasu. Zamknięcie (X lub Esc) zachowuje wszystko, co napisano — puste okno niczego nie zostawia. **Odrzuć** najpierw pyta i przenosi notatkę z treścią do kosza. Wpis przejmuje aktywne etykiety tablicy i wartości filtrów widoku; pod **Przejęte** usuwasz pojedyncze przed zapisaniem. Jeśli baza danych ma szablon domyślny, wypełnia on tekst (jego pytania pojawiają się najpierw). Stan pusty pustej tablicy i tablica osadzona w notatce otwierają to samo okno.
- **Przypinanie**: przycisk pinezki (w prawym górnym rogu po najechaniu na kartę) przenosi kartę do sekcji **Przypięte**.
- **Układanie**: przeciągnij karty, aby zmienić ich kolejność; kolejność jest zapisywana w pliku `.base` i synchronizowana razem z nim. Karty jeszcze nieuporządkowane (świeżo utworzone lub dodane spoza aplikacji) pojawiają się na górze, od najnowszych. Jeśli w **Konfiguruj** ustawiona jest reguła sortowania, ma ona pierwszeństwo — wtedy przeciąganie jest wyłączone.
- **Etykiety**: pasek chipów nad tablicą filtruje karty — domyślnie według tagów, z możliwością przełączenia na właściwość typu wielokrotny wybór (**Konfiguruj** → **Źródło etykiet**). Wiele chipów filtruje z logiką AND; wybór jest tymczasowy i nigdy nie jest zapisywany do pliku. Etykiety karty edytujesz przez **Etykiety** w menu kontekstowym karty.
- **Kolor**: menu kontekstowe zabarwia kartę. Kolorem jest kolor nagłówka notatki (`plainva.header_color`) — obowiązuje wszędzie tam, gdzie notatka się pojawia, także w nagłówku edytora.
- **Właściwości**: właściwości zaznaczone w **Konfiguruj** → **Właściwości** pojawiają się jako kompaktowe wiersze u dołu każdej karty — wartości dat są zgodne z formatem daty widoku, puste wartości są pomijane.
- **Telefon**: na telefonie dotknięcie otwiera notatkę, przytrzymanie pokazuje akcje (przypnij, etykiety, kolor, usuń), przeciąganie po przytrzymaniu zmienia kolejność. **Wpis** (＋) otwiera stronę **Nowy wpis** z tytułem, edytorem i paskiem formatowania — ta sama notatka co na komputerze; **Gotowe** zapisuje, powrót zachowuje to, co napisano. Bazę danych osadzoną w notatce telefon pokazuje jako wiersze prowadzące do bazy; nowy wpis tworzy się tam. Wskazówka: skieruj bazę danych na folder skrzynki (**Ustawienia** → **Foldery**), a szybkie notatki z ＋ oraz teksty udostępnione z innych aplikacji trafią prosto na tablicę.

Uwaga dotycząca synchronizowanych vaultów: jeśli dwa urządzenia jednocześnie ułożą tablicę, może pojawić się kopia pliku `.base` z rozszerzeniem `.CONFLICT` — dotyczy to tylko układu, nigdy treści notatek; usuń lub scal kopię.

## Codzienne użytkowanie

- **Edycja inline**: pojedyncze kliknięcie w komórkę (lub na wartość karty) czyni ją edytowalną — w każdym widoku. Wartość tekstowa otwiera się w polu, które rośnie i zawija się razem z tekstem, więc długa wartość pozostaje w całości czytelna podczas zmiany. Pozostaje jedną wartością: **Enter** zapisuje, a wklejony podział wiersza staje się spacją.
- **Otwieranie**: kliknięcie tytułu wpisu otwiera notatkę w oknie podglądu — swobodnie pływającym oknie, które można przeciągać za pasek tytułu i którego rozmiar można zmieniać, chwytając za róg. Zachowuje własną historię **Wstecz**/**Do przodu** dla notatek otwieranych w jego wnętrzu, ma przełącznik pokazujący kolumnę **Właściwości** dla wyświetlanej notatki oraz oferuje **Otwórz jako kartę** i **Otwórz w podziale**. `Ctrl`+klik otwiera bezpośrednio w podziale; alternatywnie przeciągnij kartę na strefę upuszczania **Upuść tutaj: otwórz w podziale**. Kolumnę właściwości można poszerzać lub zwężać, przeciągając jej lewą krawędź (co najmniej 232 px); poniżej 280 px etykieta trafia nad wartość, jak w prawym pasku bocznym.
- **Przeciąganie**: podczas przeciągania kart (Tablica, Kalendarz, Oś czasu) karta-widmo podąża za kursorem. W **Tablicy** możesz też przeciągnąć **nagłówek kolumny**, aby zmienić kolejność kolumn — w tablicach **Wybór**/**Status** zmienia to kolejność opcji właściwości (dzięki czemu listy rozwijane wszędzie podążają za tą kolejnością); tablice relacji i wolnego tekstu zapamiętują kolejność dla każdego widoku.
- **Szerokość kolumn**: w tabeli przeciągnij prawą krawędź nagłówka kolumny, aby ją poszerzyć lub zwęzić; Escape przerywa przeciąganie. Szerokość zapisuje się w widoku. Kolumny bez szerokości nadal dopasowują się do swojej zawartości, tabelę szerszą niż okno można przewijać w bok, a w kolumnie z szerokością długa wartość przechodzi do kolejnych wierszy. Kolumna nigdy nie jest węższa niż przyciski w jej nagłówku, znaczniki pola **Ocena**, które klikasz bezpośrednio w komórce, ani strzałka pierwszej kolumny z **Elementy podrzędne**. Gdy edytujesz jedną z jej komórek albo gdy komórka pokazuje **Proponowana wartość** lub swoje **Komentarze**, kolumna poszerza się dla nich, a zapisana szerokość pozostaje taka, jaką wybrałeś. Telefon również pokazuje zapisane szerokości, dokładnie tak, jak je zapisano, aż do 60 px, bo nagłówki jego kolumn nie mają przycisków; szerokość ustawia się tam, dotykając nagłówka kolumny: w sekcji **Szerokość w tym widoku** wybierz **Automatycznie**, **Wąska · 80**, **Średnia · 140** lub **Szeroka · 220**. Szerokość, która nie jest żadną z nich, na przykład przeciągnięta na komputerze, widnieje jako osobny zaznaczony chip, np. **Własna · 173 px**, dopóki nie wybierzesz stopnia; **Automatycznie** usuwa szerokość.
- **Kolor kolumny**: w ustawieniach **Widoku** tablicy opcja **Kolor kolumny** pozwala kolumnie przejąć kolor swojej grupy — albo **Cała kolumna** (cała kolumna zostaje zabarwiona), albo **Tylko etykieta** (tylko etykieta w nagłówku, wartość domyślna). Dotyczy grup Wybór/Status/Wielokrotny wybór.
- **Kolor karty**: karta na tablicy jest zabarwiana własnym kolorem notatki — ustawia go **Kolor** w menu karty; to ten sam kolor, który pokazują nagłówek notatki i jej karta na tablicy korkowej. **Kolor karty według** w ustawieniach **Widoku** barwi pozostałe karty kolorem opcji właściwości typu Wybór/Status/Wielokrotny wybór; własny kolor notatki ma pierwszeństwo.
- **Lista zadań na karcie**: karta, której notatka zawiera linie `- [ ]`, pokazuje pasek postępu z licznikiem; kliknięcie rozwija linie, gdzie możesz je odhaczyć albo dodać podzadanie w polu poniżej (trafia ono za ostatnim polem wyboru notatki). Licznik jest jednocześnie kolumną **Lista zadań**, dostępną w każdym widoku pod **Właściwościami**.
- **Tory**: w **Widoku** (na telefonie: **Konfiguruj**) opcja **Tory według** dodaje drugą oś — jeden wiersz na każdą wartość innej właściwości typu wybór, status lub relacja (priorytet, osoba przypisana…), z tymi samymi kolumnami w każdym wierszu. Przeciągnięcie karty na komórkę zapisuje zarówno właściwość kolumny, jak i toru; strzałka zwija tor, a Plainva zapamiętuje to dla każdego pliku. Na telefonie tory układają się jeden pod drugim, a etykieta toru na karcie przenosi ją do innego toru.
- **Limit WIP**: kliknij licznik w nagłówku kolumny i wpisz maksymalną liczbę kart, jaką kolumna może pomieścić — nagłówek pokaże wtedy `6/5` w kolorze ostrzegawczym, gdy tylko kolumna go przekroczy. Ustawienia **Widoku** (na telefonie: **Konfiguruj**) wymieniają limity wszystkich kolumn; puste pole oznacza brak limitu.
- **Osadzanie**: bazy danych można osadzać w notatkach (polecenie slash **Osadź bazę danych** lub `@` → **Bazy danych**) i obsługiwać je tam w pełni funkcjonalnie.
- **Automatyczny zakres wewnątrz powiązanego elementu**: gdy osadzisz bazę danych wewnątrz pojedynczego elementu *powiązanej* bazy danych, jest ona automatycznie filtrowana do tego elementu — osadź bazę danych zadań w notatce projektu, a zobaczysz tylko zadania tego projektu. Działa to w obu kierunkach (osadź stronę „wiele”, aby zobaczyć wiersze wskazujące na element główny, lub stronę „jeden”, aby zobaczyć, na co wskazuje element główny) oraz dla baz danych z relacjami do samych siebie i hierarchią nadrzędny/elementy podrzędne (osadzenie bazy danych wewnątrz elementu pokazuje zagnieżdżone elementy podrzędne tego elementu). Mały chip **Filtr** w nagłówku osadzonej bazy danych pokazuje, do czego jest ograniczony zakres; użyj go, aby zmienić relację lub wybrać **Pokaż wszystko**. Zakres nigdy nie jest zapisywany w pliku `.base`, dzięki czemu ta sama baza danych pokazuje właściwe wiersze w każdym elemencie, w którym jest osadzona.
- **Nowe wpisy dziedziczą powiązanie**: utworzenie wpisu przyciskiem **Wpis** wewnątrz takiego zakresowego osadzenia automatycznie łączy go z elementem głównym (zadanie utworzone w osadzonej liście zadań projektu od razu należy do tego projektu). W kierunku odwrotnym to element główny zostaje powiązany z nowym wpisem; już przypisana relacja jednowartościowa pozostaje nienaruszona.
- **Jawny filtr „Ta notatka” (jak „ta strona” w Notion)**: zamiast polegać na automatycznym zakresie, możesz uczynić go jawnym i trwałym. W **Konfiguruj → Filtr** dodaj regułę na właściwości relacji i wybierz wartość **Ta notatka**. Baza danych jest wtedy ograniczona do notatki, w której akurat jest osadzona — idealne dla **szablonów**: osadź bazę danych zadań w szablonie projektu, a każdy utworzony na jego podstawie projekt pokazuje własne zadania. Działa to dla dowolnej właściwości typu link wiki, nie tylko wykrytych relacji, a jawny filtr **Ta notatka** ma pierwszeństwo przed automatycznym zakresem. Ten filtr istnieje wyłącznie w Plainva (nie jest zapisywany w `.base` jako zwykły filtr), więc zarówno Obsidian, jak i samodzielne otwarcie pokazują wszystkie wiersze.
- **Komentarze przy komórce**: jeśli właściwość nosi uwagi, jej komórka pokazuje małą kropkę z liczbą otwartych wątków — w widoku **Tabela**, **Tablica** i **Galeria**. Komentarz wisi przy **notatce i jej kluczu właściwości**, nie przy `.base`: ta sama uwaga pojawia się dlatego w każdej bazie danych, która pokazuje tę notatkę, oraz w panelu **Właściwości** samej notatki. **Skomentuj tę właściwość** w menu komórki rozpoczyna nowy wątek. Przy zmianie nazwy kolumny komentarze przenoszą się wraz z nią; po usunięciu właściwości karta pozostaje czytelna i podaje zapisaną wówczas wartość. Więcej w [Bezpieczeństwo i udostępnianie](Security_and_Sharing.md).
- **Proponowane wartości**: gdy asystent AI proponuje wartość dla właściwości wpisu, komórka tego wpisu pokazuje ją podbarwioną, z małą iskierką — obok tego, co komórka mówi teraz, jeśli coś mówi. Kliknij wartość i wybierz **Zastosuj**, **Odrzuć** albo **Pokaż w notatce**; na telefonie dotknij komórki — jej arkusz otworzy się z propozycją na górze. Wiersz nad wpisami mówi, ile wartości zaproponowano w tym widoku; **Zastosuj wszystkie** i **Odrzuć wszystkie** rozstrzygają je naraz. Proponowana wartość jest propozycją przy swojej notatce jak każda inna: nic nie zostaje zapisane, zanim jej nie zastosujesz, każdą wartość rozstrzyga się osobno, a ta, która nie pasuje już do tego, co mówi wpis, zostaje przy swojej notatce. **Kalendarz**, **Oś czasu**, **Tablica korkowa** i **Graf** pokazują wpisy zamiast komórek, więc nie pokazują proponowanych wartości. Więcej w [Asystent AI (Beta)](AI_Assistant.md) i [Komentarze i propozycje](Comments_and_Suggestions.md).
- **Wypełnianie kolumny z pomocą AI**: gdy asystent AI jest włączony, nagłówek kolumny pokazuje iskierkę obok jej ustawień, kiedy na niego wskażesz — **Wypełnij „…” z pomocą AI…**. Ten sam przycisk znajduje się w wierszu kolumny w **Konfiguruj → Właściwości**; na telefonie jest na dole arkusza, który otwiera dotknięcie komórki, oraz w arkuszu samej właściwości. Najpierw okno mówi, co zrobiłby przebieg: ile wpisów nie ma wartości w tej kolumnie — przebieg obejmuje pierwsze 25 — i który model zostanie zapytany. **Zaproponuj wartości** go uruchamia. Asystent czyta notatkę każdego z tych wpisów osobno, jedną notatkę na zapytanie i nic z innej, i proponuje wartość wyłącznie na podstawie tego, co mówi ta notatka; jeśli notatka tego nie mówi, wpis pozostaje pusty. Wiersz nad wpisami pokazuje, jak daleko jest przebieg, a **Zatrzymaj** go kończy — to, co zaproponowano do tej pory, zostaje. Wartości trafiają jako proponowane wartości do swoich komórek (zob. wyżej): nic nie zostaje zapisane, zanim ich nie zastosujesz. Wpis, przy którym czeka już proponowana wartość dla tej kolumny, zostaje pominięty w następnym przebiegu. Kolumna z opcjami dostaje tylko jedną ze swoich opcji; kolumn obliczanych, relacji i właściwości, które Plainva zachowuje dla siebie, nie da się wypełnić. Notatki, które Twoje reguły prywatności trzymają z dala od wybranego modelu, nie są czytane; końcowy komunikat je zlicza. Nie w zaszyfrowanym obszarze roboczym.
- **Filtr słowami**: w **Konfiguruj → Filtr** pole na samej górze przyjmuje zdanie — „otwarte oferty powyżej 5000” — a **Zaproponuj** zamienia je w reguły filtra. Najpierw są pokazywane, z liczbą wpisów, które by pozostawiły: **Zastosuj** dodaje je do filtrów widoku, gdzie zmieniasz je jak każdą inną regułę; **Odrzuć** je odrzuca. W tym celu do modelu trafiają tylko kolumny bazy danych — ich nazwy, rodzaje i opcje — razem z Twoim zdaniem; żaden wpis i żadna notatka.

## Kilka wpisów naraz

Czasem zmiana nie dotyczy jednego wpisu, tylko dwunastu.

**Komentarze przy właściwości**: jeśli komórka nosi mały dymek z liczbą, przy tej właściwości wisi uwaga — kliknięcie otwiera wpis przy odpowiedniej karcie. Nową zaczynasz kliknięciem prawym przyciskiem na komórce, **Skomentuj właściwość**; na telefonie ta sama pozycja jest na dole arkusza, który otwiera stuknięcie w komórkę. Uwaga zapisywana jest przy notatce, nie przy bazie danych: ta sama uwaga pojawia się w każdym widoku pokazującym tę właściwość oraz w panelu właściwości notatki.

**Zaznaczanie (komputer)**: W **tabeli** i na **liście** przed każdym wierszem znajduje się pole wyboru. Pozostaje niewidoczne, dopóki nie jest potrzebne: pojawia się, gdy kursor znajdzie się nad wierszem, gdy dotrze do niego klawiatura, oraz przy każdym wierszu, gdy tylko coś zostanie zaznaczone. `Shift`+kliknięcie zaznacza zakres, pole wyboru w nagłówku zaznacza wszystko. Kliknięcie w **komórkę** nadal ją edytuje — zaznaczanie nie odbiera mu tego kliknięcia. Kliknięcie zaznaczonego pola odznacza wiersz; z **Shift** zaznaczasz zakres aż do klikniętego wiersza.

**Zaznaczanie (telefon)**: Przytrzymaj wiersz i wybierz **Zaznacz kilka** — to pierwsza pozycja w arkuszu. Od tej chwili dotknięcie zaznacza zamiast otwierać, dopóki nie wyczyścisz zaznaczenia.

Gdy coś jest zaznaczone, pasek narzędzi zastępuje belka, która pokazuje, ile wpisów jest zaznaczonych.

- **Usuń**: Zadawane jest JEDNO pytanie, nie dwanaście — i jest to to samo pytanie kaskadowe co przy usuwaniu pojedynczego elementu (patrz niżej). Na komputerze robi to też klawisz `Delete`; gdy piszesz w polu, klawisz należy do pola.
- **Ustaw wartość**: **Ustaw wartość…** pyta o właściwość, a następnie pokazuje edytor odpowiedni dla jej typu. Na telefonie są to dwa arkusze, a lista właściwości pokazuje **obecnie różne** tam, gdzie zaznaczone wpisy się różnią. Pusta wartość **usuwa** właściwość, dokładnie tak jak wyczyszczenie komórki.

Podczas działania widać postęp („7 z 24”) i można go przerwać — to, co już zostało zapisane, pozostaje i jest zgłaszane. Pojedynczy plik, który zawiedzie, nie kończy operacji: na końcu widać, ile zostało zmienionych, a ile nie. Jeśli zmiana dotyczy dużej części widoku, pojawia się to samo drugie pytanie co przy usuwaniu.

**Granica, celowo**: ustawianie działa dla właściwości z *jedną* wartością — tekst, liczba, pole wyboru, data, wybór, status, e-mail, telefon. **Nie** dla tagów, list, wielokrotnego wyboru i relacji: tam „ustaw wszystkie na X” oznaczałoby, że każda istniejąca wartość znika. To wymaga własnych operacji *dodaj* i *usuń*, które pojawią się później.

## Usuwanie z powiązaniami (usuwanie kaskadowe)

Gdy usuwasz coś, z czym powiązane są inne wpisy, Plainva pokazuje przegląd zamiast zwykłego pytania tak/nie:

- **Element z przypisanymi elementami** (np. projekt, na który wskazują zadania przez relację): okno dialogowe wymienia przypisane elementy — łącznie z ich własnymi elementami podrzędnymi — pogrupowane według bazy danych źródłowej, z pytaniem **Usuń też przypisane elementy**. Elementy **wspólne** (przypisane też do innego elementu) są domyślnie wykluczone i noszą odznakę w rodzaju „również ‘Kampania Q3’”.
- **Usuwanie całej bazy danych**: przy usuwaniu `.base` okno dialogowe pyta, czy razem z nią mają zniknąć również **wszystkie elementy** bazy danych (**Usuń też wszystkie elementy**). Jest zaznaczone z góry tylko wtedy, gdy źródło danych zawęża vault do folderu lub tagu, a Plainva stosuje każdy warunek tego źródła; w przeciwnym razie pole wyboru pozostaje niezaznaczone, a bez Twojego zaznaczenia usuwany jest tylko plik bazy danych. Elementy będące zarazem wierszami *innej* bazy danych są domyślnie wykluczone. Przeglądy folderów (`index.md`) i załączniki zawsze pozostają.
- **Powiązane bazy danych**: każda baza danych powiązana przez relację dostaje własną, wyraźnie nazwaną kartę z dwoma poziomami — najpierw tylko elementy **przypisane**, opcjonalnie **cała** baza danych (plik plus wszystkie elementy). Oba poziomy są domyślnie **wyłączone**: nic z powiązanej bazy danych nie zostaje usunięte bez Twojego wyraźnego zaznaczenia.

**Pokaż elementy** otwiera listę dla każdej grupy z polem wyboru przy każdym elemencie, dzięki czemu możesz zachować pojedyncze elementy. Czerwony przycisk liczy na żywo („Usuń 15 plików”). **Uporządkuj odwołania** (domyślnie włączone) usuwa z właściwości pozostałych notatek odwołania do usuniętych elementów; linki w treści notatki pozostają nietknięte. Po przekroczeniu znanego progu masowego usuwania pojawia się też drugie zabezpieczające potwierdzenie, a przy aktywnej synchronizacji usunięcie dociera również do chmury. Każdy usunięty plik zachowuje migawkę wersji — możliwą do przywrócenia przez **Przywróć usunięte pliki**. Jeśli usunięta zostanie baza danych ustawiona jako **Domyślna baza zadań**, Plainva resetuje to ustawienie i usuwa przypisania szablonów; zadania w Google/Microsoft pozostają nietknięte. Na telefonie ten sam przegląd pojawia się jako arkusz z zaznaczeniami grupowymi i licznikiem (bez odznaczania pojedynczych elementów).

## Przykład: jak wygląda plik .base

Pliki `.base` to YAML — oto prosta lista projektów:

```yaml
filters:
  and:
    - 'file.hasTag("projekt")'
properties:
  note.status:
    displayName: Status
    plainva:
      input: status
      options:
        - value: otwarte
          color: teal
          group: Aktywne
        - value: gotowe
          color: gray
          group: Ukończone
views:
  - type: table
    name: Wszystkie projekty
  - type: table
    name: Tablica
    plainva:
      render: board
      groupBy: status
```

Wszystko specyficzne dla Plainva (kolory, renderowanie tablicy, relacje, folder zapisu) znajduje się pod kluczami `plainva:`.

## Bezpośrednia edycja plików .base (narzędzia i AI)

Plik `.base` to zwykły YAML, więc narzędzie, skrypt lub AI może go edytować bezpośrednio, bez przechodzenia przez ten interfejs. Trzy twarde zasady:

- **Notatka jest źródłem prawdy.** Wartości właściwości znajdują się we frontmatter notatek, nigdy w `.base`. Zmieniasz wartość, edytując notatkę, nie plik `.base`.
- **`.base` używa tylko czterech kluczy najwyższego poziomu Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). Dodanie innego klucza najwyższego poziomu sprawia, że Obsidian odrzuca cały plik.
- **Każdy widok potrzebuje niepustego stringa `name`, a `filters` niesie na każdym poziomie dokładnie jedno z `and` / `or` / `not`.**

Częsta pułapka: klucze w mapie `properties:` i w liście `order:` widoku są z przedrostkiem `note.` (np. `note.status`), ale te same klucze wewnątrz wyrażeń filtra i podkluczy `plainva` (jak `groupBy`) są gołe (`status`).

Pełny, dokładny kontrakt formatu — wszystkie klucze `plainva:`, serializacja wartości, dwustronna konfiguracja relacji — znajduje się w [Dokumentacji formatu plików](File_Format_Reference.md).

## A co z Obsidian?

Format odpowiada formatowi Bases Obsidian; Plainva zapisuje swoje rozszerzenia wyłącznie w podkluczach `plainva:`, które Obsidian ignoruje („graceful degradation”):

- Obsidian otwiera plik bez błędów; widoki dostępne tylko w Plainva, jak Tablica/Kalendarz/Oś czasu, pojawiają się tam jako zwykła tabela.
- Kolumny relacji odwrotnej pojawiają się w Obsidian puste (są obliczane); wartości relacji w notatkach są tam widoczne jako klikalne linki.
- Przy pierwszym użyciu rozszerzenia Plainva dialog (**Rozszerzenie Plainva**) na to wskazuje; można go wyłączyć w **Ustawieniach** pod **Rozszerzone bazy danych** lub **Ostrzeżenia**.

## Zobacz też

- [Dokumentacja formatu plików](File_Format_Reference.md) — dokładny kontrakt `.base` na dysku dla narzędzi i ręcznej edycji
- [Dokumentacja baz danych (.base)](Base_Reference.md) — każdy klucz, forma filtra, typ widoku i podsumowanie obsługiwane przez Plainva oraz miejsca, w których różni się od Obsidian
- [Notatki i Markdown](Notes_and_Markdown.md) — właściwości/frontmatter w szczegółach
- [OKF](OKF.md) — co w praktyce daje jednolity `type`

## Kalendarz bazy danych: miesiąc, tydzień, dzień

Widok kalendarza pokazuje trzy zakresy — **Miesiąc**, **Tydzień** i **Dzień**. Przełącznik znajduje się u góry obok **Dziś**; ◀ i ▶ zawsze przesuwają się o wyświetlany zakres. Zmiana zachowuje dzień, na który patrzysz: z **Miesiąca** na **Tydzień** zobaczysz tydzień, w którym ten dzień leży.

Jeśli kolumna daty niesie **godzinę**, pojawia się ona przed tytułem, a wpisy danego dnia są posortowane według zegara — wpisy bez godziny stoją poniżej. **Początek tygodnia** wynika z Twojego ustawienia w **Wyglądzie**, dokładnie jak w prawdziwym kalendarzu.

Jeśli widok ma też **datę końcową** (Konfiguruj → Widok), wpis obejmujący kilka dni rysowany jest jako **jeden pasek** nad swoimi dniami, a nie jako łańcuch identycznych kart. Tam, gdzie opuszcza tydzień, pasek jest ucinany przy krawędzi i kontynuowany bez powtarzania tytułu.

## Oś czasu: paski, krawędzie, kolor

Oś czasu pokazuje **jeden wiersz na wpis**, a w nim **pasek** od daty początkowej do końcowej. U góry przełączasz między **Tydzień**, **3 tygodnie** i **Kwartał**; pionowa linia oznacza **dziś** we wszystkich wierszach.

**Krawędzie paska są uchwytami.** Przeciągnij prawą krawędź, a Plainva zapisze w notatce **datę końcową**; lewa krawędź zapisuje **datę początkową**. Przeciągnij sam pasek, a obie daty przesuną się razem — jego długość pozostaje taka, jaka była. Dwóch rzeczy żaden gest nie wymusi: krawędź nigdy nie przechodzi za drugą (koniec przed początkiem byłby zepsutym zapisem), a bez skonfigurowanej **daty końcowej** żadna nie powstaje — wtedy porusza się tylko początek.

Pasek wychodzący poza pokazany zakres jest ucinany przy krawędzi i **nie ma tam uchwytu**: to, co widzisz, to krawędź okna, a nie koniec wpisu.

**Kolor według właściwości:** w Konfiguruj → Widok wybierz przy **Kolor według** właściwość typu wybór, status lub wielokrotny wybór. Paski przyjmą wtedy kolor swojej wartości — ten sam, który nosi jako chip i na tablicy. Bez tego wyboru wszystkie paski zachowują kolor akcentu.

**Zaległe:** w bazie danych, która wie, co oznacza *zrobione* — kolumna pola wyboru albo kolumna statusu z opcjami —, pasek lub romb niedokończonego wpisu, którego dzień już nadszedł, przyjmuje kolor ostrzegawczy, niezależnie od tego, co mówi **Kolor według**. Ta sama reguła wyróżnia chip daty na kartach tablicy i galerii oraz wpis w widoku kalendarza. Ukończony wpis nigdy nie jest wyróżniany, podobnie jak baza danych bez takiej kolumny (na przykład kontakty): urodziny nie bywają zaległe.

## Pasek koloru, Ikona, Tagi · cała notatka

Filtruj według paska koloru, ikony, tagów całej notatki lub właściwości etykiet wybranej dla tablicy. Tagi pasują dokładnie: #work nie pasuje do #workshop ani #work/child. Tekst i frontmatter są łączone. Wartości są dostępne z całego źródła także bez wyników; nieznane nazwy ikon zostają zachowane.

Filtr zmienia widoczny zbiór, nie pliki. Proponowane wartości pochodzą z całego źródła, także przy braku wyników.

## Eksportowanie tabeli

Otwórz **Eksportuj tabelę** w menu bazy danych na komputerze lub użyj ikony eksportu na pasku aplikacji mobilnej. Okno pokazuje bieżącą liczbę wierszy wyniku i kolumny widoku.

**Formuły (.base)** tworzy tabelę ze stałym wyborem bieżących wierszy. Te obliczenia przez zapisane relacje pozostają formułami: **Liczba**, **Bez wartości**, **Z wartością**, **Zaznaczone**, **Niezaznaczone**. Otwórz plik w tym samym sejfie z powiązanymi notatkami. Okno wskazuje nieobsługiwane obliczenia i relacje odwrotne; dla tych kolumn użyj eksportu wartości.

**Wartości (.csv)** zawiera bieżące obliczone wartości i ścieżki plików. Wartości nie będą aktualizowane; listy pozostają w formacie JSON. Tekst przypominający formuły jest chroniony jako tekst w arkuszach kalkulacyjnych. Żadna opcja nie zapisuje obliczonych właściwości w oryginalnych notatkach.

## Puste właściwości

Pusta wartość YAML, `~` lub `null` bez cudzysłowu jest wyświetlana jako pusta właściwość i pasuje do filtrów pustych wartości. Tekst `"null"` zapisany w cudzysłowie pozostaje tekstem. Dotyczy to tabel, list, tablic, galerii i tablic notatek. Aktualizacja odbudowuje tylko pochodny indeks wyszukiwania; pliki notatek pozostają bez zmian.

## Wyszukiwanie na tablicy i powrót

**Przeszukaj tę bazę …** to jedno pole dla każdego widoku: lupa wśród akcji nagłówka rozwija pod nim wiersz — to samo miejsce, czy baza ma dwa widoki, czy osiem — i zawęża tabelę, listę, galerię, tablicę, kalendarz, oś czasu, graf i tablicę korkową do pasujących wpisów, z licznikiem na końcu wiersza. Pole rośnie razem z wierszem; pierwszy Escape je czyści, drugi zamyka wiersz. Szuka w tytułach, treści notatek, tagach i widocznych właściwościach; filtry widoku, wybrane etykiety i tekst działają razem. Zamknięcie wiersza zabiera wyszukiwanie ze sobą, żeby żaden niewidoczny filtr nie zawężał listy. Wyszukiwanie obowiązuje w sesji i nigdy nie trafia do pliku `.base`. Osadzona tablica korkowa zachowuje własne pole, bo nie ma tam nagłówka bazy na lupę; nową notatkę tworzy się na każdej tablicy przez **Wpis** (patrz wyżej). Po otwarciu karty i powrocie zostają wyszukiwanie, etykiety i miejsce czytania. Istniejące podglądy pojawiają się od razu, zmienione treści doczytują się później; obrazy ładują się, gdy wejdą w pole widzenia. Brakujące wpisy indeksu są pokazywane, a po błędzie ładowania pomaga **Spróbuj ponownie**.
