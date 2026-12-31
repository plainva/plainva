# File Format Reference

Ultimo aggiornamento: 2026-12-31

Questa pagina è il contratto esatto, così come sta su disco, per **ogni file in un vault Plainva**. È scritta in modo che uno strumento — un altro programma, uno script o un assistente IA — possa leggere e modificare in sicurezza i file del vault direttamente, senza passare dall'interfaccia di Plainva. Se usi solo l'app, non ti serve mai questa pagina; le [altre pagine della guida](README.md) coprono l'uso normale.

Tutto qui è puro testo UTF-8. Le note sono Markdown con frontmatter YAML; i database sono YAML. Niente è proprietario, niente è nascosto.

## Regole d'oro (leggi prima queste)

1. **La nota è la fonte di verità. Una `.base` è solo una vista.** I *valori* delle proprietà vivono nel frontmatter delle singole note — mai nella `.base`. Per cambiare un valore, modifica la nota.
2. **Le note restano Obsidian-native.** Nel frontmatter delle note scrivi sempre e solo scalari e liste semplici (stringa, numero, booleano, data ISO, lista YAML). Mai un oggetto annidato o un flag "attivo/selezionato" in una nota.
3. **Una `.base` usa solo le cinque chiavi di primo livello di Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian non comprende nessun'altra chiave di primo livello. Per questo tutti i dati specifici di Plainva vivono sotto sotto-chiavi annidate `plainva:`.
4. **Conserva ciò che non capisci.** Le chiavi sconosciute devono sopravvivere invariate a un ciclo di lettura/scrittura. Non "ripulire" chiavi che non riconosci.
5. **Scrivi UTF-8. Un file nuovo riceve terminazioni di riga LF e nessun BOM; un file che esiste già conserva quelle che ha.** Plainva fa lo stesso: ciò che crea inizia con LF e senza BOM, e ciò che trova conserva le sue terminazioni di riga e il suo BOM — se modifichi una nota, cambiano solo le righe che hai modificato. Un file che mescola i due tipi di terminazione di riga passa, alla prima modifica, al tipo che ha la maggior parte delle sue righe. Un ritorno a carrello da solo come terminazione di riga — quella dei vecchi file Mac — viene letto, ma non conservato: la prima volta che un file del genere viene modificato, Plainva lo salva con LF (con CRLF se la maggior parte delle altre terminazioni di riga è CRLF) e te lo segnala.

## Il vault in breve

Un vault è una cartella ordinaria. I tipi di file che incontrerai:

| File | Cos'è | Modificabile come testo |
|---|---|---|
| `*.md` | Una nota: frontmatter YAML + corpo Markdown | Sì |
| `*.base` | Una vista database sulle note (YAML) | Sì |
| `index.md` | Il sommario gestito di una cartella (nome riservato) | Sì, con cautela — vedi [index.md](#indexmd-sommario-di-una-cartella) |
| `log.md` | Nome riservato, attualmente non usato | Non toccare |
| immagini, PDF, … | Allegati | No (binario) |
| `.plainva/` | Cartella interna di Plainva (backup, stato) | **No — non toccare mai** |

I nomi riservati `index.md` e `log.md` non sono mai note normali; non creare contenuto ordinario sotto quei nomi.

File e cartelle il cui nome inizia con un punto — come `.note.md` o `.attachments/` — fanno parte del vault: Plainva li tiene nel suo indice e li sincronizza come ogni altro file, ma non li mostra, come Obsidian. Non compaiono in nessuna ricerca, elenco di file, grafo, suggerimento, elenco di backlink, elenco di tag o di attività né database. Un link che ne nomina uno lo apre comunque. La cartella `.plainva/` di Plainva e `.obsidian/` di Obsidian mantengono le proprie regole.

---

## Note (`.md`)

Una nota è un file Markdown. Un blocco opzionale di frontmatter YAML (tra due righe `---`) in cima contiene le sue proprietà; segue il corpo Markdown.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

Un blocco può essere vuoto: `---` seguito direttamente da `---` è un blocco senza proprietà, non due separatori — il testo della nota inizia alla riga successiva. Plainva non lascia alcun blocco vuoto: quando viene rimossa l'ultima proprietà, le due righe `---` spariscono con essa. Restano solo quando il testo stesso inizia con una riga `---`, che altrimenti verrebbe letta come l'inizio di un blocco. Un blocco che contiene solo un commento resta, con il commento.

Un blocco che Plainva non riesce a leggere come proprietà viene lasciato esattamente com'è: testo tra le due righe `---` che non è YAML, oppure YAML che è un elenco anziché righe `chiave: valore`. Anche una sola riga di testo, un numero o un insieme (`!!set`) tra le due linee è un blocco del genere: nemmeno la ricerca, i link e i database ne leggono proprietà. **Proprietà** lo segnala invece di non mostrare alcuna proprietà, e modificare una proprietà di una nota del genere — lì, in un database, su una bacheca appunti, nell'elenco delle attività, oppure la sua icona e il suo colore — non cambia nulla, e Plainva lo dice: **Impossibile salvare la proprietà**, seguito dal motivo. Correggi il blocco nel testo della nota e la modifica andrà a buon fine. Un singolo valore in una forma inattesa non rende illeggibile un blocco: Plainva lo legge così com'è scritto — un `tags:` vuoto è una nota senza tag, un numero tra i tag (`- 2024`) è il tag `2024`, un numero come `title` è quel titolo, e un `timestamp` che è una data è una proprietà come le altre. `tag` e `alias` al singolare sono proprietà normali — come in Obsidian dalla 1.9 —, quindi un tag è solo ciò che sta sotto `tags`.

### Campi frontmatter OKF

Plainva segue OKF (Open Knowledge Format), una convenzione minima — attualmente **versione 0.2**. È richiesto un solo campo di primo livello, tutto il resto è opzionale:

| Campo | Tipo | Significato |
|---|---|---|
| `type` | stringa | Che tipo di documento è (`Note`, `Daily Note`, `Project`, …). L'unico campo che OKF richiede davvero. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | vedi sotto | I campi di fiducia e ciclo di vita di OKF 0.2 — tutti opzionali; vedi "Fiducia e ciclo di vita" subito dopo questa sezione. |
| `okf_version` | stringa | **Solo `index.md` radice**: la versione della convenzione seguita da tutto il vault, ad es. `"0.2"` (tra virgolette perché YAML la mantenga una stringa). Fino a OKF 0.1 Plainva scriveva questo campo anche nelle singole note; da 0.2 non lo fa più. Le voci esistenti non sono un errore — l'aggiornamento del bundle può rimuoverle su richiesta. |

Un file **senza** `type` si apre comunque senza problemi; è semplicemente "non conforme a OKF". Un `okf_version` mancante da una nota — o ancora presente in una — non è una violazione. Quando crei una nuova nota, aggiungere `type` è buona pratica — non serve altro. Vedi [OKF](OKF.md) per la motivazione completa.

### Fiducia e ciclo di vita (OKF 0.2)

OKF 0.2 aggiunge cinque campi di primo livello **opzionali** con cui una nota dichiara da dove viene, se qualcuno l'ha rivista e se è ancora valida. Plainva li legge tutti; li scrive secondo regole fisse (vedi sotto).

| Campo | Forma | Significato |
|---|---|---|
| `generated` | oggetto `{ by, at }` | Chi ha prodotto la nota e quando. `at` è un istante ISO 8601 in UTC (`2026-08-21T10:11:12Z`). |
| `verified` | elenco di `{ by, at }` | Chi ha rivisto la nota. Un elenco, perché ogni revisione viene aggiunta — la cronologia delle revisioni resta; conta la voce più recente. |
| `sources` | elenco di `{ resource, id?, title?, … }` | Da cosa è stata fatta la nota. `resource` è un identificatore (un URL, `mid:<Message-ID>` di un'e-mail, un percorso file); sono ammesse altre chiavi. |
| `stale_after` | data (`2026-12-31`) o istante | Da quando il contenuto conta come obsoleto. Pura informazione — Plainva mostra un avviso e non cambia nulla. |
| `status` | `draft` \| `stable` \| `deprecated` | Lo stato del ciclo di vita. Esattamente questi tre valori; `draft` e `deprecated` compaiono come badge, `stable` resta silenzioso. |

Gli **attori** (`by` in `generated` e `verified`) seguono una convenzione: una persona è `human:<nome>`, un programma è `<produttore>/<versione>`. Plainva scrive `plainva-import/<version>`, `plainva-mail-capture/<version>`, `plainva-task-sync/<version>` e, per l'IA, `plainva-ai/<modello>` — e, per una revisione, `human:<tuo nome>`. Quando un altro autore crea la nota, questa porta il suo identificativo su questo dispositivo: `mcp:<client>` per un programma tramite il server MCP di Plainva, `acp:<agente>` per un agente esterno, `script:<nome>` per uno script.

Esempio di una nota importata e in seguito rivista:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Regole di scrittura — chi imposta cosa:**

- `generated` e `sources` sono scritti solo dai percorsi di scrittura **macchina** di Plainva: l'importatore (un istante per esecuzione; anche il rapporto di importazione lo riporta), la cattura e-mail (con `sources: [{ resource: "mid:<Message-ID>" }]` quando il messaggio ha un Message-ID stabile), la sincronizzazione delle attività (solo quando crea una nota — una sincronizzazione successiva lascia il timbro invariato), **Conserva come nota** su una risposta dell'IA (con le pagine, le note e le immagini lette come `sources`) e ogni nota e voce di database che l'IA, un programma tramite il server MCP o uno script crea come bozza — sia che la bozza la crei tu, sia che nasca subito con **Applica direttamente** (con `sources` dove la bozza ne indica). Una nota creata da un agente esterno porta solo `generated`. Una modifica a una nota esistente non timbra mai.
- `verified` è scritto solo da **Segna come revisionata** (desktop: la sezione **Fiducia e provenienza** del pannello delle proprietà; telefono: il pannello di contesto della nota) — e viene aggiunto invece di sovrascrivere.
- L'editor non tocca mai da solo nessuno di questi campi, e **le note esistenti non vengono mai timbrate a posteriori**. Un campo mancante significa solo: nessuna dichiarazione.
- `status` e `stale_after` li imposti tu (come proprietà o direttamente nel frontmatter). Un valore fuori da `draft`/`stable`/`deprecated` — ad esempio la colonna `status: Open` di un database attività — **non** è uno stato del ciclo di vita ma una proprietà ordinaria; Plainva non mostra alcun badge per esso.
- Gli strumenti e gli script che creano note dovrebbero impostare `generated` con il proprio attore (`<tuo-strumento>/<versione>`) e mantenere invariati, nel ciclo di lettura/scrittura, i campi di fiducia che non conoscono.

### Serializzazione dei valori delle proprietà

Ogni chiave del frontmatter è una proprietà. Scrivi il valore nella forma YAML nativa del suo tipo:

| Tipo di proprietà | Forma YAML | Esempio |
|---|---|---|
| Testo | stringa scalare | `title: Hello` |
| Numero | numero | `priority: 3` |
| Casella di controllo | booleano | `done: true` |
| Data | stringa data ISO | `due: 2026-07-20` |
| Data e ora | stringa datetime ISO | `at: 2026-07-20T14:30:00` |
| Elenco | lista YAML di stringhe | `authors: [Ada, Alan]` |
| Tag | lista YAML di stringhe | `tags: [project, active]` |
| Selezione / Stato | stringa scalare singola | `status: Done` |
| Selezione multipla | lista YAML di stringhe | `labels: [urgent, later]` |
| URL / Email / Telefono | stringa scalare | `site: https://example.org` |
| Relazione (singola) | **stringa** wiki-link | `project: "[[Project Alpha]]"` |
| Relazione (multipla) | lista YAML di stringhe wiki-link | `related: ["[[A]]", "[[B]]"]` |

Il valore "attivo" di una proprietà Selezione/Stato è solo quel semplice scalare. La *tavolozza delle opzioni consentite* e i loro colori **non** vivono nella nota — vivono nella `.base` che governa (vedi [Opzioni e colori](#opzioni-e-colori)). Questo mantiene la nota al 100% Obsidian-nativa.

> Metti tra virgolette i valori wiki-link (`"[[X]]"`). Un `[[X]]` senza virgolette è una sequenza flow YAML e non verrà interpretato come intendi.

### Il namespace `plainva:` nelle note

Gli extra specifici di Plainva sono raggruppati sotto un'unica chiave `plainva:` così che altri editor possano ignorarli:

| Chiave | Valore | Significato |
|---|---|---|
| `icon` | grafema emoji, oppure `lucide:<nome-kebab>` | Icona del documento (stile Notion) |
| `icon_color` | colore esadecimale (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tinta per un'icona `lucide:` (le emoji la ignorano) |
| `header_color` | colore esadecimale | Striscia di intestazione a tutta larghezza |
| `tasks` | `false` | Esclude le caselle di controllo di questa nota dalla [vista Attività](Tasks.md) |
| `templateFor` | elenco di wiki-link a file `.base` | Assegna un **modello** ai database elencati (rilevante solo per le note all'interno della cartella dei modelli) |
| `pim` | mappatura (vedi sotto) | Àncora che collega la nota a un evento di calendario, un'attività o un'e-mail esterni |
| `events` | elenco di mappature (vedi sotto) | Collega una voce di database all'appuntamento come cui è stata inserita nel calendario |
| `ai` | mappa `{cloud, web}`, ciascuno `allow` o `deny` | Regola di privacy IA di questa nota (vedi sotto) |

Tutte queste sono opzionali. Se non ne scrivi nessuna, ometti del tutto la chiave `plainva:`. I valori non validi vengono ignorati in lettura, mai trattati come errore.

`pim` è l'àncora delle integrazioni PIM (vedi [Calendario e attività esterne](Calendar_and_Tasks.md) e [Cattura e-mail](Email_Capture.md)). È una piccola mappatura scritta da Plainva quando una nota specchia un oggetto esterno: `uid` più la sua origine, e a seconda del tipo `calendar` (note delle riunioni), `kind: task` + `list` (attività sincronizzate) oppure `kind: email` + `mailbox` (e-mail catturate). Gli strumenti dovrebbero preservarla invariata; eliminare l'àncora si limita a scollegare la nota dal suo oggetto remoto (nulla viene eliminato da remoto). Esempio:

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**Cosa descrive l'origine.** Per un'attività, contano `uid` e `list` — un `uid` è univoco presso UN provider, non tra due. `provider` (`google`, `microsoft`, `caldav`) e `identity` (l'identità verificata dell'account, dove il provider ne offre una) la restringono ulteriormente, ed entrambi sopravvivono a una riconnessione. `account` è l'id LOCALE dell'account: Plainva lo scrive ancora così che le versioni più vecchie possano leggere l'àncora, ma non lo confronta più — viene coniato di nuovo a ogni connessione, ed è proprio per questo che un account riconnesso importava le sue attività una seconda volta. Se scrivi tu stesso le àncore, imposta `uid` e `list`; `provider`/`identity` sono consigliati, `account` non serve. Plainva aggiunge `recurring: true` a un'àncora di attività non appena ha visto il provider ripresentare l'attività (completata, poi riaperta con lo stesso `uid` e una data successiva — oppure, quando è il provider stesso a dire che l'attività si ripete, come fa un promemoria sull'iPhone, semplicemente aperta con lo stesso `uid` e una data successiva). La chiave è puramente informativa, non viene mai confrontata e si può rimuovere.

**Il nome del file non fa parte dell'identità.** Un'attività rispecchiata si chiama come il suo titolo (`<titolo>.md`, a parità di titolo `<titolo> 2.md` e così via); l'associazione avviene solo tramite l'ancora. Gli strumenti possono rinominare e spostare il file finché l'ancora resta. I nomi nella forma `<titolo> — <16 o 64 cifre esadecimali>.md` provengono dalle versioni di Plainva dal 12 al 24 settembre 2026: le cifre sono l'inizio di uno SHA-256 su provider, identità, lista e `uid`. La vista delle attività propone una volta di rinominarli in base al titolo, solo se le cifre corrispondono all'ancora dello stesso file.

`events` viene scritto da **Aggiungi al calendario** (vedi [Calendario e attività esterne](Calendar_and_Tasks.md)): una mappatura per ogni appuntamento come cui la voce è stata inserita nel calendario. Esempio:

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` è l'identificativo dell'appuntamento presso il provider, `account` l'identificativo locale dell'account e `calendar` il calendario in cui è stato creato. `dateField` indica la proprietà che contiene la data della voce: quando l'appuntamento viene spostato, Plainva vi scrive la nuova data. `start` è la data (`YYYY-MM-DD`) o la data e l'ora (`YYYY-MM-DD HH:MM`) scritte lì per ultime, nell'ora locale del dispositivo che le ha scritte. `at` è l'inizio dell'appuntamento come istante in UTC, al minuto, esattamente nella forma `YYYY-MM-DDTHH:MM:00Z`. Plainva lo scrive solo per un appuntamento con orario il cui inizio è un istante fisso, e mai per un appuntamento di tutto il giorno o senza un fuso orario proprio. Uno spostamento si giudica da `at`, quindi lo stesso appuntamento letto in un altro fuso orario non è uno spostamento. Plainva prende `at` solo dall'appuntamento stesso, mai da `start`.

Gli strumenti dovrebbero lasciare `at` invariato. Una voce senza `at` è stata scritta prima che `at` esistesse: Plainva confronta `start` con l'orario dell'appuntamento e, dove coincidono, completa `at` dall'appuntamento. Un valore che non ha esattamente questa forma conta come assente. Un valore in questa forma ma cambiato in un altro istante non si distingue da uno vero: la sincronizzazione successiva lo prende per uno spostamento e scrive la data effettiva dell'appuntamento, `start` e `at`. Il valore cambiato non diventa mai la data. Cambiare a mano la proprietà della data o `start` non scrive nulla nell'appuntamento. Se la voce porta `at`, la sincronizzazione successiva li lascia entrambi finché l'appuntamento stesso non si sposta. Senza `at` (un appuntamento di tutto il giorno, uno senza un fuso orario proprio, una voce più vecchia), Plainva confronta `start` con l'orario dell'appuntamento e, dove differiscono, riscrive la data dell'appuntamento. Una voce senza `uid` o `dateField` validi viene ignorata. Togliere una voce da `events` scollega solo la nota dal suo appuntamento; presso il provider non viene eliminato nulla.

`templateFor` è il contratto di campo dell'assegnazione dei modelli (vedi [Database (.base)](Databases_Base.md)): su una nota all'interno della cartella dei modelli elenca i database il cui menu **Voce** mostra il modello per impostazione predefinita. I valori sono wiki-link completi, estensione `.base` inclusa — bare (`"[[Tasks.base]]"` corrisponde al file con quel nome in qualsiasi cartella, quindi sopravvive ai semplici spostamenti di cartella) oppure qualificati con il percorso (`"[[Projekte/Tasks.base]]"` corrisponde esattamente a quel percorso). Plainva scrive link bare e li qualifica solo quando esistono due file `.base` con lo stesso nome. Uno scalare al posto di un elenco è tollerato. Quando una voce viene creata dal modello, `templateFor` — a differenza delle altre chiavi `plainva:` — **non** viene copiato nella nuova nota.

### Regola di privacy IA (`plainva.ai` e `.agent/`)

`plainva: { ai: … }` stabilisce dove può andare il contenuto della nota quando è coinvolta l'IA:

- `cloud: deny` — mai verso un destinatario IA nel cloud: né il testo, né il titolo, il nome del file, il testo di un link o un riassunto. I modelli locali sul dispositivo restano consentiti.
- `web: deny` — mai in un'attività che usa anche il web.

```yaml
plainva:
  ai:
    cloud: deny
```

Le regole per intere cartelle si trovano in `.agent/policy.yml`. Vince il valore proprio della nota, altrimenti la regola di cartella più vicina:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Oltre a `cloud` e `web`, una cartella può avere `write: direct` — **Modifica senza chiedere**: l'assistente IA può lì modificare e creare note direttamente. `write: ask` lo revoca per una sottocartella; senza la chiave ogni cartella chiede. Non è una regola sulla privacy e non compare in nessuna nota.

`true`/`false` valgono come `allow`/`deny`; qualsiasi altro valore viene ignorato e non apre mai nulla. Il resto della cartella nascosta `.agent/` — skill (`skills/<name>/SKILL.md`), memoria e note di conversazione — appartiene all'assistente di Plainva. Plainva segue un file nuovo o modificato in quella cartella solo dopo che l'utente lo ha approvato su quel dispositivo; uno strumento dovrebbe quindi scrivere in `.agent/` solo se l'utente chiede esattamente questo.

### La memoria dell'assistente (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Due file Markdown contengono ciò che l'assistente deve sapere sull'utente: `.agent/active_memory.md` va in ogni nuova conversazione, `.agent/MEMORY.md` viene consultato quando una domanda lo richiede. Una voce è un elemento di elenco di primo livello (`-`, `*` o `+`); le righe rientrate la continuano, i titoli raggruppano le voci, e un blocco YAML in cima al file e i blocchi di codice delimitati vengono ignorati. Ciò che Plainva sa di una voce è scritto in un unico commento HTML che la segue:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — il giorno in cui è stata aggiunta la voce (`YYYY-MM-DD`).
- `by` — `user`, oppure `assistant` per una bozza che l'utente ha accettato.
- `source` — il titolo della conversazione da cui proviene una bozza.
- `deny` — `cloud`, `web` o entrambi: i destinatari da cui la voce viene tenuta lontana, come per una nota.

Uno strumento che scrive una voce la limita a una riga di al massimo 500 caratteri e lascia invariati i commenti delle altre voci. Un commento danneggiato — non chiuso, presente due volte o con una regola sconosciuta a Plainva — tiene la voce lontana da ogni modello. Una voce senza commento non ha regole proprie, quindi uno strumento non deve mai omettere il commento di una voce che riscrive. Ciò che l'assistente deve fare non è scritto qui: le regole sono righe di `AGENTS.md`.

### Il registro dell'apprendimento (`.agent/logs/learning.md`)

Una riga per tutto ciò che è stato accettato da una proposta dell'assistente — una nuova competenza, altre istruzioni per una competenza, una regola in `AGENTS.md` — e per ogni ritorno a una versione precedente di una competenza: data e ora al minuto, ciò che è cambiato e il titolo della conversazione da cui proviene. Plainva aggiunge righe e non ne rilegge nessuna.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

Il file è un elenco sotto un titolo e si può accorciare o eliminare. Non contiene nemmeno una parola del modello che ha fatto la proposta, e mai il suo nome. Oltre i 100.000 caratteri Plainva elimina le righe più vecchie dell'elenco.

### Link

- **Wiki-link:** `[[Nome nota]]` — risolto per nome della nota in tutto il vault. Con un'ancora a un titolo: `[[Nota#Sezione]]` — un clic apre la nota **a quel titolo**; `[[#Sezione]]` salta dentro la nota corrente, e uno slug in stile GitHub (`[[Nota#cool-header]]`) si risolve ugualmente. Con un riferimento a un blocco: `[[Nota#^id]]` per una riga che termina con `^id`. Con testo visualizzato: `[[Nota|testo mostrato]]`.
- **Come viene risolta la destinazione di un wiki-link** — allo stesso modo per un clic, un incorporamento, una relazione, il grafo e i backlink, sul desktop e sul telefono. In quest'ordine: (1) un percorso esplicito — `/Cartella/Nota` dalla radice del vault, `./Nota` o `../Cartella/Nota` dalla cartella della nota che contiene il link — e nient'altro per una destinazione del genere; (2) il percorso nel vault così com'è scritto — un file scritto esattamente così —, poi la nota a quel percorso (`.md`); (3) la parte finale del percorso di una nota: il nome di file da solo o preceduto da cartelle (`Clienti/Lettera` trova `Progetti/Clienti/Lettera.md`); (4) un file che non è una nota (`plan.pdf`, `Tasks.base`, `LICENSE`), tramite il suo percorso o la parte finale del suo percorso — dopo le note, quindi una destinazione senza estensione indica una nota ovunque ne esista una; (5) il `title` delle proprietà di una nota. I nomi vengono confrontati senza distinguere maiuscole e minuscole, e la forma composta e quella scomposta di una lettera valgono come lo stesso nome. Se corrispondono più file: prima la grafia così com'è scritta, poi il percorso letto dalla cartella della nota che contiene il link (per un nome semplice, la nota accanto), poi il percorso più corto, poi l'ordine alfabetico. I passi da 1 a 4 sono anche il modo in cui Obsidian trova un file, anche se può sceglierne un altro quando più file hanno lo stesso nome; un link tramite `title` (passo 5) funziona solo in Plainva — per questo i selettori di Plainva scrivono il nome di file.
- **Link Markdown:** `[testo](destinazione)`. La destinazione viene letta prima a partire dalla cartella della nota che contiene il link — il file scritto esattamente così, poi la nota a quel percorso (`.md`); se lì non c'è nulla, viene risolta come la destinazione di un wiki-link (passi da 2 a 5 sopra: il percorso dalla radice del vault, la parte finale di un percorso, un file che non è una nota, il `title`). Un percorso esplicito — `/Cartella/File`, `./File`, `../Cartella/File` — indica un solo posto, e per esso non si prova nient'altro. Una destinazione che termina con `/` indica una cartella e porta al suo `index.md`. La codifica percentuale viene decodificata (`La%20mia%20lettera.md`), le parentesi angolari e un titolo vengono letti come in CommonMark (`[x](<La mia lettera.md> "Titolo")`), e il primo `#` scritto inizia un frammento: con `[testo](#cool-header)` o `[testo](altra.md#cool-header)` il clic atterra sul titolo; un `#` che fa parte del nome di un file si scrive `%23`. I link in ciascuno dei tre formati di Obsidian — percorso più breve, percorso relativo, percorso assoluto nel vault — vengono risolti così; se un file si trova al percorso a partire dalla cartella della nota che contiene il link e un altro allo stesso percorso a partire dalla radice del vault, Plainva sceglie il primo, come fa un lettore Markdown al di fuori dell'app. Plainva stesso scrive link Markdown relativi, con codifica percentuale (panoramiche di cartella, panoramiche preparate). La risposta è la stessa per un clic, il grafo e i backlink, sul desktop e sul telefono.
- I **backlink** sono derivati automaticamente, anche dai wiki-link nel frontmatter (è così che le relazioni compaiono come backlink).

---

### Dipendenze (`blockedBy`)

Una normale proprietà della nota — fuori dallo spazio dei nomi `plainva:` — conforme alla **RFC 9253**, il vocabolario che scrive anche il plugin TaskNotes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # link wiki al predecessore
    reltype: FINISHTOSTART        # vocabolario della RFC 9253
    gap: P1D                      # scarto facoltativo, ISO 8601
```

- Memorizza **una sola direzione** (il successore nomina i suoi predecessori). L'inversa viene derivata; una coppia memorizzata sono due fatti che possono contraddirsi.
- `reltype` può essere `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` o `STARTTOFINISH`. Plainva **valuta e disegna solo `FINISHTOSTART`**; gli altri restano intatti.
- `gap` è una durata ISO-8601 ed è facoltativa.
- Non scrivere un ciclo. Plainva lo rifiuta e indica il percorso che chiuderebbe.

## Database (`.base`)

Un file `.base` è YAML. Memorizza una *vista* sulle note — quali note (origini), come mostrarle (viste), come filtrarle e ordinarle, e lo schema delle colonne. Non memorizza **nessun valore di nota**. Il formato è compatibile con il plugin Bases di Obsidian.

### Regole ferree — violane una e Obsidian rifiuta l'intero file

- **Solo queste chiavi di primo livello:** `filters`, `formulas`, `properties`, `summaries`, `views`. Non aggiungere mai un'altra chiave di primo livello. (Storicamente una chiave `columns:` di primo livello rompeva ogni file — non reintrodurre questo schema.)
- **Ogni vista richiede un `name` stringa non vuoto.**
- **Un oggetto `filters` porta esattamente uno tra `and` / `or` / `not` a ogni livello** — mai due fianco a fianco.

Plainva stesso ripara i file più vecchi che violano queste ultime due regole al prossimo salvataggio, ma uno strumento che scrive direttamente deve rispettarle fin da subito.

### Identificatori di proprietà: quando usare il prefisso `note.`

Questo confonde spesso, quindi è esplicito:

| Dove | Forma | Esempio |
|---|---|---|
| Chiavi della mappa `properties:` | con prefisso | `note.status`, `file.name` |
| Lista `order:` di una vista | con prefisso | `[file.name, note.status]` |
| `sort[].property` di una vista | con prefisso | `note.due` |
| Dentro le espressioni di **filtro** | **bare** | `status == "Done"` |
| Dentro le sotto-chiavi `plainva` (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **bare** | `groupBy: status` |

Regola pratica: i campi strutturali *rivolti a Obsidian* usano `note.<chiave>` (e `file.<x>` per gli integrati come `file.name`, `file.folder`, `file.mtime`); tutto ciò che è dentro una **formula di filtro** o un **blocco `plainva`** usa la chiave nuda del frontmatter.

### Chiavi di primo livello

- **`filters`** — quali note appartengono a questo database. In Plainva contiene solo le **origini** (cartella/tag); le condizioni di filtro sulle proprietà sono memorizzate per vista sotto `views[i].filters`. Vedi [Filtri](#filtri).
- **`properties`** — lo schema delle colonne, indicizzato per id di proprietà. Le sotto-chiavi native di Obsidian come `displayName` (etichetta dell'intestazione di colonna) sono ammesse e conservate; tutta la ricchezza di Plainva vive sotto `properties[id].plainva`.
- **`views`** — una lista ordinata di viste. Ognuna richiede un `name` e un `type`.
- **`formulas`** — una funzionalità di Obsidian. Plainva non le crea ma le conserva intatte.

### La mappa di sotto-chiavi `plainva:`

Tutto ciò che è specifico di Plainva è in namespace. Tre posizioni:

**`properties[<note.key>].plainva`** — per colonna:

| Chiave | Valore | Significato |
|---|---|---|
| `input` | uno dei tipi di input sotto | Il tipo di campo della colonna |
| `options` | lista di oggetti opzione | Valori curati per selezione/stato/selezione multipla |
| `relationBase` | percorso `.base` vault-relativo | Database di destinazione della relazione (vedi [Relazioni](#relazioni-il-contratto-a-due-vie)) |
| `relationLimit` | `one` | Cardinalità: link singolo. Ometti per illimitato. |
| `reverseOf` | `{ base, property }` | Contrassegna una colonna di **relazione inversa calcolata** (nessun `input`) |
| `rollup` | `{ through, of, fn, where }` | Contrassegna una colonna di **aggregazione calcolata** (senza `input`) — vedi sotto |
| `previousKeys` | elenco di chiavi semplici precedenti (max. 8) | Traccia di rinomina: un commento ancorato a questa colonna la ritrova dopo una rinomina. Conservala; non inventare mai voci. |

**`views[i].plainva`** — per vista:

| Chiave | Valore | Significato |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Tipo di vista esclusivo di Plainva (vedi sotto) |
| `groupBy` | chiave di proprietà bare | Colonna di raggruppamento della bacheca |
| `dateField` | chiave di proprietà bare | Data di inizio per calendario/cronologia |
| `endField` | chiave di proprietà bare | Data di fine della cronologia |
| `coverImage` | chiave di proprietà bare | Proprietà immagine di copertina della galleria |
| `subItemsProperty` | chiave di proprietà bare | Colonna genitore per auto-relazione, per l'annidamento dei sottoelementi |
| `widths` | mappa id → px | Larghezze delle colonne |
| `dateFormat` | stringa | Formato data per vista (`default` è implicito — omettilo) |
| `boardColorMode` | `column` | Bacheca: colorare l'intera colonna con il colore del suo gruppo (`chip` — solo il chip dell'intestazione — è implicito; omettilo) |
| `boardLaneBy` | chiave di proprietà bare | Corsie della bacheca: il secondo asse di raggruppamento |
| `boardWipLimits` | mappa valore del gruppo → numero | Bacheca: limite di lavori in corso per colonna |
| `colorBy` | chiave di proprietà bare | Le barre della cronologia e le schede della bacheca prendono il colore dell'opzione di questa proprietà (nella bacheca vince il colore proprio della nota) |
| `pinboardOrder` | elenco di percorsi vault-relativi | Ordine manuale delle schede della bacheca NON fissate |
| `pinboardPinned` | elenco di percorsi vault-relativi | Schede fissate; l'ordine dell'elenco è l'ordine della sezione |
| `pinboardFilterBy` | `tags` oppure una chiave di selezione multipla bare | Origine delle etichette della barra dei chip della bacheca (`tags` è implicito — omettilo) |

Oltre al blocco `plainva`, una vista può portare un oggetto nativo **`views[i].filters`** — i **filtri delle proprietà per vista** (la stessa struttura a radice singola `and`/`or`/`not` del `filters` a livello di file). Plainva memorizza qui le regole di filtro delle proprietà, un insieme per vista, così che ogni vista filtri in modo indipendente; il `filters` a livello di file mantiene poi solo le origini. Obsidian applica `views[i].filters` per vista in modo nativo.

**`views[0].plainva`** — chiavi valide per l'intero file, ammesse **solo sulla prima vista**:

| Chiave | Valore | Significato |
|---|---|---|
| `fileIconColor` | colore esadecimale | Tinta dell'icona del database (albero/schede/intestazione) |
| `newItemFolder` | cartella vault-relativa | Dove il pulsante "Nuovo" archivia i nuovi elementi |
| `newItemTemplate` | percorso `.md` vault-relativo | Modello predefinito per i nuovi elementi |
| `contextFilters` | elenco di chiavi di proprietà semplici | Filtri di auto-riferimento ("Questa nota") — vedi sotto |
| `taskList` | `"<id account> <id elenco>"` | Elenco di attività del provider in cui vengono create anche le nuove attività — vedi sotto |

`contextFilters` è l'equivalente in Plainva del filtro "questa pagina" di Notion. Ogni voce è una chiave di proprietà; quando il database è incorporato in una nota, le sue righe vengono ristrette a quella nota ospitante tramite quella proprietà (risolta tramite l'indice dei link — una proprietà proprietaria o di link semplice corrisponde alle righe che puntano alla nota ospitante, una colonna inversa calcolata corrisponde a ciò a cui essa punta). Non viene scritto volutamente nel `filters` nativo, quindi Obsidian lo ignora e mostra tutte le righe; aperto in modo autonomo in Plainva viene anch'esso scartato (nessuna nota ospitante) e mostra tutte le righe. Più voci si combinano con un AND.

`taskList` indica l'elenco di attività presso il provider in cui viene creata anche un'attività **creata in Plainva** (Google Tasks, promemoria iCloud, Microsoft). Il valore è l'id dell'account e l'id dell'elenco separati dal **primo** spazio — un id di elenco CalDAV può a sua volta contenere spazi. Senza la chiave, una nuova attività resta una semplice nota. Se il valore non si risolve più (account rimosso, elenco eliminato), Plainva si comporta come se la chiave fosse assente, invece di indovinare un altro elenco. Obsidian la ignora.

### Tipi di input

`plainva.input` è uno tra:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Una colonna **inversa** calcolata non ha **nessun** `input` — è identificata unicamente da `reverseOf`.
Una colonna **`rating`** conserva nel file un semplice **numero** — `umore: 4` — e viene disegnata come punti. Due sottochiavi opzionali lo governano:

```yaml
    note.umore:
      plainva:
        input: rating
        ratingMax: 5        # da 1 a 10, predefinito 5
        ratingGlyph: "★"      # un carattere, predefinito un punto
```

Si ordina e si filtra come `number`. Obsidian non conosce `rating` e mostra la colonna come un numero — che è ciò che è.

**`file.day`** è un campo virtuale: il giorno che il **nome di file** di una nota giornaliera rappresenta, secondo cartella e formato del vault. Non sta in **nessuna** nota, viene calcolato durante l'interrogazione ed è di sola lettura; l'unico posto in cui si usa è il `dateField` di una vista calendario o linea del tempo. Obsidian non lo conosce: una vista che lo usa lì resta vuota.

### Aggregazione

Anche una colonna di **aggregazione** non ha **nessun** `input`. Calcola un valore a partire dalle note verso cui punta una colonna di collegamento di QUESTO database:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # una colonna di relazione O inversa di questo database
        of: status             # una proprietà delle note collegate
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` è una tra: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` viene omesso solo per `count`. `where` è consentito solo per `countWhere` e `percentWhere`, dove è obbligatorio.
- Un operando vuoto (`value: ""`) è l'operatore è-vuoto, esattamente come nei filtri.
- **Il valore non vive in nessun file.** Non scriverlo mai nel frontmatter — viene ricalcolato a ogni query, e un valore scritto sarebbe sbagliato fin dalla prima modifica.
- Un'aggregazione incompleta o sconosciuta viene **scartata** in lettura anziché essere trattata come un errore: la colonna resta vuota, il file si apre.
- Obsidian non conosce la chiave e mostra la colonna vuota. Il file resta valido.

### Opzioni e colori

Le colonne Selezione/Stato/Selezione multipla possono portare un elenco di opzioni curato. Ogni opzione:

```yaml
options:
  - value: Open          # obbligatorio
    color: amber         # nome di tavolozza opzionale (vedi sotto)
    group: Active        # opzionale; solo STATO — ordina le opzioni in fasi
  - value: Done
    color: green
    group: Closed
```

`color` è un **nome di tavolozza**, non un colore CSS. Nomi validi: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Un colore sconosciuto ripiega su un colore derivato dal valore.

### Tipi di vista

`views[i].type` su disco è un tipo nativo di Obsidian. Le rese esclusive di Plainva sono scritte come `type: table` più un suggerimento `plainva.render`, così Obsidian le degrada a una semplice tabella:

| Vuoi | `type` su disco | `plainva.render` |
|---|---|---|
| Tabella | `table` | — |
| Elenco | `list` | — |
| Galleria | `cards` | — |
| Bacheca | `table` | `board` |
| Calendario | `table` | `calendar` |
| Cronologia | `table` | `timeline` |

### Filtri

`filters` seleziona quali note sono nel database e le restringe.

Le **condizioni di origine** decidono l'appartenenza:

- Cartella: `file.folder == "Path/To/Folder"` (vault-relativo; la cartella radice è `""`).
- Tag: `file.hasTag("project")` (senza `#` iniziale).

Più origini sono semplicemente più voci. Nessun `filters` affatto = ogni nota nel vault.

**Dove vivono le condizioni di proprietà:** a livello di file, `filters` si applica a ogni vista. Plainva invece memorizza le regole di filtro delle proprietà **per vista** in `views[i].filters` (stessa struttura a radice singola) e mantiene solo le origini a livello di file, così che ogni vista possa filtrare in modo indipendente. Entrambe le forme sono valide per Obsidian; uno strumento può scrivere l'una o l'altra. Un file più vecchio con condizioni di proprietà a livello di file continua comunque a funzionare — Plainva le distribuisce in ogni vista al prossimo salvataggio.

Le **condizioni di proprietà** usano nomi di proprietà bare e questi operatori:

| Operatore | Espressione |
|---|---|
| uguale a | `status == "Done"` |
| diverso da | `status != "Done"` |
| contiene | `contains(labels, "urgent")` |
| non contiene | `!contains(labels, "urgent")` |
| maggiore / minore | `priority > "2"`, `priority < "5"` |
| almeno / al massimo | `priority >= "2"`, `priority <= "5"` |
| è vuoto | `status == ""` |
| non è vuoto | `status != ""` |

**Struttura (a radice singola!):** uno tra `and` / `or` / `not`, le cui voci sono stringhe di condizione — oppure un livello di oggetti gruppo annidati `{and:[...]}` / `{or:[...]}` (gruppi in stile Notion). Esempio che combina un'origine, una condizione e un gruppo OR:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Una `.base` completa e commentata

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # origine: note nella cartella Projects
properties:
  note.status:                             # l'id di colonna è prefigurato con note.
    displayName: Status                    # etichetta di colonna Obsidian opzionale
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # prima vista: porta anche le chiavi dell'intero file
    name: All projects                     # ogni vista richiede un nome
    order: [file.name, note.status]        # order usa id prefigurati con note.
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # una bacheca è una tabella nativa + suggerimento di rendering
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy usa la chiave BARE
```

---

## Relazioni (il contratto a due vie)

Una relazione collega le note tra loro. È la cosa più soggetta a errori da scrivere a mano, perché si estende su **tre** luoghi. Rendili tutti e tre coerenti.

1. **Il valore vive nel frontmatter della nota di origine**, come wiki-link (o una lista di essi):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **La `.base` di origine dichiara la colonna di relazione** (`relationBase` = il database di destinazione; `relationLimit: one` per un link singolo):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **La `.base` di destinazione può mostrare l'inverso** con una colonna **calcolata**. I suoi valori **non** sono memorizzati da nessuna parte — sono derivati dai link delle note di origine:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # la .base di origine (percorso vault-relativo)
           property: project      # la chiave BARE della proprietà di origine
   ```

### Esempio pratico: Tasks ↔ Projects

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Risultato: in `Projects.base`, la colonna calcolata `tasks` di **Project Alpha** elenca "Write proposal", perché il `project` di quel task rimanda a esso. Nota che `Project Alpha.md` non ha **nessuna** chiave `tasks:` — il lato inverso è calcolato, mai memorizzato.

### I NON di una relazione

- **Non scrivere valori inversi nelle note.** Una colonna `reverseOf` è calcolata. Scrivere una chiave `tasks:` in `Project Alpha.md` è sbagliato e non sopravvive a un roundtrip.
- **Fai in modo che le destinazioni dei link si risolvano.** `"[[Project Alpha]]"` deve corrispondere a una nota esistente, altrimenti il link appare interrotto.
- **Mantieni i percorsi vault-relativi** con barre in avanti e senza `./` iniziale (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` è la chiave bare di origine** (`project`), non `note.project`.

### Auto-relazioni e sottoelementi

Per una relazione la cui destinazione è lo stesso database, punta `relationBase` a quella stessa `.base`. Per annidare i figli sotto i genitori in una vista tabella, imposta `views[i].plainva.subItemsProperty` sulla chiave bare della relazione genitore. I cicli sono gestiti; con i sottoelementi disattivati, le righe restano piatte e i valori vengono conservati.

---

## `index.md` (sommario di una cartella)

`index.md` è un nome riservato per il sommario di una cartella.

- **Solo la `index.md` radice può portare frontmatter**, e solo `okf_version` — la versione della convenzione seguita dal vault (attualmente `"0.2"`; contrassegna il vault come OKF-attivo). Un vault che dichiara ancora `"0.1"` viene aggiornato in **Impostazioni → Vault → Manutenzione → Formato OKF → Versione del bundle → Aggiorna…**; il campo `okf_version` legacy può essere rimosso dalle note nello stesso passaggio. Una `index.md` non radice deve essere **priva di frontmatter** — il frontmatter lì è una violazione del nome riservato.
- Una `index.md` **gestita** da Plainva termina con il marcatore `<!-- plainva:index generated -->` (un commento HTML, invisibile in modalità lettura). La sua presenza significa che Plainva mantiene il file aggiornato automaticamente. Se modifichi a mano un file simile, conserva il marcatore (e mantieni la forma generata) oppure rimuovilo deliberatamente per assumere il file in modo permanente.
- Gli elenchi generati sono sezioni di link nella forma `* [Titolo](url/relativo) - descrizione`.

Se generi a mano una panoramica di cartella, la scelta sicura è **non** aggiungere il marcatore — così Plainva non la sovrascriverà mai.

---

### Viste grafo (`plainva.render: "graph"`)

Una vista grafo è memorizzata come ogni altra vista non nativa: `type: table` più il suggerimento di rendering. Le sue opzioni vivono nello STESSO namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # chiavi di proprietà di relazione disegnate come archi
      graphColorBy: status         # proprietà selezione/stato -> colore del nodo
      graphSizeBy: prio            # proprietà numero -> dimensione del nodo
      graphShowExternal: true      # includi le destinazioni di relazione fuori dalla vista
      graphShowIncoming: true      # relazioni da ALTRI database che puntano qui (ad es. le attività di un progetto)
```

Tutte le chiavi di opzione del grafo sono opzionali; omettile del tutto quando non impostate. Obsidian rende lo stesso file come una semplice tabella e non deve generare errori.

Una vista **Bacheca** (`plainva.render: "board"`) può inoltre portare `views[i].plainva.boardColumnOrder` — un elenco di chiavi delle colonne di gruppo (`__UNGROUPED__` contrassegna la colonna senza valore) che memorizza un ordine manuale delle colonne. Le bacheche Selezione/Stato riordinano invece le `options` della proprietà. Ometti la chiave quando non impostata.

### La vista bacheca appunti (`plainva.render: "pinboard"`)

Una bacheca viene memorizzata come ogni altra vista non nativa: `type: table` più il suggerimento di rendering. Le sue chiavi vivono nello stesso namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # ordine manuale delle schede non fissate
        - "Notes/Groceries.md"
      pinboardPinned:                 # fissate; l'ordine dell'elenco = ordine della sezione
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # origine delle etichette della barra dei chip; ometti = tags
```

Regole: i percorsi fissati non vengono ripetuti in `pinboardOrder`. Le schede che non compaiono in nessuno dei due elenchi vengono renderizzate in cima, dalla più recente (data di creazione). Le voci il cui file non esiste più o è uscito dall'insieme di origine vengono ignorate e ripulite al salvataggio successivo. Quando una nota viene rinominata o spostata, Plainva riassegna automaticamente i percorsi in entrambi gli elenchi; gli strumenti esterni devono fare lo stesso. Obsidian ignora le chiavi e mostra la vista come una tabella.

## Da non toccare e sicurezza

- **`.plainva/`** contiene backup e stato interno. Non leggerne mai la logica del programma né scriverci dentro.
- **`.agent/`** contiene le regole IA, le skill e la memoria di Plainva. Modificala solo se l'utente chiede esattamente questo, e rispetta `cloud: deny` e `web: deny` (vedi la regola di privacy IA sopra).
- **Le chiavi sconosciute sono sacre.** Quando riscrivi una `.base` o una nota, porta con te ogni chiave che non intendevi cambiare. Plainva stesso conserva le chiavi `.base` sconosciute tramite una copia grezza interna; uno scrittore terzo dovrebbe fare lo stesso (analizza → cambia solo ciò che intendi → serializza).
- **I valori cambiano nella nota, non nella `.base`.** Per impostare una cella, modifica il frontmatter della nota. La `.base` decide solo quali note e colonne vengono mostrate.
- **Non aggiungere chiavi `.base` di primo livello** oltre a `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Codifica:** UTF-8. File nuovi: terminazioni di riga LF, nessun BOM. Una nota o un file di testo che ha già terminazioni di riga CRLF o un BOM le conserva — Plainva non le cambia, e nemmeno uno strumento dovrebbe farlo. L'unica eccezione è un `.base`: Plainva lo riscrive, con LF e senza BOM, ogni volta che la sua configurazione cambia. Un ritorno a carrello da solo come terminazione di riga (vecchi file Mac) viene letto, ma non conservato: Plainva salva un file del genere con LF la prima volta che lo modifica.

## Vedi anche

- [Note e Markdown](Notes_and_Markdown.md) — lo stesso materiale dal punto di vista della scrittura a mano nell'app
- [Database (.base)](Databases_Base.md) — i database spiegati per l'uso quotidiano
- [OKF](OKF.md) — `type`, la versione del bundle, i campi di fiducia di OKF 0.2, index.md e la conversione del vault

## Fascia di colore / Icona / Tag · intera nota

Filtra per fascia di colore, icona, tag dell’intera nota o proprietà etichetta scelta per la bacheca. I tag coincidono esattamente: #work non trova #workshop né #work/child. Testo e frontmatter vengono uniti. I valori rimangono disponibili dall’intera sorgente anche senza risultati; i nomi di icone sconosciuti sono conservati.

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `non contiene`: `!file.tags.contains("#work")`
- `è vuoto`: `file.tags.isEmpty()`
- `non è vuoto`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Proprietà dell'attività: orario, priorità, promemoria, stati

- **Orario di scadenza.** La proprietà di scadenza di un'attività — la colonna data del database, `scadenza` in un vault in italiano — può avere un orario: `scadenza: 2026-09-21T14:00`. Plainva legge l'orario indipendentemente dal tipo della colonna; un giorno puro (`2026-09-21`) e la mezzanotte (`T00:00`) significano entrambi «nessun orario». Un database delle attività creato da Plainva tipizza la colonna come data e ora; uno più vecchio mantiene la sua colonna di sola data finché non accetti l'offerta una tantum di passare a data e ora. Verso Google, Microsoft e CalDAV un'attività viaggia ancora solo con il suo giorno.
- **Priorità.** Una colonna a selezione il cui nome significa «priorità» in una delle dieci lingue di Plainva (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). Il rango è la posizione dell'opzione: la prima = alta, la seconda = media, la terza = bassa; vuota = nessuna. Il testo delle opzioni lo decidi tu.
- **Eccezione di promemoria.** `remind: off` silenzia il promemoria di un'attività; `remind: 30` ricorda 30 minuti prima del suo orario (ha senso solo per un'attività con orario). Senza la proprietà si applicano le impostazioni.
- **Stati della casella.** `- [ ]` aperta, `- [x]` completata, `- [/]` in corso, `- [-]` annullata. In corso conta come aperta, annullata come chiusa; una sottoattività annullata esce dal conteggio `file.tasks`. Plainva scrive `[/]` e `[-]` solo quando scegli **Imposta stato**.
- **Simboli di priorità su una casella.** Letti: 🔺 ⏫ (alta), 🔼 (media), 🔽 ⏬ (bassa). Scritti: ⏫, 🔼 o 🔽, posizionati davanti al primo campo datato.

<!-- journal-2026-09-20 -->
## Voci di diario

- **Dove.** Sotto un'intestazione della nota giornaliera il cui testo è l'intestazione del diario del vault (impostazione **Intestazione del diario**, predefinita `Journal`); il livello dell'intestazione (da `#` a `######`) non ha importanza. La sezione termina alla successiva intestazione di primo livello della nota. Le righe dentro blocchi di codice e commenti HTML non sono voci.
- **Forma scritta.** `- HH:mm Testo` — ora locale del dispositivo nel formato 24 ore, uno spazio, poi il testo. Le righe successive della stessa voce sono righe di continuazione, indentate fino al testo. Una voce di tipo attività porta la casella di controllo davanti all'orario: `- [ ] HH:mm Testo`.
- **Letti anche.** `HH:mm:ss`, un'ora a una sola cifra (`9:05`), i marcatori `*` e `+`, ogni stato della casella di controllo (`[ ]`, `[x]`, `[/]`, `[-]`), ed elenchi con righe vuote tra le voci. Una riga di elenco senza orario non è una voce e viene lasciata invariata.
- **Ordine.** Le nuove voci vengono accodate alla fine della sezione, prima delle righe vuote finali; l'elenco mantiene il marcatore e la spaziatura che la nota già usa. Un'intestazione mancante viene aggiunta con il testo configurato come `## Journal` alla fine della nota, separata da una riga vuota. Nessuna riga esistente viene riformattata; le terminazioni di riga (LF o CRLF) e il frontmatter restano come sono.
- **Unione.** Quando due dispositivi hanno aggiunto voci alla stessa sezione, la sincronizzazione unisce le voci per orario — intere voci, mai singole righe; le righe identiche una sola volta, quella locale per prima a parità di orario. Questo vale anche quando entrambi i dispositivi hanno creato la nota. Ogni altra differenza è un conflitto come prima.
- **Impostazione.** `journalHeading` fa parte del profilo delle impostazioni del vault, accanto alla cartella e al formato delle note giornaliere, così ogni dispositivo legge la stessa intestazione.
