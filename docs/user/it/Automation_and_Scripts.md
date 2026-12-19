# Automazione e script

Ultimo aggiornamento: 2026-12-19

Plainva non ha un sistema di plugin che esegue codice di terze parti. È invece il vault stesso a fare da interfaccia di estensione: le tue note sono semplice Markdown, i database sono puro YAML (`.base`), e le [convenzioni OKF](OKF.md) danno a ogni file una struttura prevedibile. Qualsiasi cosa sia in grado di leggere e scrivere file — uno script shell, un programma Python, uno strumento CLI, un job pianificato o un agente IA — può estendere, generare o riorganizzare il tuo vault senza bisogno di un'unica API specifica di Plainva.

Questa pagina spiega come farlo **in sicurezza**. Il formato esatto di ogni file, a livello di byte, è documentato separatamente nella [File Format Reference](File_Format_Reference.md); questa pagina ne è il compagno pratico: le regole, il flusso di lavoro e cosa consegnare a un assistente IA.

Plainva può anche eseguire nell'app piccoli script scritti da te: in un ambiente chiuso che raggiunge le tue note solo attraverso gli strumenti dell'assistente IA — leggendole, oppure lasciando una proposta su cui decidi tu — e non tocca mai un file. È una cosa diversa dagli script di questa pagina, che lavorano sui file dall'esterno — vedi [Script](AI_Scripts.md).

## Perché file invece di una sandbox per plugin

- **Sicurezza.** Un sistema di plugin a codice esegue il programma di qualcun altro dentro il tuo editor, con accesso alle tue note. I semplici file non richiedono questo tipo di fiducia: uno script tocca solo la cartella verso cui lo indirizzi, con i normali permessi del tuo sistema operativo.
- **Longevità.** Il formato sopravvive all'app. Un file Markdown generato con uno script cinque anni fa si apre ancora oggi — in Plainva, in Obsidian, in qualsiasi editor di testo. Non esiste un'API di plugin da deprecare.
- **Il formato è il contratto.** Poiché il formato su disco è aperto e documentato, l'"API" è stabile e ispezionabile. Puoi confrontarla con un diff, versionarla in Git e ragionarci sopra.

Se vuoi qualcosa che Plainva non fa di serie, non aspetti un plugin — scrivi un piccolo script che agisce sui file.

## Leggere un vault in sicurezza

Tutto è testo UTF-8:

- **Note (`.md`)** — un blocco opzionale di frontmatter YAML (tra due righe `---` in cima) contiene le proprietà; segue il corpo Markdown. Analizza il frontmatter con qualsiasi libreria YAML.
- **Database (`.base`)** — puro YAML che descrive viste sulle note. I *valori* non sono mai nella `.base`; vivono nel frontmatter delle note.
- **Struttura** — i tag sono `#tag` nel corpo del testo o `tags:` nel frontmatter; i link sono `[[Note]]` (wiki link) o `[text](path.md)`. Le attività sono voci di elenco `- [ ]` / `- [x]`.

Leggere non richiede mai particolare attenzione — i file di testo non possono essere "corrotti" leggendoli. Le regole seguenti riguardano tutte la *scrittura*.

## Scrivere un vault in sicurezza

Segui queste regole e Plainva (e Obsidian) accetteranno le tue modifiche senza problemi. Plainva osserva la cartella del vault: una scrittura esterna viene rilevata e re-indicizzata automaticamente, di solito entro un secondo.

1. **Scrivi in UTF-8.** Dai a un file nuovo terminatori di riga LF e nessun BOM: è così che scrive Plainva stesso. Un file che ha già terminatori di riga CRLF o un BOM può tenerli: Plainva legge entrambi e li lascia come sono, anche quando la nota viene modificata o sincronizzata. L'eccezione è un ritorno a carrello da solo come terminatore di riga — quello dei vecchi file Mac: Plainva legge un file del genere, ma lo salva con LF la prima volta che lo modifica. Ciò che non sa leggere è un'altra codifica — UTF-16 o Windows-1252, che alcuni strumenti Windows scrivono come impostazione predefinita. Plainva non apre un file così: mostra **Questo file non è testo** e lo offre al programma di sistema (**Apri nell'app predefinita**; sul telefono **Condividi**), e niente in Plainva vi scrive sopra un testo — né un salvataggio, né una proprietà, né un link che una rinomina riscrive. La **Cronologia delle versioni** lo conserva byte per byte, e ripristinarlo o duplicarlo ne copia i byte. Per modificarlo in Plainva, salvalo in UTF-8 nell'altro programma. Se un altro programma salva un file in un'altra codifica mentre hai modifiche non salvate al suo interno, Plainva conserva le tue modifiche accanto a esso come file `.CONFLICT`; il confronto offre quindi **Sostituisci il file attuale con la copia in conflitto**, **Conserva entrambi i file** ed **Elimina la copia in conflitto**. La sincronizzazione lo trasferisce comunque intatto — byte per byte, come un'immagine: non viene unito, e se due dispositivi lo hanno modificato contemporaneamente, la tua versione viene conservata come file `.CONFLICT`.
2. **Scrivi in modo atomico.** Scrivi in un file temporaneo nella stessa cartella, poi rinominalo sopra il file di destinazione. Una nota scritta solo a metà (ad esempio dopo un arresto anomalo) è peggio di nessuna modifica. Plainva stesso scrive ogni nota in questo modo.
3. **Conserva il frontmatter OKF e le chiavi sconosciute.** Mantieni `type` e `okf_version` quando riscrivi una nota, e non scartare mai le chiavi del frontmatter che non riconosci — falle sopravvivere invariate. Non "ripulire" chiavi che non capisci.
4. **Non toccare mai `.plainva/`.** Quella cartella contiene l'indice locale di Plainva, i backup, i fissaggi del grafo e lo stato di sincronizzazione. Non fa parte dei tuoi contenuti e i tuoi script non devono mai scriverla né sincronizzarla. Non va nemmeno in Git; l'unica eccezione, i commenti senza spazio di lavoro, è spiegata in [Fare il backup del vault con Git](Git_Backup.md).
5. **Rispetta le regole della `.base`.** Una `.base` usa solo le quattro chiavi di primo livello di Obsidian (`filters`, `formulas`, `properties`, `views`); ogni vista richiede un `name`; i filtri sono a radice singola. Tutti i dati specifici di Plainva vanno sotto sotto-chiavi annidate `plainva:`. La [File Format Reference](File_Format_Reference.md#database-base) contiene il contratto completo, incluso un esempio di relazioni a due vie.
6. **Non entrare in conflitto con l'editor.** Se una nota è aperta *e* ha modifiche non salvate in Plainva, evita di riscriverla da uno script nello stesso momento. Plainva ha un risolutore di conflitti come rete di sicurezza, ma il percorso più pulito è lasciare che l'app salvi per prima (oppure modificare note che al momento non sono aperte).

## Casi d'uso

Alcuni compiti comuni, tutti semplici operazioni sui file:

- **Creare note in blocco** — genera file `.md` con un blocco di frontmatter OKF (`type`, idealmente `generated: { by: <tuo-strumento>/<versione>, at: … }`, oltre alle tue proprietà) e un corpo Markdown. Da OKF 0.2, `okf_version` appartiene solo all'`index.md` radice, non alle note. Plainva le indicizza non appena compaiono.
- **Generatori di note giornaliere o report** — uno script pianificato che scrive una nota datata nella tua cartella delle note giornaliere, compilata a partire da un'altra fonte.
- **Scansioni delle proprietà** — leggi il frontmatter di ogni nota, trasforma un campo, riscrivilo (in modo atomico, conservando le chiavi sconosciute).
- **Esportazione / pubblicazione** — leggi il vault e rendilo in HTML, un sito statico o un PDF. Solo lettura — nessuna regola di cui preoccuparsi.
- **Manutenzione dei link** — riesamina i link `[[Note]]` e i `tags:` e produci un report, oppure correggili direttamente.

Mantieni gli script idempotenti quando possibile: eseguirli due volte non dovrebbe duplicare i contenuti.

## Consegnare il vault a un assistente IA

Un agente IA con accesso in lettura/scrittura a una cartella del vault è esattamente il caso per cui questo design è pensato. Perché funzioni correttamente:

1. **Dagli la [File Format Reference](File_Format_Reference.md).** È scritta per un lettore automatico: il contratto del frontmatter OKF, la serializzazione proprietà→YAML, lo schema `.base` completo con le sue regole rigide di Obsidian, il contratto di `index.md` e le regole di sicurezza — tutto ciò di cui un agente ha bisogno per modificare i file senza romperli.
2. **Puntalo sulla cartella del vault, non sulla cartella `.plainva/`.** Chiarisci che `.plainva/` è vietata.
3. **Chiedi modifiche atomiche e minime.** Un agente che riscrive un'intera nota per cambiare una sola proprietà dovrebbe conservare il resto del frontmatter e del corpo del testo invariato.
4. **Dagli le istruzioni già pronte.** Plainva fornisce un [modello `AGENTS.md`](../../agents/AGENTS.md) per la radice del vault e una skill nel formato Agent Skills ([`plainva-vault/SKILL.md`](../../agents/skills/plainva-vault/SKILL.md)); entrambi riportano le regole di questa pagina nella forma che leggono gli agenti.
5. **Rispetta la regola di privacy.** Le note contrassegnate con `plainva: { ai: { cloud: deny } }`, e le cartelle indicate così in `.agent/policy.yml`, non devono andare a un modello nel cloud — vedi la [Guida al formato dei file](File_Format_Reference.md).

Poiché il contratto è un documento e non un'API in esecuzione, le stesse istruzioni funzionano con qualsiasi assistente, offline o online.

**Leggere senza toccare i file.** Un'app di IA di questo computer — Claude Code, Claude Desktop, un editor — può anche leggere il vault tramite Plainva invece che dalla cartella: vede solo le cartelle che hai consentito, valgono le regole sulla privacy e da sola non modifica nulla: al massimo propone modifiche, dove glielo consenti. Vedi [Collegare app di IA](Connect_AI_Apps.md).

**Cosa salta una scrittura diretta.** Plainva nota le modifiche fatte dall'esterno e le sincronizza, ma non salva una copia del testo che un agente sostituisce: la cronologia delle versioni contiene solo ciò che ha scritto Plainva. Per modifiche più grandi, tieni il vault sotto controllo di versione ([Git](Git_Backup.md)).

## Sicurezza in breve

- UTF-8, senza BOM, LF.
- Scrivi in modo atomico (file temporaneo + rinomina).
- Conserva `type`, `okf_version` e le chiavi sconosciute.
- Non scrivere mai in `.plainva/`.
- Lascia stare `.agent/` salvo richiesta; rispetta `cloud: deny`.
- `.base`: quattro chiavi di primo livello, viste con nome, filtri a radice singola, sotto-chiavi `plainva:` per tutto il resto.
- Il vault è osservato — le modifiche esterne compaiono automaticamente in Plainva.

## Vedi anche

- [File Format Reference](File_Format_Reference.md) — il formato esatto su disco di ogni file
- [OKF](OKF.md) — l'Open Knowledge Format che dà ai file la loro struttura prevedibile
- [Database (.base)](Databases_Base.md) — come funzionano le viste `.base`
