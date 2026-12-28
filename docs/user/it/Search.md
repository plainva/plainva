# Ricerca

Ultimo aggiornamento: 2026-12-28

Plainva offre tre modi per cercare: ricerca full-text in tutto il vault, il selettore rapido per aprire i file e trova e sostituisci all'interno di una nota.

## Ricerca full-text in tutto il vault

Il campo in alto nella barra laterale cerca titoli e contenuti nell’intero vault. Un indice full-text locale (SQLite FTS5) viene creato all’apertura del vault e aggiornato quando cambiano i file. La ricerca funziona offline.

La ricerca reagisce mentre digiti: i prefissi delle parole trovano già corrispondenza ("Proget" trova "Progetto piano") — non serve premere Invio. La **X** a destra del campo cancella la ricerca corrente (oppure premi `Esc`); la barra laterale mostra quindi di nuovo il normale albero dei file.

In cinese, giapponese, thai e nelle altre scritture senza spazi tra le parole, la ricerca trova un termine in qualsiasi punto del testo: `議事録` trova "今日は会議の議事録を書いた", `搜索` trova "全文搜索". Anche le parole latine all'interno di questo testo vengono trovate ("Plainva" in "…でPlainvaを使った").

La ricerca elenca le singole occorrenze con un estratto, il percorso delle intestazioni e il numero di riga. Aprendo una riga viene selezionata proprio quell’occorrenza; più corrispondenze nella stessa nota compaiono separatamente. Il conteggio comprende solo i risultati già caricati. Puoi caricare altre occorrenze. Le frecce cambiano la selezione e Invio la apre. Caricamento, risultati vuoti ed errori sono indicati; una nuova ricerca scarta le vecchie risposte. Se una modifica impedisce di identificare un’occorrenza senza ambiguità, compare un avviso. Le stesse occorrenze sono disponibili nel selettore rapido e nella ricerca mobile. Tornando alla ricerca sul telefono vengono ripristinati la query, i risultati caricati e la posizione della lista. I risultati arrivano per **Pertinenza**, a meno che tu non scelga **Ultima modifica**, **Titolo** o **Percorso** con il pulsante di ordinamento accanto al campo di ricerca (sul telefono: nella barra della ricerca); caricandone altri l'ordine scelto resta. Sul telefono il foglio di ordinamento resta aperto finché non tocchi **Fine**: toccare di nuovo l'ordine scelto ne inverte la direzione.

Il campo di ricerca si applica anche alle altre viste della barra laterale: in **Tag** filtra l'elenco dei tag, in **Segnalibri** i segnalibri.

### Operatori di ricerca

- `"frase esatta"` — le virgolette fanno corrispondere esattamente la sequenza di parole. Questo funge anche da ricerca per parola intera per un singolo termine: `"piano"` trova "piano" ma non "pianificazione". Nelle scritture senza spazi le virgolette non cambiano nulla: quel testo non ha confini di parola.
- `-termine` — esclude le note che contengono il termine (funziona anche con le frasi: `-"vecchia versione"`).
- `path:cartella` — solo i file il cui percorso contiene il testo (es. `path:Progetti`; con spazi: `path:"La mia cartella"`).
- `tag:nome` — solo le note che portano quel tag, inclusi i tag annidati: `tag:progetto` trova anche `#progetto/interno`. Funziona anche `tag:#progetto`.
- Gli operatori possono essere negati (`-path:Archivio`, `-tag:fatto`) e combinati liberamente con i termini di ricerca: `piano tag:progetto -bozza`.
- Più termini vengono combinati con AND. Caratteri speciali come `- ( ) : *` all'interno dei termini sono innocui — Plainva tratta l'input in modo letterale.

## Ricerca per significato

Con un modello locale, la ricerca trova le note anche in base a ciò che significano — non solo alle loro parole, e anche tra lingue diverse: una domanda in italiano trova una nota inglese che dice la stessa cosa. Il modello calcola su questo dispositivo; le tue note e i vettori calcolati da esse non lo lasciano mai.

Attivala in **Impostazioni → IA**, nella scheda **Senza modello su questo dispositivo** (l'IA deve essere attiva): la riga **Ricerca per significato** mostra il modello in uso, con **Cambia…**: la scelta del modello e la misurazione stanno dietro quel pulsante. Scegli un modello — quello consigliato è **Granite Embedding Multilingual R2 (97M)** — e Plainva mostra dimensione, origine, licenza e una durata stimata prima di scaricare qualsiasi cosa. Ogni file proviene da una versione fissa su huggingface.co ed è verificato con il suo SHA-256; non serve alcun accesso. Prima di elaborare la prima nota, Plainva verifica che il modello calcoli correttamente su questo dispositivo.

Invece di un pacchetto puoi scegliere **Provider proprio**: allora i dati di ricerca li calcola il **Modello di ricerca** (sotto **Altri modelli** nella scheda **Modelli**) — qualsiasi modello di embedding offerto dal tuo provider, per esempio `text-embedding-3-small` su OpenAI, `gemini-embedding-001` su Gemini o `nomic-embed-text` in Ollama. Con Ollama o LM Studio nulla lascia il tuo computer. Con un cloud, il riepilogo mostra una volta ciò che vi arriva — ogni nota che le tue regole sulla privacy lasciano passare, ora e a ogni modifica, e le tue domande di ricerca — e **Approva in modo permanente** lo avvia; **Revoca l'approvazione** nelle impostazioni lo ferma. Le note che le tue regole tengono lontane dal cloud restano fuori, e in un workspace cifrato calcola solo un pacchetto o un server su questo computer. Se sotto lo stesso nome risponde un altro modello — un nuovo `ollama pull`, un server spostato —, Plainva se ne accorge prima della nota successiva e ricalcola i vettori invece di mescolare due modelli. Se il provider non è raggiungibile, la ricerca risponde con le parole e lo dice. **Non in uso su questo dispositivo** elenca pacchetti e vettori di modelli che non usi più; **Rimuovi** li elimina.

**Misura questo dispositivo** (accanto a **Metti in pausa** mentre un modello calcola) confronta questo dispositivo con i budget che Plainva si impone: il primo passaggio su 5.000 sezioni, una nota modificata ritrovata, una ricerca su 20.000 sezioni, la memoria dell'app al suo picco e il download. Misura con testo di esempio, mai con le tue note, e nel frattempo l'elaborazione attende; **Copia i risultati** mette i numeri negli appunti, per esempio per il tuo feedback sulla beta.

Finché un modello è attivo, l'intestazione dei risultati offre **Parole**, **Significato** ed **Entrambi**:

- **Parole** è la ricerca full-text descritta sopra.
- **Significato** elenca le note le cui sezioni si avvicinano di più alla tua domanda; aprire un risultato porta a quella sezione.
- **Entrambi** (predefinito) ordena insieme i risultati di parole e significato.

Con **Significato** ed **Entrambi** ogni nota compare una volta, e una piccola etichetta dice cosa l'ha trovata: **Parole**, **Significato** o **Parole e significato**. Gli operatori di ricerca (`path:`, `tag:`, `-termine`) limitano anche i risultati per significato. La scelta vale per questo dispositivo.

Plainva elabora le note in background, prima quelle modificate più di recente; una nota che stai modificando segue pochi secondi dopo che smetti di scrivere. Fino ad allora viene trovata solo tramite le sue parole — un risultato per significato non proviene mai dal vecchio testo di una nota. Una riga sotto i risultati mostra l'avanzamento e offre **Metti in pausa**. Sul telefono l'elaborazione avviene solo mentre Plainva è aperto. **Rimuovi (con i suoi vettori)** nelle impostazioni elimina il modello e tutto ciò che ha calcolato.

### Note correlate

Accanto alla nota aperta, Plainva mostra fino a tre note vicine nel significato ma non ancora collegate a essa: sul computer nella sezione **Correlate** della barra laterale destra, dopo **Backlink**; sul telefono nella scheda **Correlate** del foglio della nota. Nascono dai vettori che la ricerca per significato conserva già su questo dispositivo: non viene inviato nulla, nemmeno a un provider proprio. Un suggerimento compare solo quando una nota si distingue nettamente dal resto del vault; copie e testo comune di un modello non contano. Per questo la maggior parte delle note non ha suggerimenti, e allora la sezione scompare.

Ogni suggerimento nomina le due sezioni più vicine — per esempio «Produzione ↔ Giorni di ripresa › Suddivisione» — e le note a cui rimandano entrambe. **Perché questo suggerimento?** mostra l'inizio delle due sezioni (un clic ci porta lì); **Non utile** nasconde esattamente questa coppia su questo dispositivo e non cambia la ricerca. **Metti in pausa per questa nota** e **Metti in pausa in questo vault** sono nel menu della sezione, sul telefono sotto l'elenco. **Mostra note correlate** in **Impostazioni → IA**, nella scheda **Senza modello su questo dispositivo**, disattiva i suggerimenti su questo dispositivo; lì riprendi anche un vault o note in pausa e ripristini i suggerimenti nascosti.

## Selettore rapido

`Ctrl+O` o `Ctrl+K` apre il selettore rapido: digita, naviga con i tasti freccia, apri con `Invio`. Senza alcun input mostra l'elenco **File recenti** — il modo più veloce per passare tra le tue note attuali. I risultati possono anche essere aperti direttamente in una nuova scheda (il piè di pagina del dialogo mostra i tasti).

La corrispondenza è fuzzy: `prjpiano` trova anche "Piano Progetto" — le lettere devono comparire solo nell'ordine giusto, e gli inizi di parola contano di più. E quando la nota non esiste ancora, l'elenco mostra **Crea "…"**: `Invio` la crea subito (nella radice del vault) e la apre — digita un nome, premi Invio, inizia a scrivere.

Sotto i risultati sul nome, il selettore rapido mostra anche un gruppo **Contenuto**: note il cui testo corrisponde al tuo input, con un estratto evidenziato della corrispondenza. Aprire un risultato di questo tipo salta direttamente alla corrispondenza all'interno della nota — proprio come per la ricerca nella barra laterale.

## Trova e sostituisci all'interno di una nota

`Ctrl+F` apre la barra di ricerca dell'editor (in Anteprima dal vivo e in modalità sorgente):

- **Trova** con `Invio`/**successivo** e **precedente** tra i risultati; **tutti** evidenzia ogni occorrenza.
- Opzioni: **maiuscole/minuscole**, **parola intera**, **regex**.
- **Sostituisci**: sostituisci singoli risultati (**sostituisci**) o **sostituisci tutto**.

### In tutto il vault

`Ctrl/Cmd+Shift+F` (oppure **Trova e sostituisci nel vault** nella palette dei comandi) cerca contemporaneamente in tutte le note. Inserisci un termine, premi **Trova**, e i risultati compaiono raggruppati per nota con una riga di contesto ciascuno. Digita una sostituzione, deseleziona le note che vuoi escludere, e **Sostituisci in N note** riscrive le altre — ogni nota viene salvata in modo sicuro (scrittura atomica + uno snapshot di versione), così un'anteprima non aggiornata non può mai sovrascrivere contenuti più recenti. Anche qui funzionano maiuscole/minuscole, parola intera e regex; in modalità regex nella sostituzione sono disponibili i riferimenti `$1`/`$2`.

Ogni corrispondenza mostra due righe: **prima** con il punto trovato e **dopo** con il risultato; con un’espressione regolare i riferimenti `$1` vengono risolti, così la modifica è verificabile prima di scrivere qualcosa. Un’espressione non valida viene segnalata accanto al campo invece di restituire un elenco vuoto; se non c’è nulla, lo stato vuoto dice cosa controllare. Durante la sostituzione vedi l’avanzamento e puoi **Annullare**: le note già scritte restano scritte e vengono elencate. Sul telefono ogni corrispondenza mostra le stesse due righe.

**Sul telefono** la stessa cosa si trova in la lente nell’intestazione, poi `>` e **Trova e sostituisci nel vault**: le corrispondenze sono raggruppate per nota e chiuse, così un termine con quaranta corrispondenze non seppellisce l’azione; tocca una nota per guardarci dentro, deseleziona quelle da lasciare fuori, e il pulsante dichiara la propria portata (**Sostituisci in 2 note**). Se esci dall’app, una sostituzione in corso si ferma alla nota successiva — le note già scritte restano scritte e vengono elencate.

## Tag

La vista della barra laterale **Tag** elenca tutti i `#tag` nel vault con un conteggio dei risultati; un clic mostra i **File con #tag**. I tag funzionano nel testo (`#project`) e nel frontmatter (`tags: [project]`). Il campo di ricerca della barra laterale filtra anche l'elenco dei tag.

Nella nota un tag è disegnato come una piccola pillola — mentre scrivi e mentre leggi; il testo resta `#project/website`. Un clic sulla pillola (sul telefono: un tocco in modalità lettura) apre le note che portano il tag. Che cosa conta come tag è uguale ovunque — nell'elenco dei tag, in un'attività e durante la rinomina: un `#` a inizio riga o dopo uno spazio, seguito da lettere, cifre, `_`, `-` o `/`. Le sole cifre non sono un tag (`#42` resta un numero), e nemmeno ciò che sta dentro il codice o un link. **Colora i tag** in **Impostazioni → App → Aspetto** dà a ogni tag un colore che deriva dal suo nome; i tag annidati condividono il colore del tag di primo livello. L'impostazione appartiene a questo dispositivo e non salva nulla nelle tue note.

**Rinomina un tag** in tutto il vault: fai clic destro su un tag nella vista **Tag** e inserisci un nuovo nome. Plainva riscrive il tag ovunque — nel corpo delle note (`#tag` e i suoi sottotag `#tag/child`) e nel frontmatter (`tags:`) — salvando ogni nota interessata attraverso lo stesso percorso sicuro. I tag non correlati che contengono semplicemente il nome (per esempio `#area/tag`) restano invariati. Se il tag compare nel testo di una nota, il nuovo nome deve essere uno che Plainva lì legge come tag: lettere, cifre, `_`, `-` e `/`, e non solo cifre. Un tag che compare solo nelle proprietà accetta qualsiasi nome senza spazi che le proprietà leggono come quell’unico tag. Con qualsiasi altro nome Plainva lo segnala e non rinomina nulla.

## Navigare all'interno di una nota

La **Struttura** nella barra laterale destra elenca tutti i titoli della nota attiva — un clic salta al punto. Per saltare tra le note, aiutano anche i **Backlink** (chi collega qui) e i pulsanti **Indietro**/**Avanti** dell'editor.

## Vedi anche

- [Scorciatoie da tastiera](Keyboard_Shortcuts.md)
- [Database (.base)](Databases_Base.md) — query strutturate sulle proprietà invece del testo completo
