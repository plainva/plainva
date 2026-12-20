# Guida utente di Plainva

Ultimo aggiornamento: 2026-12-18

Questa traduzione è stata generata automaticamente — le correzioni sono benvenute.

Plainva è un editor di vault Markdown: le tue note sono semplici file Markdown in una cartella (un "vault") sul tuo computer — nessun silo di database, nessun account cloud imposto. Questa guida spiega come lavorare con Plainva e come funzionano i formati dei file.

## Sommario

| Pagina | Cosa copre |
|---|---|
| [Per iniziare](Getting_Started.md) | Aprire o creare un vault, l'interfaccia, le modalità dell'editor, le schede e la vista divisa |
| [Note e Markdown](Notes_and_Markdown.md) | Come funzionano i file Markdown: scrittura, formattazione, proprietà (frontmatter), icone, link, modelli, immagini |
| [Database (.base)](Databases_Base.md) | Visualizzare le note come un database — viste, filtri, proprietà, relazioni, nuovi elementi (simile a Notion, ma basato su file) |
| [Riferimento dei database (.base)](Base_Reference.md) | Tutto ciò che un file `.base` può contenere e cosa ne fa Plainva: chiavi, filtri, tipi di vista, riepiloghi, limiti, differenze rispetto a Obsidian |
| [Importare da un'altra app](Import.md) | Portare le note da Notion, Evernote, Google Keep, Simplenote, Logseq o una cartella Markdown — e cosa ogni importatore non può trasferire |
| [OKF](OKF.md) | L'Open Knowledge Format (0.2): `type`, i marchi di provenienza e revisione, la versione del bundle, la gestione di index.md e la conversione facoltativa del vault |
| [File Format Reference](File_Format_Reference.md) | Il formato esatto su disco di ogni file del vault — per strumenti, script o un'IA che modifica direttamente note e file `.base` |
| [Automazione e script](Automation_and_Scripts.md) | Estendere Plainva senza plugin: come script, strumenti CLI e agenti IA leggono e scrivono un vault in sicurezza |
| [Backup e cronologia delle versioni](Backups_and_Versioning.md) | Versioni automatiche dei file, ripristino (anche dei file eliminati) e backup ZIP giornalieri del vault |
| [Fare il backup del vault con Git](Git_Backup.md) | Fare anche il backup del vault con Git sul computer: passi, `.gitignore` e cosa tenere presente |
| [L'app mobile](Mobile_App.md) | Plainva su Android e iOS: struttura, modifica, database, sincronizzazione e rete di sicurezza |
| [Configurare la sincronizzazione](Sync_Setup.md) | Passo dopo passo per provider: WebDAV/Nextcloud, Google Drive, OneDrive, Dropbox, S3 |
| [Sicurezza e condivisione](Security_and_Sharing.md) | Workspace personale cifrato, recupero, migrazione e blocco |
| [Commenti e suggerimenti](Comments_and_Suggestions.md) | Commenti, modalità suggerimenti, panoramica e notifiche — in ogni vault, con o senza cifratura |
| [Compatibilità di sincronizzazione](Sync_Compatibility.md) | Quali servizi funzionano oggi — direttamente, tramite WebDAV o tramite il client desktop del provider |
| [Google Drive (BYO)](Google_Drive_BYO_Guide.md) | Configurare la sincronizzazione con Google Drive usando le tue credenziali |
| [OneDrive & Dropbox (BYO)](OneDrive_and_Dropbox_BYO_Guide.md) | Configurare la sincronizzazione con OneDrive e Dropbox usando una registrazione app personale |
| [Ricerca](Search.md) | Ricerca full-text, selettore rapido, trova e sostituisci, tag |
| [Attività](Tasks.md) | La vista delle attività di tutto il vault: ogni casella di controllo nelle tue note, con filtri per stato/tag/cartella/scadenza e spunta con un clic |
| [Assistente IA (Beta)](AI_Assistant.md) | Fare domande sulle tue note con un modello IA di tua scelta: provider e chiavi, profili, contesto, regole sulla privacy e cronologia |
| [Competenze (Beta)](AI_Skills.md) | Istruzioni per lavori ricorrenti: le quattordici incluse, le tue, l'importazione e l'approvazione di ciò che arriva prima che venga eseguito |
| [Script (Beta)](AI_Scripts.md) | Piccoli programmi che leggono il vault e calcolano un risultato: eseguirne uno, scriverne uno, cosa restituiscono i suoi strumenti, i suoi limiti e l'approvazione di ciò che arriva prima che venga eseguito |
| [Memoria (Beta)](AI_Memory.md) | Ciò che l'IA deve sapere su di te senza che tu glielo ripeta: i due posti, aggiungere voci a mano, far ricordare qualcosa all'IA, le regole, la privacy e i due file |
| [Collegare app di IA (Beta)](Connect_AI_Apps.md) | Far leggere il vault alle app di IA di questo computer (Claude Code, Claude Desktop, editor) tramite il server MCP di Plainva: attivazione, abbinamento, cartelle, cosa vede un'app, e lasciare che un'app proponga modifiche |
| [Agenti esterni (Beta)](External_Agents.md) | Avviare un agente di IA di un altro produttore nella cartella di un vault: che cosa Plainva controlla nella sua sessione e che cosa no, aggiungere un agente, l'accesso, proposte e note nuove |
| [Diario](Journal.md) | La voce rapida nella nota giornaliera di oggi: catturare da qualsiasi punto, la vista del diario su tutti i giorni, come vengono salvate le voci e la scorciatoia globale opzionale |
| [Calendario e attività esterne](Calendar_and_Tasks.md) | Collegare calendari CalDAV/Google/Microsoft, la scheda del calendario, le note delle riunioni e la sincronizzazione degli elenchi attività esterni con il database attività |
| [Cattura e-mail](Email_Capture.md) | IMAP di sola lettura: il visualizzatore sandbox, salvare le e-mail come note/.eml/attività e ottenere i contenuti senza inviare |
| [Grafo](Graph.md) | Grafo contestuale, mappa del vault con modalità di pulizia e viaggio nel tempo, grafo come vista database |
| [Scorciatoie da tastiera](Keyboard_Shortcuts.md) | Tutte le scorciatoie da tastiera in un colpo d'occhio |
| [FAQ e risoluzione dei problemi](FAQ.md) | Domande frequenti: compatibilità con Obsidian, file in conflitto, backup e altro |

## Principi fondamentali

- **I tuoi file appartengono a te.** Un vault è una semplice cartella di file Markdown. Puoi aprirla, copiarla o farne un backup con qualsiasi altro programma in qualsiasi momento.
- **Il Markdown puro è il formato canonico.** Anche le funzionalità aggiuntive (proprietà, icone, database) sono memorizzate in formati di testo aperti e leggibili.
- **Compatibile con Obsidian.** I vault Obsidian esistenti non vengono mai danneggiati né riformattati; Obsidian può aprire ogni file creato da Plainva.
