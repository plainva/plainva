# Back-ups & versiegeschiedenis

Laatst bijgewerkt: 2026-12-24

Plainva beschermt je werk op twee niveaus: **bestandsversies** (automatische snapshots van elk afzonderlijk bestand terwijl je bewerkt en verwijdert) en **vault-back-ups** (regelmatige ZIP-archieven van de hele vault, opgeslagen buiten de vault-map). Beide draaien op de achtergrond zonder enige instelling en zijn af te stemmen in de instellingen onder **Backup & versiegeschiedenis**.

## Bestandsversies (snapshots)

Vóór elke opslagactie bewaart Plainva een snapshot van de vorige staat — als gewone tekstkopie onder `.plainva/backups/` binnen de vault (deze map is verborgen voor de bestandsboom, het zoeken en de sync). Om te voorkomen dat er honderden kopieën ontstaan terwijl je typt, geldt een **Snapshot-interval** (standaard: hoogstens één nieuwe versie per 2 minuten). **Verwijderen maakt altijd een snapshot**, ongeacht het interval.

Bewaartermijn (per vault instelbaar):

- **Snapshot-interval**: Bij elke wijziging / 30 s / 1 min / 2 min / 5 min / 10 min
- **Versies per bestand**: standaard 100 — daarboven worden de oudste verwijderd
- **Maximale leeftijd**: standaard 90 dagen — oudere versies worden **permanent** verwijderd door een dagelijkse opschoning ("Onbeperkt" schakelt dit uit)
- **Grote bestanden**: boven 5 MB wordt alleen de nieuwste versie bewaard — zie hieronder

Wanneer je een bestand hernoemt of verplaatst, verhuist de versiegeschiedenis mee. Twee dingen worden bewaard, wat het snapshot-interval ook zegt: een bestand voordat het wordt verwijderd, en een notitie voordat een geaccepteerd voorstel erin wordt geschreven (zie [Opmerkingen en voorstellen](Comments_and_Suggestions.md)).

**Waarom grote bestanden anders worden behandeld:** een bijlage van 90 MB die je telkens weer bewerkt, zou de vault anders vullen met honderd kopieën — negen gigabyte voor één bestand. Boven de grens bewaart Plainva de nieuwste versie in plaats van de volledige geschiedenis, en zegt dat één keer per vault. Notities en gewone afbeeldingen liggen daar ver onder en blijven ongemoeid. **Een verwijdering wordt altijd volledig bewaard**, hoe groot het bestand ook is: de nieuwe versie van een opgeslagen bestand staat nog op schijf, een verwijderd bestand niet — daar is de snapshot de enige weg terug.

## Versies bekijken en herstellen

Rechtsklik op een bestand in de bestandsboom (of op het bijbehorende tabblad), of gebruik het **⋮**-menu rechtsboven in de editor → **Versiegeschiedenis…** opent de versielijst — ook voor een notitie in haar eigen venster, daar zelf:

- Aan de linkerkant staan alle snapshots gegroepeerd per dag, met tijd en grootte.
- **Herstellen** vervangt de huidige inhoud door de gekozen versie. Geen zorgen: de huidige staat wordt zelf eerst als snapshot opgeslagen — een herstelactie kan dus altijd ongedaan worden gemaakt.
- **Als kopie herstellen** maakt de versie aan als nieuw bestand naast het origineel (`Name (Version 2026-07-05 14-30).md`) zonder dat bestand aan te raken.

Ook afbeeldingen hebben versies (met voorbeeld); andere binaire bestanden kunnen zonder voorbeeld worden hersteld. Op de telefoon houd je een bestand in de bestandslijst ingedrukt en kies je **Versiegeschiedenis…**. Een versie die de AI-assistent met **Direct toepassen** heeft geschreven, is in de geschiedenis gemarkeerd met **AI**; Plainva bewaart de versie van vóór elke zo'n wijziging (zie [AI-assistent](AI_Assistant.md)).

## Verwijderde bestanden herstellen

Omdat elke verwijdering eerst een snapshot van het bestand maakt, kan Plainva verwijderde bestanden terughalen: rechtsklik op de vaultnaam bovenaan de bestandsboom → **Verwijderde bestanden herstellen…** (ook bereikbaar onder **Instellingen → Vault → Backup & versiegeschiedenis → Versiegeschiedenis**). De lijst toont alle bestanden waarvan de snapshots nog bestaan terwijl het origineel weg is — **Herstellen** maakt de nieuwste staat opnieuw aan op de oorspronkelijke locatie (mappen worden zo nodig opnieuw aangemaakt), **Versies…** opent de volledige geschiedenis van het verwijderde bestand.

Staat een notitie met niet-opgeslagen wijzigingen open wanneer je haar verwijdert, dan slaat Plainva ze eerst op; haar nieuwste versie bevat dus wat je het laatst hebt getypt. Mislukt dat opslaan, dan wordt de notitie niet verwijderd.

**Verwijderen kan alleen met een vangnet.** Een verwijderd bestand of een verwijderde map gaat naar de prullenbak van het besturingssysteem, en van een bestand maakt Plainva vooraf ook een snapshot, zodat de lijst hierboven het vindt. Waar de prullenbak niet beschikbaar is — bijvoorbeeld op een netwerkschijf — maakt Plainva van elk bestand dat zou verdwijnen, ook die van een map, een snapshot voordat het definitief verwijdert, en meldt dat. Alleen als ook die snapshot niet lukt (een volle schijf is genoeg) vraagt het **Verwijderen zonder back-up?** en noemt de bestanden die weg zouden zijn: **Annuleren** houdt alles, alleen **Toch verwijderen** verwijdert. De telefoon heeft helemaal geen prullenbak; daar wordt elk verwijderd bestand eerst bewaard, en dezelfde vraag komt waar dat mislukt (zie [De mobiele app](Mobile_App.md)).

## Automatische vault-back-ups (ZIP)

Daarnaast maakt Plainva een back-up van de hele vault als ZIP-bestand — standaard **dagelijks** op de achtergrond (bij het openen van de vault, als de laatste back-up ouder is dan 24 uur). Dit beschermt je zelfs als de vault-map zelf verloren gaat of beschadigd raakt, omdat de ZIP's **buiten** de vault staan:

- De standaardbestemming is de app-datamap (te zien onder **Doelmap** in de instellingen; **Map openen** brengt je er direct heen).
- Via **Map kiezen…** kun je in plaats daarvan een externe schijf of een NAS kiezen; **Standaard** schakelt terug naar de app-datamap. Is de bestemming momenteel onbereikbaar (NAS uit), dan meldt de statusbalk dit rustig en probeert Plainva het later opnieuw.
- **Te bewaren back-ups** (standaard: 7) begrenst het aantal; oudere ZIP's van dezelfde vault worden automatisch verwijderd. Bestanden van derden in de doelmap worden nooit aangeraakt.
- **Nu back-uppen** start op elk moment handmatig een back-up; de statusbalk toont het verloop en het resultaat.

De ZIP-bestanden heten `VaultName_2026-07-05_14-30-00.zip` en bevatten alle notities, bijlagen en je `.obsidian`-configuratie — ze bevatten **niet** de interne `.plainva`-map (de zoekindex wordt bij de volgende keer openen opnieuw opgebouwd; bestandsversies maken bewust geen deel uit van de ZIP).

**Herstellen vanuit een ZIP:** de ZIP is een heel gewoon archief. Pak hem uit op een willekeurige locatie en open de uitgepakte map in Plainva als vault — klaar.

## Instellingen in één oogopslag

Instellingen → **Vault** → **Backup & versiegeschiedenis**:

| Instelling | Standaard | Betekenis |
|---|---|---|
| **Automatische vault-back-up (ZIP)** | Aan | Dagelijkse ZIP op de achtergrond |
| **Doelmap** | App-datamap | Waar de ZIP's worden opgeslagen, vrij te kiezen |
| **Te bewaren back-ups** | 7 | Zoveel ZIP's blijven bewaard |
| **Snapshot-interval** | 2 min | Hoogstens zo vaak ontstaat er tijdens het typen een nieuwe bestandsversie |
| **Versies per bestand** | 100 | Bovengrens per bestand |
| **Maximale leeftijd** | 90 dagen | Oudere versies worden permanent verwijderd |

## Goed om te weten

- Bestandsversies zijn gewone kopieën onder `.plainva/backups/` — in geval van nood kun je ze ook zonder Plainva openen in elke bestandsbeheerder.
- Plainva's eigen sync draagt `.plainva` nooit over. Synchroniseer je de vault-map met een externe client (bijv. de Nextcloud-app), dan gaan de snapshots wel mee — dat kost wat opslagruimte, maar is verder onschadelijk.
- Sync-conflicten zijn bovendien beschermd via `.CONFLICT`-bestanden (zie de [FAQ](FAQ.md)); de versiegeschiedenis vult dit aan met de tijdlijn van elk bestand.
- Je kunt een vault ook zelf met Git back-uppen; waar je op moet letten staat onder [Een vault met Git back-uppen](Git_Backup.md).

Op de telefoon staat **ZIP-backups** als eerste groep op de pagina **Backup & versiegeschiedenis**; daaronder volgt de **Versiegeschiedenis** met **Verwijderde bestanden herstellen** aan het einde.

Op mobiel stopt een mislukte notitieopslag het wisselen, opnieuw laden of verwijderen van de vault. Je tekst blijft klaarstaan voor een nieuwe poging. Notities met dezelfde naam in verschillende vaults houden afzonderlijke opslagopdrachten en concepten. Een opslagconflict bewaart de betreffende tekst; later getypte tekst wordt daarna apart opgeslagen of in een extra conflictkopie bewaard. Beide interfaces voeren het schrijven en verwijderen van concepten in volgorde uit, zodat een late afronding geen nieuwere kopie verwijdert. Een mislukte conflictkopie vervangt de tekst in de mobiele editor niet.

Een ZIP-back-up telt pas als geslaagd wanneer alle geselecteerde bestanden leesbaar waren en het volledige archief is opgeslagen. Een mislukte poging verwijdert geen eerdere archieven en verandert het tijdstip van de laatste geslaagde back-up niet. Op mobiel noemt een automatische fout de vault; **Nu back-uppen** onder **Backup & versiegeschiedenis** → **ZIP-backups** start een nieuwe poging. Verborgen gebruikersconfiguratie zoals `.obsidian` wordt op beide platforms meegenomen. De mappen `.plainva`, `.git`, `.trash` en `node_modules` blijven op elk niveau uitgesloten. Bij meerdere archieven in dezelfde seconde krijgt de nieuwe bestandsnaam een achtervoegsel zoals `_001`. Na een mislukking wacht de automatische back-up op de telefoon een dag, daarna telkens twee keer zo lang, hoogstens een week, in plaats van het bij elke start opnieuw te proberen; een bestand dat tijdens de back-up verdwijnt, wordt overgeslagen.

Een opslag wordt pas als voltooid gemeld nadat het schrijven is bevestigd. Tekst die je tijdens het opslaan invoert, blijft onopgeslagen totdat ook die versie is geschreven. Desktopconcepten horen bij hun eigen editorsessie: het afronden van een oude sessie verwijdert geen concept van een pas geopende editor. Als er tegelijk externe wijzigingen binnenkomen, voegt Plainva verenigbare wijzigingen samen; conflicterende tekst blijft beschikbaar als concept en conflictkopie.

<!-- accounts-tasks-2026-09-11 -->
## Duidelijk kiezen bij bestandsvergelijking

Beide bestandsnamen en locaties zijn zichtbaar. Voor vervanging noemt de bevestiging bron en bestemming. Wijzigt een bestand intussen, dan wordt de vergelijking opnieuw geladen.

- **Huidig bestand vervangen door conflictkopie**: De inhoud van dit bestand wordt overschreven: Huidig bestand  De nieuwe inhoud komt uit: conflictkopie  Daarna wordt de conflictkopie verwijderd.
- **Beide bestanden behouden**: Dit bestand blijft ongewijzigd: Huidig bestand  De conflictkopie blijft bewaard als apart bestand: conflictkopie
- **Conflictkopie verwijderen**: Deze conflictkopie wordt verwijderd: conflictkopie  Dit bestand blijft ongewijzigd: Huidig bestand
- **Later beslissen**

Deze bestanden horen bij verschillende taken. Terugkerende taken met dezelfde titel kunnen aparte instanties zijn. Beide inhouden blijven als aparte taken bewaard.

**Als aparte taken behouden**

Een bestand is gewijzigd sinds het openen. De vergelijking is opnieuw geladen. Controleer de huidige inhoud en kies opnieuw.

Regel voor regel samenvoegen is een hulpmiddel voor de computer; hier neem je één versie helemaal over of houd je beide.

## De geselecteerde kopie vergelijken

De geselecteerde versie toont toegevoegde en verwijderde regels ten opzichte van de huidige notitie, ook als de diff verborgen is. **Openen in nieuw venster** houdt op de desktop precies die kopie geselecteerd. Als deze verdwijnt, meldt Plainva dat. Grote bestanden hebben mogelijk geen regelaantallen; binaire bestanden hebben geen tekstvergelijking. Mobiel toont dezelfde aantallen in het volledige vergelijkingsscherm.
