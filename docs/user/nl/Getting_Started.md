# Aan de slag

Laatst bijgewerkt: 2026-12-31

Deze pagina brengt je van de installatie naar je eerste echte werk: een vault openen of aanmaken, de interface leren kennen en de drie editormodi begrijpen.

**Communitypakket voor Arch Linux:** [plainva in de AUR](https://aur.archlinux.org/packages/plainva) wordt onafhankelijk onderhouden. Bekijk de PKGBUILD vóór het bouwen; Plainva controleert deze communitybuilds niet. De toepassing blijft gelicentieerd onder AGPL-3.0-only.

## Systeemvereisten

Plainva tekent zijn venster met de webengine van het systeem — de engine, niet de processor, bepaalt de ondergrens:

- **Windows** 10 of nieuwer met de WebView2-runtime (Windows 11 heeft die al; op 10 installeert het installatieprogramma hem)
- **macOS 13.3 (Ventura)** of nieuwer, Apple Silicon of Intel
- **Linux** met WebKitGTK 2.40 of nieuwer (controleer met `pkg-config --modversion webkit2gtk-4.1`)

De ondergrens van de engine is **Safari 16.4**, en op macOS bepaalt de systeemversie die grens: een app tekent zijn venster met de systeem-WebView, en die komt mee met macOS-updates, niet met Safari. Op een Mac die Apple niet meer bijwerkt, kan Safari daardoor veel nieuwer zijn dan de engine die elke andere app krijgt — Monterey blijft steken bij Safari 15.6.1, hoe actueel zijn Safari ook is. Ventura bereikte 16.4 bij 13.3, en daar ligt de ondergrens; een nieuwere Safari installeren verplaatst hem niet.

Op een systeem daaronder zegt Plainva dat bij het starten, in plaats van een leeg venster te openen.

**Linux: welk bestand je moet kiezen.** Op Fedora, openSUSE en andere RPM-gebaseerde distributies installeer je het `.rpm`-bestand, op Debian en Ubuntu het `.deb`-bestand — beide gebruiken de WebKitGTK-, Mesa- en Wayland-bibliotheken van je systeem. Het `.AppImage`-bestand is de terugvaloptie voor distributies zonder pakket: het bevat eigen kopieën van een aantal bibliotheken, en op een heel nieuw systeem (Mesa 25 of nieuwer) kunnen die botsen met de grafische stack van het systeem. AppImages die na 0.8.0 zijn gebouwd, omzeilen dit bij het opstarten; blijft een venster toch leeg, start het dan vanuit een terminal en lees de melding — `EGL_BAD_PARAMETER` wijst precies hierop, en het `.rpm`- of `.deb`-bestand is de weg eromheen. Een leeg venster op een NVIDIA-kaart is een andere zaak: probeer `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (een WebKitGTK-instelling, zie [Tauri's notities over Linux-graphics](https://v2.tauri.app/develop/debug/linux-graphics/)).

## Wat is een vault?

Een vault is een gewone map op je computer met daarin je Markdown-notities. Plainva voegt een verborgen submap `.plainva/` toe voor de zoekindex en instellingen — je notities zelf blijven onaangetaste `.md`-bestanden. Je kunt meerdere vaults hebben (bijv. "Privé" en "Werk") en ertussen wisselen.

## Een vault openen of aanmaken

Bij de **allereerste** start — voordat je ooit een vault hebt geopend — toont Plainva eenmalig **Welkom bij Plainva**. De hoofdactie is **Proberen met de tour**: één klik maakt de vault van de Plainva-tour aan in een nieuwe map in je Documenten en opent hem; de kaart **Tour-vault** noemt die map vooraf. Is die naam al bezet, dan komt de tour in een map ernaast, en een melding noemt die. Daarnaast opent **Bestaande map openen** een map waarin al notities staan, bijvoorbeeld een Obsidian-vault. Daaronder leiden **Nieuwe lege vault** en **Importeren uit Notion, Evernote, Obsidian …** naar de andere twee wegen. Kan de tour daar niet worden aangemaakt – bijvoorbeeld omdat macOS geen toegang tot je Documenten toestaat –, dan zegt het welkom dat en biedt het **Andere plek kiezen**. Daaronder vertellen plainva.com en de **Handleiding** meer. Met **Later** of de ✕ sluit je het welkom en kom je op het gewone welkomstscherm; het komt niet terug, tenzij je het opnieuw aanvraagt onder **Instellingen → Opstarten en gedrag → Welkomstscherm**. Zolang een vault nog leeg is, toont het lege editorvlak precies één uitnodiging: **Schrijf je eerste notitie**, met de knop **Nieuwe notitie**. Is een vault die met de cloud synchroniseert hier nog leeg, dan staat daar, tot de eerste synchronisatie na het openen klaar is, in plaats daarvan **Je vault wordt geladen**. Mislukt die synchronisatie, dan toont de vault wat erin staat en zegt de synchronisatiestatus waarom; de melding komt pas terug als je de vault opnieuw opent. Mislukt het aanmaken van de tour, dan haalt Plainva weg wat het schreef en wat er nog zo staat; een bestand dat intussen is gewijzigd, blijft staan. Een nieuwe poging maakt de tour volledig aan – in dezelfde map, ook als niet alles kon worden verwijderd, en in een map ernaast als daar een bestand is gewijzigd.

Na een update laat dezelfde plek zien wat er is veranderd: de belangrijkste wijziging van die release met een eigen kop, en de rest als telkens één regel. Dit verschijnt eenmaal per release — je kunt het op elk moment opnieuw oproepen onder **Instellingen → Opstarten en gedrag → Toon de hoogtepunten van de release opnieuw**.

Bij het opstarten begroet het welkomstscherm je:

- **Vault openen** — Plainva vraagt eerst **"Waar staat je vault?"**: **Lokale map** opent een bestaande map met Markdown-bestanden op deze computer (ook Obsidian-vaults werken direct); **Online vault** synchroniseert een bestaande vault uit de cloud naar een lokale map — bij elke provider via dezelfde assistent als onder **Cloudaccounts**: provider-tegel met zoekfunctie kiezen, **Aanmelden**, de map in de cloud kiezen (**Map kiezen…**) en ten slotte **Lokale map kiezen en openen**; zie [Sync instellen](Sync_Setup.md).
- **Nieuwe vault** — de eerste vraag is **"Waar moet je vault komen te staan?"** (**Op deze computer** of **Bij een onlinedienst**), daarna kies je de startstructuur: begin leeg of met een voorbereide mappenstructuur; beide zijn altijd aan te passen. De **Lege vault** bevat alleen een `index.md`-overzicht. Als sjablonen zijn beschikbaar: **Plainva-tour**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** en **Project** — elk maakt mappen, een welkomstnotitie met korte handleiding en automatisch bijgehouden `index.md`-overzichten in het [OKF-formaat](OKF.md) aan (map- en bestandsnamen volgen de app-taal). De **Plainva-tour** is de aanbevolen plek om te beginnen: deze vult tien mappen en zeven databases met voorbeelden, zodat je elke weergave één keer in actie ziet — Prikbord, Kalender, Galerij, Bord, Tijdlijn, Tabel en de Boomstructuur-weergave met subitems — plus notitiesjablonen, mapregels en een Markdown-spiekbriefje. Niets daarin is kostbaar: verwijder wat je niet nodig hebt en hernoem de rest. Het **Journal**-sjabloon stelt bovendien meteen de dagelijkse-notities-instellingen van de vault in. De sjablonen **Plainva-tour**, **PARA**, **GTD**, **Zettelkasten**, **Journal** en **Project** leveren ook kant-en-klaar gekoppelde [databases](Databases_Base.md) mee met bijpassende notitiesjablonen — bijvoorbeeld projecten met een statusbord en een gebiedslink, of taken die naar hun project verwijzen. Het sjabloon **Project** laat de projectgereedschappen in actie zien: vier gekoppelde databases, een kolom die de open taken van een project telt, een kolomvoet die de geplande inspanning optelt, afhankelijkheden tussen taken en mijlpalen die op de tijdlijn als een ruit verschijnen. Bij het online pad volgt na het sjabloon dezelfde assistent: kies de provider, meld je aan, kies de map in de cloud of maak er via **Nieuwe map** een nieuwe aan, kies de lokale map — de gekozen structuur wordt in de lokale map aangemaakt en bij de eerste synchronisatie naar de cloud geüpload.

Onder **Recente vaults** vind je alles wat je al eerder hebt geopend. Met **Uit lijst verwijderen** verdwijnt een item alleen uit Plainva — de bestanden blijven op schijf staan. De optie **Laatste vault automatisch openen bij het starten** slaat het welkomstscherm voortaan over. Bij het verwijderen vraagt Plainva of daarnaast alle app-gegevens van de vault vergeten moeten worden (zoekindex, instellingen, vensterindeling, inloggegevens voor synchronisatie, agenda en postvakken; automatische ZIP-back-ups alleen via het extra selectievakje) — je vault-map blijft in elk geval onaangetast.

## Plainva Tour · Overzicht

Begin met een kleine oefening of open meteen een database. De eerste vijf stappen tonen dagelijks gebruik; de rest is optioneel. Reken op ongeveer 10–15 minuten voor een eerste indruk en neem de tijd om dingen te proberen. Alle voorbeelden zijn verzonnen en aanpasbaar.

**Openen:** `Rondleiding/01 Schrijven en verbinden.md`

1. Schrijven en verbinden
2. Van notitie naar taak
3. Een project plannen
4. Vinden en ordenen
5. Een dag vormgeven
6. Een notitie bespreken
7. Versies vergelijken
8. Ontdekken wat helpt
9. Accounts, apparaten en import
10. Delen en automatiseren

Het verzonnen pakket bevat precies twee notities met tag tour-import en geen verwijderde notities. Het rapport hoort twee geïmporteerde notities te tonen. Verwijder alleen die nieuwe submap om terug te draaien.

Versleutelde werkruimten en delen zijn experimenteel en vragen identiteiten, sleutels en een verbonden dienst. Verken rollen, uitnodigingen en publicaties met afzonderlijke demogegevens. Scripts en automatiseringen vragen bewuste inrichting en rechten. Het sjabloon start geen scripts, benadert geen diensten en doet geen toegang voor.

Gegevensversie: 2026-09-11. De datums horen bij de aanmaak van deze Vault. Sjabloonupdates gelden alleen voor toekomstige nieuwe Vaults; deze wordt nooit door een sjabloon gewijzigd of aangevuld.

Kies een nieuwe, lege lokale map en bij online aanmaken een lege cloudmap. Bestaande Vaults openen zonder een sjabloon toe te passen. Bestanden verwijderen of van apparaat wisselen maakt ze nooit geschikt voor een sjabloonupdate.

## De interface

- **Linkerzijbalk** — drie weergaven: **Bestanden** (de bestandsboom), **Tags** (alle `#tags` in de vault) en **Databases** (elke `.base` in de vault, gegroepeerd per map — klik om te openen); **Onlangs geopend** en **Bladwijzers** zijn secties boven de weergavewisselaar, dus blijven ze zichtbaar in alle drie de weergaven. Helemaal bovenaan staat het zoekveld, met ernaast een **+** voor Nieuwe notitie, Nieuwe map, Nieuwe base en Dagnotitie. De placeholdertekst van het zoekveld laat zien waarnaar wordt gezocht, en de tabbladen tonen hun naam zolang het paneel breed genoeg is — naarmate het smaller wordt, behoudt eerst alleen het actieve tabblad zijn naam, en blijven daarna alleen de iconen over. Onderaan: vault-wisselaar, **Dagnotitie** en **Instellingen**. De dubbele-pijl-knop naast de drie weergaven vouwt alle mappen in één keer in of uit, en **Tonen in bestandsboom** in het ⋮-menu van de editor toont de geopende notitie direct in de boom. In de weergave **Bestanden** toont een header de naam en het icoon van de huidige vault.
- **Sorteren** — de knop naast het zoekveld ordent de bestandsboom op **Titel**, **Laatst gewijzigd** of **Aangemaakt**; dezelfde keuze nog eens keert de richting om. Submappen en de `index.md` van een map blijven altijd vooraan; de keuze wordt op dit apparaat onthouden. Zolang er een zoekopdracht actief is, sorteert dezelfde knop de treffers: **Relevantie**, **Laatst gewijzigd**, **Titel** of **Pad**.
- **Titelbalk** — je geopende tabbladen. Tabbladen kun je verslepen om te herordenen en tussen editorpanelen te verplaatsen.
- **Editorgebied** — hier lees en schrijf je. Via het tabbladmenu (**Rechts splitsen** / **Onder splitsen**) of de sneltoetsen `Ctrl+Alt+V` / `Ctrl+Alt+S` splits je de editor in twee panelen, bijv. een notitie naast een database.
- **Extra vensters** — een notitie in een eigen venster toont rechts dezelfde contextzijbalk (overzicht, graaf, databases, backlinks, eigenschappen; de kalender blijft bij het hoofdvenster), in- en uitklapbaar via de titelbalk. Het **⋮**-menu van de editor doet daar hetzelfde als in het hoofdvenster: **Versiegeschiedenis…** en de conflictoplossing openen in het venster van de notitie, **Tonen in bestandsboom** haalt het venster met de bestandsboom naar voren en markeert het bestand, en rechtsklikken op een tabblad biedt hetzelfde tabbladmenu (zonder **In nieuw venster openen** — het tabblad zit al in een venster).
- **Rechterzijbalk** — zeven secties, herordenbaar door slepen: **Kalender** (dagelijkse notities), **Journaal** (de journaalregels van de dag), **Structuur** (koppen van de actieve notitie), **Graaf** (de omgeving van de notitie), **Databases** (de databases waartoe de notitie behoort), **Backlinks** (wie hierheen linkt) en **Eigenschappen** (de frontmatter van de notitie). Onder **Instellingen → Vault → Balken en gebieden** toon, verberg en orden je ze.
- **Statusbalk** — woord-/tekenaantal, sync-status (Lokaal/Online/Offline) en opslagstatus (**Opslaan...** / **Opgeslagen**). Mislukt het opslaan, dan staat er **Niet opgeslagen — wordt opnieuw geprobeerd** en probeert Plainva het na een seconde zelf opnieuw, daarna met groeiende tussenpozen tot hooguit 30 seconden; typen of `Ctrl+S` probeert het meteen. Lukt het na zo'n vijf minuten niet, dan stopt Plainva, toont **Opslaan mislukt!** en de reden als je erop wijst; de volgende poging komt als je typt, opslaat of terugkeert naar het venster. Na een conflict, of bij een bestand dat weg is of geen tekst meer is, staat er meteen **Opslaan mislukt!** en wacht Plainva op jou. Je tekst blijft de hele tijd in de editor. Ga je naar een andere notitie of sluit je het tabblad terwijl het opslaan blijft mislukken, dan blijft Plainva het op de achtergrond volgens dezelfde regel proberen, tot het lukt, je de notitie weer opent of de vault sluit; de tekst blijft al die tijd in het conceptjournaal. De telefoon probeert het op dezelfde manier opnieuw, en nog eens als je terugkeert naar de app.
- **Lege lijsten** — een lijst zonder inhoud zegt wat ze verwacht en biedt de eerste stap aan: de bestandsboom, de databases, de graaf, de mail, de taken.

## De drie editormodi

Wissel van modus rechtsboven in de editor:

| Modus | Waarvoor |
|---|---|
| **Leesmodus** | Volledig gerenderde weergave om te lezen en navigeren. Links openen rechtstreeks in Plainva. |
| **Live-voorbeeld** | De standaard om te schrijven: Markdown wordt gerenderd terwijl je typt; opmaaktekens verschijnen alleen waar je aan het werk bent. |
| **Markdown-bron** | Alle Markdown-tekens blijven zichtbaar, met regelnummers. Koppen, vet, cursief en links blijven opgemaakt; tabellen, formules, diagrammen en tags blijven zoals ze geschreven zijn. Voor volledige controle. |

In welke modus notities openen, bepaal je zelf: kies de **Standaardweergave** onder **Instellingen → App → Editor en notities** (lezen, live of bron). Wisselen van modus in de editor geldt per bestand voor de huidige sessie. Een notitie die je net hebt gemaakt, opent altijd om in te schrijven — staat de standaard op **Leesmodus**, dan opent ze in **Live-voorbeeld**.

Je kunt ook wisselen tussen **Leesbare breedte** en **Volledige breedte**.

## Basisprincipes van de bestandsboom

- **Aanmaken:** rechtsklik op een map → **Nieuwe notitie hier**, **Nieuwe map** of **Nieuwe database (.base)**. De grote **Nieuw**-knop maakt aan in de op dat moment geselecteerde map (of de bovenliggende map van een geselecteerd bestand).
- **Selecteren:** klik selecteert, `Ctrl`+klik voegt individueel toe/verwijdert, `Shift`+klik selecteert een bereik, middelklik opent in een nieuw tabblad.
- **Contextmenu:** bevat onder meer **Hernoemen** (werkt links vault-breed bij), **Dupliceren**, **In split openen (rechts)** / **In split openen (onder)**, **Bladwijzer toevoegen**, **Pad kopiëren**, **Tonen in bestandsbeheer**, **Verwijderen**.
- **Verplaatsen naar…** in het contextmenu verplaatst een notitie, een map of de hele meervoudige selectie naar een map naar keuze — dezelfde weg als slepen, alleen zonder slepen: open tabbladen, prikbordverwijzingen en de index gaan mee. Niet-opgeslagen tekst in een notitie die wordt verplaatst of hernoemd, wordt eerst opgeslagen; lukt dat niet, dan verplaatst er niets, zegt Plainva waarom en blijft je tekst open. Is het verplaatsen zelf gelukt maar een latere stap niet, dan zegt de melding dat het item op zijn nieuwe plek staat en wat er misging.
- **Dezelfde acties in de secties boven de boom:** rechtsklikken op een item in **Onlangs geopend** of **Bladwijzers** opent hetzelfde menu — zonder de mapvermeldingen, met wel **Uit de lijst verwijderen** erbij (dat haalt alleen het item uit de lijst, nooit het bestand). Hernoemen verloopt daar via een dialoogvenster in plaats van een invoerveld in de rij. Ook de agenda- en takenweergave kunnen in **Onlangs geopend** staan; ze kunnen worden geopend en uit de lijst verwijderd, maar niet hernoemd of verwijderd — het zijn weergaven, geen bestanden.
- **Meervoudige selectie:** verwijderen vraagt één keer bevestiging voor alle items, dupliceren en verplaatsen door slepen werken op de hele selectie. Verwijderde items belanden in de prullenbak van het besturingssysteem.
- Nieuwe notities beginnen automatisch met een `# Kop` afgeleid van de bestandsnaam.
- De eigen `index.md` van een map (het overzicht ervan) sorteert in de boom naar de **bovenkant** van die map, boven de submappen en bestanden — niet alfabetisch tussen de overige notities.
- **Opnieuw inlezen:** de ronde pijl in de header van de boom (of **F5**) leest de vault opnieuw in — Plainva brengt de index in overeenstemming met de map en haalt bij online vaults ook de cloudbestanden op. Een kort rapport toont vervolgens wat nieuw, gewijzigd, verwijderd of overgeslagen was. Voor één map is er **Deze map opnieuw inlezen** in het rechtsklikmenu.

## Dagelijkse notities

De knop **Dagnotitie** in de actiebalk links opent of maakt de notitie van vandaag. Stel de basismap, het datumformaat en een optioneel sjabloon in onder **Instellingen → Vault → Dagnotities en journaal** (met **Map kiezen…** naast het veld kies je de map direct in de vault).

Het datumformaat gebruikt dezelfde tokens als Obsidian: `YYYY` jaar, `MM` maand, `DD` dag, `dddd` naam van de weekdag — `YYYY-MM-DD dddd` geeft `2026-07-29 Wednesday`. Tekst die onveranderd moet blijven hoort tussen vierkante haken: `[Dagboek] YYYY-MM-DD`. Maand- en dagnamen zijn altijd Engels, zodat het wisselen van de app-taal je bestaande dagelijkse notities nooit onvindbaar maakt.

De **Kalender** rechts is een dagoverzicht: een **klik** op een datum opent het [agenda-tabblad](Calendar_and_Tasks.md) op die dag — zonder agenda-account de dagnotitie van die dag, omdat de agenda anders alleen kan zeggen dat er geen is gekoppeld; een **rechtsklik** opent een menu dat de dag bovenaan noemt en **Agenda openen**, **Dagnotitie** en de afspraken en taken met vervaldatum van die dag aanbiedt. Dagen met een dagnotitie staan vet met een subtiele ring, dagen met afspraken dragen kleurpunten per agenda. De knop **Vandaag** brengt je terug naar de huidige maand; een klik op het maandlabel opent een snelkeuze voor maand en jaar. Daar schakel je ook **Weeknummers tonen** in om een ISO-weekkolom toe te voegen — de instelling wordt onthouden en geldt voor elke agenda op dit apparaat (zie [Agenda](Calendar_and_Tasks.md)).

De snelste weg naar de notitie van vandaag is het **journaal**: `Ctrl+Shift+J` neemt één regel, zet er de tijd op en voegt hem toe onder de kop **Journal** van de dagnotitie van vandaag — zonder de notitie te openen. **Journaal openen** in de actiebalk toont de items van alle dagen als één stroom. Zie [Journaal](Journal.md).

## Instellingen

**Instellingen** (tandwielicoon onderaan de actiebalk uiterst links, of `Ctrl+,`) sluit je via de **X** rechtsboven, `Esc` of een klik buiten het venster. Wijzigingen worden direct en automatisch opgeslagen — alleen cloudtoegangsgegevens pas je bewust toe in de assistent van het gebied **Cloudaccounts** (zie [Sync instellen](Sync_Setup.md)). Instellingen bestaan uit twee delen; elk gebied in de linkerbalk opent zijn eigen pagina, waar de instellingen in benoemde groepskaarten staan:

- **App** — alles wat app-breed geldt, in vier gebieden, en ze gelden voor dit apparaat (een infoknop bij het onderdeel zegt dat één keer). **Uiterlijk**, in vijf groepen. **Ontwerp**: de **Thema**-kiezer als voorbeeldkaarten — naast **Petrol** (de standaard) krijg je **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Papier** (E-Ink-achtig, maximaal rustig), **Sepia** (warm papier), **Bos**, **Middernacht** (OLED-zwart), **Hoog contrast** en **Fosforgroen**/**Fosforamber** (retroterminal met subtiele scanlines); daarnaast de **Modus** (**Licht**/**Donker**/**Systeemstandaard**; thema's met één modus zoals **Middernacht** leggen de modus vast, de licht/donker-schakelaar in de titelbalk pauzeert dan). **Lettertypen**: drie velden — **Interface**, **Inhoud** en **Code** — plus de **Lettergrootte van inhoud**; elk veld biedt **Themastandaard**, serif, sans-serif, monospace of **Aangepast…** (het veld **Code** alleen monospace), en achter die eigen keuze staat een lijst waarin elk lettertype zichzelf laat zien en erbij zegt of dit apparaat het heeft; een lettertype dat niet geïnstalleerd is, kun je niet kiezen, en daaronder blijft een vrij tekstveld voor al het andere. Lettertypen worden per apparaat bewaard. **Taal & regio**: **Taal** en **Week begint op** — een uitzondering: het weekbegin hoort bij de geopende vault en reist mee naar je andere apparaten (een vault die er nog nooit een had, volgt de laatste keuze van dit apparaat). **Schermweergave**: **Dichtheid**, **Interfacezoom** en **Animaties**. **Links & tags**: hoe links eruitzien en **Tags kleuren**. **Editor en notities**, in drie groepen. **Weergave**: **Standaardweergave** en **Nieuwe notities in een nieuw tabblad openen** (een nieuwe notitie krijgt dan een eigen tabblad in plaats van de notitie in het actieve tabblad te vervangen). **Schrijven**: **Spellingcontrole** en **Vragen voordat lege links worden aangemaakt**. **Journaal**: **Toestaan een plaats aan journaalitems toe te voegen**. **Opstarten en gedrag**, in vier groepen. **Opstarten**: **Met het systeem starten**, **Laatste vault automatisch openen bij het starten** en **Vensterindeling herstellen**. **Achtergrond**: **Bij sluiten in het systeemvak doorlopen**. Daarna volgen **Globale snelle invoer** en **Meldingen** (compatibiliteitswaarschuwingen). Het hoofdvenster komt terug met de grootte, de plaats en de gemaximaliseerde stand die het had toen je het sloot; ligt die plaats op een scherm dat niet meer is aangesloten, dan opent het gecentreerd. **Over & diagnose**, in de groepen **Programma**, **Updates**, **Sleutelhanger** en **Diagnose**: versiedetails, de status van de **OS-sleutelhanger** met de **Opgeslagen toegang**, **Prestatiemetingen**, **Geheugen meten** (leest gegenereerde notities van toenemende grootte zoals de index ze leest en zet de grootste die dit apparaat kon lezen in de diagnose-export), **Diagnose exporteren…** (geen notitie-inhoud) en **Probleem melden**. Groep **Updates** (alleen op de desktop): Plainva controleert bij het opstarten stilletjes op nieuwe versies en toont een melding zodra er een gevonden wordt — een klik erop downloadt en installeert de update meteen (de melding blijft staan tot Plainva opnieuw opstart). Uitschakelbaar via **Bij het starten op updates controleren**. Heeft een pakketbeheerder Plainva geïnstalleerd en houdt die het bij (zoals het Nix-pakket), dan toont de groep in plaats daarvan **Bijgewerkt via Nix** en zoekt of installeert Plainva zelf geen updates. De sneltoetsen bereik je op elk moment via `F1` of **Sneltoetsen tonen** linksonder.
- **Vault** — de gekozen vault staat als kleine kaart in de balk (de actieve vault draagt een stip); bij meerdere vaults opent **Wisselen** daaronder een keuzelijst. Daaronder de gebieden per vault: **Cloudaccounts** is de ene plek voor elke cloudaanmelding — **Account verbinden…** kiest de provider (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV of een e-mailpostvak) en de diensten (**Bestanden**, **Agenda en taken**, **E-mail**) die dat account moet dragen. De dienstgebieden **Synchronisatie** (zie [Sync instellen](Sync_Setup.md)), **Agenda** (zie [Agenda & taken](Calendar_and_Tasks.md)) en **E-mail** (zie [E-mail vastleggen](Email_Capture.md)) verschijnen pas zodra een verbonden account die dienst draagt. Altijd aanwezig: **Notities en ordening** (**Mappen**: **Sjablonenmap**, **Inbox-map** en **Bijlagenmap**; **Sjablonen** met de koppelingen **map → sjabloon** en **notitietype → sjabloon**, die ook op de telefoon gelden; **Nieuwe notities**; **Databases** met de **Standaard takendatabase** en de uitbreidingen voor `.base`; **Opmerkingen**), **Dagnotities en journaal** (**Dagnotities** incl. hun **Sjabloon**, plus het **Journaal**), **Backup & versiegeschiedenis** (incl. verwijderde bestanden herstellen) en **Onderhoud** (**Vault-statistieken** eerst, daarna **Index opnieuw opbouwen** en **OKF-formaat** — zie [OKF](OKF.md)).

**Zoeken.** Bovenaan de linkerbalk staat het veld **Instellingen zoeken**. Het vindt losse instellingen, niet alleen pagina’s: elke treffer laat zien waar de instelling staat (pagina › groep), en een klik opent de pagina, scrolt naar de instelling en licht die even op; `Enter` opent de eerste treffer. Er wordt gezocht in de naam, in de regel eronder, in de tekst achter de ⓘ en in gangbare andere woorden — „donkere modus” vindt **Modus**. Hoort een instelling bij een pagina die nu ontbreekt omdat geen account haar dienst verzorgt, dan staat ze er met de melding **Verschijnt zodra een account deze dienst verzorgt.**, en een klik opent **Cloudaccounts**. Op de telefoon staat hetzelfde zoekveld boven de lijst met instellingengebieden. Het veld staat ook op het tweede niveau van **Beveiliging en delen**.

**Kluisdetails.** Onder de kaart van de kluis opent **Kluisdetails** haar eigen pagina, net als op de telefoon: **Naam wijzigen** geeft haar een naam in Plainva (alleen op dit apparaat; de map houdt haar eigen naam), **Kluis exporteren** schrijft haar als ZIP naar een bestand naar keuze, en onder **Gevaarlijke acties** laat **Kluis verwijderen** Plainva haar vergeten — zoekindex, instellingen en inloggegevens verdwijnen, de map met je notities blijft waar ze is.

## Tabbladen

- **Rechtsklik op een tabblad** voor het menu: **Vastzetten**, **Vernieuwen**, **In split openen (rechts)**, **Pad kopiëren**, **Tonen in bestandsbeheer** en de sluitgroep.
- **Vastzetten** houdt een tabblad op zijn plek: het verplaatst naar het begin van de balk, toont een pin in plaats van het sluitkruisje en overleeft elke **Andere sluiten** / **Links sluiten** / **Rechts sluiten** / **Alles sluiten**. Om het te sluiten, eerst **Losmaken**.
- **Vernieuwen** verwerpt de weergave en leest het bestand opnieuw van de schijf — handig wanneer een ander programma het heeft gewijzigd. Heeft het tabblad niet-opgeslagen wijzigingen, dan weigert Plainva te vernieuwen in plaats van je werk te overschrijven.
- **Veel tabbladen** scrollen niet meer opzij: tabbladen worden smaller naarmate er meer openstaan, tot er nog net een pictogram, een ingekorte titel en de sluitknop in passen. Wat dan niet meer past, wacht achter één knop die het aantal toont (**Nog 3 tabbladen**) — één klik toont de lijst. Het actieve tabblad blijft altijd in beeld, en Plainva sluit nooit uit zichzelf een tabblad.

## Meerdere vensters

Plainva hoeft niet in één venster te blijven. Wat je nu nodig hebt, kan naast je werk staan:

- **Rechtsklik op een tabblad → In nieuw venster openen.** Het tabblad verlaat dit venster en leeft verder in het nieuwe; er blijft geen kopie achter.
- **Rechtsklik in de actiebalk** op **Graaf**, **Taken**, **Agenda** of **E-mail** voor dezelfde keuze. Klik je de vermelding daarna nog eens aan, dan haalt Plainva dat venster naar voren in plaats van de weergave een tweede keer te openen.
- **Opdrachtenpalet → Communicatievenster openen** start een venster dat al gesplitst is: e-mail links, agenda rechts.
- **Opdrachtenpalet → Tweede venster openen** opent de hele interface opnieuw — zijbalken, actiebalk, tabbladen, statusbalk. Dat is de juiste keuze voor een tweede monitor.
- Tijdens het **opstellen van een bericht** zet het uitklapicoon het opstelvenster om in een eigen venster — met alles wat je al hebt getypt.

Een uitgeklapt venster is een volwaardige Plainva: het heeft **tabbladen**, kan worden **gesplitst** en slaat op via dezelfde keten als het hoofdvenster. Wat het bewust niet heeft, zijn de zijbalken en de actiebalk — het is bedoeld om één ding te tonen.

Een **tweede venster** heeft die wel — en het heeft zijn **eigen vault**. Het opent op de vault van het hoofdvenster; de vault-wisselaar linksonder verplaatst het naar een andere zonder het hoofdvenster mee te trekken. Instellingen, de importwizard en het **aanmaken** van een vault blijven bij het hoofdvenster — de knoppen staan er, en op één ervan klikken haalt het hoofdvenster naar voren en opent het **daar**. Alles wat met je werk te maken heeft, is in beide hetzelfde: bewerken, opslaan, zoeken en de synchronisatiestatus in de statusbalk. De breedte van de zijbalken en wat je hebt ingeklapt, horen bij elk venster apart.

**Een stuk inhoud staat altijd maar in ÉÉN venster open.** Open je een notitie die elders al zichtbaar is, dan komt dat venster naar voren. Dat is bewust: twee editors op hetzelfde bestand zijn de zekerste manier om werk kwijt te raken. Opstellen is de uitzondering — twee berichten tegelijk schrijven is heel gewoon.

De **pin** in de venstertitel houdt een venster op de voorgrond terwijl je in het andere werkt.

Bij de volgende start komt elke vault die een venster had terug, en de extra vensters ervan komen terug op hun plek. Wil je dat niet: **Instellingen → Opstarten en gedrag → Opstarten**. Een **niet-verzonden bericht** wordt nooit hersteld — wat in een opstelvenster staat, leeft in het geheugen, en een venster dat beweert het te hebben bewaard, zou erger zijn dan geen venster. Wat de vensters tonen, bepaalt **Bij het starten** in dezelfde groep: **Zoals je het verliet** opent de tabbladen van de vorige keer opnieuw, **Lege werkruimte** begint zonder tabbladen — venstergrootte en zijbalken blijven. Het geldt alleen voor het starten; een vault die je daarna opent, brengt zijn tabbladen mee.

## Meerdere vaults tegelijk

Twee vaults naast elkaar — werk en privé, project en archief — hebben twee vensters nodig: **één venster toont precies één vault**. Open een tweede venster (opdrachtenpalet → **Tweede venster openen**) en wissel linksonder van vault. Vanaf dan draaien beide zelfstandig: eigen zoekfunctie, eigen synchronisatie, eigen herinneringen.

- **Elke vault synchroniseert voor zichzelf.** De status in de statusbalk hoort altijd bij de vault van het venster waarin je werkt.
- **Hetzelfde account in beide vaults kan gewoon.** Plainva vernieuwt de aanmelding één keer en geeft die door aan de andere vault, in plaats van dat de twee elkaar ongeldig maken.
- **Een vault binnen een andere vault wordt geweigerd.** Ligt de map **binnen** een vault die al open is — of andersom — dan zegt Plainva dat en waarom: beide zouden dezelfde bestanden in de gaten houden en synchroniseren.
- **Dezelfde vault in twee vensters** is toegestaan; de vensters delen hem, en een notitie staat nog steeds maar in één ervan open.
- **De laatste blik sluit hem.** Zodra geen enkel venster meer naar een vault kijkt, bergt Plainva hem op — wat nog wordt geschreven, wordt eerst afgemaakt.

## Balken en gebieden

De actiebalk helemaal links, de tabbladen van de linkerzijbalk, de secties boven de bestandsboom en de secties van de rechterzijbalk werken allemaal op dezelfde manier.

De actiebalk biedt **Nieuwe notitie**, **Nieuwe map** en **Nieuwe database (.base)** aan. Alle drie maken het item aan in de **geselecteerde map** van de bestandsboom; bij een geselecteerd bestand in de map van dat bestand; bij niets geselecteerd op het hoogste niveau. De **Dagnotitie** houdt zich daar niet aan — die hoort altijd in de map die je daarvoor in de instellingen hebt ingesteld. Heb je een van de drie niet nodig, verberg hem dan.

**Precies waar ze staan:** **houd** een knop of een sectiekop **ingedrukt** en sleep hem naar zijn nieuwe plek — een gewone klik activeert hem nog gewoon, en als je scrolt terwijl je vasthoudt, scrol je (het slepen wordt geannuleerd). `Esc` breekt een lopende sleepbeweging af. Een **rechtsklik** biedt dezelfde acties zonder vasthouden: **Omhoog**, **Verbergen** en **Balken aanpassen…**.

**Op één plek:** onder **Instellingen → Vault → Balken en gebieden** staan alle vijf de balken onder elkaar — ook de navigatiebalk van de telefoon, die je zo op het grote scherm kunt indelen. Elke balk is **één** lijst met een scheidingslijn: alles erboven is zichtbaar, alles eronder is verborgen. Hier verplaats je items met de sleepgreep — op deze pagina wordt namelijk een lijst geordend, en daar is een greep precies voor bedoeld. Sleep je naar de boven- of onderrand, dan scrollt de pagina mee, zodat een item ook van helemaal onderaan naar helemaal bovenaan in één beweging kan reizen. **Balken indelen …**, de knop met de schuifregelaars aan het eind van de bovenste groep van de actiebalk, opent deze pagina direct.

Twee dingen kunnen bewust niet worden verborgen: **Sneltoetsen tonen** en **Instellingen** onderaan de actiebalk, en het tabblad **Bestanden** van de linkerzijbalk. Al het overige mag je verbergen; verborgen acties van de balk blijven bereikbaar via het **opdrachtenpalet** (`Ctrl+P`). Secties van de rechterzijbalk die niets te tonen hebben voor de geopende notitie verschijnen sowieso nooit.

Deze indeling hoort bij de vault en reist mee naar je andere apparaten via [Sync instellen](Sync_Setup.md). Een vault die je niet hebt aangepast, volgt je **standaard** — stel die in met **Als standaard opslaan**, en **Terugzetten op standaard** brengt een aangepaste vault terug naar die standaard.

## De interface aanpassen

- **Zijbalken tonen/verbergen** via de twee knoppen in de titelbalk of `Ctrl+Alt+B` (links) / `Ctrl+Alt+R` (rechts) — ideaal om geconcentreerd te schrijven. Plainva onthoudt de status.
- **Opdrachtenpalet**: `Ctrl+P` opent **Opdrachten** — typ en druk op `Enter` om uit te voeren (nieuwe notitie, dagnotitie, splitsen, zijbalken, **Nu back-uppen**, en meer).
- **Dichtheid**: onder **Instellingen → App → Uiterlijk** kies je tussen **Comfortabel** en **Compact** — Compact maakt lijsten, menu's en tabelrijen krapper; notitie-inhoud blijft ongewijzigd.
- **Tags kleuren**: onder **Instellingen → App → Uiterlijk** schakel je **Tags kleuren** in, en elke tag krijgt een kleur die uit zijn naam volgt — geneste tags delen de kleur van hun bovenste tag — in notities, eigenschappen, databases en de taglijst. Standaard uit; geldt voor dit apparaat en slaat niets op.
- **Links**: onder **Instellingen → App → Uiterlijk** kies je hoe **Links naar notities** (**Onderstreept**, **Getint**, **Alleen kleur**, **Subtiel**) en **Links naar het web** (**Onderstreept**, **Alleen kleur**) eruitzien; een zin eronder toont de keuze. Standaard zijn beide onderstreept; geldt voor dit apparaat.
- **Eigen thema**: de kaart **Mijn thema** onder **Instellingen → App → Uiterlijk** kiest het thema en het potlood erop opent de bijbehorende pagina: grondtoon (licht/donker), een achtergrond uit een begrensd helderheidsbereik, een vrij accent, de hoeken (de lettertypen kies je op de kaart **Lettertypen** op dezelfde pagina). Plainva leidt de tekstkleuren af zodat tekst nooit in de achtergrond verdwijnt; een te bleek accent wordt tot minstens 3:1 gecorrigeerd, en de editor zegt dat. Op de telefoon staan dezelfde knoppen in het scherm **Uiterlijk**. De lichte en donkere sfeer behouden hun eigen kleuren; hoeken zijn gedeeld. Een eerder opgeslagen sfeer blijft behouden. De tegenhanger begint als voorstel en wordt pas na uitdrukkelijk overnemen opgeslagen. Met beide sferen volgt **Systeem** het apparaat. Zolang de pagina **Mijn thema** open is, toont de hele app de gekozen sfeer, ook een nog niet overgenomen voorstel; bij het verlaten geldt weer wat onder **Modus** staat, en het voorbeeld slaat niets op. Heeft je ontwerp maar één sfeer, dan ligt **Modus** vast — neem de andere sfeer over onder **Mijn thema**.
- **Persoonlijke ontwerpsynchronisatie**: schakel op de pagina van je eigen thema uitdrukkelijk **Via deze kluis synchroniseren** in. Kies op elk apparaat een ontgrendelde kluis en zet synchronisatie van instellingen aan. Eén kluis levert je persoonlijke ontwerp; andere leden hoeven het niet te gebruiken. Een al ontvangen ontwerp wordt overgenomen, anders wordt je lokale ontwerp gedeeld. Gelijktijdige wijzigingen behouden beide varianten om uit te kiezen. Uitschakelen bewaart je lokale ontwerp. Lettertypen en de keuze van een ander thema worden hiermee niet gesynchroniseerd.
- **Lettertypen**: onder **Instellingen → App → Uiterlijk** stelt de kaart **Lettertypen** de lettertypen van **Interface**, **Inhoud** en **Code** in (themastandaard, serif, sans-serif, monospace of de naam van een geïnstalleerd lettertype) en de **Lettergrootte van inhoud** (12–24 px) — de grootte schaalt alleen editor en leesweergave; de interface blijft ongewijzigd.
- **Lettertypelijst**: onder **Aangepast…** staat een lijst met de lettertypen van je systeem, elke regel in zijn eigen lettertype; wat niet is geïnstalleerd zegt dat en is niet te kiezen. Het naamveld eronder accepteert elk ander geïnstalleerd lettertype.
- **Interfacezoom**: schaalt de HELE interface tussen 80 % en 150 % — onder **Instellingen → App → Uiterlijk** of via `Ctrl+Plus`/`Ctrl+Minus` (`Ctrl+0` herstelt).
- **Animaties**: **Systeem** volgt het besturingssysteem („beweging verminderen”), **Aan** toont overgangen en animaties toch, **Uit** haalt ze weg — onder **Instellingen → App → Uiterlijk**, op de telefoon onder **Instellingen → Uiterlijk**. De keuze geldt voor dit apparaat. Laadindicatoren en voortgangsbalken blijven ook bij **Uit** bewegen: ze laten zien dat er iets bezig is.
- **Native-vrije dialoogvensters**: bevestigingen verschijnen als Plainva-dialoogvensters in de stijl van je thema (destructieve acties krijgen een rode knop), korte meldingen als subtiele toasts rechtsonder — geen systeempopups meer.

## De graaf

Via **Ctrl/Cmd+Shift+G** (of de sectie **Graaf** in de rechterzijbalk) zie je je vault als een kaart: mappen als bubbels, notities als nodes, relaties als gelabelde edges — inclusief een opruimmodus en tijdreis. Details: [Graaf](Graph.md).

## Geheugen van de rechterzijbalk

Secties die niets te tonen hebben voor de geopende notitie — **Structuur**, **Backlinks**, **Eigenschappen**, **Databases** — verschijnen helemaal niet, in plaats van grijs weergegeven te blijven staan. De hele rechterzijbalk onthoudt één globale voorkeur voor notities; weergaven op volledig scherm zonder notitiecontext sluiten hem alleen tijdelijk.

**Als je het paneel smal sleept**, verandert het in drie stappen, zodat er niets breekt. De breedte van het paneel zelf telt — of de inhoud schuift, maakt niets uit — en een nieuw venster opent het op 300 px:

- **280 px en meer** — zoals gebruikelijk.
- **232–280 px** — elke rij zet de naam boven de waarde in plaats van ernaast (eigenschappen en databasevelden gelijk), lange waarden lopen door naar een nieuwe regel, de secties worden compacter.
- **onder 232 px** — de kalender toont **één week in plaats van de maand** (zeven dagen, weeknummer rechtsonder); een maandraster zou hier cellen van 14 pixel hebben en geen kalender meer zijn. De graaf wordt korter, en backlinks tonen de bestandsnaam zonder de padregel.

De rechterzijbalk kan niet onder **200 px** komen — geen enkele sectie is daaronder nog bruikbaar. De linker gaat nog wel terug tot 150 px, omdat bestandsnamen gewoon worden afgekapt.

## Zie ook

- [Notities & Markdown](Notes_and_Markdown.md) — alles over het schrijven
- [Sneltoetsen](Keyboard_Shortcuts.md)
- [FAQ & probleemoplossing](FAQ.md)

## Een tabblad terugplaatsen

Klik in een apart of tweede volledig venster met rechts op het tabblad en kies **Terug naar het hoofdvenster**. Tekst, selectie, weergave, scrollpositie, geschiedenis en vastzetten blijven behouden. Het brontabblad sluit pas na bevestiging. Zonder bevestiging blijven tabblad en concept beschikbaar. Wordt de notitie intussen hernoemd of verplaatst, in dit of een ander venster, dan komt het tabblad onder de nieuwe naam aan; mislukt het terugzetten, dan noemt het dialoogvenster de reden. Zou het hoofdvenster daarvoor van vault moeten wisselen terwijl daar een bericht met niet-opgeslagen invoer openstaat, dan neemt het het tabblad niet over: het komt naar voren en meldt dat, en het tabblad blijft waar het is. Hernoemen, verplaatsen of verwijderen in één venster bereikt elk venster: open tabbladen tonen de nieuwe naam, met de tekst die nog niet was opgeslagen; het tabblad van een verwijderde notitie sluit, tenzij het niet-opgeslagen tekst bevat. Wijzigingen in bladwijzers verschijnen in alle vensters.

## Mapbladwijzers

Voeg een bladwijzer toe via het contextmenu van een bestand of map. Mapbladwijzers hebben een mapicoon: mobiel opent de map, desktop vouwt deze in de bestandsboom uit. Hernoemen en verplaatsen in Plainva werkt ook bladwijzers van onderliggende mappen en bestanden bij. Ontbrekende doelen blijven gemarkeerd staan; verwijder deze bladwijzers zelf. Om de volgorde te wijzigen sleep je een bladwijzer in de zijbalk naar zijn plaats — of druk je op `Alt+↑` / `Alt+↓` op de gefocuste rij; op de telefoon opent de kop **Bladwijzers** de lijst, waar je aan de greep aan het einde van een rij sleept.

Bij het openen van een kluis neemt Plainva bestands- en mapbladwijzers uit Obsidian over, inclusief groepen — elk één keer: een bladwijzer die je in Plainva verwijdert, blijft weg, een die je later in Obsidian toevoegt, komt toch over. Type en pad voorkomen duplicaten. Het Obsidian-bestand blijft ongewijzigd. Instellingenprofielen vervoeren mappen apart; een ouder profiel zonder mapveld behoudt bestaande mapbladwijzers.

<!-- planner-capture-2026-09-20 -->
## Een to-dolijst over je notities

De [Takenweergave](Tasks.md) verandert de selectievakjes in je notities en de items in je takendatabase in één to-dolijst: **Vandaag** met wat te laat is bovenaan, **Binnenkort**, **Inbox** en **Klaar**. Een invoerveld begrijpt een hele zin — `Tandarts bellen morgen 9:30 !!` — en toont wat het begrepen heeft voordat het iets opslaat.
