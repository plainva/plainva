# Vault mit Git sichern

Stand: 2026-12-19

Plainva hat kein eingebautes Git. Du kannst Deinen Vault aber auf Deinem Rechner selbst mit Git sichern: Ein Vault darf ein Git-Repository sein, und Plainva fasst den Ordner `.git` nicht an. Er erscheint nicht im Dateibaum und nicht in der Suche, Plainva gleicht ihn nicht ab, die ZIP-Sicherung lässt ihn aus, und der Assistent sieht ihn nicht. Git ergänzt damit die **Backup & Versionierung** von Plainva (siehe [Backups & Versionsverlauf](Backups_and_Versioning.md)), ersetzt sie aber nicht.

## Voraussetzung

Git ist auf dem Rechner installiert (`git --version` im Terminal zeigt eine Version), und Du kennst den Pfad Deines Vault-Ordners.

## In fünf Schritten

1. **Repository anlegen:** Im Terminal in den Vault-Ordner wechseln und Git einrichten:

   ```bash
   cd "/Pfad/zu/Deinem/Vault"
   git init
   ```

2. **`.gitignore` anlegen:** eine Datei `.gitignore` im Vault-Ordner mit diesem Inhalt (unten steht, warum):

   ```gitignore
   # Plainva: Index, Versionsverlauf, Sync-Zustand und Konten dieses Geräts
   .plainva/
   .plainva-tmp-*
   # Obsidian, falls Du den Vault auch dort öffnest: Papierkorb und Fensterlage je Gerät
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # Betriebssystem
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Erste Sicherung:**

   ```bash
   git add -A
   git commit -m "Erste Sicherung"
   ```

4. **Optional an einen Dienst schicken:** Lege bei einem Git-Dienst ein **privates** Repository an und verbinde es:

   ```bash
   git branch -M main
   git remote add origin <Adresse Deines Repositorys>
   git push -u origin main
   ```

5. **Regelmäßig sichern:** `git add -A`, `git commit -m "Sicherung"` und, falls verbunden, `git push`. Das geht von Hand oder als geplante Aufgabe des Systems (cron, launchd, Aufgabenplanung).

Einen alten Stand holst Du so zurück: `git log -- "Ordner/Notiz.md"` zeigt die Sicherungen einer Notiz, `git restore --source <Commit> -- "Ordner/Notiz.md"` schreibt den Stand aus einer davon zurück.

## Was Du wissen solltest

- **Git ist eine Sicherung, kein Abgleich.** Plainva gleicht nicht über Git ab und macht selbst keinen Commit. Am Telefon gibt es Git in Plainva nicht. Nutzt Du den Sync von Plainva, kommen Änderungen vom Telefon auf den Rechner und landen in der nächsten Sicherung.
- **Ein Repository, ein Rechner.** Der Sync von Plainva lässt `.git` aus, andere Geräte bekommen die Notizen also ohne Repository. Hole in einen Vault, den Plainva abgleicht, keine Änderungen von einem zweiten Rechner (`git pull`, `git merge`). Ein Merge-Konflikt schreibt Markierungen wie `<<<<<<<` in die Notiz, und der Sync trägt die Notiz so, wie sie ist, auf alle Geräte. Löse einen Konflikt auf, bevor Plainva die Datei sieht.
- **Zurückholen ist eine Änderung wie jede andere.** Was Git in den Vault schreibt, übernimmt Plainva und gleicht es ab. Den Stand davor legt Plainva dabei nicht im **Versionsverlauf** ab, denn der hält nur, was Plainva selbst geschrieben hat. Sichere deshalb vorher mit einem Commit. Ist eine Notiz gerade ungespeichert offen, wenn Git sie ändert, bleibt Dein Text, wo er sich nicht zusammenführen lässt, als Konfliktkopie (`.CONFLICT`) daneben.
- **Kein zweites Sync-Programm auf `.git`.** Gleicht ein anderes Programm denselben Ordner samt `.git` ab (etwa der Drive-, OneDrive- oder Dropbox-Client des Systems oder Syncthing), kann es das Repository beschädigen. Nimm `.git` dort aus oder lege das Repository nicht in einen solchen Ordner.
- **Git vergisst nichts.** Eine gelöschte Notiz bleibt in der Historie, ebenso jeder Anhang, und große Anhänge machen das Repository dauerhaft groß. Was Du an einen Dienst schickst, liegt dort. Die Datenschutz-Regeln des Assistenten (`cloud: deny`) gelten für Git nicht.
- **`.agent/` bleibt drin.** Regeln, Skills und das Gedächtnis des Assistenten gehören zum Vault, und der Sync von Plainva trägt sie auch. Eine dort neue oder geänderte Datei befolgt Plainva auf einem Gerät erst, wenn Du dort zugestimmt hast. Sollen die Erinnerungen nicht zu einem Dienst, schreib `.agent/` in die `.gitignore`; dann reisen auch die Regeln nicht mit.
- **Kommentare ohne Workspace** liegen unter `.plainva/sync/` und sind mit der `.gitignore` oben nicht gesichert. Willst Du sie mitsichern, ersetze die Zeile `.plainva/` durch diese vier:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Den Rest von `.plainva/sync/` nimm nicht auf: Dort liegen auch Deine Konten und, verschlüsselt, Passwörter.
