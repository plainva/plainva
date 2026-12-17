# Dziennik

Stan na: 2026-12-16

Dziennik to szybki sposób na zapisanie czegoś bez otwierania notatki: myśl, telefon, zdanie o dniu. Każdy wpis to zwykły wiersz listy z godziną — `- 14:05 Router stoi w piwnicy` — pod nagłówkiem **dzisiejszej notatki dziennej**. Nie ma nowego formatu pliku ani bazy danych: wpisy żyją w Twoich notatkach dziennych, czytelne w dowolnym edytorze i zgodne z wtyczkami Obsidian do prowadzenia dziennika (Thino, Knomo).

## Pisanie wpisu

Jedno pole, jeden **Enter**. Godzinę stempluje Plainva; Ty wpisujesz tylko tekst. Tagi, linki i drugi wiersz po prostu dopisujesz — tekst to zwykły Markdown. Po `[[` pole podpowiada notatki, a po `#` tagi, tak jak edytor: `Enter` lub `Tab` przyjmuje zaznaczoną podpowiedź, `Esc` zamyka listę.

- **Na komputerze:** `Ctrl+Shift+J` otwiera pole **Wpis dziennika** z dowolnego miejsca w Plainvie. To samo pole znajduje się w menu **＋** paska bocznego, w palecie poleceń i w menu zasobnika systemowego (**Wpis dziennika**). `Enter` zapisuje, `Shift+Enter` zaczyna nowy wiersz, `Esc` zamyka; jeśli coś już wpisano, Plainva najpierw pyta **Odrzucić wpisane dane?** — tak jak **Anuluj** i każde inne okno dialogowe, w którym piszesz.
- **Na telefonie:** przycisk **＋** oferuje **Wpis dziennika**; ekran dziennika ma własny przycisk pióra. Długie przytrzymanie ikony aplikacji również oferuje **Wpis dziennika** — na Androidzie jako skrót aplikacji, na iOS jako szybka akcja. `Enter` pozostaje tam złamaniem wiersza; **Zapisz wpis** zapisuje.
- **Z arkusza udostępniania (telefon):** wybierz Plainva i zaznacz **Do dziennika** — tekst i link stają się wpisem, udostępnione pliki trafiają do folderu załączników i zostają osadzone.
- **Przez Siri i Skróty (iPhone, iPad):** powiedz „Dodaj wpis do dziennika w Plainva” albo użyj czynności **Dodaj wpis do dziennika**. Plainva zapisze wpis przy następnym otwarciu, z minutą, w której został powiedziany — zob. [Aplikacja mobilna](Mobile_App.md).
- **Ze zdjęciem:** pole na telefonie ma przycisk **Dodaj zdjęcie**; na komputerze wklejasz obraz ze schowka do pola. Zdjęcie trafia tam, gdzie inne załączniki, i zostaje osadzone we wpisie.

Jeśli dzisiejsza notatka dzienna jeszcze nie istnieje, zostaje utworzona po drodze — z Twojego szablonu notatki dziennej, bez zadawania jego pytań. Po zapisaniu komunikat mówi **Wpis zapisany** i oferuje **Cofnij**.

Pole robi jedno: wpis dziennika. Pod nim **Utwórz zamiast tego zadanie** przekazuje wpisany tekst do [widoku zadań](Tasks.md), gdzie zadanie powstaje jak zwykle, i zamyka pole. Chip **Jako zadanie** to co innego: zostawia wpis w dzienniku i daje mu pole wyboru (`- [ ] 14:05 zamówić część`), więc widać go też w widoku zadań w sekcji **Z notatek**. Pole wyboru chipa pozostaje puste, dopóki go nie wybierzesz.

## Widok dziennika

**Otwórz dziennik** (pasek akcji na komputerze, **Obszary** na telefonie lub paleta poleceń) pokazuje wszystkie dni jako jeden strumień: najnowszy dzień na górze, w obrębie dnia najpierw najnowszy wpis. Linki się otwierają, tagi są pigułkami, osadzony obraz pokazuje się jako podgląd, a długi wpis jest zwinięty — **Więcej** go otwiera.

- **Strumień czy karty:** przełącznik w nagłówku widoku — **Strumień** i **Karty** — pokazuje te same wpisy w dwóch formach. Strumień czyta dzień w dół, ściana kart pozwala objąć tydzień; każdy dzień ma własną ścianę z linią nad nią. Karty potrafią to, co wiersze: dotknięcie otwiera miejsce w notatce, prawy przycisk albo długie przytrzymanie otwiera te same akcje, a pola zadań się odhacza. Wybór zapamiętuje **urządzenie**.
- **Szukaj i filtruj:** pole wyszukiwania przeszukuje wczytane dni; chipy **Wszystkie**, **Tylko zadania** i najczęstsze tagi zawężają strumień. Kliknięcie tagu we wpisie filtruje według niego.
- **Starsze dni:** Plainva wczytuje ostatnie 14 dni, które mają wpisy. **Wczytaj starsze** pobiera kolejny odcinek; **Przejdź do dnia** otwiera wybór daty, w którym dni z wpisami są oznaczone, i wczytuje tak daleko wstecz, jak sięga wybrany dzień.
- **Otwórz notatkę** w nagłówku dnia otwiera tę notatkę dzienną; kliknięcie wpisu otwiera notatkę w tej linii.
- **Pola wyboru** wpisów zadań można odhaczyć bezpośrednio w strumieniu. Zachowują się tak jak w widoku zadań, wraz z datą ukończenia i kolejnym wystąpieniem zadania powtarzającego się.

Każdy wpis ma menu (kliknięcie prawym przyciskiem lub **⋯** na komputerze; **⋯**, długie przytrzymanie lub przesunięcie na telefonie): **Edytuj** zmienia tekst na miejscu i zachowuje godzinę, **Kopiuj** kopiuje tekst, **Zamień na zadanie** dodaje pole wyboru, a **Zamień z powrotem na wpis** je usuwa, **Pokaż w notatce** przeskakuje do wiersza, **Usuń** usuwa wpis — z **Cofnij** w komunikacie, który następuje potem. Jeśli przy **Edytuj** zmieniłeś tekst lub **Jako zadanie**, a potem przechodzisz do innego obszaru, cofasz się lub zamykasz widok, Plainva najpierw pyta, na komputerze i na telefonie; spacje na brzegach się nie liczą.

Wpisy jednego dnia widać też tam, gdzie patrzysz na ten dzień: jako sekcję **Dziennik** w prawym panelu na komputerze (dla dnia otwartej notatki dziennej, inaczej dziś) i na **Dzisiaj**, na komputerze i na telefonie: stoją tam w strumieniu dnia między spotkaniami i zadaniami, o swojej godzinie. W panelu to sekcja jak każda inna: zwija się, pamięta to, można ją ukryć i startuje zamknięta. Jej wiersze mają jedną linię: nic się tam nie obsługuje, każdy wiersz zaczyna się przy tej samej krawędzi, a zadanie nosi z prawej spokojny znak zamiast pola wyboru (odhaczysz je w strumieniu albo w notatce). Ołówek w nagłówku otwiera zwykłe pole **Wpis dziennika** dokładnie dla tego dnia, a **Wszystkie dni** prowadzi do strumienia.

## Dzisiaj na komputerze

**Dzisiaj** pokazuje jeden dzień na jednej powierzchni — na komputerze jako kartę, na telefonie jako osobny ekran ([Aplikacja mobilna](Mobile_App.md#dzisiaj)). Otwierasz go z lewego paska akcji (słońce) albo z palety poleceń (**Otwórz Dzisiaj**). Nagłówek podaje dzień dużymi literami, a nad nim **Dzisiaj**, **Wczoraj** albo **Jutro**, jeśli to jeden z nich. Obok stoi tydzień tego dnia: kliknięcie wybiera dzień, kropka oznacza dni z notatką dzienną. Strzałki przechodzą do dnia poprzedniego i następnego, **Data …** otwiera wybór daty (dni z notatką dzienną są oznaczone, **Dziś** wraca do dzisiaj), **Nowe wydarzenie** (kalendarz z plusem) otwiera, gdy masz konto kalendarza, kalendarz z nowym spotkaniem tego dnia o 09:00, a **Wpis** stawia kursor w wierszu wpisywania dziennika. Bez wybranego dnia widok przechodzi do nowego dnia dziennika (o północy albo na ustawionej granicy dnia); wybrany dzień zostaje.

Po lewej dzień stoi jako jeden strumień: spotkania, zadania z godziną i wpisy dziennika w kolejności, w jakiej się dzieją — całodniowe spotkania na górze, a przy tej samej godzinie spotkanie przed zadaniem, zadanie przed wpisem. Wpis, który piszesz po północy, przed granicą dnia, stoi na końcu swojego dnia. To, co minęło, cofa się w tło; spotkanie, które wciąż trwa, nie. Dziś czerwona kropka z godziną oznacza miejsce teraz, a w nim stoi wiersz wpisywania; w każdy inny dzień stoi on pod ostatnim wierszem. Enter zapisuje wpis, **Jako zadanie** robi z niego zadanie, **Utwórz zamiast tego zadanie** przekazuje tekst do widoku zadań. Po Enter pole od razu się opróżnia; dopóki wpis nie jest zapisany, stoi przygaszony tuż nad wierszem wpisywania, a pod nim **Zapisywanie...**. Jeśli nie da się go zapisać, znika stamtąd, a jego tekst wraca do pola. Jeśli wpis nie zostanie zapisany po opuszczeniu **Dzisiaj**, Plainva otwiera okno **Wpis dziennika** z jego tekstem, gdy tylko jego vault jest otwarty; wpis zostaje zapisany z godziną, o której go wpisałeś. Jeśli tymczasem jednak jest już w notatce dziennej, okno się nie pojawia. W spoczynku wiersz wpisywania to tylko pole; gdy ma kursor albo coś w nim jest, pojawiają się godzina, cel, **Jako zadanie**, notatka głosowa i **Utwórz zamiast tego zadanie**. Trafia on do notatki dziennej dnia, dla którego zacząłeś go pisać, nawet jeśli w międzyczasie przeszedłeś do innego dnia albo zmienił się dzień dziennika; wiersz pod polem podaje notatkę dzienną, wyróżnioną, gdy to nie jest pokazany dzień. Jeśli opuszczasz **Dzisiaj** z tekstem w wierszu albo ze zmienionym wpisem, Plainva najpierw pyta — raz, jak okno wpisywania. Wpisy, które wciąż się zapisują, trafiają do notatki dziennej, gdy tylko zostaną zapisane: Plainva czeka na nie przy zamykaniu i nie pyta o nie. W długim dniu dziś to, co minęło, zwija się; **Pokaż n wcześniejszych wpisów** pokazuje te wiersze znowu, razem ze spotkaniami i zadaniami. Po prawej stoi to, co nie ma godziny: pod **Bez godziny** dziś najpierw zaległe, z **od** i jego datą w kolorze ostrzeżenia, potem zadania dnia bez godziny; pod spodem **Notatka dzienna** z pierwszymi słowami i **Otwórz** albo **Utwórz** oraz notatki **Edytowane tego dnia**. W wąskim panelu ta kolumna stoi pod strumieniem. Sekcja bez treści dla danego dnia mówi o tym, zamiast znikać.

Pole przed zadaniem odhacza je; kliknięcie zadania otwiera je, pole wyboru w jego wierszu. Prawy klik — albo Shift+F10 na wierszu — otwiera menu wiersza: przy zadaniu **Otwórz**, **Ukończone**, **Zmień termin**, **Ustaw priorytet** i, przy polu wyboru, **Ustaw stan** (przeniesienie do bazy danych, powtarzanie i blokowanie czasu oferuje widok zadań); przy edytowanej notatce **Otwórz**, **Otwórz w nowej karcie**, **Otwórz w podziale (po prawej)** i **Usuń**; przy wpisie dziennika to samo menu co w dzienniku. Spotkanie otwiera kalendarz w swoim dniu z podglądem. **Nowe wydarzenie** w nagłówku otwiera kalendarz z nowym spotkaniem tego dnia o 09:00, które tam zapisujesz.

## Jak wpis jest przechowywany

```markdown
## Journal

- 09:12 Zadzwoniłem do warsztatu #klient
- [ ] 10:30 Zamów część zamienną
- 14:05 Router stoi w piwnicy
  Klucz jest u pani Berger.
```

- Wpisy są dopisywane na końcu sekcji, więc plik czyta się chronologicznie; widok pokazuje najnowszy na górze.
- Nagłówek to domyślnie **Journal** i można go zmienić dla każdego vaulta w **Ustawienia → Vault → Notatki dzienne i dziennik** (**Nagłówek dziennika**; na telefonie w **Ustawienia → Notatki dzienne i dziennik**). Jego poziom nie ma znaczenia. Jeśli nagłówek nie istnieje, Plainva dodaje `## Journal` na końcu notatki. Zmiana ustawienia nie zmienia nazwy istniejących nagłówków.
- **Dzień kończy się o** (to samo miejsce w ustawieniach) przesuwa granicę dnia później: przy **04:00** wszystko, co napiszesz między północą a czwartą, należy jeszcze do poprzedniego dnia — wpis trafia do wczorajszej notatki dziennej i zachowuje swój prawdziwy czas (`- 01:30 …`). Nagłówek dnia w dzienniku mówi wtedy **do 04:00**. Granica dotyczy notatki dziennej i dziennika, **nie** kalendarza ani terminów zadań: spotkanie o 01:30 w środę pozostaje w środę. Domyślnie jest to **Północ**; ustawienie należy do sejfu i obowiązuje na wszystkich urządzeniach.
- **Nastrój:** jeśli ustawienie **Nastrój: właściwość notatki dziennej** (to samo miejsce) nosi nazwę — na przykład `nastroj` — nagłówek dnia w dzienniku pokazuje pięć kropek i oceniasz dzień jednym naciśnięciem. W notatce dziennej stoi wtedy `nastroj: 4`; naciśnięcie bieżącej wartości ją kasuje. Tę samą właściwość można prowadzić w bazie jako kolumnę typu **Ocena** i tam sortować. Zostaw puste, a ten sejf nie ocenia dni.
- **Notatka głosowa**: ikona mikrofonu w polu zapisu nagrywa. W trakcie widzisz upływający czas i masz dwa wyjścia: **Odrzuć** wyrzuca nagranie, **Dołącz** zapisuje je w folderze załączników i dodaje do wpisu. Nazwa pliku niesie datę i godzinę (`Notatka głosowa 2026-09-22 1430.m4a`). Plainva prosi o dostęp do mikrofonu przy **pierwszym** dotknięciu, nigdy przy starcie, i nic nie nagrywa, dopóki sam nie zaczniesz; nagranie zostaje w Twoim sejfie i nigdzie nie wędruje. Nagranie jest plikiem `.m4a` (AAC) wszędzie tam, gdzie urządzenie potrafi go nagrać — to format, który czytają aplikacje do transkrypcji i komunikatory; gdzie system nie oferuje nagrywania AAC, jest plikiem `.webm`, który Plainva i Obsidian odtwarzają tak samo.
- **Miejsce:** domyślnie wyłączone. Włącz **Pozwól dodawać miejsce do wpisów dziennika** (**Ustawienia → Edytor i notatki → Dziennik**), a pole zapisu zyska drugi przycisk; jedno naciśnięcie dodaje Twoje współrzędne do wpisu we własnym wierszu: `📍 52.5200, 13.4050`. Cztery miejsca po przecinku to około jedenastu metrów — dość na budynek, za mało na pokój. Nazwę miejsca możesz dopisać sam albo usunąć wiersz; Plainva nie pyta o nią żadnej usługi online. **Nic nie jest zapisywane po cichu**: żadnej historii, żadnej mapy, żadnego śledzenia w tle — tylko ta jedna pozycja w chwili naciśnięcia. System pyta o zgodę przy pierwszym naciśnięciu. Na telefonie przycisk jest zawsze; na komputerze tylko tam, gdzie system operacyjny daje aplikacji pozycję.
- Plainva odczytuje też `- 14:05:30 Tekst` (z sekundami) oraz wpisy z polem wyboru, i kontynuuje listę tak, jak zapisuje ją Twoja notatka (`-`, `*` lub `+`, z pustymi liniami między wpisami lub bez nich). Istniejące wiersze nigdy nie są przeformatowywane.
- Zmiana, której nie da się bezpiecznie umieścić — na przykład dlatego, że blok kodu w sekcji nigdy nie został zamknięty — jest odrzucana z komunikatem, a pole zachowuje Twój tekst.
- W bardzo dużej notatce dziennej zdarzają się rzadkie przypadki, w których Plainva nie może z pewnością znaleźć sekcji dziennika. Wtedy niczego nie zapisuje i informuje o tym, a **Dzisiaj** i dziennik podają powód, zamiast pokazywać pusty dzień.

Dokładny format znajdziesz w [Dokumentacji formatu plików](File_Format_Reference.md).

## Dwa urządzenia jednocześnie

Jeśli dwa urządzenia dodają wpisy do tej samej notatki dziennej, zanim się zsynchronizują, to **nie jest konfliktem**: Plainva scala wpisy według godziny, a każda linia obu urządzeń zostaje zachowana. Dotyczy to też sytuacji, gdy oba urządzenia utworzyły notatkę dnia niezależnie od siebie. Każda inna jednoczesna zmiana notatki jest obsługiwana tak samo ostrożnie jak dotychczas (zobacz [Zgodność synchronizacji](Sync_Compatibility.md)).

## Globalne szybkie zapisywanie (komputer, opcjonalnie)

W **Ustawienia → Uruchamianie i zachowanie → Globalne szybkie zapisywanie** możesz włączyć **Zapisuj z dowolnego miejsca systemowym skrótem klawiszowym**. Skrót — domyślnie `Ctrl+Alt+J` (`Cmd+Option+J` na macOS) — otwiera wtedy małe okno z polem wpisu, nawet gdy z przodu jest inna aplikacja, dopóki Plainva działa (także w zasobniku systemowym). `Enter` zapisuje wpis w dzisiejszej notatce dziennej vaulta otwartego w Plainvie i zamyka okno; `Esc` odrzuca.

- **Zmień** rejestruje nowy skrót: naciśnij żądaną kombinację z `Ctrl`, `Alt` lub klawiszem Windows/Command. **Przywróć domyślny** przywraca wartość domyślną.
- Jeśli inna aplikacja już używa tego skrótu albo system go nie akceptuje, Plainva mówi to pod przełącznikiem, zamiast zostawiać skrót, który nic nie robi.
- Pod **Wayland** (Linux) system nie daje aplikacjom skrótu systemowego; Plainva mówi to i niczego nie rejestruje. Wpis w zasobniku systemowym i `Ctrl+Shift+J` prowadzą do tego samego pola.
- Skrót należy do urządzenia i nie jest częścią profilu ustawień.
