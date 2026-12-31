# FAQ & probleemoplossing

Laatst bijgewerkt: 2026-12-30

Antwoorden op de meest gestelde vragen — van Obsidian-compatibiliteit tot conflictbestanden en back-ups.

## Grondbeginselen

### Waar staan mijn gegevens?

Uitsluitend bij jou: een vault is een gewone map met Markdown-bestanden op je computer. Plainva draait geen eigen server en slaat nergens kopieën op. Synchroniseer je, dan gaat dat rechtstreeks tussen je computer en *jouw* opslag (jouw Nextcloud, jouw OneDrive, jouw bucket …). Toegangsgegevens staan in de sleutelhanger van het besturingssysteem.

### Kan ik Plainva en Obsidian naast elkaar gebruiken?

Ja — dat is een kernbelofte, met één eerlijke kanttekening. Plainva schrijft puur Markdown met standaard frontmatter; alles wat Plainva-specifiek is, staat gebundeld onder `plainva:`-sleutels (in notities en `.base`-bestanden), die Obsidian bij het openen van bestanden gewoon negeert. Obsidian toont de `plainva`-sleutel als niet-bewerkbaar object in de eigenschappen — dat is onschadelijk. Plainva-only weergaven zoals Bord of Kalender verschijnen in Obsidian als gewone tabel.

De kanttekening: **openen is altijd veilig, bewerken niet altijd.** Een bestaande Obsidian-vault kan zonder risico in Plainva worden geopend en bewerkt — er wordt niets gemigreerd of geherformatteerd. Maar zodra een vault Plainva-functies gebruikt (database-extensies zoals borden, relaties of omgekeerde kolommen, beheerde `index.md`-bestanden), kan het bewerken van die specifieke bestanden in Obsidian de Plainva-functionaliteit breken, omdat Obsidian de `plainva:`-extensies niet kent. Notities zonder Plainva-extensies kun je overal en altijd bewerken. Bij het eerste gebruik van zo'n uitbreiding wijst een herinneringsdialoog (**Plainva-extensie**) je hierop; uit te schakelen onder **Instellingen → App → Opstarten en gedrag**.

### Wijzigt Plainva mijn bestaande vault?

Niet ongevraagd. Bestaande bestanden worden alleen aangeraakt wanneer je expliciet een actie start (bijv. de [OKF-conversie](OKF.md) — met voorbeeld en back-ups). Alleen nieuw aangemaakte bestanden krijgen automatisch de kleine OKF-frontmatterkop.

## Bestanden & bewerken

### Ik heb iets verwijderd — is het weg?

Nee, zelfs dubbel niet: vóór elke verwijdering slaat Plainva het bestand op als snapshot — rechtsklik op de vaultnaam → **Verwijderde bestanden herstellen…** haalt het terug binnen de app. Daarnaast belanden verwijderde bestanden en mappen in de prullenbak van het besturingssysteem (bij hele mappen is de prullenbak de eerste weg terug). Details: [Back-ups & versiegeschiedenis](Backups_and_Versioning.md).

### Zijn er oudere versies van mijn notities?

Ja: Plainva maakt tijdens het bewerken automatisch bestandsversies aan. Rechtsklik op een bestand → **Versiegeschiedenis…** toont alle snapshots met een vergelijkingsweergave en **Herstellen**. Daarnaast maakt Plainva dagelijks een back-up van de hele vault als ZIP buiten de vault-map. Details: [Back-ups & versiegeschiedenis](Backups_and_Versioning.md).

### Waarom is mijn index.md alleen-lezen?

Ze is door Plainva gegenereerd en wordt automatisch actueel gehouden (herkenbaar aan de banner "Deze index.md wordt beheerd door Plainva…"). Met **Toch bewerken** neem je haar permanent in eigen beheer — ze wordt dan niet meer automatisch bijgewerkt. Details: [OKF](OKF.md).

### Wat gebeurt er bij het hernoemen van een eigenschap in een database?

De nieuwe naam wordt geschreven in de frontmatter van **elke overeenkomende notitie** (na bevestiging, met voortgangsindicator). Hetzelfde principe geldt bij verwijderen: de checkbox **Ook verwijderen uit de frontmatter van de notities** ruimt meteen ook de bronnotities op. Beide werken dus op je bestanden — daar zijn ze precies voor bedoeld.

### Kan ik de OKF-conversie ongedaan maken?

Vóór elke wijziging maakt de wizard een back-up van het bestand naar `.plainva/backups/okf-conversion-<tijdstempel>/`. Het eindrapport noemt de precieze map; van daaruit kun je losse bestanden terugkopiëren. Gebruik daarnaast **Voorbeeld (geen wijzigingen)** voordat je converteert.

### Een notitie uit een sjabloon ontbreekt in het Taken-overzicht

Een notitie die je tot en met versie 0.8.5 uit een sjabloon hebt aangemaakt — ook een dagelijkse notitie — kan van dat sjabloon een instelling hebben geërfd die haar taken verbergt. Zoek in de vault naar `"tasks: false"` — **met** de aanhalingstekens, anders vind je ook notities waarin beide woorden toevallig samen voorkomen. In de resultaten staat de regel in de frontmatter onder een `plainva:`-blok; verwijder daar `tasks: false` (en `templateFor:`, indien aanwezig) en de notitie verschijnt weer. Laat de regel in de sjablonen zelf staan; daar hoort hij. Notities die nieuw uit een sjabloon zijn aangemaakt, erven dit niet meer. De takenweergave vindt zulke notities nu zelf: een melding boven de taken somt ze op, en **Sleutels verwijderen…** haalt beide sleutels uit de notities die je aanvinkt.

## Sync

### Een notitie verdween na het verplaatsen of hernoemen

Met synchronisatie via WebDAV of S3 verwijderde Plainva 0.8.3 een gesynchroniseerde notitie die je in de app verplaatste of hernoemde: de eerste synchronisatiecyclus daarna zag de notitie op haar nieuwe plek als verwijderd op de server en haalde haar hier weg — net voordat de verplaatsing zou zijn verstuurd. Met Google Drive, Dropbox en OneDrive gebeurde dat alleen af en toe. In 0.8.3 verwijderde de volgende cyclus de notitie daarna ook op de server. Plainva 0.8.4 lost dit op, op de desktop en op de telefoon.

**Werk elk apparaat bij dat met dezelfde vault werkt.** Een apparaat dat nog op 0.8.3 draait, blijft gesynchroniseerde notities verwijderen die daar worden verplaatst of hernoemd, en neemt verwijderingen zonder te vragen over.

Is het jou overkomen, dan bestaat de notitie nog op maximaal drie plekken:

- **De snapshot in de vault.** Voordat Plainva een bestand verwijdert, bewaart het dat als `.plainva/backups/<map>/<naam>.md.<tijdstempel>.bak`, waarbij `<map>` de map is waarnaar je de notitie verplaatste. Op de desktop: rechtsklik op de vaultnaam → **Verwijderde bestanden herstellen…**; op de telefoon: **Instellingen** → **Backup & versiegeschiedenis** → **Verwijderde bestanden herstellen**. De lijst toont de notitie onder haar nieuwe pad, en **Herstellen** zet haar daar terug. Het `.bak`-bestand is platte tekst, dus elke bestandsbeheerder of teksteditor kan het ook openen.
- **De prullenbak van het systeem** (desktop): het bestand zelf ging naar de prullenbak van je besturingssysteem.
- **De prullenbak van je server**, als de notitie daar ook is verwijderd (in Nextcloud bijvoorbeeld bij de verwijderde bestanden).

Heb je met 0.8.3 nog andere gesynchroniseerde notities verplaatst of hernoemd, zoek die dan ook op deze plekken.

### Wat is een .CONFLICT-bestand?

Is hetzelfde bestand gelijktijdig hier en op een ander apparaat gewijzigd, dan probeert Plainva eerst beide versies automatisch samen te voegen. Lukt dat niet, dan wordt **jouw** versie veilig opgeslagen als een `.CONFLICT`-bestand naast het origineel — er gaat nooit iets verloren. Conflictbestanden zijn gemarkeerd in de bestandsboom; via rechtsklik kies je **Deze versie behouden** (de conflictversie vervangt het origineel) of **Conflict verwerpen**.

Om het op te lossen toont **Versies vergelijken** (rechtsklik op het conflictbestand, de melding in de notitie of het synchronisatiefoutvenster) beide versies naast elkaar — links de notitie, rechts de kopie — met de uitgangen **overnemen**, **beide bewaren**, **kopie verwerpen** en **later**; op de desktop kan de rechterkant ook regel voor regel worden samengevoegd. Elke uitgang die iets verwerpt, vraagt eerst.

### Mijn Google-aanmelding verloopt steeds

Bij de "Bring Your Own"-installatie blijft je Google-project in testmodus; Google beëindigt de sessie dan na 7 dagen. Plainva vernieuwt tokens automatisch op de achtergrond, maar als de aanmelding is verlopen, gebruik dan **Opnieuw verbinden** op de pagina van het account onder **Cloudaccounts**. Details: [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Mijn vault staat in een OneDrive-/Dropbox-/iCloud-map en Plainva gedraagt zich vreemd

Stel de vault-map in de sync-client van de provider in op "altijd op dit apparaat behouden" / "offline beschikbaar". Online-only-placeholderbestanden (Files On-Demand, "online-only") verstoren indexering en sync. Details: [Sync-compatibiliteit](Sync_Compatibility.md).

### Ik ben offline — wat gebeurt er met mijn wijzigingen?

Ze worden gewoon lokaal opgeslagen en verzameld in een wachtrij; zodra de verbinding terugkeert, draagt Plainva ze automatisch over. De statusbalk toont **Online**/**Offline**.

### De statusbalk toont Offline terwijl ik wel internet heb

Dan is de sync-verbinding zelf verstoord — vaak omdat de aanmelding is verlopen of de toegangsgegevens zijn gewijzigd (bijv. bij Google Drive). Klik op **Offline** in de statusbalk of op de waarschuwingsdriehoek naast de vaultnaam: het dialoogvenster toont de precieze foutmelding, en **Sync-instellingen openen** brengt je naar de sync-instellingen; de pagina van het account onder **Cloudaccounts** toont zijn status en biedt **Aanmelden** of **Opnieuw verbinden** direct in zijn kop. Elke klik start bovendien meteen een nieuwe sync-poging.

### Waarom ontbreekt provider X (Proton, Tuta, iCloud Drive …)?

Plainva verbindt elke provider die een open interface biedt (IMAP, CalDAV, WebDAV, S3 of een gedocumenteerde API). Sommige diensten bieden simpelweg geen toegang voor andere apps — dat is geen keuze van Plainva: **Proton Mail** is end-to-end versleuteld en spreekt alleen IMAP via de lokaal draaiende, betaalde Proton Mail Bridge (daarvoor bestaat een voorinstelling); Proton Calendar en Proton Drive hebben geen bruikbare interface. **Tuta** biedt bewust geen IMAP en geen CalDAV aan. **iCloud Drive** heeft geen interface voor apps van derden (iCloud **Mail** en **Agenda** werken daarentegen wel via de Apple-tegel). **Baidu Netdisk/TeraBox** en **NAVER MYBOX** hebben hun interfaces voor onafhankelijke ontwikkelaars gesloten of uitgeschakeld. Mis je een provider met een open interface, laat het ons dan weten op GitHub.

## App

### Wat doet F5, en waar is het rechtsklikmenu van de browser?

Plainva is een desktop-app, geen webpagina. Daarom herlaadt `F5` (en Ctrl+R) het venster niet — dat zou je open tabbladen en niet-opgeslagen wijzigingen weggooien. In plaats daarvan **leest de toets de vault opnieuw in**: Plainva brengt de index in overeenstemming met de map en haalt bij online vaults ook de cloudbestanden op. Het ingebouwde rechtsklikmenu van de WebView blijft verborgen; rechtsklikken op geselecteerde tekst biedt nog steeds **Kopiëren**, en de bestandsboom, tabbladen en tabellen behouden hun eigen rechtsklikmenu's.

### Waarom zie ik extern aangemaakte bestanden niet meteen?

Normaal gesproken merkt Plainva vanzelf wanneer een ander programma iets wijzigt in je vault-map. Lukt dat niet — bijvoorbeeld op netwerkschijven, in cloudmappen, of wanneer het bestand van een andere computer kwam — gebruik dan **Vault opnieuw inlezen**:

* `F5`, of de ronde pijl in de header van de bestandsboom,
* **Deze map opnieuw inlezen** in het rechtsklikmenu van een map (sneller bij zeer grote vaults),
* de opdracht **Vault opnieuw inlezen** in het opdrachtenpalet (`Ctrl/Cmd+P`).

Plainva toont vervolgens een kort rapport: hoeveel bestanden nieuw, gewijzigd of verwijderd waren — en **welke items zijn overgeslagen**. Een overgeslagen map is de meest voorkomende reden dat een bestand nooit "aankomt": Plainva kon de map niet lezen (ontbrekende rechten, losgekoppelde netwerkschijf) of de map verwijst in een kring naar zichzelf. Bij online vaults meldt het rapport bovendien dat een volledige cloudsynchronisatie is aangevraagd.

Daarnaast gelijkt Plainva automatisch af zodra je vanuit een ander programma terugkeert naar het venster (maximaal elke 30 seconden; de cloud maximaal elke 5 minuten). Blijft een bestand ook dan onzichtbaar, gebruik dan **Index volledig opnieuw opbouwen** onder Instellingen → Vault → Onderhoud.

### Zoeken, tags of databases missen een deel van mijn vault

Bij het inlezen volgt Plainva links zoals het systeem dat doet: een link naar een map wordt gelezen als die map, een link naar een bestand als dat bestand — op de desktop en in een map die je op de iPhone hebt gekozen. Wat het niet kan lezen, laat het weg en noemt het: een link naar een plek die op dit apparaat niet bestaat (bijvoorbeeld een map die alleen op een andere computer staat en hier als link is aangekomen) of een map zonder toegang. Een melding noemt ze één keer — **ontbreekt in de zoekindex** — en de rest van de vault wordt zoals gewoonlijk geïndexeerd. Niets onder zo'n item geldt als verwijderd, niet voor de index en niet voor de synchronisatie van een versleutelde workspace.

Kan de index helemaal niet worden bijgewerkt, dan zegt de melding waarom (**De zoekindex kon niet worden bijgewerkt: …**); de vault blijft open met wat de index al bevat, en bij het volgende inlezen probeert Plainva het opnieuw. Op de telefoon wordt ook een zoekindex genoemd die niet kan worden geopend: zoeken, tags, databases, de synchronisatie en de kalender blijven dan uit tot Plainva hem kan openen. Intussen kun je notities lezen, schrijven en aanmaken, en ze bereiken de synchronisatie bij de volgende start die de index opent; in een vault die synchroniseert blijven verwijderen, hernoemen, verplaatsen en nieuwe mappen tot dan uit, en de strook bovenaan meldt het.

Is de indexdatabase zelf beschadigd, dan opent de vault niet; het startscherm zegt dat en biedt **Index opnieuw opbouwen** aan (op de telefoon in de strook bovenaan). Plainva vraagt eerst, zet het beschadigde bestand dan opzij en bouwt de index opnieuw op. Er wordt geen notitie verwijderd, maar Plainva vergeet hoe ver de synchronisatie was: waar een notitie op dit apparaat en op de server verschilt, staat daarna de versie van de server in de notitie en die van jou ernaast als conflictkopie. Verwijderde notities kunnen terugkomen, ook notities die je op een ander apparaat hebt verwijderd, zolang ze hier nog staan; een hernoemde notitie kan dubbel verschijnen. Plainva herstelt agenda- en takenaccounts uit de instellingensynchronisatie; accounts die daar ontbreken, verbind je opnieuw. Taken die je bewust niet had overgenomen, kunnen daarna weer als notities verschijnen. Het beschadigde bestand blijft naast het nieuwe staan, met `.broken-` en de datum in de naam: in de app-datamap van Plainva of, waar de index in de map `.plainva` van de vault staat, daar. Plainva bewaart de twee nieuwste, opent ze nooit meer en verwijdert ze wanneer je de vault op dit apparaat vergeet. Is alleen de volledige-tekstindex beschadigd, dan opent de vault toch: zoeken zegt dat in één zin, en Plainva bouwt bij de volgende keer openen alleen die index opnieuw op; na de volgende doorloop vindt zoeken weer alles. Mislukt ook dat, dan biedt zoeken **Index opnieuw opbouwen** aan, behalve in een versleutelde werkruimte. Zolang de index niet opnieuw is opgebouwd, komen wijzigingen in notities er niet in aan: links, tags, databases en taken blijven zoals ze waren. In een versleutelde workspace bouwt Plainva de database niet opnieuw op, omdat er wijzigingen in staan die je andere apparaten nog niet hebben bereikt; ook niet wanneer niet is vast te stellen of de vault er een is. Een database die alleen door een ander programma is vergrendeld, een volle schijf of ontbrekende rechten worden in woorden genoemd, met wat je kunt doen.

Verwijder of herstel het item dat de melding noemt en kies daarna **Vault opnieuw inlezen** (op de telefoon: trek een lijst omlaag).

### Ik heb een bestand buiten Plainva verplaatst

Plainva volgt het. De bestandsboom toont het bestand op de nieuwe plek, ook als je het in de Finder, de Verkenner of een ander programma hebt verplaatst. Staat de notitie open — of open je haar nog op de oude plek, bijvoorbeeld via een bladwijzer —, dan zoekt Plainva haar: heeft precies één bestand elders dezelfde inhoud en hetzelfde wijzigingstijdstip, dan volgt het tabblad dat bestand, noemt een korte melding de nieuwe map, en verhuizen bladwijzers, plekken op het prikbord en opmerkingen bij de notitie mee. Niet-opgeslagen wijzigingen gaan mee naar de nieuwe plek. Is dat niet eenduidig, bijvoorbeeld omdat dezelfde inhoud op meerdere plekken staat, dan vraagt **Verplaatst?** welke het is en kies je het juiste bestand. Vindt Plainva er geen, dan blijft het tabblad bij **Dit bestand bestaat niet meer** en ruimt Plainva de verouderde indexvermelding vanzelf op. Had je niet-opgeslagen wijzigingen, dan blijven ze bewaard, en **Hier opnieuw opslaan** zet het bestand terug op de oude plek, zolang daar intussen geen ander bestand ligt. Uit zichzelf schrijft Plainva daar nooit. Heeft intussen een ander bestand de naam, dan zegt de kaart **Een ander bestand heeft nu deze naam**, en **Het andere bestand openen** opent het; Plainva bewaart je wijzigingen eerst als concept. Is het bestand in Plainva zelf verwijderd, bijvoorbeeld in een ander venster, dan staat er **Dit bestand is verwijderd**. Zolang de zoektocht nog de hele vault doorloopt, staat **Zoekt nog elders in de vault…** erbij.

Hetzelfde geldt voor een geopend tabblad met een database (`.base`) of een afbeelding, en op de telefoon voor het database- en het afbeeldingsscherm: ze volgen het verplaatste bestand, vragen **Verplaatst?** of tonen **Dit bestand bestaat niet meer**. Een wijziging aan een database waarvan het bestand op dat moment ontbrak, gaat mee naar de nieuwe plek; vindt Plainva het bestand niet, dan blijft de wijziging bewaard tot je **Hier opnieuw opslaan** kiest. Onvoltooide bewerkingen van een afbeelding gaan mee naar het tabblad op de nieuwe plek en worden pas geschreven als je **Opslaan** kiest. Pdf's en andere bestanden die Plainva aan het systeemprogramma doorgeeft, hebben geen tabblad.

Op de telefoon houdt niets de map in de gaten terwijl je werkt. In plaats daarvan leest Plainva de vault opnieuw in zodra je **terugkeert naar de app** (hoogstens één keer per minuut) en zodra je een lijst **omlaag trekt** — voor elke vault, ook de vault in de app zelf, die de Bestanden-app op iOS toont. Een verplaatste notitie volgt daar haar bestand op dezelfde manier, ook een die openstaat; vindt Plainva haar niet, dan verschijnt **Deze notitie is niet gevonden.**

Systeembestanden slaat Plainva over: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (mapsymbolen), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (beide in de hoofdmap van een schijf onder Windows) en de AppleDouble-bestanden die macOS op netwerkschijven en USB-sticks naast elk bestand legt (`._Notitie.md`). Ze verschijnen niet in de bestandsboom en worden niet geüpload of gedownload. Een kopie die een eerdere versie al naar de cloud heeft geüpload, blijft daar onaangeroerd. Een eigen notitie waarvan de naam toevallig met `._` begint, blijft zichtbaar — Plainva herkent AppleDouble-bestanden aan hun inhoud, niet aan hun naam.

### Waarom zie ik geen animaties?

Plainva respecteert de systeeminstelling "beweging verminderen". Als overgangen en effecten ontbreken (knoppen, menu's en markeringen bewegen niet), staan animaties uit in je besturingssysteem. Onder **Windows**: Instellingen → Toegankelijkheid → Visuele effecten → zet **Animatie-effecten** aan. Onder **macOS**: Systeeminstellingen → Toegankelijkheid → Beeldscherm → zet **Beweging verminderen** uit. Wil je ze in Plainva toch zien, zet dan **Animaties** op **Aan** onder **Instellingen → App → Uiterlijk** (op de telefoon **Instellingen → Uiterlijk**); **Uit** doet het omgekeerde en haalt ze alleen in Plainva weg.

### Hoe verander ik de taal?

**Instellingen → App → Uiterlijk → Taal**; op de telefoon **Instellingen → Uiterlijk → Taal**. Plainva spreekt tien talen: Engels, Duits, Spaans, Frans, Italiaans, Japans, Nederlands, Pools, Portugees (Brazilië) en vereenvoudigd Chinees.

### Waarom toont Plainva 2:05 PM in plaats van 14:05 (of andersom)?

Tijden volgen je apparaat: staat je computer of telefoon op de 24-uursklok, dan toont Plainva in elke taal 14:05; bij 12 uur 2:05 p.m. Namen van dagen en maanden en de volgorde van een datum volgen de taal van de app. Wijzig de klok in de datum- en tijdinstellingen van je systeem; Plainva neemt hem over zodra je terugkeert naar de app; op Linux volgt Plainva de regio van je tijdnotatie (`LC_TIME`) en ziet een wijziging na je volgende aanmelding — de 24-uursschakelaar van de paneelklok van de desktop wordt niet gelezen. Wat in je notities wordt geschreven (`HH:mm` in journaalitems en vervaldatums) blijft in 24-uursnotatie.

### "Controleren op updates" vindt niets

Zolang er nog geen openbare releases zijn, meldt de update-check: "Er zijn nog geen openbare updates (releases) beschikbaar." Dat is geen fout.

### "Plainva heeft de update geweigerd"

Voordat er iets wordt geïnstalleerd, controleert Plainva of de download is ondertekend met de sleutel van het Plainva-project, en wel voor precies de aangeboden versie. Mislukt die controle, dan wordt de update geweigerd: er wordt niets geïnstalleerd en je versie blijft gewoon draaien. Komt de weigering steeds terug, dan is de download onderweg veranderd; meld dat als issue.

### "De sleutelhanger kon niet worden gelezen."

Plainva kon je opgeslagen toegang niet uit de sleutelhanger van het besturingssysteem lezen. In deze situatie schrijft Plainva niets in je **Opgeslagen toegang** en verwijdert er niets uit: alles blijft waar het is. Je notities blijven leesbaar en bewerkbaar. Sync, agenda en mail staan stil tot de sleutelhanger antwoordt, en een versleutelde workspace waarvan de sleutel in de sleutelhanger ligt, gaat niet open. Ontgrendel de sleutelhanger of start de dienst ervan (status: **Instellingen → App → Over & diagnose → OS-sleutelhanger**); zodra hij antwoordt, gaat Plainva zonder herstart verder. Een apparaat dat zijn toegang tot nu toe in de sleutelhanger bewaarde, heeft hem nog steeds nodig: antwoordt de sleutelhanger helemaal niet meer, bijvoorbeeld omdat zijn dienst in deze sessie ontbreekt, dan is er op dit moment geen manier om zonder de sleutelhanger verder te werken. Een apparaat dat vanaf het begin zonder sleutelhanger draaide, heeft hier geen last van.

### Zijn er verborgen functies?

Starfleet becommentarieert geruchten in principe niet. Maar het schijnt dat het logo in de titelbalk reageert op aanhoudend kloppen — en wie vervolgens de juiste woorden kent, ziet Plainva daarna in een heel nieuw licht. Sommigen zeggen: in vieren.

### Een deel van het venster zegt ‘Dit gedeelte kan niet worden weergegeven’

Een gedeelte kon niet worden getekend: een tabblad, een sectie van de zijbalk, een databaseweergave, een e-mail, een instellingenpagina, een dialoogvenster of op de telefoon een scherm of een blad. Alleen dat gedeelte wordt vervangen; al het andere blijft werken, en een open notitie houdt haar tekst. **Dit gedeelte opnieuw laden** tekent het gedeelte opnieuw. Mislukt het een tweede keer, dan zegt de melding dat en blijft ze staan: sluit het tabblad (**Tabblad sluiten**) of tik op de telefoon op **Terug**, en herstart Plainva als het opnieuw gebeurt. De fout staat onder **Over & diagnose**; de diagnose-export daar bevat geen notitie-inhoud en helpt bij een foutmelding.

### Waarom duurt het sluiten van een vault soms even?

Als je een vault sluit, wisselt, opnieuw laadt of verwijdert, wacht Plainva tot notities zijn opgeslagen en een lopende synchronisatiestap klaar is – met één termijn voor het hele sluiten. Duurt het langer dan 5 seconden, dan zegt een melding waarop Plainva wacht. Na 30 seconden gaat Plainva verder, en er gaat niets verloren: een opslag die nog niet klaar is, loopt op de achtergrond af, en de tekst staat ook in het concept; een synchronisatiestap die niet klaar werd, wordt gestopt, en de volgende synchronisatie haalt in wat ontbreekt. Een vault die nog wordt geopend wanneer je hem verwijdert, wordt gesloten en verwijderd zodra hij antwoordt. Open je dezelfde vault opnieuw terwijl hij nog wordt gesloten, dan zegt Plainva dat en opent hem zodra hij gesloten is en geen van zijn verzoeken nog bij de provider loopt – nooit twee keer tegelijk. Gebruikt een andere vault dezelfde synchronisatiemap, dan start de synchronisatie daarvan pas als deze vault gesloten is. Stappen die de synchronisatie stilzetten – bijvoorbeeld bij het instellen van een versleutelde workspace of het wijzigen van een wachtwoord – wachten ook hoogstens 30 seconden; daarna opent Plainva de vault opnieuw en maakt de stap daar af. Wordt de vault intussen gesloten of opnieuw geopend, of kan hij niet opnieuw worden geopend, dan zegt een stap aan de versleutelde workspace of de synchronisatiemap het als hij helemaal niet is uitgevoerd of niet is afgerond; een nieuw wachtwoord of een nieuwe aanmelding wordt daardoor niet tegengehouden. Hangt een synchronisatie al 15 minuten, dan toont de statusregel dat; Plainva start hem opnieuw zodra de lopende stap klaar is, en de app opnieuw starten beëindigt hem meteen.

## Zie ook

- [Sync instellen](Sync_Setup.md) en [Sync-compatibiliteit](Sync_Compatibility.md)
- [OKF](OKF.md) — conversie, index.md, systeemvelden
