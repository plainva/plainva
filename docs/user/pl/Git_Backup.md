# Kopia zapasowa vaultu w Git

Stan na: 2026-12-19

Plainva nie ma wbudowanego Gita. Możesz jednak samodzielnie tworzyć kopię zapasową vaultu w Git na swoim komputerze: vault może być repozytorium Git, a Plainva nie dotyka folderu `.git`. Nie pojawia się on w drzewie plików ani w wyszukiwaniu, Plainva go nie synchronizuje, kopia zapasowa ZIP go pomija, a asystent go nie widzi. Git uzupełnia w ten sposób **Backup i historia wersji** w Plainva (zob. [Backup i historia wersji](Backups_and_Versioning.md)), ale go nie zastępuje.

## Wymagania

Git jest zainstalowany na komputerze (`git --version` w terminalu wyświetla wersję), a ścieżka do folderu vaultu jest Ci znana.

## W pięciu krokach

1. **Utwórz repozytorium:** w terminalu przejdź do folderu vaultu i skonfiguruj Git:

   ```bash
   cd "/sciezka/do/twojego/vaultu"
   git init
   ```

2. **Utwórz plik `.gitignore`:** plik `.gitignore` w folderze vaultu o tej treści (dlaczego, opisano niżej):

   ```gitignore
   # Plainva: indeks, historia wersji, stan synchronizacji i konta tego urządzenia
   .plainva/
   .plainva-tmp-*
   # Obsidian, jeśli otwierasz vault także tam: jego kosz i układ okien na urządzeniu
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # system operacyjny
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Pierwsza kopia:**

   ```bash
   git add -A
   git commit -m "Pierwsza kopia"
   ```

4. **Opcjonalnie wyślij do usługi:** utwórz **prywatne** repozytorium w usłudze Git i połącz je:

   ```bash
   git branch -M main
   git remote add origin <adres twojego repozytorium>
   git push -u origin main
   ```

5. **Regularne kopie:** `git add -A`, `git commit -m "Kopia"` i, jeśli repozytorium jest połączone, `git push`. Ręcznie albo jako zaplanowane zadanie systemu (cron, launchd, Harmonogram zadań).

Stary stan odzyskasz tak: `git log -- "Folder/Notatka.md"` pokazuje kopie notatki, a `git restore --source <commit> -- "Folder/Notatka.md"` zapisuje z powrotem stan z jednej z nich.

## Warto wiedzieć

- **Git to kopia zapasowa, nie synchronizacja.** Plainva nie synchronizuje przez Git i sama nie tworzy commitów. Na telefonie Plainva nie ma Gita. Jeśli korzystasz z synchronizacji Plainva, zmiany z telefonu trafiają na komputer i do następnej kopii.
- **Jedno repozytorium, jeden komputer.** Synchronizacja Plainva pomija `.git`, więc inne urządzenia dostają notatki bez repozytorium. Nie pobieraj do vaultu synchronizowanego przez Plainva zmian z drugiego komputera (`git pull`, `git merge`). Konflikt scalania wpisuje do notatki znaczniki takie jak `<<<<<<<`, a synchronizacja przenosi notatkę w tej postaci na wszystkie urządzenia. Rozwiąż konflikt, zanim Plainva zobaczy plik.
- **Przywracanie to zmiana jak każda inna.** To, co Git zapisze w vaulcie, Plainva przejmuje i synchronizuje. Stanu sprzed tej zmiany nie zachowuje w widoku **Historia wersji**, bo ten zawiera tylko to, co zapisała sama Plainva. Dlatego najpierw zrób commit. Jeśli notatka jest otwarta z niezapisanymi zmianami, gdy Git ją zmienia, Twój tekst zostaje obok jako kopia konfliktu (`.CONFLICT`) tam, gdzie nie da się go scalić.
- **Żadnego drugiego programu synchronizującego na `.git`.** Jeśli inny program synchronizuje ten sam folder razem z `.git` (np. systemowy klient Drive, OneDrive lub Dropbox albo Syncthing), może uszkodzić repozytorium. Wyklucz tam `.git` albo nie umieszczaj repozytorium w takim folderze.
- **Git niczego nie zapomina.** Usunięta notatka zostaje w historii, podobnie jak każdy załącznik, a duże załączniki trwale powiększają repozytorium. To, co wyślesz do usługi, tam zostaje. Zasady prywatności asystenta (`cloud: deny`) nie dotyczą Gita.
- **`.agent/` zostaje w środku.** Reguły, umiejętności i pamięć asystenta należą do vaultu, a synchronizacja Plainva też je przenosi. Nowy lub zmieniony tam plik Plainva stosuje na urządzeniu dopiero wtedy, gdy zatwierdzisz go na tym urządzeniu. Jeśli wspomnienia nie mają trafić do usługi, dopisz `.agent/` do `.gitignore`; wtedy nie przenoszą się też reguły.
- **Komentarze bez obszaru roboczego** leżą w `.plainva/sync/` i przy powyższym `.gitignore` nie są objęte kopią. Aby je też zabezpieczyć, zastąp wiersz `.plainva/` tymi czterema:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Reszty `.plainva/sync/` nie dodawaj: są tam też Twoje konta i, zaszyfrowane, hasła.
