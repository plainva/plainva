# Attività

Ultimo aggiornamento: 2026-12-30

La vista Attività raccoglie in un unico posto ogni casella di controllo del tuo vault: tutte le voci di elenco `- [ ]` e `- [x]` in tutte le tue note, raggruppate per la nota in cui si trovano. È la vista "cosa devo ancora fare?" sul puro Markdown — nessun plugin, nessun file speciale.

Una riga con casella di controllo nel Frontmatter, all'inizio di una nota, fa parte delle sue **Proprietà** e non è un'attività: non compare nell'elenco.

## Perché una vista separata (e non un `.base`)

Un [database (`.base`)](Databases_Base.md) lavora su note intere — una riga per nota. Una casella di controllo è una singola *riga* all'interno di una nota, e una nota può contenerne molte, quindi un `.base` non può elencarle. La vista Attività è basata sulle righe: legge direttamente le righe delle attività, così una singola nota di progetto con dieci sottoattività le mostra tutte e dieci.

## Aprire la vista Attività

- Fai clic sull'**icona della lista di controllo** nella barra delle azioni all'estrema sinistra, oppure
- apri la **palette dei comandi** (`Ctrl/Cmd+P`) ed esegui **Apri attività**.

Si apre come una scheda, come qualsiasi nota.

## Sul telefono

La vista Attività esiste anche su mobile. La apri tramite **Aree** nella barra di navigazione (o tenendo premuta la barra), e puoi collocarla nella barra di navigazione stessa (**Impostazioni** → **Barra di navigazione**).

Mostra le stesse due sezioni del desktop: in alto il **Database attività**, sotto l'elenco delle caselle di controllo in **Dalle note**, con i filtri **Aperte**/**Completate**/**Tutte** e la ricerca libera per testo. Spuntare, **Cambia stato**, spostare una casella di controllo **nel database**, **+ Nuova attività**, **Blocca tempo** e **Ripetizione** funzionano come descritto sopra e scrivono gli stessi file: la stessa nota con il frontmatter, lo stesso `[[wiki-link]]` nella riga originale, la stessa regola in `plainva.repeat`.

Quale database il tuo vault usa come database attività si imposta sul telefono in **Impostazioni** → **Note e archiviazione**. L'impostazione viaggia tramite la [sincronizzazione delle impostazioni](Sync_Setup.md), quindi la scegli una sola volta, sul dispositivo che preferisci.

I quattro filtri della barra desktop appaiono sul telefono come chip sopra l'elenco: **Cartella**, **Tag**, **Con scadenza** e **Mostra nascoste**. Chip anziché menu a tendina, perché una barra di filtri sopra un elenco già stretto costa più spazio di quanto ne guadagni — un tocco apre la scelta, un secondo la cancella di nuovo.

## Leggere l'elenco

Le attività sono raggruppate per nota; il titolo della nota compare come intestazione su cui puoi fare clic per aprire la nota. Ogni attività mostra la sua casella di controllo e il suo testo, barrato una volta completata. Una **scadenza** scritta come `📅 2026-08-01` nella riga dell'attività compare come un piccolo badge.

Un link nel testo di un'attività si legge come il suo testo: `[[Alexander Gaas|Alex]]` mostra **Alex**, `[[Persone/Anna]]` mostra **Anna**, con l'aspetto di un link. Un clic o un tocco sul link apre quella nota; un clic sul resto della riga apre l'attività. Vale per ogni elenco di attività, su desktop e su telefono. Un link a una nota che non esiste ancora appare come nell'editor — attenuato e tratteggiato — e un clic su di esso crea la nota.

## Filtrare

La barra in alto restringe l'elenco:

- **Aperte / Completate / Tutte** — in base allo stato della casella (inizia su **Aperte**). Questo filtro appartiene all'elenco **Tutte**; gli elenchi del pianificatore **Oggi**, **Prossimamente**, **In entrata** e **Completate** rispondono da soli a questa domanda.
- **Filtra attività…** — testo libero; corrisponde al testo dell'attività.
- **Tutte le cartelle** — solo le attività nella cartella scelta (e nelle sue sottocartelle).
- **Tutti i tag** — solo le attività che portano un `#tag` in linea scelto.
- **Con scadenza** — solo le attività che hanno una data `📅`.

I tag e le scadenze vengono letti direttamente dalla riga dell'attività — ad esempio `- [ ] Paga fattura #finance 📅 2026-08-01`.

## Spuntare le attività

Fai clic sulla **casella di controllo** di un'attività per alternarla tra aperta e completata. La modifica viene scritta direttamente nella nota (come una normale scrittura di file sicura — cambia solo il singolo carattere `[ ]`/`[x]`), così la nota, Obsidian e qualsiasi sincronizzazione restano allineati. Fai invece clic sul **testo** dell'attività per aprire la nota e saltare a quella riga.

Se una nota è cambiata da quando l'elenco è stato generato, un clic obsoleto viene ignorato e l'elenco si aggiorna — usa il pulsante **Aggiorna** in alto a destra per ricaricare in qualsiasi momento.

## Database attività predefinito

Le caselle di controllo si scrivono in fretta, ma a volte una riga cresce fino a diventare un'attività "vera" — con uno stato, una scadenza e una nota propria. Per questo, scegli un **Database attività predefinito** nelle Impostazioni sotto **Note e archiviazione**: un [database (`.base`)](Databases_Base.md) in cui queste attività vivono come note proprie. **Crea database…** ne genera uno già pronto (cartella di archiviazione più un `.base` con una **colonna casella di controllo di completamento** (`fatto`), una colonna di stato, una colonna di scadenza, oltre a una vista tabella, una bacheca e una cronologia — la cronologia colloca ogni attività nel suo giorno di scadenza); puoi altrettanto bene scegliere un database già esistente. La proprietà della casella di controllo è la verità sul completamento di un'attività (attiva/disattiva, come per i provider); la colonna di stato resta coerente quando la spunti. Un database senza colonna casella di controllo ricade sulla convenzione di stato: prima opzione = aperta, ultima = completata.

Una volta impostato, la vista Attività mostra due sezioni: in alto le voci del **Database attività**, e in basso **Dalle note** — il consueto elenco di caselle di controllo. Lo stato è modificabile direttamente nella panoramica: la casella di controllo è la proprietà casella di controllo di completamento della nota e la commuta (la colonna di stato la segue), e un clic sul chip di stato apre un menu con tutte le opzioni (**Cambia stato**). I filtri **Aperte**/**Completate**/**Tutte** si applicano a entrambe le sezioni, e **Apri come database** salta alla vista completa del database con la sua bacheca e i suoi filtri. **Aggiorna** avvia inoltre una vera sincronizzazione con il provider quando sono collegati degli account.

## Trasformare una casella di controllo in un'attività di database

Ogni riga di attività porta un'icona di database: **Sposta nel database delle attività**. Un clic

- crea una nuova nota nella cartella di archiviazione del database (usando il suo modello predefinito, se ne è impostato uno),
- porta una data `📅` nella colonna della scadenza, imposta la prima opzione di stato per le attività aperte e salva i `#tags` della riga come tag della nota,
- collega la nuova nota alla nota di origine tramite una proprietà `source`, e
- sostituisce la riga della casella di controllo nella nota di origine con un wiki-link alla nuova nota attività — la voce resta leggibile dove è stata scritta, e l'attività ora vive nel database.

**Clic destro** sull'icona per scegliere invece un database diverso come destinazione; senza un database predefinito, il clic apre subito quel selettore. Tutto resta puro Markdown: la nuova attività è una nota normale con frontmatter, e il link nella nota di origine è un normale `[[wiki-link]]`.

**+ Nuova attività** nell'intestazione della sezione posiziona il cursore nel campo di cattura sopra gli elenchi (vedi *Pianificatore, cattura rapida, priorità e stati* più sotto). L'attività viene creata direttamente nel database delle attività — stessa cartella di archiviazione, stesso modello e valori predefiniti di una casella promossa — e una notifica offre **Apri**. Le caselle scritte in una nota restano in quella nota — diventano attività del database solo quando le sposti.

## Bloccare tempo per un'attività

Un'attività ha una data di scadenza e può avere un **orario del giorno** (`2026-09-21T14:00`) — è il momento in cui Plainva te lo ricorda. Un orario è un istante, non un intervallo. Quando vuoi riservarle una finestra, Plainva crea un **evento** — è l'oggetto che possiede un intervallo di tempo, viene disegnato con le sovrapposizioni nella griglia e si sincronizza con il tuo account calendario.

L'icona del calendario su una riga attività apre **Blocca tempo**: la data (precompilata con la scadenza), l'inizio e la **Durata** (15 min, 30 min, 1 h, 2 h o **Personalizzata**), più un selettore di calendario quando più di uno accetta scritture. L'evento porta il titolo dell'attività e rimanda alla nota. Un **clic destro** sulla riga mostra le stesse azioni del foglio sul telefono: completata/aperta, sposta nel database, ripetizione, blocca tempo.

Per un'attività del database, la nota ricorda anche il blocco nel frontmatter (`plainva.blocks`), così il collegamento è visibile da entrambi i lati. Una riga con casella non ha una nota propria — lì viene creato solo l'evento, che punta alla nota in cui si trova la riga. L'icona compare solo se è collegato un account calendario.

## Ripetere le attività

Un'attività che ritorna regolarmente riceve una **ripetizione** tramite l'icona di ripetizione nella sezione **Database attività**. Plainva non crea una **serie**: spuntando l'attività si crea la **successiva** come nota propria accanto a quella completata, con la nuova scadenza. In questo modo c'è sempre esattamente un'attività aperta, quella completata resta come registro di ciò che è stato fatto, e non esiste una serie invisibile dalla quale eliminare tutto per sbaglio — elimina un'attività e la catena finisce.

Il dialogo offre tre elementi:

- **Ritmo** — Giornaliera, Settimanale, Mensile o Annuale, più l'intervallo sotto **Ogni** (ad esempio "Ogni 3" + "Giornaliera" = ogni tre giorni).
- **Contato da: Scadenza** — una cadenza fissa ("ogni lunedì"). Spunta con ritardo un'attività scaduta e Plainva passa alla prossima scadenza **nel futuro**, invece di riempire l'elenco con quelle che hai mancato.
- **Contato da: Completamento** — il ritmo parte dal giorno in cui la spunti ("ogni tre giorni dopo aver annaffiato le piante").

**Non ripetere** rimuove di nuovo la ripetizione. Le attività mensili non slittano mai oltre la fine di un mese: il 31 gennaio più un mese è il 28 o il 29 febbraio, non il 3 marzo.

Nel **calendario**, per questo motivo, un'attività ricorrente compare solo **una volta**, alla sua scadenza attuale, con un simbolo di ripetizione sulla riga. Non è un difetto, ma il rovescio della medaglia del generatore: non esiste una serie da cui il calendario possa disegnare altre occorrenze, e righe senza una nota dietro non potrebbero essere aperte. Impostare invece la ripetizione sull'**evento collegato** (tramite **Blocca tempo**) è una vera serie di eventi: il tuo provider la espande e vedi molte occorrenze — ma questo non crea **nessuna attività**, solo eventi.

La regola vive nel frontmatter della nota (`plainva.repeat`) e quindi viaggia con la tua sincronizzazione — non in un'impostazione nascosta dell'app, e nemmeno come colonna del database, perché appartiene a **questa** attività, non a ogni voce del database. Le attività rispecchiate da un elenco di attività del tuo provider non offrono la ripetizione: si ripetono lì, e un secondo ritmo sopra spingerebbe indietro dei duplicati verso il provider.

## Nascondere le note dalla vista Attività

Alcune note contengono caselle di controllo che non sono mai attività "vere" — soprattutto i **modelli**. Per tenerle fuori dall'elenco, una nota può escludere se stessa. La verità resta nel file: l'esclusione è un campo del frontmatter della nota, non un'impostazione nascosta dell'app. Si sincronizza, è visibile in Obsidian e può essere verificata con qualsiasi editor di testo:

```yaml
---
plainva:
  tasks: false
---
```

Non devi scrivere questo campo a mano:

- **Nascondi dalle attività** — un'icona a forma di occhio si trova a destra della riga di intestazione di ogni nota; un clic scrive il marcatore in quella nota e la nasconde.
- **Mostra nascoste** — questa opzione nella barra dei filtri fa ricomparire le note nascoste (attenuate), ciascuna con un'icona **Mostra di nuovo nelle attività** (che rimuove il marcatore).
- **Nascondi modelli** — se la cartella dei tuoi modelli contiene note con caselle di controllo, in alto a destra compare il pulsante **Nascondi modelli**, che scrive il marcatore in tutte contemporaneamente.
- **Note con chiavi di un modello** — una nota creata da un modello fino alla versione 0.8.5 può aver ripreso le chiavi proprie del modello (`plainva.tasks: false`, `plainva.templateFor`), e allora le sue attività mancano qui. Quando esistono note simili fuori dalla cartella dei modelli, un avviso le elenca, ciascuna con una casella: **Rimuovi chiavi…** toglie le due chiavi da quelle spuntate, nient'altro cambia in esse. Togli la spunta a una nota che hai nascosto di proposito; **Nascondi** mette via l'avviso finché non se ne aggiunge un'altra.

I modelli appena creati portano il marcatore automaticamente. Quando crei una nota **a partire da** un modello, il marcatore viene rimosso di nuovo — la nuova nota è contenuto reale e mostra le sue attività normalmente.

## Promemoria per le caselle di controllo

Una casella di controllo ti avvisa quando la sua data di scadenza porta un orario: scrivi l'orario subito dopo la data, come `HH:MM` nel formato a 24 ore (`00:00` conta come nessun orario). Anche il selettore della data la scrive per te: attiva **Orario** e sceglilo.

```markdown
- [ ] Chiamare Bob 📅 2026-11-02 14:30
```

Lo attivi in **Impostazioni → Calendario → Promemoria** con **Caselle di controllo con orario**: per vault e su questo dispositivo, spento finché non lo attivi. Il promemoria arriva a quell'orario, meno l'anticipo impostato in **Anticipo per attività con orario**. Sul telefono offre **Spunta**, **Tra 1 ora** e **Domani mattina**, come il promemoria di un'attività del database attività; sul desktop l'avviso accanto offre **Apri attività**. In entrambi i casi arrivi nella nota alla riga dell'attività, anche dopo che la nota è stata rinominata o spostata.

Una casella che spunti, elimini o a cui dai un altro orario viene ripianificata in pochi secondi. Una casella con una data ma senza orario non avvisa, e le note con `plainva.tasks: false` restano fuori. Plainva non scrive nulla nella nota per un promemoria. Obsidian non conosce orari: non legge più una data `📅` seguita da un orario.

## Compatibilità con Obsidian

Le attività sono normali caselle di controllo GFM (GitHub-Flavored Markdown). Plainva non aggiunge mai una sintassi speciale: le stesse righe `- [ ]` vengono renderizzate come caselle di controllo in Obsidian e si leggono correttamente in qualsiasi editor. Le convenzioni `📅 data` e `#tag` sono lo stile comune di Obsidian-Tasks, ma sono solo testo nella tua nota.

## Query Tasks da Obsidian

Una nota proveniente da Obsidian può contenere un blocco di codice `tasks` con una query. Plainva lo disegna come elenco di attività — nell'anteprima dal vivo e nella modalità lettura, sul desktop e sul telefono, anche dentro una citazione o un callout:

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

La query resta nella nota esattamente come l'hai scritta; Plainva non scrive mai nel blocco. La modalità sorgente mostra sempre il testo semplice.

### Lavorare con l'elenco

- Spunta la casella di un'attività: Plainva scrive la riga dell'attività nella sua nota — con la data di completamento e la ricorrenza, come nella vista Attività.
- Clicca o tocca una riga: la nota si apre alla riga dell'attività.
- Clic destro su una riga sul desktop, o tocco prolungato sul telefono, apre il menu della riga: **Completate**/**Aperte**, **Cambia scadenza**, **Imposta priorità**, **Imposta stato**.
- In una nota incorporata (`![[…]]`) l'elenco è di sola lettura: niente casella, niente menu.
- Con il cursore dentro il blocco, l'editor mostra la query come testo. **Modifica query** mette il cursore nella query; sul telefono prima passa alla modifica.

In fondo al blocco compaiono il numero di attività («12 attività»), l'interruttore **Spiegazione** e **Modifica query**. **Spiegazione** mostra come Plainva ha letto ogni riga della query, con le date come giorni reali. Un risultato grande non viene tagliato in silenzio: Plainva mostra le prime 100 righe, poi **Mostra tutte (n)**.

### Che cosa capisce Plainva

Plainva legge queste righe del linguaggio di query di Tasks:

| Argomento | Righe |
|---|---|
| Stato | `done`, `not done`, `status.type is …` |
| Date | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, ciascuna con `on`, `before`, `after`, `on or before`, `on or after` oppure `in`; come giorni: `2026-11-04`, `today`, `tomorrow`, `yesterday`, giorni della settimana, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — le settimane vanno da lunedì a domenica, come in Tasks |
| Data presente o no | `has due date`, `no scheduled date`, `due date is invalid` |
| Ricorrenza | `is recurring`, `recurrence includes …` |
| Priorità | `priority is high`, `priority is above none` — sei livelli, dal più alto al più basso |
| Testo e posizione | `description`, `path`, `filename`, `folder`, `root` e `heading`, ciascuno con `includes` oppure `does not include` |
| Tag | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Sotto-elementi | `exclude sub-items` |
| Combinazione | `AND`, `OR`, `NOT`, `XOR`, con `( )`, `[ ]`, `{ }` oppure `" "` attorno alle parti |
| Ordinamento | `sort by …` con ogni chiave tranne `random`, `status.name` e `id`, a richiesta con `reverse`; dopo le tue righe vale l'ordine predefinito di Obsidian, urgenza compresa |
| Raggruppamento | `group by …`, fino a tre livelli |
| Layout e quantità | `show tree`, `hide backlink`, `hide task count` e simili, `limit 20`, `limit groups 5`, `explain` |
| Commenti e segnaposto | righe che iniziano con `#`; segnaposto come `{{query.file.path}}`, che rimandano alla nota in cui si trova la query |

### Righe che Plainva non può seguire

Ogni riga di una query rientra in uno di tre casi:

- Una riga che Obsidian conosce e Plainva non ancora — per esempio codice (`filter by function`; Plainva non esegue mai codice preso dalle note), espressioni regolari (`regex matches`), dipendenze (`is blocked`), preset o altre espressioni di data. Un avviso sopra l'elenco indica la riga e il motivo; la riga viene saltata, quindi l'elenco può mostrare più attività che in Obsidian — oppure in un altro ordine, per le righe `sort by` e `group by`.
- Una riga di layout senza equivalente in Plainva (`hide edit button`, `short mode`, …) viene accettata in silenzio.
- Una riga che anche Obsidian rifiuta (un errore di battitura, parentesi miste, una data impossibile) mostra un errore con la riga e il motivo, e nessun elenco.

### Differenze rispetto a Obsidian

- «Oggi» è il giorno del calendario.
- Le note con `plainva.tasks: false` qui contano; Obsidian non conosce questa proprietà.
- Un filtro globale e una query globale impostati in Obsidian sono nominati nella **Spiegazione**, ma non applicati.
- I caratteri di stato personalizzati (`[>]`, `[!]`, …) in Plainva non sono attività.

I blocchi Dataview restano testo semplice.

## Vedi anche

- [Note e Markdown](Notes_and_Markdown.md) — scrivere elenchi di attività nell'editor
- [Ricerca](Search.md) — ricerca full-text in tutto il vault
- [Database (.base)](Databases_Base.md) — database a livello di nota

## Completare dalla panoramica

Spuntando un’attività nella panoramica, Plainva scrive la casella nella nota sorgente e aggiorna la nota nell’indice prima di rileggere l’elenco. L’attività lascia subito **Aperte** e non riappare da un indice obsoleto.

<!-- accounts-tasks-2026-09-11 -->
## Separa attività con lo stesso titolo

Le attività del provider vengono associate in base all’identità. Le diverse ricorrenze hanno file propri. I falsi conflitti esistenti possono essere conservati come attività separate.

Questi file appartengono ad attività diverse. Le attività ricorrenti con lo stesso titolo possono essere istanze distinte. Entrambi i contenuti vengono conservati separatamente.

**Conserva come attività separate** — Questo file resta invariato: File attuale  La copia in conflitto viene conservata come file separato: copia di conflitto

<!-- task-names-2026-09-24 -->
## Come si chiamano le attività del provider

Un'attività che Plainva rispecchia da una lista di attività del tuo provider prende il nome dal suo titolo: «Chiamare il dentista» diventa `Chiamare il dentista.md` nella cartella del tuo database delle attività. Se il nome è già occupato — da una tua nota o da una seconda attività con lo stesso titolo —, la nuova attività riceve il numero libero successivo, come qualsiasi altra nota: `Spesa 2.md`, `Spesa 3.md`.

Quale attività si trovi in quale file non lo dice il nome, ma la marcatura nel frontmatter (`plainva.pim`, vedi [File Format Reference](File_Format_Reference.md)). Per questo Plainva riusa un nome esistente solo se il file contiene la stessa attività, e crea le nuove attività nello stesso ordine su ogni dispositivo: così due dispositivi assegnano gli stessi numeri. Se il titolo cambia presso il provider, Plainva aggiorna l'intestazione della nota ma non rinomina il file, quindi i collegamenti alla nota continuano a funzionare. Puoi rinominarla o spostarla tu in qualsiasi momento; la marcatura mantiene il collegamento.

**Pulire i nomi con identificativo.** Tra il 12 e il 24 settembre 2026 Plainva aggiungeva un identificativo al nome delle nuove note di attività (`Chiamare il dentista — 3f9a1c0b7d2e4a61.md`). Se il tuo vault ha ancora nomi di questo tipo, la vista delle attività — sul desktop e sul telefono — mostra una volta un avviso con l'elenco vecchio → nuovo e il numero di collegamenti aggiornati insieme. **Pulisci i nomi…** chiede ancora una conferma e poi rinomina le note in base al titolo, numerando quelle con lo stesso titolo come sopra; i collegamenti vengono aggiornati. **Nascondi** mette da parte l'avviso finché non compaiono altri nomi di questo tipo. Plainva riconosce solo i nomi che ha assegnato da sé: l'identificativo deve corrispondere alla marcatura dello stesso file. Nulla viene mai rinominato da solo. Gli altri tuoi dispositivi ricevono le rinomine come uno spostamento quando hanno la stessa versione; una versione precedente vi vede invece note eliminate e note nuove, e a volte chiede se eliminarle, a volte tiene il vecchio nome accanto al nuovo: meglio aggiornare prima quei dispositivi. Sul desktop l'avviso compare nella finestra principale.

<!-- task-lists-silent-2026-11-16 -->
## Quando le attività del fornitore non compaiono

Le attività di un elenco attività del tuo fornitore diventano note nel tuo **Database attività predefinito**. Se non ne è impostato nessuno, una riga discreta lo dice una sola volta — sopra la vista attività e nella pagina dell’account sotto **Elenchi attività**, su desktop e su telefono — con **Crea database…**, che ne crea uno e lo imposta; gli elenchi arrivano con la sincronizzazione successiva. **Nascondi** toglie la riga per questo vault su questo dispositivo; torna solo se un database attività viene impostato e più tardi rimosso. Durante la prima sincronizzazione di un dispositivo non compare nulla: il database o l’impostazione forse semplicemente non sono ancora arrivati. Un errore vero compare invece come avviso, con **Riprova**: il database attività non si riesce a leggere o non indica alcuna cartella per le nuove note, non è stato possibile creare la nota di una nuova attività oppure, sul telefono, l’indice del vault non è aperto. L’avviso scompare appena le attività arrivano.

<!-- tasks-jex-2026-09-14 -->
## Metadati Tasks e ripetizione

Desktop, mobile e anteprima dal vivo riconoscono ➕ creazione, ✅ completamento, 📅 scadenza (anche 📆 o 🗓), ⏳ pianificazione (anche ⌛), 🛫 inizio, 🆔 ID e 🔁 ripetizione. Date: YYYY-MM-DD. Gli ID esistenti restano anche spostando le righe; i dati sconosciuti rimangono nel Markdown. Come il plugin Tasks, Plainva conta 📆, 🗓 e ⌛ solo tra i campi alla fine della riga; in mezzo al testo restano testo. Se rimuovendo una scadenza una seconda data di scadenza ne prendesse il posto, Plainva lascia la riga com'è e te lo segnala.

Sono automatiche solo le regole inglesi `every [N] day/week/month/year[s] [when done]` (N: 1–999). Il completamento avanza di un periodo, anche ancora scaduto; `when done` parte dal giorno di completamento. Distanze tra date e limiti di fine mese sono rispettati. Senza data, la successiva resta senza data. Regole complesse, dipendenze, ID di blocco o duplicati, date invalide, contenuto indentato, ripetizione nativa e attività dei fornitori disattivano questo generatore.

Spuntare aggiunge la data di completamento alle attività con metadati. La ripetizione supportata aggiunge un ID se manca e assegna alla successiva un ID `pv-…` distinto. È un’unica modifica Markdown, annullabile nell’editor. Riaprire e rispuntare conserva la successiva e le sue modifiche.

Le attività native del database saltano ancora i periodi scaduti. Un piano di destinazione salvato evita duplicati. Se la successiva non è confermata, controlla la cartella; riaprire e spuntare può riprendere dopo un errore di scrittura. Se la fonte è cambiata non viene scritta una copia diversa: controlla le note e crea manualmente la successiva se necessario. Una successiva confermata e poi eliminata non viene ricreata.

## Ripristinare i filtri delle attività

Stato, ricerca, cartella, tag, filtro di scadenza e visibilità delle attività nascoste vengono ricordati per vault su questo dispositivo, anche dopo aver aperto una nota o riavviato. « Reimposta filtri » torna alle attività aperte senza altri filtri. Cartelle e tag non disponibili restano visibili e possono essere rimossi dai relativi selettori. Dimenticare il vault elimina questo stato. Il database predefinito delle attività rimane nelle impostazioni del vault; i filtri non vengono sincronizzati.

<!-- planner-capture-2026-09-20 -->
## Pianificatore, cattura rapida, priorità e stati

La vista Attività si apre su **Oggi**. Gli elenchi — una barra a sinistra sul desktop, un segmento sopra l'elenco sul telefono — sono **Oggi** (ciò che scade oggi, con **In ritardo** in cima), **Prossimamente** (i prossimi 14 giorni, per giorno), **In entrata** (attività aperte senza data), **Tutte** (le due sezioni descritte sopra, con il filtro **Aperte**/**Completate**/**Tutte**) e **Completate**. Ogni elenco attinge da entrambe le fonti, il database delle attività e le caselle nelle tue note, ordinate per priorità, poi per orario, poi per titolo. Gli altri filtri si applicano a ogni elenco, e l'elenco scelto viene ricordato per vault. Sul desktop la barra elenca anche i tag più frequenti come filtri a un clic; sul telefono la schermata **Oggi** porta all'**Oggi** del pianificatore.

Sopra gli elenchi si trova il campo di cattura; sul telefono, **+ Nuova attività** e il pulsante **＋** lo aprono come foglio. Digita una riga — `Inviare offerta domani alle 14:00 !!! #cliente ogni settimana` — e premi Invio: Plainva crea l'attività nel database delle attività. Riconosce oggi, domani, dopodomani, i giorni della settimana, «tra 3 giorni», «la prossima settimana», le date in cifre, un orario (`14:30`, `14h`), una ricorrenza (giornaliera, settimanale, mensile, annuale, «ogni lunedì», «ogni 2 settimane»), `!`, `!!` e `!!!` per priorità bassa, media e alta, e `#tags` — le parole nella lingua dell'app, cifre e segni in qualsiasi lingua. Tutto ciò che riconosce viene evidenziato nel campo ed elencato sotto come un blocco rimovibile **prima** che venga salvato qualcosa; togli un blocco e le sue parole tornano semplicemente a contare come titolo. Sul telefono, dei pulsanti rapidi scrivono le stesse parole al posto tuo. Se il database delle attività indica un elenco di un provider, un chip decide se l'attività viene creata anche lì. Senza database attività, l'attività diventa una casella nella nota giornaliera di oggi, come la creano Siri e Comandi Rapidi — per esempio `- [ ] 10:15 Inviare offerta 📅 2026-11-06 14:00`, con tag, priorità e ritmo scritti con i segni che Obsidian conosce; il campo lo dice e offre **Crea database attività**.

**Imposta priorità** nel menu di una riga (clic destro sul desktop, tocco prolungato sul telefono) offre **alta**, **media**, **bassa** e **nessuna**; una bandierina davanti al titolo la mostra. Nel database delle attività, la priorità è una colonna a selezione: un database creato ora ce l'ha già, uno più vecchio la riceve la prima volta che imposti una priorità — mai per il solo fatto di essere aperto. Una casella porta sulla sua riga il simbolo di priorità noto da Obsidian: Plainva legge 🔺 e ⏫ come alta, 🔼 come media, 🔽 e ⏬ come bassa, e scrive ⏫, 🔼 o 🔽.

`- [/]` (**In corso**) e `- [-]` (**Annullata**) sono anch'esse attività. Ricevono una propria casella nell'editor, in modalità lettura e in ogni elenco; in corso conta come aperta, annullata come chiusa. Un clic continua a spostarsi solo tra aperta e completata — completa un'attività in corso e riapre una annullata. **Imposta stato** nel menu della riga imposta i due stati; Plainva non li scrive mai da sola.

**La data di un'attività è il modo per cambiarla.** Premi la data di un'attività (dentro un giorno, il suo orario) e si apre il selettore di data — sotto la data sul desktop, come foglio sul telefono. **Cambia scadenza** nel menu della riga apre lo stesso selettore; così riceve una data anche un'attività che non ne ha. Sul telefono, **Nuova attività** e la cella data di un database scelgono il giorno dallo stesso calendario, non dalla rotella delle date del sistema. Una casella in una nota — nell'editor, nella vista di lettura e nel diario — ha sul telefono una dimensione pensata per il dito. Una voce del database delle attività conserva il suo orario, una casella riceve o cambia la sua data `📅`. Accanto al titolo **In ritardo**, **Tutte a oggi** sposta in un colpo tutte le attività in ritardo a oggi. Entrambe sono confermate da un avviso che offre **Annulla**. Nel campo di acquisizione `[[` suggerisce note e `#` tag, come nell'editor: `Invio` o `Tab` prende il suggerimento evidenziato, `Esc` chiude l'elenco.

**Scelte rapide e un orario.** Sopra il calendario il selettore offre **Oggi**, **Domani**, **Questo fine settimana**, **La prossima settimana** e **Nessuna data**, ognuna con il suo giorno della settimana. Questo fine settimana è il prossimo sabato — oggi, se è sabato o domenica; la prossima settimana è il primo giorno della settimana seguente, secondo **Inizio settimana**. In basso, **Orario** ha un interruttore: spento, l'attività scade per tutto il giorno; acceso, scegli l'orario accanto. Una scelta rapida o un giorno mantengono un orario già impostato; per cambiare solo l'orario, premi **Fine**. Una voce del database attività salva l'orario nel suo valore di scadenza (`2026-10-26T10:00`). Una casella in una nota riceve l'orario subito dopo la sua data — `📅 2026-11-06 14:30`, la forma descritta in *Promemoria per le caselle di controllo*; spegnendo l'interruttore l'orario sparisce di nuovo, e nient'altro cambia nella riga. Obsidian legge un orario così come parte della descrizione. Se **Caselle di controllo con orario** è disattivato per il vault, il selettore mostra quell'interruttore sotto l'orario — la stessa impostazione dei promemoria. Se la colonna di scadenza del database mostra solo giorni, Plainva propone una volta **Passa a data e ora**.

Altri modi per crearle: **Nuova attività** nel menu del vassoio di sistema sul desktop (quando Plainva continua a girare in background), su Android la scorciatoia del launcher **Nuova attività** (tocco prolungato sull'icona dell'app), e sul telefono **Crea come attività** quando condividi qualcosa con Plainva — il testo e gli allegati finiscono nella nota dell'attività. Come un'attività con orario te lo ricorda è descritto in [Calendario e attività esterne](Calendar_and_Tasks.md). Su iPhone e iPad anche Siri e Comandi Rapidi accettano un'attività (**Aggiungi attività**); Plainva la crea alla prossima apertura — vedi [L'app mobile](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Spuntare da un widget

La casella del widget **Oggi** registra una richiesta: la spunta compare subito, la nota cambia alla prossima apertura di Plainva, ed è allora che avvengono anche la ricorrenza e la sincronizzazione. Fino a quel momento la riga dice **verrà applicato all’apertura di Plainva**. Un’attività completata, eliminata o spostata nel frattempo resta intatta. Su iPhone serve iOS 17; al di sotto, un tocco sulla riga apre l’attività. Dettagli: [L’app per dispositivi mobili](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Sottoattività, elenchi puntati e ciò che è fatto oggi

**Sottoattività.** Una casella rientrata sotto un'altra è la sua sottoattività, come `show tree` nei blocchi `tasks` di Obsidian. Negli elenchi **Oggi**, **Prossimamente**, **In entrata** e **Completate** un'attività porta le sue sottoattività rientrate sotto di sé — aperte e completate, queste barrate — e una freccia a fine riga le comprime. Una sottoattività con una data propria compare anche nel proprio giorno; una senza data è elencata sotto la sua attività e non da sola in **In entrata**. L'elenco **Tutte** mantiene ogni casella nell'ordine della sua nota. Un'attività con sottoattività dice quante delle sue sottoattività dirette sono completate — **1 di 3 completate** —, anche con **Sottoattività** disattivato. Sul telefono l'elenco scelto porta il suo numero, come fa sempre **Oggi**.

**Elenchi puntati.** I punti elenco semplici rientrati sotto un'attività — domande, appunti — compaiono sotto il titolo come anteprima di al massimo due righe; il resto lo conserva la nota.

Entrambi sono attivi finché non li disattivi: **Sottoattività** ed **Elenchi puntati** stanno insieme agli altri filtri (caselle su desktop, chip su telefono) e vengono ricordati con essi.

**Completate oggi.** Sotto **Oggi** una riga compressa **Completate (n)** raccoglie ciò che è stato spuntato oggi — una casella secondo la sua data di completamento `✅` (che Plainva scrive a ogni spunta), una voce del database attività secondo il giorno in cui la sua nota è stata modificata l'ultima volta, perché un database non ha una propria data di completamento. Una casella completata senza data non conta: niente dice quando è stata completata. La riga è chiusa finché non la apri; il dispositivo ricorda la tua scelta. La schermata **Oggi** non mostra ciò che è completato: un'attività spuntata lì lascia l'elenco **Senza orario** e poi sta in questa riga.

**La casella sul telefono.** Nell'editor, in modalità lettura, nell'area Attività e sotto **Oggi**, il telefono disegna ogni casella di attività allo stesso modo: grande e arrotondata, riempita con una spunta se completata, riempita a metà se **In corso**, barrata se **Annullata**. Il desktop mantiene le sue caselle più piccole, pensate per il mouse.
