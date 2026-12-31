# Per iniziare

Ultimo aggiornamento: 2026-12-31

Questa pagina ti accompagna dall'installazione al tuo primo lavoro vero e proprio: aprire o creare un vault, conoscere l'interfaccia e capire le tre modalità dell'editor.

**Pacchetto della comunità per Arch Linux:** [plainva su AUR](https://aur.archlinux.org/packages/plainva) è mantenuto in modo indipendente. Controlla il PKGBUILD prima di compilare; Plainva non verifica queste build della comunità. L’applicazione resta sotto licenza AGPL-3.0-only.

## Requisiti di sistema

Plainva disegna la sua finestra con il motore web del sistema: è il motore, non il processore, a fissare la soglia minima:

- **Windows** 10 o successivo con il runtime WebView2 (Windows 11 lo include; su 10 lo aggiunge il programma di installazione)
- **macOS 13.3 (Ventura)** o successivo, Apple Silicon o Intel
- **Linux** con WebKitGTK 2.40 o successivo (verifica con `pkg-config --modversion webkit2gtk-4.1`)

Il limite del motore è **Safari 16.4**, e su macOS a deciderlo è la versione di sistema: un'app disegna la sua finestra con la WebView di sistema, che arriva con gli aggiornamenti di macOS e non con Safari. Su un Mac che Apple non aggiorna più, Safari può quindi essere molto più recente del motore che riceve qualsiasi altra app — Monterey resta fermo a Safari 15.6.1, per quanto aggiornato sia il suo Safari. Ventura ha raggiunto la 16.4 con la 13.3, ed è lì che si trova il limite minimo; installare un Safari più recente non lo sposta.

Su un sistema al di sotto di questa soglia Plainva te lo dice all'avvio invece di aprire una finestra vuota.

**Linux: quale file scegliere.** Su Fedora, openSUSE e altre distribuzioni basate su RPM installa il `.rpm`, su Debian e Ubuntu il `.deb` — entrambi usano le librerie WebKitGTK, Mesa e Wayland del tuo sistema. L'`.AppImage` è la soluzione di ripiego per le distribuzioni senza pacchetto: porta con sé copie proprie di alcune librerie, e su un sistema molto recente (Mesa 25 o successivo) queste possono entrare in conflitto con lo stack grafico dell'host. Le AppImage create dopo la 0.8.0 aggirano il problema all'avvio; se una finestra resta comunque vuota, avviala da un terminale e leggi il messaggio — `EGL_BAD_PARAMETER` indica esattamente questo, e il `.rpm` o il `.deb` è il modo per aggirarlo. Una finestra vuota su una scheda NVIDIA è un caso diverso: prova `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (un'impostazione di WebKitGTK, vedi le [note di Tauri sulla grafica su Linux](https://v2.tauri.app/develop/debug/linux-graphics/)).

## Cos'è un vault?

Un vault è una normale cartella sul tuo computer che contiene le tue note Markdown. Plainva aggiunge una sottocartella nascosta `.plainva/` per l'indice di ricerca e le impostazioni — le tue note stesse restano semplici file `.md` invariati. Puoi avere più vault (ad es. "Personale" e "Lavoro") e passare dall'uno all'altro.

## Aprire o creare un vault

Al **primissimo** avvio — prima che tu abbia mai aperto un vault — Plainva mostra una sola volta **Benvenuto in Plainva**. L'azione principale è **Prova con il tour**: un clic crea il vault del tour di Plainva in una nuova cartella dei tuoi Documenti e lo apre; la scheda **Vault del tour** indica prima quale cartella. Se quel nome è già usato, il tour va in una cartella accanto e un messaggio la indica. Accanto, **Apri una cartella esistente** apre una cartella che contiene già delle note, per esempio un vault di Obsidian. Sotto, **Nuovo vault vuoto** e **Importa da Notion, Evernote, Obsidian …** portano alle altre due strade. Se il tour non si può creare lì – per esempio perché macOS non consente l'accesso ai tuoi Documenti –, il benvenuto lo dice e offre **Scegli un altro posto**. Sotto, plainva.com e la **Guida utente** ti dicono di più. **Più tardi** o la ✕ chiudono il benvenuto e ti lasciano sulla normale schermata di benvenuto; non ricompare, a meno che tu non lo richieda in **Impostazioni → Avvio e comportamento → Schermata di benvenuto**. Finché un vault è vuoto, l'area vuota dell'editor mostra un solo invito: **Scrivi la tua prima nota**, con il pulsante **Nuova nota**. Se un vault sincronizzato con il cloud qui è ancora vuoto, al suo posto mostra **Il tuo vault si sta caricando** finché non termina la prima sincronizzazione dopo l'apertura. Se questa sincronizzazione non riesce, il vault mostra ciò che contiene e lo stato della sincronizzazione dice perché; l'avviso non torna finché non riapri il vault. Se la creazione del tour non riesce, Plainva rimuove ciò che ha scritto e che è ancora come l'ha scritto; un file modificato nel frattempo resta. Un nuovo tentativo crea il tour per intero: nella stessa cartella, anche se non è stato possibile rimuovere tutto, e in una cartella accanto se lì un file è stato modificato.

Dopo un aggiornamento, lo stesso punto mostra cosa è cambiato: la novità più importante di quella versione con un titolo proprio, e il resto in una riga ciascuna. Questo compare una volta per versione — puoi richiamarlo di nuovo in qualsiasi momento in **Impostazioni → Avvio e comportamento → Mostra di nuovo le novità**.

All'avvio, la schermata di benvenuto ti accoglie con:

- **Apri vault** — Plainva chiede prima **"Dove si trova il tuo vault?"**: **Cartella locale** apre una cartella esistente di file Markdown su questo computer (anche i vault di Obsidian funzionano immediatamente); **Vault online** sincronizza un vault esistente dal cloud in una cartella locale — con tutti i provider tramite lo stesso assistente di **Account cloud**: scegli la scheda del provider (con ricerca), **Accesso**, scegli la cartella nel cloud (**Scegli cartella…**) e infine **Scegli la cartella locale e apri**; vedi [Configurare la sincronizzazione](Sync_Setup.md).
- **Nuovo vault** — la prima domanda è **"Dove deve trovarsi il tuo vault?"** (**Su questo computer** o **Presso un servizio online**), poi scegli la struttura iniziale: inizia da vuoto o da una struttura di cartelle già pronta; entrambi modificabili in qualsiasi momento. Il **Vault vuoto** contiene solo una panoramica `index.md`. Modelli disponibili: **Plainva Tour**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** e **Progetto** — ognuno crea cartelle, una nota di benvenuto con una guida rapida e panoramiche `index.md` mantenute automaticamente nel [formato OKF](OKF.md) (i nomi di cartelle e file seguono la lingua dell'app). Il modello **Plainva Tour** è il punto di partenza consigliato: riempie dieci cartelle e sette database con esempi, così vedi ogni vista in azione una volta — bacheca, calendario, galleria, board, cronologia, tabella e la vista ad albero con sottoelementi — oltre a modelli di nota, regole per le cartelle e una guida rapida Markdown. Qui non c'è nulla di prezioso: elimina ciò che non ti serve e rinomina il resto. Il modello **Journal** collega inoltre le impostazioni delle note giornaliere del vault. I modelli **Plainva Tour**, **PARA**, **GTD**, **Zettelkasten**, **Journal** e **Progetto** includono anche [database](Databases_Base.md) già collegati con modelli di nota corrispondenti — ad esempio progetti con una bacheca di stato e un link all'area, oppure attività che rimandano al loro progetto. Il modello **Progetto** mostra gli strumenti di progetto in azione: quattro database collegati tra loro, una colonna che conta le attività aperte di un progetto, un piè di colonna che somma lo sforzo pianificato, dipendenze tra attività e milestone che appaiono come un rombo nella cronologia. Nel percorso online, dopo il modello segue lo stesso assistente: scegli il provider, accedi, scegli la cartella nel cloud o creane una nuova tramite **Nuova cartella**, scegli la cartella locale — la struttura scelta viene creata nella cartella locale e caricata nel cloud alla prima sincronizzazione.

**Vault recenti** elenca tutto ciò che hai già aperto in precedenza. **Rimuovi dalla lista** rimuove una voce solo da Plainva — i file restano sul disco. Attiva **Apri automaticamente l'ultimo vault all'avvio** per saltare la schermata di benvenuto in futuro. Alla rimozione, Plainva chiede se dimenticare anche tutti i dati dell'app del vault (indice di ricerca, impostazioni, layout della finestra, credenziali di sincronizzazione, calendario e caselle di posta; i backup ZIP automatici solo tramite la casella aggiuntiva) — la tua cartella del vault resta comunque intatta.

## Plainva Tour · Indice

Inizia con un piccolo esercizio oppure apri direttamente un database. Le prime cinque tappe mostrano il lavoro quotidiano; il resto è facoltativo. Prevedi circa 10–15 minuti per orientarti e tutto il tempo che vuoi per provare. Gli esempi sono inventati e puoi modificarli.

**Apri:** `Percorso/01 Scrivere e collegare.md`

1. Scrivere e collegare
2. Da nota ad attività
3. Pianificare un progetto
4. Trovare e organizzare
5. Organizzare una giornata
6. Rivedere una nota
7. Confrontare le versioni
8. Scoprire cosa ti aiuta
9. Account, dispositivi e importazione
10. Condividere e automatizzare

Il pacchetto inventato contiene esattamente due note con tag tour-import e nessuna nota eliminata. Il rapporto deve indicare due note importate. Per annullare elimina solo questa nuova sottocartella.

Spazi cifrati e condivisione sono sperimentali: servono identità, chiavi e un servizio connesso. Esplora ruoli, inviti e pubblicazioni con dati dimostrativi separati. Script e automazioni richiedono configurazione e permessi consapevoli. Il modello non esegue script, contatta servizi o simula accessi.

Versione dei dati: 2026-09-11. Le date si riferiscono alla creazione di questo vault. Gli aggiornamenti dei modelli valgono solo per nuovi vault futuri; questo vault non viene mai modificato o integrato da un modello.

Scegli una nuova cartella locale vuota e, per creare online, una cartella cloud vuota. I Vault esistenti si aprono senza applicare modelli. Eliminare file o cambiare dispositivo non consente mai di applicare loro un aggiornamento del modello.

## L'interfaccia

- **Barra laterale sinistra** — tre viste: **File** (l'albero dei file), **Tag** (tutti i `#tag` nel vault) e **Database** (ogni `.base` nel vault, raggruppato per cartella — un clic per aprirlo); **Aperti di recente** e **Segnalibri** sono sezioni sopra il selettore delle viste, quindi restano visibili in tutte e tre le viste. In cima si trova il campo di ricerca, con un **+** accanto per Nuova nota, Nuova cartella, Nuovo database e Nota giornaliera. Il testo segnaposto del campo di ricerca indica cosa si sta cercando, e le schede mostrano il proprio nome finché il pannello è abbastanza largo — man mano che si restringe, prima solo la scheda attiva mantiene il nome, poi restano solo le icone. In basso: il selettore del vault, **Nota giornaliera** e **Impostazioni**. Il pulsante a doppia freccia accanto alle tre viste comprime o espande tutte le cartelle in una volta, e **Mostra nell'albero dei file** nel menu ⋮ dell'editor mostra la nota aperta direttamente nell'albero. Nella vista **File**, un'intestazione mostra il nome e l'icona del vault corrente.
- **Ordina**: il pulsante accanto al campo di ricerca ordina l’albero dei file per **Titolo**, **Ultima modifica** o **Creazione**; scegliere di nuovo la stessa chiave inverte la direzione. Sottocartelle e l’`index.md` di una cartella restano sempre in cima; la scelta viene ricordata su questo dispositivo. Finché è attiva una ricerca, lo stesso pulsante ordina invece i risultati: **Pertinenza**, **Ultima modifica**, **Titolo** o **Percorso**.
- **Barra del titolo** — le tue schede aperte. Le schede possono essere riordinate trascinandole e spostate tra i riquadri dell'editor.
- **Area dell'editor** — dove leggi e scrivi. Tramite il menu della scheda (**Dividi a destra** / **Dividi in basso**) o le scorciatoie `Ctrl+Alt+V` / `Ctrl+Alt+S` dividi l'editor in due riquadri, ad es. una nota accanto a un database.
- **Altre finestre**: una nota nella propria finestra mostra a destra la stessa barra laterale di contesto (struttura, grafo, database, backlink, proprietà; il calendario resta nella finestra principale), apribile e chiudibile dalla barra del titolo. Il menu **⋮** dell'editor lì fa lo stesso che nella finestra principale: **Cronologia delle versioni…** e la risoluzione dei conflitti si aprono nella finestra della nota, **Mostra nell'albero dei file** porta in primo piano la finestra con l'albero dei file selezionando il file, e un clic destro su una scheda offre lo stesso menu della scheda (senza **Apri in una nuova finestra** — la scheda è già in una).
- **Barra laterale destra** — sette sezioni, riordinabili trascinandole: **Calendario** (note giornaliere), **Diario** (le voci di diario del giorno), **Struttura** (i titoli della nota attiva), **Grafo** (i dintorni della nota), **Database** (i database di cui fa parte la nota), **Backlink** (chi collega qui) e **Proprietà** (il frontmatter della nota). Puoi mostrarle, nasconderle e riordinarle in **Impostazioni → Vault → Barre e aree**.
- **Barra di stato** — conteggio di parole/caratteri, stato di sincronizzazione (Locale/Online/Offline) e stato di salvataggio (**Salvataggio...** / **Salvato**). Se un salvataggio non riesce, lo stato mostra **Non salvato — nuovo tentativo in arrivo** e Plainva riprova da solo dopo un secondo, poi a intervalli crescenti fino a 30 secondi; scrivere o `Ctrl+S` riprova subito. Se dopo circa cinque minuti non ci riesce, si ferma, mostra **Salvataggio non riuscito!** e il motivo al passaggio del puntatore; il tentativo successivo arriva quando scrivi, salvi o torni alla finestra. Dopo un conflitto, o con un file sparito o non più testo, mostra subito **Salvataggio non riuscito!** e aspetta te. Il tuo testo resta sempre nell'editor. Se passi a un'altra nota o chiudi la scheda mentre il salvataggio continua a non riuscire, Plainva continua a provare in background con la stessa regola finché non riesce, finché non riapri la nota o chiudi il vault; il testo resta per tutto il tempo nel diario delle bozze. Il telefono riprova allo stesso modo, e di nuovo quando torni all'app.
- **Elenchi vuoti** — un elenco senza contenuto dice cosa si aspetta e propone il primo passo: l’albero dei file, i database, il grafo, la posta, le attività.

## Le tre modalità dell'editor

Cambia modalità in alto a destra nell'editor:

| Modalità | A cosa serve |
|---|---|
| **Modalità lettura** | Vista completamente renderizzata per leggere e navigare. I link si aprono direttamente in Plainva. |
| **Anteprima dal vivo** | Predefinita per scrivere: il Markdown viene renderizzato mentre digiti; i caratteri di formattazione compaiono solo dove stai lavorando. |
| **Sorgente Markdown** | Tutti i caratteri Markdown restano visibili, con i numeri di riga. Titoli, grassetto, corsivo e link restano formattati; tabelle, formule, diagrammi e tag restano come sono scritti. Per il controllo completo. |

La modalità in cui si aprono le note dipende da te: scegli la **Vista predefinita** in **Impostazioni → App → Editor e note** (lettura, dal vivo o sorgente). Cambiare la modalità nell'editor si applica a quel file per la sessione corrente. Una nota appena creata si apre sempre per la scrittura: con **Modalità lettura** come impostazione predefinita si apre in **Anteprima dal vivo**.

Puoi anche alternare tra **Larghezza leggibile** e **Larghezza piena**.

## Le basi dell'albero dei file

- **Creazione:** clic destro su una cartella → **Nuova nota qui**, **Nuova cartella** o **Nuovo database (.base)**. Il grande pulsante **Nuovo** crea all'interno della cartella attualmente selezionata (o della cartella genitore di un file selezionato).
- **Selezione:** un clic seleziona, `Ctrl`+clic aggiunge/rimuove singolarmente, `Shift`+clic seleziona un intervallo, il clic centrale apre in una nuova scheda.
- **Menu contestuale:** include **Rinomina** (aggiorna i link in tutto il vault), **Duplica**, **Apri nella vista divisa (destra)** / **Apri nella vista divisa (in basso)**, **Aggiungi segnalibro**, **Copia percorso**, **Mostra in Esplora file**, **Elimina**.
- **Sposta in…** nel menu contestuale sposta una nota, una cartella o l’intera selezione multipla in una cartella a tua scelta: la stessa strada del trascinamento, ma senza trascinare; schede aperte, riferimenti della bacheca e indice seguono. Il testo non salvato di una nota che viene spostata o rinominata viene salvato prima; se non ci riesce, non si sposta nulla, Plainva spiega il motivo e il tuo testo resta aperto. Se lo spostamento in sé è riuscito ma un passaggio successivo no, il messaggio dice che l'elemento è nella nuova posizione e indica cosa non ha funzionato.
- **Le stesse azioni nelle sezioni sopra l'albero:** un clic destro su una voce in **Aperti di recente** o **Segnalibri** apre lo stesso menu — senza le voci per le cartelle, ma con in più **Rimuovi dall'elenco** (questo rimuove solo la voce dall'elenco, mai il file). Qui rinominare avviene tramite una finestra di dialogo anziché nel campo della riga. Anche le viste calendario e attività possono comparire in **Aperti di recente**; possono essere aperte e rimosse dall'elenco, ma non rinominate né eliminate — sono viste, non file.
- **Selezione multipla:** eliminare chiede conferma una sola volta per tutti gli elementi, duplicare e spostare trascinando funzionano sull'intera selezione. Gli elementi eliminati finiscono nel cestino del sistema operativo.
- Le nuove note iniziano automaticamente con un `# Titolo` derivato dal nome del file.
- La `index.md` di una cartella (la sua panoramica) si posiziona nell'albero in **cima** a quella cartella, sopra le sue sottocartelle e i suoi file — non in ordine alfabetico tra le altre note.
- **Rileggi:** la freccia circolare nell'intestazione dell'albero (o **F5**) rilegge il vault — Plainva riconcilia l'indice con la cartella e, per i vault online, scarica anche i file dal cloud. Un breve resoconto indica poi cosa era nuovo, modificato, rimosso o saltato. Per una singola cartella c'è **Rileggi questa cartella** nel menu contestuale.

## Note giornaliere

Il pulsante **Nota giornaliera** nella barra delle azioni a sinistra apre o crea la nota di oggi. Configura la cartella base, il formato della data e un modello opzionale in **Impostazioni → Vault → Note giornaliere e diario** (**Scegli cartella…** accanto al campo permette di scegliere la cartella direttamente nel vault).

Il formato della data usa gli stessi token di Obsidian: `YYYY` anno, `MM` mese, `DD` giorno, `dddd` nome del giorno — `YYYY-MM-DD dddd` produce `2026-07-29 Wednesday`. Il testo che deve restare invariato va tra parentesi quadre: `[Diario] YYYY-MM-DD`. I nomi di mesi e giorni sono sempre in inglese, così cambiare la lingua dell’app non rende mai introvabili le note giornaliere esistenti.

Il **Calendario** a destra è una panoramica del giorno: un **clic** su una data apre la [scheda del calendario](Calendar_and_Tasks.md) in quel giorno — senza un account di calendario la sua nota giornaliera, perché il calendario potrebbe solo dire che non ne è collegato nessuno; un **clic destro** apre un menu che indica il giorno in alto e offre **Apri calendario**, **Nota giornaliera** e gli eventi e le attività in scadenza di quel giorno. I giorni con una nota giornaliera sono in grassetto con un anello discreto, i giorni con eventi hanno puntini colorati per calendario. Il pulsante **Oggi** torna al mese corrente; un clic sull'etichetta del mese apre un selettore rapido di mese/anno. Lì puoi anche attivare **Mostra i numeri di settimana** per aggiungere una colonna con la settimana ISO — l'impostazione viene ricordata e vale per tutti i calendari di questo dispositivo (vedi [Calendario](Calendar_and_Tasks.md)).

Il modo più rapido per entrare nella nota di oggi è il **diario**: `Ctrl+Shift+J` prende una riga, ne registra l'orario e la aggiunge sotto l'intestazione **Journal** della nota giornaliera di oggi — senza aprire la nota. **Apri diario** nella barra delle azioni mostra le voci di tutti i giorni come un unico flusso. Vedi [Diario](Journal.md).

## Impostazioni

Le **Impostazioni** (icona a forma di ingranaggio in basso nella barra delle azioni all'estrema sinistra, o `Ctrl+,`) si chiudono con la **X** in alto a destra, `Esc` o un clic fuori dalla finestra. Le modifiche vengono salvate subito e automaticamente — solo le credenziali cloud vengono applicate deliberatamente nell'assistente dell'area **Account cloud** (vedi [Configurare la sincronizzazione](Sync_Setup.md)). Le impostazioni si dividono in due parti; ogni area nella barra laterale sinistra apre la propria pagina, dove le impostazioni si trovano in schede di gruppo denominate:

- **App** — tutto ciò che vale per l'intera app, suddiviso in quattro aree, e vale per questo dispositivo (un pulsante info nella sezione lo dice una volta). **Aspetto**, in cinque gruppi. **Design**: il selettore **Tema** come schede di anteprima — oltre a **Petrolio** (predefinito) trovi **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Carta** (simile a un e-ink, massimamente calmo), **Seppia** (carta calda), **Foresta**, **Mezzanotte** (nero OLED), **Alto contrasto** e **Fosforo verde**/**Fosforo ambra** (terminale retrò con scanline discrete); più la **Modalità** (**Chiaro**/**Scuro**/**Predefinito di sistema**; i temi a modalità unica come **Mezzanotte** fissano la modalità, e l'interruttore chiaro/scuro nella barra del titolo si mette in pausa mentre sono attivi). **Caratteri**: tre campi — **Interfaccia**, **Contenuto** e **Codice** — più la **Dimensione carattere del contenuto**; ogni campo offre **Predefinito del tema**, serif, sans-serif, monospazio oppure **Personalizzato…** (il campo **Codice** solo monospazio), e dietro questa scelta personalizzata c'è un elenco in cui ogni carattere si mostra nella propria forma e dice se questo dispositivo lo ha; un carattere non installato non è selezionabile, e sotto resta un campo di testo libero per tutto il resto. I caratteri sono mantenuti per dispositivo. **Lingua e regione**: **Lingua** e **Inizio settimana** — un'eccezione: l'inizio della settimana appartiene al vault aperto e lo segue sugli altri tuoi dispositivi (un vault che non l'ha mai avuto segue l'ultima scelta di questo dispositivo). **Visualizzazione**: **Densità**, **Zoom dell'interfaccia** e **Animazioni**. **Link e tag**: l'aspetto dei link e **Colora i tag**. **Editor e note**, in tre gruppi. **Vista**: **Vista predefinita** e **Apri le nuove note in una nuova scheda** (una nuova nota ottiene allora una scheda propria invece di sostituire la nota nella scheda attiva). **Scrittura**: **Controllo ortografico** e **Chiedi prima di creare link vuoti**. **Diario**: **Consenti di aggiungere un luogo alle voci del diario**. **Avvio e comportamento**, in quattro gruppi. **Avvio**: **Avvia con il sistema**, **Apri automaticamente l'ultimo vault all'avvio** e **Ripristina la disposizione delle finestre**. **Sfondo**: **Resta nell'area di notifica alla chiusura**. Seguono **Cattura rapida globale** e **Avvisi** (avvisi di compatibilità). La finestra principale ritorna con la dimensione, la posizione e lo stato di ingrandimento che aveva alla chiusura; se quella posizione si trova su uno schermo non più collegato, si apre centrata. **Informazioni e diagnostica**, nei gruppi **Applicazione**, **Aggiornamenti**, **Portachiavi** e **Diagnostica**: dettagli sulla versione, lo stato del **Portachiavi del sistema operativo** con gli **Accessi salvati**, **Metriche di prestazioni**, **Misura memoria** (legge note generate di dimensioni crescenti come le legge l'indice e aggiunge all'esportazione diagnostica la più grande che questo dispositivo è riuscito a leggere), **Esporta diagnostica…** (senza contenuti delle note) e **Segnala un problema**. Gruppo **Aggiornamenti** (solo sul desktop): Plainva controlla silenziosamente le nuove versioni all'avvio e mostra un avviso quando ne trova una — un clic su di esso scarica e installa subito l'aggiornamento (l'avviso resta visibile fino al riavvio di Plainva). Disattivabile tramite **Cerca aggiornamenti all'avvio**. Se un gestore di pacchetti ha installato Plainva e lo tiene aggiornato (come il pacchetto Nix), il gruppo mostra invece **Aggiornato tramite Nix** e Plainva non cerca né installa aggiornamenti da sé. Le scorciatoie da tastiera restano raggiungibili in qualsiasi momento tramite `F1` o **Mostra le scorciatoie da tastiera** in basso a sinistra.
- **Vault** — il vault selezionato è mostrato come una piccola scheda nella barra laterale (il vault attivo porta un punto); con più vault, **Cambia** sotto di essa apre un elenco di selezione. Sotto, le aree per vault: **Account cloud** è l'unico posto per tutti gli accessi cloud — **Collega account…** sceglie il provider (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV o una casella e-mail) e i servizi (**File**, **Calendario e attività**, **E-mail**) che quell'account deve portare. Le aree di servizio **Sincronizzazione** (vedi [Configurare la sincronizzazione](Sync_Setup.md)), **Calendario** (vedi [Calendario e attività](Calendar_and_Tasks.md)) ed **E-mail** (vedi [Cattura e-mail](Email_Capture.md)) compaiono solo quando un account collegato porta quel servizio. Sempre presenti: **Note e archiviazione** (**Cartelle**: **Cartella dei modelli**, **Cartella In entrata** e **Cartella degli allegati**; **Modelli** con le regole **cartella → modello** e **tipo di nota → modello** (valide anche sul telefono); **Nuove note**; **Database** con il **Database attività predefinito** e le estensioni per `.base`; **Annotazioni**), **Note giornaliere e diario** (**Note giornaliere** incluso il loro **Modello**, più il **Diario**), **Backup e cronologia delle versioni** (incluso ripristina i file eliminati) e **Manutenzione** (prima le **Statistiche del vault**, poi **Ricostruisci indice** e **Formato OKF** — vedi [OKF](OKF.md)).

**Cercare.** In alto nella barra a sinistra c’è il campo **Cerca nelle impostazioni**. Trova le singole impostazioni, non solo le pagine: ogni risultato mostra dove si trova l’impostazione (pagina › gruppo), e un clic apre la pagina, scorre fino all’impostazione e la evidenzia per un attimo; `Invio` apre il primo risultato. La ricerca guarda il nome, la riga sotto, il testo dietro l’ⓘ e altre parole comuni — «modalità scura» trova **Modalità**. Se un’impostazione appartiene a una pagina che al momento manca perché nessun account gestisce il suo servizio, compare con l’avviso **Compare quando un account gestisce questo servizio.**, e un clic apre **Account cloud**. Sul telefono lo stesso campo di ricerca sta sopra l’elenco delle aree delle impostazioni. Il campo si trova anche al secondo livello di **Sicurezza e condivisione**.

**Dettagli del vault.** Sotto la scheda del vault, **Dettagli del vault** apre la sua pagina, come sul telefono: **Rinomina** gli dà un nome in Plainva (solo su questo dispositivo; la cartella mantiene il suo), **Esporta il vault** lo scrive come ZIP in un file a tua scelta, e sotto **Azioni pericolose** **Elimina vault** lo fa dimenticare a Plainva: indice di ricerca, impostazioni e credenziali spariscono, la cartella con le tue note resta dov'è.

## Tabs

- **Clic destro su una scheda** per aprire il suo menu: **Blocca**, **Ricarica**, **Apri nella vista divisa (destra)**, **Copia percorso**, **Mostra in Esplora file** e il gruppo di chiusura.
- **Blocca** tiene ferma una scheda: si sposta all'inizio della barra delle schede, mostra una puntina invece della croce di chiusura e sopravvive a ogni **Chiudi le altre** / **Chiudi a sinistra** / **Chiudi a destra** / **Chiudi tutto**. Per chiuderla, tocca prima **Sblocca**.
- **Ricarica** scarta la vista attuale e rilegge il file dal disco — utile quando un altro programma lo ha modificato. Se la scheda ha modifiche non salvate, Plainva rifiuta di ricaricare piuttosto che sovrascrivere il tuo lavoro.
- **Molte schede** non scorrono più di lato: le schede si restringono man mano che ne apri altre, fino al punto in cui ci stanno ancora l'icona, un titolo abbreviato e il pulsante di chiusura. Ciò che non ci sta più aspetta dietro un pulsante che ne indica il numero (**Altre 3 schede**): un clic le elenca. La scheda attiva resta sempre visibile, e Plainva non chiude mai una scheda da sé.

## Più finestre

Plainva non deve restare in una sola finestra. Quello che ti serve adesso può stare accanto al tuo lavoro:

- **Clic destro su una scheda → Apri in una nuova finestra.** La scheda lascia questa finestra e prosegue nella nuova; non ne resta una copia.
- **Clic destro nella barra delle azioni** su **Grafo**, **Attività**, **Calendario** o **E-mail** per la stessa scelta. Se poi tocchi di nuovo la voce, Plainva porta in primo piano quella finestra invece di aprire la vista una seconda volta.
- **Palette dei comandi → Apri finestra comunicazioni** avvia una finestra già divisa: la posta a sinistra, il calendario a destra.
- **Palette dei comandi → Apri una seconda finestra** apre di nuovo l'intera interfaccia — barre laterali, barra delle azioni, schede, barra di stato. È la scelta giusta per un secondo monitor.
- Mentre **scrivi un messaggio**, l'icona a comparsa solleva la finestra di composizione in una finestra propria — con tutto ciò che hai già digitato.

Una finestra a comparsa è Plainva a pieno titolo: porta le **schede**, si può **dividere** e salva attraverso la stessa catena della finestra principale. Quello che deliberatamente non porta sono le barre laterali e la barra delle azioni — è pensata per mostrare una cosa sola.

Una **seconda finestra** invece le porta — e porta il **proprio vault**. Si apre sul vault della finestra principale; il selettore del vault in basso a sinistra lo sposta su un altro senza trascinare con sé la finestra principale. Le impostazioni, la procedura guidata di importazione e la **creazione** di un vault restano nella finestra principale — i pulsanti sono lì, e premerne uno porta la finestra principale in primo piano e la apre **lì**. Tutto ciò che riguarda il tuo lavoro è uguale in entrambe: modifica, salvataggio, ricerca e lo stato di sincronizzazione nella barra di stato. La larghezza delle barre laterali e cosa hai compresso appartengono a ciascuna finestra separatamente.

**Un contenuto è aperto sempre e solo in UNA finestra.** Se apri una nota che è già visibile altrove, quella finestra viene portata in primo piano. È voluto: due editor sullo stesso file sono il modo più sicuro di perdere lavoro. La composizione è l'eccezione — scrivere due messaggi insieme è normale.

La **puntina** nella barra del titolo tiene una finestra in primo piano mentre lavori nell'altra.

Al prossimo avvio ogni vault che aveva una finestra torna, e le sue finestre aggiuntive tornano dov'erano. Se preferisci di no: **Impostazioni → Avvio e comportamento → Avvio**. Un **messaggio non inviato** non viene mai ripristinato — quello che sta in una finestra di composizione vive in memoria, e una finestra che sostenesse di averlo conservato sarebbe peggio di nessuna finestra. Cosa mostrano le finestre lo decide **All'avvio** nello stesso gruppo: **Come l'hai lasciato** riapre le schede dell'ultima volta, **Area di lavoro vuota** parte senza schede — dimensione della finestra e barre laterali restano. Vale solo per l'avvio; un vault che apri dopo porta con sé le sue schede.

## Più vault contemporaneamente

Due vault fianco a fianco — lavoro e privato, progetto e archivio — richiedono due finestre: **una finestra mostra esattamente un vault**. Apri una seconda finestra (palette dei comandi → **Apri una seconda finestra**) e cambia il suo vault in basso a sinistra. Da quel momento entrambe funzionano: con la propria ricerca, la propria sincronizzazione, i propri promemoria.

- **Ogni vault si sincronizza per conto proprio.** Lo stato nella barra di stato appartiene sempre al vault della finestra in cui ti trovi.
- **Lo stesso account in entrambi i vault va bene.** Plainva rinnova l'accesso una sola volta e lo passa all'altro vault, invece di lasciare che i due si invalidino a vicenda.
- **Un vault dentro un altro vault viene rifiutato.** Se la cartella si trova **dentro** un vault già aperto — o viceversa — Plainva lo segnala e ne spiega il motivo: entrambi finirebbero per monitorare e sincronizzare gli stessi file.
- **Lo stesso vault in due finestre** è permesso; le finestre lo condividono, e una nota si apre comunque sempre e solo in una di esse.
- **L'ultimo sguardo lo chiude.** Quando nessuna finestra guarda più un vault, Plainva lo mette via — prima porta a termine quello che sta scrivendo.

## Barre e aree

La barra delle azioni all'estrema sinistra, le schede della barra laterale sinistra, le sezioni sopra l'albero dei file e le sezioni della barra laterale destra funzionano tutte allo stesso modo.

La barra delle azioni offre **Nuova nota**, **Nuova cartella** e **Nuovo database (.base)**. Tutte e tre creano l'elemento all'interno della **cartella selezionata** nell'albero dei file; con un file selezionato, nella cartella di quel file; senza nulla selezionato, alla radice. La **Nota giornaliera** non segue questa regola — appartiene sempre alla cartella che hai indicato per essa nelle impostazioni. Se non ti serve una delle tre, nascondila.

**Proprio dove si trovano:** **tieni premuto** su un pulsante o su un'intestazione di sezione e trascinalo nella sua nuova posizione — un semplice clic continua solo ad attivarlo, e se scorri mentre tieni premuto, scorri (il trascinamento viene annullato). `Esc` annulla un trascinamento in corso. Un **clic destro** offre le stesse azioni senza tenere premuto: **Sposta in alto**, **Nascondi** e **Personalizza le barre…**.

**In un unico posto:** sotto **Impostazioni → Vault → Barre e aree** tutte e cinque le barre stanno una sotto l'altra — compresa la barra di navigazione del telefono, che puoi quindi organizzare sullo schermo grande. Ognuna è **un'unica** lista con una linea di separazione: tutto ciò che sta sopra è visibile, tutto ciò che sta sotto è nascosto. Qui sposti le voci con la maniglia di trascinamento — in questa pagina si sta ordinando proprio una lista, esattamente ciò a cui serve una maniglia. Trascinando fino al bordo superiore o inferiore, la pagina scorre di conseguenza, così una voce può spostarsi dal fondo fino in cima in un unico movimento. **Disponi le barre …**, il pulsante con i cursori alla fine del gruppo superiore della barra delle azioni, apre direttamente questa pagina.

Due cose non possono deliberatamente essere nascoste: **Mostra le scorciatoie da tastiera** e **Impostazioni** in fondo alla barra delle azioni, e la scheda **File** della barra laterale sinistra. Tutto il resto puoi nasconderlo a tuo piacimento; le azioni nascoste della barra restano raggiungibili dalla **palette dei comandi** (`Ctrl+P`). Le sezioni della barra laterale destra che non hanno nulla da mostrare per la nota aperta non compaiono mai.

Questa disposizione appartiene al vault e viaggia sui tuoi altri dispositivi tramite [Configurare la sincronizzazione](Sync_Setup.md). Un vault che non hai adattato segue il tuo **valore predefinito** — impostalo con **Salva come predefinito**, e **Ripristina il valore predefinito** riporta a quel valore un vault adattato.

## Personalizzare l'interfaccia

- **Attiva/disattiva le barre laterali** tramite i due pulsanti nella barra del titolo o con `Ctrl+Alt+B` (sinistra) / `Ctrl+Alt+R` (destra) — ideale per scrivere concentrati. Plainva ricorda lo stato.
- **Palette dei comandi**: `Ctrl+P` apre **Comandi** — digita e premi `Invio` per eseguire (nuova nota, nota giornaliera, dividi, barre laterali, **Esegui backup ora** e altro ancora).
- **Densità**: in **Impostazioni → App → Aspetto**, scegli tra **Comodo** e **Compatto** — Compatto restringe elenchi, menu e righe di tabella; il contenuto delle note resta invariato.
- **Colora i tag**: in **Impostazioni → App → Aspetto**, attiva **Colora i tag** e ogni tag riceve un colore che deriva dal suo nome — i tag annidati condividono il colore del tag di primo livello — in note, proprietà, database e nell'elenco dei tag. Disattivato per impostazione predefinita; vale per questo dispositivo e non salva nulla.
- **Link**: in **Impostazioni → App → Aspetto** scegli l'aspetto dei **Link alle note** (**Sottolineato**, **Colorato**, **Solo colore**, **Discreto**) e dei **Link al web** (**Sottolineato**, **Solo colore**); una frase sotto mostra la scelta. Di serie entrambi sono sottolineati; vale per questo dispositivo.
- **Tema personalizzato**: la scheda **Il mio tema** in **Impostazioni → App → Aspetto** seleziona il tema e la matita su di essa apre la sua pagina: tono di base (chiaro/scuro), uno sfondo entro un intervallo di luminosità, un accento libero, gli angoli (i caratteri si scelgono nella scheda **Caratteri** della stessa pagina). Plainva deriva i colori del testo perché non sparisca mai nello sfondo; un accento troppo pallido viene corretto ad almeno 3:1 e l'editor lo dice. Sul telefono gli stessi controlli sono nella schermata **Aspetto**. Le atmosfere chiara e scura conservano i propri colori; gli angoli sono comuni. L’atmosfera già salvata viene mantenuta. L’altra è inizialmente una proposta e si salva solo dopo l’adozione esplicita. Con entrambe, **Sistema** segue il dispositivo. Finché la pagina **Il mio tema** è aperta, tutta l’app mostra l’atmosfera scelta, anche una proposta non ancora adottata; uscendo torna a valere **Modalità**, e l’anteprima non salva nulla. Se il design ha una sola atmosfera, **Modalità** è fissata: l’altra si adotta nella pagina **Il mio tema**.
- **Sincronizzazione personale del design**: nella pagina del tuo tema, attiva esplicitamente **Sincronizza tramite questo vault**. Scegli un vault sbloccato su ogni dispositivo e attiva la sincronizzazione delle impostazioni. Un solo vault fornisce il tuo design; gli altri membri non sono obbligati a usarlo. Viene adottato un design già ricevuto, altrimenti viene condiviso quello locale. Le modifiche simultanee conservano entrambe le varianti tra cui scegliere. Disattivare la sincronizzazione mantiene il design locale. Il comando non sincronizza i caratteri né la scelta di un altro tema.
- **Caratteri**: in **Impostazioni → App → Aspetto**, la scheda **Caratteri** imposta i caratteri di **Interfaccia**, **Contenuto** e **Codice** (predefinito del tema, serif, sans-serif, monospazio oppure il nome di un carattere installato) e la **Dimensione carattere del contenuto** (12–24 px) — la dimensione scala solo l'editor e la vista di lettura; l'interfaccia resta invariata.
- **Elenco caratteri**: sotto **Personalizzato…** un elenco mostra i caratteri del tuo sistema, ogni riga nel proprio carattere; quello non installato lo dice e non si può scegliere. Il campo del nome sotto accetta qualsiasi altro carattere installato.
- **Zoom dell'interfaccia**: scala l'INTERA interfaccia tra l'80 % e il 150 % — in **Impostazioni → App → Aspetto** oppure con `Ctrl+Plus`/`Ctrl+Minus` (`Ctrl+0` ripristina).
- **Animazioni**: **Sistema** segue il sistema operativo («riduci movimento»), **Attive** mostra comunque transizioni e animazioni, **Disattivate** le toglie — in **Impostazioni → App → Aspetto**, sul telefono in **Impostazioni → Aspetto**. La scelta vale per questo dispositivo. Gli indicatori di caricamento e le barre di avanzamento continuano a muoversi anche con **Disattivate**: mostrano che qualcosa è in corso.
- **Finestre di dialogo e notifiche native-free**: le conferme appaiono come finestre di dialogo Plainva nello stile del tuo tema (le azioni distruttive hanno un pulsante rosso), gli avvisi brevi come notifiche discrete in basso a destra — niente più popup di sistema.

## Il grafo

Tramite **Ctrl/Cmd+Shift+G** (o la sezione **Grafo** nella barra laterale destra) vedi il tuo vault come una mappa: cartelle come bolle, note come nodi, relazioni come archi etichettati — inclusa una modalità di pulizia e il viaggio nel tempo. Dettagli: [Grafo](Graph.md).

## Memoria della barra laterale destra

Le sezioni che non hanno nulla da mostrare per la nota aperta — **Struttura**, **Backlink**, **Proprietà**, **Database** — non compaiono affatto, invece di restare lì in grigio. L’intera barra laterale destra ricorda un’unica preferenza globale per le note; le viste a schermo intero senza contesto nota la chiudono solo temporaneamente.

**Quando trascini il pannello per restringerlo** cambia in tre passaggi, così niente si rompe. Conta la larghezza del pannello stesso — che il contenuto scorra o no non cambia nulla — e una nuova finestra lo apre a 300 px:

- **280 px e oltre** — come al solito.
- **232–280 px** — ogni riga mette il nome sopra il valore invece che accanto (le proprietà come i campi del database), i valori lunghi vanno a capo, le sezioni si stringono.
- **sotto i 232 px** — il calendario mostra **una settimana invece del mese** (sette giorni, numero della settimana in basso a destra); una griglia mensile avrebbe qui celle da 14 pixel e smetterebbe di essere un calendario. Il grafo diventa più corto, e i backlink mostrano il nome del file senza la riga del percorso.

La barra laterale destra non può scendere sotto i **200 px** — nessuna sezione è utilizzabile al di sotto. Quella sinistra scende ancora fino a 150 px, perché i nomi dei file si troncano semplicemente.

## Vedi anche

- [Note e Markdown](Notes_and_Markdown.md) — tutto sulla scrittura
- [Scorciatoie da tastiera](Keyboard_Shortcuts.md)
- [FAQ e risoluzione dei problemi](FAQ.md)

## Riportare una scheda

In una finestra separata o in una seconda finestra completa, fai clic destro sulla scheda e scegli **Torna alla finestra principale**. Testo, selezione, vista, scorrimento, cronologia e fissaggio vengono conservati. La scheda di origine si chiude solo dopo la conferma. Senza conferma, scheda e bozza rimangono disponibili. Se nel frattempo la nota viene rinominata o spostata, in questa o in un’altra finestra, la scheda arriva con il nuovo nome; se il ritorno non riesce, la finestra di dialogo ne indica il motivo. Se la finestra principale dovesse cambiare vault mentre vi è aperto un messaggio con dati non salvati, non accetta la scheda: viene in primo piano e lo segnala, e la scheda resta dov’è. Rinominare, spostare o eliminare in una finestra raggiunge tutte le finestre: le schede aperte mostrano il nuovo nome, insieme al testo non ancora salvato; la scheda di una nota eliminata si chiude, a meno che contenga testo non salvato. I segnalibri si aggiornano in tutte le finestre.

## Segnalibri di cartelle

Aggiungi un segnalibro dal menu contestuale di un file o una cartella. I segnalibri di cartelle hanno un’icona dedicata: su mobile aprono la cartella, sul desktop la espandono nell’albero. Rinomine e spostamenti in Plainva aggiornano anche i segnalibri di sottocartelle e file. Le destinazioni mancanti restano indicate; rimuovi esplicitamente questi segnalibri. Per cambiare l'ordine, trascina un segnalibro al suo posto nella barra laterale — oppure premi `Alt+↑` / `Alt+↓` sulla riga attiva; sul telefono il titolo **Segnalibri** apre l'elenco, dove trascini la maniglia in fondo a una riga.

All’apertura di un vault, Plainva riprende i segnalibri di file e cartelle da Obsidian, gruppi compresi, ciascuno una sola volta: un segnalibro che rimuovi in Plainva non torna, uno che aggiungi più tardi in Obsidian arriva comunque. Tipo e percorso evitano duplicati. Il file di Obsidian resta invariato. I profili trasportano le cartelle separatamente; un vecchio profilo senza questo campo conserva i segnalibri di cartelle esistenti.

<!-- planner-capture-2026-09-20 -->
## Un elenco di cose da fare sulle tue note

La [vista Attività](Tasks.md) trasforma le caselle nelle tue note e le voci del tuo database delle attività in un'unica lista di cose da fare: **Oggi** con ciò che è in ritardo in cima, **Prossimamente**, **In entrata** e **Completate**. Un campo di cattura capisce una frase intera — `Chiamare il dentista domani alle 9:30 !!` — e mostra ciò che ha capito prima di salvare qualcosa.
