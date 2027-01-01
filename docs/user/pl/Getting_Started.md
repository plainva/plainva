# Pierwsze kroki

Stan na: 2026-12-31

Ta strona prowadzi od instalacji do pierwszej realnej pracy: otwarcie lub utworzenie vaultu, poznanie interfejsu i zrozumienie trzech trybów edytora.

**Pakiet społeczności dla Arch Linux:** [plainva w AUR](https://aur.archlinux.org/packages/plainva) jest utrzymywany niezależnie. Przed kompilacją należy sprawdzić PKGBUILD; projekt Plainva nie weryfikuje tych kompilacji społeczności. Aplikacja pozostaje na licencji AGPL-3.0-only.

## Wymagania systemowe

Plainva rysuje swoje okno silnikiem internetowym systemu — to silnik, a nie procesor, wyznacza dolną granicę:

- **Windows** 10 lub nowszy ze środowiskiem WebView2 (Windows 11 ma je wbudowane; w 10 dodaje je instalator)
- **macOS 13.3 (Ventura)** lub nowszy, Apple Silicon albo Intel
- **Linux** z WebKitGTK 2.40 lub nowszym (sprawdzisz poleceniem `pkg-config --modversion webkit2gtk-4.1`)

Granicą silnika jest **Safari 16.4**, a na macOS decyduje o niej wersja systemu: aplikacja rysuje swoje okno za pomocą systemowej WebView, która pojawia się wraz z aktualizacjami macOS, a nie z Safari. Na Macu, którego Apple już nie aktualizuje, Safari może więc być dużo nowsze niż silnik, jaki otrzymuje każda inna aplikacja — Monterey zatrzymuje się na Safari 15.6.1, niezależnie od tego, jak aktualne jest samo Safari. Ventura osiągnęła wersję 16.4 przy 13.3 i tam właśnie leży dolna granica; instalacja nowszego Safari jej nie przesuwa.

W systemie poniżej tej granicy Plainva powie to przy starcie, zamiast otworzyć puste okno.

**Linux: który plik wybrać.** Na Fedorze, openSUSE i innych dystrybucjach opartych na RPM instalujesz `.rpm`, na Debianie i Ubuntu `.deb` — obie wersje korzystają z bibliotek WebKitGTK, Mesa i Wayland Twojego systemu. `.AppImage` to rozwiązanie zapasowe dla dystrybucji bez pakietu: niesie ze sobą własne kopie niektórych bibliotek, a na bardzo nowym systemie (Mesa 25 lub nowszy) mogą one kolidować ze stosem graficznym hosta. AppImage zbudowane po wersji 0.8.0 omijają ten problem przy starcie; jeśli okno mimo to pozostaje puste, uruchom je z terminala i przeczytaj komunikat — `EGL_BAD_PARAMETER` wskazuje dokładnie na to, a `.rpm` lub `.deb` pozwala to obejść. Puste okno na karcie NVIDIA to inna sprawa: spróbuj `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (ustawienie WebKitGTK, zobacz [uwagi Tauri o grafice na Linuksie](https://v2.tauri.app/develop/debug/linux-graphics/)).

## Czym jest vault?

Vault to zwykły folder na komputerze, w którym przechowywane są notatki Markdown. Plainva dodaje w nim ukryty podfolder `.plainva/` na indeks wyszukiwania i ustawienia — same notatki pozostają nietkniętymi plikami `.md`. Można mieć kilka vaultów (np. „Prywatne" i „Praca") i przełączać się między nimi.

## Otwieranie lub tworzenie vaultu

Przy **zupełnie pierwszym** uruchomieniu — zanim kiedykolwiek otworzysz jakiś vault — Plainva jednorazowo pokazuje **Witaj w Plainva**. Główną akcją jest **Wypróbuj z wycieczką**: jedno kliknięcie tworzy vault wycieczki po Plainva w nowym folderze w Twoich Dokumentach i go otwiera; karta **Vault wycieczki** podaje ten folder z góry. Jeśli ta nazwa jest zajęta, wycieczka trafia do folderu obok, a komunikat go podaje. Obok **Otwórz istniejący folder** otwiera folder, w którym są już notatki, na przykład vault Obsidian. Poniżej **Nowy pusty vault** i **Importuj z Notion, Evernote, Obsidian …** prowadzą do dwóch pozostałych dróg. Jeśli wycieczki nie da się tam utworzyć – na przykład dlatego, że macOS nie zezwala na dostęp do Twoich Dokumentów – powitanie o tym mówi i proponuje **Wybierz inne miejsce**. Poniżej plainva.com i **Instrukcja obsługi** mówią więcej. **Później** lub ✕ zamyka powitanie i zostawia Cię na zwykłym ekranie powitalnym; nie pojawi się ponownie, chyba że poprosisz o nie w **Ustawienia → Uruchamianie i zachowanie → Ekran powitalny**. Dopóki vault jest pusty, pusty obszar edytora pokazuje dokładnie jedno zaproszenie: **Napisz swoją pierwszą notatkę**, z przyciskiem **Nowa notatka**. Jeśli vault synchronizowany z chmurą jest tu jeszcze pusty, do zakończenia pierwszej synchronizacji po otwarciu widać zamiast tego **Twój vault się wczytuje**. Jeśli ta synchronizacja się nie uda, vault pokazuje to, co zawiera, a stan synchronizacji mówi dlaczego; komunikat nie wróci, dopóki nie otworzysz vaultu ponownie. Jeśli utworzenie przewodnika się nie uda, Plainva usuwa to, co zapisała i co nadal jest takie, jak to zapisała; plik zmieniony w międzyczasie zostaje. Nowa próba tworzy przewodnik w całości – w tym samym folderze, nawet jeśli nie wszystko dało się usunąć, a w folderze obok, jeśli zmieniono tam jakiś plik.

Po aktualizacji to samo miejsce pokazuje, co się zmieniło: największa zmiana w danej wersji z własnym nagłówkiem, a reszta jako pojedyncze linijki. Pojawia się to raz na wersję — możesz to ponownie wywołać w dowolnym momencie w **Ustawienia → Uruchamianie i zachowanie → Pokaż ponownie najnowsze funkcje**.

Po uruchomieniu wita ekran powitalny:

- **Otwórz vault** — Plainva najpierw pyta **„Gdzie znajduje się Twój vault?”**: **Folder lokalny** otwiera istniejący folder z plikami Markdown na tym komputerze (vaulty Obsidian działają od razu); **Vault online** synchronizuje istniejący vault z chmury do lokalnego folderu — dla każdego dostawcy przez tego samego asystenta co w **Konta w chmurze**: wybierz kafelek dostawcy z wyszukiwaniem, **Logowanie**, folder w chmurze (**Wybierz folder…**) i na końcu **Wybierz folder lokalny i otwórz**; patrz [Konfiguracja synchronizacji](Sync_Setup.md).
- **Nowy vault** — najpierw pojawia się pytanie **„Gdzie ma się znajdować Twój vault?”** (**Na tym komputerze** lub **W usłudze online**), a potem wybierasz strukturę początkową: zacznij od pustego vaultu lub od przygotowanej struktury folderów; oba warianty można zmienić w każdej chwili. **Pusty vault** zawiera tylko przegląd `index.md`. Dostępne szablony: **Wycieczka po Plainva**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** i **Projekt** — każdy tworzy foldery, notatkę powitalną z krótką instrukcją oraz automatycznie zarządzane przeglądy `index.md` w [formacie OKF](OKF.md) (nazwy folderów i plików są zgodne z językiem aplikacji). **Wycieczka po Plainva** to zalecane miejsce na start: wypełnia dziesięć folderów i siedem baz danych przykładami, dzięki czemu raz zobaczysz w akcji każdy widok — Tablicę korkową, Kalendarz, Galerię, Tablicę, Oś czasu, Tabelę oraz widok Drzewo z elementami podrzędnymi — a do tego znajdziesz w niej szablony notatek, reguły folderów i ściągawkę Markdown. Nic w niej nie jest święte: usuń, czego nie potrzebujesz, i zmień nazwę reszty. Szablon **Journal** dodatkowo od razu konfiguruje ustawienia notatek dziennych vaultu. Szablony **Wycieczka po Plainva**, **PARA**, **GTD**, **Zettelkasten**, **Journal** i **Projekt** zawierają też gotowe, powiązane ze sobą [bazy danych](Databases_Base.md) wraz z pasującymi szablonami notatek — na przykład projekty z tablicą statusu i linkiem do obszaru albo zadania wskazujące na swój projekt. Szablon **Projekt** pokazuje narzędzia projektowe w działaniu: cztery powiązane ze sobą bazy danych, kolumnę liczącą otwarte zadania projektu, stopkę sumującą zaplanowany nakład pracy, zależności między zadaniami oraz kamienie milowe, które na osi czasu pojawiają się jako romb. Przy ścieżce online po wyborze struktury następuje ten sam asystent: wybierz dostawcę, zaloguj się, wybierz folder w chmurze lub utwórz nowy przez **Nowy folder**, wybierz folder lokalny — wybrana struktura powstaje w folderze lokalnym i zostaje przesłana do chmury podczas pierwszej synchronizacji.

**Ostatnie vaulty** pokazują wszystko, co było już wcześniej otwierane. **Usuń z listy** usuwa wpis wyłącznie z Plainva — pliki pozostają na dysku. Włącz opcję **Automatycznie otwieraj ostatni vault przy starcie**, aby w przyszłości pomijać ekran powitalny. Podczas usuwania Plainva pyta, czy dodatkowo zapomnieć wszystkie dane aplikacji vaultu (indeks wyszukiwania, ustawienia, układ okna, dane logowania synchronizacji, kalendarza i skrzynek; automatyczne kopie ZIP tylko przez dodatkowe pole wyboru) — folder vaultu pozostaje w każdym przypadku nietknięty.

## Plainva Tour · Spis treści

Zacznij od małego ćwiczenia lub otwórz od razu bazę danych. Pierwsze pięć etapów pokazuje codzienną pracę; pozostałe są opcjonalne. Na pierwsze zapoznanie przeznacz około 10–15 minut, a na próby tyle czasu, ile chcesz. Przykłady są fikcyjne i możesz je zmieniać.

**Otwórz:** `Przewodnik/01 Pisz i łącz.md`

1. Pisz i łącz
2. Z notatki do zadania
3. Zaplanuj projekt
4. Znajdź i uporządkuj
5. Zaplanuj dzień
6. Omów notatkę
7. Porównaj wersje
8. Odkryj przydatne możliwości
9. Konta, urządzenia i import
10. Udostępniaj i automatyzuj

Fikcyjny pakiet zawiera dokładnie dwie notatki z tagiem tour-import i żadnych usuniętych. Raport powinien pokazać dwie zaimportowane notatki. Aby cofnąć, usuń tylko nowy podfolder.

Szyfrowane przestrzenie i udostępnianie są eksperymentalne: wymagają tożsamości, kluczy i połączonej usługi. Role, zaproszenia i publikacje poznawaj na osobnych danych próbnych. Skrypty i automatyzacje wymagają świadomej konfiguracji i uprawnień. Szablon nie uruchamia skryptów, nie łączy się z usługami i nie udaje dostępu.

Wersja danych: 2026-09-11. Daty odnoszą się do dnia utworzenia tego Vaultu. Aktualizacje szablonów dotyczą wyłącznie przyszłych nowych Vaultów; nigdy nie zmieniają ani nie uzupełniają tego Vaultu.

Wybierz nowy, pusty folder lokalny, a przy tworzeniu online pusty folder chmurowy. Istniejące Vaulty otwierają się bez stosowania szablonu. Usunięcie plików lub zmiana urządzenia nigdy nie pozwala zastosować do nich aktualizacji szablonu.

## Interfejs

- **Lewy pasek boczny** — trzy widoki: **Pliki** (drzewo plików), **Tagi** (wszystkie `#tagi` w vaulcie) i **Bazy danych** (każda `.base` w vaulcie, pogrupowana według folderu — kliknij, aby ją otworzyć); **Ostatnio otwarte** i **Zakładki** to sekcje nad przełącznikiem widoków, więc pozostają widoczne we wszystkich trzech widokach. Na samej górze znajduje się pole wyszukiwania, a obok niego **+** dla Nowa notatka, Nowy folder, Nowa baza i Notatka dzienna. Tekst zastępczy w polu wyszukiwania pokazuje, czego dotyczy wyszukiwanie, a karty pokazują swoje nazwy, dopóki panel jest wystarczająco szeroki — w miarę zwężania najpierw tylko aktywna karta zachowuje nazwę, a potem zostają same ikony. Na dole: przełącznik vaultów, **Notatka dzienna** i **Ustawienia**. Przycisk z podwójną strzałką obok czterech widoków zwija lub rozwija wszystkie foldery naraz, a **Pokaż w drzewie plików** w menu ⋮ edytora pokazuje otwartą notatkę bezpośrednio w drzewie. W widoku **Pliki** nagłówek pokazuje nazwę i ikonę aktualnego vaultu.
- **Sortowanie** — przycisk obok pola wyszukiwania porządkuje drzewo plików według **Tytułu**, **Ostatniej zmiany** lub **Utworzenia**; ponowny wybór tego samego klucza odwraca kierunek. Podfoldery i `index.md` folderu zawsze zostają na początku; wybór jest zapamiętywany na tym urządzeniu. Gdy wyszukiwanie jest aktywne, ten sam przycisk sortuje wyniki: **Trafność**, **Ostatnia zmiana**, **Tytuł** lub **Ścieżka**.
- **Pasek tytułu** — otwarte karty. Karty można przeciągać, zmieniając ich kolejność, oraz przenosić między panelami edytora.
- **Obszar edytora** — tu czytasz i piszesz. Przez menu karty (**Podziel w prawo** / **Podziel w dół**) lub skróty `Ctrl+Alt+V` / `Ctrl+Alt+S` dzielisz edytor na dwa panele, np. notatkę obok bazy danych.
- **Kolejne okna** — notatka w osobnym oknie pokazuje po prawej ten sam pasek boczny kontekstu (konspekt, graf, bazy danych, backlinki, właściwości; kalendarz zostaje w oknie głównym), zwijany i rozwijany z paska tytułu. Menu **⋮** edytora robi tam to samo co w oknie głównym: **Historia wersji…** i rozwiązywanie konfliktów otwierają się w oknie notatki, **Pokaż w drzewie plików** przywołuje na wierzch okno z drzewem plików i zaznacza plik, a kliknięcie prawym przyciskiem na kartę oferuje to samo menu karty (bez **Otwórz w nowym oknie** — karta już jest w swoim).
- **Prawy pasek boczny** — siedem sekcji, których kolejność można zmieniać przez przeciąganie: **Kalendarz** (notatki dzienne), **Dziennik** (wpisy dziennika z danego dnia), **Konspekt** (nagłówki aktywnej notatki), **Graf** (otoczenie notatki), **Bazy danych** (bazy danych, do których należy notatka), **Linki zwrotne** (kto tu linkuje) i **Właściwości** (frontmatter notatki). W **Ustawienia → Vault → Paski i obszary** możesz je pokazywać, ukrywać i porządkować.
- **Pasek stanu** — liczba słów/znaków, status synchronizacji (Lokalnie/Online/Offline) i status zapisu (**Zapisywanie...** / **Zapisano**). Jeśli zapis się nie powiedzie, status pokazuje **Nie zapisano — nastąpi ponowna próba**, a Plainva sama ponawia próbę po sekundzie, potem w rosnących odstępach do 30 sekund; pisanie lub `Ctrl+S` próbuje od razu. Jeśli po około pięciu minutach się nie uda, Plainva przestaje, pokazuje **Zapis nie powiódł się!** i powód po najechaniu wskaźnikiem; następna próba przychodzi, gdy piszesz, zapisujesz lub wracasz do okna. Po konflikcie albo przy pliku, którego już nie ma lub który nie jest już tekstem, od razu pokazuje **Zapis nie powiódł się!** i czeka na Ciebie. Twój tekst cały czas zostaje w edytorze. Jeśli przejdziesz do innej notatki lub zamkniesz kartę, gdy zapis nadal się nie udaje, Plainva próbuje dalej w tle według tej samej reguły, aż się uda, ponownie otworzysz notatkę albo zamkniesz vault; tekst przez cały czas pozostaje w dzienniku szkiców. Telefon ponawia tak samo, a także po powrocie do aplikacji.
- **Puste listy** — lista bez zawartości mówi, czego oczekuje, i proponuje pierwszy krok: drzewo plików, bazy danych, graf, poczta, zadania.

## Trzy tryby edytora

Tryb zmieniasz w prawym górnym rogu edytora:

| Tryb | Do czego służy |
|---|---|
| **Tryb czytania** | W pełni wyrenderowany widok do czytania i nawigacji. Linki otwierają się bezpośrednio w Plainva. |
| **Podgląd na żywo** | Domyślny tryb do pisania: Markdown renderuje się w trakcie pisania, znaki formatowania pojawiają się tylko tam, gdzie właśnie pracujesz. |
| **Źródło Markdown** | Wszystkie znaki Markdown pozostają widoczne, z numerami wierszy. Nagłówki, pogrubienie, kursywa i linki są nadal sformatowane; tabele, wzory, diagramy i tagi pozostają takie, jak je zapisano. Dla pełnej kontroli. |

Tryb, w jakim otwierają się notatki, zależy od Ciebie: wybierz **Widok domyślny** w **Ustawienia → Aplikacja → Edytor i notatki** (czytanie, na żywo lub źródło). Ręczna zmiana trybu w edytorze obowiązuje dla tego pliku w bieżącej sesji. Świeżo utworzona notatka zawsze otwiera się do pisania — gdy domyślnym widokiem jest **Tryb czytania**, otwiera się w trybie **Podgląd na żywo**.

Dodatkowo można przełączać się między **Szerokością czytelną** a **Pełną szerokością**.

## Podstawy drzewa plików

- **Tworzenie:** kliknij prawym przyciskiem na folder → **Nowa notatka tutaj**, **Nowy folder** lub **Nowa baza danych (.base)**. Duży przycisk **Nowy** tworzy element w aktualnie wybranym folderze (lub w folderze nadrzędnym wybranego pliku).
- **Zaznaczanie:** kliknięcie zaznacza, `Ctrl`+klik dodaje/usuwa pojedynczo, `Shift`+klik zaznacza zakres, kliknięcie środkowym przyciskiem otwiera w nowej karcie.
- **Menu kontekstowe:** m.in. **Zmień nazwę** (aktualizuje linki w całym vaulcie), **Duplikuj**, **Otwórz w podziale (po prawej)** / **Otwórz w podziale (na dole)**, **Dodaj zakładkę**, **Kopiuj ścieżkę**, **Pokaż w menedżerze plików**, **Usuń**.
- **Przenieś do…** w menu kontekstowym przenosi notatkę, folder lub cały zaznaczony zestaw do wybranego folderu — ta sama droga co przeciąganie, tylko bez przeciągania: otwarte karty, odwołania tablicy i indeks podążają za tym. Niezapisany tekst w przenoszonej lub zmienianej notatce jest najpierw zapisywany; jeśli to się nie uda, nic nie zostaje przeniesione, Plainva wyjaśnia dlaczego, a Twój tekst pozostaje otwarty. Jeśli samo przeniesienie się udało, ale późniejszy krok nie, komunikat mówi, że element jest już w nowym miejscu, i podaje, co poszło nie tak.
- **Te same czynności w sekcjach nad drzewem:** kliknięcie prawym przyciskiem na wpis w **Ostatnio otwarte** lub **Zakładki** otwiera to samo menu — bez pozycji dla folderów, ale z dodatkową opcją **Usuń z listy** (to usuwa wpis tylko z listy, nigdy plik). Zmiana nazwy odbywa się tam przez okno dialogowe zamiast pola w wierszu. W **Ostatnio otwarte** mogą też znajdować się widoki kalendarza i zadań; można je otwierać i usuwać z listy, ale nie można ich zmieniać nazwy ani usuwać — to widoki, a nie pliki.
- **Zaznaczenie wielokrotne:** usuwanie z jednym potwierdzeniem, duplikowanie i przenoszenie przez przeciąganie działają na całym zaznaczeniu. Usunięte elementy trafiają do kosza systemu operacyjnego.
- Nowe notatki automatycznie zaczynają się od `# Nagłówka` wyprowadzonego z nazwy pliku.
- Własna `index.md` folderu (jego przegląd) sortuje się na **początek** tego folderu w drzewie, nad jego podfolderami i plikami — a nie alfabetycznie wśród pozostałych notatek.
- **Wczytaj ponownie:** okrągła strzałka w nagłówku drzewa (lub **F5**) wczytuje vault ponownie — Plainva uzgadnia indeks z folderem, a w przypadku vaultów online pobiera też pliki z chmury. Krótki raport pokazuje potem, co było nowe, zmienione, usunięte lub pominięte. Dla pojedynczego folderu jest **Wczytaj ten folder ponownie** w menu kontekstowym.

## Notatki dzienne

Przycisk **Notatka dzienna** na lewym pasku akcji otwiera lub tworzy dzisiejszą notatkę. Folder bazowy, format daty i opcjonalny szablon konfigurujesz w **Ustawienia → Vault → Notatki dzienne i dziennik** (**Wybierz folder…** obok pola pozwala wybrać folder bezpośrednio z vaulta).

Format daty używa tych samych znaczników co Obsidian: `YYYY` rok, `MM` miesiąc, `DD` dzień, `dddd` nazwa dnia tygodnia — `YYYY-MM-DD dddd` daje `2026-07-29 Wednesday`. Tekst, który ma pozostać bez zmian, umieszcza się w nawiasach kwadratowych: `[Dziennik] YYYY-MM-DD`. Nazwy miesięcy i dni są zawsze angielskie, dzięki czemu zmiana języka aplikacji nigdy nie sprawi, że istniejące notatki dzienne staną się nie do znalezienia.

**Kalendarz** po prawej to podgląd dnia: **kliknięcie** daty otwiera [kartę kalendarza](Calendar_and_Tasks.md) na ten dzień — bez konta kalendarza jego notatkę dzienną, bo kalendarz mógłby tylko powiedzieć, że żadne nie jest połączone; **kliknięcie prawym przyciskiem** otwiera menu, które u góry nazywa dany dzień i oferuje **Otwórz kalendarz**, **Notatka dzienna** oraz wydarzenia i zadania z terminem tego dnia. Dni z notatką dzienną są pogrubione i otoczone dyskretnym pierścieniem, dni z wydarzeniami mają kolorowe kropki dla każdego kalendarza. Przycisk **Dziś** przywraca bieżący miesiąc; kliknięcie etykiety miesiąca otwiera szybki wybór miesiąca i roku. Tam możesz też włączyć **Pokaż numery tygodni**, aby dodać kolumnę tygodnia ISO — ustawienie jest zapamiętywane i obowiązuje dla każdego kalendarza na tym urządzeniu (zob. [Kalendarz](Calendar_and_Tasks.md)).

Najszybszą drogą do dzisiejszej notatki jest **dziennik**: `Ctrl+Shift+J` bierze jedną linijkę, stempluje godzinę i dopisuje ją pod nagłówkiem **Journal** dzisiejszej notatki dziennej — bez otwierania notatki. **Otwórz dziennik** na pasku akcji pokazuje wpisy wszystkich dni jako jeden strumień. Zobacz [Dziennik](Journal.md).

## Ustawienia

**Ustawienia** (ikona zębatki na dole paska akcji przy lewej krawędzi lub `Ctrl+,`) zamykasz przyciskiem **X** w prawym górnym rogu, klawiszem `Esc` lub kliknięciem poza oknem. Zmiany zapisują się od razu i automatycznie — tylko dane dostępowe w chmurze stosujesz świadomie w asystencie obszaru **Konta w chmurze** (patrz [Konfiguracja synchronizacji](Sync_Setup.md)). Ustawienia dzielą się na dwie części; każdy obszar na lewym pasku otwiera własną stronę, na której ustawienia znajdują się w nazwanych kartach grup:

- **Aplikacja** — wszystko, co dotyczy całej aplikacji, w czterech obszarach, i dotyczy to tego urządzenia (przycisk informacji przy sekcji mówi o tym raz). **Wygląd**, w pięciu grupach. **Design**: wybór **motywu** jako kart podglądu — oprócz **Petrol** (domyślny) dostępne są **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Papier** (w stylu E-Ink, maksymalnie spokojny), **Sepia** (ciepły papier), **Las**, **Północ** (czerń OLED), **Wysoki kontrast** oraz **Fosfor zielony**/**Fosfor bursztynowy** (retro terminal z delikatnymi scanlines); do tego **Tryb** (**Jasny**/**Ciemny**/**Systemowy**; motywy jednotrybowe, takie jak **Północ**, ustalają tryb na stałe, a przełącznik jasny/ciemny na pasku tytułu jest wtedy nieaktywny). **Czcionki**: trzy pola — **Interfejs**, **Treść** i **Kod** — oraz **Rozmiar czcionki treści**; każde pole oferuje **Domyślną motywu**, szeryfową, bezszeryfową, o stałej szerokości lub **Niestandardową…** (pole **Kod** tylko o stałej szerokości), a za tym własnym wyborem stoi lista, w której każdy krój pokazuje się we własnej formie i mówi, czy to urządzenie go ma; czcionki niezainstalowanej nie da się wybrać, a pod spodem zostaje pole tekstowe na wszystko inne. Czcionki są zapisywane osobno dla każdego urządzenia. **Język i region**: **Język** i **Początek tygodnia** — wyjątek: początek tygodnia należy do otwartego vaultu i przenosi się z nim na pozostałe urządzenia (vault, w którym nigdy go nie ustawiono, korzysta z ostatniego wyboru na tym urządzeniu). **Wyświetlanie**: **Gęstość**, **Powiększenie interfejsu** i **Animacje**. **Linki i tagi**: wygląd linków oraz **Koloruj tagi**. **Edytor i notatki**, w trzech grupach. **Widok**: **Widok domyślny** i **Otwieraj nowe notatki w nowej karcie** (nowa notatka dostaje wtedy własną kartę zamiast zastępować notatkę w aktywnej karcie). **Pisanie**: **Sprawdzanie pisowni** i **Pytaj przed utworzeniem pustych linków**. **Dziennik**: **Pozwól dodawać miejsce do wpisów dziennika**. **Uruchamianie i zachowanie**, w czterech grupach. **Uruchamianie**: **Uruchamiaj wraz z systemem**, **Automatycznie otwieraj ostatni vault przy starcie** i **Przywróć układ okien**. **W tle**: **Po zamknięciu działaj dalej w obszarze powiadomień**. Dalej są **Globalne szybkie zapisywanie** i **Wskazówki** (ostrzeżenia o zgodności). Okno główne wraca z rozmiarem, położeniem i stanem zmaksymalizowania, jakie miało przy zamknięciu; jeśli to położenie leży na ekranie, który nie jest już podłączony, otwiera się wyśrodkowane. **Informacje i diagnostyka**, w grupach **Program**, **Aktualizacje**, **Pęk kluczy** i **Diagnostyka**: szczegóły wersji, status **pęku kluczy systemu** wraz z **Zapisanymi dostępami**, **Pomiary wydajności**, **Zmierz pamięć** (czyta wygenerowane notatki o rosnącym rozmiarze tak, jak czyta je indeks, i zapisuje w eksporcie diagnostyki największą, jaką to urządzenie zdołało odczytać), **Eksportuj diagnostykę…** (bez treści notatek) i **Zgłoś problem**. Grupa **Aktualizacje** (tylko na komputerze): Plainva po cichu sprawdza dostępność nowych wersji przy starcie i pokazuje powiadomienie, gdy je znajdzie — kliknij je, aby od razu pobrać i zainstalować aktualizację (powiadomienie pozostaje widoczne do ponownego uruchomienia Plainva). Można to wyłączyć przez **Sprawdzaj aktualizacje przy starcie**. Jeśli Plainva zainstalował menedżer pakietów i to on ją aktualizuje (jak pakiet Nix), grupa pokazuje zamiast tego **Aktualizowane przez Nix**, a Plainva sama nie sprawdza ani nie instaluje aktualizacji. Skróty klawiszowe są zawsze dostępne przez `F1` lub **Pokaż skróty klawiszowe** w lewym dolnym rogu.
- **Vault** — wybrany vault znajduje się jako mała karta na pasku (aktywny vault ma kropkę); przy kilku vaultach **Zmień** poniżej otwiera listę wyboru. Poniżej obszary dla każdego vaultu: **Konta w chmurze** to jedno miejsce na wszystkie logowania w chmurze — **Połącz konto…** wybiera dostawcę (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV lub skrzynkę e-mail) oraz usługi (**Pliki**, **Kalendarz i zadania**, **E-mail**), jakie ma obsługiwać to konto. Obszary usług **Synchronizacja** (patrz [Konfiguracja synchronizacji](Sync_Setup.md)), **Kalendarz** (patrz [Kalendarz i zadania](Calendar_and_Tasks.md)) oraz **E-mail** (patrz [Przechwytywanie e-maili](Email_Capture.md)) pojawiają się dopiero, gdy połączone konto obsługuje daną usługę. Zawsze obecne: **Notatki i archiwizacja** (**Foldery**: **Folder szablonów**, **Folder skrzynki** i **Folder załączników**; **Szablony** z regułami **folder → szablon** i **typ notatki → szablon** (obowiązującymi też na telefonie); **Nowe notatki**; **Bazy danych** z **Domyślną bazą zadań** i rozszerzeniami dla `.base`; **Uwagi**), **Notatki dzienne i dziennik** (**Notatki dzienne** wraz z ich szablonem oraz **Dziennik**), **Backup i historia wersji** (w tym przywracanie usuniętych plików) oraz **Konserwacja** (najpierw **Statystyki vaulta**, potem **Odbuduj indeks** i **Format OKF** — patrz [OKF](OKF.md)).

**Wyszukiwanie.** Na górze lewego paska jest pole **Szukaj w ustawieniach**. Znajduje pojedyncze ustawienia, nie tylko strony: każdy wynik pokazuje, gdzie ustawienie się znajduje (strona › grupa), a kliknięcie otwiera stronę, przewija do ustawienia i na chwilę je wyróżnia; `Enter` otwiera pierwszy wynik. Szukanie obejmuje nazwę, wiersz pod nią, tekst za ⓘ oraz popularne inne słowa — „tryb ciemny” znajduje **Tryb**. Jeśli ustawienie należy do strony, której teraz brakuje, bo żadne konto nie obsługuje jej usługi, pojawia się z adnotacją **Pojawia się, gdy konto obsługuje tę usługę.**, a kliknięcie otwiera **Konta w chmurze**. Na telefonie to samo pole wyszukiwania znajduje się nad listą obszarów ustawień. Pole jest też na drugim poziomie **Bezpieczeństwo i udostępnianie**.

**Szczegóły sejfu.** Pod kartą sejfu **Szczegóły sejfu** otwiera jego własną stronę, tak jak na telefonie: **Zmień nazwę** nadaje mu nazwę w Plainva (tylko na tym urządzeniu; folder zachowuje swoją), **Eksportuj sejf** zapisuje go jako ZIP do wybranego pliku, a w **Niebezpieczne działania** **Usuń sejf** sprawia, że Plainva o nim zapomina — znikają indeks wyszukiwania, ustawienia i dane logowania, a folder z notatkami zostaje tam, gdzie jest.

## Karty

- **Kliknij prawym przyciskiem na kartę**, aby otworzyć jej menu: **Przypnij**, **Odśwież**, **Otwórz w podziale (po prawej)**, **Kopiuj ścieżkę**, **Pokaż w menedżerze plików** oraz grupę zamykania.
- **Przypnij** utrzymuje kartę na miejscu: przesuwa się na początek paska, zamiast krzyżyka zamykania pokazuje pinezkę i przetrwa każde **Zamknij pozostałe** / **Zamknij po lewej** / **Zamknij po prawej** / **Zamknij wszystkie**. Aby ją zamknąć, najpierw **Odepnij**.
- **Odśwież** odrzuca widok i wczytuje plik na nowo z dysku — przydatne, gdy zmienił go inny program. Jeśli karta ma niezapisane zmiany, Plainva odmawia odświeżenia, zamiast nadpisywać Twoją pracę.
- **Wiele kart** nie przewija się już na boki: karty zwężają się, im więcej jest otwartych, aż do chwili, gdy mieszczą się jeszcze ikona, skrócony tytuł i przycisk zamykania. To, co się nie mieści, czeka za jednym przyciskiem, który pokazuje liczbę (**Jeszcze 3 kart**) — jedno kliknięcie wyświetla listę. Aktywna karta zawsze pozostaje widoczna, a Plainva nigdy sama nie zamyka karty.

## Kilka okien

Plainva nie musi zostawać w jednym oknie. To, czego potrzebujesz akurat teraz, może stanąć obok Twojej pracy:

- **Kliknij prawym przyciskiem kartę → Otwórz w nowym oknie.** Karta opuszcza to okno i żyje dalej w nowym; kopia nie zostaje.
- **Kliknij prawym przyciskiem** na **Graf**, **Zadania**, **Kalendarz** lub **E-mail** na pasku akcji, aby dokonać tego samego wyboru. Kliknij ten sam wpis ponownie, a Plainva przywoła to okno na wierzch, zamiast otwierać widok po raz drugi.
- **Paleta poleceń → Otwórz okno komunikacji** uruchamia okno, które jest już podzielone: poczta po lewej, kalendarz po prawej.
- **Paleta poleceń → Otwórz drugie okno** ponownie otwiera całą powłokę — paski boczne, pasek akcji, karty, pasek stanu. To ten wybór na drugi monitor.
- Podczas **pisania wiadomości** ikona wysunięcia wynosi okno tworzenia wiadomości na zewnątrz — wraz ze wszystkim, co już wpisałeś.

Wysunięte okno to pełnoprawne Plainva: ma **karty**, można je **podzielić** i zapisuje przez ten sam łańcuch co okno główne. Czego celowo nie ma, to paski boczne i pasek akcji — ma pokazywać jedną rzecz.

**Drugie okno** rzeczywiście je ma — i ma **własny vault**. Otwiera vault okna głównego; przełącznik vaultów w lewym dolnym rogu przenosi je na inny, nie ciągnąc za sobą okna głównego. Ustawienia, kreator importu i **tworzenie** vaultu zostają przy oknie głównym — przyciski tam są, a kliknięcie jednego z nich przywołuje okno główne na wierzch i otwiera go **tam**. Wszystko, co dotyczy Twojej pracy, jest takie samo w obu: edycja, zapisywanie, wyszukiwanie i stan synchronizacji na pasku stanu. Szerokość pasków bocznych i to, co zwinąłeś, należą osobno do każdego okna.

**Dana treść jest zawsze otwarta tylko w JEDNYM oknie.** Otwórz notatkę, która jest już gdzieś wyświetlana, a to okno wysunie się na wierzch. To celowe: dwa edytory na tym samym pliku to najpewniejszy sposób na utratę pracy. Pisanie wiadomości jest wyjątkiem — pisanie dwóch wiadomości naraz jest normalne.

**Pinezka** w tytule okna trzyma je na wierzchu, podczas gdy pracujesz w drugim.

Przy następnym uruchomieniu wraca każdy vault, który miał okno, a jego okna dodatkowe wracają tam, gdzie były. Jeśli wolisz inaczej: **Ustawienia → Uruchamianie i zachowanie → Uruchamianie**. **Niewysłana wiadomość** nigdy nie jest przywracana — to, co znajduje się w oknie tworzenia wiadomości, żyje w pamięci, a okno twierdzące, że to zachowało, byłoby gorsze niż brak okna. O tym, co pokazują okna, decyduje **Przy uruchomieniu** w tej samej grupie: **Tak, jak zostawiono** ponownie otwiera karty z ostatniego razu, **Pusty obszar roboczy** zaczyna bez kart — rozmiar okna i paski boczne zostają. Dotyczy to tylko uruchomienia; vault otwarty później przynosi swoje karty.

## Kilka vaultów naraz

Dwa vaulty obok siebie — praca i prywatne, projekt i archiwum — potrzebują dwóch okien: **jedno okno pokazuje dokładnie jeden vault**. Otwórz drugie okno (paleta poleceń → **Otwórz drugie okno**) i przełącz jego vault w lewym dolnym rogu. Od tej chwili oba działają: własne wyszukiwanie, własna synchronizacja, własne przypomnienia.

- **Każdy vault synchronizuje się osobno.** Stan na pasku stanu zawsze należy do vaultu okna, w którym właśnie jesteś.
- **To samo konto w obu vaultach jest w porządku.** Plainva odnawia logowanie raz i przekazuje je drugiemu vaultowi, zamiast pozwalać, by oba się nawzajem unieważniały.
- **Vault wewnątrz innego vaultu zostaje odrzucony.** Jeśli folder znajduje się **wewnątrz** vaultu, który jest już otwarty — albo odwrotnie — Plainva zgłasza to i wyjaśnia dlaczego: oba obserwowałyby i synchronizowały te same pliki.
- **Ten sam vault w dwóch oknach** jest dozwolony; okna go współdzielą, a notatka nadal otwiera się zawsze tylko w jednym z nich.
- **Ostatnie spojrzenie go zamyka.** Gdy żadne okno nie patrzy już na dany vault, Plainva go odkłada — to, co jest właśnie zapisywane, zostaje najpierw dokończone.

## Paski i obszary

Pasek akcji zupełnie po lewej, karty lewego panelu, sekcje nad drzewem plików i sekcje prawego panelu — wszystkie działają tak samo.

Pasek akcji oferuje **Nowa notatka**, **Nowy folder** i **Nowa baza danych (.base)**. Wszystkie trzy tworzą nowy element w **wybranym folderze** drzewa plików; jeśli wybrany jest plik — w folderze tego pliku; jeśli nic nie jest wybrane — na najwyższym poziomie. **Notatka dzienna** nie stosuje się do tej zasady — zawsze trafia do folderu wskazanego dla niej w ustawieniach. Jeśli nie potrzebujesz jednej z tych trzech opcji, ukryj ją.

**Na miejscu:** naciśnij i przytrzymaj przycisk lub nagłówek sekcji i przeciągnij go w nowe miejsce — zwykłe kliknięcie nadal po prostu go uruchamia, a jeśli podczas przytrzymywania przewijasz, po prostu przewijasz (przeciąganie zostaje anulowane). `Esc` anuluje trwające przeciąganie. **Kliknięcie prawym przyciskiem** oferuje te same akcje bez przytrzymywania: **W górę**, **Ukryj** i **Dostosuj paski…**.

**W jednym miejscu:** w **Ustawienia → Vault → Paski i obszary** wszystkie pięć pasków znajduje się jeden pod drugim — również pasek nawigacji telefonu, który dzięki temu ułożysz na dużym ekranie. Każdy to **jedna** lista z linią podziału: wszystko powyżej jest widoczne, wszystko poniżej jest ukryte. Tutaj przenosisz wpisy za pomocą uchwytu przeciągania — na tej stronie porządkuje się listę, a dokładnie do tego służy uchwyt. Gdy przeciągniesz w stronę górnej lub dolnej krawędzi, strona przewija się razem z tym, dzięki czemu wpis może przejść z samego dołu na sam szczyt w jednym ruchu. **Rozmieść paski …**, przycisk z suwakami na końcu górnej grupy paska akcji, otwiera tę stronę bezpośrednio.

Dwóch rzeczy celowo nie można ukryć: **Pomoc** i **Ustawienia** na dole paska akcji oraz karta **Pliki** lewego panelu. Wszystko inne możesz ukryć; ukryte akcje paska pozostają dostępne z **palety poleceń** (`Ctrl+P`). Sekcje prawego panelu, które nie mają nic do pokazania dla otwartej notatki, w ogóle się nie pojawiają.

Układ należy do vaultu i przenosi się na inne urządzenia (patrz [Konfiguracja synchronizacji](Sync_Setup.md)). Vault, który nie został dostosowany, stosuje Twój **układ domyślny** — ustaw go przyciskiem **Zapisz jako domyślne**, a **Przywróć domyślne** przywraca do niego dostosowany vault.

## Dostosowywanie interfejsu

- **Przełączanie pasków bocznych** za pomocą dwóch przycisków na pasku tytułu lub `Ctrl+Alt+B` (lewy) / `Ctrl+Alt+R` (prawy) — świetne do skupionego pisania. Plainva zapamiętuje ten stan.
- **Paleta poleceń**: `Ctrl+P` otwiera **Polecenia** — wpisz i naciśnij `Enter`, aby uruchomić (nowa notatka, notatka dzienna, podział, paski boczne, **Utwórz kopię zapasową teraz** i wiele więcej).
- **Gęstość**: w **Ustawienia → Aplikacja → Wygląd** wybierz między **Komfortowy** a **Kompaktowy** — Kompaktowy zagęszcza listy, menu i wiersze tabel; treść notatek pozostaje bez zmian.
- **Koloruj tagi**: w **Ustawienia → Aplikacja → Wygląd** włącz **Koloruj tagi**, a każdy tag dostanie kolor wynikający z jego nazwy — tagi zagnieżdżone dzielą kolor tagu najwyższego poziomu — w notatkach, właściwościach, bazach danych i na liście tagów. Domyślnie wyłączone; dotyczy tego urządzenia i niczego nie zapisuje.
- **Linki**: w **Ustawienia → Aplikacja → Wygląd** wybierasz wygląd: **Linki do notatek** (**Podkreślone**, **Z tłem**, **Tylko kolor**, **Dyskretne**) i **Linki do sieci** (**Podkreślone**, **Tylko kolor**); zdanie poniżej pokazuje wybór. Domyślnie oba są podkreślone; dotyczy tego urządzenia.
- **Własny motyw**: karta **Mój motyw** w **Ustawienia → Aplikacja → Wygląd** wybiera motyw, a ołówek na niej otwiera jego stronę: nastrój (jasny/ciemny), tło z ograniczonego zakresu jasności, dowolny akcent, zaokrąglenie (czcionki wybiera się na karcie **Czcionki** na tej samej stronie). Kolory tekstu Plainva wyprowadza sama, więc tekst nigdy nie znika w tle; zbyt blady akcent jest poprawiany do co najmniej 3:1, a edytor o tym informuje. W telefonie te same ustawienia są na ekranie **Wygląd**. Jasny i ciemny nastrój zachowują własne kolory, a narożniki są wspólne. Zapisany nastrój pozostaje bez zmian. Drugi jest początkowo propozycją i zostaje zapisany dopiero po wyraźnym przyjęciu. Z oboma nastrojami tryb **System** podąża za urządzeniem. Dopóki strona **Mój motyw** jest otwarta, cała aplikacja pokazuje wybrany nastrój, także jeszcze nieprzyjętą propozycję; po jej opuszczeniu znów obowiązuje ustawienie **Tryb**, a podgląd niczego nie zapisuje. Jeśli wygląd ma tylko jeden nastrój, **Tryb** jest ustalony — drugi przyjmiesz na stronie **Mój motyw**.
- **Osobista synchronizacja wyglądu**: na stronie własnego motywu włącz **Synchronizuj przez ten sejf**. Na każdym urządzeniu wybierz odblokowany sejf i włącz synchronizację ustawień. Jeden sejf jest źródłem Twojego wyglądu; inni członkowie nie muszą go używać. Odebrany wygląd zostaje przyjęty, a jeśli go nie ma, udostępniany jest lokalny. Jednoczesne zmiany zachowują oba warianty do wyboru. Wyłączenie synchronizacji zachowuje lokalny wygląd. Czcionki i wybór innego motywu nie są synchronizowane tym przełącznikiem.
- **Czcionki**: w **Ustawienia → Aplikacja → Wygląd** karta **Czcionki** ustawia czcionki dla **Interfejsu**, **Treści** i **Kodu** (domyślna motywu, szeryfowa, bezszeryfowa, o stałej szerokości lub nazwa dowolnej zainstalowanej czcionki) oraz **Rozmiar czcionki treści** (12–24 px) — rozmiar skaluje tylko edytor i widok czytania; interfejs pozostaje bez zmian.
- **Lista czcionek**: pod **Niestandardowa…** znajduje się lista czcionek Twojego systemu, każdy wiersz w swojej czcionce; niezainstalowana czcionka informuje o tym i nie da się jej wybrać. Pole nazwy poniżej przyjmuje każdą inną zainstalowaną czcionkę.
- **Powiększenie interfejsu**: skaluje CAŁY interfejs między 80 % a 150 % — w **Ustawienia → Aplikacja → Wygląd** lub przez `Ctrl+Plus`/`Ctrl+Minus` (`Ctrl+0` przywraca wartość domyślną).
- **Animacje**: **System** działa jak system operacyjny („ogranicz ruch”), **Włączone** pokazuje przejścia i animacje mimo to, **Wyłączone** je usuwa — w **Ustawienia → Aplikacja → Wygląd**, na telefonie w **Ustawienia → Wygląd**. Wybór dotyczy tego urządzenia. Wskaźniki ładowania i paski postępu poruszają się także przy **Wyłączone**: pokazują, że coś jest w toku.
- **Okna dialogowe i powiadomienia bez natywnych okienek**: potwierdzenia pojawiają się jako okna dialogowe Plainva w stylu Twojego motywu (destrukcyjne akcje mają czerwony przycisk), krótkie komunikaty jako dyskretne powiadomienia w prawym dolnym rogu — koniec z systemowymi wyskakującymi okienkami.

## Graf

Przez **Ctrl/Cmd+Shift+G** (lub sekcję **Graf** w prawym pasku bocznym) widzisz swój sejf jako mapę: foldery jako bąbelki, notatki jako węzły, relacje jako oznaczone etykietami krawędzie — łącznie z trybem porządkowania i podróżą w czasie. Szczegóły: [Graf](Graph.md).

## Pamięć prawego panelu

Sekcje, które nie mają nic do pokazania dla otwartej notatki — **Konspekt**, **Linki zwrotne**, **Właściwości**, **Bazy danych** — w ogóle się nie pojawiają, zamiast stać tam wyszarzone. Cały prawy panel pamięta jedną globalną preferencję dla notatek; widoki pełnoekranowe bez kontekstu notatki zamykają go tylko tymczasowo.

**Gdy przeciągniesz panel, zwężając go**, zmienia się on w trzech krokach, dzięki czemu nic się nie psuje. Liczy się szerokość samego panelu — to, czy jego zawartość się przewija, niczego nie zmienia — a nowe okno otwiera go na 300 px:

- **280 px i więcej** — jak zwykle.
- **232–280 px** — każdy wiersz umieszcza nazwę nad wartością zamiast obok niej (właściwości tak samo jak pola bazy danych), długie wartości zawijają się, sekcje stają się bardziej zwarte.
- **poniżej 232 px** — kalendarz pokazuje **jeden tydzień zamiast miesiąca** (siedem dni, numer tygodnia poniżej z prawej); siatka miesiąca miałaby tu komórki o szerokości 14 pikseli i przestałaby być kalendarzem. Graf robi się krótszy, a linki zwrotne pokazują nazwę pliku bez linii ze ścieżką.

Prawy panel nie może zejść poniżej **200 px** — poniżej tej wartości żadna sekcja nie jest użyteczna. Lewy panel wciąż schodzi do 150 px, bo nazwy plików po prostu są ucinane.

## Zobacz też

- [Notatki i Markdown](Notes_and_Markdown.md) — wszystko o pisaniu
- [Skróty klawiszowe](Keyboard_Shortcuts.md)
- [FAQ i rozwiązywanie problemów](FAQ.md)

## Przenoszenie karty z powrotem

W osobnym lub drugim pełnym oknie kliknij kartę prawym przyciskiem i wybierz **Wróć do głównego okna**. Tekst, zaznaczenie, widok, przewinięcie, historia i przypięcie zostają zachowane. Karta źródłowa zamyka się dopiero po potwierdzeniu. Bez potwierdzenia karta i szkic pozostają dostępne. Jeśli notatka zostanie w międzyczasie przemianowana lub przeniesiona, w tym lub innym oknie, karta dotrze pod nową nazwą; jeśli powrót się nie powiedzie, okno dialogowe poda przyczynę. Jeśli główne okno musiałoby w tym celu przełączyć vault, a jest w nim otwarta wiadomość z niezapisanymi danymi, nie przyjmuje karty: wychodzi na pierwszy plan i informuje o tym, a karta zostaje tam, gdzie jest. Zmiana nazwy, przeniesienie lub usunięcie w jednym oknie dociera do każdego okna: otwarte karty pokazują nową nazwę razem z tekstem, który nie był jeszcze zapisany; karta usuniętej notatki zamyka się, chyba że zawiera niezapisany tekst. Zakładki są aktualizowane we wszystkich oknach.

## Zakładki folderów

Dodaj zakładkę z menu kontekstowego pliku lub folderu. Zakładki folderów mają ikonę folderu: na telefonie otwierają folder, a na komputerze rozwijają go w drzewie. Zmiany nazw i przenoszenie w Plainva aktualizują też zakładki podfolderów i plików. Brakujące cele pozostają oznaczone; usuń te zakładki świadomie. Aby zmienić kolejność, przeciągnij zakładkę na jej miejsce w pasku bocznym — albo naciśnij `Alt+↑` / `Alt+↓` na wierszu z fokusem; na telefonie nagłówek **Zakładki** otwiera listę, na której przeciągasz uchwyt na końcu wiersza.

Przy otwarciu sejfu Plainva przejmuje zakładki plików i folderów z Obsidian, także z grup — każdą tylko raz: zakładka usunięta w Plainva nie wraca, a dodana później w Obsidian i tak się pojawi. Typ i ścieżka zapobiegają duplikatom. Plik Obsidian pozostaje bez zmian. Profile ustawień przenoszą foldery osobno; starszy profil bez tego pola zachowuje istniejące zakładki folderów.

<!-- planner-capture-2026-09-20 -->
## Lista zadań ze wszystkich Twoich notatek

[Widok zadań](Tasks.md) zamienia pola wyboru w Twoich notatkach oraz wpisy z bazy zadań w jedną listę zadań: **Dziś** z zaległymi na górze, **Nadchodzące**, **Skrzynka** i **Ukończone**. Pole szybkiego dodawania rozumie całe zdanie — `Zadzwonić do dentysty jutro 9:30 !!` — i pokazuje, co zrozumiało, zanim cokolwiek zapisze.
