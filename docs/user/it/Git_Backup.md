# Fare il backup del vault con Git

Ultimo aggiornamento: 2026-12-19

Plainva non ha Git integrato. Puoi comunque fare da solo il backup del tuo vault con Git sul tuo computer: un vault può essere un repository Git, e Plainva non tocca la cartella `.git`. Non compare nell'albero dei file né nella ricerca, Plainva non la sincronizza, il backup ZIP la esclude e l'assistente non la vede. Git integra così il **Backup e cronologia delle versioni** di Plainva (vedi [Backup e cronologia delle versioni](Backups_and_Versioning.md)), ma non lo sostituisce.

## Prerequisiti

Git è installato sul computer (`git --version` in un terminale mostra una versione) e conosci il percorso della cartella del tuo vault.

## In cinque passi

1. **Creare il repository:** in un terminale, vai nella cartella del vault e inizializza Git:

   ```bash
   cd "/percorso/del/tuo/vault"
   git init
   ```

2. **Creare un `.gitignore`:** un file `.gitignore` nella cartella del vault con questo contenuto (il perché è spiegato sotto):

   ```gitignore
   # Plainva: indice, cronologia delle versioni, stato della sincronizzazione e account di questo dispositivo
   .plainva/
   .plainva-tmp-*
   # Obsidian, se apri il vault anche lì: il suo cestino e la disposizione per dispositivo
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # sistema operativo
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Primo backup:**

   ```bash
   git add -A
   git commit -m "Primo backup"
   ```

4. **Facoltativo: inviarlo a un servizio:** crea un repository **privato** presso un servizio Git e collegalo:

   ```bash
   git branch -M main
   git remote add origin <indirizzo del tuo repository>
   git push -u origin main
   ```

5. **Backup regolari:** `git add -A`, `git commit -m "Backup"` e, se collegato, `git push`. A mano o come attività pianificata del sistema (cron, launchd, Utilità di pianificazione).

Per recuperare uno stato precedente: `git log -- "Cartella/Nota.md"` mostra i backup di una nota, e `git restore --source <commit> -- "Cartella/Nota.md"` riscrive lo stato di uno di essi.

## Buono a sapersi

- **Git è un backup, non una sincronizzazione.** Plainva non sincronizza tramite Git e non fa commit da solo. Sul telefono, Plainva non ha Git. Se usi la sincronizzazione di Plainva, le modifiche dal telefono arrivano sul computer ed entrano nel backup successivo.
- **Un repository, un computer.** La sincronizzazione di Plainva esclude `.git`, quindi gli altri dispositivi ricevono le note senza il repository. Non portare modifiche da un secondo computer in un vault che Plainva sincronizza (`git pull`, `git merge`). Un conflitto di merge scrive marcatori come `<<<<<<<` nella nota, e la sincronizzazione porta la nota così com'è su tutti i dispositivi. Risolvi un conflitto prima che Plainva veda il file.
- **Ripristinare è una modifica come le altre.** Plainva adotta ciò che Git scrive nel vault e lo sincronizza. Lo stato precedente non lo conserva nella **Cronologia delle versioni**, che contiene solo ciò che Plainva ha scritto da sé. Fai quindi prima un commit. Se una nota è aperta con modifiche non salvate quando Git la cambia, il tuo testo resta accanto come copia di conflitto (`.CONFLICT`) dove non si può unire.
- **Nessun secondo programma di sincronizzazione su `.git`.** Se un altro programma sincronizza la stessa cartella insieme a `.git` (per esempio il client Drive, OneDrive o Dropbox del sistema, oppure Syncthing), può danneggiare il repository. Escludi lì `.git`, o non mettere il repository in una cartella del genere.
- **Git non dimentica nulla.** Una nota eliminata resta nella cronologia, come ogni allegato, e gli allegati grandi rendono il repository grande per sempre. Ciò che invii a un servizio resta lì. Le regole sulla privacy dell'assistente (`cloud: deny`) non valgono per Git.
- **`.agent/` resta dentro.** Le regole, le competenze e la memoria dell'assistente fanno parte del vault, e la sincronizzazione di Plainva le porta con sé. Plainva segue un file nuovo o modificato lì su un dispositivo solo dopo che l'hai approvato su quel dispositivo. Se i ricordi non devono finire presso un servizio, aggiungi `.agent/` al `.gitignore`; allora non viaggiano nemmeno le regole.
- **I commenti senza spazio di lavoro** si trovano in `.plainva/sync/` e con il `.gitignore` qui sopra non sono inclusi nel backup. Per includerli, sostituisci la riga `.plainva/` con queste quattro:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Non includere il resto di `.plainva/sync/`: lì ci sono anche i tuoi account e, cifrate, le password.
