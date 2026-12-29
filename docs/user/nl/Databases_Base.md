# Databases (.base)

Laatst bijgewerkt: 2026-12-29

Met `.base`-bestanden verander je notities in databases: tabellen, borden, kalenders — met filters, getypeerde eigenschappen en relaties tussen databases. Het concept lijkt op Notion-databases, met één beslissend verschil: **de data leeft niet in de database, maar in je notities.**

> **Tip:** Als je een nieuwe vault aanmaakt vanaf het sjabloon **PARA**, **GTD**, **Zettelkasten** of **Journal** (zie [Aan de slag](Getting_Started.md)), zijn er al bijpassende databases ingesteld en aan elkaar gekoppeld — een goed startpunt om te zien hoe alles samenhangt.

## Het kernconcept

Een `.base`-bestand slaat alleen de *weergave* van je notities op: welke bronnen (mappen, tags), welke weergaven, welke filters en kolommen. De daadwerkelijke waarden staan in de frontmatter van de individuele Markdown-notities — elke tabelrij *is* een notitie.

Concreet betekent dat:

- Bewerk je een cel in de tabel, dan schrijft Plainva de waarde in de frontmatter van de notitie.
- Verwijder je het `.base`-bestand, dan verlies je alleen de weergave — alle data blijft bewaard in de notities.
- Dezelfde notities kunnen in willekeurig veel databases tegelijk voorkomen.

Het bestandsformaat is compatibel met Obsidians Bases-formaat (details onderaan deze pagina).

## Een database aanmaken

- **Bestandsboom**: rechtsklik → **Nieuwe database (.base)** — of via de **Nieuw**-knop van de zijbalk (**Nieuwe database (.base)**).
- De wizard **Nieuwe database** vraagt twee dingen: de **Gegevensbron** (minstens één **Map** of één **Tag**; combineren perkt het resultaat verder in — een teller toont live hoeveel notities overeenkomen) en de kolommen (eigenschappen die in de overeenkomende notities zijn gevonden, klaar om over te nemen). Dan **Database aanmaken**.
- **Binnen een notitie**: slash-commando **Database insluiten** (bestaande `.base` inline tonen) of **Inline-database aanmaken** (nieuwe `.base` in de map aanmaken en insluiten).

Elke database kan een eigen icoon dragen met een **Icoonkleur van de database** — zichtbaar in de bestandsboom, in tabbladen en de header.

Een database kan ook dienstdoen als de **Standaard takendatabase** van de vault (Instellingen → **Notities en ordening**): de [Taken-weergave](Tasks.md) toont de items ervan dan als eigen sectie en kan selectievakjes uit notities erin verplaatsen.

## Weergaven

Een database kan willekeurig veel weergaven hebben; elke heeft een **Weergavetype**:

| Weergave | Waarvoor |
|---|---|
| **Tabel** | Klassiek raster, sorteerbaar, met inline-editing en optionele subitems |
| **Lijst** | Eén blok per item: de titel, daaronder elke getoonde kolom met label en waarde, doorlopend over regels, op de computer en op de telefoon. Op de telefoon ontbreken de bestandseigenschappen, zoals grootte en wijzigingsdatum, nog. |
| **Galerij** | Kaarten met optionele **Omslagafbeelding** |
| **Bord** | Kanban-kolommen, gegroepeerd op een eigenschap (**Groeperen op**) — kaarten tussen kolommen slepen wijzigt de waarde; een **kolomkop** slepen herschikt de kolommen |
| **Kalender** | Items op **Datumveld** in **Maand**, **Week** of **Dag**, versleepbaar |
| **Tijdlijn** | Tijdas met **Startdatum** en optionele **Einddatum** |
| **Prikbord** | Bord met kleefbriefjes in Google Keep-stijl — kaarten tonen de weergegeven notitie-inhoud (eigen sectie verderop) |

**Weergave toevoegen** maakt nieuwe aan; via **Weergaveopties** kun je **Hernoemen**, **Dupliceren**, **Verwijderen** en de volgorde per sleep wijzigen. Welke weergave het laatst actief was, onthoudt Plainva per bestand. Kalender en Tijdlijn hebben een datumveld nodig (**Alleen datum** of **Datum & tijd** als **Formaat**); items tonen de velden die zijn ingeschakeld onder **Eigenschappen**.

## Configureren: tabbladen voor weergave, kolommen, filter, sortering, gegevensbron

De knop **Configureren** (rechtsboven) opent het paneel **naast** de actieve weergave, zodat elke wijziging meteen zichtbaar wordt in de tabel of het bord. **Tabbladen** bovenaan kiezen één gebied — er wordt er telkens maar één getoond, in plaats van een lange lijst. Een klein merkteken laat per gebied zien of het **Deze weergave** of de **Hele database** betreft:

- **Weergave** — het **weergavetype** als een icoontegel-kiezer (Tabel, Lijst, Kaart, Bord, Galerij, Kalender, Tijdlijn, Prikbord) samen met de typegebonden opties: bordgroepering en kolomkleur, het datumveld voor kalender/tijdlijn, de omslagafbeelding van de galerij, subitems, datumformaat. Deze kiezers bieden alleen eigenschappen van het **bijpassende type** aan: het **Datumveld** alleen datumeigenschappen, **Groeperen op** alleen selectie-, status-, multiselectie- of relatie-eigenschappen, de **Omslagafbeelding** alleen tekst- of URL-eigenschappen. Voor het weergavetype **Graaf** is het tabblad **Eigenschappen** uitgeschakeld — de graaf toont geen eigenschapskolommen (kleur, grootte en randen worden in de eigen werkbalk ingesteld).
- **Kolommen** — de eigenschappen van de weergave, opgesplitst in **Zichtbaar** en **Verborgen**. Klik op het oog om een kolom te tonen of te verbergen; sleep aan de greep om de volgorde te wijzigen. Elke rij toont een veldtype-badge, het tandwiel opent de kolomeditor, **Nieuwe eigenschap** voegt er een toe.
- **Filter** — elke regel verschijnt als een leesbare **chip-zin** (bijv. "Status is niet Klaar"); klik erop om de editor uit te klappen (eigenschap, operator, waarde). De operatoren passen zich aan het veldtype aan: **is** / **is niet** / **bevat** / **bevat niet** / **is leeg** / **is niet leeg**, voor getallen **groter dan** / **kleiner dan** / **minstens** / **hoogstens**, voor datums **na** / **voor** / **vanaf** / **tot**. De **Logica** bovenaan bepaalt of **Alle** voorwaarden (EN) of **Minstens één** (OF) moeten kloppen. Met **Groep toevoegen** bouw je Notion-achtige filtergroepen: een kader met eigen EN/OF-logica binnen de hoofdlogica. Sterk geneste filters uit Obsidian toont Plainva als **Complex filter (niet bewerkbaar)** — ze blijven behouden en worden toegepast. Filters worden **per weergave** opgeslagen; alles staat in het `.base`-bestand, niet in een aparte opslag.
- **Sortering** — meerdere sorteerregels (**Oplopend**/**Aflopend**); de prioriteit wijzig je door slepen.
- **Gegevensbron** — de map- en tagbronnen van de database (ook de **Hoofdmap** is kiesbaar). Geen bron = alle bestanden. Geldt voor de hele database, niet alleen de actieve weergave.

Op de telefoon opent **Configureren** dezelfde gebieden als een lijst; tikken op één ervan opent het bijbehorende detailgebied, en de terugpijl sluit het weer.

## Eigenschappen en veldtypen

Een klik op een kolomkop opent de eigenschappeneditor (**Eigenschap: X**):

- **Naam** — hernoemen werkt door op de notities: bij het opslaan wordt de eigenschap in de frontmatter van elke overeenkomende notitie hernoemd (met bevestiging en voortgangsindicator). Plainva vraagt het eerst aan elke notitie: kan er één de nieuwe naam niet krijgen — ze heeft al een eigenschap met die naam, of het blok bovenaan kan niet als eigenschappen worden gelezen —, dan wordt er niets hernoemd en noemt een melding die notities.
- **Veldtype** — Tekst, Getal, Beoordeling, Selectievakje, Datum, Datum & tijd, Lijst, Tags, Selectie, Status, Multiselectie, URL, E-mail, Telefoon, Relatie (hetzelfde gegroepeerde typemenu als in het **Eigenschappen**-paneel van de notities). Een URL-, e-mail- of telefooneigenschap opent alleen web-, mail- en telefoonlinks ([Notities & Markdown](Notes_and_Markdown.md), „Links naar buiten”). Wisselt een kolom tussen **Datum** en **Datum & tijd**, dan schrijft Plainva de waarden in de notities om: een dag krijgt 12:00, en voordat tijden verdwijnen, vraagt Plainva het eerst — in de kolomeditor, in de **Formaat** van een kalender- of tijdlijnweergave en op de telefoon.
  Een **Beoordeling** is een getal dat als punten wordt getekend (vijf, tenzij de kolom iets anders zegt). Het bestand houdt `stemming: 4` — een gewoon getal dat Obsidian en elk rekenblad ook lezen; sorteren en filteren gaan als bij een getal. Je drukt op het punt dat moet tellen; op de huidige waarde drukken wist die weer.
- **Dag uit de bestandsnaam** (`file.day`) — agenda's en tijdlijnen kunnen dagnotities op hun **bestandsnaam** plaatsen, zonder dat de datum ook in de frontmatter staat. Het veld verschijnt in de kiezer voor het datumveld zodra de kluis dagnotities een naam geeft (map en formaat onder **Instellingen → Je kluis → Dagnotities en journaal**); het wordt uit de naam berekend, staat in geen enkele notitie en is niet te bewerken — een kaart die zo geplaatst is, kun je dus ook niet naar een andere dag slepen (dat zou het bestand hernoemen). Obsidian kent dit veld niet: een weergave die het gebruikt blijft daar leeg.
- **Opties** (bij Selectie/Status/Multiselectie) — vaste waarden met een **Kleur** en, bij **Status**, een **Groep**/fase (bijv. te doen → bezig → klaar); volgorde per sleep. Wanneer je de kolomeditor opent, is de optielijst al vooraf ingevuld met de waarden die in de database voorkomen — zo kun je elke optie een kleur geven zonder die opnieuw te typen.
- **Eigenschap verwijderen** — verwijdert kolom, schema, filters en sorteerregels uit de database. De checkbox **Ook verwijderen uit de frontmatter van de notities** (standaard aan) ruimt bovendien de bronnotities op. Een notitie die niet kan worden gewijzigd, behoudt de eigenschap; één melding telt de gewijzigde en de mislukte notities. Een notitie die er niet meer is wanneer ze aan de beurt is, telt als overgeslagen, niet als mislukt — ook bij het hernoemen.

Gedragsopmerkingen:

- Als een eigenschap in sommige notities ontbreekt, biedt Plainva aan om ze (leeg) **toe te voegen aan N bronbestanden**. Op de telefoon biedt het blad van de eigenschap hetzelfde onder **Ontbrekende waarden**. Onder **Configureren** bieden het datumveld van een kalender of tijdlijn en de groepering van een bord **Nieuw veld aanmaken** aan: Plainva maakt de eigenschap aan en voegt haar (leeg) toe aan de getoonde notities.
- Bij **Selectie**, **Status**, **Multiselectie**, **Lijst** en **Tags** scheidt een komma in een waarde meerdere items; in het type **Tekst** blijft een komma gewone tekst.
- De OKF-systeemvelden `type` en `okf_version` zijn hier ook beschermd: naam, veldtype en verwijderen zijn vergrendeld, en `okf_version`-cellen zijn alleen-lezen (achtergrond: [OKF](OKF.md)).

## Relaties

Relaties koppelen notities aan elkaar — zoals in Notion, maar opgeslagen als heel gewone `[[wiki-links]]` in de frontmatter (in Obsidian zichtbaar als klikbare property-links).

- **Aanmaken**: voeg een eigenschap toe van veldtype **Relatie**. Optioneel kies je een **Doeldatabase (.base)** — de kiezer stelt dan alleen notities uit die database voor (leeg = **Elke notitie**; **Deze database** maakt zelf-relaties mogelijk). De **Kardinaliteit** beperkt tot **Precies 1** of laat **Geen limiet** toe.
- **Waarden instellen**: de kiezer zoekt notities, sluit het huidige item uit en kan direct een doel aanmaken via **Nieuwe notitie aanmaken**. Een chip met "Gelinkte notitie bestaat niet" markeert een verweesde link (doel verwijderd/hernoemd buiten Plainva om).
- **Gekoppelde notitie openen**: een klik op een chip opent zijn notitie; een klik naast de chips opent de kiezer. Op de telefoon doet een tik hetzelfde, in de tabel en op een kaart. Een waarde in een kolom van het type e-mail of telefoon opent ook met één klik of tik, en een URL ook; op de computer moet de URL dan met `http://` of `https://` beginnen.
- **Omgekeerde relatie**: de optie **Tonen op "X"** maakt in de doeldatabase een berekende kolom aan die de koppelingen omgekeerd toont — die is direct bewerkbaar (bewerkingen schrijven in de linkende notities). Het verwijderen van de relatie verwijdert ook de omgekeerde kolom. Op de telefoon opent een tik naast de chips van zo'n cel de kiezer met de notities van de koppelende database; een keuze schrijft de koppeling in die notitie.
- **Subitems**: bij zelf-relaties kun je **Subitems inschakelen** — items met een bovenliggende relatie verschijnen uitklapbaar onder hun bovenliggende item in de tabel (cycli worden opgevangen; uitgeschakeld blijft de lijst plat en de waarden blijven behouden).
- **Bord op relatie**: borden kunnen groeperen op een relatie; kaarten tussen kolommen slepen herschrijft de link.
- **Filteren op relaties**: bevat / bevat niet / is leeg / is niet leeg, met een notitiekiezer.
- Backlinks tellen ook mee: frontmatter-links verschijnen in het **Backlinks**-paneel, en het hernoemen van bestanden werkt relatielinks automatisch bij.

## Aggregaties

Een **aggregatie** berekent een waarde uit de notities waar een link naar verwijst — "hoeveel van de taken van dit project nog open staan", "hoeveel inspanning er in totaal in zit", "wanneer de laatste vervalt".

- **Aanmaken**: een nieuwe eigenschap van veldtype **Aggregatie**. Je kiest drie dingen: de **link** waarlangs wordt berekend (een relatie of een omgekeerde relatie van deze database), de **eigenschap** van de gelinkte notities en de **berekening**. **Aantal met voorwaarde** en **Percentage met voorwaarde** voegen een **voorwaarde** toe — met dezelfde operatoren als de filters.
- **Berekeningen**: aantal · aantal met voorwaarde · percentage met voorwaarde · som · gemiddelde · mediaan · kleinste en grootste waarde · vroegste en recentste datum · aangevinkt en niet aangevinkt · met en zonder waarde · verschillende waarden.
- **Voorbeeld**: terwijl je deze instelt, toont de editor de waarden die dit voor de eerste items zou opleveren. Ze volgen hetzelfde pad als de voltooide kolom, dus het voorbeeld kan niets anders tonen dan wat de tabel later zal tonen.
- **De waarde wordt nooit opgeslagen.** Ze wordt telkens opnieuw berekend als ze wordt getoond — net als de omgekeerde relatie. Geen enkele notitie vermeldt "12 open taken"; daarom kan geen synchronisatie een verouderd getal meeslepen en geen apparaat een ander getal beweren. De cel is dus **niet bewerkbaar**: wat je wilt wijzigen, wijzig je in de gelinkte notities.
- **Niets om te meten is geen nul**: een som zonder een enkele numerieke waarde blijft leeg in plaats van 0 te beweren. **Aantal** telt daarentegen notities — een project zonder taken heeft eerlijk 0.
- **In Obsidian** blijft de kolom leeg: Obsidian kent de aggregatie niet en toont de database als een tabel zonder die waarden. Het bestand blijft geldig, er gaat niets verloren.
- **Grens**: een aggregatie berekent niet over een andere aggregatie. Wijst de gekozen link naar een berekende kolom, dan blijft de nieuwe kolom leeg.

## Samenvatting

Een tabelkolom kan een regel eronder dragen die hem samenvat — de **Som** van een inspanning, de **Vroegste** datum, of hoeveel rijen überhaupt een waarde hebben.

- **Configureren → Eigenschappen → Samenvatting**: De naam van elke zichtbare eigenschap blijft boven de keuze staan. Kies eronder een samenvatting; Geen samenvatting verwijdert deze. Dit werkt op desktop en mobiel. Eigen formules behouden hun naam en blijven ongewijzigd in het bestand; Plainva berekent ze niet.
- **Berekeningen**: Gemiddelde · Min · Max · Som · Bereik · Mediaan · Std.afw. · Vroegste · Laatste · Aangevinkt · Niet aangevinkt · Zonder waarde · Met waarde · Verschillend.
- **De voet rekent over de rijen die de weergave toont** — niet over de hele vault. Een filter verandert dus ook het getal daaronder.
- **Niets om te meten is geen nul**: een kolom zonder ook maar één bruikbare waarde laat zijn kolomvoet leeg in plaats van 0 te beweren. Een kolom zonder eigen kolomvoet blijft leeg en leent nooit het getal van de buurkolom.
- **Zichtbaar in Obsidian**: kolomvoeten zijn een eigen functie van Obsidian, geen toevoeging van Plainva. Wat je hier instelt, zie je daar — en andersom. Aangepaste formule-uitdrukkingen die in Obsidian zijn geschreven, blijven behouden in het bestand; Plainva toont er simpelweg geen waarde voor.

## Projecten plannen: mijlpalen, afhankelijkheden, inspanning

De tijdlijnweergave maakt van een database een plan. Vier dingen dragen dat, en ze staan allemaal in de notities, niet in het `.base`-bestand:

- **Een mijlpaal** is een item met een datum en **zonder einde**. De tijdlijn tekent het als een ruit in plaats van een balk — een moment, geen periode. Er valt niets aan te zetten: laat de eind-eigenschap leeg.
- **Afhankelijkheden** zeggen "dit kan pas beginnen als dat klaar is". De eigenschap heet `blockedBy` en de vorm volgt **RFC 9253** — hetzelfde vocabulaire dat de TaskNotes-plug-in al schrijft:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"
    reltype: FINISHTOSTART
    gap: P1D
```

  Er wordt maar **één** richting opgeslagen: een opgeslagen paar zijn twee feiten die elkaar kunnen tegenspreken. Alleen `FINISHTOSTART` wordt geëvalueerd en getekend; andere typen blijven onaangeroerd in het bestand. Een cyclus wordt bij het schrijven geweigerd, met vermelding van het pad dat hij zou sluiten.
- **Een conflict wordt gemeld, nooit gecorrigeerd.** Begint een taak voordat degene waarop hij wacht klaar is, dan wordt de pijl rood en blijft rood. De data zijn jouw uitspraak — Plainva zegt alleen dat er twee niet bij elkaar passen.
- **Inspanning** is een gewoon aantal minuten, in een eigenschap naar keuze (het sjabloon **Project** noemt die `effort`). Een kolomvoet telt hem op; een rollup telt hem op over de taken van een project.
- **De werkelijke tijd** wordt *niet* opgeslagen. Die wordt gelezen uit de afspraken die een taak heeft geblokkeerd, en klopt dus nog als je de afspraak verplaatst of langer maakt. Zonder agenda-account toont de kolom een streepje in plaats van een nul: "niet gemeten" en "gemeten, en het was niets" zijn verschillende uitspraken.

## Waar hoort deze notitie bij? (databasecontext)

Open je een database-item rechtstreeks — vanuit de bestandsboom, via zoeken of via een `[[link]]` — dan vertelt Plainva je nu waar het deel van uitmaakt:

- Boven de notitie staat een **contextregel**: de databases waartoe de notitie behoort, als aanklikbare chips (een klik opent de database), gevolgd door het pad `bovenliggend item / deze notitie` wanneer de database subitems gebruikt. Behoort de notitie tot **meerdere** databases, dan verschijnen ze allemaal — de regel loopt dan door in plaats van er een weg te laten.
- In de rechterzijbalk toont de sectie **Databases** wat alleen de database over de notitie weet. Elke database waartoe ze behoort krijgt één regel met naam en weergave — een klik opent die — en de positie in de weergave (**12 / 34**) met pijlen naar het vorige en volgende item. Daaronder staan de velden die de database voor deze notitie **berekent** en die in geen enkel bestand staan: aggregaties, omgekeerde relaties en gegevens over het bestand, zoals het tijdstip van de laatste wijziging. Kolommen die de notitie zelf draagt, worden niet herhaald: één regel noemt ze (**Onder Eigenschappen: …**) en je bewerkt ze één keer, in de sectie **Eigenschappen**. Een notitie die tot meerdere databases behoort, krijgt per database een eigen blok. Daaronder volgen het **bovenliggend item**, de **subitems** (uitklapbaar) en de via relaties **gekoppelde** items — elk aanklikbaar. Op de telefoon staat hetzelfde in het tabblad **Databases** van de contextkaart van de notitie.
- De positie verschijnt alleen wanneer de notitie ook echt **in** de weergave staat: het behoren tot een database hangt bewust niet af van de filters van een weergave, dus die twee kunnen best uiteenlopen.
- De sectie **Eigenschappen** is de plek van die waarden: elk veld van de frontmatter van de notitie als één rij, ter plekke bewerkbaar.
- Behoort een notitie tot geen enkele database, dan verschijnen noch de regel, noch de sectie. Niets hiervan wordt in de notitie geschreven: de context wordt telkens opnieuw berekend uit je `.base`-bestanden en links wanneer je de notitie opent, en de notitie zelf blijft gewoon Markdown.

## Nieuwe items aanmaken

De **Item**-knop linksboven (voorheen **Nieuw**; duidelijk gescheiden van de globale **Nieuw**-knop van de zijbalk) maakt een nieuw item aan:

- De bestandsnaam volgt het patroon `{databasenaam}_{volgnummer}` (spaties worden `_`); de notitie start met een passende kop en erft de tagbronnen en eenvoudige filterwaarden van de database, zodat het meteen in de weergave verschijnt. Daarna opent het peek-venster om in te vullen.
- **Opslagmap**: nieuwe items belanden altijd in een vaste map. Heeft de database geen mapbron, dan leidt een dialoogvenster je eenmalig door het aanmaken ervan; bij meerdere mapbronnen kies je eenmaal. Later altijd te wijzigen via het pijlmenu op de knop → **Opslagmap wijzigen…**.
- **Sjablonen**: het pijlmenu (**Sjablonen en opslagmap**) toont de sjablonen uit de sjablonenmap van je vault — eenmalig gebruiken, met een ster **Als standaard instellen** (geldt dan voor elke klik op **Item** bij deze database) of **Nieuw sjabloon maken** (een nieuw sjabloon begint met een `# {{title}}`-kop, dus items die eruit worden aangemaakt erven hun bestandsnaam als de H1). Hetzelfde menu biedt ook **Sjablonenmap openen**, waarmee de sjablonenmap in de bestandsboom wordt getoond — sjablonen zijn gewone notities die je daar kunt bewerken, hernoemen of verwijderen. Zonder standaardsjabloon begint een **Item** met het sjabloon dat **Sjablonen per map** voor zijn opslagmap of **Sjablonen per notitietype** voor zijn type noemt — zoals elke nieuwe notitie, op de desktop en op de telefoon.
- **Sjablonen per database**: sjablonen kunnen aan databases worden toegewezen. Standaard toont het pijlmenu alleen de sjablonen die aan deze database zijn toegewezen (plus het standaardsjabloon ervan); al het overige is bereikbaar via **Alle sjablonen tonen (n)**. Wijs daar meteen toe — het database-icoon op elke rij toont **Aan deze database toewijzen** of **Toewijzing aan deze database verwijderen** — of op het sjabloon zelf: het **⋮**-menu van de editor biedt **Doeldatabases…**, een dialoogvenster met een zoekveld waarin je het sjabloon aan willekeurig veel databases toewijst. Een sjabloon dat via **Nieuw sjabloon maken** vanuit een database wordt aangemaakt, is meteen aan die database toegewezen. De toewijzing wordt opgeslagen als een `plainva.templateFor`-lijst in de frontmatter van het sjabloon (zie de [Bestandsformaat-referentie](File_Format_Reference.md)); ze wordt nooit gekopieerd naar items die vanuit het sjabloon worden aangemaakt, en wanneer een `.base` wordt hernoemd of verplaatst, of de map ervan, gaan de toewijzingen mee — op de computer en op de telefoon. Het slash-commando **Sjabloon invoegen** blijft bewust ongefilterd — het voegt tekst in een bestaande notitie in en heeft geen databasecontext.
- **Taaklijsten**: als de database een takendatabase is en je een agenda-/takenaccount hebt gekoppeld, toont **Configureren → Gegevensbron** de rij **Nieuwe taken ook aanmaken in**. Kies daar een lijst en elke taak die in Plainva wordt aangemaakt, wordt ook in die lijst bij de provider aangemaakt — vanuit **+ Nieuwe taak**, vanuit een verplaatst selectievakje en vanuit een als taak vastgelegde e-mail, op dezelfde manier; zonder keuze blijft het gewoon een notitie, precies als voorheen. De keuze hoort bij de database (opgeslagen als `plainva.taskList`, zie de [Bestandsformaat-referentie](File_Format_Reference.md)), niet bij de individuele taak, en de rij verschijnt alleen wanneer een account ook echt een taaklijst aanbiedt. Verdwijnt de gekozen lijst later (account verwijderd, lijst verwijderd), dan maakt Plainva de taak niet ergens anders aan — het behandelt de database dan alsof er niets was gekozen. De nieuwe taak onthoudt welke taak bij de provider erbij hoort; zonder die notitie zou de volgende synchronisatie een tweede notitie voor dezelfde taak aanmaken. Mislukt het aanmaken bij de provider, dan blijft de notitie bestaan en meldt Plainva dat — de notitie is het resultaat, de taak bij de provider de toevoeging.
- **Tijdelijke aanduidingen van sjablonen**: sjablonen interpoleren `{{title}}`, `{{date}}` en `{{time}}`. Wanneer je een sjabloon in een notitie *invoegt* (het slash-commando **Sjabloon invoegen** / `Mod+Alt+T`), worden er nog twee opgelost: `{{cursor}}` markeert waar de cursor na het invoegen terechtkomt, en `{{prompt:Label}}` vraagt je om een waarde (met het label *Label*) en voegt je antwoord in. Een *nieuwe* notitie aanmaken vanuit een sjabloon werkt sindsdien hetzelfde: Plainva vraagt alle `{{prompt:…}}`-waarden in één keer en zet de cursor op `{{cursor}}` zodra de notitie opengaat. Alleen op de achtergrond (taaksynchronisatie, e-mail vastleggen) wordt niet gevraagd — daar blijven de antwoorden leeg. Alle plaatshouders staan in [Notities & Markdown](Notes_and_Markdown.md).
- **Hernoemen, dupliceren, verwijderen**: een rechtermuisklik op een item biedt in elke weergave (tabel, lijst, kaarten, bord, agenda, tijdlijn) **Openen**, **In split openen**, **Hernoemen…**, **Dupliceren** en **Verwijderen…** — verwijderen loopt via het gebruikelijke cascadedialoogvenster. Dezelfde acties staan in het ⋮-menu van het peek-venster, en een dubbelklik op de titel hernoemt ook. Spiegelt de kop nog de bestandsnaam (de staat van een vers `{databasenaam}_{nummer}`-item), dan gaat hij mee bij het hernoemen; een kop die je zelf hebt geschreven blijft ongemoeid.

## Prikbord (kleefbriefjes zoals Google Keep)

Het weergavetype **Prikbord** toont de notities van de database als kaarten met hun weergegeven inhoud — een bord vol kleefbriefjes. Kaarten renderen tekst, lijsten en klikbare selectievakjes (een klik vinkt de taak direct in de notitie af), afbeeldingen en opmaak; tabellen, formules en insluitingen verschijnen als subtiele plaatshouders. Een klik op een kaart opent de notitie in het voorbeeldvenster.

- **Nieuw item**: op een prikbord opent **Item** het venster **Nieuw item**: een titelveld en de volledige editor in de liveweergave — dezelfde editor als in elke notitie, met aanvullen, geplakte afbeeldingen en slash-opdrachten. De notitie ontstaat al bij het openen in de opslagmap van de database (met een tijdstempel als naam). **Opslaan** of Ctrl/Cmd+Enter houdt haar vast: de titel wordt bestandsnaam en eerste kop; zonder titel blijft de naam met tijdstempel. Sluiten (X of Esc) bewaart alles wat je hebt geschreven — een leeg venster laat niets achter. **Weggooien** vraagt eerst en verplaatst een notitie met inhoud naar de prullenbak. Het item neemt de actieve labels van het prikbord en de filterwaarden van de weergave over; onder **Overgenomen** haal je er vóór het opslaan losse weg. Heeft de database een standaardsjabloon, dan vult dat de tekst (de vragen ervan komen eerst). De lege toestand van een leeg prikbord en een prikbord dat in een notitie is ingesloten, openen hetzelfde venster.
- **Vastzetten**: de vastzet-knop (rechtsboven wanneer je over een kaart zweeft) verplaatst een kaart naar de sectie **Vastgezet**.
- **Ordenen**: sleep kaarten om ze te herschikken; de volgorde staat in het `.base`-bestand en synchroniseert mee. Kaarten die nog niet zijn geordend (net vastgelegd of extern aangemaakt) verschijnen bovenaan, nieuwste eerst. Is er een sorteerregel ingesteld onder **Configureren**, dan wint die — slepen is dan uitgeschakeld.
- **Labels**: de chipbalk boven het bord filtert de kaarten — standaard op tags, om te zetten naar een multiselectie-eigenschap (**Configureren** → **Labelbron**). Meerdere chips filteren met EN gecombineerd; de selectie is vluchtig en wordt nooit in het bestand geschreven. Bewerk de labels van een kaart via **Labels** in het contextmenu van de kaart.
- **Kleur**: het contextmenu kleurt de kaart. De kleur is de headerkleur van de notitie (`plainva.header_color`) — die geldt overal waar de notitie verschijnt, ook in de header van de editor.
- **Eigenschappen**: de eigenschappen die zijn aangevinkt onder **Configureren** → **Eigenschappen** verschijnen als compacte regels onderaan elke kaart — datums volgen het datumformaat van de weergave, lege waarden worden overgeslagen.
- **Mobiel**: op de telefoon opent een tik de notitie, een lange druk toont de acties (vastzetten, labels, kleur, verwijderen), slepen na een lange druk herschikt. **Item** (＋) opent de pagina **Nieuw item** met titel, editor en opmaakbalk — dezelfde notitie als op de desktop; **Klaar** slaat op, terug bewaart wat je hebt geschreven. Een database die in een notitie is ingesloten, toont de telefoon als regels die naar de database leiden; daar maak je een nieuw item. Tip: richt de database op je inbox-map (**Instellingen** → **Mappen**) en zowel de snelle ＋-notities als tekst die vanuit andere apps wordt gedeeld, belanden meteen op het bord.

Opmerking voor gesynchroniseerde vaults: als twee apparaten tegelijk het bord ordenen, kan er een `.CONFLICT`-kopie van het `.base`-bestand verschijnen — alleen de ordening is dan geraakt, nooit de inhoud van de notities; verwijder of voeg de kopie samen.

## Dagelijks gebruik

- **Inline-editing**: één klik in een cel (of op een kaartwaarde) maakt hem bewerkbaar — in elke weergave. Een tekstwaarde opent in een veld dat met de tekst meegroeit en afbreekt, zodat een lange waarde tijdens het wijzigen helemaal leesbaar blijft. Het blijft één waarde: **Enter** slaat op, en een geplakt regeleinde wordt een spatie.
- **Openen**: een klik op de titel van een item opent de notitie in het peek-venster — een vrij zwevend venster dat je aan de titelbalk kunt verslepen en vanuit de hoek kunt vergroten of verkleinen. Het houdt een eigen **Terug**/**Vooruit**-geschiedenis bij voor de notities die je erin opent, heeft een schakelaar die een **Eigenschappen**-kolom toont voor de weergegeven notitie, en biedt **Als tabblad openen** en **In split openen**. `Ctrl`+klik opent direct in de split; alternatief sleep je een kaart naar de drop-zone **Hier neerzetten: in split openen**. De eigenschappenkolom kun je aan de linkerrand breder of smaller slepen (minimaal 232 px); onder 280 px zet ze het label boven de waarde, net als de rechter zijbalk.
- **Slepen**: tijdens het slepen van kaarten (Bord, Kalender, Tijdlijn) volgt een spookkaart de muisaanwijzer. In een **Bord** kun je ook een **kolomkop** slepen om de kolommen opnieuw te ordenen — bij **Selectie**/**Status**-borden herschikt dat de opties van de eigenschap (de dropdowns volgen overal mee); relatie- en vrijetekst-borden onthouden de volgorde per weergave.
- **Kolombreedte**: sleep in de tabel de rechterrand van een kolomkop om de kolom breder of smaller te maken; Escape breekt het slepen af. De breedte wordt in de weergave opgeslagen. Kolommen zonder breedte blijven zich naar hun inhoud richten, een tabel die breder is dan het venster scrolt zijwaarts, en in een kolom met een breedte loopt een lange waarde door op meer regels. Een kolom wordt nooit smaller dan de knoppen in zijn kop, de markeringen van een **Beoordeling**, die je direct in de cel aanklikt, of de pijl van de eerste kolom met **Subitems**. Zolang je een van zijn cellen bewerkt, of zolang een cel een **Voorgestelde waarde** of haar **Opmerkingen** toont, wordt de kolom daarvoor breder, en de opgeslagen breedte blijft de breedte die je koos. De telefoon toont opgeslagen breedtes ook, precies zoals opgeslagen en tot 60 px, omdat zijn kolomkoppen geen knoppen hebben; daar stel je een breedte in door op een kolomkop te tikken: onder **Breedte in deze weergave** kies je **Automatisch**, **Smal · 80**, **Middel · 140** of **Breed · 220**. Een breedte die geen van deze is, bijvoorbeeld een op de desktop gesleepte, staat er als eigen gemarkeerde chip, zoals **Eigen · 173 px**, tot je een stap kiest; **Automatisch** verwijdert de breedte.
- **Kolomkleur**: in de **Weergave**-instellingen van een bord laat **Kolomkleur** een kolom de kleur van zijn groep aannemen — **Hele kolom** (de hele kolom wordt gekleurd) of **Alleen chip** (alleen de chip in de kop, standaard). Geldt voor Selectie-/Status-/Multiselectie-groepen.
- **Kaartkleur**: een kaart op het bord wordt getint met de eigen kleur van de notitie — **Kleur** in het menu van de kaart stelt die in; het is dezelfde kleur die de kop van de notitie en de kaart op het prikbord tonen. **Kaartkleur op** in de **Weergave**-instellingen tint de overige kaarten met de optiekleur van een Selectie-/Status-/Multiselectie-eigenschap; de eigen kleur van een notitie gaat voor.
- **Takenlijst op de kaart**: een kaart waarvan de notitie `- [ ]`-regels bevat, toont een voortgangsbalk met het aantal; een klik vouwt de regels open, waar je ze afvinkt of in het veld eronder een subtaak toevoegt (die komt na de laatste checkbox van de notitie). Het aantal is ook de kolom **Takenlijst**, in elke weergave beschikbaar onder **Eigenschappen**.
- **Banen**: onder **Weergave** (op de telefoon: **Configureren**) voegt **Banen op** een tweede as toe — één rij per waarde van een andere selectie-, status- of relatie-eigenschap (prioriteit, toegewezene…), met dezelfde kolommen in elke rij. Een kaart op een cel neerzetten schrijft zowel de eigenschap van de kolom als die van de baan; het pijltje klapt een baan in, en Plainva onthoudt dat per bestand. Op de telefoon staan de banen onder elkaar, en de baanchip op een kaart verplaatst hem naar een andere baan.
- **WIP-limiet**: klik op het aantal in de kolomkop en voer het maximale aantal kaarten in dat de kolom mag bevatten — de kop toont dan `6/5` in de waarschuwingskleur zodra de kolom dat aantal overschrijdt. De **Weergave**-instellingen (op de telefoon: **Configureren**) tonen de limieten van alle kolommen; leeg betekent geen limiet.
- **Insluiten**: databases kunnen in notities worden ingesloten (slash-commando **Database insluiten** of `@` → **Databases**) en daar volwaardig worden gebruikt.
- **Automatisch bereik binnen een gerelateerd item**: sluit je een database in binnen één item van een *gerelateerde* database, dan wordt de weergave automatisch gefilterd op dat item — sluit de takendatabase in een projectnotitie in en je ziet alleen de taken van dat project. Dit werkt in beide richtingen (sluit de "veel"-kant in om de items te zien die naar het host-item verwijzen, of sluit de "één"-kant in om te zien waar het host-item naar verwijst) en ook voor zelfverwijzende databases met een hiërarchie van bovenliggende items en subitems (de database insluiten in een item toont de subitems van dat item, genest). Een kleine chip **Filter** in de header van de insluiting toont waarop hij is afgestemd; gebruik hem om de relatie te wijzigen of **Alles tonen** te kiezen. Het bereik wordt nooit in het `.base`-bestand geschreven, dus toont dezelfde database overal waar hij is ingesloten de juiste items.
- **Nieuwe items erven de koppeling**: maak je met **Item** een nieuw item aan binnen zo'n afgestemde insluiting, dan wordt het automatisch gekoppeld aan het host-item (een taak die je aanmaakt in de ingesloten takenlijst van een project hoort meteen bij dat project). In de omgekeerde richting wordt in plaats daarvan het host-item gekoppeld aan het nieuwe item; een relatie die al een waarde heeft en op **Precies 1** staat, blijft ongewijzigd.
- **Expliciet "Deze notitie"-filter (zoals Notions "this page")**: in plaats van te vertrouwen op het automatische bereik, kun je het expliciet en permanent maken. Voeg in **Configureren → Filter** een regel toe op een relatie-eigenschap en kies de waarde **Deze notitie**. De database wordt dan afgestemd op de notitie waarin hij is ingesloten — ideaal voor **sjablonen**: sluit de takendatabase in binnen een projectsjabloon, en elk project dat daaruit wordt aangemaakt toont zijn eigen taken. Het werkt voor elke wiki-link-eigenschap, niet alleen gedetecteerde relaties, en een expliciet **Deze notitie**-filter heeft voorrang op het automatische bereik. Dit filter bestaat alleen in Plainva (het wordt niet als een normaal filter in de `.base` geschreven), dus negeert Obsidian het en toont alle rijen; ook los (zonder host) geopend toont Plainva alle rijen.
- **Opmerkingen bij een cel**: draagt een eigenschap aantekeningen, dan toont haar cel een klein punt met het aantal open draden — in **Tabel**, **Bord** en **Galerij**. Een opmerking hangt aan de **notitie en haar eigenschapssleutel**, niet aan de `.base`: dezelfde aantekening verschijnt daarom in elke database die de notitie toont, en in het paneel **Eigenschappen** van de notitie zelf. **Deze eigenschap becommentarieren** in het celmenu begint een nieuwe draad. Bij het hernoemen van een kolom gaan de opmerkingen mee; wordt de eigenschap verwijderd, dan blijft de kaart leesbaar en noemt ze de vastgelegde waarde. Meer daarover onder [Beveiliging en delen](Security_and_Sharing.md).
- **Voorgestelde waarden**: stelt de AI-assistent een waarde voor een eigenschap van een item voor, dan toont de cel van dat item haar getint, met een klein sterretje — naast wat de cel nu zegt, als ze iets zegt. Klik op de waarde en kies **Overnemen**, **Afwijzen** of **In de notitie bekijken**; op de telefoon tik je op de cel — het blad opent met het voorstel bovenaan. Een regel boven de rijen zegt hoeveel waarden in deze weergave zijn voorgesteld; **Alles toepassen** en **Alles afwijzen** beslissen ze in één keer. Een voorgestelde waarde is een voorstel bij haar notitie zoals elk ander: er wordt niets geschreven voordat je overneemt, elke waarde wordt apart beslist, en een waarde die niet meer past bij wat het item zegt, blijft bij haar notitie. **Kalender**, **Tijdlijn**, **Prikbord** en **Graaf** tonen items in plaats van cellen en daarom geen voorgestelde waarden. Meer onder [AI-assistent (Beta)](AI_Assistant.md) en [Opmerkingen en voorstellen](Comments_and_Suggestions.md).
- **Een kolom vullen met AI**: als de AI-assistent aanstaat, toont de kop van een kolom een sterretje naast de instellingen zodra je erop wijst — **“…” vullen met AI…**. Dezelfde knop staat in de rij van de kolom onder **Configureren → Eigenschappen**; op de telefoon staat hij onderaan het blad dat een tik op een cel opent, en in het blad van de eigenschap zelf. Eerst zegt een dialoogvenster wat een ronde zou doen: hoeveel items in deze kolom geen waarde hebben — een ronde neemt de eerste 25 — en welk model wordt gevraagd. **Waarden voorstellen** start de ronde. De assistent leest de notitie van elk van deze items afzonderlijk, één notitie per verzoek en niets van een andere, en stelt een waarde alleen voor uit wat die notitie zegt; zegt de notitie het niet, dan blijft het item leeg. Een regel boven de items toont hoe ver de ronde is, en **Stoppen** beëindigt haar — wat tot dan toe is voorgesteld, blijft. De waarden komen als voorgestelde waarden in hun cellen aan (zie hierboven): er wordt niets geschreven voordat je overneemt. Een item waarbij al een voorgestelde waarde voor de kolom ligt, blijft bij de volgende ronde buiten beschouwing. Een kolom met keuzes krijgt alleen een van haar keuzes; berekende kolommen, relaties en de eigenschappen die Plainva voor zichzelf houdt, kunnen niet worden gevuld. Notities die je privacyregels weghouden van het gekozen model worden niet gelezen; de slotmelding telt ze. Niet in een versleutelde workspace.
- **Een filter in woorden**: onder **Configureren → Filter** neemt het veld bovenaan een zin — “open offertes boven 5000” — en **Voorstellen** maakt er filterregels van. Ze worden eerst getoond, met het aantal items dat ze zouden overlaten: **Toepassen** voegt ze toe aan de filters van de weergave, waar je ze wijzigt zoals elke andere regel; **Verwerpen** gooit ze weg. Hiervoor gaan alleen de kolommen van de database naar het model — hun namen, soorten en keuzes — samen met je zin; geen item en geen notitie.

## Meerdere items tegelijk

Soms gaat een wijziging niet over één item, maar over twaalf.

**Opmerkingen bij een eigenschap**: draagt een cel een kleine tekstballon met een getal, dan hangt er een opmerking aan die eigenschap — een klik erop opent het item bij de bijbehorende kaart. Een nieuwe begin je met een rechtsklik op de cel, **Eigenschap becommentariëren**; op de telefoon staat hetzelfde item onderaan het blad dat een tik op de cel opent. Ze wordt bij de notitie geschreven, niet bij de database: dezelfde opmerking verschijnt in elke weergave die deze eigenschap toont, en in het eigenschappenpaneel van de notitie.

**Selecteren (desktop)**: In de **tabel** en de **lijst** staat vóór elke rij een selectievakje. Het blijft onopvallend tot je het nodig hebt: het verschijnt zodra de muisaanwijzer boven de rij zweeft, zodra het toetsenbord het bereikt, en voor elke rij zodra er iets geselecteerd is. `Shift`+klik selecteert een bereik, het selectievakje in de kop selecteert alles. Een klik in een **cel** bewerkt hem nog steeds — selecteren neemt die klik niet weg. Een klik op een aangevinkt vakje maakt de selectie van de rij weer ongedaan; met **Shift** span je een bereik tot de aangeklikte rij.

**Selecteren (telefoon)**: Houd een rij ingedrukt en kies **Meerdere selecteren** — het is het eerste item in het blad. Daarna selecteert een tik in plaats van te openen, tot je de selectie opheft.

Zolang er iets geselecteerd is, vervangt een balk de werkbalk en vermeldt hoeveel items het zijn.

- **Verwijderen**: Er wordt ÉÉN vraag gesteld, geen twaalf — en het is dezelfde cascadevraag als bij het verwijderen van één item (zie hieronder). Op desktop doet de toets `Delete` hetzelfde; terwijl je in een veld typt, hoort de toets bij het veld.
- **Waarde instellen**: **Waarde instellen…** vraagt om een eigenschap en toont dan de editor die bij het type hoort. Op de telefoon zijn dat twee bladen, en de eigenschappenlijst zegt **momenteel gemengd** waar de geselecteerde items van elkaar verschillen. Een lege waarde **verwijdert** de eigenschap, precies zoals het leegmaken van een cel.

Terwijl het loopt zie je de voortgang ("7 van 24") en kun je het annuleren — wat al geschreven is, blijft staan en wordt gemeld. Eén bestand dat mislukt, stopt de reeks niet: aan het einde krijg je te horen hoeveel er gewijzigd zijn en hoeveel niet. Raakt de wijziging een groot deel van de weergave, dan verschijnt dezelfde tweede vraag als bij verwijderen.

**De grens, bewust**: instellen werkt voor eigenschappen met *één* waarde — tekst, getal, selectievakje, datum, selectie, status, e-mail, telefoon. **Niet** voor tags, lijsten, meerkeuze en relaties: daar zou "zet ze allemaal op X" betekenen dat elke bestaande waarde verdwijnt. Dat vraagt om een eigen *toevoegen* en *verwijderen*, en komt later.

## Verwijderen met verbanden (cascade-verwijdering)

Als je iets verwijdert waar andere items van afhangen, toont Plainva een overzicht in plaats van een simpele ja/nee-vraag:

- **Item met toegewezen items** (bijv. een project waar taken via een relatie naar verwijzen): het dialoogvenster somt de toegewezen items op — inclusief hun eigen subitems — gegroepeerd per bron-database, met de vraag **Toegewezen items ook verwijderen**. **Gedeelde** items (ook aan een ander item toegewezen) zijn standaard uitgesloten en dragen een badge zoals "ook 'Q3-campagne'".
- **Een hele database verwijderen**: als je een `.base` verwijdert, vraagt het dialoogvenster of ook **alle items** van de database moeten verdwijnen (**Alle items ook verwijderen**). Dit is alleen vooraf aangevinkt als de gegevensbron de vault beperkt tot een map of een tag en Plainva elke voorwaarde van die bron toepast; anders blijft het selectievakje leeg, en zonder jouw vinkje wordt alleen het databasebestand verwijderd. Items die ook rijen zijn van een *andere* database zijn standaard uitgesloten. Mapoverzichten (`index.md`) en bijlagen blijven altijd behouden.
- **Gekoppelde databases**: elke database die via een relatie is gekoppeld, krijgt een eigen duidelijk benoemde kaart met twee stappen — eerst alleen de **toegewezen** items, optioneel de **hele** database (bestand plus elk item). Beide stappen staan standaard **uit**: niets uit een gekoppelde database wordt verwijderd zonder jouw uitdrukkelijke vinkje.

**Items tonen** opent een lijst per groep met een selectievakje per item, zodat je afzonderlijke items kunt behouden. De rode knop telt live mee ("15 bestanden verwijderen"). **Verwijzingen opruimen** (standaard aan) verwijdert verwijzingen naar verwijderde items uit de eigenschappen van de overige notities; links in de hoofdtekst blijven ongemoeid. Voorbij de bekende drempel voor massaverwijdering verschijnt ook de tweede veiligheidsvraag, en bij actieve synchronisatie bereikt de verwijdering ook de cloud. Elk verwijderd bestand behoudt een versiesnapshot — te herstellen via **Verwijderde bestanden herstellen**. Wordt de database die is ingesteld als **Standaard takendatabase** verwijderd, dan zet Plainva die instelling terug en verwijdert het de sjabloontoewijzingen; taken bij Google/Microsoft blijven ongemoeid. Op de telefoon verschijnt hetzelfde overzicht als een sheet met groepsvinkjes en een teller (zonder afwijzing per item).

## Voorbeeld: hoe een .base-bestand eruitziet

`.base`-bestanden zijn YAML — hier een eenvoudige projectlijst:

```yaml
filters:
  and:
    - 'file.hasTag("project")'
properties:
  note.status:
    displayName: Status
    plainva:
      input: status
      options:
        - value: open
          color: teal
          group: Actief
        - value: klaar
          color: gray
          group: Afgerond
views:
  - type: table
    name: Alle projecten
  - type: table
    name: Bord
    plainva:
      render: board
      groupBy: status
```

Alles wat Plainva-specifiek is (kleuren, bordweergave, relaties, opslagmap) staat onder `plainva:`-sleutels.

## .base-bestanden rechtstreeks bewerken (tools en KI)

Als een script of een KI-assistent `.base`-bestanden schrijft zonder de weg via Plainva te gaan, gelden drie harde regels — bij een overtreding weigert Obsidian het hele bestand te openen:

- **Alleen de top-level sleutels `filters`, `formulas`, `properties`, `summaries`, `views`.** Voeg nooit een andere top-level sleutel toe; alle Plainva-extra's staan onder geneste `plainva:`-subsleutels.
- **Elke weergave heeft een niet-lege string-`name`.**
- **Een `filters`-object draagt per niveau exact één van `and` / `or` / `not`** (nooit twee naast elkaar).

Nog een valkuil: eigenschaps-id's zijn `note.`-geprefixt in de `properties:`-map en in de `order`/`sort` van een weergave (`note.status`), maar **bare** binnen filterexpressies (`status == "Done"`) en binnen `plainva`-subsleutels (`groupBy: status`).

Het volledige contract voor op de schijf — elk veld, het complete tweezijdige relatievoorbeeld en de regels voor veilig bewerken — staat in de [Bestandsformaat-referentie](File_Format_Reference.md).

## En Obsidian?

Het formaat komt overeen met Obsidians Bases-formaat; Plainva schrijft zijn uitbreidingen uitsluitend in `plainva:`-subsleutels, die Obsidian negeert ("graceful degradation"):

- Obsidian opent het bestand foutloos; Plainva-only weergaven zoals Bord/Kalender/Tijdlijn verschijnen daar als gewone tabel.
- Omgekeerde-relatiekolommen verschijnen leeg in Obsidian (ze zijn berekend); relatiewaarden in notities zijn daar zichtbaar als klikbare links.
- Bij het eerste gebruik van een Plainva-uitbreiding wijst een dialoogvenster (**Plainva-extensie**) hierop; uit te schakelen onder **Instellingen** via **Uitgebreide databases** of **Waarschuwingen**.

## Zie ook

- [Bestandsformaat-referentie](File_Format_Reference.md) — het exacte `.base`-contract op schijf voor tools en handmatig bewerken
- [Database-referentie (.base)](Base_Reference.md) — elke sleutel, filtervorm, elk weergavetype en elke samenvatting die Plainva ondersteunt, en waar het verschilt van Obsidian
- [Notities & Markdown](Notes_and_Markdown.md) — eigenschappen/frontmatter in detail
- [OKF](OKF.md) — wat een uniform `type` je in de praktijk oplevert

## De kalender van een database: maand, week, dag

De kalenderweergave toont drie perioden — **Maand**, **Week** en **Dag**. De schakelaar staat bovenaan naast **Vandaag**; ◀ en ▶ bewegen altijd met de getoonde periode mee. Bij het wisselen blijft de dag behouden waar je naar kijkt: van **Maand** naar **Week** zie je de week waarin die dag valt.

Draagt de datumkolom een **tijd**, dan staat die vóór de titel en zijn de items van een dag op de klok gesorteerd — items zonder tijd staan eronder. Het **weekbegin** volgt je instelling onder **Uiterlijk**, precies als in de echte agenda.

Heeft de weergave ook een **einddatum** (Configureren → Weergave), dan wordt een item over meerdere dagen als **één balk** over zijn dagen getekend, niet als een ketting van gelijk uitziende kaartjes. Waar hij de week verlaat, wordt de balk aan de rand afgesneden en zonder titel voortgezet.

## De tijdlijn: balken, randen, kleur

De tijdlijn toont **één regel per item** en daarin een **balk** van de startdatum tot de einddatum. Bovenaan schakel je tussen **Week**, **3 weken** en **Kwartaal**; een verticale lijn markeert **vandaag** over alle regels heen.

**De randen van een balk zijn grepen.** Sleep de rechterrand en Plainva schrijft de **einddatum** in de notitie; de linkerrand schrijft de **startdatum**. Sleep de balk zelf en beide data verschuiven mee — de lengte blijft wat ze was. Twee dingen kan geen gebaar afdwingen: een rand gaat nooit voorbij de andere (een einde vóór zijn begin zou een kapotte registratie zijn), en zonder ingestelde **einddatum** wordt er ook geen verzonnen — dan beweegt alleen het begin.

Een balk die buiten de getoonde periode reikt, wordt aan de rand afgesneden en heeft daar **geen greep**: wat je ziet is de rand van het venster, niet het einde van het item.

**Kleur op eigenschap:** kies onder Configureren → Weergave bij **Kleur op** een keuze-, status- of meerkeuze-eigenschap. De balken nemen dan de kleur van hun waarde over — dezelfde die hij als chip en op het bord draagt. Zonder die keuze houden alle balken de accentkleur.

**Achterstallig:** in een database die weet wat *klaar* betekent — een selectievakjekolom, of een statuskolom met opties —, neemt een balk of ruit van een niet-voltooid item waarvan de dag is aangebroken de waarschuwingskleur aan, wat **Kleur op** ook zegt. Dezelfde regel markeert de datumchip op bord- en galerijkaarten en het item in de kalenderweergave. Een voltooid item wordt nooit gemarkeerd, en een database zonder zo'n kolom (contacten, bijvoorbeeld) ook niet: een verjaardag is niet achterstallig.

## Kleurstrook, Pictogram, Tags · hele notitie

Filter op kleurstrook, pictogram, tags van de hele notitie of de labeleigenschap van de prikbordweergave. Tags komen exact overeen: #work vindt niet #workshop of #work/child. Tekst en frontmatter worden samengevoegd. Waarden blijven uit de hele bron beschikbaar, ook zonder resultaten; onbekende pictogramnamen blijven bewaard.

Het filter verandert de zichtbare selectie, niet de bestanden. Keuzewaarden komen uit de hele bron, ook zonder resultaten.

## Een tabel exporteren

Open **Tabel exporteren** in het databasemenu op de desktop of via het exportpictogram in de mobiele appbalk. Het venster toont het huidige aantal resultaatrijen en de kolommen van de weergave.

**Formules (.base)** maakt een tabel met een vaste selectie van de huidige rijen. Deze berekeningen via opgeslagen relaties blijven formules: **Aantal**, **Zonder waarde**, **Met waarde**, **Aangevinkt**, **Niet aangevinkt**. Open het bestand in dezelfde kluis met de gekoppelde notities. Niet-ondersteunde berekeningen en omgekeerde relaties staan in het venster; gebruik daarvoor de waardenexport.

**Waarden (.csv)** bevat de huidige berekende waarden en bestandspaden. Waarden worden later niet bijgewerkt; lijsten blijven JSON. Formuleachtige tekst wordt als tekst beschermd voor spreadsheets. Geen van beide opties schrijft berekende eigenschappen in de oorspronkelijke notities.

## Lege eigenschappen

Een lege YAML-waarde, `~` of `null` zonder aanhalingstekens verschijnt als een lege eigenschap en valt onder filters voor lege waarden. De expliciet aangehaalde tekst `"null"` blijft tekst. Dit geldt voor tabellen, lijsten, borden, galerijen en prikborden. Bijwerken vernieuwt alleen de afgeleide zoekindex; notitiebestanden blijven ongewijzigd.

## Zoeken in een prikbord en terugkeren

**Deze database doorzoeken …** is één veld voor elke weergave: het vergrootglas bij de acties in de kop klapt er een regel onder open — dezelfde plek of de database nu twee weergaven heeft of acht — en beperkt tabel, lijst, galerij, bord, kalender, tijdlijn, graaf en prikbord tot de passende items, met het aantal aan het eind van de regel. Het veld groeit mee met de regel; een eerste Escape maakt het leeg, een tweede sluit de regel. Het zoekt in titels, notitietekst, tags en zichtbare eigenschappen; weergavefilters, gekozen labels en zoektekst gelden samen. De regel sluiten neemt de zoekopdracht mee, zodat geen onzichtbaar filter de lijst inperkt. De zoekopdracht geldt voor de sessie en wordt nooit in het `.base`-bestand geschreven. Een ingesloten prikbord houdt een eigen veld, omdat daar geen databasekop is voor een vergrootglas; een nieuwe notitie maak je op elk prikbord met **Item** (zie boven). Open je een kaart en kom je terug, dan blijven zoekopdracht, labels en leespositie behouden. Bestaande voorbeelden verschijnen meteen, gewijzigde inhoud wordt daarna geladen; afbeeldingen laden zodra ze in beeld komen. Ontbrekende indexitems worden getoond en **Opnieuw proberen** helpt na een laadfout.
