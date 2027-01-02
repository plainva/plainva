# Note e Markdown

Ultimo aggiornamento: 2027-01-02

Ogni nota in Plainva è un normale file Markdown (`.md`). Questa pagina spiega come scrivere comodamente e cosa finisce effettivamente nel file — perché è proprio questo che rende le tue note portabili: qualsiasi editor di testo, Obsidian o un diff di git può leggerle.

## Il principio fondamentale: tutto è testo

Qualunque cosa tu veda in Plainva — testo formattato, tabelle, proprietà, icone — è memorizzata come testo aperto:

```markdown
---
type: Note
tags: [project]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Il mio progetto

Un pensiero **in grassetto** con un link a [[Un'altra nota]].

- [ ] Prima attività
```

Il blocco tra le righe `---` è il **frontmatter** (YAML): è lì che vivono le proprietà della nota. Sotto viene il normale testo Markdown. La presentazione specifica di Plainva (icona, colore dell'intestazione) è raggruppata sotto l'unica chiave `plainva:` — gli altri programmi la ignorano semplicemente.

## Scrivere in Anteprima dal vivo

**Anteprima dal vivo** è la modalità predefinita: il Markdown viene renderizzato mentre digiti restando comunque sempre modificabile.

### Il menu slash

Digita `/` per aprire il menu di inserimento: all'inizio di una riga, dopo uno spazio, una parentesi, un segno di punteggiatura o un emoji; una `/` subito dopo una lettera o una cifra, come in `e/o`, resta una barra. Il pulsante ＋ sul telefono e Ctrl+Spazio aprono il menu ovunque. È suddiviso in sezioni:

- **Blocchi di base** — Testo, Titolo 1–6, Elenco puntato, Elenco numerato, Elenco di cose da fare, Citazione, Blocco di codice, Tabella, Separatore, **Data**, **Ora**, **Data e ora**, **Formula (LaTeX)**, **Diagramma Mermaid**
- **Formattazione** — Grassetto, Corsivo, Barrato, Codice in linea, Evidenziazione, **Emoji**
- **Link e media** — Link, Link interno, Immagine (web), Immagine interna, Incorpora, Incorpora database, Crea database in linea
- **Documento** — Icona del documento, Colore dell'intestazione, Inserisci modello
- **Callout** — 13 varianti (Nota, Info, Da fare, Riepilogo, Suggerimento, Successo, Domanda, Avviso, Fallimento, Pericolo, Bug, Esempio, Citazione)

### Altri aiuti per la scrittura

- **Barra degli strumenti di selezione** — seleziona del testo e una piccola barra offre **Grassetto**, **Corsivo**, **Barrato**, **Codice in linea**, **Evidenziazione** e **Link**.
- **Menzioni `@`** — digita `@` ovunque nel testo per inserire una **Data** (Oggi, Domani, Ieri o **Scegli una data…**, memorizzata come data ISO), un link a una **Nota**, o un incorporamento di **Database**.
- **Data e ora** — i comandi slash **Data**, **Ora** e **Data e ora** (`/data`, `/ora`, `/datetime`) scrivono la data di oggi come `YYYY-MM-DD` e l'ora attuale come `HH:mm`, la data come `@` **Oggi**, l'ora come il diario. È testo semplice: resta com'è stato scritto e non avanza con l'orologio.
- **Emoji** — il comando slash **Emoji** (`/emoji`) apre un selettore di emoji alla posizione del cursore; oppure digita `:name` (ad esempio `:rocket`) per ottenere suggerimenti in linea. In entrambi i casi Plainva inserisce il carattere emoji vero e proprio (Unicode portabile), mai uno `:shortcode:` — così la nota resta leggibile in Obsidian, su GitHub e ovunque altro. (Questa funzione è indipendente dall'**Icona del documento** della nota, memorizzata nel frontmatter.)
- **Maniglie dei blocchi** — al passaggio del mouse compare una maniglia a sinistra di ogni paragrafo: trascinala per spostare il blocco, clicca per aprire **Azioni sul blocco** (**Trasforma in** Testo/Titolo/Elenco/Da fare/Citazione/Blocco di codice, **Duplica**, **Sposta su**/**Sposta giù**, **Elimina blocco**). Se trascini un elenco accanto a un altro elenco dello stesso tipo, Plainva inserisce una riga separatrice invisibile `<!-- -->` in modo che i due elenchi restino separati — in Markdown, elenchi dello stesso stile si fonderebbero altrimenti nonostante la riga vuota (anche in Obsidian).
- **Tabelle** — renderizzate come widget con celle modificabili con un clic. La visualizzazione della cella rende la formattazione (**grassetto**, *corsivo*, `codice`, evidenziazione), i link cliccabili (`[[Link interno]]`, indirizzi web) e `<br>` come interruzione di riga; durante la modifica vedi il testo grezzo. Il menu della tabella offre l'inserimento/eliminazione di righe e colonne oltre all'allineamento (**Allinea a sinistra**/**Allinea al centro**/**Allinea a destra**). La cella si apre in un campo che cresce e va a capo con il testo: **Enter** salva, **Shift+Enter** aggiunge un’interruzione di riga (scritta come `<br>`), **Esc** annulla. Una tabella può stare anche in una citazione, in un callout o in una voce di elenco; l'**Anteprima dal vivo** la disegna lì come tabella, e ciò che modifichi in una cella o con il menu della tabella Plainva lo scrive al suo posto, senza toccare le altre righe. Lascia una riga vuota sotto la tabella (in una citazione o in un callout, una riga con solo `>`): una riga subito sotto diventa un'altra riga della tabella, anche senza `|`, come in Markdown.
- **Gli elenchi continuano da soli** (Invio inserisce il prossimo marcatore di elenco), i blocchi di codice ottengono un'evidenziazione sensibile al linguaggio (anche in modalità lettura), il contenuto incollato viene convertito in Markdown (incolla intelligente) e i titoli possono essere ripiegati. Ciò che copi o tagli in Plainva e incolli di nuovo in Plainva mantiene il suo Markdown: titoli, link, attività ed elenchi rientrati; lo stesso vale per un passaggio che trascini all'interno di una nota.
- **Ripiegare gli elenchi**: un clic sul punto di una voce con sottovoci le ripiega; il punto assume il colore di accento e un «…» segna il punto, un secondo clic le riapre. Il file non cambia mai. I punti si alternano per livello (• ◦ ▪) e le righe di continuazione stanno esattamente sotto il testo della voce, anche sul telefono, dove il punto è l’unico comando di ripiegatura.
- **Ripiegare le sezioni**: nell’**Anteprima dal vivo**, dopo ogni intestazione sotto cui c’è qualcosa compare una piccola freccia; un clic (un tocco sul telefono) ripiega la sezione fino alla prossima intestazione dello stesso livello o di un livello superiore, la freccia assume il colore di accento e punta di lato, un secondo clic la riapre. Da tastiera si fa lo stesso con `Ctrl+Shift+[` e `Ctrl+Shift+]` (macOS: `⌘⌥[` e `⌘⌥]`), anche in **Sorgente Markdown**. In una nota molto grande appena aperta, la sezione si ripiega non appena Plainva ne ha letto la fine. Il file non cambia mai e, chiusa la nota, tutto torna aperto. Ciò che digiti alla fine di una riga ripiegata finisce in quella riga; Invio inizia una nuova riga sotto la sezione ripiegata; dopo una voce di elenco, una citazione o un callout ripiegati, Invio vi prosegue l’elenco o la citazione, come alla fine dell’ultima riga nascosta. Se Invio dovesse modificare quella riga stessa, per esempio chiudere una voce di elenco vuota, inizia invece una riga semplice, oppure la sezione si espande soltanto. Canc e le scorciatoie di cancellazione non portano via da lì nulla di nascosto: prima la sezione si espande, e la pressione successiva cancella ciò che vedi. Lo stesso vale per spostare righe (`Alt+↑`, `Alt+↓`) e scambiare due caratteri (`Ctrl+T` su macOS): su una riga ripiegata prima la sezione si espande, e la pressione successiva sposta ciò che vedi. Se è selezionata l’intera sezione, si sposta ripiegata. Backspace cancella come sempre l’ultimo carattere visibile. Se la struttura, un link o la ricerca ti portano in un punto di una sezione ripiegata, questa si riapre da sola. Le intestazioni dentro citazioni, callout ed elenchi non hanno una freccia propria; si ripiegano con il loro blocco.
- **Posizione di scorrimento**: ogni nota si apre dove l’avevi lasciata; ricordata per dispositivo, non sincronizzata.
- **Trova e sostituisci** all'interno della nota corrente: `Ctrl+F` (vedi [Ricerca](Search.md)).
- **Controllo ortografico** — disattivato per impostazione predefinita. Attivalo in **Impostazioni → App → Editor e note** e le parole scritte in modo errato vengono sottolineate in note, celle di tabella, e-mail, commenti, voci del diario e attività; codice, indirizzi web, chiavi e password non vengono mai controllati. Plainva usa il correttore ortografico del tuo sistema e le sue lingue e non porta dizionari propri. Finché è attivo, un clic destro in quel testo apre il menu del sistema con i suggerimenti invece di quello di Plainva; una cella di tabella mantiene il suo menu della tabella. L'impostazione appartiene a questo dispositivo. Su Linux i dizionari vengono dal sistema, nelle lingue impostate nel sistema: se non viene sottolineato nulla, installa il dizionario Hunspell della tua lingua (per esempio il pacchetto `hunspell-it`) e riavvia Plainva.

## Link e backlink

- **Link interni**: `[[Nome nota]]` (wiki-link) — tramite il menu slash o `@` con ricerca integrata delle note. Funzionano anche i classici link Markdown `[testo](percorso.md)`, compresi quelli verso una cartella, un'immagine o qualsiasi altro file del vault. L'aspetto dei link si sceglie in **Impostazioni → App → Aspetto**: **Link alle note** — wiki-link e link Markdown nel vault — **Sottolineato**, **Colorato**, **Solo colore** o **Discreto**; **Link al web** **Sottolineato** o **Solo colore**. Di serie entrambi sono sottolineati; un link a una nota che non esiste ancora resta attenuato e tratteggiato in ogni aspetto.
- **Come un link trova la sua nota**: un wiki-link indica una nota con il suo **nome di file** — ovunque nel vault, senza distinguere maiuscole e minuscole — oppure con il suo percorso, o anche solo con la parte finale (`[[Clienti/Lettera]]`). Se le proprietà di una nota contengono un `title`, anche quel titolo porta alla nota; un file che *si chiama* come il link viene sempre prima. Quando due note hanno lo stesso nome, vince quella nella stessa cartella della nota che contiene il link, poi quella con il percorso più corto — e una nota con quel nome al livello più alto del vault viene prima di entrambe. Per indicare esattamente un posto, scrivi un percorso: `/Cartella/Nota` dal livello più alto del vault, `./Nota` o `../Cartella/Nota` dalla cartella della nota corrente. La risposta è la stessa sul desktop e sul telefono, nel grafo, nei backlink e nei database. Quando scegli una nota dopo `[[` o `@`, Plainva scrive il suo nome di file e mantiene come testo del link un titolo che si legge diversamente (`[[Lettera|Lettera di offerta]]`); se due note hanno quel nome, scrive il percorso.
- **Come un link Markdown trova il suo file**: un link Markdown `[testo](destinazione)` viene letto prima a partire dalla cartella della nota corrente — `[Lettera](Archivio/Lettera.md)` in `Progetti/Piano.md` è `Progetti/Archivio/Lettera.md`, come lo legge qualsiasi lettore Markdown. Se lì non c'è nulla, porta dove porta il wiki-link con lo stesso testo: al percorso dal livello più alto del vault, poi al nome del file o alla parte finale del suo percorso ovunque nel vault, infine al `title` di una nota. Così `[Lettera](Lettera.md)` e `[Lettera](Lettera)` trovano la nota in qualsiasi cartella. `.md` può essere omesso, maiuscole e minuscole non contano, e uno spazio si scrive `%20` — oppure la destinazione va tra parentesi angolari: `[x](<La mia lettera.md>)`. `/Cartella/File`, `./File` e `../Cartella/File` indicano esattamente un posto. Una destinazione che termina con uno slash indica una **cartella** (`[Archivio](Archivio/)`): il link apre l'`index.md` della cartella, oppure mostra la cartella se non ne ha uno. La risposta è la stessa sul desktop e sul telefono — nell'editor e in modalità lettura, nelle celle di tabella, nel diario e nei commenti —, nel grafo e nei backlink.
- **Link a una sezione**: `[[Nota#Titolo]]` apre la nota a quel titolo, `[[#Titolo]]` salta dentro la nota corrente, e `[testo](#titolo)` in stile GitHub fa lo stesso — si risolvono sia il testo letterale del titolo sia lo slug (`cool-header`); `[[Nota#^id]]` raggiunge una riga che termina con `^id`. Digitando `[[Nota#` vengono proposti i titoli della nota. Un titolo che non esiste più lo dice con un messaggio invece di non fare nulla.
- **Destinazioni non ancora create**: un wiki-link a una nota che non esiste ancora viene mostrato **attenuato e con una sottolineatura tratteggiata** (sia in anteprima dal vivo sia in modalità lettura). Un **clic crea la nota** e la apre — viene collocata nella cartella della nota corrente (oppure nel percorso indicato, se il link ne contiene uno, ad es. `[[Cartella/Nuova nota]]`). Per essere avvisato prima, abilita **Impostazioni → App → Editor e note → Chiedi prima di creare link vuoti**. Un link Markdown fa lo stesso quando la sua destinazione è un nome di nota semplice (`[x](Nuova nota)`, `[x](Nuova nota.md)`). Un link Markdown che indica un percorso, una cartella o un altro tipo di file e non porta da nessuna parte segnala che la destinazione non è stata trovata e non crea nulla.
- **Link verso l'esterno**: Plainva apre solo link web (`http://`, `https://`), indirizzi email (`mailto:`) e numeri di telefono (`tel:`) — da una nota, una cella di tabella, una proprietà di tipo URL, email o telefono, il diario o una email. Qualsiasi altro schema (`javascript:`, `file:`, link verso altre app come `obsidian://`) non si apre, e un messaggio lo dice; sul desktop come sul telefono.
- **Backlink**: la sezione **Backlink** nella barra laterale destra mostra quali note collegano quella attiva — raggruppate per file sorgente, con un contatore per le occorrenze multiple. Sotto ogni file è elencata ogni occorrenza con le intestazioni e le voci di elenco che la precedono e la riga stessa; un clic porta esattamente lì. Sul telefono il foglio di contesto della nota mostra gli stessi punti. Le righe sono ordinate per **Titolo**; il pulsante di ordinamento sopra di esse passa a **Ultima modifica** o **Numero di collegamenti**, scegliere di nuovo la stessa chiave inverte la direzione, e la scelta viene ricordata su questo dispositivo. Ogni occorrenza mostra la sua riga insieme alla riga prima e a quella dopo, purché appartengano allo stesso passaggio; il link stesso appare nel colore dei link, e una riga lunga viene accorciata attorno al link (anche sul telefono).
- **Rinomina con cura dei link**: quando rinomini un file nell'albero dei file, Plainva aggiorna ogni link ad esso in tutto il vault (le ancore come `#Sezione` vengono preservate) e riporta: "N link in M file sono stati aggiornati al nuovo nome." Un link che raggiunge la nota tramite il `title` delle sue proprietà resta com'è — quel titolo non cambia con il nome del file.
- **Tag**: `#project` — o annidato, `#project/website` — in qualsiasi punto del testo è un tag. È disegnato come una piccola pillola mentre scrivi e mentre leggi, e un clic su di esso apre le note che lo portano (sul telefono: un tocco in modalità lettura). Che cosa conta come tag e come i tag ricevono un colore: [Ricerca](Search.md).

## Link a una nota dall'esterno

Ogni nota ha un indirizzo che la apre da ovunque: un evento del calendario, un'attività nell'elenco del tuo fornitore, una mail, un segnalibro, una chat o un'altra app:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Copia link** mette quell'indirizzo negli appunti: sul desktop nel menu ⋮ della nota, nel menu della scheda e nel menu contestuale dell'albero dei file; sul telefono nel menu della nota e nel foglio di un file.
- **A un titolo o a una riga**: il menu del blocco (la maniglia a sinistra di un blocco; sul telefono il foglio del blocco) e, sul desktop, il menu del clic destro nell'editor offrono **Copia link** — l'indirizzo esatto di quel titolo o blocco — e **Copia link del blocco** — un link per le tue note come `[[Piano#Obiettivi]]` o `[[Piano#^k3x9qa]]`. Un blocco senza identificativo ne riceve uno: Plainva scrive ` ^k3x9qa` (sei lettere e cifre) alla fine del paragrafo o della voce di elenco, per una tabella su una riga a sé sotto di essa — come se l'avessi digitato, quindi Annulla lo toglie. Frontmatter, blocchi di codice, formule e righe vuote non ricevono identificativi. Nell'editor un identificativo appare attenuato alla fine della sua riga, e così come è scritto finché il cursore è in quella riga; la modalità lettura lo nasconde.
- **Suggerimenti**: digitando `[[Nota#^` compaiono gli identificativi di blocco che la nota ha già, con l'inizio del loro testo.
- **In un evento**: **Collega una nota** nell'editor dell'evento aggiunge `[Titolo](plainva://open?…)` alla descrizione. L'anteprima dell'evento lo mostra come chip con il nome della nota; un clic la apre.
- **Cliccato in Plainva**: un link `plainva://` in una nota, una mail, un evento o un'attività apre la nota in Plainva, sul desktop e sul telefono. Non viene mai passato al sistema.

Cosa può fare un link, e cosa no:

- Si limita ad **aprire**. Non crea mai una nota, non scrive, non esegue nulla e non cambia impostazioni; i parametri che Plainva non conosce vengono ignorati.
- `vault` è il **nome** del vault come lo mostra Plainva — mai la sua cartella sul disco. Su un altro dispositivo il link funziona se lì il vault ha lo stesso nome. Se il nome appartiene a un altro vault di questo dispositivo, Plainva chiede prima di cambiare; se nessun vault — o più di uno — di questo dispositivo ha quel nome, lo dice. Rinominare un vault interrompe i link con il vecchio nome. Se il vault non è su questo dispositivo ma la nota è nel vault aperto, Plainva chiede se aprirla lì.
- `path` è il percorso della nota nel vault. Se la nota è stata spostata, o rinominata mentre il vecchio nome è ancora il `title` delle sue proprietà, Plainva la trova con la regola dei link wiki. Altrimenti dice che la nota non c'è.
- `heading=` o `block=` (uno dei due) salta a un titolo o a un blocco.
- Un link apre note, database, immagini e file di testo — mai un programma o un altro file che il sistema aprirebbe. File e cartelle il cui nome inizia con un punto — file nascosti, le cartelle di Plainva — non vengono mai aperti da un link. Un link che attendeva un vault viene scartato dopo un minuto.
- I link iniziano sempre con `plainva://`. Le versioni di sviluppo e Labs rispondono a `plainva-dev://` e `plainva-labs://`, quindi non tolgono mai i link all'app installata.
- Il sistema impara l'indirizzo quando Plainva viene installato (programma di installazione Windows, app macOS, pacchetto deb o rpm, Android, iOS). Un AppImage senza integrazione col desktop non è registrato; i link cliccati dentro Plainva funzionano comunque.

## Proprietà (frontmatter)

La sezione **Proprietà** nella barra laterale destra mostra il frontmatter della nota come un modulo. Ogni proprietà è una riga: icona del tipo, nome, valore e, sul bordo destro, ciò che la riga permette — un lucchetto sui campi protetti e, al passaggio del mouse, **Elimina proprietà** e il fumetto dei commenti. I valori si modificano sul posto e vanno a capo invece di essere tagliati. **Aggiungi proprietà** ne crea di nuove; ogni proprietà ha un **Tipo di campo**:

| Gruppo | Tipi |
|---|---|
| **Base** | Testo, Numero, Casella di controllo, Data, Data e ora |
| **Scelta** | Selezione, Stato, Selezione multipla |
| **Elenchi e relazioni** | Elenco, Tag, Relazione |
| **Web e contatti** | URL, Email, Telefono |

I tipi a scelta possono avere opzioni fisse con un **Colore** e (per **Stato**) un **Gruppo**/fase — questi elenchi di opzioni sono gestiti nei database (`.base`), vedi [Database (.base)](Databases_Base.md).

**Rinominare:** il nome di una proprietà si cambia nella sua riga, solo in questa nota. Valore, commento e ordine restano, e un nome che la nota ha già (con qualsiasi uso di maiuscole) viene rifiutato con un messaggio. Sul telefono un tocco sulla proprietà in **Dettagli della nota** → **Proprietà** apre il suo foglio, con **Rinomina** in fondo (anche con una pressione prolungata). Una colonna di un database, invece, si rinomina in tutte le sue note, vedi [Database (.base)](Databases_Base.md).

Protetti sono i **campi di sistema OKF** gestiti da Plainva: `type` (il valore è selezionabile da un menu a tendina di tipi noti, nome/tipo di campo/eliminazione sono bloccati) e — dove note più vecchie lo portano ancora — `okf_version` (solo visualizzazione; da OKF 0.2 il campo appartiene solo all'`index.md` radice). Approfondimento: [OKF](OKF.md).

### Stato, avviso di obsolescenza e marchio di revisione (OKF 0.2)

Cinque proprietà opzionali di OKF 0.2 permettono a una nota di dichiarare da dove viene e se è ancora valida — Plainva le mostra senza alcuna configurazione:

- **Badge di stato:** se una nota porta `status: draft` o `status: deprecated`, l'intestazione del documento mostra il badge **Bozza** o **Dismessa**. `stable` resta silenzioso. Una tua colonna `status` con altri valori (ad esempio `Open`) non viene toccata — è una proprietà ordinaria e non riceve alcun badge.
- **Avviso di obsolescenza:** una volta superato `stale_after`, sopra la nota compare **Segnata come obsoleta (dal …)** con **Apri le proprietà**. L'avviso non cambia nulla nella nota; ricorda soltanto.
- **Fiducia e provenienza:** una sezione a sé nel pannello delle proprietà riassume `generated` (Generata), `verified` (Verificata), `sources` (Fonti, cliccabili), `status` e `stale_after` (Obsoleta dopo) e ne ricava un livello: **Non verificata**, **Confermata dalla macchina** o **Rivista da una persona**. Compare finché l'IA è attiva su questo dispositivo, o quando la nota porta tali campi.
- **Segna come revisionata:** il pulsante in quella sezione aggiunge il tuo nome con l'istante corrente all'elenco `verified` (`human:<nome>`); Plainva chiede il nome una volta per vault e lo tiene solo su questo dispositivo (modificabile in **Impostazioni → Vault → Note e archiviazione → Annotazioni → Il tuo nome (annotazioni e revisioni)**). Sul telefono la stessa azione si trova nel pannello di contesto della nota.

Plainva imposta `generated` e `sources` solo dove crea le note lui stesso — nell'importatore, nella cattura e-mail, nella sincronizzazione delle attività, quando conservi una risposta dell'IA con **Conserva come nota**, e quando l'IA crea una nota o una voce di database (come bozza che crei tu, o subito con **Applica direttamente**); anche una nota creata da un agente esterno porta `generated`. L'editor non timbra mai da solo, e le note esistenti non vengono timbrate a posteriori. Il contratto dei campi è nella [File Format Reference](File_Format_Reference.md), l'approfondimento sotto [OKF](OKF.md).

## Icona del documento e colore dell'intestazione

Ogni nota può avere un'icona (in stile Notion sopra il titolo, visibile anche nelle schede e nell'albero dei file) e una striscia di colore a larghezza piena:

- In Anteprima dal vivo, passa il mouse sopra il titolo: **Aggiungi icona** / **Aggiungi colore intestazione** (in seguito: **Cambia icona** / **Cambia colore intestazione**) — oppure usa i comandi slash **Icona del documento** e **Colore dell'intestazione**.
- Il selettore di icone ha due modalità — **Emoji** e **Icone** — che si usano nello stesso modo: una sola zona in alto, una sola ricerca, **categorie** (schede) in entrambe le modalità e una sezione **Usati di recente** che sopravvive a un riavvio.
- Il set comprende circa **400 icone selezionate** in dieci categorie (Sapere e file, Lavoro e attività, Tecnologia, Persone e contatti, Creatività e media, Quotidiano e casa, Natura e meteo, Viaggi e luoghi, Denaro e numeri, Simboli e stati). La ricerca considera nomi e parole chiave.
- In modalità icone scegli un **colore** in alto: la stessa tavolozza della fascia dell'intestazione, **A** per il colore predefinito e il disco con l'anello di tonalità (**Colore personalizzato …**) per un valore libero; vale per l'icona che toccherai subito dopo. La stessa griglia compare ovunque Plainva chieda un colore, anche sul telefono.
- Entrambe sono memorizzate nel frontmatter sotto `plainva:` (`icon`, `icon_color`, `header_color`) — pura presentazione che non influisce sugli altri programmi.

## Modelli

Imposta una **Cartella dei modelli** in **Impostazioni → Vault → Note e archiviazione** (**Scegli cartella…** accanto al campo permette di scegliere la cartella direttamente nel vault). Poi inserisci i modelli con `Ctrl+Alt+T` o il comando slash **Inserisci modello**. I modelli definiscono completamente il contenuto dei nuovi file — incluso il frontmatter: se un modello porta un proprio `type`, vince il modello. Quando inserisci in una nota esistente, il frontmatter del modello viene omesso — viene inserito solo il contenuto.

**Segnaposto**: i modelli compilano segnaposto con nome — nessuno script, nessuna espressione; niente di tutto ciò esegue codice.

| Segnaposto | Cosa inserisce |
| --- | --- |
| `{{title}}` | Il titolo della nota |
| `{{date}}`, `{{time}}` | Data e ora; con un formato personalizzato: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Una data spostata, combinabile con un formato |
| `{{yesterday}}`, `{{tomorrow}}` | Il giorno prima, il giorno dopo |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Quel giorno della settimana, di questa settimana o della successiva; un formato segue i secondi due punti: `{{weekday:monday:DD.MM.}}`. Il giorno in cui inizia la settimana dipende dalla tua impostazione del calendario |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Un link alla nota giornaliera di oggi, di domani o di ieri; con un'etichetta a tua scelta: `{{daily+1:Domani}}` — «oggi» è il giorno in corso secondo **La giornata finisce alle**; in una nota giornaliera o di riunione, il giorno di quella nota |
| `{{folder}}`, `{{vault}}` | La cartella della nota, il nome del vault come lo mostra Plainva (il nome che gli hai dato, altrimenti sul desktop la sua cartella) |
| `{{cursor}}` | Nessun testo — indica dove atterrerà il cursore in seguito |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Ti chiede del testo (mostrato come *Label*) |
| `{{select:Label\|A,B,C}}` | Ti chiede con un elenco di opzioni |
| `{{date_prompt:Label}}` | Ti chiede una data |
| `{{selection}}` | Il testo selezionato — quando inserisci un modello |
| `{{clipboard}}` | Gli appunti — arrivano come una **domanda precompilata**, mai inosservati nella nota |
| `\{{date}}` | Il segnaposto stesso, non risolto |

**Lingua delle date**: i nomi dei giorni e dei mesi (`dddd`, `MMMM`) seguono la lingua dell'app — in un'interfaccia tedesca `{{date:dddd, D. MMMM YYYY}}` scrive quindi *Mittwoch, 29. Juli 2026*. Il **nome del file** di una nota giornaliera resta volutamente in inglese: deve corrispondere al formato che l'ha creato, altrimenti Plainva non ritrova più le note giornaliere esistenti.

**Inserire in una nota giornaliera**: un modello che inserisci in una nota giornaliera riempie `{{date}}`, `{{date+1}}` e `{{daily-1}}` con il giorno di quella nota, non con oggi — come quando la nota giornaliera viene creata dal suo modello. `{{time}}` resta l'ora attuale; in ogni altra nota `{{date}}` è oggi.

Quando un modello chiede qualcosa, Plainva pone **tutte** le domande in un unico dialogo prima che la nota venga scritta — sia che tu inserisca sia che tu crei; annullare non crea nulla. Solo per le note create in background (per esempio nella sincronizzazione delle attività) non viene chiesto nulla: lì le risposte restano vuote. Un segnaposto che Plainva non conosce resta visibile — così un errore di battitura sembra un errore di battitura.

**Sul telefono** funziona lo stesso motore: i segnaposto vengono compilati, le domande di un modello arrivano insieme in un unico foglio (annullare non crea nulla), e le regole cartella → modello e tipo di nota → modello si applicano anche lì — quindi una nota in `Projekte/` inizia allo stesso modo su entrambi i dispositivi. Le regole si possono definire anche sul telefono (**Impostazioni → Note e archiviazione**), e lì `{{weekday:…}}` segue l'impostazione **Inizio settimana** in **Impostazioni → Aspetto**; l'impostazione appartiene al vault aperto e lo segue sugli altri tuoi dispositivi, così lo stesso modello dà la stessa data su entrambi.

**Impostazioni proprie del modello**: un modello può portare impostazioni valide solo per sé — che le sue attività restino fuori dalla vista **Attività**, o a quali database appartiene. Una nota creata da esso non le eredita. Le note che hai creato da un modello fino alla versione 0.8.5 possono ancora portarle; le [FAQ](FAQ.md) spiegano come trovarle.

**Modelli per cartella**: in **Impostazioni → Vault → Note e archiviazione → Modelli** associ una cartella a un modello — ogni nuova nota creata lì parte allora da esso, senza che tu debba scegliere nulla. L'associazione copre anche le sottocartelle; quando più corrispondono, vince il percorso più lungo (`Progetti/Clienti` batte `Progetti`). Allo stesso modo associ un modello a un **tipo di nota**; si applica quando nessuna regola di cartella copre la nota — la cartella batte il tipo. **Nuova nota da modello …** (clic destro nell'albero dei file, la palette dei comandi o il selettore rapido) ti permette di sceglierne uno esplicitamente — questo batte ogni associazione. Le associazioni vivono nelle impostazioni, non nelle note, e viaggiano verso i tuoi altri dispositivi tramite la sincronizzazione delle impostazioni.

Creare modelli funziona da qualsiasi punto: la palette dei comandi (`Ctrl+P`) offre **Crea nuovo modello** (si apre un modello nuovo pronto per la modifica) e **Salva la nota corrente come modello** (copia la nota aperta nella cartella dei modelli). I modelli sono normali file Markdown — modificali, rinominali o eliminali direttamente nell'albero dei file. Sul telefono entrambi sono anche nella palette dei comandi (`>` nel campo di ricerca); per il secondo, aprila dal menu **⋮** della nota → **Comandi**.

## Note giornaliere

**Nota giornaliera** (barra laterale) o un clic nel **Calendario** crea la nota di oggi con il **Formato delle note giornaliere** nella **Cartella delle note giornaliere** configurata, facoltativamente da un modello.

Una nota giornaliera può contenere anche un **diario**: brevi voci con un orario (`- 14:05 Testo`) sotto l'intestazione **Journal**, scritte con `Ctrl+Shift+J` o **Voce di diario** e lette su tutti i giorni nella vista del diario. Sono normali righe di elenco — vedi [Diario](Journal.md).

## Attività, formule, diagrammi e note a piè di pagina

- **Caselle di attività**: `- [ ] attività` viene renderizzata ovunque come casella di controllo — e in **modalità lettura** puoi cliccarla: Plainva riscrive `[x]` o `[ ]` nel file. Un'attività completata è mostrata attenuata e barrata — nella nota come nella vista delle attività.
- **Callout**: una citazione che inizia con `> [!tip] Titolo` (o una delle 13 varianti del menu slash) è disegnata come un'unica scheda — una linea sottile nel colore del callout, una tinta leggera e il titolo in quel colore; senza titolo la scheda mostra il nome della sua variante. L'aspetto è lo stesso nell'anteprima dal vivo, in modalità lettura e sul telefono; una citazione normale mantiene la sua barra.
- **Elenchi annidati**: dal secondo livello in poi, una linea sottile sotto ogni punto superiore mostra quali voci stanno insieme — nell'anteprima dal vivo e in modalità lettura.
- **Formule matematiche (LaTeX)**: `$E = mc^2$` in linea e `$$…$$` come blocco vengono renderizzati come formule sia in modalità lettura sia nell'anteprima dal vivo (KaTeX). Con il cursore all'interno di una formula vedi la sintassi; un clic su una formula renderizzata la apre per la modifica. Solo la modalità sorgente mostra sempre la sintassi grezza. Non devi imparare a memoria il blocco `$$…$$` — il comando slash **Formula (LaTeX)** (`/katex`) lo inserisce e posiziona il cursore al suo interno. Un link wiki `[[…]]` resta un link anche tra i simboli del dollaro: se si trova dentro una formula, la modalità lettura e l'anteprima dal vivo mostrano quel tratto come testo con il link, non come formula (ad esempio `$A[[1,2]]$`).
- **Diagrammi Mermaid**: un blocco di codice con il linguaggio `mermaid` (nel modo più rapido tramite il comando slash **Diagramma Mermaid**, `/mermaid`) viene disegnato come diagramma in modalità lettura e nell'anteprima dal vivo — un clic sul diagramma mostra il codice per la modifica:

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Note a piè di pagina**: `Testo[^1]` più `[^1]: La nota a piè di pagina.` alla fine — la modalità lettura renderizza il riferimento e l'apparato delle note a piè di pagina con segni di salto. Il modo più rapido è il comando slash **Nota a piè di pagina** (`/footnote`): inserisce il prossimo riferimento libero e salta direttamente alla definizione in fondo alla nota.
- **Query di Tasks**: un blocco di codice `tasks` scritto per Obsidian viene disegnato come elenco di attività nell'anteprima dal vivo e nella modalità lettura — le attività si possono spuntare direttamente lì. La query stessa resta intatta nella nota; vedi [Query Tasks da Obsidian](Tasks.md#query-tasks-da-obsidian).

## Testo da destra a sinistra

Arabo, ebraico, persiano e le altre scritture da destra a sinistra vengono composti automaticamente da destra a sinistra — paragrafo per paragrafo, senza impostazioni da attivare. Ogni paragrafo, titolo, elemento di elenco, riga di citazione e cella di tabella segue la sua prima lettera dopo la sintassi Markdown: un paragrafo che inizia con una parola araba parte da destra, uno che inizia con una parola latina da sinistra, e una stessa nota può mescolare entrambi. Punti elenco, caselle di spunta, barra della citazione e rientro passano a destra insieme al testo; la `x` di `- [x]` non conta come parola, quindi un'attività completata resta a destra. Una riga senza lettere (un numero, un nuovo elemento di elenco vuoto) mantiene la direzione della riga sopra.

- La stessa regola vale in **Anteprima dal vivo**, in **Sorgente Markdown** e in **Modalità lettura**, sul computer come sul telefono, e sulle schede della **Bacheca appunti** e del **Diario**.
- I blocchi di codice, le formule e le proprietà in cima a una nota restano sempre da sinistra a destra.
- L'interfaccia mantiene la sua lingua e il suo layout: i nomi nell'albero dei file, nei risultati di ricerca e negli elenchi restano al loro posto e mostrano soltanto i loro caratteri nell'ordine giusto.
- Un paragrafo che inizia con una parola latina (il nome di un prodotto, per esempio) va da sinistra a destra. Inizialo con una parola della tua lingua e si gira.

## Stampa e salvataggio come PDF

Il menu **⋮** dell'editor e la palette dei comandi (`Ctrl+P`) hanno **Stampa / Salva come PDF…**: la stampa usa sempre la vista di lettura (da dal vivo/sorgente, Plainva passa prima a quella). Nella finestra di dialogo di sistema puoi scegliere "Salva come PDF" invece di una stampante.

## Esportare una nota

- **Esporta come Markdown…** (menu **⋮** dell'editor o palette dei comandi): salva una copia della nota in qualsiasi posizione tramite la finestra di dialogo di sistema — ad esempio per consegnarla a un altro programma. Gli allegati collegati (immagini) non vengono copiati insieme; se la nota ne referenzia, Plainva mostra un breve avviso. Se la nota ha annotazioni aperte, Plainva chiede prima **Includere le annotazioni?** — **Come elenco alla fine (leggibile ovunque)** o **Marcate nel testo (CriticMarkup)**; i marcatori di ancoraggio invisibili vengono rimossi in ogni caso.
- **PDF**: usa **Stampa / Salva come PDF…** (sopra) e scegli "Salva come PDF" nella finestra di dialogo di sistema.

## Aprire una nota in un altro editor

Le tue note sono normali file `.md`, quindi qualsiasi editor Markdown può aprirle. Il menu **⋮** dell'editor include **Apri nell'app predefinita**, che passa la nota corrente all'app che il tuo sistema usa per i file Markdown (Byword, MacDown, VS Code e così via). Plainva continua a osservare il file, quindi le modifiche che fai lì compaiono automaticamente qui.

## Immagini e allegati

- **Inserimento**: comandi slash **Immagine interna** (cerca e incorpora dal vault) o **Immagine (web)** (tramite URL). Inoltre: puoi semplicemente **incollare** un file dagli appunti (Ctrl+V) — un'immagine così come un PDF o un foglio di calcolo. E puoi **trascinare i file dall'esplora risorse nell'editor**: le immagini vengono incorporate (`![[…]]`), gli altri file vengono copiati e collegati (`[[…]]`). Dove finiscono questi file è un'impostazione: **Impostazioni → Il tuo archivio → Note e archiviazione → Cartella degli allegati** (predefinita `Attachments`, con esplora cartelle). Lasciala vuota per tenerli accanto alla nota, come faceva Plainva prima di questa impostazione. La cartella viaggia con la sincronizzazione delle impostazioni, così computer e telefono archiviano gli allegati nello stesso posto.
- **Allega file…**: il comando slash **Allega file…** e la stessa voce nel menu **⋮** della nota aprono la finestra di dialogo file del tuo sistema; sul telefono si trova nel foglio **＋** come **File dal dispositivo…**. Il file viene copiato nella cartella degli allegati — le immagini vengono incorporate (`![[…]]`), tutto il resto viene collegato (`[[…]]`).
- **Il suono si riproduce**: un file audio incorporato (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) mostra un lettore invece del suo nome — nell'editor, in modalità lettura, sulle schede della bacheca e nelle righe del diario. L'audio allegato viene quindi incorporato come un'immagine (`![[…]]`) e non solo collegato. Plainva non riproduce video; un `.mp4` incorporato appare come scheda file (punto successivo).
- **Altri file come scheda**: un file incorporato che non è né un'immagine, né un suono, né una nota — `![[Contratto.pdf]]`, un foglio di calcolo, un archivio, un video — appare come una scheda con nome, dimensione e cartella, nell'editor e in modalità lettura, sul computer e sul telefono. **Apri** lo passa al sistema: sul computer lo apre il programma impostato per quel tipo, sul telefono il menu di condivisione propone le app che possono farlo. Plainva non mostra PDF dentro la nota. Un'aggiunta come `#height=600` di Obsidian dopo il nome resta nel file e non cambia nulla. Se il file non è nel vault, la scheda dice che non è stato trovato.
- **Incorporamenti dentro HTML** — un incorporamento tra tag HTML (`<p align="center">`, `<details>`) resta testo nell'editor, come nella modalità lettura e in Obsidian, che non mostra Markdown dentro l'HTML. Lascia una riga vuota dentro l'elemento e l'immagine compare.
- **Collegare**: digita `[[` e Plainva propone prima le note e sotto, in **Allegati**, i file del tuo archivio.
- **Visualizzazione**: i file immagine (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) si aprono nel visualizzatore di immagini integrato con **Aumenta zoom**/**Riduci zoom**, **Adatta** e **Dimensione reale (1:1)**.
- **Modifica**: il pulsante **Modifica** apre l'editor di immagini con **Ritaglia**, ruota/capovolgi, **Ridimensiona**, strumenti di disegno (**Penna**, **Freccia**, **Rettangolo**, **Testo**) più **Annulla**/**Ripeti**. Salva sul posto o **Salva come copia…**. I formati modificabili sono PNG, JPG e WebP; gli altri formati si aprono in sola visualizzazione.
- **I file di testo** si aprono dentro Plainva: `.txt`, `.csv`, `.json`, `.yaml`, codice sorgente e simili. Se il tuo vault ne richiede altri, aggiungi le estensioni in **Impostazioni → Il tuo vault → Note e archiviazione → Altri file di testo**: l'elenco può solo aggiungere, mai togliere. Se l'inizio del file rivela che non è testo, Plainva non lo mostra e propone il programma predefinito: mostrarlo e salvarlo lo danneggerebbe. Lo stesso vale per un file — anche una nota — scritto in una codifica diversa da UTF-8, come Windows-1252: Plainva mostra **Questo file non è testo** e non vi scrive sopra nulla. Un file aperto così conserva i suoi fine riga e il suo BOM al salvataggio, come una nota — è tuo, non di Plainva. L'unica eccezione è un file con i fine riga dei vecchi Mac (un ritorno a carrello da solo): Plainva lo salva con LF alla prima modifica e te lo segnala. Durante la modifica, Plainva colora il testo in base alla sua estensione del file — la stessa evidenziazione che riceve un blocco di codice all'interno di una nota. Gli strumenti per le note restano disattivati: niente Anteprima dal vivo, niente intestazione delle proprietà, niente `[[links]]`, niente menu "/". Trova e sostituisci resta, perché è una funzionalità di testo e non una funzionalità di nota. Sul telefono, **Altri file di testo** si trova nello stesso punto.
- Gli altri allegati si aprono con un clic nel programma predefinito del sistema: nell'albero dei file come tramite un `[[collegamento]]`, un segnalibro o la ricerca.

## E Obsidian?

Tutto resta Markdown standard con frontmatter standard. Obsidian apre i file completamente; mostra la chiave `plainva:` raggruppata come un oggetto non modificabile nel suo pannello delle proprietà — questo è voluto e innocuo.

## Vedi anche

- [Database (.base)](Databases_Base.md) — le note come tabella, bacheca o calendario
- [OKF](OKF.md) — cosa significano `type`, la versione del bundle e i campi di OKF 0.2
- [Ricerca](Search.md) e [Scorciatoie da tastiera](Keyboard_Shortcuts.md)

## Formattare una selezione

Quando una selezione include più righe, **grassetto**, *corsivo*, barrato, evidenziazione e codice in linea vengono applicati separatamente a ogni riga non vuota. I prefissi di elenco, citazione, titolo e attività restano fuori dai marcatori. I link restano su una riga perché un’etichetta multiriga non è Markdown portabile.

Un titolo ATX e un’attività GFM sono tipi di blocco alternativi. Plainva non scrive combinazioni non valide. La formattazione in linea funziona in entrambi; usa `- [ ] **Attività importante**` per evidenziare il titolo.

## Incorporare sezioni e blocchi

`![[Nota#Titolo]]` mostra la sezione e i sottotitoli fino al successivo titolo di livello uguale o superiore. `![[Nota#^block-id]]` mostra il paragrafo, la voce di elenco o il blocco che precede un ID su una riga separata. Anche il collegamento normale `[[Nota#^block-id]]` porta lì in modalità lettura.

Per titoli ripetuti usa una gerarchia univoca (`#Progetto#Risultato`) o un ancoraggio numerato (`#risultato-1`). Le destinazioni mancanti o ambigue mostrano un avviso; l’origine resta accessibile. La nidificazione è limitata e gli esempi di codice non eseguono incorporamenti. Sul telefono sezioni e blocchi non sono tagliati alle quattro righe dell’anteprima generale. I file esistenti restano invariati.

## Usare gli elenchi

Un elemento si comprime solo dopo un tocco o clic completato sul suo punto elenco. Il trascinamento, lo scorrimento, un contatto annullato o un gesto con più dita non lo comprimono. Il rientro rimane stabile cambiando carattere o usando finestre strette; testo sorgente, tabulazioni e posizione del cursore vengono conservati.

## Barre di selezione sempre visibili

Sul desktop la barra di formattazione segue la selezione durante lo scorrimento e mantiene un margine dai bordi; se lo spazio manca, passa all’altro lato della selezione o dispone i pulsanti su più righe. Sul telefono sopra una selezione non fluttua nulla, perché lì compare il menu del sistema: mentre scrivi, **Codice in linea**, **Evidenziazione** e **Link** si aggiungono alla barra di modifica finché c’è testo selezionato; mentre leggi, **Copia**, **Seleziona tutto** e le azioni disponibili di modifica, commento e IA stanno in una barra in fondo allo schermo, ciascuna come simbolo con una parola breve sotto.

## Completare le proprietà

Aggiungendo una proprietà vengono proposti nomi noti con tipo e frequenza. I nomi già presenti e riservati sono esclusi. Prevale il tipo del database pertinente, seguito dal tipo indicizzato e dal registro locale. I suggerimenti per testo ed elenchi provengono dalla cartella della nota; « Cerca in tutto il vault » amplia la ricerca. Gli elenchi propongono singoli valori. Le opzioni definite dal database restano esclusive, anche se vuote. È possibile inserire testo libero; solo una modifica confermata cambia la nota. Testi ed elenchi mantengono il proprio tipo nelle proprietà e nelle celle dei database, su desktop e dispositivi mobili.

### Apri immagine

**Apri immagine** è disponibile per immagini locali in lettura, anteprima e nel menu contestuale. Nel visualizzatore mobile usa due dita, doppio tocco o pulsanti; **Reimposta zoom** mostra l’intera immagine. Indietro torna alla nota. La pressione prolungata conserva le azioni del sistema e puoi ancora selezionare una regione da commentare.

## Note molto grandi

Una nota può diventare così grande che un dispositivo non riesce più a leggerla formattata: una tabella di migliaia di righe, un elenco di decine di migliaia di voci, megabyte di testo in un paragrafo. Perché si apra comunque su ogni dispositivo, Plainva legge allora le sue parti più pesanti come testo semplice. Su un computer questo limite è circa quattro volte più alto che su un telefono, che ha meno memoria. Sopra la nota compare **Questa nota è molto grande. Una parte viene mostrata come testo.**; la ⓘ accanto spiega cosa significa e **Vai lì** ti porta nell'editor al primo punto interessato.

In queste parti manca solo la formattazione: tabelle, elenchi, link ed enfasi appaiono come testo sorgente. Per il resto il testo conta come qualsiasi altro: la ricerca lo trova, i suoi link compaiono nei backlink e nel grafo, i suoi tag e le sue attività vengono trovati e, quando rinomini una nota, Plainva riscrive anche i suoi link. Se da qualche parte in una nota così compare la sequenza `]:` — in una nota a piè di pagina (`[^1]: …`), in un riferimento (`[1]: https://…`), ma anche nel codice —, Plainva a volte non legge link e tag nei paragrafi con parentesi quadre: che cosa una nota a piè di pagina o un riferimento altrove nella nota faccia di quelle parentesi, Plainva lì non può saperlo. Quando rinomini una nota, Plainva segnala se vi lascia dei link. Titoli e proprietà vengono mantenuti il più a lungo possibile; un titolo con un riferimento come `[testo][1]` può comparire così come è scritto nello schema, nella ricerca e come destinazione di un link, se il titolo stesso o la definizione sta in una parte mostrata come testo. Dividi la nota in più note e tutto torna formattato.

Alcune parti Plainva non le legge nemmeno a pezzi; allora sopra la nota compare **Una parte di questa nota viene mostrata come testo e i suoi link non vengono letti.** Succede con un unico paragrafo troppo grande anche per questo (da circa un quarto di megabyte senza righe vuote, anche in una citazione; in una citazione la cui profondità cambia da una riga all'altra, già da circa 100 kilobyte; su un computer questi limiti sono almeno una volta e mezza più alti) e con un blocco che non si può dividere agli elementi di un elenco, come un lungo elenco sotto un solo elemento, e con il resto della nota dopo una sola riga di oltre 50 megabyte circa (su un computer, circa 200). Raramente Plainva non riesce a stabilire con certezza come è costruita una nota; allora tutto ciò che sta sotto le sue proprietà è una parte così. I link di una parte così mancano allora nei backlink e nel grafo e, rinominando una nota, restano come sono; se una parte così nomina la nota rinominata, Plainva segnala che i riferimenti al vecchio nome possono restare. La ricerca la trova comunque e le sue attività vengono trovate; i suoi tag Plainva non li trova in ogni parte del genere, così che non se ne aggiunga uno sbagliato. **Vai lì** ti porta a quella parte. Dividi la nota in note più piccole e verrà letta di nuovo; un paragrafo lungo anche se lo dividi con righe vuote, una citazione lunga se la dividi in più citazioni (con una riga del tutto vuota, senza `>`), un lungo elenco sotto un elemento anche se sposti i suoi elementi di un livello più in alto.

Mentre scrivi in una nota del genere, una parte mostrata come testo resta testo finché la nota non è diventata chiaramente più piccola: un solo carattere non la fa passare avanti e indietro tra testo e formattazione.

La prima lettura di una nota molto grande può richiedere più tempo di prima, per esempio quando vi si susseguono molti titoli e attività senza riga vuota, o con una lunga citazione senza riga vuota, che Plainva legge come testo.

**Misura memoria** in **Informazioni e diagnostica** scopre quanto grande può essere una nota che il tuo dispositivo riesce a leggere: Plainva legge note generate di dimensione crescente e ricorda la più grande che il dispositivo è riuscito a leggere. Il risultato va nell'esportazione diagnostica, senza il contenuto di alcuna nota; la misurazione richiede fino a un minuto. Se il dispositivo chiude l'app durante la misurazione, Plainva mostra poi a quale dimensione si è chiusa.
