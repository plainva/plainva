# Taken

Laatst bijgewerkt: 2026-12-30

De Taken-weergave verzamelt elk selectievakje in je vault op één plek: alle `- [ ]`- en `- [x]`-lijstitems uit al je notities, gegroepeerd per notitie waarin ze staan. De Taken-weergave is de "wat moet ik nog doen?"-weergave over gewone Markdown — geen plugin, geen speciaal bestand.

Een regel met een selectievakje in de Frontmatter bovenaan een notitie hoort bij de **Eigenschappen** en is geen taak: hij verschijnt niet in de lijst.

## Waarom een aparte weergave (en geen `.base`)

Een [database (`.base`)](Databases_Base.md) werkt met hele notities — één rij per notitie. Een selectievakje is een enkele *regel* binnen een notitie, en een notitie kan er veel bevatten, dus een `.base` kan ze niet weergeven. De Taken-weergave is regelgebaseerd: de taakregels worden rechtstreeks gelezen, zodat één projectnotitie met tien subtaken alle tien laat zien.

## Taken-weergave openen

- Klik op het **checklist-icoon** in de actiebalk uiterst links, of
- open het **opdrachtenpalet** (`Ctrl/Cmd+P`) en voer **Taken openen** uit.

De weergave opent als tab, net als elke notitie.

## Op de telefoon

De Taken-weergave bestaat ook mobiel. Je opent deze via **Onderdelen** in de navigatiebalk (of door lang op de balk te drukken), en je kunt deze in de navigatiebalk zelf plaatsen (**Instellingen** → **Navigatiebalk**).

De weergave toont dezelfde twee secties als op de desktop: bovenaan de **Takendatabase**, daaronder **Uit notities** de selectievakjeslijst, met de filters **Open**/**Klaar**/**Alle** en het vrijetekstveld. Afvinken, **Status wijzigen**, een selectievakje **naar de database verplaatsen**, **+ Nieuwe taak**, **Tijd blokkeren** en **Herhaling** werken zoals hierboven beschreven en schrijven dezelfde bestanden: dezelfde notitie met frontmatter, dezelfde `[[wiki-link]]` in de oorspronkelijke regel, dezelfde regel onder `plainva.repeat`.

Welke database je vault als takendatabase gebruikt, stel je mobiel in onder **Instellingen** → **Notities en ordening**. De instelling reist mee via de [instellingensynchronisatie](Sync_Setup.md), dus je hoeft hem maar één keer te kiezen, op het apparaat van je keuze.

De vier filters van de desktopbalk verschijnen op de telefoon als chips boven de lijst: **Map**, **Tag**, **Met vervaldatum** en **Verborgen tonen**. Chips in plaats van keuzelijsten, omdat een filterbalk boven een toch al smalle lijst meer ruimte kost dan hij oplevert — één tik opent de keuze, een tweede wist hem weer.

## De lijst lezen

Taken zijn gegroepeerd per notitie; de notitietitel is een kop waarop je kunt klikken om de notitie te openen. Elke taak toont het selectievakje en de tekst, doorgestreept zodra de taak is voltooid. Een **vervaldatum**, geschreven als `📅 2026-08-01` in de taakregel, verschijnt als klein label.

Een link in de tekst van een taak staat er als zijn tekst: `[[Alexander Gaas|Alex]]` toont **Alex**, `[[Mensen/Anna]]` toont **Anna**, in het uiterlijk van een link. Klikken of tikken op de link opent die notitie; klikken op de rest van de regel opent de taak. Dit geldt voor elke takenlijst, op de desktop en op de telefoon. Een link naar een notitie die nog niet bestaat, ziet eruit als in de editor — gedempt en gestreept — en een klik erop maakt de notitie aan.

## Filteren

De balk bovenaan beperkt de lijst:

- **Open / Klaar / Alle** — op basis van de status van het selectievakje (begint bij **Open**). Dit filter hoort bij de lijst **Alle**; de plannerlijsten **Vandaag**, **Binnenkort**, **Inbox** en **Klaar** beantwoorden die vraag zelf al.
- **Taken filteren…** — vrije tekst; komt overeen met de taaktekst.
- **Alle mappen** — alleen taken in de gekozen map (en de submappen daarvan).
- **Alle tags** — alleen taken met een gekozen inline-`#tag`.
- **Met vervaldatum** — alleen taken met een `📅`-datum.

Tags en vervaldatums worden rechtstreeks uit de taakregel gelezen — bijvoorbeeld `- [ ] Factuur betalen #finance 📅 2026-08-01`.

## Taken afvinken

Klik op het **selectievakje** van een taak om te wisselen tussen open en voltooid. De wijziging wordt direct teruggeschreven naar de notitie (als een normale, veilige bestandsschrijfactie — alleen het ene teken `[ ]`/`[x]` verandert), zodat de notitie, Obsidian en elke synchronisatie gelijke tred houden. Klik in plaats daarvan op de **tekst** van de taak om de notitie te openen en naar die regel te springen.

Is een notitie gewijzigd sinds de lijst is opgebouwd, dan wordt een verouderde wisseling overgeslagen en wordt de lijst vernieuwd — gebruik de knop **vernieuwen** rechtsboven om op elk moment opnieuw te laden.

## Standaard takendatabase

Selectievakjes zet je snel neer, maar soms groeit een regel uit tot een "echte" taak — met een status, een vervaldatum en een eigen notitie. Kies daarvoor in Instellingen onder **Notities en ordening** een **Standaard takendatabase**: een [database (`.base`)](Databases_Base.md) waarin zulke taken als eigen notities leven. **Nieuwe database maken…** zet meteen een kant-en-klare op (opslagmap plus een `.base` met een **selectievakjekolom voor voltooid** (`klaar`), een statuskolom, een vervaldatumkolom, en een tabelweergave, een bordweergave en een tijdlijnweergave — de tijdlijn zet elke taak op haar vervaldag); je kunt net zo goed een bestaande database kiezen. De selectievakje-eigenschap is de voltooiingswaarheid van een taak (aan/uit, net als bij de providers); de statuskolom blijft consistent wanneer je afvinkt. Heeft een database geen selectievakjekolom, dan geldt de statusconventie: eerste optie = open, laatste = voltooid.

Eenmaal ingesteld, toont de Taken-weergave twee secties: bovenaan de items van de **Takendatabase**, daaronder **Uit notities** — de vertrouwde lijst met selectievakjes. De status is direct in het overzicht te wijzigen: het selectievakje IS de voltooid-eigenschap van de notitie en wisselt deze (de statuskolom volgt mee), en een klik op de statuschip opent een menu met alle opties (**Status wijzigen**). De filters **Open**/**Klaar**/**Alle** gelden voor beide secties, en **Als database openen** springt naar de volledige databaseweergave met bord en filters. **Vernieuwen** start bij verbonden accounts bovendien een echte synchronisatie met de provider.

## Een selectievakje omzetten in een databasetaak

Elke taakregel draagt een database-icoon: **Naar de takendatabase verplaatsen**. Eén klik

- maakt een nieuwe notitie aan in de opslagmap van de database (met het standaardsjabloon, als daar een is ingesteld),
- neemt een `📅`-datum over in de vervaldatumkolom, zet de eerste statusoptie voor open taken en slaat de `#tags` van de regel op als tags van de notitie,
- koppelt de nieuwe notitie terug aan de oorspronkelijke notitie via een eigenschap `source`, en
- vervangt de selectievakjeregel in de oorspronkelijke notitie door een wiki-link naar de nieuwe taaknotitie — het item blijft leesbaar op de plek waar het geschreven werd, en de taak leeft nu in de database.

**Rechtsklik** op het icoon om in plaats daarvan een andere database als doel te kiezen; zonder standaard takendatabase opent de klik die kiezer meteen. Alles blijft gewoon Markdown: de nieuwe taak is een gewone notitie met frontmatter, en de link in de oorspronkelijke notitie is een normale `[[wiki-link]]`.

**+ Nieuwe taak** in de sectiekop plaatst de cursor in het invoerveld boven de lijsten (zie hieronder *Planner, snel vastleggen, prioriteit en statussen*). De taak wordt direct aangemaakt in de takendatabase — dezelfde opslagmap, hetzelfde sjabloon en dezelfde standaardwaarden als bij het verplaatsen van een selectievakje — en een melding biedt **Openen** aan. Selectievakjes die in een notitie zijn geschreven, blijven in die notitie — ze worden pas databasetaken wanneer je ze verplaatst.

## Tijd blokkeren voor een taak

Een taak heeft een vervaldatum en kan een **tijdstip** dragen (`2026-09-21T14:00`) — dat is het moment waarop Plainva je eraan herinnert. Een tijdstip is een moment, geen periode. Wil je er tijd voor vrijmaken, dan maakt Plainva daarvoor een **afspraak** aan — dat is het object met een tijdsbereik, dat overlappingen in het raster toont en met je agenda-account synchroniseert.

Het agendapictogram op een taakregel opent **Tijd blokkeren**: de datum (vooringevuld met de vervaldatum), de starttijd en de **Duur** (15 min, 30 min, 1 u, 2 u of **Aangepast**), plus een agendakeuze als meerdere agenda's schrijfbaar zijn. De afspraak krijgt de titel van de taak en verwijst terug naar de notitie. Een **rechtsklik** op de regel toont dezelfde acties als het blad op de telefoon: afgerond/open, naar database verplaatsen, herhaling, tijd blokkeren.

Bij een taak uit de database onthoudt de notitie het blok ook in haar frontmatter (`plainva.blocks`), zodat de koppeling van beide kanten zichtbaar is. Een regel met selectievakje heeft geen eigen notitie — daar ontstaat alleen de afspraak, die verwijst naar de notitie waarin de regel staat. Het pictogram verschijnt alleen als er een agenda-account is verbonden.

## Taken herhalen

Een taak die regelmatig terugkomt, krijgt een **herhaling** via het herhalingsicoon in de sectie **Takendatabase**. Plainva maakt geen **reeks** aan: het afvinken van de taak maakt de **volgende** taak aan als eigen notitie naast de voltooide, met de nieuwe vervaldatum. Zo staat er altijd precies één taak open, blijft de voltooide taak staan als bewijs van wat is gedaan, en is er geen onzichtbare reeks waaruit je per ongeluk alles kunt verwijderen — verwijder je een taak, dan stopt de keten.

Het dialoogvenster biedt drie dingen:

- **Ritme** — Dagelijks, Wekelijks, Maandelijks of Jaarlijks, plus het interval onder **Elke** (bijvoorbeeld "Elke 3" + "Dagelijks" = om de drie dagen).
- **Geteld vanaf: Vervaldatum** — een vast ritme ("elke maandag"). Vink je een verlopen taak laat af, dan springt Plainva naar de eerstvolgende vervaldatum **in de toekomst**, in plaats van de lijst te vullen met de gemiste data.
- **Geteld vanaf: Afvinken** — het ritme begint op de dag dat je de taak afvinkt ("om de drie dagen nadat ik de planten water heb gegeven").

**Niet herhalen** verwijdert de herhaling weer. Maandelijkse taken schuiven nooit voorbij het einde van een maand: 31 januari plus één maand is 28 of 29 februari, niet 3 maart.

In de **agenda** verschijnt een herhalende taak daarom maar **eenmaal**, op de actuele vervaldatum, met een herhalingspictogram bij de regel. Dat is geen gebrek, maar de keerzijde van de generator: er is geen reeks waaruit de agenda meer voorkomens zou kunnen tekenen, en regels zonder notitie erachter zouden niet te openen zijn. Zet je de herhaling in plaats daarvan op de **gekoppelde afspraak** (via **Tijd blokkeren**), dan is dat wél een echte afsprakenreeks: je provider vouwt hem uit en je ziet veel voorkomens — maar dat maakt **geen taken** aan, alleen afspraken.

De regel staat in de frontmatter van de notitie (`plainva.repeat`) en reist dus mee met je synchronisatie — niet in een verborgen app-instelling, en ook niet als databasekolom, omdat de regel bij **deze ene** taak hoort, niet bij elk item van de database. Taken die gespiegeld zijn vanuit een takenlijst van je provider bieden de herhaling niet aan: ze herhalen daar al, en een tweede ritme erbovenop zou dubbele taken terugduwen naar de provider.

## Notities uit de Taken-weergave verbergen

Sommige notities bevatten selectievakjes die nooit "echte" taken zijn — vooral **sjablonen**. Om ze buiten de lijst te houden, kan een notitie zichzelf uitsluiten. De waarheid blijft in het bestand: de uitsluiting is een frontmatter-veld in de notitie, geen verborgen app-instelling. Het synchroniseert mee, is zichtbaar in Obsidian en is met elke teksteditor te controleren:

```yaml
---
plainva:
  tasks: false
---
```

Je hoeft dit veld niet met de hand te schrijven:

- **Verbergen uit taken** — rechts in de kopregel van elke notitie staat een oog-icoon; met één klik wordt de marker in de notitie geschreven en wordt deze verborgen.
- **Verborgen tonen** — deze optie in de balk bovenaan brengt de verborgen notities terug (gedimd), elk met een icoon **Weer in taken tonen** dat de marker verwijdert.
- **Sjablonen verbergen** — als je sjabloonmap notities met selectievakjes bevat, verschijnt rechtsboven een knop **Sjablonen verbergen** die de marker in één keer bij al deze notities aanbrengt.
- **Notities met sleutels uit een sjabloon** — een notitie die tot versie 0.8.5 uit een sjabloon is gemaakt, kan de eigen sleutels van het sjabloon hebben overgenomen (`plainva.tasks: false`, `plainva.templateFor`); haar taken ontbreken dan hier. Zijn er zulke notities buiten de sjablonenmap, dan somt een melding ze op, elk met een vakje: **Sleutels verwijderen…** haalt de twee sleutels uit de aangevinkte, verder verandert er niets aan. Haal het vinkje weg bij een notitie die je bewust hebt verborgen; **Verbergen** legt de melding weg tot er een notitie bij komt.

Nieuw aangemaakte sjablonen dragen de marker automatisch. Maak je een notitie **vanuit** een sjabloon, dan wordt de marker weer verwijderd — de nieuwe notitie is echte inhoud en de taken erin worden gewoon getoond.

## Herinneringen voor selectievakjes

Een selectievakje herinnert je wanneer de vervaldatum een tijd draagt: schrijf de tijd direct na de datum, als `HH:MM` in 24-uursnotatie (`00:00` telt als geen tijd). De datumkiezer schrijft hem ook voor je: zet **Tijd** aan en kies hem.

```markdown
- [ ] Bob bellen 📅 2026-11-02 14:30
```

Je zet het aan onder **Instellingen → Agenda → Herinneringen** met **Selectievakjes met een tijd** — per vault en op dit apparaat, uit tot je het aanzet. De herinnering komt op die tijd, min wat je instelt bij **Herinnering vooraf voor taken met een tijd**. Op de telefoon biedt ze **Afvinken**, **Over 1 uur** en **Morgenochtend**, zoals de herinnering van een taak uit de takendatabase; op de desktop biedt de melding ernaast **Taak openen**. Hoe dan ook kom je in de notitie op de regel van de taak, ook nadat de notitie is hernoemd of verplaatst.

Een selectievakje dat je afvinkt, verwijdert of een andere tijd geeft, wordt binnen enkele seconden opnieuw ingepland. Een selectievakje met een datum maar zonder tijd herinnert niet, en notities met `plainva.tasks: false` blijven erbuiten. Plainva schrijft voor een herinnering niets in de notitie. Obsidian kent geen tijd: een `📅`-datum met een tijd erachter leest die niet meer.

## Obsidian-compatibiliteit

Taken zijn gewone GFM-selectievakjes (GitHub-Flavored Markdown). Plainva voegt nooit een speciale syntax toe: dezelfde `- [ ]`-regels worden in Obsidian weergegeven als selectievakjes en zijn in elke editor gewoon leesbaar. De conventies `📅 datum` en `#tag` zijn de gangbare Obsidian-Tasks-stijl, maar ze zijn gewoon tekst in je notitie.

## Tasks-query's uit Obsidian

Een notitie uit Obsidian kan een codeblok `tasks` met een query bevatten. Plainva tekent het als takenlijst — in het live-voorbeeld en in leesmodus, op de desktop en op de telefoon, ook binnen een citaat of callout:

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

De query blijft precies zo in de notitie staan als je haar hebt geschreven; Plainva schrijft nooit in het blok. De broncodemodus toont altijd de platte tekst.

### Werken met de lijst

- Vink het selectievakje van een taak aan: Plainva schrijft de regel van de taak in haar eigen notitie — met de voltooiingsdatum en de herhaling, zoals in de Taken-weergave.
- Klik of tik op een rij: de notitie opent bij de regel van de taak.
- Rechtsklikken op een rij op de desktop, of ingedrukt houden op de telefoon, opent het menu van de rij: **Klaar**/**Open**, **Vervaldatum wijzigen**, **Prioriteit instellen**, **Status instellen**.
- In een ingesloten notitie (`![[…]]`) is de lijst alleen-lezen: geen vinkje, geen menu.
- Staat de cursor in het blok, dan toont de editor de query als tekst. **Query bewerken** zet de cursor in de query; op de telefoon schakelt de notitie daarvoor eerst naar bewerken.

Onderaan het blok staan het aantal taken ("12 taken"), de schakelaar **Uitleg** en **Query bewerken**. **Uitleg** laat zien hoe Plainva elke regel van de query heeft gelezen, met datums als echte dagen. Een groot resultaat wordt niet stilletjes afgekapt: Plainva toont de eerste 100 rijen, daarna **Alle n tonen**.

### Wat Plainva begrijpt

Plainva leest deze regels van de querytaal van Tasks:

| Onderwerp | Regels |
|---|---|
| Status | `done`, `not done`, `status.type is …` |
| Datums | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, elk met `on`, `before`, `after`, `on or before`, `on or after` of `in`; als dagen: `2026-11-04`, `today`, `tomorrow`, `yesterday`, weekdagen, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — weken lopen van maandag tot en met zondag, zoals in Tasks |
| Datum aanwezig of niet | `has due date`, `no scheduled date`, `due date is invalid` |
| Herhaling | `is recurring`, `recurrence includes …` |
| Prioriteit | `priority is high`, `priority is above none` — zes niveaus, van hoogste tot laagste |
| Tekst en plaats | `description`, `path`, `filename`, `folder`, `root` en `heading`, elk met `includes` of `does not include` |
| Tags | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Subitems | `exclude sub-items` |
| Combineren | `AND`, `OR`, `NOT`, `XOR`, met `( )`, `[ ]`, `{ }` of `" "` rond de delen |
| Sorteren | `sort by …` met elke sleutel behalve `random`, `status.name` en `id`, desgewenst met `reverse`; na je eigen regels geldt de standaardvolgorde van Obsidian, urgentie inbegrepen |
| Groeperen | `group by …`, tot drie niveaus |
| Weergave en aantal | `show tree`, `hide backlink`, `hide task count` en dergelijke, `limit 20`, `limit groups 5`, `explain` |
| Opmerkingen en plaatshouders | regels die met `#` beginnen; plaatshouders zoals `{{query.file.path}}`, die verwijzen naar de notitie waarin de query staat |

### Regels die Plainva niet kan volgen

Elke regel van een query valt in een van drie gevallen:

- Een regel die Obsidian kent en Plainva nog niet — bijvoorbeeld code (`filter by function`; Plainva voert nooit code uit notities uit), reguliere expressies (`regex matches`), afhankelijkheden (`is blocked`), presets of andere datumuitdrukkingen. Een aanwijzing boven de lijst noemt de regel en de reden; de regel wordt overgeslagen, dus de lijst kan meer taken tonen dan in Obsidian — of in een andere volgorde, bij `sort by`- en `group by`-regels.
- Een weergaveregel zonder tegenhanger in Plainva (`hide edit button`, `short mode`, …) wordt stilzwijgend aanvaard.
- Een regel die ook Obsidian afwijst (een typfout, door elkaar gebruikte haakjes, een onmogelijke datum) toont een fout met de regel en de reden, en geen lijst.

### Verschillen met Obsidian

- "Vandaag" is de kalenderdag.
- Notities met `plainva.tasks: false` tellen hier mee; Obsidian kent die eigenschap niet.
- Een in Obsidian ingesteld globaal filter en een globale query worden in de **Uitleg** genoemd, maar niet toegepast.
- Eigen statustekens (`[>]`, `[!]`, …) zijn in Plainva geen taken.

Dataview-blokken blijven gewone tekst.

## Zie ook

- [Notities & Markdown](Notes_and_Markdown.md) — takenlijsten schrijven in de editor
- [Zoeken](Search.md) — volledige-tekstzoekfunctie over de hele vault
- [Databases (.base)](Databases_Base.md) — databases op notitieniveau

## Afvinken in het overzicht

Een taak afvinken in het overzicht schrijft het vakje naar de bronnotitie en vernieuwt die notitie in de zoekindex voordat de lijst opnieuw wordt gelezen. De taak verdwijnt direct uit **Open** en komt niet terug uit een verouderde index.

<!-- accounts-tasks-2026-09-11 -->
## Taken met dezelfde titel apart houden

Taken van de aanbieder worden op identiteit gekoppeld. Afzonderlijke herhalingen krijgen eigen bestanden. Bestaande onterechte conflicten kunnen als aparte taken bewaard worden.

Deze bestanden horen bij verschillende taken. Terugkerende taken met dezelfde titel kunnen aparte instanties zijn. Beide inhouden blijven als aparte taken bewaard.

**Als aparte taken behouden** — Dit bestand blijft ongewijzigd: Huidig bestand  De conflictkopie blijft bewaard als apart bestand: conflictkopie

<!-- task-names-2026-09-24 -->
## Hoe taken van de aanbieder heten

Een taak die Plainva uit een takenlijst van je aanbieder spiegelt, heet zoals haar titel: „Tandarts bellen” wordt `Tandarts bellen.md` in de map van je takendatabase. Is de naam al bezet — door een eigen notitie of door een tweede taak met dezelfde titel —, dan krijgt de nieuwe taak het volgende vrije nummer, net als elke andere notitie: `Boodschappen 2.md`, `Boodschappen 3.md`.

Welke taak in welk bestand staat, zegt niet de naam, maar de frontmatter-markering (`plainva.pim`, zie de [Bestandsformaat-referentie](File_Format_Reference.md)). Daarom gebruikt Plainva een bestaande naam alleen opnieuw als het bestand daar dezelfde taak bevat, en maakt het nieuwe taken op elk apparaat in dezelfde volgorde aan — zo geven twee apparaten dezelfde nummers. Verandert de titel bij de aanbieder, dan werkt Plainva de kop van de notitie bij, maar hernoemt het bestand niet: links naar de notitie blijven werken. Je kunt de notitie altijd zelf hernoemen en verplaatsen; de markering houdt de koppeling in stand.

**Namen met een kenmerk opschonen.** Tussen 12 en 24 september 2026 voegde Plainva een kenmerk toe aan de naam van nieuwe taaknotities (`Tandarts bellen — 3f9a1c0b7d2e4a61.md`). Heeft je vault nog zulke namen, dan toont de takenweergave — op de desktop en op de telefoon — eenmalig een melding met de lijst oud → nieuw en het aantal links dat mee wordt aangepast. **Namen opschonen…** vraagt nog één keer om bevestiging en hernoemt de notities daarna naar hun titel, met nummers voor dezelfde titel zoals hierboven; links ernaar worden aangepast. **Verbergen** legt de melding opzij tot er weer zulke namen opduiken. Plainva herkent alleen namen die het zelf heeft gegeven: het kenmerk moet passen bij de markering in hetzelfde bestand. Er wordt nooit iets vanzelf hernoemd. Je andere apparaten ontvangen de hernoemingen als verplaatsing zodra ze dezelfde versie hebben; een oudere versie ziet daar in plaats daarvan verwijderde en nieuwe notities, en vraagt misschien of ze moet verwijderen of houdt de oude naam naast de nieuwe — werk die apparaten het liefst eerst bij. Op de desktop verschijnt de melding in het hoofdvenster.

<!-- task-lists-silent-2026-11-16 -->
## Als taken van de aanbieder niet verschijnen

Taken uit een takenlijst van je aanbieder worden notities in je **Standaard takendatabase**. Is er geen ingesteld, dan zegt een rustige regel dat één keer — boven de takenweergave en op de pagina van het account onder **Takenlijsten**, op de desktop en op de telefoon — met **Nieuwe database maken…**, dat er een maakt en instelt; de lijsten komen dan met de volgende synchronisatie. **Verbergen** haalt de regel weg voor deze vault op dit apparaat; hij komt alleen terug als er een takendatabase wordt ingesteld en later weer verwijderd. Zolang een apparaat zijn eerste synchronisatie doet, verschijnt er niets: de database of de instelling is dan misschien gewoon nog niet binnen. Een echte fout verschijnt daarentegen als waarschuwing met **Opnieuw proberen**: de takendatabase kan niet worden gelezen of noemt geen map voor nieuwe notities, voor een nieuwe taak kon geen notitie worden gemaakt, of op de telefoon is de index van de vault niet geopend. De waarschuwing verdwijnt zodra de taken doorkomen.

<!-- tasks-jex-2026-09-14 -->
## Tasks-metagegevens en herhaling

Desktop, mobiel en Live Preview herkennen ➕ aangemaakt, ✅ voltooid, 📅 vervaldatum (ook 📆 of 🗓), ⏳ gepland (ook ⌛), 🛫 start, 🆔 ID en 🔁 herhaling. Datums: YYYY-MM-DD. Bestaande ID’s blijven bij verplaatste regels; onbekende gegevens blijven in Markdown. Net als de Tasks-plug-in telt Plainva 📆, 🗓 en ⌛ alleen mee tussen de velden aan het einde van de regel; midden in de tekst blijven ze tekst. Zou bij het verwijderen van een vervaldatum een tweede vervaldatum de plaats innemen, dan laat Plainva de regel zoals hij is en meldt dat.

Alleen de Engelse regels `every [N] day/week/month/year[s] [when done]` (N: 1–999) zijn automatisch. Voltooien schuift één periode op, ook als die nog verlopen is; `when done` telt vanaf voltooiing. Afstanden tussen datums blijven behouden, begrensd op het maandeinde. Zonder datum blijft de opvolger ongedateerd. Complexe regels, afhankelijkheden, blok-ID’s, dubbele ID’s, ongeldige datums, ingesprongen inhoud, native herhaling en providertaken schakelen deze generator uit.

Afvinken voegt bij taken met metagegevens de voltooiingsdatum toe. Ondersteunde herhaling voegt zo nodig een ID toe en geeft de opvolger een eigen `pv-…`-ID. Het geheel is één Markdown-bewerking; Ongedaan maken herstelt die volledig. Heropenen en opnieuw afvinken behoudt de opvolger en zijn wijzigingen.

Native databasetaken slaan verlopen perioden nog steeds over. Een opgeslagen doelplan voorkomt dubbele opvolgers. Controleer bij een onbevestigde opvolger de takenmap; heropenen en afvinken kan een schrijffout hervatten. Bij een gewijzigde bron wordt geen afwijkende kopie geschreven: controleer de notities en maak de opvolger zo nodig handmatig. Een bevestigde en later verwijderde opvolger wordt niet hersteld.

## Taakfilters herstellen

Status, zoektekst, map, tag, vervaldatumfilter en zichtbaarheid van verborgen taken blijven per kluis op dit apparaat bewaard, ook na het openen van een notitie of opnieuw starten. “Filters herstellen” toont weer open taken zonder extra filters. Niet-beschikbare mappen en tags blijven zichtbaar en kunnen via hun keuzelijst worden verwijderd. De kluis vergeten wist deze weergavestatus. De standaard taakdatabase blijft de bestaande kluisinstelling; filters worden niet gesynchroniseerd.

<!-- planner-capture-2026-09-20 -->
## Planner, snel vastleggen, prioriteit en statussen

De takenweergave opent op **Vandaag**. De lijsten — op de desktop een balk links, op de telefoon een segment boven de lijst — zijn **Vandaag** (wat vandaag moet, met **Te laat** bovenaan), **Binnenkort** (de komende 14 dagen, per dag), **Inbox** (open taken zonder datum), **Alle** (de twee hierboven beschreven secties, met het filter **Open**/**Klaar**/**Alle**) en **Klaar**. Elke lijst put uit beide bronnen, de takendatabase en de selectievakjes in je notities, gesorteerd op prioriteit, dan tijd, dan titel. De overige filters gelden voor elke lijst, en de gekozen lijst wordt per vault onthouden. Op de desktop toont de balk ook de meest gebruikte tags als filters met één klik; op de telefoon leidt het scherm **Vandaag** naar de plannerlijst **Vandaag**.

Boven de lijsten staat het invoerveld; op de telefoon openen **+ Nieuwe taak** en de **＋**-knop het als een blad. Typ één regel — `Offerte versturen morgen 14:00 !!! #klant wekelijks` — en druk op Enter: Plainva maakt de taak aan in de takendatabase. Het herkent vandaag, morgen, overmorgen, dagen van de week, ‘over 3 dagen’, ‘volgende week’, datums in cijfers, een tijdstip (`14:30`, `2pm`), een ritme (dagelijks, wekelijks, maandelijks, jaarlijks, ‘elke maandag’, ‘elke 2 weken’), `!`, `!!` en `!!!` voor lage, gemiddelde en hoge prioriteit, en `#tags` — de woorden in de taal van de app, cijfers en tekens in elke taal. Alles wat herkend is, wordt in het veld gemarkeerd en eronder als verwijderbaar blokje getoond **voordat** er iets wordt opgeslagen; haal je een blokje weg, dan telt de tekst ervan gewoon weer mee als titel. Op de telefoon schrijven snelknoppen dezelfde woorden voor je. Noemt de takendatabase een providerlijst, dan bepaalt een chip of de taak ook daar wordt aangemaakt. Zonder takendatabase wordt de taak een selectievakje in de dagnotitie van vandaag, zoals Siri en Opdrachten er een aanmaken — bijvoorbeeld `- [ ] 10:15 Offerte versturen 📅 2026-11-06 14:00`, met tags, prioriteit en ritme als de tekens die Obsidian kent; het veld zegt dat en biedt **Takendatabase maken** aan.

**Prioriteit instellen** in het menu van een rij (rechtsklikken op de desktop, ingedrukt houden op de telefoon) biedt **hoog**, **gemiddeld**, **laag** en **geen**; een vlaggetje voor de titel toont dit. In de takendatabase is prioriteit een keuzekolom: een nu aangemaakte database heeft hem al, een oudere krijgt hem zodra je voor het eerst een prioriteit instelt — nooit door hem enkel te openen. Een selectievakje draagt op zijn regel het prioriteitsteken uit Obsidian: Plainva leest 🔺 en ⏫ als hoog, 🔼 als gemiddeld, 🔽 en ⏬ als laag, en schrijft ⏫, 🔼 of 🔽.

`- [/]` (**Bezig**) en `- [-]` (**Geannuleerd**) zijn ook taken. Ze krijgen een eigen vakje in de editor, in de leesmodus en in elke lijst; bezig telt als open, geannuleerd als afgerond. Een klik wisselt nog steeds alleen tussen open en klaar — hij rondt een taak die bezig is af en heropent een geannuleerde. **Status instellen** in het rijmenu zet de twee statussen; Plainva schrijft ze nooit uit zichzelf.

**De datum van een taak is de manier om hem te wijzigen.** Druk op de datum van een taak (binnen een dag: op het tijdstip) en de datumkiezer opent — op de desktop onder de datum, op de telefoon als blad. **Vervaldatum wijzigen** in het menu van de rij opent dezelfde kiezer; zo krijgt ook een taak zonder datum er een. Op de telefoon kiezen **Nieuwe taak** en de datumcel van een database hun dag uit dezelfde agenda, niet uit het datumwiel van het systeem. Een selectievakje in een notitie — in de editor, de leesweergave en het journaal — is op de telefoon op een vinger afgestemd. Een item van de takendatabase houdt zijn tijdstip, een selectievakje krijgt of wijzigt zijn `📅`-datum. Bij de kop **Te laat** verplaatst **Alles naar vandaag** alle te late taken in één keer naar vandaag. Beide worden bevestigd met een melding die **Ongedaan maken** aanbiedt. In het invoerveld stelt `[[` notities voor en `#` tags, net als in de editor: `Enter` of `Tab` neemt het gemarkeerde voorstel over, `Esc` sluit de lijst.

**Snelkeuzes en een tijd.** Boven de kalender staan **Vandaag**, **Morgen**, **Dit weekend**, **Volgende week** en **Geen datum**, elk met de weekdag. Dit weekend is de komende zaterdag — vandaag, als het zaterdag of zondag is; volgende week is de eerste dag van de volgende week, zoals ingesteld bij **Week begint op**. Onderaan heeft **Tijd** een schakelaar: uit, dan vervalt de taak de hele dag; aan, dan kies je ernaast de tijd. Een snelkeuze of een dag houdt een al ingestelde tijd; om alleen de tijd te wijzigen, druk je op **Klaar**. Een item van de takendatabase bewaart de tijd in zijn vervaldatum (`2026-10-26T10:00`). Een selectievakje in een notitie krijgt de tijd direct na zijn datum — `📅 2026-11-06 14:30`, de schrijfwijze uit *Herinneringen voor selectievakjes*; zet je de schakelaar uit, dan verdwijnt de tijd weer, en verder verandert er niets aan de regel. Obsidian leest zo'n tijd als deel van de beschrijving. Staat **Selectievakjes met een tijd** voor de vault uit, dan toont de kiezer die schakelaar onder de tijd — dezelfde instelling als bij de herinneringen. Toont de vervaldatumkolom van de database alleen dagen, dan biedt Plainva één keer **Omzetten naar datum & tijd** aan.

Meer manieren om een taak toe te voegen: **Nieuwe taak** in het systeemvakmenu op de desktop (wanneer Plainva op de achtergrond actief blijft), op Android de launcher-snelkoppeling **Nieuwe taak** (app-icoon ingedrukt houden), en op de telefoon **Als taak aanmaken** wanneer je iets met Plainva deelt — de tekst en de bijlagen komen terecht in de notitie van de taak. Hoe een taak met een tijdstip je eraan herinnert, staat beschreven onder [Agenda & externe taken](Calendar_and_Tasks.md). Op een iPhone of iPad nemen ook Siri en Opdrachten een taak aan (**Taak toevoegen**); Plainva maakt die aan zodra je de app de volgende keer opent — zie [De mobiele app](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Afvinken vanuit een widget

Het vakje in de widget **Vandaag** neemt een verzoek op: het vinkje verschijnt meteen, de notitie verandert bij het volgende openen van Plainva, en dan gebeuren ook de herhaling en de synchronisatie. Tot dan zegt de regel **wordt toegepast bij het openen van Plainva**. Een taak die je intussen hebt afgerond, verwijderd of verplaatst blijft ongemoeid. Op de iPhone vereist dit iOS 17; daaronder opent een tik op de regel de taak. Details: [De mobiele app](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Subtaken, opsommingen en wat vandaag klaar is

**Subtaken.** Een vakje dat onder een ander is ingesprongen, is zijn subtaak, zoals `show tree` in de `tasks`-blokken van Obsidian. In de lijsten **Vandaag**, **Binnenkort**, **Inbox** en **Klaar** draagt een taak haar subtaken ingesprongen onder zich — open en afgeronde, de afgeronde doorgestreept — en een pijl aan het eind van de regel klapt ze in. Een subtaak met een eigen datum staat ook op zijn eigen dag; een subtaak zonder datum staat onder zijn taak en niet nog eens apart in de **Inbox**. De lijst **Alle** houdt elk vakje in de volgorde van zijn notitie. Een taak met subtaken zegt hoeveel van zijn directe subtaken klaar zijn — **1 van 3 klaar** —, ook als **Subtaken** uit staat. Op de telefoon draagt de gekozen lijst zijn aantal, zoals **Vandaag** dat altijd doet.

**Opsommingen.** Gewone opsommingstekens die onder een taak zijn ingesprongen — vragen, aantekeningen — toont de regel onder de titel als voorvertoning van maximaal twee regels; de rest bewaart de notitie.

Beide staan aan tot je ze uitzet: **Subtaken** en **Opsommingen** staan bij de andere filters (selectievakjes op de desktop, chips op de telefoon) en worden samen met die onthouden.

**Vandaag klaar.** Onder **Vandaag** verzamelt een ingeklapte regel **Klaar (n)** wat vandaag is afgevinkt — een vakje op zijn afrondingsdatum `✅` (die Plainva bij elk vinkje schrijft), een item van de takendatabase op de dag waarop zijn notitie voor het laatst is gewijzigd, omdat een database geen eigen afrondingsdatum heeft. Een afgevinkt vakje zonder datum telt niet mee: niets zegt wanneer het is afgerond. De regel is dicht tot je hem opent; het apparaat onthoudt je keuze. Het scherm **Vandaag** toont niet wat klaar is: een taak die je daar afvinkt, verlaat de lijst **Zonder tijdstip** en staat dan in deze regel.

**Het vakje op de telefoon.** In de editor, in de leesmodus, in het onderdeel Taken en onder **Vandaag** tekent de telefoon elk taakvakje hetzelfde: groot en afgerond, gevuld met een vinkje als het klaar is, half gevuld bij **Bezig**, doorgestreept bij **Geannuleerd**. De desktop houdt zijn kleinere vakjes, gemaakt voor de muis.
