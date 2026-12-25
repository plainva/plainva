# Backup e cronologia delle versioni

Ultimo aggiornamento: 2026-12-24

Plainva protegge il tuo lavoro su due livelli: **versioni dei file** (snapshot automatici di ogni singolo file durante la modifica e l'eliminazione) e **backup del vault** (archivi ZIP regolari dell'intero vault, salvati fuori dalla cartella del vault). Entrambi funzionano in background senza alcuna configurazione e possono essere regolati nelle impostazioni sotto **Backup e cronologia delle versioni**.

## Versioni dei file (snapshot)

Prima di ogni salvataggio, Plainva memorizza uno snapshot dello stato precedente — come semplice copia di testo sotto `.plainva/backups/` all'interno del vault (questa cartella è nascosta nell'albero dei file, nella ricerca e nella sincronizzazione). Per evitare centinaia di copie mentre digiti, si applica un **Intervallo degli snapshot** (predefinito: al massimo una nuova versione ogni 2 minuti). **L'eliminazione crea sempre uno snapshot**, indipendentemente dall'intervallo.

Conservazione (configurabile per vault):

- **Intervallo degli snapshot**: A ogni modifica / 30 s / 1 min / 2 min / 5 min / 10 min
- **Versioni per file**: predefinito 100 — oltre questo numero vengono rimosse le più vecchie
- **Età massima**: predefinito 90 giorni — le versioni più vecchie vengono rimosse **definitivamente** da una pulizia giornaliera ("Illimitata" disattiva questo limite)
- **File di grandi dimensioni**: oltre 5 MB viene conservata solo la versione più recente — vedi sotto

Quando rinomini o sposti un file, la sua cronologia delle versioni lo segue. Due cose vengono conservate qualunque sia l'intervallo degli snapshot: un file prima che venga eliminato, e una nota prima che vi venga scritta una proposta accettata (vedi [Commenti e suggerimenti](Comments_and_Suggestions.md)).

**Perché i file grandi vengono trattati diversamente:** un allegato da 90 MB modificato ripetutamente potrebbe altrimenti riempire il vault di cento copie — nove gigabyte per un solo file. Oltre il limite Plainva conserva la versione più recente anziché l'intera cronologia e lo comunica una volta per vault. Le note e le immagini normali restano molto al di sotto e non sono interessate. **Un'eliminazione viene sempre salvata per intero**, qualunque sia la dimensione: la nuova versione di un file salvato è ancora su disco, un file eliminato no — lì lo snapshot è l'unica via di ritorno.

## Visualizzare e ripristinare le versioni

Clic destro su un file nell'albero dei file (o sulla sua scheda), oppure il menu **⋮** in alto a destra nell'editor → **Cronologia delle versioni…** apre l'elenco delle versioni — anche per una nota nella propria finestra, proprio lì:

- A sinistra sono elencati tutti gli snapshot raggruppati per giorno, con orario e dimensione.
- **Ripristina** sostituisce il contenuto attuale con la versione selezionata. Nessuna preoccupazione: lo stato attuale viene prima salvato a sua volta come snapshot — quindi un ripristino può sempre essere annullato.
- **Ripristina come copia** crea la versione come nuovo file accanto all'originale (`Name (Version 2026-07-05 14-30).md`) senza toccarlo.

Anche le immagini hanno versioni (con anteprima); gli altri file binari possono essere ripristinati senza anteprima. Sul telefono, tieni premuto un file nell'elenco dei file e scegli **Cronologia delle versioni…**. Una versione che l'assistente IA ha scritto con **Applica direttamente** è contrassegnata come **IA** nella cronologia; Plainva conserva la versione precedente a ogni modifica di questo tipo (vedi [Assistente IA](AI_Assistant.md)).

## Ripristinare i file eliminati

Poiché ogni eliminazione crea prima uno snapshot del file, Plainva può recuperare i file eliminati: clic destro sul nome del vault in cima all'albero dei file → **Ripristina i file eliminati…** (raggiungibile anche in **Impostazioni → Vault → Backup e cronologia delle versioni → Cronologia delle versioni**). L'elenco mostra tutti i file i cui snapshot esistono ancora mentre l'originale è sparito — **Ripristina** ricrea lo stato più recente nella posizione originale (le cartelle vengono ricreate se necessario), **Versioni…** apre la cronologia completa del file eliminato.

Se una nota è aperta con modifiche non salvate quando la elimini, Plainva le salva prima, così la sua versione più recente contiene quello che hai scritto per ultimo. Se questo salvataggio non riesce, la nota non viene eliminata.

**Eliminare richiede una rete.** Un file o una cartella eliminati finiscono nel cestino del sistema operativo, e di un file viene inoltre salvato prima uno snapshot, così l'elenco qui sopra lo trova. Dove il cestino non è disponibile — ad esempio su un'unità di rete — Plainva salva uno snapshot di ogni file che andrebbe perso, anche quelli di una cartella, prima di eliminare definitivamente, e lo segnala. Solo se nemmeno questo snapshot si può scrivere (basta un disco pieno) chiede **Eliminare senza backup?** e nomina i file che andrebbero persi: **Annulla** conserva tutto, solo **Elimina comunque** elimina. Il telefono non ha alcun cestino; lì ogni file eliminato viene prima salvato, e la stessa domanda compare dove ciò non riesce (vedi [L'app mobile](Mobile_App.md)).

## Backup automatici del vault (ZIP)

Inoltre, Plainva esegue il backup dell'intero vault come file ZIP — per impostazione predefinita **giornalmente** in background (all'apertura del vault, se l'ultimo backup è più vecchio di 24 ore). Questo ti protegge anche se la cartella del vault stessa viene persa o danneggiata, perché gli ZIP si trovano **fuori** dal vault:

- La destinazione predefinita è la cartella dati dell'app (mostrata sotto **Cartella di destinazione** nelle impostazioni; **Apri cartella** ti porta direttamente lì).
- Tramite **Scegli cartella…** puoi scegliere invece un disco esterno o un NAS; **Predefinita** torna alla cartella dati dell'app. Se la destinazione al momento non è raggiungibile (NAS spento), la barra di stato lo segnala in modo discreto e Plainva riprova più tardi.
- **Backup da conservare** (predefinito: 7) limita il numero; gli ZIP più vecchi dello stesso vault vengono eliminati automaticamente. I file estranei nella cartella di destinazione non vengono mai toccati.
- **Esegui backup ora** avvia manualmente un backup in qualsiasi momento; la barra di stato mostra l'esecuzione e il suo risultato.

I file ZIP si chiamano `VaultName_2026-07-05_14-30-00.zip` e contengono tutte le note, gli allegati e la tua configurazione `.obsidian` — **non** contengono la cartella interna `.plainva` (l'indice di ricerca viene ricostruito alla prossima apertura; le versioni dei file non fanno volutamente parte dello ZIP).

**Ripristinare da uno ZIP:** lo ZIP è un archivio del tutto normale. Estrailo ovunque e apri la cartella estratta in Plainva come vault — fatto.

## Impostazioni in sintesi

Impostazioni → **Vault** → **Backup e cronologia delle versioni**:

| Impostazione | Predefinito | Significato |
|---|---|---|
| **Backup automatico del vault (ZIP)** | Attivo | ZIP giornaliero in background |
| **Cartella di destinazione** | Cartella dati dell'app | Dove vengono salvati gli ZIP, liberamente scelta |
| **Backup da conservare** | 7 | Questo numero di ZIP viene conservato |
| **Intervallo degli snapshot** | 2 min | Al massimo con questa frequenza viene creata una nuova versione del file durante la digitazione |
| **Versioni per file** | 100 | Limite massimo per file |
| **Età massima** | 90 giorni | Le versioni più vecchie vengono rimosse definitivamente |

## Buono a sapersi

- Le versioni dei file sono normali copie sotto `.plainva/backups/` — in caso di necessità puoi aprirle anche senza Plainva in qualsiasi file manager.
- La sincronizzazione propria di Plainva non trasferisce mai `.plainva`. Se sincronizzi la cartella del vault con un client di terze parti (ad es. l'app di Nextcloud), gli snapshot viaggiano insieme — questo costa un po' di spazio, ma non causa danni.
- I conflitti di sincronizzazione sono protetti aggiuntivamente tramite file `.CONFLICT` (vedi le [FAQ](FAQ.md)); la cronologia delle versioni completa questo con la storia temporale di ogni file.
- Puoi anche fare da solo il backup di un vault con Git; cosa tenere presente è spiegato in [Fare il backup del vault con Git](Git_Backup.md).

Sul telefono **Backup ZIP** è il primo gruppo della pagina **Backup e cronologia delle versioni**; segue la **Cronologia delle versioni**, che termina con **Ripristina i file eliminati**.

Su mobile, un errore nel salvataggio di una nota interrompe il cambio, il ricaricamento o la rimozione del vault. Il testo resta in attesa di un nuovo tentativo. Note con lo stesso nome in vault diversi mantengono salvataggi e bozze separati. Un conflitto conserva la versione interessata; il testo digitato dopo viene salvato separatamente o in un’altra copia di conflitto. Entrambe le interfacce ordinano scritture e rimozioni del registro delle bozze, impedendo a un completamento tardivo di eliminare una copia più recente. Se la copia di conflitto fallisce, il testo dell’editor mobile rimane invariato.

Un backup ZIP risulta riuscito solo dopo la lettura di tutti i file selezionati e il salvataggio dell’archivio completo. Un tentativo fallito non elimina gli archivi precedenti e non modifica l’ora dell’ultimo backup riuscito. Su mobile, gli errori automatici indicano il vault; **Esegui backup ora** in **Backup e cronologia delle versioni** → **Backup ZIP** avvia un nuovo tentativo. La configurazione nascosta dell’utente, come `.obsidian`, è inclusa su entrambe le piattaforme. Le cartelle `.plainva`, `.git`, `.trash` e `node_modules` restano escluse a ogni livello. Se vengono creati più archivi nello stesso secondo, il nuovo nome riceve un suffisso come `_001`. Dopo un errore, il backup automatico sul telefono attende un giorno, poi ogni volta il doppio, al massimo una settimana, invece di riprovare a ogni avvio; un file che scompare durante il backup viene escluso.

Il salvataggio viene indicato come completato solo dopo la conferma della scrittura. Il testo inserito durante un salvataggio rimane in attesa finché non viene scritta la sua versione. Le bozze desktop appartengono alla rispettiva sessione dell’editor: il completamento di una vecchia sessione non elimina la bozza di un editor appena aperto. Se arrivano contemporaneamente modifiche esterne, Plainva unisce quelle compatibili; il testo in conflitto rimane disponibile nella bozza e in una copia di conflitto.

<!-- accounts-tasks-2026-09-11 -->
## Scelte chiare nel confronto dei file

Entrambi i nomi e le posizioni dei file sono visibili. Prima della sostituzione, la conferma indica origine e destinazione. Se un file cambia nel frattempo, il confronto si ricarica.

- **Sostituisci il file attuale con la copia in conflitto**: Il contenuto di questo file verrà sovrascritto: File attuale  Il nuovo contenuto proviene da: copia di conflitto  La copia in conflitto verrà poi eliminata.
- **Conserva entrambi i file**: Questo file resta invariato: File attuale  La copia in conflitto viene conservata come file separato: copia di conflitto
- **Elimina la copia in conflitto**: Questa copia in conflitto verrà eliminata: copia di conflitto  Questo file resta invariato: File attuale
- **Decidi più tardi**

Questi file appartengono ad attività diverse. Le attività ricorrenti con lo stesso titolo possono essere istanze distinte. Entrambi i contenuti vengono conservati separatamente.

**Conserva come attività separate**

Un file è cambiato dopo l’apertura. Il confronto è stato ricaricato. Controlla i contenuti attuali e scegli di nuovo.

Unire riga per riga è uno strumento del computer; qui adotti una versione intera o le conservi entrambe.

## Confrontare la copia selezionata

La versione selezionata mostra le righe aggiunte e rimosse rispetto alla nota corrente, anche con il diff nascosto. **Apri in una nuova finestra** mantiene selezionata esattamente quella copia sul desktop. Se scompare, Plainva lo segnala. Per i file grandi il conteggio potrebbe mancare; i file binari non hanno un confronto testuale. Gli stessi conteggi sono presenti nel confronto completo su mobile.
