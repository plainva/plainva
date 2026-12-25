# Backup i historia wersji

Stan na: 2026-12-24

Plainva chroni Twoją pracę na dwóch poziomach: **wersje plików** (automatyczne migawki każdego pojedynczego pliku podczas edycji i usuwania) oraz **kopie zapasowe vaultu** (regularne archiwa ZIP całego vaultu, przechowywane poza folderem vaultu). Obie funkcje działają w tle bez żadnej konfiguracji i można je dostosować w ustawieniach, w sekcji **Backup i historia wersji**.

## Wersje plików (migawki)

Przed każdym zapisem Plainva zapisuje migawkę poprzedniego stanu — jako zwykłą kopię tekstową w `.plainva/backups/` wewnątrz vaultu (ten folder jest ukryty w drzewie plików, wyszukiwaniu i synchronizacji). Aby uniknąć setek kopii podczas pisania, obowiązuje **Interwał migawek** (domyślnie: najwyżej jedna nowa wersja co 2 minuty). **Usunięcie zawsze tworzy migawkę**, niezależnie od interwału.

Przechowywanie (konfigurowalne dla każdego vaultu):

- **Interwał migawek**: Przy każdej zmianie / 30 s / 1 min / 2 min / 5 min / 10 min
- **Wersje na plik**: domyślnie 100 — powyżej tej liczby najstarsze są usuwane
- **Maksymalny wiek**: domyślnie 90 dni — starsze wersje są usuwane **trwale** podczas codziennego czyszczenia („Bez ograniczeń” wyłącza tę funkcję)
- **Duże pliki**: powyżej 5 MB zachowywana jest tylko najnowsza wersja — zobacz poniżej

Podczas zmiany nazwy lub przenoszenia pliku jego historia wersji przenosi się razem z nim. Dwie rzeczy są zachowywane niezależnie od interwału migawek: plik, zanim zostanie usunięty, oraz notatka, zanim zostanie w niej zapisana zaakceptowana propozycja (zobacz [Komentarze i propozycje](Comments_and_Suggestions.md)).

**Dlaczego duże pliki są traktowane inaczej:** załącznik o rozmiarze 90 MB edytowany raz za razem mógłby wypełnić sejf setką kopii — dziewięć gigabajtów dla jednego pliku. Powyżej limitu Plainva zachowuje najnowszą wersję zamiast pełnej historii i informuje o tym raz na sejf. Notatki i zwykłe obrazy są znacznie poniżej tej granicy i nie są tym objęte. **Usunięcie jest zawsze zapisywane w całości**, niezależnie od rozmiaru: nowa wersja zapisanego pliku nadal jest na dysku, usunięty plik już nie — tam migawka to jedyna droga powrotu.

## Przeglądanie i przywracanie wersji

Kliknij prawym przyciskiem myszy plik w drzewie plików (lub jego kartę) albo użyj menu **⋮** w prawym górnym rogu edytora → **Historia wersji…** otwiera listę wersji — również dla notatki w jej własnym oknie, tam samo:

- Po lewej stronie znajduje się lista wszystkich migawek pogrupowanych według dnia, z godziną i rozmiarem.
- **Przywróć** zastępuje bieżącą treść wybraną wersją. Bez obaw: bieżący stan sam jest najpierw zapisywany jako migawka — więc przywrócenie zawsze można cofnąć.
- **Przywróć jako kopię** tworzy wersję jako nowy plik obok oryginału (`Name (Version 2026-07-05 14-30).md`), nie dotykając go.

Obrazy również mają wersje (z podglądem); pozostałe pliki binarne można przywrócić bez podglądu. Na telefonie przytrzymaj plik na liście plików i wybierz **Historia wersji…**. Wersja, którą asystent AI zapisał przez **Zastosuj od razu**, jest w historii oznaczona jako **AI**; Plainva zachowuje wersję sprzed każdej takiej zmiany (zobacz [Asystent AI](AI_Assistant.md)).

## Przywracanie usuniętych plików

Ponieważ każde usunięcie najpierw tworzy migawkę pliku, Plainva może przywrócić usunięte pliki: kliknij prawym przyciskiem myszy nazwę vaultu na górze drzewa plików → **Przywróć usunięte pliki…** (dostępne też w **Ustawienia → Vault → Backup i historia wersji → Historia wersji**). Lista pokazuje wszystkie pliki, których migawki nadal istnieją, mimo że oryginał zniknął — **Przywróć** odtwarza najnowszy stan w pierwotnej lokalizacji (foldery są odtwarzane w razie potrzeby), **Wersje…** otwiera pełną historię usuniętego pliku.

Jeśli notatka jest otwarta z niezapisanymi zmianami, gdy ją usuwasz, Plainva najpierw je zapisuje, więc jej najnowsza wersja zawiera to, co wpisałeś na końcu. Jeśli ten zapis się nie powiedzie, notatka nie zostanie usunięta.

**Usuwanie wymaga zabezpieczenia.** Usunięty plik lub folder trafia do kosza systemu operacyjnego, a z pliku Plainva dodatkowo wcześniej zapisuje migawkę, aby lista powyżej go znalazła. Tam, gdzie kosz jest niedostępny — np. na dysku sieciowym — Plainva przed trwałym usunięciem zapisuje migawkę każdego pliku, który by zniknął, także plików folderu, i o tym informuje. Dopiero gdy i tej migawki nie da się zapisać (wystarczy pełny dysk), pyta **Usunąć bez kopii zapasowej?** i wymienia pliki, które by zniknęły: **Anuluj** zachowuje wszystko, tylko **Usuń mimo to** usuwa. Telefon w ogóle nie ma kosza; tam każdy usuwany plik jest najpierw zapisywany, a to samo pytanie pojawia się, gdy to się nie uda (zob. [Aplikacja mobilna](Mobile_App.md)).

## Automatyczne kopie zapasowe vaultu (ZIP)

Dodatkowo Plainva tworzy kopię zapasową całego vaultu jako plik ZIP — domyślnie **codziennie** w tle (przy otwieraniu vaultu, jeśli ostatnia kopia zapasowa jest starsza niż 24 godziny). Chroni to nawet w przypadku utraty lub uszkodzenia samego folderu vaultu, ponieważ pliki ZIP znajdują się **poza** vaultem:

- Domyślnym miejscem docelowym jest folder danych aplikacji (widoczny w ustawieniach pod **Folder docelowy**; **Otwórz folder** prowadzi tam bezpośrednio).
- Za pomocą **Wybierz folder…** możesz zamiast tego wskazać dysk zewnętrzny lub NAS; **Domyślny** przełącza z powrotem na folder danych aplikacji. Jeśli miejsce docelowe jest obecnie niedostępne (NAS wyłączony), pasek stanu dyskretnie o tym wspomina, a Plainva ponawia próbę później.
- **Liczba przechowywanych kopii zapasowych** (domyślnie: 7) ogranicza ich liczbę; starsze pliki ZIP tego samego vaultu są usuwane automatycznie. Obce pliki w folderze docelowym nigdy nie są dotykane.
- **Utwórz kopię zapasową teraz** uruchamia kopię zapasową ręcznie w dowolnym momencie; pasek stanu pokazuje przebieg i wynik.

Pliki ZIP mają nazwę `VaultName_2026-07-05_14-30-00.zip` i zawierają wszystkie notatki, załączniki oraz konfigurację `.obsidian` — **nie** zawierają wewnętrznego folderu `.plainva` (indeks wyszukiwania jest odbudowywany przy następnym otwarciu; wersje plików celowo nie są częścią pliku ZIP).

**Przywracanie z pliku ZIP:** plik ZIP jest zupełnie zwykłym archiwum. Rozpakuj go w dowolnym miejscu i otwórz rozpakowany folder w Plainva jako vault — gotowe.

## Ustawienia w skrócie

Ustawienia → **Vault** → **Backup i historia wersji**:

| Ustawienie | Domyślnie | Znaczenie |
|---|---|---|
| **Automatyczna kopia zapasowa vaultu (ZIP)** | Włączone | Codzienny plik ZIP w tle |
| **Folder docelowy** | Folder danych aplikacji | Gdzie przechowywane są pliki ZIP, do wyboru |
| **Liczba przechowywanych kopii zapasowych** | 7 | Tyle plików ZIP jest zachowywanych |
| **Interwał migawek** | 2 min | Najwyżej z taką częstotliwością tworzona jest nowa wersja pliku podczas pisania |
| **Wersje na plik** | 100 | Górna granica na plik |
| **Maksymalny wiek** | 90 dni | Starsze wersje są usuwane trwale |

## Warto wiedzieć

- Wersje plików to zwykłe kopie w `.plainva/backups/` — w razie potrzeby można je otworzyć bez Plainva w dowolnym menedżerze plików.
- Własna synchronizacja Plainva nigdy nie przesyła `.plainva`. Jeśli synchronizujesz folder vaultu zewnętrznym klientem (np. aplikacją Nextcloud), migawki są przesyłane razem z nim — kosztuje to trochę miejsca, ale nie szkodzi.
- Konflikty synchronizacji są dodatkowo chronione za pomocą plików `.CONFLICT` (patrz [FAQ](FAQ.md)); historia wersji uzupełnia to o oś czasu każdego pliku.
- Vault możesz też samodzielnie zabezpieczać w Git; na co uważać, opisuje strona [Kopia zapasowa vaultu w Git](Git_Backup.md).

Na telefonie **Backupy ZIP** to pierwsza grupa strony **Backup i historia wersji**, a pod nią następuje **Historia wersji** z pozycją **Przywróć usunięte pliki** na końcu.

Na urządzeniu mobilnym nieudany zapis notatki zatrzymuje zmianę, ponowne wczytanie lub usunięcie vaulta. Tekst pozostaje w kolejce do ponownej próby. Notatki o tej samej nazwie w różnych vaultach mają oddzielne oczekujące zapisy i szkice. Konflikt zapisu zachowuje daną wersję tekstu; późniejsze zmiany są następnie zapisywane osobno lub w kolejnej kopii konfliktowej. Oba interfejsy wykonują zapisy i usuwanie szkiców w kolejności, aby opóźnione zakończenie nie usunęło nowszej kopii. Nieudany zapis kopii konfliktowej nie zastępuje tekstu w edytorze mobilnym.

Kopia ZIP jest uznawana za udaną dopiero po odczytaniu wszystkich wybranych plików i zapisaniu pełnego archiwum. Nieudana próba nie usuwa wcześniejszych archiwów ani nie zmienia daty ostatniej udanej kopii. Na urządzeniu mobilnym komunikat błędu automatycznej kopii podaje nazwę vaulta; przycisk **Utwórz kopię zapasową teraz** w sekcji **Backup i historia wersji** → **Backupy ZIP** uruchamia kolejną próbę. Ukryta konfiguracja użytkownika, np. `.obsidian`, jest uwzględniana na obu platformach. Katalogi `.plainva`, `.git`, `.trash` i `node_modules` są wykluczane na każdym poziomie. Przy tworzeniu kilku archiwów w tej samej sekundzie nowa nazwa otrzymuje przyrostek, np. `_001`. Po niepowodzeniu automatyczna kopia na telefonie czeka dzień, potem za każdym razem dwa razy dłużej, najwyżej tydzień, zamiast próbować ponownie przy każdym uruchomieniu; plik, który zniknie w trakcie kopii, zostaje pominięty.

Zapis jest oznaczany jako zakończony dopiero po potwierdzeniu zapisu danych. Tekst wpisany podczas zapisywania pozostaje niezapisany, dopóki nie zostanie zapisana również jego wersja. Szkice na komputerze należą do swojej sesji edytora: zakończenie starej sesji nie usuwa szkicu z nowo otwartego edytora. Gdy jednocześnie pojawiają się zmiany zewnętrzne, Plainva scala zgodne zmiany; tekst powodujący konflikt pozostaje dostępny jako szkic i kopia konfliktowa.

<!-- accounts-tasks-2026-09-11 -->
## Jasne decyzje przy porównywaniu plików

Widoczne są obie nazwy plików i lokalizacje. Potwierdzenie przed zastąpieniem wskazuje źródło i cel. Jeśli plik zmieni się w międzyczasie, porównanie zostanie wczytane ponownie.

- **Zastąp bieżący plik kopią konfliktową**: Zawartość tego pliku zostanie nadpisana: Bieżący plik  Nowa zawartość pochodzi z: kopia konfliktu  Następnie kopia konfliktowa zostanie usunięta.
- **Zachowaj oba pliki**: Ten plik pozostanie bez zmian: Bieżący plik  Kopia konfliktowa zostanie zachowana jako osobny plik: kopia konfliktu
- **Usuń kopię konfliktową**: Ta kopia konfliktowa zostanie usunięta: kopia konfliktu  Ten plik pozostanie bez zmian: Bieżący plik
- **Zdecyduj później**

Te pliki należą do różnych zadań. Zadania cykliczne o tym samym tytule mogą być osobnymi wystąpieniami. Obie zawartości zostaną zachowane jako oddzielne zadania.

**Zachowaj jako osobne zadania**

Plik zmienił się po otwarciu. Porównanie zostało wczytane ponownie. Sprawdź aktualną zawartość i wybierz ponownie.

Scalanie wiersz po wierszu to narzędzie na komputer; tu przyjmujesz jedną wersję w całości albo zachowujesz obie.

## Porównanie wybranej kopii

Wybrana wersja pokazuje dodane i usunięte wiersze względem bieżącej notatki, nawet przy ukrytym diffie. **Otwórz w nowym oknie** zachowuje dokładnie tę kopię na komputerze. Gdy zniknie, Plainva o tym informuje. Duże pliki mogą nie mieć liczby wierszy; pliki binarne nie mają porównania tekstu. Te same liczby są dostępne w pełnym porównaniu mobilnym.
