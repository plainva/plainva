# Bestandsformaat-referentie

Laatst bijgewerkt: 2026-12-31

Deze pagina is het exacte, op-de-schijf-contract voor **elk bestand in een Plainva-vault**. Ze is zo geschreven dat een tool — een ander programma, script of KI-assistent — vault-bestanden rechtstreeks kan lezen en veilig bewerken, zonder de omweg via Plainva's gebruikersinterface. Gebruik je alleen de app, dan heb je deze pagina nooit nodig; de [overige handleidingpagina's](README.md) behandelen normaal gebruik.

Alles hier is puur UTF-8-tekst. Notities zijn Markdown met YAML-frontmatter; databases zijn YAML. Niets is eigendomsrechtelijk, niets is verborgen.

## Grondregels (eerst lezen)

1. **De notitie is de bron van waarheid. Een `.base` is alleen een weergave.** Eigenschaps-*waarden* staan in de frontmatter van de individuele notities — nooit in de `.base`. Om een waarde te wijzigen, bewerk je de notitie.
2. **Notities blijven Obsidian-native.** Schrijf in notitie-frontmatter uitsluitend eenvoudige scalars en lijsten (string, getal, boolean, ISO-datum, YAML-lijst). Schrijf nooit een genest object of een "actief/geselecteerd"-vlag in een notitie.
3. **Een `.base` gebruikt alleen Obsidians vijf top-level sleutels** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian begrijpt geen enkele andere top-level sleutel. Daarom staat alle Plainva-specifieke data onder geneste `plainva:`-subsleutels.
4. **Bewaar wat je niet begrijpt.** Onbekende sleutels moeten een lees-/schrijfronde ongewijzigd doorstaan. "Ruim" geen sleutels op die je niet herkent.
5. **Schrijf UTF-8. Een nieuw bestand krijgt LF-regeleinden en geen BOM; een bestand dat er al is, houdt wat het heeft.** Plainva doet hetzelfde: wat het aanmaakt, begint met LF en zonder BOM, en wat het aantreft, houdt zijn regeleinden en zijn BOM — bewerk je een notitie, dan veranderen alleen de regels die je hebt gewijzigd. Een bestand dat beide soorten regeleinden mengt, krijgt bij de eerste bewerking overal de soort die de meeste regels hebben. Een regeleinde dat alleen uit een wagenterugloop (CR) bestaat — wat oude Mac-bestanden hebben — wordt gelezen, maar niet bewaard: de eerste keer dat zo'n bestand wordt gewijzigd, slaat Plainva het op met LF (met CRLF als de meeste andere regeleinden CRLF zijn) en meldt je dat.

## De vault in vogelvlucht

Een vault is een gewone map. De bestandstypen die je tegenkomt:

| Bestand | Wat het is | Bewerkbaar als tekst |
|---|---|---|
| `*.md` | Een notitie: YAML-frontmatter + Markdown-tekst | Ja |
| `*.base` | Een databaseweergave over notities (YAML) | Ja |
| `index.md` | Het beheerde inhoudsoverzicht van een map (gereserveerde naam) | Ja, met zorg — zie [index.md](#indexmd-map-inhoudsopgave) |
| `log.md` | Gereserveerde naam, momenteel ongebruikt | Met rust laten |
| afbeeldingen, PDF's, … | Bijlagen | Nee (binair) |
| `.plainva/` | Plainva's interne map (back-ups, status) | **Nee — nooit aanraken** |

De gereserveerde namen `index.md` en `log.md` zijn nooit gewone notities; maak onder die namen geen gewone inhoud aan.

Bestanden en mappen waarvan de naam met een punt begint — zoals `.notities.md` of `.attachments/` — horen bij de kluis: Plainva houdt ze in zijn index en synchroniseert ze zoals elk ander bestand, maar toont ze niet, net als Obsidian. Ze verschijnen in geen enkele zoekopdracht, bestandslijst, graaf, suggestie, lijst met backlinks, tag- of takenlijst en in geen database. Een link die zo'n bestand noemt, opent het toch. Plainva's eigen `.plainva/` en Obsidians `.obsidian/` houden hun eigen regels.

---

## Notities (`.md`)

Een notitie is een Markdown-bestand. Een optioneel YAML-frontmatterblok (tussen twee `---`-regels) helemaal bovenaan bevat de eigenschappen; daarna volgt de Markdown-tekst.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

Een blok mag leeg zijn: `---` direct gevolgd door `---` is een blok zonder eigenschappen, niet twee scheidingslijnen — de tekst van de notitie begint op de regel erna. Plainva laat geen leeg blok achter: wordt de laatste eigenschap verwijderd, dan verdwijnen de twee `---`-regels mee. Ze blijven alleen staan als de tekst zelf met een `---`-regel begint, die anders als het begin van een blok zou worden gelezen. Een blok waarin alleen nog een opmerking staat, blijft staan, met de opmerking.

Een blok dat Plainva niet als eigenschappen kan lezen, blijft precies zoals het is: tekst tussen de twee `---`-regels die geen YAML is, of YAML dat een lijst is in plaats van `sleutel: waarde`-regels. Eén regel tekst, een getal of een verzameling (`!!set`) tussen de twee lijnen is ook zo'n blok: ook zoeken, links en databases lezen er geen eigenschap uit. **Eigenschappen** meldt dat in plaats van geen eigenschappen te tonen, en wijzig je bij zo'n notitie een eigenschap — daar, in een database, op een prikbord, in de takenlijst, of het pictogram en de kleur ervan —, dan verandert er niets, en Plainva meldt dat: **Eigenschap kon niet worden opgeslagen**, gevolgd door de reden. Corrigeer het blok in de tekst van de notitie, dan lukt de wijziging. Eén waarde in een onverwachte vorm maakt een blok niet onleesbaar: Plainva leest haar zoals ze er staat — een lege `tags:` is een notitie zonder tags, een getal tussen de tags (`- 2024`) is de tag `2024`, een getal als `title` is die titel, en een `timestamp` die een datum is, is een eigenschap als elke andere. `tag` en `alias` in het enkelvoud zijn gewone eigenschappen — zoals in Obsidian sinds 1.9 —, een tag is dus alleen wat onder `tags` staat.

### OKF-frontmattervelden

Plainva volgt OKF (Open Knowledge Format), een minimale conventie — momenteel **versie 0.2**. Eén top-level veld is verplicht, de rest is optioneel:

| Veld | Type | Betekenis |
|---|---|---|
| `type` | string | Welk soort document dit is (`Note`, `Daily Note`, `Project`, …). Het enige veld dat OKF daadwerkelijk vereist. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | zie hieronder | De vertrouwens- en levenscyclusvelden van OKF 0.2 — allemaal optioneel; zie "Vertrouwen en levenscyclus" direct na deze sectie. |
| `okf_version` | string | **Alleen de root-`index.md`**: de conventieversie die de hele vault volgt, bijv. `"0.2"` (tussen aanhalingstekens zodat YAML het als string behoudt). Plainva schreef dit veld tot en met OKF 0.1 nog in afzonderlijke notities; sinds 0.2 doet het dat niet meer. Bestaande vermeldingen zijn geen fout — de bundle-upgrade kan ze op verzoek verwijderen. |

Een bestand **zonder** `type` opent nog steeds prima; het is alleen "niet OKF-conform". Een `okf_version` die in een notitie ontbreekt — of er nog steeds in staat — is geen overtreding. Als je een nieuwe notitie aanmaakt, is het goede praktijk om `type` toe te voegen — meer is niet nodig. Zie [OKF](OKF.md) voor de volledige onderbouwing.

### Vertrouwen en levenscyclus (OKF 0.2)

OKF 0.2 voegt vijf **optionele** top-level velden toe waarmee een notitie kan zeggen waar ze vandaan komt, of iemand haar heeft gecontroleerd, en of ze nog geldig is. Plainva leest ze allemaal; het schrijft ze volgens vaste regels (zie hieronder).

| Veld | Vorm | Betekenis |
|---|---|---|
| `generated` | object `{ by, at }` | Wie de notitie heeft gemaakt en wanneer. `at` is een ISO 8601-moment in UTC (`2026-08-21T10:11:12Z`). |
| `verified` | lijst van `{ by, at }` | Wie de notitie heeft gecontroleerd. Een lijst, omdat elke controle wordt toegevoegd — de controlegeschiedenis blijft bewaard; de nieuwste vermelding telt. |
| `sources` | lijst van `{ resource, id?, title?, … }` | Waar de notitie van is gemaakt. `resource` is een identifier (een URL, `mid:<Message-ID>` van een e-mail, een bestandspad); verdere sleutels zijn toegestaan. |
| `stale_after` | datum (`2026-12-31`) of moment | Vanaf wanneer de inhoud als verouderd geldt. Pure informatie — Plainva toont een melding en verandert niets. |
| `status` | `draft` \| `stable` \| `deprecated` | De levenscyclusstatus. Uitsluitend deze drie waarden; `draft` en `deprecated` verschijnen als badge, `stable` blijft stil. |

**Actoren** (`by` in `generated` en `verified`) volgen een conventie: een persoon is `human:<naam>`, een programma is `<producent>/<versie>`. Plainva schrijft `plainva-import/<versie>`, `plainva-mail-capture/<versie>`, `plainva-task-sync/<versie>` en, voor de AI, `plainva-ai/<model>` — en, bij een controle, `human:<jouw naam>`. Maakt een andere schrijver de notitie aan, dan staat daar zijn kenmerk op dit apparaat: `mcp:<client>` voor een programma via de MCP-server van Plainva, `acp:<agent>` voor een externe agent, `script:<naam>` voor een script.

Voorbeeld van een geïmporteerde, later gecontroleerde notitie:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Schrijfregels — wie zet wat:**

- `generated` en `sources` worden alleen geschreven door Plainva's **machinale** schrijfpaden: de import (één moment per run; het importrapport draagt het ook), e-mail vastleggen (met `sources: [{ resource: "mid:<Message-ID>" }]` wanneer het bericht een stabiel Message-ID heeft), de takensynchronisatie (alleen wanneer die een notitie aanmaakt — een latere synchronisatie laat de stempel met rust), **Bewaren als notitie** bij een antwoord van de AI (met de gelezen pagina's, notities en afbeeldingen als `sources`) en elke notitie en elk database-item dat de AI, een programma via de MCP-server of een script als concept aanmaakt — of jij het concept aanmaakt of het meteen ontstaat met **Direct toepassen** (met `sources` waar het concept die noemt). Een notitie die een externe agent aanmaakt, krijgt alleen `generated`. Een wijziging aan een bestaande notitie stempelt nooit.
- `verified` wordt alleen geschreven door **Markeren als gecontroleerd** (desktop: de sectie **Vertrouwen en herkomst** van het eigenschappenpaneel; telefoon: de contextkaart van de notitie) — en dat voegt toe in plaats van te overschrijven.
- De editor raakt geen van deze velden ooit uit zichzelf aan, en **bestaande notities krijgen nooit achteraf een stempel**. Een ontbrekend veld betekent alleen: geen uitspraak.
- `status` en `stale_after` stel je zelf in (als eigenschap of rechtstreeks in de frontmatter). Een waarde buiten `draft`/`stable`/`deprecated` — zeg de `status: Open`-kolom van een takendatabase — is **geen** levenscyclusstatus maar een gewone eigenschap; Plainva toont er geen badge voor.
- Tools en scripts die notities aanmaken, zetten `generated` met hun eigen actor (`<jouw-tool>/<versie>`) en laten vertrouwensvelden die ze niet kennen ongewijzigd door een lees-/schrijfronde gaan.

### Serialisatie van eigenschapswaarden

Elke frontmatter-sleutel is één eigenschap. Schrijf de waarde in de native YAML-vorm voor het type ervan:

| Eigenschapstype | YAML-vorm | Voorbeeld |
|---|---|---|
| Tekst | scalar string | `title: Hello` |
| Getal | getal | `priority: 3` |
| Selectievakje | boolean | `done: true` |
| Datum | ISO-datumstring | `due: 2026-07-20` |
| Datum & tijd | ISO-datetimestring | `at: 2026-07-20T14:30:00` |
| Lijst | YAML-lijst van strings | `authors: [Ada, Alan]` |
| Tags | YAML-lijst van strings | `tags: [project, active]` |
| Selectie / Status | enkele scalar string | `status: Done` |
| Multiselectie | YAML-lijst van strings | `labels: [urgent, later]` |
| URL / E-mail / Telefoon | scalar string | `site: https://example.org` |
| Relatie (enkel) | wiki-link-**string** | `project: "[[Project Alpha]]"` |
| Relatie (meervoudig) | YAML-lijst van wiki-link-strings | `related: ["[[A]]", "[[B]]"]` |

De "actieve" waarde van een Selectie-/Status-eigenschap is precies die platte scalar. Het *palet van toegestane opties* en hun kleuren staan **niet** in de notitie — ze staan in de regerende `.base` (zie [Opties en kleuren](#opties-en-kleuren)). Zo blijft de notitie 100% Obsidian-native.

> Zet wiki-linkwaarden tussen aanhalingstekens (`"[[X]]"`). Ongequote `[[X]]` is in YAML een flow-sequence en wordt niet geparst zoals bedoeld.

### De `plainva:`-namespace in notities

Plainva-specifieke extra's voor notities zijn gebundeld onder één enkele `plainva:`-sleutel, zodat andere editors ze kunnen negeren:

| Sleutel | Waarde | Betekenis |
|---|---|---|
| `icon` | emoji-grafeem, of `lucide:<kebab-naam>` | Documenticoon (Notion-stijl) |
| `icon_color` | hexkleur (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tint voor een `lucide:`-icoon (emoji's negeren dit) |
| `header_color` | hexkleur | Headerstreep over de volle breedte |
| `tasks` | `false` | Sluit de selectievakjes van deze notitie uit van de [Taken-weergave](Tasks.md) |
| `templateFor` | lijst van wiki-links naar `.base`-bestanden | Wijst een **sjabloon** toe aan de genoemde databases (alleen relevant voor notities in de sjablonenmap) |
| `pim` | mapping (zie hieronder) | Anker die de notitie koppelt aan een externe afspraak, taak of e-mail |
| `events` | lijst van mappings (zie hieronder) | Koppelt een database-item aan de afspraak waarmee het in de agenda is gezet |
| `ai` | mapping `{cloud, web}`, elk `allow` of `deny` | AI-privacyregel van deze notitie (zie hieronder) |

Ze zijn allemaal optioneel. Schrijf je er geen enkele, laat dan de `plainva:`-sleutel helemaal weg. Ongeldige waarden worden bij het lezen genegeerd, nooit als fout behandeld.

`pim` is het anker van de PIM-integraties (zie [Agenda & externe taken](Calendar_and_Tasks.md) en [E-mail vastleggen](Email_Capture.md)). Het is een kleine mapping die Plainva schrijft wanneer een notitie een extern object spiegelt: `uid` plus waar het vandaan komt, en afhankelijk van het soort `calendar` (vergadernotities), `kind: task` + `list` (gesynchroniseerde taken) of `kind: email` + `mailbox` (vastgelegde e-mails). Tools moeten hem ongewijzigd bewaren; het anker verwijderen ontkoppelt de notitie alleen van het externe object (er wordt extern niets verwijderd). Voorbeeld:

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**Wat de herkomst beschrijft.** Voor een taak tellen `uid` en `list` — een `uid` is uniek bij ÉÉN provider, niet over twee heen. `provider` (`google`, `microsoft`, `caldav`) en `identity` (de geverifieerde account-identiteit, waar de provider die aanbiedt) bakenen het verder af, en beide overleven een herverbinding. `account` is de LOKALE account-id: Plainva schrijft hem nog steeds zodat oudere versies het anker kunnen lezen, maar vergelijkt hem niet meer — hij wordt bij elke verbinding opnieuw geslagen, en dat is precies waarom een opnieuw verbonden account zijn taken vroeger een tweede keer importeerde. Schrijf je zelf ankers, zet dan `uid` en `list`; `provider`/`identity` worden aanbevolen, `account` is niet nodig. `recurring: true` voegt Plainva aan een taakanker toe zodra het heeft gezien dat de aanbieder de taak laat terugkomen (afgerond, daarna onder dezelfde `uid` weer open met een latere datum — of, waar de aanbieder zelf zegt dat de taak zich herhaalt, zoals een herinnering op de iPhone, gewoon open onder dezelfde `uid` met een latere datum). De sleutel is puur informatief, wordt nooit vergeleken en mag worden verwijderd.

**De bestandsnaam hoort niet bij de identiteit.** Een gespiegelde taak heet zoals haar titel (`<titel>.md`, bij dezelfde titel `<titel> 2.md` enzovoort); gekoppeld wordt uitsluitend via het anker. Tools mogen het bestand hernoemen en verplaatsen zolang het anker blijft. Namen van de vorm `<titel> — <16 of 64 hextekens>.md` stammen uit de Plainva-versies van 12 tot 24 september 2026: de tekens zijn het begin van een SHA-256 over aanbieder, identiteit, lijst en `uid`. De takenweergave biedt eenmalig aan ze naar hun titel te hernoemen — alleen als de tekens bij het anker in hetzelfde bestand passen.

`events` wordt geschreven door **Aan agenda toevoegen** (zie [Agenda & externe taken](Calendar_and_Tasks.md)): één mapping per afspraak waarmee het item in de agenda is gezet. Voorbeeld:

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` is de id van de afspraak bij de aanbieder, `account` de lokale account-id en `calendar` de agenda waarin hij is aangemaakt. `dateField` noemt de eigenschap met de datum van het item: wordt de afspraak verplaatst, dan schrijft Plainva daar de nieuwe datum. `start` is de datum (`YYYY-MM-DD`) of datum en tijd (`YYYY-MM-DD HH:MM`) die daar het laatst is geschreven, in de kloktijd van het apparaat dat hem schreef. `at` is het begin van de afspraak als tijdstip in UTC, op de minuut, precies in de vorm `YYYY-MM-DDTHH:MM:00Z`. Plainva schrijft het alleen voor een afspraak met tijd waarvan het begin een vast tijdstip is, en nooit voor een afspraak van een hele dag of een zonder eigen tijdzone. Een verplaatsing wordt aan `at` afgemeten, dus dezelfde afspraak, gelezen in een andere tijdzone, is geen verplaatsing. Plainva neemt `at` alleen van de afspraak zelf, nooit uit `start`.

Tools moeten `at` ongewijzigd laten. Een item zonder `at` is geschreven voordat `at` bestond: Plainva vergelijkt `start` met de kloktijd van de afspraak en vult `at`, waar die overeenkomen, aan uit de afspraak. Een waarde die niet precies deze vorm heeft, geldt als afwezig. Een waarde in deze vorm die naar een ander tijdstip is veranderd, is niet van een echte te onderscheiden: de volgende synchronisatie houdt hem voor een verplaatsing en schrijft de werkelijke datum van de afspraak, `start` en `at`. De veranderde waarde wordt nooit de datum. Wie de datum-eigenschap of `start` met de hand verandert, schrijft niets naar de afspraak. Draagt het item `at`, dan laat de volgende synchronisatie beide staan tot de afspraak zelf verschuift. Zonder `at` (een afspraak voor de hele dag, een afspraak zonder eigen tijdzone, een ouder item) vergelijkt Plainva `start` met de tijd van de afspraak en schrijft bij een verschil de datum van de afspraak terug. Een item zonder geldige `uid` of `dateField` wordt genegeerd. Een item uit `events` verwijderen maakt de notitie alleen los van haar afspraak; bij de aanbieder wordt niets verwijderd.

`templateFor` is het veldcontract van de sjabloontoewijzing (zie [Databases (.base)](Databases_Base.md)): op een notitie in de sjablonenmap vermeldt het de databases waarvan het **Item**-menu het sjabloon standaard toont. Waarden zijn volledige wiki-links inclusief de `.base`-extensie — bare (`"[[Tasks.base]]"` komt overeen met het bestand met die naam in elke map, waardoor het een zuivere mapverplaatsing overleeft) of padgekwalificeerd (`"[[Projekte/Tasks.base]]"` komt overeen met precies dat pad). Plainva schrijft bare links en kwalificeert alleen wanneer er twee gelijknamige `.base`-bestanden bestaan. Een scalar in plaats van een lijst wordt getolereerd. Wanneer een item vanuit het sjabloon wordt aangemaakt, wordt `templateFor` — in tegenstelling tot de andere `plainva:`-sleutels — **niet** naar de nieuwe notitie gekopieerd.

### AI-privacyregel (`plainva.ai` en `.agent/`)

`plainva: { ai: … }` bepaalt waar de inhoud van de notitie heen mag als er AI bij komt kijken:

- `cloud: deny` — nooit naar een AI-ontvanger in de cloud: geen tekst, titel, bestandsnaam, linktekst of samenvatting ervan. Lokale modellen op het apparaat blijven toegestaan.
- `web: deny` — nooit in een taak die ook het web gebruikt.

```yaml
plainva:
  ai:
    cloud: deny
```

Regels voor hele mappen staan in `.agent/policy.yml`. De eigen waarde van de notitie wint, anders de dichtstbijzijnde mapregel:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Naast `cloud` en `web` kan een map `write: direct` dragen — **Wijzigen zonder te vragen**: de AI-assistent mag daar notities direct wijzigen en aanmaken. `write: ask` neemt dat terug voor een submap; zonder de sleutel vraagt elke map. Het is geen privacyregel en staat in geen enkele notitie.

`true`/`false` gelden als `allow`/`deny`; elke andere waarde wordt genegeerd en zet nooit iets open. De rest van de verborgen map `.agent/` — skills (`skills/<name>/SKILL.md`), geheugen en gespreksnotities — hoort bij de assistent van Plainva. Plainva volgt een nieuw of gewijzigd bestand daar pas als de gebruiker het op dat apparaat heeft goedgekeurd; een tool zou dus alleen in `.agent/` moeten schrijven als de gebruiker precies dat vraagt.

### Het geheugen van de assistent (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Twee Markdown-bestanden bevatten wat de assistent over de gebruiker moet weten: `.agent/active_memory.md` gaat mee in elk nieuw gesprek, `.agent/MEMORY.md` wordt opgezocht wanneer een vraag het nodig heeft. Een item is een lijstitem op het hoogste niveau (`-`, `*` of `+`); ingesprongen regels zetten het voort, koppen groeperen items, en een YAML-blok bovenaan het bestand en codeblokken worden overgeslagen. Wat Plainva over een item weet, staat in één HTML-commentaar erachter:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — de dag waarop het item is toegevoegd (`YYYY-MM-DD`).
- `by` — `user`, of `assistant` voor een concept dat de gebruiker heeft geaccepteerd.
- `source` — de titel van het gesprek waaruit een concept afkomstig is.
- `deny` — `cloud`, `web` of beide: de ontvangers voor wie het item wordt achtergehouden, zoals bij een notitie.

Een tool die een item schrijft, beperkt het tot één regel van hoogstens 500 tekens en laat de commentaren van andere items zoals ze zijn. Een commentaar dat beschadigd is — niet gesloten, twee keer aanwezig of met een regel die Plainva niet kent — houdt het item van elk model weg. Een item zonder commentaar heeft geen eigen regel, dus bij het herschrijven van een item mag een tool het commentaar nooit weglaten. Wat de assistent moet doen, staat hier niet: regels zijn tekstregels in `AGENTS.md`.

### Het leerlogboek (`.agent/logs/learning.md`)

Eén tekstregel voor alles wat uit een voorstel van de assistent is overgenomen — een nieuwe vaardigheid, andere instructies voor een vaardigheid, een regel in `AGENTS.md` — en voor elke terugkeer naar een eerdere versie van een vaardigheid: het tijdstip tot op de minuut, wat er is veranderd en de titel van het gesprek waaruit het komt. Plainva voegt tekstregels toe en leest er geen van terug.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

Het bestand is een lijst onder een kop en kan worden ingekort of verwijderd. Het bevat geen woord van het model dat het voorstel deed, en nooit zijn naam. Boven de 100.000 tekens laat Plainva de oudste regels van de lijst vallen.

### Links

- **Wiki-link:** `[[Notitienaam]]` — vault-breed opgelost via de notitienaam. Met een kop-anker: `[[Notitie#Sectie]]` — een klik opent de notitie **bij die kop**; `[[#Sectie]]` springt binnen de huidige notitie, en een slug in GitHub-stijl (`[[Notitie#cool-header]]`) wordt ook opgelost. Met een blokverwijzing: `[[Notitie#^id]]` voor een regel die eindigt op `^id`. Met weergavetekst: `[[Notitie|getoonde tekst]]`.
- **Hoe het doel van een wiki-link wordt opgelost** — hetzelfde voor een klik, een insluiting, een relatie, de graaf en de backlinks, op de desktop en op de telefoon. In deze volgorde: (1) een expliciet pad — `/Map/Notitie` vanaf de vault-root, `./Notitie` of `../Map/Notitie` vanaf de map van de notitie met de link — en voor zo'n doel niets anders; (2) het vaultpad zoals geschreven — een bestand dat precies zo gespeld is —, daarna de notitie op dat pad (`.md`); (3) het einde van het pad van een notitie: de bestandsnaam alleen of met mappen ervoor (`Klanten/Brief` vindt `Projecten/Klanten/Brief.md`); (4) een bestand dat geen notitie is (`plan.pdf`, `Tasks.base`, `LICENSE`), via zijn pad of het einde van zijn pad — na de notities, dus een doel zonder extensie is een notitie waar er een bestaat; (5) de `title` uit de eigenschappen van een notitie. Namen worden vergeleken zonder onderscheid tussen hoofdletters en kleine letters, en de samengestelde en de ontlede schrijfwijze van een letter gelden als dezelfde naam. Passen er meerdere bestanden: eerst de schrijfwijze zoals geschreven, dan het pad gelezen vanaf de map van de notitie met de link (bij een kale naam de notitie ernaast), dan het kortste pad, dan de alfabetische volgorde. De stappen 1 tot en met 4 zijn ook de manier waarop Obsidian een bestand vindt, al kan het een ander kiezen wanneer meerdere dezelfde naam hebben; een link via `title` (stap 5) werkt alleen in Plainva — daarom schrijven de keuzelijsten van Plainva de bestandsnaam.
- **Markdown-link:** `[tekst](doel)`. Het doel wordt eerst gelezen vanaf de map van de notitie met de link — het bestand dat precies zo gespeld is, daarna de notitie op dat pad (`.md`); ligt daar niets, dan wordt het opgelost als het doel van een wiki-link (stappen 2 tot en met 5 hierboven: het pad vanaf de vault-root, het einde van een pad, een bestand dat geen notitie is, de `title`). Een expliciet pad — `/Map/Bestand`, `./Bestand`, `../Map/Bestand` — noemt één plek, en er wordt niets anders voor geprobeerd. Een doel dat op `/` eindigt, noemt een map en leidt naar de `index.md` daarvan. De procentcodering wordt gedecodeerd (`Mijn%20brief.md`), punthaken en een titel worden gelezen zoals in CommonMark (`[x](<Mijn brief.md> "Titel")`), en de eerste `#` die er staat begint een fragment: met `[tekst](#cool-header)` of `[tekst](andere.md#cool-header)` landt de klik op de kop; een `#` die bij een bestandsnaam hoort, wordt als `%23` geschreven. Links in elk van de drie formaten van Obsidian — kortste pad, relatief pad, absoluut pad in de vault — worden zo opgelost; ligt er één bestand op het pad vanaf de map van de notitie met de link en een ander op hetzelfde pad vanaf de vault-root, dan neemt Plainva het eerste, zoals een Markdown-lezer buiten de app dat doet. Plainva zelf schrijft relatieve Markdown-links met procentcodering (mapoverzichten, voorbereide overzichten). Het antwoord is hetzelfde voor een klik, de graaf en de backlinks, op de desktop en op de telefoon.
- **Backlinks** worden automatisch afgeleid, ook uit frontmatter-wiki-links (dat is wat relaties als backlinks laat verschijnen).

---

### Afhankelijkheden (`blockedBy`)

Een gewone notitie-eigenschap — buiten de `plainva:`-naamruimte — volgens **RFC 9253**, het vocabulaire dat ook de TaskNotes-plug-in schrijft:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # wikilink naar de voorganger
    reltype: FINISHTOSTART        # vocabulaire uit RFC 9253
    gap: P1D                      # optionele vertraging, ISO 8601
```

- Sla **maar één richting** op (de opvolger noemt zijn voorgangers). De omgekeerde wordt afgeleid; een opgeslagen paar zijn twee feiten die elkaar kunnen tegenspreken.
- `reltype` mag `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` of `STARTTOFINISH` zijn. Plainva **evalueert en tekent alleen `FINISHTOSTART`**; de rest blijft onaangeroerd behouden.
- `gap` is een ISO-8601-duur en optioneel.
- Schrijf geen cyclus. Plainva weigert er een en noemt het pad dat hij zou sluiten.

## Databases (`.base`)

Een `.base`-bestand is YAML. Het bewaart een *weergave* over notities — welke notities (bronnen), hoe ze worden getoond (weergaven), hoe er wordt gefilterd en gesorteerd, en het kolomschema. Het bewaart **geen notitiewaarden**. Het formaat is compatibel met Obsidians Bases-plugin.

### Harde regels — bij een overtreding wijst Obsidian het hele bestand af

- **Alleen deze top-level sleutels:** `filters`, `formulas`, `properties`, `summaries`, `views`. Voeg nooit een andere top-level sleutel toe. (Historisch brak een top-level `columns:`-sleutel elk bestand — herintroduceer dat patroon niet.)
- **Elke weergave heeft een niet-lege string-`name`.**
- **Een `filters`-object draagt op elk niveau exact één van `and` / `or` / `not`** — nooit twee naast elkaar.

Plainva zelf herstelt oudere bestanden die tegen de laatste twee regels ingaan de volgende keer dat ze worden opgeslagen, maar een tool die rechtstreeks schrijft moet ze meteen goed hebben.

### Eigenschaps-identifiers: wanneer het `note.`-voorvoegsel gebruiken

Dit is de bekende valkuil, dus expliciet:

| Waar | Vorm | Voorbeeld |
|---|---|---|
| Sleutels van de `properties:`-map | met voorvoegsel | `note.status`, `file.name` |
| De `order:`-lijst van een weergave | met voorvoegsel | `[file.name, note.status]` |
| `sort[].property` van een weergave | met voorvoegsel | `note.due` |
| Binnen **filter**-expressies | **bare** | `status == "Done"` |
| Binnen `plainva`-subsleutels (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **bare** | `groupBy: status` |

Vuistregel: de *Obsidian-gerichte* structurele velden gebruiken `note.<key>` (en `file.<x>` voor ingebouwde velden zoals `file.name`, `file.folder`, `file.mtime`); alles binnen een **filterformule** of een **`plainva`-blok** gebruikt de bare frontmatter-sleutel.

### Top-level sleutels

- **`filters`** — welke notities tot deze database behoren. In Plainva staan hier alleen de **bronnen** (map/tag); eigenschaps-filtervoorwaarden worden per weergave opgeslagen onder `views[i].filters`. Zie [Filters](#filters).
- **`properties`** — het kolomschema, geïndexeerd op eigenschaps-id. Native Obsidian-subsleutels zoals `displayName` (kolomkoplabel) zijn toegestaan en blijven behouden; alle Plainva-rijkdom staat onder `properties[id].plainva`.
- **`views`** — een geordende lijst van weergaven. Elke heeft een `name` en een `type` nodig.
- **`formulas`** — een Obsidian-functie. Plainva maakt deze niet aan, maar bewaart ze ongewijzigd.

### De `plainva:`-subsleutelkaart

Alles wat Plainva-specifiek is, is namespaced. Drie plekken:

**`properties[<note.key>].plainva`** — per kolom:

| Sleutel | Waarde | Betekenis |
|---|---|---|
| `input` | een van de invoertypen hieronder | Het veldtype van de kolom |
| `options` | lijst van optie-objecten | Gecureerde waarden voor selectie/status/multiselectie |
| `relationBase` | vault-relatief `.base`-pad | Doeldatabase van de relatie (zie [Relaties](#relaties-het-tweezijdige-contract)) |
| `relationLimit` | `one` | Kardinaliteit: één enkele link. Weglaten = onbeperkt. |
| `reverseOf` | `{ base, property }` | Kenmerkt een **berekende omgekeerde-relatie**kolom (geen `input`) |
| `rollup` | `{ through, of, fn, where }` | Markeert een **berekende aggregatie**-kolom (geen `input`) — zie hieronder |
| `previousKeys` | lijst met eerdere kale sleutels (max. 8) | Hernoemspoor: een opmerking die aan deze kolom hangt, vindt hem na een hernoeming terug. Bewaren; nooit vermeldingen verzinnen. |

**`views[i].plainva`** — per weergave:

| Sleutel | Waarde | Betekenis |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Plainva-only weergavesoort (zie hieronder) |
| `groupBy` | bare eigenschapssleutel | Groeperingskolom van het bord |
| `dateField` | bare eigenschapssleutel | Startdatum voor kalender/tijdlijn |
| `endField` | bare eigenschapssleutel | Einddatum van de tijdlijn |
| `coverImage` | bare eigenschapssleutel | Omslagafbeelding-eigenschap van de galerij |
| `subItemsProperty` | bare eigenschapssleutel | Bovenliggende kolom (zelf-relatie) voor de subitem-verschachteling |
| `widths` | map van id → px | Kolombreedtes |
| `dateFormat` | string | Datumformaat per weergave (`default` is impliciet — weglaten) |
| `boardColorMode` | `column` | Bord: de hele kolom tinten met de kleur van zijn groep (`chip` — alleen de chip in de kop — is impliciet; weglaten) |
| `boardLaneBy` | bare eigenschapssleutel | Banen op het bord: de tweede groeperingsas |
| `boardWipLimits` | map van groepswaarde → getal | Bord: limiet voor onderhanden werk per kolom |
| `colorBy` | bare eigenschapssleutel | Balken in de tijdlijn en kaarten op het bord krijgen de optiekleur van deze eigenschap (op het bord gaat de eigen kleur van de notitie voor) |
| `pinboardOrder` | lijst van vault-relatieve paden | Handmatige volgorde van de NIET-vastgezette prikbordkaarten |
| `pinboardPinned` | lijst van vault-relatieve paden | Vastgezette kaarten; de lijstvolgorde is de sectievolgorde |
| `pinboardFilterBy` | `tags` of een bare multiselectie-sleutel | Labelbron van de chipbalk van het prikbord (`tags` is impliciet — weglaten) |

Naast het `plainva`-blok kan een weergave een native **`views[i].filters`**-object dragen — de **filters per weergave** (dezelfde eenwortelige `and`/`or`/`not`-grammatica als het dossierwijde `filters`). Plainva slaat hier eigenschaps-filterregels op, één set per weergave, zodat elke weergave onafhankelijk filtert; het dossierwijde `filters` behoudt dan alleen de bronnen. Obsidian past `views[i].filters` native per weergave toe.

**`views[0].plainva`** — dossierwijde sleutels, alleen toegestaan op de **eerste** weergave:

| Sleutel | Waarde | Betekenis |
|---|---|---|
| `fileIconColor` | hexkleur | Tint van het database-icoon (boom/tabbladen/header) |
| `newItemFolder` | vault-relatieve map | Waar de "Nieuw"-knop nieuwe items opslaat |
| `newItemTemplate` | vault-relatief `.md`-pad | Standaardsjabloon voor nieuwe items |
| `contextFilters` | lijst van kale eigenschapssleutels | Zelfreferentie-filters ("Deze notitie") — zie hieronder |
| `taskList` | `"<account-id> <lijst-id>"` | Taaklijst bij de provider waarin nieuwe taken ook worden aangemaakt — zie hieronder |

`contextFilters` is Plainva's equivalent van Notions "this page"-filter. Elk item is een eigenschapssleutel; wanneer de database in een notitie is ingesloten, worden de rijen ervan via die eigenschap afgestemd op die host-notitie (opgelost via de linkindex — een eigenschap die de link bezit of een gewone linkeigenschap komt overeen met rijen die naar de host verwijzen, een berekende omgekeerde kolom komt overeen met waarnaar de host zelf verwijst). Het wordt bewust **niet** in de native `filters` geschreven, dus negeert Obsidian het en toont alle rijen; ook los geopend in Plainva wordt het genegeerd (geen host) en toont de weergave alle rijen. Meerdere items worden met EN gecombineerd.

`taskList` geeft de taaklijst aan waarin een **in Plainva aangemaakte** taak ook bij de provider wordt aangemaakt (Google Tasks, iCloud-herinneringen, Microsoft). De waarde is de account-id en de lijst-id gescheiden door de **eerste** spatie — een CalDAV-lijst-id kan zelf spaties bevatten. Zonder de sleutel blijft een nieuwe taak een gewone notitie. Als de waarde niet meer oplosbaar is (account verwijderd, lijst verwijderd), gedraagt Plainva zich alsof de sleutel ontbreekt, in plaats van een andere lijst te gokken. Obsidian negeert de sleutel.

### Invoertypen

`plainva.input` is een van:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Een berekende **omgekeerde** kolom heeft **geen** `input` — ze wordt uitsluitend gekenmerkt door `reverseOf`.
Een **`rating`**-kolom houdt in het bestand een gewoon **getal** — `stemming: 4` — en wordt als punten getekend. Twee optionele subsleutels sturen dat:

```yaml
    note.stemming:
      plainva:
        input: rating
        ratingMax: 5        # 1 tot 10, standaard 5
        ratingGlyph: "★"      # één teken, standaard een punt
```

Sorteren en filteren gaan als bij `number`. Obsidian kent `rating` niet en toont de kolom als een getal — wat ze is.

**`file.day`** is een virtueel veld: de dag waar de **bestandsnaam** van een dagnotitie voor staat, volgens map en formaat van de kluis. Het staat in **geen enkele** notitie, wordt bij het bevragen berekend en is alleen-lezen; de enige plek waar het dienst doet is het `dateField` van een agenda- of tijdlijnweergave. Obsidian kent het niet — een weergave die het gebruikt blijft daar leeg.

### Aggregatie

Een **aggregatie**-kolom heeft ook **geen** `input`. Ze berekent een waarde uit de notities waar een linkkolom van DEZE database naar verwijst:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # een relatie- OF omgekeerde kolom van deze database
        of: status             # een eigenschap van de gekoppelde notities
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` is een van: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` wordt alleen weggelaten bij `count`. `where` is alleen toegestaan bij `countWhere` en `percentWhere`, waar het verplicht is.
- Een lege operand (`value: ""`) is de is-leeg-operator, precies zoals bij de filters.
- **De waarde staat in geen enkel bestand.** Schrijf ze nooit naar de frontmatter — ze wordt bij elke query opnieuw berekend, en een geschreven waarde zou vanaf de eerste wijziging fout zijn.
- Een onvolledige of onbekende aggregatie wordt bij het lezen **weggelaten** in plaats van als fout behandeld: de kolom blijft leeg, het bestand opent.
- Obsidian kent de sleutel niet en toont de kolom leeg. Het bestand blijft geldig.

### Opties en kleuren

Selectie-/Status-/Multiselectie-kolommen kunnen een gecureerde optielijst dragen. Elke optie:

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` is een **paletnaam**, geen CSS-kleur. Geldige namen: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Een onbekende kleur valt terug op een uit de waarde afgeleide kleur.

### Weergavetypen

`views[i].type` is op de schijf een native Obsidian-type. Plainva-only weergaven worden geschreven als `type: table` plus een `plainva.render`-hint, zodat Obsidian ze degradeert tot een gewone tabel:

| Je wilt | `type` op de schijf | `plainva.render` |
|---|---|---|
| Tabel | `table` | — |
| Lijst | `list` | — |
| Galerij | `cards` | — |
| Bord | `table` | `board` |
| Kalender | `table` | `calendar` |
| Tijdlijn | `table` | `timeline` |

### Filters

`filters` selecteert welke notities in de database zitten en grenst ze af.

**Bronvoorwaarden** bepalen het lidmaatschap:

- Map: `file.folder == "Path/To/Folder"` (vault-relatief; de rootmap is `""`).
- Tag: `file.hasTag("project")` (zonder voorloop-`#`).

Meerdere bronnen zijn gewoon meerdere items. Helemaal geen `filters` = elke notitie in de vault.

**Waar eigenschapsvoorwaarden staan:** op dossierniveau geldt `filters` voor elke weergave. Plainva slaat eigenschaps-filterregels in plaats daarvan **per weergave** op in `views[i].filters` (dezelfde eenwortelige structuur) en behoudt op dossierniveau alleen de bronnen, zodat elke weergave onafhankelijk kan filteren. Beide zijn geldig voor Obsidian; een tool mag beide schrijven. Een ouder bestand met eigenschapsvoorwaarden op dossierniveau blijft werken — Plainva verdeelt ze de volgende keer dat het wordt opgeslagen over elke weergave.

**Eigenschapsvoorwaarden** gebruiken bare eigenschapsnamen en deze operatoren:

| Operator | Expressie |
|---|---|
| is gelijk aan | `status == "Done"` |
| is niet gelijk aan | `status != "Done"` |
| bevat | `contains(labels, "urgent")` |
| bevat niet | `!contains(labels, "urgent")` |
| groter / kleiner | `priority > "2"`, `priority < "5"` |
| minstens / hoogstens | `priority >= "2"`, `priority <= "5"` |
| is leeg | `status == ""` |
| is niet leeg | `status != ""` |

**Structuur (eenwortelig!):** een van `and` / `or` / `not`, waarvan de items voorwaarde-strings zijn — of één niveau van geneste `{and:[...]}` / `{or:[...]}`-groepobjecten (Notion-stijl groepen). Voorbeeld met een bron, een voorwaarde en een OF-groep:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Een volledige, geannoteerde `.base`

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # source: notes in the Projects folder
properties:
  note.status:                             # column id is note.-prefixed
    displayName: Status                    # optional Obsidian column label
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # first view: also carries file-wide keys
    name: All projects                     # every view needs a name
    order: [file.name, note.status]        # order uses note.-prefixed ids
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # a board is a native table + render hint
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy uses the BARE key
```

---

## Relaties (het tweezijdige contract)

Een relatie koppelt notities aan elkaar. Dit is het meest foutgevoelige om met de hand te schrijven, omdat het zich over **drie** plekken uitstrekt. Zorg dat alle drie consistent zijn.

1. **De waarde staat in de frontmatter van de bronnotitie**, als wiki-link (of een lijst daarvan):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **De bron-`.base` declareert de relatiekolom** (`relationBase` = de doeldatabase; `relationLimit: one` voor een enkele link):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **De doel-`.base` kan de omgekeerde richting tonen** met een **berekende** kolom. De waarden ervan worden **nergens** opgeslagen — ze worden afgeleid uit de links van de bronnotities:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Uitgewerkt voorbeeld: Taken ↔ Projecten

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Resultaat: in `Projects.base` toont de berekende `tasks`-kolom van **Project Alpha** "Write proposal", omdat het `project`-veld van die taak ernaar terugverwijst. Merk op dat `Project Alpha.md` **geen** `tasks:`-sleutel heeft — de omgekeerde kant is berekend, nooit opgeslagen.

### Relatie-DON'Ts

- **Schrijf geen omgekeerde waarden in notities.** Een `reverseOf`-kolom is berekend. Een `tasks:`-sleutel in `Project Alpha.md` schrijven is fout en overleeft geen roundtrip.
- **Zorg dat linkdoelen resolven.** `"[[Project Alpha]]"` moet overeenkomen met een bestaande notitienaam, anders toont de link als defect.
- **Houd paden vault-relatief** met schuine strepen en zonder voorloop-`./` (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` is de bare bronsleutel** (`project`), niet `note.project`.

### Zelf-relaties en subitems

Voor een relatie waarvan het doel dezelfde database is, wijst `relationBase` naar diezelfde `.base`. Om kinderen onder ouders in een tabelweergave te nesten, zet je `views[i].plainva.subItemsProperty` op de bare bovenliggende-relatiesleutel. Cycli worden afgehandeld; met subitems uit blijven de rijen plat en de waarden behouden.

---

## `index.md` (map-inhoudsopgave)

`index.md` is een gereserveerde naam voor het inhoudsoverzicht van een map.

- **Alleen de root-`index.md` mag frontmatter dragen**, en alleen `okf_version` — de conventieversie die de vault volgt (momenteel `"0.2"`; het markeert de vault als OKF-actief). Een vault die nog `"0.1"` declareert, wordt getild onder **Instellingen → Vault → Onderhoud → OKF-formaat → Bundleversie → Bijwerken…**; het verouderde `okf_version`-veld kan in dezelfde stap uit de notities worden verwijderd. Een niet-root-`index.md` moet **frontmatter-vrij** zijn — frontmatter daar is een schending van de gereserveerde naam.
- Een Plainva-**beheerde** `index.md` eindigt met de marker `<!-- plainva:index generated -->` (een HTML-commentaar, onzichtbaar in de leesmodus). De aanwezigheid ervan betekent dat Plainva het bestand automatisch actueel houdt. Bewerk je zo'n bestand met de hand, bewaar dan ofwel de marker (en houd de gegenereerde vorm aan) of verwijder hem bewust om het bestand permanent over te nemen.
- Gegenereerde listings zijn secties van links in de vorm `* [Titel](relatief/url) - beschrijving`.

Genereer je een mapoverzicht met de hand, dan is de veilige keuze om de marker **niet** toe te voegen — dan zal Plainva het nooit overschrijven.

---

### Graaf-weergaven (`plainva.render: "graph"`)

Een graaf-weergave wordt opgeslagen zoals elke niet-native weergave: `type: table` plus de render-hint. De opties ervan staan in DEZELFDE `views[i].plainva`-namespace:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # relation property keys drawn as edges
      graphColorBy: status         # select/status property -> node color
      graphSizeBy: prio            # number property -> node size
      graphShowExternal: true      # include relation targets outside the view
      graphShowIncoming: true      # relaties uit ANDERE databases die hiernaar verwijzen (bijv. de taken van een project)
```

Alle graaf-optiesleutels zijn optioneel; laat ze helemaal weg als ze niet zijn ingesteld. Obsidian rendert hetzelfde bestand als een gewone tabel en mag geen fout geven.

Een **Bord**-weergave (`plainva.render: "board"`) kan daarnaast `views[i].plainva.boardColumnOrder` dragen — een lijst van groep-kolomsleutels (`__UNGROUPED__` markeert de kolom zonder waarde) die een handmatige kolomvolgorde onthoudt. Selectie-/Status-borden ordenen in plaats daarvan de `options` van de eigenschap opnieuw. Weglaten als niet ingesteld.

### De prikbordweergave (`plainva.render: "pinboard"`)

Een prikbord wordt opgeslagen zoals elke niet-native weergave: `type: table` plus de render-hint. De sleutels ervan staan in dezelfde `views[i].plainva`-namespace:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # handmatige volgorde van de niet-vastgezette kaarten
        - "Notes/Groceries.md"
      pinboardPinned:                 # vastgezet; lijstvolgorde = sectievolgorde
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # labelbron van de chipbalk; weglaten = tags
```

Regels: vastgezette paden worden niet herhaald in `pinboardOrder`. Kaarten die in geen van beide lijsten staan, renderen bovenaan, nieuwste eerst (aanmaaktijd). Items waarvan het bestand niet meer bestaat of de bronset heeft verlaten, worden genegeerd en bij de volgende keer opslaan opgeruimd. Wanneer een notitie wordt hernoemd of verplaatst, werkt Plainva de paden in beide lijsten automatisch bij; externe tools moeten hetzelfde doen. Obsidian negeert de sleutels en toont de weergave als een tabel.

## Niet-aanraken en veiligheid

- **`.plainva/`** bevat back-ups en interne status. Lees er nooit programmalogica uit en schrijf er nooit naar.
- **`.agent/`** bevat de AI-regels, skills en het geheugen van Plainva. Wijzig het alleen als de gebruiker precies dat vraagt, en respecteer `cloud: deny` en `web: deny` (zie de AI-privacyregel hierboven).
- **Onbekende sleutels zijn heilig.** Als je een `.base` of een notitie herschrijft, draag dan elke sleutel mee die je niet van plan was te wijzigen. Plainva zelf bewaart onbekende `.base`-sleutels via een interne rauwe kopie; een externe schrijver zou hetzelfde moeten doen (parsen → alleen wijzigen wat je bedoelt → serialiseren).
- **Waarden veranderen in de notitie, niet in de `.base`.** Om een cel te zetten, bewerk je de frontmatter van de notitie. De `.base` bepaalt alleen welke notities en kolommen worden getoond.
- **Voeg geen top-level `.base`-sleutels toe** boven `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Encoding:** UTF-8. Nieuwe bestanden: LF-regeleinden, geen BOM. Een notitie of tekstbestand dat al CRLF-regeleinden of een BOM heeft, houdt die — Plainva verandert ze niet, en een tool hoort dat ook niet te doen. De enige uitzondering is een `.base`: Plainva schrijft die opnieuw, met LF en zonder BOM, zodra de configuratie verandert. Een regeleinde dat alleen uit een wagenterugloop (CR) bestaat (oude Mac-bestanden), wordt gelezen, maar niet bewaard: Plainva slaat zo'n bestand met LF op zodra het dat bestand voor het eerst wijzigt.

## Zie ook

- [Notities & Markdown](Notes_and_Markdown.md) — hetzelfde materiaal vanuit de hoek van handmatig schrijven in de app
- [Databases (.base)](Databases_Base.md) — databases uitgelegd voor alledaags gebruik
- [OKF](OKF.md) — `type`, de bundleversie, de vertrouwensvelden van OKF 0.2, index.md en de vault-conversie

## Kleurstrook / Pictogram / Tags · hele notitie

Filter op kleurstrook, pictogram, tags van de hele notitie of de labeleigenschap van de prikbordweergave. Tags komen exact overeen: #work vindt niet #workshop of #work/child. Tekst en frontmatter worden samengevoegd. Waarden blijven uit de hele bron beschikbaar, ook zonder resultaten; onbekende pictogramnamen blijven bewaard.

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `bevat niet`: `!file.tags.contains("#work")`
- `is leeg`: `file.tags.isEmpty()`
- `is niet leeg`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Taakeigenschappen: tijd, prioriteit, herinnering, statussen

- **Vervaltijdstip.** De vervaleigenschap van een taak — de datumkolom van de database, `vervaldatum` in een Nederlandse vault — kan een tijdstip dragen: `vervaldatum: 2026-09-21T14:00`. Plainva leest het tijdstip ongeacht het type van de kolom; een kale dag (`2026-09-21`) en middernacht (`T00:00`) betekenen beide ‘geen tijdstip’. Een door Plainva aangemaakte takendatabase typeert de kolom als datum & tijd; een oudere behoudt zijn gewone datumkolom totdat je het eenmalige aanbod om over te schakelen accepteert. Naar Google, Microsoft en CalDAV reist een taak nog altijd met alleen zijn dag.
- **Prioriteit.** Een keuzekolom waarvan de naam in een van Plainva's tien talen ‘prioriteit’ betekent (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). De rang is de positie van de optie: eerste = hoog, tweede = gemiddeld, derde = laag; leeg = geen. De bewoording van de opties bepaal je zelf.
- **Uitzondering op de herinnering.** `remind: off` schakelt de herinnering van één taak uit; `remind: 30` herinnert 30 minuten voor het tijdstip (alleen zinvol bij een taak met een tijdstip). Zonder deze eigenschap gelden de instellingen.
- **Statussen van selectievakjes.** `- [ ]` open, `- [x]` klaar, `- [/]` bezig, `- [-]` geannuleerd. Bezig telt als open, geannuleerd als afgerond; een geannuleerde subtaak verlaat de telling `file.tasks`. Plainva schrijft `[/]` en `[-]` alleen wanneer je **Status instellen** kiest.
- **Prioriteitstekens op een selectievakje.** Gelezen: 🔺 ⏫ (hoog), 🔼 (gemiddeld), 🔽 ⏬ (laag). Geschreven: ⏫, 🔼 of 🔽, geplaatst voor het eerste datumveld.

<!-- journal-2026-09-20 -->
## Journaalitems

- **Waar.** Onder een kop van de dagnotitie waarvan de tekst de journaalkop van de vault is (instelling **Kop van het journaal**, standaard `Journal`); het niveau van de kop (`#` tot `######`) maakt niet uit. De sectie eindigt bij de volgende kop van het hoogste niveau van de notitie. Regels binnen codeblokken en HTML-commentaar zijn geen items.
- **Geschreven vorm.** `- HH:mm Tekst` — 24-uurs lokale tijd van het apparaat, één spatie, dan de tekst. Verdere regels van hetzelfde item zijn vervolgregels, ingesprongen tot de tekst. Een taakitem draagt het selectievakje vóór het tijdstip: `- [ ] HH:mm Tekst`.
- **Ook gelezen.** `HH:mm:ss`, een enkelcijferig uur (`9:05`), de opsommingstekens `*` en `+`, elke status van een selectievakje (`[ ]`, `[x]`, `[/]`, `[-]`), en lijsten met lege regels tussen de items. Een lijstregel zonder tijdstip is geen item en blijft onaangeroerd.
- **Volgorde.** Nieuwe items worden aan het einde van de sectie toegevoegd, vóór afsluitende lege regels; de lijst behoudt het opsommingsteken en de spatiëring die de notitie al gebruikt. Een ontbrekende kop wordt met de ingestelde tekst als `## Journal` aan het einde van de notitie toegevoegd, met één lege regel ertussen. Geen enkele bestaande regel wordt opnieuw opgemaakt; regeleindes (LF of CRLF) en de frontmatter blijven zoals ze zijn.
- **Samenvoegen.** Hebben twee apparaten aan dezelfde sectie toegevoegd, dan verenigt de synchronisatie de items op tijdstip — hele items, nooit losse regels; identieke regels eenmaal, bij een gelijk tijdstip de lokale eerst. Dat geldt ook wanneer beide apparaten de notitie hebben aangemaakt. Elk ander verschil is een conflict zoals voorheen.
- **Instelling.** `journalHeading` maakt deel uit van het instellingenprofiel van de vault, naast de map en het formaat van de dagnotitie, zodat elk apparaat dezelfde kop leest.
