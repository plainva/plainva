# Een vault met Git back-uppen

Laatst bijgewerkt: 2026-12-19

Plainva heeft geen ingebouwde Git. Je kunt je vault op je computer wel zelf met Git back-uppen: een vault mag een Git-repository zijn, en Plainva laat de map `.git` met rust. Die verschijnt niet in de bestandsboom en niet in de zoekfunctie, Plainva synchroniseert hem niet, de ZIP-back-up laat hem weg en de assistent ziet hem niet. Git vult zo de **Backup & versiegeschiedenis** van Plainva aan (zie [Back-ups & versiegeschiedenis](Backups_and_Versioning.md)), maar vervangt die niet.

## Voorwaarden

Git is op de computer geïnstalleerd (`git --version` in een terminal toont een versie), en je kent het pad van je vault-map.

## In vijf stappen

1. **Repository aanmaken:** ga in een terminal naar de vault-map en richt Git in:

   ```bash
   cd "/pad/naar/je/vault"
   git init
   ```

2. **Een `.gitignore` aanmaken:** een bestand `.gitignore` in de vault-map met deze inhoud (waarom, zie hieronder):

   ```gitignore
   # Plainva: index, versiegeschiedenis, synchronisatiestatus en accounts van dit apparaat
   .plainva/
   .plainva-tmp-*
   # Obsidian, als je de vault ook daar opent: de prullenbak en de indeling per apparaat
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # besturingssysteem
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Eerste back-up:**

   ```bash
   git add -A
   git commit -m "Eerste back-up"
   ```

4. **Optioneel naar een dienst sturen:** maak bij een Git-dienst een **privé**-repository aan en koppel die:

   ```bash
   git branch -M main
   git remote add origin <adres van je repository>
   git push -u origin main
   ```

5. **Regelmatig back-uppen:** `git add -A`, `git commit -m "Back-up"` en, als hij gekoppeld is, `git push`. Met de hand of als geplande taak van het systeem (cron, launchd, Taakplanner).

Een oude stand haal je zo terug: `git log -- "Map/Notitie.md"` toont de back-ups van een notitie, en `git restore --source <commit> -- "Map/Notitie.md"` schrijft de stand uit een daarvan terug.

## Goed om te weten

- **Git is een back-up, geen synchronisatie.** Plainva synchroniseert niet via Git en maakt zelf geen commits. Op de telefoon heeft Plainva geen Git. Gebruik je de synchronisatie van Plainva, dan komen wijzigingen van de telefoon op de computer en gaan ze mee in de volgende back-up.
- **Eén repository, één computer.** De synchronisatie van Plainva laat `.git` weg, dus andere apparaten krijgen de notities zonder de repository. Haal in een vault die Plainva synchroniseert geen wijzigingen van een tweede computer binnen (`git pull`, `git merge`). Een merge-conflict schrijft markeringen zoals `<<<<<<<` in de notitie, en de synchronisatie brengt de notitie zoals ze is naar alle apparaten. Los een conflict op voordat Plainva het bestand ziet.
- **Terugzetten is een wijziging als elke andere.** Wat Git in de vault schrijft, neemt Plainva over en synchroniseert het. De stand daarvoor bewaart Plainva daarbij niet in de **Versiegeschiedenis**, want die bevat alleen wat Plainva zelf schreef. Maak daarom eerst een commit. Staat een notitie met niet-opgeslagen wijzigingen open wanneer Git haar wijzigt, dan blijft je tekst, waar hij niet samen te voegen is, ernaast staan als conflictkopie (`.CONFLICT`).
- **Geen tweede synchronisatieprogramma op `.git`.** Synchroniseert een ander programma dezelfde map inclusief `.git` (bijvoorbeeld de Drive-, OneDrive- of Dropbox-client van het systeem, of Syncthing), dan kan het de repository beschadigen. Sluit `.git` daar uit, of zet de repository niet in zo'n map.
- **Git vergeet niets.** Een verwijderde notitie blijft in de geschiedenis, net als elke bijlage, en grote bijlagen maken de repository blijvend groot. Wat je naar een dienst stuurt, blijft daar. De privacyregels van de assistent (`cloud: deny`) gelden niet voor Git.
- **`.agent/` blijft erin.** De regels, vaardigheden en het geheugen van de assistent horen bij de vault, en de synchronisatie van Plainva neemt ze ook mee. Een nieuw of gewijzigd bestand daar volgt Plainva op een apparaat pas als je het op dat apparaat hebt goedgekeurd. Mogen de herinneringen niet naar een dienst, zet dan `.agent/` in de `.gitignore`; dan reizen ook de regels niet mee.
- **Opmerkingen zonder werkruimte** staan onder `.plainva/sync/` en worden met de `.gitignore` hierboven niet geback-upt. Wil je ze ook back-uppen, vervang dan de regel `.plainva/` door deze vier:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Neem de rest van `.plainva/sync/` niet op: daar staan ook je accounts en, versleuteld, wachtwoorden.
