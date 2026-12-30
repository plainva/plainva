# FAQ i rozwiązywanie problemów

Stan na: 2026-12-30

Odpowiedzi na najczęstsze pytania — od zgodności z Obsidian, przez pliki konfliktów, po kopie zapasowe.

## Podstawy

### Gdzie znajdują się moje dane?

Wyłącznie u Ciebie: vault to zwykły folder z plikami Markdown na Twoim komputerze. Plainva nie prowadzi własnego serwera i nie przechowuje kopii nigdzie indziej. Jeśli synchronizujesz, dane idą bezpośrednio między Twoim komputerem a *Twoim* magazynem (Twoim Nextcloud, Twoim OneDrive, Twoim bucketem…). Dane dostępowe znajdują się w pęku kluczy systemu operacyjnego.

### Czy mogę używać Plainva i Obsidian równolegle?

Tak — to jedna z podstawowych obietnic, z jednym uczciwym zastrzeżeniem. Plainva zapisuje zwykły Markdown ze standardowym frontmatter; wszystko specyficzne dla Plainva jest zgrupowane pod kluczami `plainva:` (w notatkach i plikach `.base`), które Obsidian przy otwieraniu plików po prostu ignoruje. Obsidian pokazuje klucz `plainva` jako nieedytowalny obiekt w swoich właściwościach — to nieszkodliwe. Widoki dostępne tylko w Plainva, jak Tablica lub Kalendarz, pojawiają się w Obsidian jako zwykła tabela.

Zastrzeżenie: **otwieranie jest zawsze bezpieczne, edytowanie nie zawsze.** Istniejący vault Obsidian można bez ryzyka otworzyć i edytować w Plainva — nic nie jest migrowane ani przeformatowywane. Ale gdy vault korzysta z funkcji Plainva (rozszerzeń baz danych, takich jak tablice, relacje czy kolumny odwrotne, oraz zarządzanych plików `index.md`), edytowanie właśnie tych plików w Obsidian może zepsuć funkcjonalność Plainva, ponieważ Obsidian nie zna rozszerzeń `plainva:`. Notatki bez rozszerzeń Plainva można edytować wszędzie i zawsze. Przy pierwszym użyciu takiego rozszerzenia wskazuje na to dialog przypominający (**Rozszerzenie Plainva**); można go wyłączyć w **Ustawienia → Aplikacja → Uruchamianie i zachowanie**.

### Czy Plainva modyfikuje mój istniejący vault?

Nie bez pytania. Istniejące pliki są dotykane tylko wtedy, gdy wyraźnie uruchomisz akcję (np. [konwersję OKF](OKF.md) — z podglądem i kopiami zapasowymi). Tylko nowo utworzone pliki automatycznie otrzymują mały nagłówek frontmatter OKF.

## Pliki i edycja

### Coś usunąłem/usunęłam — czy to zniknęło?

Nie, podwójnie: przed każdym usunięciem Plainva zapisuje plik jako migawkę — kliknięcie prawym przyciskiem myszy na nazwę vaultu → **Przywróć usunięte pliki…** przywraca go w aplikacji. Dodatkowo usunięte pliki i foldery trafiają do kosza systemu operacyjnego (w przypadku całych folderów kosz jest głównym sposobem odzyskania). Szczegóły: [Backup i historia wersji](Backups_and_Versioning.md).

### Czy istnieją starsze wersje moich notatek?

Tak: Plainva automatycznie tworzy wersje plików podczas edycji. Kliknięcie prawym przyciskiem myszy na plik → **Historia wersji…** pokazuje wszystkie migawki wraz z widokiem porównania i opcją **Przywróć**. Dodatkowo Plainva codziennie tworzy kopię zapasową całego vaultu jako plik ZIP poza folderem vaultu. Szczegóły: [Backup i historia wersji](Backups_and_Versioning.md).

### Dlaczego moja index.md jest tylko do odczytu?

Została wygenerowana przez Plainva i jest automatycznie aktualizowana (rozpoznawalne po banerze „Ten plik index.md jest zarządzany przez Plainva…”). **Edytuj mimo to** przekazuje ją na stałe pod Twoją ręczną opiekę — nie będzie już aktualizowana automatycznie. Szczegóły: [OKF](OKF.md).

### Co się dzieje przy zmianie nazwy właściwości w bazie danych?

Nowa nazwa jest zapisywana we frontmatter **każdej pasującej notatki** (po potwierdzeniu, ze wskaźnikiem postępu). Ta sama zasada dotyczy usuwania: checkbox **Usuń również z frontmatter notatek** czyści przy okazji notatki źródłowe. Obie operacje działają więc na Twoich plikach — dokładnie do tego służą.

### Czy mogę cofnąć konwersję OKF?

Przed każdą zmianą kreator tworzy kopię zapasową pliku w `.plainva/backups/okf-conversion-<znacznik-czasu>/`. Końcowy raport podaje dokładny folder; stamtąd możesz skopiować z powrotem pojedyncze pliki. Skorzystaj też z **Podglądu (bez zmian)** przed konwersją.

### Notatka utworzona z szablonu nie pojawia się w widoku Zadania

Notatka utworzona z szablonu do wersji 0.8.5 włącznie — także notatka dzienna — mogła odziedziczyć po swoim szablonie ustawienie, które ukrywa jej zadania. Wyszukaj w vaulcie `"tasks: false"` — **z** cudzysłowami, w przeciwnym razie znajdziesz też notatki, w których oba słowa pojawiają się tylko przypadkowo. W wynikach ten wiersz znajduje się we frontmatter pod blokiem `plainva:`; usuń tam `tasks: false` (oraz `templateFor:`, jeśli występuje), a notatka wróci. W samych szablonach zostaw ten wiersz — tam jest jego miejsce. Notatki nowo utworzone z szablonu już tego nie dziedziczą. Widok zadań sam znajduje teraz takie notatki: komunikat nad zadaniami je wymienia, a **Usuń klucze…** usuwa oba klucze z tych, które zaznaczysz.

## Synchronizacja

### Notatka zniknęła po przeniesieniu lub zmianie nazwy

Przy synchronizacji przez WebDAV lub S3 Plainva 0.8.3 usuwała zsynchronizowaną notatkę, którą przeniesiono lub której nazwę zmieniono w aplikacji: pierwszy cykl synchronizacji po tej operacji uznawał notatkę w nowym miejscu za usuniętą na serwerze i usuwał ją tutaj — tuż przed wysłaniem przeniesienia. W przypadku Google Drive, Dropbox i OneDrive zdarzało się to tylko od czasu do czasu. W 0.8.3 kolejny cykl usuwał następnie notatkę także na serwerze. Plainva 0.8.4 naprawia to na komputerze i na telefonie.

**Zaktualizuj każde urządzenie, które pracuje z tym samym vaultem.** Urządzenie z wersją 0.8.3 nadal usuwa zsynchronizowane notatki, które są na nim przenoszone lub którym zmienia się nazwę, i powiela usunięcia bez pytania.

Jeśli Cię to spotkało, notatka nadal istnieje w maksymalnie trzech miejscach:

- **Migawka w vaulcie.** Zanim Plainva usunie plik, zapisuje go jako `.plainva/backups/<folder>/<nazwa>.md.<znacznik czasu>.bak`, gdzie `<folder>` to folder, *do którego* przeniesiono notatkę. Na komputerze: kliknięcie prawym przyciskiem myszy na nazwę vaultu → **Przywróć usunięte pliki…**; na telefonie: **Ustawienia** → **Backup i historia wersji** → **Przywróć usunięte pliki**. Lista pokazuje notatkę pod nową ścieżką, a **Przywróć** odkłada ją tam z powrotem. Plik `.bak` to zwykły tekst, więc można go też otworzyć w dowolnym menedżerze plików lub edytorze tekstu.
- **Kosz systemowy** (komputer): sam plik trafił do kosza systemu operacyjnego.
- **Kosz Twojego serwera**, jeśli notatka została usunięta również tam (na przykład w Nextcloud wśród usuniętych plików).

Jeśli w wersji 0.8.3 przeniesiono lub zmieniono nazwy innych zsynchronizowanych notatek, warto poszukać ich w tych samych miejscach.

### Czym jest plik .CONFLICT?

Jeśli ten sam plik został zmieniony jednocześnie tutaj i na innym urządzeniu, Plainva najpierw próbuje automatycznie scalić obie wersje. Jeśli nie jest to możliwe, **Twoja** wersja jest bezpiecznie zapisywana jako plik `.CONFLICT` obok oryginału — nic nigdy nie ginie. Pliki konfliktów są oznaczone w drzewie plików; kliknięciem prawym przyciskiem wybierasz **Zachowaj tę wersję** (wersja konfliktu zastępuje oryginał) lub **Odrzuć konflikt**.

Aby to rozwiązać, **Porównaj wersje** (prawy przycisk na pliku konfliktu, baner w notatce lub okno błędu synchronizacji) pokazuje obie wersje obok siebie — notatkę po lewej, kopię po prawej — z wyjściami **przyjmij**, **zachowaj obie**, **odrzuć kopię** i **później**; na komputerze prawą stronę można też scalać wiersz po wierszu. Każde wyjście, które coś odrzuca, najpierw pyta.

### Moje logowanie do Google ciągle wygasa

Przy konfiguracji „Bring Your Own” Twój projekt Google pozostaje w trybie testowym; Google kończy wtedy sesję po 7 dniach. Plainva odnawia tokeny automatycznie w tle, ale po wygaśnięciu pomaga **Zaloguj się ponownie** na stronie konta w sekcji **Konta w chmurze**. Szczegóły: [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Mój vault znajduje się w folderze OneDrive/Dropbox/iCloud i Plainva zachowuje się dziwnie

Ustaw folder vaultu w kliencie synchronizacji dostawcy na „zawsze przechowuj na tym urządzeniu” / „dostępny offline”. Pliki zastępcze typu online-only (Files On-Demand, „online-only”) zakłócają indeksowanie i synchronizację. Szczegóły: [Zgodność synchronizacji](Sync_Compatibility.md).

### Jestem offline — co dzieje się z moimi zmianami?

Są zapisywane lokalnie jak zwykle i gromadzone w kolejce; gdy tylko połączenie wróci, Plainva przesyła je automatycznie. Pasek stanu pokazuje **Online**/**Offline**.

### Pasek stanu pokazuje Offline, mimo że mam internet

Wtedy sama synchronizacja jest zerwana — często dlatego, że logowanie wygasło lub zmieniły się dane dostępowe (np. w Google Drive). Kliknij **Offline** na pasku stanu lub trójkąt ostrzegawczy obok nazwy vaultu: okno dialogowe pokazuje dokładny komunikat błędu, a **Otwórz ustawienia synchronizacji** prowadzi do ustawień synchronizacji; strona konta w sekcji **Konta w chmurze** pokazuje jego stan i oferuje **Zaloguj się** lub **Zaloguj się ponownie** wprost w swoim nagłówku. Każde kliknięcie od razu uruchamia też nową próbę synchronizacji.

### Dlaczego brakuje dostawcy X (Proton, Tuta, iCloud Drive …)?

Plainva łączy się z każdym dostawcą, który oferuje otwarty interfejs (IMAP, CalDAV, WebDAV, S3 lub udokumentowane API). Niektóre usługi po prostu nie oferują dostępu dla innych aplikacji — to nie jest wybór Plainva: **Proton Mail** jest szyfrowany end-to-end i obsługuje IMAP wyłącznie przez lokalnie uruchomiony, płatny Proton Mail Bridge (istnieje do tego ustawienie wstępne); Proton Calendar i Proton Drive nie mają użytecznego interfejsu. **Tuta** celowo nie oferuje ani IMAP, ani CalDAV. **iCloud Drive** nie ma interfejsu dla aplikacji innych firm (iCloud **Mail** i **Kalendarz** działają natomiast przez kafelek Apple). **Baidu Netdisk/TeraBox** i **NAVER MYBOX** zamknęły lub wyłączyły swoje interfejsy dla niezależnych deweloperów. Jeśli brakuje Ci dostawcy z otwartym interfejsem, daj nam znać na GitHubie.

## Aplikacja

### Co robi F5, i gdzie jest menu kontekstowe przeglądarki?

Plainva to aplikacja desktopowa, a nie strona internetowa. Dlatego `F5` (i Ctrl+R) nie odświeża okna — to odrzuciłoby otwarte karty i niezapisane zmiany. Zamiast tego klawisz **wczytuje vault ponownie**: Plainva uzgadnia indeks z folderem, a w przypadku vaultów online pobiera też pliki z chmury. Wbudowane menu kontekstowe WebView pozostaje ukryte; kliknięcie prawym przyciskiem myszy na zaznaczonym tekście nadal oferuje **Kopiuj**, a drzewo plików, karty i tabele zachowują własne menu kontekstowe.

### Dlaczego nie widzę od razu plików utworzonych zewnętrznie?

Zwykle Plainva sama zauważa, gdy inny program zmienia coś w folderze Twojego vaultu. Gdy to zawiedzie — na przykład na dyskach sieciowych, w folderach w chmurze albo gdy plik pochodzi z innego komputera — użyj **Wczytaj vault ponownie**:

* `F5` lub okrągła strzałka w nagłówku drzewa plików,
* **Wczytaj ten folder ponownie** w menu kontekstowym folderu (szybsze przy bardzo dużych vaultach),
* polecenie **Wczytaj vault ponownie** w palecie poleceń (`Ctrl/Cmd+P`).

Plainva pokazuje wtedy krótki raport: ile plików było nowych, zmienionych lub usuniętych — oraz **które wpisy zostały pominięte**. Pominięty folder jest najczęstszym powodem, dla którego plik nigdy „nie dociera": Plainva nie mogła go odczytać (brak uprawnień, odłączony dysk sieciowy) albo folder odsyła sam do siebie w kółko. Przy vaultach online raport dodatkowo informuje, że zażądano pełnej synchronizacji z chmurą.

Dodatkowo Plainva uzgadnia stan automatycznie za każdym razem, gdy wracasz do okna z innego programu (co najwyżej co 30 sekund; chmura co najwyżej co 5 minut). Jeśli plik mimo to pozostaje niewidoczny, użyj **Odbuduj indeks od zera** w Ustawienia → Vault → Konserwacja.

### W wyszukiwaniu, tagach lub bazach danych brakuje części mojego vaultu

Podczas wczytywania vaultu Plainva podąża za linkami tak jak system: link do folderu jest czytany jako ten folder, a link do pliku jako ten plik — na komputerze i w folderze wybranym na iPhonie. To, czego nie da się odczytać, pomija i nazywa: link do miejsca, którego nie ma na tym urządzeniu (na przykład folder, który istnieje tylko na innym komputerze i dotarł tu jako link) lub folder bez dostępu. Powiadomienie nazywa je raz — **pominięto w indeksie wyszukiwania** — a reszta vaultu jest indeksowana jak zwykle. Nic, co leży pod takim wpisem, nie jest traktowane jako usunięte — ani przez indeks, ani przez synchronizację zaszyfrowanej przestrzeni roboczej.

Jeśli indeksu w ogóle nie da się zaktualizować, powiadomienie podaje powód (**Nie udało się zaktualizować indeksu wyszukiwania: …**); vault pozostaje otwarty z tym, co indeks już zawiera, a przy następnym wczytaniu vaultu Plainva spróbuje ponownie. Na telefonie nazwany zostaje też indeks wyszukiwania, którego nie da się otworzyć: wyszukiwanie, tagi, bazy danych, synchronizacja i kalendarz pozostają wtedy wyłączone, dopóki Plainva nie zdoła go otworzyć. W tym czasie możesz czytać, pisać i tworzyć notatki, a trafią one do synchronizacji przy następnym uruchomieniu, które otworzy indeks; w synchronizowanym vaulcie usuwanie, zmiana nazwy, przenoszenie i tworzenie folderów pozostają do tego czasu niedostępne, a pasek u góry o tym informuje.

Jeśli uszkodzona jest sama baza danych indeksu, vault się nie otwiera; ekran startowy o tym informuje i proponuje **Odbuduj indeks** (na telefonie w pasku u góry). Plainva najpierw pyta, potem odkłada uszkodzony plik na bok i buduje indeks od nowa. Żadna notatka nie zostanie usunięta, ale Plainva zapomina, na jakim etapie była synchronizacja: tam, gdzie notatka różni się na tym urządzeniu i na serwerze, w notatce znajdzie się wersja z serwera, a Twoja obok jako kopia konfliktu. Usunięte notatki mogą wrócić, także te usunięte na innym urządzeniu, o ile wciąż tu są; notatka o zmienionej nazwie może pojawić się podwójnie. Plainva przywraca konta kalendarza i zadań z synchronizacji ustawień; konta, których tam brakuje, trzeba połączyć ponownie. Zadania, których celowo nie przejęto, mogą potem znów pojawić się jako notatki. Uszkodzony plik zostaje obok nowego, z `.broken-` i datą w nazwie: w folderze danych aplikacji Plainva albo, jeśli indeks leży w folderze `.plainva` vaultu, właśnie tam. Plainva zachowuje dwa najnowsze, nigdy ich już nie otwiera i usuwa je, gdy zapomnisz vault na tym urządzeniu. Jeśli uszkodzony jest tylko indeks pełnotekstowy, vault i tak się otwiera: wyszukiwanie mówi o tym jednym zdaniem, a Plainva przy następnym otwarciu vaultu odbudowuje tylko ten indeks; po kolejnym przebiegu wyszukiwanie znów znajduje wszystko. Jeśli i to się nie uda, wyszukiwanie proponuje **Odbuduj indeks**, z wyjątkiem zaszyfrowanego obszaru roboczego. Dopóki indeks nie zostanie odbudowany, zmiany w notatkach do niego nie trafiają: linki, tagi, bazy danych i zadania pozostają w starym stanie. W zaszyfrowanym workspace Plainva nie odbudowuje bazy danych, ponieważ zawiera ona zmiany, które nie dotarły jeszcze do Twoich innych urządzeń; tak samo, gdy nie da się ustalić, czy vault nim jest. Baza danych zablokowana tylko przez inny program, pełny dysk lub brak uprawnień są opisane słowami, razem z tym, co należy zrobić.

Usuń lub napraw wpis wskazany w powiadomieniu, a potem użyj **Wczytaj vault ponownie** (na telefonie: przeciągnij listę w dół).

### Plik został przeniesiony poza Plainva

Plainva za nim podąża. Drzewo plików pokazuje plik w nowym miejscu, nawet jeśli przeniesiono go w Finderze, Eksploratorze lub innym programie. Gdy notatka jest otwarta — albo zostanie otwarta w starym miejscu, na przykład z zakładki — Plainva jej szuka: jeśli dokładnie jeden plik w innym miejscu ma tę samą treść i ten sam czas modyfikacji, karta za nim podąża, krótki komunikat podaje nowy folder, a zakładki, miejsca na tablicy korkowej i komentarze do notatki przenoszą się razem z nim. Niezapisane zmiany trafiają razem z nim w nowe miejsce. Jeśli nie jest to jednoznaczne, na przykład dlatego, że ta sama treść jest w kilku miejscach, **Przeniesiono?** pyta, który to plik, i wybierasz właściwy. Jeśli Plainva nie znajdzie żadnego, karta pokazuje dalej **Ten plik już nie istnieje**, a nieaktualny wpis w indeksie Plainva usuwa samodzielnie. Niezapisane zmiany są wtedy zachowane, a **Zapisz tutaj ponownie** odtwarza plik w starym miejscu, o ile w międzyczasie nie leży tam inny plik. Sama Plainva nigdy tam nie zapisuje. Jeśli w międzyczasie inny plik przejął tę nazwę, karta mówi **Inny plik ma teraz tę nazwę**, a **Otwórz inny plik** go otwiera; wcześniej Plainva zachowuje Twoje zmiany jako szkic. Jeśli plik usunięto w samej Plainvie, na przykład w innym oknie, widać **Ten plik został usunięty**. Dopóki wyszukiwanie przegląda jeszcze cały vault, widać **Trwa wyszukiwanie w innych miejscach vaultu…**.

To samo dotyczy otwartej karty z bazą danych (`.base`) lub obrazem, a na telefonie ekranów bazy danych i obrazu: podążają za przeniesionym plikiem, pytają **Przeniesiono?** albo pokazują **Ten plik już nie istnieje**. Zmiana w bazie danych, której plik w tym momencie zniknął, trafia razem z nim w nowe miejsce; jeśli Plainva nie znajdzie pliku, zmiana jest zachowana do wybrania **Zapisz tutaj ponownie**. Niedokończone edycje obrazu przechodzą do karty w nowym miejscu i są zapisywane dopiero po wybraniu **Zapisz**. Pliki PDF i inne pliki, które Plainva przekazuje aplikacji systemowej, nie mają karty.

Na telefonie nic nie obserwuje folderu podczas pracy. Zamiast tego Plainva ponownie wczytuje vault za każdym razem, gdy **wracasz do aplikacji** (najwyżej raz na minutę), oraz gdy **pociągasz listę w dół** — dla każdego vaulta, także tego w samej aplikacji, który na iOS pokazuje aplikacja Pliki. Przeniesiona notatka podąża tam za swoim plikiem w ten sam sposób, także otwarta; jeśli Plainva jej nie znajdzie, pojawia się **Nie znaleziono tej notatki.**

Plainva pomija pliki systemowe: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (ikony folderów), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (oba w katalogu głównym dysku w systemie Windows) oraz pliki AppleDouble, które macOS kładzie obok każdego pliku na dyskach sieciowych i pendrive'ach (`._Notatka.md`). Nie pojawiają się w drzewie plików i nie są ani wysyłane, ani pobierane. Kopia, którą wcześniejsza wersja już wysłała do chmury, pozostaje tam nietknięta. Twoja własna notatka, której nazwa po prostu zaczyna się od `._`, pozostaje widoczna — Plainva rozpoznaje pliki AppleDouble po treści, a nie po nazwie.

### Dlaczego nie widzę żadnych animacji?

Plainva respektuje ustawienie systemowe „ogranicz ruch”. Jeśli brakuje przejść i efektów (przyciski, menu i podświetlenia się nie poruszają), animacje są wyłączone w Twoim systemie operacyjnym. W systemie **Windows**: Ustawienia → Ułatwienia dostępu → Efekty wizualne → włącz **Efekty animacji**. W systemie **macOS**: Ustawienia systemowe → Dostępność → Ekran → wyłącz **Ogranicz ruch**. Aby mimo to widzieć je w Plainva, ustaw **Animacje** na **Włączone** w **Ustawienia → Aplikacja → Wygląd** (na telefonie **Ustawienia → Wygląd**); **Wyłączone** działa odwrotnie i usuwa je tylko w Plainva.

### Jak zmienić język?

**Ustawienia → Aplikacja → Wygląd → Język**; na telefonie **Ustawienia → Wygląd → Język**. Plainva mówi w dziesięciu językach: angielskim, niemieckim, hiszpańskim, francuskim, włoskim, japońskim, niderlandzkim, polskim, portugalskim (Brazylia) i chińskim uproszczonym.

### Dlaczego Plainva pokazuje 2:05 PM zamiast 14:05 (lub odwrotnie)?

Godziny podążają za Twoim urządzeniem: jeśli komputer lub telefon używa zegara 24-godzinnego, Plainva pokazuje 14:05 w każdym języku; przy 12 godzinach 2:05 PM. Nazwy dni i miesięcy oraz kolejność w dacie podążają za językiem aplikacji. Zegar zmienisz w ustawieniach daty i godziny systemu; Plainva przejmie go, gdy wrócisz do aplikacji; w Linuksie Plainva podąża za regionem formatu czasu (`LC_TIME`) i widzi zmianę po następnym zalogowaniu — przełącznik 24 godzin zegara na panelu pulpitu nie jest odczytywany. To, co jest zapisywane w notatkach (`HH:mm` we wpisach dziennika i terminach), pozostaje w formacie 24-godzinnym.

### „Sprawdź aktualizacje” niczego nie znajduje

Dopóki nie ma jeszcze publicznych wydań, sprawdzanie aktualizacji zgłasza: „Nie ma jeszcze publicznych aktualizacji (wydań).” To nie jest błąd.

### „Plainva odrzuciła aktualizację”

Zanim cokolwiek zostanie zainstalowane, Plainva sprawdza, czy pobrany plik jest podpisany kluczem projektu Plainva i to dokładnie dla oferowanej wersji. Jeśli sprawdzenie się nie powiedzie, aktualizacja zostaje odrzucona: nic nie jest instalowane, a Twoja wersja działa dalej bez zmian. Jeśli odrzucenie się powtarza, plik został zmieniony po drodze; zgłoś to jako issue.

### „Nie udało się odczytać pęku kluczy.”

Plainva nie mogła odczytać Twoich zapisanych dostępów z pęku kluczy systemu operacyjnego. W tej sytuacji Plainva niczego nie zapisuje ani nie usuwa w sekcji **Zapisane dostępy**: wszystko zostaje na miejscu. Twoje notatki pozostają czytelne i można je edytować. Synchronizacja, kalendarz i poczta czekają, aż pęk kluczy odpowie, a zaszyfrowany workspace, którego klucz leży w pęku kluczy, się nie otwiera. Odblokuj pęk kluczy albo uruchom jego usługę (status: **Ustawienia → Aplikacja → Informacje i diagnostyka → Pęk kluczy systemu**); gdy tylko odpowie, Plainva działa dalej bez ponownego uruchomienia. Urządzenie, które dotąd trzymało swoje dostępy w pęku kluczy, nadal go potrzebuje: jeśli pęk kluczy w ogóle przestanie odpowiadać, na przykład dlatego, że w tej sesji brakuje jego usługi, obecnie nie da się pracować dalej bez pęku kluczy. Urządzenia, które od początku działało bez pęku kluczy, to nie dotyczy.

### Czy są ukryte funkcje?

Gwiezdna Flota zasadniczo nie komentuje plotek. Ale podobno logo na pasku tytułu reaguje na uporczywe pukanie — a kto zna wtedy odpowiednie słowa, zobaczy potem Plainva w zupełnie nowym świetle. Niektórzy mówią: w czterech.

### Część okna pokazuje „Nie można wyświetlić tego obszaru”

Nie udało się narysować jednego obszaru: karty, sekcji paska bocznego, widoku bazy danych, wiadomości, strony ustawień, okna dialogowego albo na telefonie ekranu lub arkusza. Zastępowany jest tylko ten obszar; reszta działa dalej, a otwarta notatka zachowuje swój tekst. **Załaduj ten obszar ponownie** rysuje obszar od nowa. Jeśli nie uda się po raz drugi, komunikat to mówi i zostaje: zamknij kartę (**Zamknij kartę**) albo na telefonie dotknij **Wstecz**, a jeśli to się powtarza, uruchom Plainva ponownie. Błąd jest zapisany w **Informacje i diagnostyka**; eksport diagnostyki stamtąd nie zawiera treści notatek i pomaga przy zgłoszeniu błędu.

### Dlaczego zamykanie vaultu czasem chwilę trwa?

Przy zamykaniu, przełączaniu, ponownym wczytywaniu lub usuwaniu vaultu Plainva czeka, aż notatki zostaną zapisane, a trwający krok synchronizacji się zakończy – z jednym terminem na całe zamykanie. Jeśli trwa to dłużej niż 5 sekund, komunikat mówi, na co Plainva czeka. Po 30 sekundach Plainva przechodzi dalej i nic nie ginie: zapis, który jeszcze się nie zakończył, kończy się w tle, a tekst jest też w szkicu; niedokończony krok synchronizacji zostaje zatrzymany, a następna synchronizacja uzupełni to, czego brakuje. Vault, który przy usuwaniu wciąż się otwiera, zostaje zamknięty i usunięty, gdy tylko odpowie. Jeśli otworzysz ten sam vault ponownie, gdy wciąż się zamyka, Plainva to pokaże i otworzy go, gdy tylko się zamknie i żadne jego żądanie nie będzie już trwać u dostawcy – nigdy dwa razy naraz. Jeśli inny vault używa tego samego folderu synchronizacji, jego synchronizacja zacznie się dopiero wtedy, gdy ten vault się zamknie. Kroki, które zatrzymują synchronizację – na przykład przy konfigurowaniu szyfrowanego workspace albo zmianie hasła – również czekają najwyżej 30 sekund; potem Plainva otwiera vault ponownie i tam kończy krok. Jeśli vault zostanie w międzyczasie zamknięty lub ponownie otwarty albo nie da się go ponownie otworzyć, krok dotyczący szyfrowanego workspace lub folderu synchronizacji pokaże, jeśli w ogóle nie został wykonany albo nie został ukończony; nowego hasła ani nowego logowania to nie wstrzymuje. Jeśli synchronizacja stoi od 15 minut, pokazuje to wiersz stanu; Plainva uruchomi ją ponownie, gdy tylko zakończy się bieżący krok, a ponowne uruchomienie aplikacji kończy ją od razu.

## Zobacz też

- [Konfiguracja synchronizacji](Sync_Setup.md) i [Zgodność synchronizacji](Sync_Compatibility.md)
- [OKF](OKF.md) — konwersja, index.md, pola systemowe
