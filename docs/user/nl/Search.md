# Zoeken

Laatst bijgewerkt: 2026-12-28

Plainva biedt drie manieren om te zoeken: volledige-tekstzoekfunctie over de hele vault, de snelkiezer om bestanden te openen, en zoeken & vervangen binnen een notitie.

## Volledige-tekstzoekfunctie in de vault

Het veld bovenaan de zijbalk doorzoekt titels en inhoud in de hele vault. Een lokale volledige-tekstindex (SQLite FTS5) wordt bij het openen opgebouwd en bij bestandswijzigingen bijgewerkt. Zoeken werkt offline.

Zoeken reageert terwijl je typt: woordvoorvoegsels leveren al treffers op ("Projec" vindt "Projectplan") — je hoeft niet op Enter te drukken. De **X** rechts in het veld wist de huidige zoekopdracht (of druk op `Esc`); de zijbalk toont dan weer de normale bestandsboom.

In het Chinees, Japans, Thai en andere schriften zonder spaties tussen woorden vindt de zoekfunctie een term overal in de tekst: `議事録` vindt "今日は会議の議事録を書いた", `搜索` vindt "全文搜索". Ook Latijnse woorden midden in zulke tekst worden gevonden ("Plainva" in "…でPlainvaを使った").

De zoeklijst toont afzonderlijke vindplaatsen met een tekstfragment, het pad van koppen en het regelnummer. Een rij opent precies de gekozen vindplaats; meerdere treffers in dezelfde notitie staan apart. De teller telt alleen reeds geladen resultaten. Je kunt meer vindplaatsen laden. Pijltjestoetsen verplaatsen de selectie en Enter opent deze. Laden, lege resultaten en fouten worden vermeld; nieuwe invoer verwerpt verouderde antwoorden. Als een gewijzigde vindplaats niet meer eenduidig te herkennen is, verschijnt een melding. Dezelfde vindplaatsen zijn beschikbaar in de snelkiezer en mobiel zoeken. Teruggaan naar zoeken op de telefoon herstelt de zoekopdracht, geladen resultaten en lijstpositie. De treffers komen op **Relevantie**, tenzij je met de sorteerknop naast het zoekveld (op de telefoon: in de balk van het zoekscherm) **Laatst gewijzigd**, **Titel** of **Pad** kiest; meer laden houdt de gekozen volgorde aan. Op de telefoon blijft het sorteerblad open tot je op **Klaar** tikt: nog eens op de gekozen volgorde tikken draait de richting om.

Het zoekveld werkt ook op de andere zijbalkweergaven: in **Tags** filtert het de tagslijst, in **Bladwijzers** de bladwijzers.

### Zoekoperatoren

- `"exacte zin"` — aanhalingstekens laten de woordvolgorde exact overeenkomen. Dit werkt ook als zoekopdracht naar een heel woord: `"plan"` vindt "plan" maar niet "planning". In schriften zonder spaties veranderen aanhalingstekens niets: zulke tekst heeft geen woordgrenzen.
- `-term` — sluit notities uit die de term bevatten (werkt ook met zinnen: `-"oude versie"`).
- `path:map` — alleen bestanden waarvan het pad de tekst bevat (bijv. `path:Projecten`; met spaties: `path:"Mijn Map"`).
- `tag:naam` — alleen notities met die tag, inclusief geneste tags: `tag:project` vindt ook `#project/intern`. `tag:#project` werkt ook.
- Operatoren kunnen ontkend worden (`-path:Archief`, `-tag:klaar`) en vrij gecombineerd worden met zoektermen: `plan tag:project -concept`.
- Meerdere termen worden met EN gecombineerd. Speciale tekens zoals `- ( ) : *` binnen termen zijn onschadelijk — Plainva behandelt de invoer letterlijk.

## Zoeken op betekenis

Met een lokaal model vindt zoeken notities ook op wat ze betekenen — niet alleen op hun woorden, en over talen heen: een Nederlandse vraag vindt een Engelse notitie die hetzelfde zegt. Het model rekent op dit apparaat; je notities en de vectoren die eruit berekend zijn verlaten het nooit.

Schakel het in onder **Instellingen → AI**, op de kaart **Zonder model op dit apparaat** (AI moet aan staan). De regel **Zoeken op betekenis** toont het gebruikte model, met **Wijzigen…**: de modelkeuze en de meting staan achter die knop. Kies een model — **Granite Embedding Multilingual R2 (97M)** wordt aanbevolen — en Plainva toont grootte, bron, licentie en een geschatte duur voordat er iets wordt gedownload. Elk bestand komt uit een vaste versie op huggingface.co en wordt gecontroleerd met zijn SHA-256; aanmelden is niet nodig. Voordat de eerste notitie wordt verwerkt, controleert Plainva of het model op dit apparaat goed rekent.

In plaats van een pakket kun je **Eigen provider** kiezen: dan berekent het **Zoekmodel** (onder **Meer modellen** op de kaart **Modellen**) de zoekgegevens — elk embeddingmodel dat je provider aanbiedt, bijvoorbeeld `text-embedding-3-small` bij OpenAI, `gemini-embedding-001` bij Gemini of `nomic-embed-text` in Ollama. Met Ollama of LM Studio verlaat niets je computer. Bij een cloud toont het overzicht één keer wat daarheen gaat — elke notitie die je privacyregels doorlaten, nu en bij elke wijziging, en je zoekvragen — en **Blijvend goedkeuren** start het; **Goedkeuring intrekken** in de instellingen stopt het. Notities die je regels van de cloud weghouden, blijven buiten, en in een versleutelde workspace rekent alleen een pakket of een server op deze computer. Antwoordt onder dezelfde naam een ander model — een nieuwe `ollama pull`, een verhuisde server —, dan merkt Plainva dat vóór de volgende notitie en berekent de vectoren opnieuw in plaats van twee modellen te mengen. Is de provider niet bereikbaar, dan antwoordt zoeken met de woorden en zegt dat. **Niet in gebruik op dit apparaat** toont pakketten en vectoren van modellen die je niet meer gebruikt; **Verwijderen** ruimt ze op.

**Dit apparaat meten** (naast **Pauzeren** terwijl een model rekent) toetst dit apparaat aan de budgetten waaraan Plainva zich houdt: de eerste doorloop over 5.000 secties, een gewijzigde notitie die opnieuw gevonden wordt, een zoekopdracht over 20.000 secties, het geheugen van de app op zijn piek en de download. Er wordt gemeten met voorbeeldtekst, nooit met je notities, en het verwerken wacht zolang; **Resultaten kopiëren** zet de cijfers op het klembord — bijvoorbeeld voor je feedback op de bèta.

Zolang een model actief is, biedt de kop van de zoekresultaten **Woorden**, **Betekenis** en **Beide**:

- **Woorden** is de volledige-tekstzoekfunctie hierboven.
- **Betekenis** toont de notities waarvan de secties het dichtst bij je vraag komen; een resultaat opent bij die sectie.
- **Beide** (standaard) rangschikt de resultaten van woorden en betekenis samen.

Bij **Betekenis** en **Beide** verschijnt elke notitie één keer, en een klein label zegt wat haar vond: **Woorden**, **Betekenis** of **Woorden en betekenis**. Zoekoperatoren (`path:`, `tag:`, `-term`) beperken ook de resultaten op betekenis. De keuze geldt voor dit apparaat.

Plainva verwerkt de notities op de achtergrond, de laatst gewijzigde eerst; een notitie die je bewerkt volgt een paar seconden nadat je stopt met typen. Tot dan wordt ze alleen via haar woorden gevonden — een resultaat op betekenis komt nooit uit de oude tekst van een notitie. Een regel onder de resultaten toont hoe ver dat is en biedt **Pauzeren**. Op de telefoon wordt alleen verwerkt terwijl Plainva open is. **Verwijderen (met de vectoren)** in de instellingen verwijdert het model en alles wat het heeft berekend.

### Verwante notities

Naast de open notitie toont Plainva tot drie notities die er inhoudelijk dicht bij liggen maar er nog niet mee gelinkt zijn — op de computer in de sectie **Verwant** van de rechterzijbalk, na **Backlinks**; op de telefoon in het tabblad **Verwant** van het blad bij de notitie. Ze komen uit de vectoren die zoeken op betekenis al op dit apparaat bewaart: er wordt niets verstuurd, ook niet naar een eigen provider. Een hint verschijnt alleen als een notitie duidelijk boven de rest van de vault uitsteekt; kopieën en gedeelde sjabloontekst tellen niet mee. De meeste notities hebben daarom geen hint, en de sectie verdwijnt dan.

Elke hint noemt de twee secties die het dichtst bij elkaar liggen — bijvoorbeeld ‘Productie ↔ Draaidagen › Verdeling’ — en de notities waar beide naar linken. **Waarom deze hint?** toont het begin van beide secties (een klik springt erheen); **Niet nuttig** verbergt precies dit paar op dit apparaat en verandert niets aan het zoeken. **Pauzeren voor deze notitie** en **Pauzeren in deze vault** staan in het menu van de sectie, op de telefoon onder de lijst. **Verwante notities tonen** onder **Instellingen → AI**, op de kaart **Zonder model op dit apparaat**, zet de hints op dit apparaat uit; daar hervat je ook een gepauzeerde vault of gepauzeerde notities en haal je verborgen hints terug.

## Snelkiezer

`Ctrl+O` of `Ctrl+K` opent de snelkiezer: typen, navigeren met de pijltoetsen, openen met `Enter`. Zonder invoer toont hij de lijst **Recente bestanden** — de snelste manier om tussen je huidige notities te springen. Treffers kun je ook direct in een nieuw tabblad openen (de voettekst van het dialoogvenster toont de bijbehorende toetsen).

De overeenkomst is fuzzy: `prjplan` vindt ook "Project Plan" — de letters hoeven alleen in volgorde voor te komen, en woordbegin telt extra. En als de notitie nog niet bestaat, toont de lijst **'…' aanmaken**: `Enter` maakt hem meteen aan (in de vault-root) en opent hem — typ een naam, druk op Enter, begin met schrijven.

Onder de naams-treffers toont de snelkiezer bovendien de groep **Inhoud**: notities waarvan de tekst overeenkomt met je invoer, met een gemarkeerd fragment van de vindplaats. Het openen van zo'n treffer springt meteen naar de vindplaats in de notitie — net als bij de zijbalkzoekfunctie.

## Zoeken & vervangen in de notitie

`Ctrl+F` opent de zoekbalk van de editor (in Live-voorbeeld en broncodemodus):

- **Zoeken** met `Enter`/**volgende** en **vorige** door de treffers; **alle** markeert elke vindplaats.
- Opties: **hoofdlettergevoelig**, **heel woord**, **regex**.
- **Vervangen**: enkele treffers **vervangen** of **alles vervangen**.

### In de hele vault

`Ctrl/Cmd+Shift+F` (of **Zoeken en vervangen in de vault** in de opdrachtenpalet) doorzoekt alle notities tegelijk. Voer een term in, druk op **Zoeken**, en de treffers verschijnen gegroepeerd per notitie met telkens een regel context. Typ een vervanging, vink notities uit die je wilt overslaan, en **Vervangen in N notities** herschrijft de rest — elke notitie wordt veilig teruggeschreven (atomair geschreven, met een snapshot), zodat een verouderd voorbeeld nooit nieuwere inhoud kan overschrijven. Hoofdlettergevoelig, heel woord en regex werken hier ook; in regexmodus zijn `$1`/`$2`-terugverwijzingen beschikbaar in de vervanging.

Elke treffer toont twee regels: **voor** met de vindplaats en **na** met het resultaat — bij een reguliere expressie worden `$1`-verwijzingen opgelost, zodat de wijziging te controleren is voordat er iets wordt geschreven. Een ongeldige expressie wordt bij het veld benoemd in plaats van als lege lijst; is er niets gevonden, dan zegt de lege toestand wat je kunt nakijken. Tijdens het vervangen zie je de voortgang en kun je **Annuleren** — al geschreven notities blijven geschreven en worden genoemd. Op de telefoon toont elke treffer dezelfde twee regels.

**Op de telefoon** doe je hetzelfde via het vergrootglas in de kopregel, daarna `>` en **Zoeken en vervangen in de vault**: treffers staan per notitie gegroepeerd en ingeklapt, zodat een term met veertig treffers de actie niet bedelft; tik een notitie aan om erin te kijken, vink de notities uit die je wilt overslaan, en de knop noemt zijn eigen bereik (**Vervangen in 2 notities**). Verlaat je de app, dan stopt een lopende vervanging bij de volgende notitie — al geschreven notities blijven geschreven en worden genoemd.

## Tags

De zijbalkweergave **Tags** toont alle `#tags` van de vault met trefferaantal; een klik toont de **Bestanden met #tag**. Tags werken in de tekst (`#project`) en in de frontmatter (`tags: [project]`). Het zoekveld van de zijbalk filtert ook de tagslijst.

In de notitie staat een tag als een kleine pil — tijdens het schrijven en tijdens het lezen; de tekst zelf blijft `#project/website`. Een klik op de pil (op de telefoon: een tik in de leesmodus) opent de notities die de tag dragen. Wat als tag telt, is overal hetzelfde — in de taglijst, in een taak en bij het hernoemen: een `#` aan het begin van een regel of na een spatie, gevolgd door letters, cijfers, `_`, `-` of `/`. Alleen cijfers zijn geen tag (`#42` blijft een nummer), en alles binnen code of een link evenmin. **Tags kleuren** onder **Instellingen → App → Uiterlijk** geeft elke tag een kleur die uit zijn naam volgt; geneste tags delen de kleur van hun bovenste tag. De instelling hoort bij dit apparaat en slaat niets op in je notities.

**Een tag hernoemen** werkt in de hele vault ineens: rechtsklik op een tag in de weergave **Tags** en voer een nieuwe naam in. Plainva herschrijft de tag overal — in de tekst van notities (`#tag` en de geneste `#tag/child`-tags) en in de frontmatter (`tags:`) — en schrijft elke betrokken notitie terug via hetzelfde veilige pad. Tags die de naam toevallig alleen bevatten (bijvoorbeeld `#area/tag`) blijven ongemoeid. Staat de tag in de tekst van een notitie, dan moet de nieuwe naam er een zijn die Plainva daar als tag leest: letters, cijfers, `_`, `-` en `/`, en niet alleen cijfers. Een tag die alleen in de eigenschappen staat, neemt elke naam zonder spaties aan die de eigenschappen als deze ene tag lezen. Bij elke andere naam meldt Plainva dat en hernoemt het niets.

## Navigeren binnen een notitie

De **Structuur** in de rechterzijbalk toont alle koppen van de actieve notitie — een klik springt naar de plek. Voor het springen tussen notities helpen ook **Backlinks** (wie hierheen linkt) en de knoppen **Terug**/**Vooruit** van de editor.

## Zie ook

- [Sneltoetsen](Keyboard_Shortcuts.md)
- [Databases (.base)](Databases_Base.md) — gestructureerde zoekopdrachten over eigenschappen in plaats van volledige tekst
