# Notities & Markdown

Laatst bijgewerkt: 2027-01-02

Elke notitie in Plainva is een gewoon Markdown-bestand (`.md`). Deze pagina legt uit hoe je comfortabel schrijft en wat er daadwerkelijk in het bestand terechtkomt — want juist dat maakt je notities draagbaar: elke teksteditor, Obsidian of een git-diff kan ze lezen.

## Het grondbeginsel: alles is tekst

Wat je in Plainva ziet — opgemaakte tekst, tabellen, eigenschappen, iconen — wordt opgeslagen als open tekst:

```markdown
---
type: Note
tags: [project]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Mijn project

Een **vette** gedachte met een link naar [[Andere notitie]].

- [ ] Eerste taak
```

Het blok tussen de `---`-regels heet **frontmatter** (YAML): daar staan de eigenschappen van de notitie. Daaronder volgt de gewone Markdown-tekst. Plainva-eigen weergave (icoon, headerkleur) staat gebundeld onder de sleutel `plainva:` — andere programma's negeren die gewoon.

## Schrijven in Live-voorbeeld

**Live-voorbeeld** is de standaardmodus: Markdown wordt gerenderd terwijl je typt, maar blijft op elk moment bewerkbaar.

### Het slash-menu

Typ `/` om het invoegmenu te openen: aan het begin van een regel, na een spatie, een haakje, een leesteken of een emoji; een `/` direct na een letter of cijfer, zoals in `en/of`, blijft een schuine streep. De knop ＋ op de telefoon en Ctrl+Spatie openen het menu overal. Het is gegroepeerd in secties:

- **Basisblokken** — Tekst, Kop 1–6, Opsomming, Genummerde lijst, Takenlijst, Citaat, Codeblok, Tabel, Scheidingslijn, **Datum**, **Tijd**, **Datum en tijd**, **Formule (LaTeX)**, **Mermaid-diagram**
- **Opmaak** — Vet, Cursief, Doorhalen, Inline-code, Markering, **Emoji**
- **Links & media** — Link, Interne link, Afbeelding (web), Interne afbeelding, Insluiten, Database insluiten, Inline-database aanmaken
- **Document** — Documenticoon, Headerkleur, Sjabloon invoegen
- **Callouts** — 13 varianten (Notitie, Info, To-do, Samenvatting, Tip, Succes, Vraag, Waarschuwing, Mislukking, Gevaar, Bug, Voorbeeld, Citaat)

### Meer schrijfhulpjes

- **Selectie-werkbalk** — selecteer wat tekst en een kleine balk biedt **Vet**, **Cursief**, **Doorhalen**, **Inline-code**, **Markering** en **Link** aan.
- **`@`-vermeldingen** — typ `@` ergens in de tekst om een **Datum** (Vandaag, Morgen, Gisteren of **Kies een datum…**, opgeslagen als ISO-datum), een link naar een **Notitie** of een **Database**-insluiting toe te voegen.
- **Datum en tijd** — de slash-opdrachten **Datum**, **Tijd** en **Datum en tijd** (`/datum`, `/tijd`, `/datetime`) schrijven de datum van vandaag als `YYYY-MM-DD` en de huidige tijd als `HH:mm`, de datum zoals `@` **Vandaag**, de tijd zoals het dagboek. Het is gewone tekst: die blijft zoals hij geschreven is en loopt niet met de klok mee.
- **Emoji** — het slash-commando **Emoji** (`/emoji`) opent een emojikiezer bij de cursor; of typ `:name` (bijvoorbeeld `:rocket`) voor inline-suggesties. In beide gevallen voegt Plainva het eigenlijke **emojiteken** in (draagbare Unicode), nooit een `:shortcode:` — zodat de notitie leesbaar blijft in Obsidian, op GitHub en overal elders. (Dit is iets anders dan het **Documenticoon** van de notitie, dat wordt opgeslagen in de frontmatter.)
- **Blokgrepen** — bij het overgaan met de muis verschijnt links van elke alinea een greep: sleep hem om het blok te verplaatsen, klik erop om **Blokacties** te openen (**Omzetten in** Tekst/Kop/Lijst/To-do/Citaat/Codeblok, **Dupliceren**, **Omhoog**/**Omlaag**, **Blok verwijderen**). Als je een lijst naast een andere lijst van hetzelfde soort sleept, voegt Plainva een onzichtbare scheidingsregel `<!-- -->` toe zodat beide lijsten gescheiden blijven — in Markdown zouden gelijksoortige lijsten anders ondanks de lege regel samensmelten (ook in Obsidian).
- **Tabellen** — weergegeven als widget met klik-om-te-bewerken-cellen. De celweergave rendert opmaak (**vet**, *cursief*, `code`, markering), klikbare links (`[[Interne link]]`, webadressen) en `<br>` als regeleinde; tijdens het bewerken zie je de ruwe tekst. Het tabelmenu biedt rijen/kolommen invoegen en verwijderen plus uitlijning (**Links uitlijnen**/**Centreren**/**Rechts uitlijnen**). De cel opent in een veld dat met de tekst meegroeit en afbreekt: **Enter** slaat op, **Shift+Enter** voegt een regeleinde toe (geschreven als `<br>`), **Esc** verwerpt. Een tabel mag ook in een citaat, een callout of een lijstitem staan; het **Live-voorbeeld** tekent hem daar als tabel, en wat je in een cel of via het tabelmenu wijzigt, schrijft Plainva op zijn plek, zonder de andere regels aan te raken. Laat onder de tabel een lege regel (in een citaat of callout een regel met alleen `>`): een regel direct eronder wordt een extra rij van de tabel, ook zonder `|`, zoals in Markdown.
- **Lijsten zetten zichzelf voort** (Enter voegt het volgende lijstteken in), codeblokken krijgen taalbewuste kleuraccentuering (ook in de leesmodus), geplakte inhoud wordt omgezet naar Markdown (smart paste), en koppen kunnen worden ingeklapt. Wat je in Plainva kopieert of knipt en weer in Plainva plakt, behoudt zijn Markdown: koppen, links, taken en ingesprongen lijsten; hetzelfde geldt voor een stuk dat je binnen een notitie sleept.
- **Lijsten invouwen** — een klik op het opsommingsteken van een item met subitems vouwt ze in; het teken krijgt de accentkleur en een „…” markeert de plek, een tweede klik vouwt weer uit. Het bestand verandert nooit. De tekens wisselen per niveau (• ◦ ▪) en vervolgregels staan precies onder de tekst van hun item — ook op de telefoon, waar het teken de enige vouwknop is.
- **Secties invouwen** — in het **Live-voorbeeld** staat achter elke kop waaronder iets staat een klein pijltje; een klik (op de telefoon een tik) vouwt de sectie in tot de volgende kop van hetzelfde of een hoger niveau, het pijltje krijgt de accentkleur en wijst opzij, een tweede klik vouwt haar weer uit. Met het toetsenbord gaat hetzelfde met `Ctrl+Shift+[` en `Ctrl+Shift+]` (macOS: `⌘⌥[` en `⌘⌥]`), ook in **Markdown-bron**. In een heel grote notitie die net geopend is, vouwt de sectie in zodra Plainva tot haar einde heeft gelezen. Het bestand verandert nooit, en zodra de notitie gesloten is, is alles weer uitgevouwen. Wat je aan het einde van een ingevouwen regel typt, komt in die regel; Enter begint een nieuwe regel onder de ingevouwen sectie; na een ingevouwen lijstitem, citaat of callout zet Enter daar de lijst of het citaat voort, zoals aan het einde van de laatste verborgen regel. Zou Enter die regel zelf veranderen, bijvoorbeeld een leeg lijstitem beëindigen, dan begint er in plaats daarvan een gewone regel, of klapt de sectie alleen open. Delete en de sneltoetsen om te verwijderen nemen vanaf daar niets verborgens mee: de sectie klapt eerst open, en de volgende druk verwijdert wat je ziet. Hetzelfde geldt voor het verplaatsen van regels (`Alt+↑`, `Alt+↓`) en het omwisselen van twee tekens (`Ctrl+T` op macOS): bij een ingevouwen regel klapt de sectie eerst open, en de volgende druk verplaatst wat je ziet. Is de hele sectie geselecteerd, dan verhuist die ingevouwen mee. Backspace verwijdert zoals gewoonlijk het laatste zichtbare teken. Brengen de inhoudsopgave, een link of de zoekfunctie je naar een plek in een ingevouwen sectie, dan vouwt die zichzelf uit. Koppen in citaten, callouts en lijsten hebben geen eigen pijltje; ze vouwen mee met hun blok.
- **Scrollpositie** — elke notitie opent waar je haar verliet; per apparaat onthouden, niet gesynchroniseerd.
- **Zoeken & vervangen** binnen de huidige notitie: `Ctrl+F` (zie [Zoeken](Search.md)).
- **Spellingcontrole** — standaard uit. Schakel ze in onder **Instellingen → App → Editor en notities** en verkeerd gespelde woorden worden onderstreept in notities, tabelcellen, e-mails, opmerkingen, journaalitems en taken; code, webadressen, sleutels en wachtwoorden worden nooit gecontroleerd. Plainva gebruikt de spellingcontrole van je systeem en de talen daarvan en brengt geen eigen woordenboeken mee. Zolang ze aan staat, opent een rechtsklik in zulke tekst het menu van het systeem met de suggesties in plaats van dat van Plainva; een tabelcel houdt haar tabelmenu. De instelling hoort bij dit apparaat. Op Linux komen de woordenboeken van het systeem, in de talen die het systeem gebruikt: wordt er niets onderstreept, installeer dan het Hunspell-woordenboek van je taal (bijvoorbeeld het pakket `hunspell-nl`) en start Plainva opnieuw.

## Links en backlinks

- **Interne links**: `[[Notitienaam]]` (wiki-link) — via het slash-menu of `@` met ingebouwde notitiezoekfunctie. Klassieke Markdown-links `[tekst](pad.md)` werken ook, zelfs naar een map, een afbeelding of elk ander bestand in de vault. Hoe links eruitzien kies je onder **Instellingen → App → Uiterlijk**: **Links naar notities** — wikilinks en Markdown-links in de vault — **Onderstreept**, **Getint**, **Alleen kleur** of **Subtiel**; **Links naar het web** **Onderstreept** of **Alleen kleur**. Standaard zijn beide onderstreept; een link naar een notitie die nog niet bestaat blijft in elke vorm gedempt en gestreept.
- **Hoe een link zijn notitie vindt**: Een wiki-link noemt een notitie bij haar **bestandsnaam** — waar dan ook in de vault, hoofdletters en kleine letters maken geen verschil — of bij haar pad, of alleen het einde daarvan (`[[Klanten/Brief]]`). Staat er in de eigenschappen van een notitie een `title`, dan leidt ook die titel naar de notitie; een bestand dat zo *heet* als de link gaat altijd voor. Hebben twee notities dezelfde naam, dan wint de notitie in dezelfde map als de notitie met de link, daarna die met het kortste pad — en een notitie met die naam op het hoogste niveau van de vault gaat voor beide. Wil je precies één plek noemen, schrijf dan een pad: `/Map/Notitie` vanaf het hoogste niveau van de vault, `./Notitie` of `../Map/Notitie` vanaf de map van de huidige notitie. Het antwoord is hetzelfde op de desktop en op de telefoon, in de graaf, in de backlinks en in databases. Kies je na `[[` of `@` een notitie, dan schrijft Plainva haar bestandsnaam en houdt een titel die anders luidt als linktekst (`[[Brief|Offertebrief]]`); hebben twee notities die naam, dan schrijft het het pad.
- **Hoe een Markdown-link zijn bestand vindt**: Een Markdown-link `[tekst](doel)` wordt eerst gelezen vanaf de map van de huidige notitie — `[Brief](Archief/Brief.md)` in `Projecten/Plan.md` is `Projecten/Archief/Brief.md`, zoals elke Markdown-lezer het leest. Ligt daar niets, dan leidt hij naar dezelfde plek als de wiki-link met dezelfde tekst: het pad vanaf het hoogste niveau van de vault, daarna de bestandsnaam of het einde van het pad ergens in de vault, als laatste de `title` van een notitie. Dus `[Brief](Brief.md)` en `[Brief](Brief)` vinden de notitie in elke map. `.md` mag wegblijven, hoofdletters en kleine letters maken geen verschil, en een spatie schrijf je als `%20` — of het doel gaat tussen punthaken: `[x](<Mijn brief.md>)`. `/Map/Bestand`, `./Bestand` en `../Map/Bestand` noemen precies één plek. Een doel dat op een slash eindigt, noemt een **map** (`[Archief](Archief/)`): de link opent de `index.md` van de map, of toont de map als die er geen heeft. Het antwoord is hetzelfde op de desktop en op de telefoon — in de editor en in de leesmodus, in tabelcellen, het journaal en opmerkingen —, in de graaf en in de backlinks.
- **Links naar een sectie**: `[[Notitie#Kop]]` opent de notitie bij die kop, `[[#Kop]]` springt binnen de huidige notitie, en `[tekst](#kop)` in GitHub-stijl doet hetzelfde — zowel de letterlijke koptekst als de slug (`cool-header`) worden opgelost; `[[Notitie#^id]]` bereikt een regel die eindigt op `^id`. Bij het typen van `[[Notitie#` worden de koppen van de notitie aangeboden. Een kop die niet meer bestaat zegt dat in een melding in plaats van niets te doen.
- **Doelen die nog niet bestaan**: Een wiki-link naar een notitie die nog niet is aangemaakt, wordt **gedempt met een gestreepte onderstreping** weergegeven (zowel in het live-voorbeeld als in de leesmodus). **Erop klikken maakt de notitie aan** en opent hem — in de map van de huidige notitie (of op het opgegeven pad als de link er een bevat, bijv. `[[Map/Nieuwe notitie]]`). Om eerst te worden gevraagd, schakel je **Instellingen → App → Editor en notities → Vragen voordat lege links worden aangemaakt** in. Een Markdown-link doet hetzelfde wanneer zijn doel een kale notitienaam is (`[x](Nieuwe notitie)`, `[x](Nieuwe notitie.md)`). Een Markdown-link die een pad, een map of een ander soort bestand noemt en nergens heen leidt, meldt dat het doel niet is gevonden en maakt niets aan.
- **Links naar buiten**: Plainva opent alleen weblinks (`http://`, `https://`), mailadressen (`mailto:`) en telefoonnummers (`tel:`) — uit een notitie, een tabelcel, een eigenschap van het type URL, e-mail of telefoon, het journaal of een mail. Elk ander schema (`javascript:`, `file:`, links naar andere apps zoals `obsidian://`) opent niet, en een melding zegt dat; op de desktop en op de telefoon.
- **Backlinks**: De sectie **Backlinks** in de rechterzijbalk toont welke notities naar de actieve notitie linken — gegroepeerd per bronbestand, met een teller bij meerdere voorkomens. Onder elk bestand staat elk voorkomen met de koppen en lijstitems erboven en de regel zelf; een klik springt er direct heen. Op de telefoon toont het contextblad van de notitie dezelfde plekken. De rijen staan op **Titel**; de sorteerknop erboven wisselt naar **Laatst gewijzigd** of **Aantal links**, dezelfde sleutel nogmaals kiezen keert de richting om, en de keuze wordt op dit apparaat onthouden. Elke vindplaats toont haar regel samen met de regel ervoor en erna, voor zover die bij dezelfde passage horen; de link zelf staat in de linkkleur, en een lange regel wordt rond de link ingekort (ook op de telefoon).
- **Hernoemen met linkzorg**: Wanneer je een bestand hernoemt in de bestandsboom, werkt Plainva elke link ernaartoe bij in de hele vault (ankers zoals `#Sectie` blijven behouden) en meldt: "N link(s) in M bestand(en) zijn bijgewerkt naar de nieuwe naam." Een link die de notitie bereikt via de `title` uit haar eigenschappen blijft zoals hij is — die titel verandert niet mee met de bestandsnaam.
- **Tags**: `#project` — of genest, `#project/website` — ergens in de tekst is een tag. Hij staat er als een kleine pil, tijdens het schrijven en tijdens het lezen, en een klik erop opent de notities die hem dragen (op de telefoon: een tik in de leesmodus). Wat als tag telt en hoe tags een kleur krijgen: [Zoeken](Search.md).

## Links naar een notitie van buitenaf

Elke notitie heeft een adres dat haar overal vandaan opent: een afspraak in de agenda, een taak in de lijst van je provider, een mail, een bladwijzer, een chat of een andere app:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Link kopiëren** zet dat adres op het klembord: op de desktop in het ⋮-menu van de notitie, het tabmenu en het contextmenu van de bestandsboom; op de telefoon in het menu van de notitie en in het blad van een bestand.
- **Bij een kop of een regel**: het blokmenu (de greep links naast een blok; op de telefoon het blokblad) en op de desktop het rechtsklikmenu van de editor bieden **Link kopiëren** — het adres van precies die kop of dat blok — en **Bloklink kopiëren** — een link voor je notities zoals `[[Plan#Doelen]]` of `[[Plan#^k3x9qa]]`. Een blok zonder ID krijgt er een: Plainva schrijft ` ^k3x9qa` (zes letters en cijfers) aan het einde van de alinea of het lijstitem, bij een tabel op een eigen regel eronder — alsof je het zelf had getypt, dus ongedaan maken haalt het weg. Frontmatter, codeblokken, formules en lege regels krijgen geen ID. In de editor staat een ID gedimd aan het eind van zijn regel, en zoals hij geschreven is zolang de cursor in die regel staat; de leesmodus verbergt hem.
- **Suggesties**: als je `[[Notitie#^` typt, verschijnen de blok-ID's die de notitie al heeft, met het begin van hun tekst.
- **In een afspraak**: **Notitie koppelen** in de afspraakeditor voegt `[Titel](plainva://open?…)` toe aan de beschrijving. Het voorbeeld van de afspraak toont dat als chip met de naam van de notitie; een klik opent haar.
- **Aangeklikt in Plainva**: een `plainva://`-link in een notitie, een mail, een afspraak of een taak opent de notitie in Plainva, op de desktop en op de telefoon. Hij gaat nooit naar het systeem.

Wat een link kan, en wat niet:

- Hij **opent** alleen. Hij maakt nooit een notitie, schrijft niets, voert niets uit en wijzigt geen instelling; parameters die Plainva niet kent, worden genegeerd.
- `vault` is de **naam** van de vault zoals Plainva die toont — nooit de map op de schijf. Op een ander apparaat werkt de link als de vault daar dezelfde naam heeft. Hoort de naam bij een andere vault op dit apparaat, dan vraagt Plainva eerst of het moet wisselen; heeft geen vault — of meer dan één — op dit apparaat die naam, dan zegt Plainva dat. Wie een vault hernoemt, breekt de links met de oude naam. Staat de vault niet op dit apparaat, maar staat de notitie in de geopende vault, dan vraagt Plainva of hij haar daar moet openen.
- `path` is het pad van de notitie in de vault. Is de notitie verplaatst, of hernoemd terwijl haar oude naam nog als `title` in haar eigenschappen staat, dan vindt Plainva haar volgens de regel van de wikilinks. Anders zegt het dat de notitie er niet is.
- `heading=` of `block=` (een van beide) springt naar een kop of een blok.
- Een link opent notities, databases, afbeeldingen en tekstbestanden — nooit een programma of een ander bestand dat het systeem zou openen. Bestanden en mappen waarvan de naam met een punt begint — verborgen bestanden, de eigen mappen van Plainva — worden nooit door een link geopend. Een link die op een vault wachtte, vervalt na een minuut.
- Links beginnen altijd met `plainva://`. De ontwikkel- en Labs-versies reageren op `plainva-dev://` en `plainva-labs://`, zodat ze de geïnstalleerde app nooit haar links afnemen.
- Het systeem leert het adres bij de installatie van Plainva (Windows-installer, macOS-app, deb- of rpm-pakket, Android, iOS). Een AppImage zonder desktopintegratie is niet aangemeld; links die je in Plainva aanklikt werken daar toch.

## Eigenschappen (frontmatter)

De sectie **Eigenschappen** in de rechterzijbalk toont de frontmatter van de notitie als formulier. Elke eigenschap is één rij: type-icoon, naam, waarde en aan de rechterrand wat de rij kan — een slot bij beschermde velden, en bij aanwijzen **Eigenschap verwijderen** en de opmerkingsballon. Waarden bewerk je ter plekke; ze lopen door naar een nieuwe regel in plaats van te worden afgekapt. Met **Eigenschap toevoegen** maak je nieuwe aan; elke eigenschap heeft een **Veldtype**:

| Groep | Typen |
|---|---|
| **Basis** | Tekst, Getal, Selectievakje, Datum, Datum & tijd |
| **Keuze** | Selectie, Status, Multiselectie |
| **Lijsten & relaties** | Lijst, Tags, Relatie |
| **Web & contact** | URL, E-mail, Telefoon |

Keuzetypen kunnen vaste opties dragen met een **Kleur** en (bij **Status**) een **Groep**/fase — deze optielijsten worden beheerd in databases (`.base`), zie [Databases (.base)](Databases_Base.md).

**Hernoemen:** de naam van een eigenschap wijzig je in haar rij — alleen in deze notitie. Waarde, opmerking en volgorde blijven, en een naam die de notitie al heeft (in welke schrijfwijze ook) weigert Plainva met een melding. Op de telefoon opent een tik op de eigenschap onder **Notitiedetails** → **Eigenschappen** haar blad, met onderaan **Hernoemen** (ook na lang drukken). Een kolom van een database hernoem je daarentegen in al haar notities, zie [Databases (.base)](Databases_Base.md).

Beschermd zijn de **OKF-systeemvelden** die Plainva beheert: `type` (de waarde is kiesbaar uit een vervolgkeuzelijst met bekende typen, naam/veldtype/verwijderen zijn vergrendeld) en — waar oudere notities het nog dragen — `okf_version` (alleen ter weergave; sinds OKF 0.2 hoort het veld alleen nog thuis in de root-`index.md`). Achtergrond: [OKF](OKF.md).

### Status, verouderd-melding en controlemarkering (OKF 0.2)

Vijf optionele eigenschappen uit OKF 0.2 laten een notitie zeggen waar ze vandaan komt en of ze nog geldig is — Plainva toont ze zonder enige instelling:

- **Statusbadge:** draagt een notitie `status: draft` of `status: deprecated`, dan toont de header van de notitie de badge **Concept** of **Afgeschaft**. `stable` blijft stil. Een eigen `status`-kolom met andere waarden (zeg `Open`) blijft ongemoeid — het is een gewone eigenschap en krijgt geen badge.
- **Verouderd-melding:** zodra `stale_after` is verstreken, verschijnt **Gemarkeerd als verouderd (sinds …)** boven de notitie, met **Eigenschappen openen**. De melding verandert niets aan de notitie; ze herinnert alleen.
- **Vertrouwen en herkomst:** een eigen sectie in het eigenschappenpaneel vat `generated` (Gegenereerd), `verified` (Geverifieerd), `sources` (Bronnen, klikbaar), `status` en `stale_after` (Verouderd na) samen en leidt daaruit een niveau af — **Niet geverifieerd**, **Door de machine bevestigd** of **Door een persoon beoordeeld**. Ze verschijnt zolang de AI op dit apparaat aan staat, of als de notitie zulke velden draagt.
- **Markeren als gecontroleerd:** de knop in die sectie voegt je naam met het huidige moment toe aan de verified-lijst (`human:<naam>`); Plainva vraagt de naam eenmaal per vault en bewaart hem alleen op dit apparaat (wijzigbaar onder **Instellingen → Vault → Notities en ordening → Opmerkingen → Je naam (opmerkingen en controles)**). Op de telefoon staat dezelfde actie in de contextkaart van de notitie.

Plainva zet `generated` en `sources` alleen waar het zelf notities aanmaakt — in de import, bij e-mail vastleggen, in de takensynchronisatie, wanneer je een antwoord van de AI bewaart met **Bewaren als notitie**, en wanneer de AI een notitie of een database-item aanmaakt (als concept dat jij aanmaakt, of meteen met **Direct toepassen**); een notitie die een externe agent aanmaakt, krijgt ook `generated`. De editor stempelt nooit, en bestaande notities krijgen geen stempel achteraf. Het veldcontract staat in de [Bestandsformaat-referentie](File_Format_Reference.md), de achtergrond onder [OKF](OKF.md).

## Documenticoon en headerkleur

Elke notitie kan een icoon dragen (Notion-achtig boven de titel, ook zichtbaar in tabbladen en de bestandsboom) en een kleurstreep over de volledige breedte:

- In Live-voorbeeld, ga met de muis boven de titel hangen: **Icoon toevoegen** / **Headerkleur toevoegen** (later: **Icoon wijzigen** / **Headerkleur wijzigen**) — of gebruik de slash-commando's **Documenticoon** en **Headerkleur**.
- De icoonkiezer kent twee modi — **Emoji** en **Iconen** — die je op dezelfde manier bedient: één kopzone, één zoekveld, **categorieën** (tabs) in beide modi en een sectie **Recent gebruikt** die een herstart overleeft.
- De set omvat ongeveer **400 geselecteerde iconen** in tien categorieën (Kennis & bestanden, Werk & taken, Techniek, Mensen & contact, Creatief & media, Dagelijks & thuis, Natuur & weer, Reizen & plaatsen, Geld & cijfers, Symbolen & toestanden). Zoeken werkt op namen en trefwoorden.
- In de iconenmodus kies je bovenaan een **kleur** — hetzelfde palet als de kopstrook, **A** voor de standaardkleur en de schijf met de kleurring (**Eigen kleur …**) voor een vrije waarde; die geldt voor het icoon dat je daarna aantikt. Hetzelfde raster zie je overal waar Plainva om een kleur vraagt, ook op de telefoon.
- Beide worden opgeslagen in de frontmatter onder `plainva:` (`icon`, `icon_color`, `header_color`) — pure weergave die andere programma's niet stoort.

## Sjablonen

Stel een **Sjablonenmap** in onder **Instellingen → Vault → Notities en ordening** (met **Map kiezen…** naast het veld kies je de map direct in de vault). Voeg sjablonen dan in via `Ctrl+Alt+T` of het slash-commando **Sjabloon invoegen**. Sjablonen bepalen de inhoud van nieuwe bestanden volledig — inclusief frontmatter: als een sjabloon een eigen `type` meebrengt, wint het sjabloon. Bij invoegen in een bestaande notitie blijft de frontmatter van het sjabloon achterwege — alleen de inhoud wordt ingevoegd.

**Plaatshouders**: sjablonen vullen benoemde plaatshouders in — geen scripts, geen expressies; niets daarvan voert code uit.

| Plaatshouder | Wat het invoegt |
| --- | --- |
| `{{title}}` | De titel van de notitie |
| `{{date}}`, `{{time}}` | Datum en tijd; met je eigen opmaak: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Een verschoven datum, combineerbaar met een opmaak |
| `{{yesterday}}`, `{{tomorrow}}` | De dag ervoor, de dag erna |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Die weekdag van deze of de volgende week; een opmaak volgt na een tweede dubbele punt: `{{weekday:monday:DD.MM.}}`. Wanneer de week begint, hangt af van je kalenderinstelling |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Een link naar de dagnotitie van vandaag, morgen of gisteren; met je eigen label: `{{daily+1:Morgen}}` — "vandaag" is de dag die volgens **De dag eindigt om** loopt; in een dag- of vergadernotitie de dag van die notitie |
| `{{folder}}`, `{{vault}}` | De map van de notitie, de naam van de vault zoals Plainva hem toont (de naam die je hem gaf, anders op de desktop zijn map) |
| `{{cursor}}` | Geen tekst — markeert waar de cursor daarna terechtkomt |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Vraagt je om tekst (weergegeven als *Label*) |
| `{{select:Label\|A,B,C}}` | Vraagt je met een lijst met keuzes |
| `{{date_prompt:Label}}` | Vraagt je om een datum |
| `{{selection}}` | De geselecteerde tekst — bij het invoegen van een sjabloon |
| `{{clipboard}}` | Het klembord — het komt aan als een **vooraf ingevulde vraag**, nooit onopgemerkt in de notitie |
| `\{{date}}` | De plaatshouder zelf, onopgelost |

**Taal van datums**: namen van weekdagen en maanden (`dddd`, `MMMM`) volgen de taal van de app — in een Duitse interface schrijft `{{date:dddd, D. MMMM YYYY}}` dus *Mittwoch, 29. Juli 2026*. De **bestandsnaam** van een dagnotitie blijft bewust Engels: die moet overeenkomen met het formaat waarmee hij is aangemaakt, anders vindt Plainva bestaande dagnotities niet meer terug.

**Invoegen in een dagnotitie**: een sjabloon dat je in een dagnotitie invoegt, vult `{{date}}`, `{{date+1}}` en `{{daily-1}}` met de dag van die notitie, niet met vandaag — net als wanneer de dagnotitie uit haar sjabloon wordt aangemaakt. `{{time}}` blijft de huidige tijd; in elke andere notitie is `{{date}}` vandaag.

Als een sjabloon iets vraagt, stelt Plainva **alle** vragen in één dialoogvenster, voordat de notitie wordt geschreven — of je nu invoegt of aanmaakt; annuleren maakt niets aan. Alleen bij notities die op de achtergrond ontstaan (bijvoorbeeld bij het synchroniseren van taken) wordt nooit iets gevraagd: daar blijven de antwoorden leeg. Een plaatshouder die Plainva niet kent, blijft zichtbaar staan — zo ziet een typefout eruit als een typefout.

**Op de telefoon** werkt dezelfde engine: de plaatshouders worden ingevuld, de vragen van een sjabloon verschijnen samen in één blad (annuleren maakt niets aan), en de koppelingen map → sjabloon en notitietype → sjabloon gelden ook daar — een notitie in `Projekte/` begint dus op beide apparaten hetzelfde. De koppelingen kun je ook op de telefoon maken (**Instellingen → Notities en ordening**), en `{{weekday:…}}` volgt daar de instelling **Week begint op** onder **Instellingen → Uiterlijk**; de instelling hoort bij de geopende vault en reist mee naar je andere apparaten, zodat hetzelfde sjabloon op beide dezelfde datum geeft.

**Instellingen die alleen voor het sjabloon gelden**: een sjabloon kan instellingen dragen die alleen op het sjabloon zelf slaan — dat zijn taken buiten het **Taken**-overzicht blijven, of bij welke databases het hoort. Een notitie die eruit ontstaat erft ze niet. Notities die je tot en met versie 0.8.5 uit een sjabloon hebt aangemaakt, kunnen ze nog dragen; de [FAQ](FAQ.md) legt uit hoe je ze vindt.

**Sjablonen per map**: onder **Instellingen → Vault → Notities en ordening → Sjablonen** koppel je een map aan een sjabloon — elke nieuwe notitie die daar wordt aangemaakt, start dan vanuit dat sjabloon, zonder dat je iets hoeft te kiezen. De koppeling geldt ook voor submappen; komen er meerdere overeen, dan wint het langste pad (`Projecten/Klanten` wint van `Projecten`). Op dezelfde manier koppel je een sjabloon aan een **notitietype**; dat geldt wanneer geen enkele mapregel de notitie dekt — map wint van type. **Nieuwe notitie vanuit sjabloon …** (rechtsklik in de bestandsboom, het opdrachtenpalet of de snelkiezer) laat je er expliciet één kiezen — dat wint van elke koppeling. De koppelingen leven in de instellingen, niet in de notities, en reizen via de instellingensynchronisatie mee naar je andere apparaten.

Sjablonen maken kan overal vandaan: de opdrachtenpalet (`Ctrl+P`) biedt **Nieuw sjabloon maken** (een nieuw sjabloon opent om te bewerken) en **Huidige notitie opslaan als sjabloon** (kopieert de open notitie naar de sjablonenmap). Sjablonen zijn gewone Markdown-bestanden — bewerk, hernoem of verwijder ze direct in de bestandsboom. Op de telefoon staan beide ook in het opdrachtenpalet (`>` in het zoekveld); voor de tweede open je het vanuit het **⋮**-menu van de notitie → **Opdrachten**.

## Dagelijkse notities

**Dagnotitie** (zijbalk) of een klik in de **Kalender** maakt de notitie van vandaag aan volgens het **Datumformaat voor dagnotities** in de ingestelde **Map voor dagnotities**, optioneel vanuit een sjabloon.

Een dagnotitie kan ook een **journaal** bevatten: korte items met een tijdstip (`- 14:05 Tekst`) onder de kop **Journal**, geschreven met `Ctrl+Shift+J` of **Journaalitem** en gelezen over alle dagen heen in de journaalweergave. Het zijn gewone lijstregels — zie [Journaal](Journal.md).

## Taken, formules, diagrammen en voetnoten

- **Taakvakjes**: `- [ ] taak` wordt overal weergegeven als selectievakje — en in **leesmodus** kun je erop klikken: Plainva schrijft `[x]` of `[ ]` terug in het bestand. Een afgeronde taak staat er gedempt en doorgestreept — in de notitie net als in de takenweergave.
- **Callouts**: een citaat dat begint met `> [!tip] Titel` (of een van de 13 varianten uit het slash-menu) staat er als één kaart — een fijne lijn in de kleur van de callout, een lichte tint en de titel in die kleur; zonder titel toont de kaart de naam van haar variant. Het ziet er hetzelfde uit in het live-voorbeeld, in de leesmodus en op de telefoon; een gewoon citaat houdt zijn balk.
- **Geneste lijsten**: vanaf het tweede niveau toont een fijne lijn onder elk bovenliggend punt welke items bij elkaar horen — in het live-voorbeeld en in de leesmodus.
- **Wiskunde (LaTeX)**: `$E = mc^2$` inline en `$$…$$` als blok worden in leesmodus ÉN in het live-voorbeeld als formule weergegeven (KaTeX). Staat de cursor in de formule, dan blijft de syntaxis zichtbaar; klik op een gerenderde formule om hem te bewerken. Alleen de broncodemodus toont altijd de ruwe syntaxis. Je hoeft het `$$…$$`-blok niet uit je hoofd te kennen — het slash-commando **Formule (LaTeX)** (`/katex`) voegt het in en plaatst de cursor erin. Een wikilink `[[…]]` blijft ook tussen dollartekens een link: staat hij in een formule, dan tonen leesmodus en het live-voorbeeld dat stuk als tekst met de link, niet als formule (bijvoorbeeld `$A[[1,2]]$`).
- **Mermaid-diagrammen**: een codeblok met de taal `mermaid` (het snelst via het slash-commando **Mermaid-diagram**, `/mermaid`) wordt in leesmodus en in het live-voorbeeld als diagram getekend — klik op het diagram om de code te bewerken:

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Voetnoten**: `Tekst[^1]` plus `[^1]: De voetnoot.` aan het einde — leesmodus rendert de verwijzing en het voetnotenapparaat met sprongmarkeringen. Het snelst gaat het via het slash-commando **Voetnoot** (`/footnote`): het voegt de eerstvolgende vrije verwijzing in en springt meteen naar de definitie aan het einde van de notitie.
- **Tasks-query's**: een codeblok `tasks` dat voor Obsidian is geschreven, wordt in het live-voorbeeld en in leesmodus als takenlijst getekend — de taken vink je daar direct af. De query zelf blijft ongewijzigd in de notitie; zie [Tasks-query's uit Obsidian](Tasks.md#tasks-querys-uit-obsidian).

## Tekst van rechts naar links

Arabisch, Hebreeuws, Perzisch en andere schriften die van rechts naar links lopen, zet Plainva automatisch van rechts naar links — alinea voor alinea, zonder instelling. Elke alinea, kop, lijstregel, citaatregel en tabelcel volgt de eerste letter na de Markdown-syntaxis: een alinea die met een Arabisch woord begint, loopt van rechts, een die met een Latijns woord begint van links, en één notitie mag beide mengen. Opsommingstekens, selectievakjes, de citaatbalk en de inspringing gaan met de tekst mee naar rechts; de `x` in `- [x]` telt niet als woord, dus een afgeronde taak blijft rechts. Een regel zonder letters (een getal, een nieuwe lege lijstregel) houdt de richting van de regel erboven.

- Dezelfde regel geldt in **Live-voorbeeld**, in **Markdown-bron** en in **Leesmodus**, op de desktop en op de telefoon, en op de kaarten van het **Prikbord** en het **Journaal**.
- Codeblokken, formules en de eigenschappen bovenaan een notitie blijven altijd van links naar rechts.
- De interface houdt haar taal en haar indeling: namen in de bestandsboom, in zoekresultaten en in lijsten blijven op hun plek en tonen alleen hun tekens in de juiste volgorde.
- Een alinea die met een Latijns woord begint (bijvoorbeeld een productnaam), loopt van links naar rechts. Begin haar met een woord in je eigen taal en ze draait om.

## Afdrukken en opslaan als PDF

Het **⋮**-menu van de editor en de opdrachtenpalet (`Ctrl+P`) bevatten **Afdrukken / Opslaan als PDF…**: afdrukken gebruikt altijd de leesweergave (vanuit live/bron schakelt Plainva daar eerst naartoe over). In het systeemdialoogvenster kun je in plaats van een printer "Opslaan als PDF" kiezen.

## Notitie exporteren

- **Exporteren als Markdown…** (**⋮**-menu van de editor of opdrachtenpalet): slaat via het systeemdialoogvenster een kopie van de notitie op naar een locatie naar keuze — bijvoorbeeld om de notitie aan een ander programma te geven. Gekoppelde bijlagen (afbeeldingen) worden niet meegekopieerd; als de notitie daarnaar verwijst, toont Plainva een korte melding. Heeft de notitie open annotaties, dan vraagt Plainva eerst **Annotaties meenemen?** — **Als lijst aan het einde (overal leesbaar)** of **Gemarkeerd in de tekst (CriticMarkup)**; de onzichtbare ankermarkeringen verdwijnen in elk geval.
- **PDF**: gebruik **Afdrukken / Opslaan als PDF…** (hierboven) en kies in het systeemdialoogvenster "Opslaan als PDF".

## Notitie openen in een andere editor

Je notities zijn gewone `.md`-bestanden, dus elke Markdown-editor kan ze openen. Het **⋮**-menu van de editor bevat **Openen in standaardapp**, waarmee de huidige notitie wordt doorgegeven aan het programma dat je systeem gebruikt voor Markdown-bestanden (Byword, MacDown, VS Code enzovoort). Plainva blijft het bestand in de gaten houden, zodat wijzigingen die je daar aanbrengt hier automatisch verschijnen.

## Afbeeldingen en bijlagen

- **Invoegen**: slash-commando's **Interne afbeelding** (zoeken & insluiten vanuit de vault) of **Afbeelding (web)** (via URL). Ook: **plak** eenvoudig een bestand vanuit het klembord (Ctrl+V) — een afbeelding net zo goed als een PDF of een spreadsheet. En je kunt **bestanden vanuit de bestandsverkenner naar de editor slepen**: afbeeldingen worden ingesloten (`![[…]]`), andere bestanden worden gekopieerd en gekoppeld (`[[…]]`). Waar deze bestanden terechtkomen is een instelling: **Instellingen → Jouw kluis → Notities en ordening → Bijlagenmap** (standaard `Attachments`, met een mappenbrowser). Laat leeg om ze naast de notitie te houden, zoals Plainva deed vóór deze instelling. De map reist mee met de instellingssynchronisatie, dus computer en telefoon bewaren bijlagen op dezelfde plek.
- **Bestand bijvoegen…**: het slash-commando **Bestand bijvoegen…** en dezelfde optie in het **⋮**-menu van de notitie openen het bestandsvenster van je systeem; op de telefoon staat het in het **＋**-blad als **Bestand van apparaat…**. Het bestand wordt naar de bijlagenmap gekopieerd — afbeeldingen worden ingesloten (`![[…]]`), al het andere wordt gekoppeld (`[[…]]`).
- **Geluid speelt af**: een ingesloten audiobestand (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) toont een speler in plaats van zijn naam — in de editor, in de leesmodus, op prikbordkaarten en in journaalregels. Toegevoegd geluid wordt daarom ingesloten als een afbeelding (`![[…]]`) en niet alleen gelinkt. Plainva speelt geen video af; een ingesloten `.mp4` verschijnt als bestandskaart (volgend punt).
- **Andere bestanden als kaart**: een ingesloten bestand dat geen afbeelding, geluid of notitie is — `![[Huurcontract.pdf]]`, een spreadsheet, een archief, een video — verschijnt als een kaart met naam, grootte en map, in de editor en in de leesmodus, op de computer en op de telefoon. **Openen** geeft het aan het systeem: op de computer opent het programma dat voor dat type is ingesteld, op de telefoon biedt het deelmenu de apps aan die het kunnen. Plainva toont geen pdf in de notitie. Een toevoeging zoals Obsidians `#height=600` achter de naam blijft in het bestand en verandert niets. Staat het bestand niet in de vault, dan zegt de kaart dat het niet is gevonden.
- **Insluitingen in HTML** — een insluiting tussen HTML-tags (`<p align="center">`, `<details>`) blijft in de editor tekst, net als in de leesmodus en in Obsidian, dat binnen HTML geen Markdown weergeeft. Laat een lege regel in het element staan en de afbeelding verschijnt.
- **Koppelen**: typ `[[` en Plainva stelt eerst notities voor, en daaronder, onder **Bijlagen**, de bestanden uit je kluis.
- **Bekijken**: afbeeldingsbestanden (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) openen in de ingebouwde afbeeldingsviewer met **Inzoomen**/**Uitzoomen**, **Passend** en **Ware grootte (1:1)**.
- **Bewerken**: de knop **Bewerken** opent de afbeeldingseditor met **Bijsnijden**, draaien/spiegelen, **Formaat wijzigen**, tekenhulpmiddelen (**Pen**, **Pijl**, **Rechthoek**, **Tekst**) plus **Ongedaan maken**/**Opnieuw**. Sla direct op of gebruik **Als kopie opslaan…**. Bewerkbare formaten zijn PNG, JPG en WebP; andere formaten openen alleen ter weergave.
- **Tekstbestanden** openen in Plainva zelf: `.txt`, `.csv`, `.json`, `.yaml`, broncode en dergelijke. Heeft je kluis er meer nodig, voeg de extensies dan toe onder **Instellingen → Je kluis → Notities en ordening → Meer tekstbestanden** — de lijst kan alleen toevoegen, nooit iets weghalen. Blijkt uit het begin van het bestand dat het toch geen tekst is, dan toont Plainva het niet en biedt het standaardprogramma aan: tonen en opslaan zou het bestand beschadigen. Hetzelfde geldt voor een bestand — ook een notitie — dat in een andere codering dan UTF-8 is geschreven, zoals Windows-1252: Plainva toont **Dit bestand is geen tekst** en schrijft er niets overheen. Een zo geopend bestand behoudt bij het opslaan zijn regeleindes en zijn BOM, net als een notitie — het is van jou, niet van Plainva. De enige uitzondering is een bestand met oude Mac-regeleindes (alleen een wagenterugloop): Plainva slaat het bij de eerste wijziging op met LF en meldt je dat. Terwijl je bewerkt, kleurt Plainva de tekst op basis van de bestandsextensie — dezelfde kleuraccentuering die een codeblok in een notitie krijgt. De notitiehulpmiddelen blijven uit: geen Live-voorbeeld, geen eigenschappenheader, geen `[[links]]`, geen "/"-menu. Zoeken en vervangen blijft, want dat is een tekstfunctie en geen notitiefunctie. Op de telefoon staat **Meer tekstbestanden** op dezelfde plek.
- Overige bijlagen openen met één klik in het standaardprogramma van het systeem — in de bestandsboom net zo goed als via een `[[koppeling]]`, een bladwijzer of de zoekfunctie.

## En Obsidian?

Alles blijft standaard Markdown met standaard frontmatter. Obsidian opent de bestanden volledig; het toont de gebundelde `plainva:`-sleutel als niet-bewerkbaar object in het eigenschappenpaneel — dat is bewust en onschadelijk.

## Zie ook

- [Databases (.base)](Databases_Base.md) — notities als tabel, bord of kalender
- [OKF](OKF.md) — wat `type`, de bundleversie en de OKF-0.2-velden betekenen
- [Zoeken](Search.md) en [Sneltoetsen](Keyboard_Shortcuts.md)

## Een selectie opmaken

Als een selectie meerdere regels omvat, worden **vet**, *cursief*, doorhalen, markeren en inline-code afzonderlijk op elke niet-lege regel toegepast. Voorvoegsels voor lijsten, citaten, koppen en taken blijven buiten de markeringen. Links blijven één regel omdat een meerregelig linklabel geen draagbare Markdown is.

Een ATX-kop en een GFM-taak zijn alternatieve bloktypen. Plainva schrijft daarom geen ongeldige combinatie. Inline-opmaak werkt in beide; gebruik `- [ ] **Belangrijke taak**` voor een opvallende taaktitel.

## Secties en blokken insluiten

`![[Notitie#Kop]]` toont de sectie en onderliggende koppen tot de volgende kop van hetzelfde of een hoger niveau. `![[Notitie#^block-id]]` toont de alinea, het lijstitem of het blok vóór een blok-ID op een afzonderlijke regel. Een gewone link `[[Notitie#^block-id]]` springt ook in de leesmodus naar die plek.

Gebruik bij herhaalde koppen een unieke koppenreeks (`#Project#Resultaat`) of een genummerd anker (`#resultaat-1`). Ontbrekende of dubbelzinnige doelen geven een melding; de bron blijft bereikbaar. De nestdiepte is begrensd en codevoorbeelden voeren geen insluitingen uit. Op de telefoon worden secties en blokken niet tot vier regels ingekort zoals de algemene notitievoorvertoning. Bestaande bestanden blijven ongewijzigd.

## Lijsten gebruiken

Een lijstitem klapt pas in na een voltooide tik of klik op het opsommingsteken. Slepen, scrollen, een afgebroken aanraking of een gebaar met meerdere vingers klapt het niet in. De inspringing blijft stabiel bij andere lettertypen en smalle vensters; brontekst, tabs en cursorpositie blijven behouden.

## Selectiewerkbalken blijven zichtbaar

Op de desktop volgt de opmaakwerkbalk je selectie tijdens het scrollen en houdt hij afstand van de schermranden; bij weinig ruimte wisselt hij van kant of verdeelt hij de knoppen over meerdere regels. Op de telefoon zweeft er niets boven een selectie, want daar verschijnt het menu van het systeem: tijdens het schrijven komen **Inline-code**, **Markering** en **Link** in de bewerkbalk zolang er tekst geselecteerd is; tijdens het lezen staan **Kopiëren**, **Alles selecteren** en de beschikbare bewerkings-, commentaar- en AI-acties in een balk onderaan het scherm, elk als symbool met een kort woord eronder.

## Eigenschappen aanvullen

Bij het toevoegen verschijnen bekende namen met type en gebruiksaantal. Bestaande en gereserveerde namen worden uitgesloten. Het type van de bijbehorende database gaat voor, daarna het indextype en het lokale typeregister. Suggesties voor tekst en lijsten komen uit de map van de notitie; “In de hele kluis zoeken” vergroot het bereik. Lijsten bieden afzonderlijke waarden. Ingestelde databaseopties blijven exclusief, ook bij een lege lijst. Vrije invoer blijft mogelijk; alleen een bevestigde bewerking verandert de notitie. Tekst en lijsten behouden hun type, in eigenschappen en databasecellen op desktop en mobiel.

### Afbeelding openen

**Afbeelding openen** is beschikbaar voor lokale afbeeldingen in leesmodus, livevoorbeeld en het contextmenu. Gebruik in de mobiele viewer twee vingers, dubbeltikken of de zoomknoppen; **Zoom herstellen** toont de hele afbeelding. Terug brengt je naar de notitie. Lang drukken behoudt de systeemacties en je kunt nog steeds een gebied selecteren voor een opmerking.

## Zeer grote notities

Een notitie kan zo groot worden dat een apparaat haar niet meer opgemaakt kan lezen: een tabel met duizenden rijen, een lijst met tienduizenden items, megabytes tekst in één alinea. Zodat ze toch op elk apparaat opent, leest Plainva dan de zwaarste delen als platte tekst. Op een computer ligt die grens ongeveer vier keer zo hoog als op een telefoon, die minder geheugen heeft. Boven de notitie staat **Deze notitie is erg groot. Een deel ervan wordt als tekst getoond.**; de ⓘ ernaast legt uit wat dat betekent, en **Ga erheen** brengt je in de editor naar de eerste zulke plek.

In deze delen ontbreekt alleen de opmaak: tabellen, lijsten, links en nadruk verschijnen als brontekst. Verder telt de tekst als elke andere: zoeken vindt hem, zijn links verschijnen in backlinks en de graaf, zijn tags en taken worden gevonden, en als je een notitie hernoemt, herschrijft Plainva ook zijn links. Staat ergens in zo'n notitie de tekenreeks `]:` – in een voetnoot (`[^1]: …`), een verwijzing (`[1]: https://…`), maar ook in code –, dan leest Plainva in alinea's met vierkante haken soms links en tags niet: wat een voetnoot of verwijzing elders in de notitie van die haken maakt, kan Plainva daar niet weten. Als je een notitie hernoemt, meldt Plainva het als het daar links laat staan. Koppen en eigenschappen blijven zo lang mogelijk behouden; een kop met een verwijzing zoals `[tekst][1]` kan in de inhoudsopgave, bij zoeken en als linkdoel verschijnen zoals hij geschreven is, als de kop zelf of de definitie in een als tekst getoond deel staat. Splits de notitie in meerdere en alles is weer opgemaakt.

Sommige delen leest Plainva zelfs niet in stukken; dan staat boven de notitie **Een deel van deze notitie wordt als tekst getoond, en de links daarin worden niet gelezen.** Dat gebeurt bij één alinea die daarvoor zelfs te groot is (vanaf ongeveer een kwart megabyte zonder lege regel, ook in een citaat; in een citaat waarvan de diepte per regel wisselt al vanaf ongeveer 100 kilobyte; op een computer liggen deze grenzen minstens anderhalf keer zo hoog), en bij een blok dat niet bij de punten van een lijst te splitsen is, zoals een lange lijst onder één enkel punt, en bij de rest van de notitie achter één regel van meer dan ongeveer 50 megabyte (op een computer ongeveer 200). Soms kan Plainva niet met zekerheid bepalen hoe een notitie is opgebouwd; dan is alles onder haar eigenschappen zo'n deel. De links van zo'n deel ontbreken dan in backlinks en de graaf, en bij het hernoemen van een notitie blijven ze zoals ze zijn; noemt zo'n deel de hernoemde notitie, dan meldt Plainva dat verwijzingen naar de oude naam kunnen blijven staan. Zoeken vindt het deel toch, en de taken erin worden gevonden; de tags vindt Plainva niet in elk zulk deel, zodat er geen verkeerde bijkomt. **Ga erheen** brengt je naar dat deel. Splits je de notitie in kleinere, dan wordt het weer gelezen – een lange alinea ook als je die met lege regels splitst, een lang citaat als je het in meerdere citaten splitst (met een helemaal lege regel, zonder `>`), een lange lijst onder één punt ook als je de punten een niveau hoger zet.

Terwijl je in zo'n notitie schrijft, blijft een deel dat als tekst wordt getoond tekst, totdat de notitie duidelijk kleiner is geworden: één teken laat het niet heen en weer springen tussen tekst en opmaak.

Het eerste inlezen van een zeer grote notitie kan langer duren dan voorheen, bijvoorbeeld als er veel koppen en taken zonder lege regel op elkaar volgen, of bij een lang citaat zonder lege regel, dat Plainva als tekst leest.

**Geheugen meten** onder **Over & diagnose** zoekt uit hoe grote notities je apparaat kan lezen: Plainva leest gegenereerde notities van toenemende grootte en onthoudt de grootste die het apparaat kon lezen. Het resultaat gaat naar de diagnose-export, zonder de inhoud van een notitie; het meten duurt tot een minuut. Beëindigt het apparaat de app tijdens het meten, dan toont Plainva daarna bij welke grootte ze stopte.
