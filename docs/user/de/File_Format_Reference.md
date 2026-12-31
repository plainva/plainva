# Dateiformat-Referenz

Stand: 2026-12-31

Diese Seite ist der genaue Formatvertrag für **jede Datei in einem Plainva-Vault**, so wie sie auf der Platte liegt. Sie ist so geschrieben, dass ein Werkzeug — ein anderes Programm, ein Skript oder ein KI-Assistent — Vault-Dateien direkt lesen und sicher bearbeiten kann, ohne den Umweg über Plainvas Oberfläche. Wenn Du nur die App nutzt, brauchst Du diese Seite nie; der normale Gebrauch steht in den [übrigen Handbuchseiten](README.md).

Alles hier ist reiner UTF-8-Text. Notizen sind Markdown mit YAML-Frontmatter; Datenbanken sind YAML. Nichts ist proprietär, nichts versteckt.

## Grundregeln (zuerst lesen)

1. **Die Notiz ist die Wahrheit. Eine `.base` ist nur eine Ansicht.** Die *Werte* der Eigenschaften stehen im Frontmatter der einzelnen Notizen — nie in der `.base`. Um einen Wert zu ändern, bearbeitest Du die Notiz.
2. **Notizen bleiben Obsidian-nativ.** In Notiz-Frontmatter schreibst Du ausschließlich einfache Skalare und Listen (String, Zahl, Boolean, ISO-Datum, YAML-Liste). Niemals ein verschachteltes Objekt oder ein „aktiv/ausgewählt"-Flag in eine Notiz.
3. **Eine `.base` nutzt nur Obsidians fünf Top-Level-Schlüssel** (`filters`, `formulas`, `properties`, `summaries`, `views`). Jeder weitere Top-Level-Schlüssel wird von Obsidian nicht verstanden. Alles Plainva-Spezifische liegt deshalb unter verschachtelten `plainva:`-Unterschlüsseln.
4. **Erhalte, was Du nicht verstehst.** Unbekannte Schlüssel müssen einen Lese-/Schreib-Zyklus unverändert überstehen. Räume keine Schlüssel „auf", die Du nicht kennst.
5. **Schreibe UTF-8. Eine neue Datei bekommt LF-Zeilenenden und kein BOM; eine vorhandene behält, was sie hat.** Plainva hält es genauso: Was es anlegt, beginnt mit LF und ohne BOM, und was es vorfindet, behält seine Zeilenenden und sein BOM — bearbeitest Du eine Notiz, ändern sich nur die Zeilen, die Du geändert hast. Eine Datei mit gemischten Zeilenenden bekommt beim ersten Bearbeiten durchgehend die Art, die die meisten ihrer Zeilen haben. Ein Wagenrücklauf allein als Zeilenende — so enden die Zeilen alter Mac-Dateien — wird gelesen, aber nicht bewahrt: Wird eine solche Datei zum ersten Mal geändert, speichert Plainva sie mit LF (mit CRLF, wenn ihre übrigen Zeilenenden überwiegend CRLF sind) und weist Dich darauf hin.

## Der Vault auf einen Blick

Ein Vault ist ein normaler Ordner. Die Dateitypen, die Dir begegnen:

| Datei | Was es ist | Als Text bearbeitbar |
|---|---|---|
| `*.md` | Eine Notiz: YAML-Frontmatter + Markdown-Text | Ja |
| `*.base` | Eine Datenbank-Ansicht über Notizen (YAML) | Ja |
| `index.md` | Verwaltetes Inhaltsverzeichnis eines Ordners (reservierter Name) | Ja, mit Vorsicht — siehe [index.md](#indexmd-inhaltsverzeichnis-eines-ordners) |
| `log.md` | Reservierter Name, derzeit ungenutzt | In Ruhe lassen |
| Bilder, PDFs, … | Anhänge | Nein (binär) |
| `.plainva/` | Plainvas interner Ordner (Backups, Zustand) | **Nein — niemals anfassen** |

Die reservierten Namen `index.md` und `log.md` sind nie normale Notizen; lege unter diesen Namen keinen gewöhnlichen Inhalt an.

Dateien und Ordner mit Punkt am Anfang — etwa `.notizen.md` oder `.attachments/` — gehören zum Vault: Plainva hält sie im Index und synchronisiert sie wie jede andere Datei, zeigt sie aber nicht, wie Obsidian. Sie erscheinen in keiner Suche, keiner Dateiliste, keinem Graphen, keinem Vorschlag, keiner Backlink-Liste, keiner Tag- oder Aufgabenliste und in keiner Datenbank. Ein Link, der eine solche Datei nennt, öffnet sie trotzdem. Für Plainvas eigenen Ordner `.plainva/` und Obsidians `.obsidian/` gelten eigene Regeln.

---

## Notizen (`.md`)

Eine Notiz ist eine Markdown-Datei. Ein optionaler YAML-Frontmatter-Block (zwischen zwei `---`-Zeilen) ganz oben trägt die Eigenschaften; danach folgt der Markdown-Text.

```markdown
---
type: Note
tags: [projekt, aktiv]
status: In Arbeit
frist: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Mein Projekt

Ein **fetter** Gedanke mit einem Link zu [[Andere Notiz]].

- [ ] Erste Aufgabe
```

Ein Block darf leer sein: `---` direkt gefolgt von `---` ist ein Block ohne Eigenschaften, nicht zwei Trennlinien — der Text der Notiz beginnt in der Zeile danach. Plainva lässt keinen leeren Block zurück: Wird die letzte Eigenschaft entfernt, verschwinden die beiden `---`-Zeilen mit. Sie bleiben nur stehen, wenn der Text selbst mit einer `---`-Zeile beginnt, die sonst als Beginn eines Blocks gelesen würde. Ein Block, in dem nur noch ein Kommentar steht, bleibt mit dem Kommentar stehen.

Ein Block, den Plainva nicht als Eigenschaften lesen kann, bleibt genau so stehen: Text zwischen den beiden `---`-Zeilen, der kein YAML ist, oder YAML, das eine Liste statt `Schlüssel: Wert`-Zeilen ist. Eine einzelne Textzeile, eine Zahl oder eine Menge (`!!set`) zwischen den beiden Linien ist ebenfalls ein solcher Block: Auch Suche, Links und Datenbanken lesen daraus keine Eigenschaft. **Eigenschaften** sagt das, statt keine Eigenschaften zu zeigen, und änderst Du an einer solchen Notiz eine Eigenschaft — dort, in einer Datenbank, auf einer Pinnwand, in der Aufgabenliste, auch ihr Symbol oder ihre Farbe —, ändert sich nichts, und Plainva sagt es: **Eigenschaft konnte nicht gespeichert werden**, gefolgt vom Grund. Korrigiere den Block im Text der Notiz, dann geht die Änderung durch. Ein einzelner Wert in unerwarteter Form macht einen Block nicht unlesbar: Plainva liest ihn als das, was dasteht — ein leeres `tags:` ist eine Notiz ohne Tags, eine Zahl unter den Tags (`- 2024`) der Tag `2024`, eine Zahl als `title` dieser Titel und ein `timestamp`, der ein Datum ist, eine Eigenschaft wie jede andere. `tag` und `alias` in der Einzahl sind gewöhnliche Eigenschaften — wie in Obsidian seit 1.9 —, ein Tag ist also nur, was unter `tags` steht.

### OKF-Frontmatter-Felder

Plainva folgt OKF (Open Knowledge Format), einer minimalen Konvention — aktuell in **Version 0.2**. Ein Top-Level-Feld ist Pflicht, alles Weitere optional:

| Feld | Typ | Bedeutung |
|---|---|---|
| `type` | String | Welche Art von Dokument das ist (`Note`, `Daily Note`, `Project`, …). Das einzige Feld, das OKF wirklich verlangt. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | siehe unten | Die Vertrauens- und Lebenszyklus-Felder aus OKF 0.2 — alle optional; Abschnitt „Vertrauen und Lebenszyklus" gleich im Anschluss. |
| `okf_version` | String | **Nur in der Wurzel-`index.md`**: die Version der Konvention, der der ganze Vault folgt, z. B. `"0.2"` (in Anführungszeichen, damit YAML sie als String behält). In einzelnen Notizen hat Plainva das Feld bis OKF 0.1 mitgeschrieben; seit 0.2 schreibt es das dort nicht mehr. Bestehende Einträge sind kein Fehler — die Bundle-Anhebung kann sie auf Wunsch entfernen. |

Eine Datei **ohne** `type` öffnet trotzdem einwandfrei; sie ist nur „nicht OKF-konform". Ein in einer Notiz fehlendes oder noch vorhandenes `okf_version` ist kein Verstoß. Wenn Du eine neue Notiz anlegst, ist es gute Praxis, `type` zu ergänzen — mehr braucht es nicht. Die vollständige Begründung steht unter [OKF](OKF.md).

### Vertrauen und Lebenszyklus (OKF 0.2)

OKF 0.2 ergänzt fünf **optionale** Top-Level-Felder, mit denen eine Notiz sagt, woher sie stammt, ob jemand sie geprüft hat und ob sie noch gilt. Plainva liest sie alle; geschrieben werden sie nach festen Regeln (siehe unten).

| Feld | Form | Bedeutung |
|---|---|---|
| `generated` | Objekt `{ by, at }` | Wer die Notiz erzeugt hat und wann. `at` ist ein ISO-8601-Zeitpunkt in UTC (`2026-08-21T10:11:12Z`). |
| `verified` | Liste von `{ by, at }` | Wer die Notiz geprüft hat. Eine Liste, weil jede Prüfung angehängt wird — die Prüfhistorie bleibt erhalten; der jüngste Eintrag zählt. |
| `sources` | Liste von `{ resource, id?, title?, … }` | Woraus die Notiz entstanden ist. `resource` ist ein Bezeichner (eine URL, `mid:<Message-ID>` einer E-Mail, ein Dateipfad); weitere Schlüssel sind erlaubt. |
| `stale_after` | Datum (`2026-12-31`) oder Zeitpunkt | Ab wann der Inhalt als veraltet gilt. Reine Information — Plainva zeigt einen Hinweis, ändert aber nichts. |
| `status` | `draft` \| `stable` \| `deprecated` | Der Lebenszyklus-Zustand. Genau diese drei Werte; `draft` und `deprecated` erscheinen als Abzeichen, `stable` bleibt still. |

**Akteure** (`by` in `generated` und `verified`) folgen einer Konvention: ein Mensch ist `human:<Name>`, ein Programm `<produzent>/<version>`. Plainva schreibt `plainva-import/<Version>`, `plainva-mail-capture/<Version>`, `plainva-task-sync/<Version>` und für die KI `plainva-ai/<Modell>` — und beim Prüfvermerk `human:<Dein Name>`. Legt ein anderer Schreiber die Notiz an, steht dort seine Kennung auf diesem Gerät: `mcp:<Client>` für ein Programm über Plainvas MCP-Server, `acp:<Agent>` für einen externen Agenten, `script:<Name>` für ein Skript.

Beispiel einer importierten und später geprüften Notiz:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/artikel
    title: Artikel
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Schreibregeln — wer setzt was:**

- `generated` und `sources` schreiben nur Plainvas **maschinelle** Schreibwege: der Import (ein Zeitpunkt je Lauf; auch der Import-Bericht trägt ihn), die E-Mail-Erfassung (mit `sources: [{ resource: "mid:<Message-ID>" }]`, wenn die Nachricht eine stabile Message-ID hat), der Aufgaben-Abgleich (nur beim Anlegen einer Notiz — ein späterer Abgleich rührt den Stempel nicht an), **Als Notiz festhalten** an einer Antwort der KI (die gelesenen Seiten, Notizen und Bilder als `sources`) und jede Notiz und jeder Datenbank-Eintrag, den die KI, ein Programm über den MCP-Server oder ein Skript als Entwurf anlegt — ob Du den Entwurf anlegst oder er mit **Direkt übernehmen** sofort entsteht (mit `sources`, wo der Entwurf welche nennt). Eine Notiz, die ein externer Agent anlegt, trägt nur `generated`. Eine Änderung an einer bestehenden Notiz stempelt nie.
- `verified` schreibt nur **Als geprüft markieren** (Desktop: Abschnitt **Vertrauen & Herkunft** im Eigenschaften-Bereich; Telefon: das Kontext-Blatt der Notiz) — und hängt an, statt zu überschreiben.
- Der Editor fasst keines dieser Felder von sich aus an, und **Bestandsnotizen werden nie nachträglich bestempelt**. Fehlt ein Feld, heißt das nur: keine Aussage.
- `status` und `stale_after` setzt Du selbst (als Eigenschaft oder direkt im Frontmatter). Ein Wert außerhalb von `draft`/`stable`/`deprecated` — etwa die Spalte `status: Offen` einer Aufgaben-Datenbank — ist **kein** Lebenszyklus-Zustand, sondern eine gewöhnliche Eigenschaft; Plainva zeigt dafür kein Abzeichen.
- Werkzeuge und Skripte, die Notizen erzeugen, setzen `generated` am besten mit ihrem eigenen Akteur (`<dein-werkzeug>/<version>`) und reichen Trust-Felder, die sie nicht kennen, unverändert durch.

### Serialisierung der Eigenschaftswerte

Jeder Frontmatter-Schlüssel ist eine Eigenschaft. Schreibe den Wert in der nativen YAML-Form seines Typs:

| Eigenschaftstyp | YAML-Form | Beispiel |
|---|---|---|
| Text | Skalar-String | `titel: Hallo` |
| Zahl | Zahl | `prio: 3` |
| Checkbox | Boolean | `erledigt: true` |
| Datum | ISO-Datum-String | `frist: 2026-07-20` |
| Datum & Uhrzeit | ISO-Datetime-String | `am: 2026-07-20T14:30:00` |
| Liste | YAML-Liste aus Strings | `autoren: [Ada, Alan]` |
| Tags | YAML-Liste aus Strings | `tags: [projekt, aktiv]` |
| Auswählen / Status | einzelner Skalar-String | `status: Erledigt` |
| Mehrfachauswahl | YAML-Liste aus Strings | `labels: [dringend, spaeter]` |
| URL / E-Mail / Telefon | Skalar-String | `web: https://example.org` |
| Relation (einfach) | Wiki-Link-**String** | `projekt: "[[Projekt Alpha]]"` |
| Relation (mehrfach) | YAML-Liste aus Wiki-Link-Strings | `bezug: ["[[A]]", "[[B]]"]` |

Der „aktive" Wert einer Auswählen-/Status-Eigenschaft ist einfach dieser Skalar. Die *Menge der erlaubten Optionen* und ihre Farben stehen **nicht** in der Notiz — sie liegen in der regierenden `.base` (siehe [Optionen und Farben](#optionen-und-farben)). So bleibt die Notiz zu 100 % Obsidian-nativ.

> Setze Wiki-Link-Werte in Anführungszeichen (`"[[X]]"`). Unquotiertes `[[X]]` ist in YAML eine Flow-Sequenz und wird nicht wie gewünscht geparst.

### Der `plainva:`-Namespace in Notizen

Plainva-spezifische Notiz-Extras liegen gebündelt unter einem einzigen `plainva:`-Schlüssel, damit andere Editoren sie ignorieren können:

| Schlüssel | Wert | Bedeutung |
|---|---|---|
| `icon` | Emoji-Grapheme oder `lucide:<kebab-name>` | Dokument-Icon (Notion-artig) |
| `icon_color` | Hex-Farbe (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tönung für ein `lucide:`-Icon (Emojis ignorieren sie) |
| `header_color` | Hex-Farbe | Farbstreifen über die volle Breite |
| `tasks` | `false` | Schließt die Checkboxen dieser Notiz aus der [Aufgabenansicht](Tasks.md) aus |
| `templateFor` | Liste von Wiki-Links auf `.base`-Dateien | Ordnet eine **Vorlage** den genannten Datenbanken zu (nur für Notizen im Vorlagen-Ordner von Bedeutung) |
| `pim` | Mapping (siehe unten) | Anker, der die Notiz mit einem externen Termin, einer Aufgabe oder E-Mail verknüpft |
| `events` | Liste von Mappings (siehe unten) | Verknüpft einen Datenbank-Eintrag mit dem Termin, als der er in den Kalender eingetragen wurde |
| `ai` | Mapping `{cloud, web}`, je `allow` oder `deny` | KI-Datenschutzregel dieser Notiz (siehe unten) |

Alle davon sind optional. Schreibst Du keinen davon, lass den `plainva:`-Schlüssel ganz weg. Ungültige Werte werden beim Lesen ignoriert, nie als Fehler behandelt.

`pim` ist der Anker der PIM-Integrationen (siehe [Kalender & externe Aufgaben](Calendar_and_Tasks.md) und [E-Mail-Capture](Email_Capture.md)). Es ist ein kleines Mapping, das Plainva schreibt, wenn eine Notiz ein externes Objekt spiegelt: `uid` plus die Herkunft, und je nach Art `calendar` (Meeting-Notizen), `kind: task` + `list` (synchronisierte Aufgaben) oder `kind: email` + `mailbox` (abgelegte Mails). Werkzeuge sollten es unverändert erhalten; das Löschen des Ankers trennt die Notiz nur von ihrem externen Objekt (extern wird dadurch nichts gelöscht). Beispiel:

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

**Wer die Herkunft beschreibt.** Bei einer Aufgabe zählen `uid` und `list` — eine `uid` ist bei **einem** Anbieter eindeutig, nicht über zwei hinweg. `provider` (`google`, `microsoft`, `caldav`) und `identity` (die geprüfte Kontokennung, sofern der Anbieter eine anbietet) grenzen zusätzlich ein und überleben eine Neuanmeldung. `account` ist die **lokale** Konto-Kennung: Plainva schreibt sie weiterhin, damit ältere Fassungen den Anker lesen, vergleicht sie aber nicht mehr — sie wird bei jeder Neuanmeldung neu vergeben und war damit der Grund, warum ein neu verbundenes Konto seine Aufgaben ein zweites Mal importierte. Wer Anker selbst schreibt, setzt `uid` und `list`; `provider`/`identity` sind empfohlen, `account` ist entbehrlich. `recurring: true` ergänzt Plainva an einem Aufgaben-Anker, sobald es gesehen hat, dass der Anbieter die Aufgabe wiederkehren lässt (erledigt, dann unter derselben `uid` mit späterem Datum wieder offen — oder, wo der Anbieter selbst sagt, dass sie sich wiederholt, wie eine Erinnerung am iPhone, einfach unter derselben `uid` mit späterem Datum offen). Der Schlüssel ist rein informativ, wird nie verglichen und darf entfernt werden.

**Der Dateiname gehört nicht zur Identität.** Eine gespiegelte Aufgabe heißt wie ihr Titel (`<Titel>.md`, bei gleichem Titel `<Titel> 2.md` und so weiter); zugeordnet wird allein über den Anker. Werkzeuge dürfen die Datei umbenennen und verschieben, solange der Anker bleibt. Namen der Form `<Titel> — <16 oder 64 Hex-Zeichen>.md` stammen aus den Plainva-Fassungen vom 12. bis 24.09.2026: die Zeichen sind der Anfang eines SHA-256 über Anbieter, Identität, Liste und `uid`. Die Aufgabenansicht bietet einmal an, sie nach ihrem Titel umzubenennen — nur, wenn die Zeichen zum Anker derselben Datei passen.

`events` schreibt **In Kalender eintragen** (siehe [Kalender & externe Aufgaben](Calendar_and_Tasks.md)): ein Mapping je Termin, als der der Eintrag in den Kalender eingetragen wurde. Beispiel:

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

`uid` ist die Kennung des Termins beim Anbieter, `account` die lokale Konto-Kennung und `calendar` der Kalender, in dem er angelegt wurde. `dateField` nennt die Eigenschaft mit dem Datum des Eintrags: wird der Termin verschoben, schreibt Plainva das neue Datum dorthin. `start` ist das Datum (`YYYY-MM-DD`) oder Datum mit Uhrzeit (`YYYY-MM-DD HH:MM`), das zuletzt dort geschrieben wurde, in der Uhrzeit des Geräts, das es schrieb. `at` ist der Beginn des Termins als Zeitpunkt in UTC, auf die Minute, genau in der Form `YYYY-MM-DDTHH:MM:00Z`. Plainva schreibt es nur für einen Termin mit Uhrzeit, dessen Beginn ein fester Zeitpunkt ist, und nie für einen ganztägigen Termin oder einen ohne eigene Zeitzone. Eine Verschiebung wird an `at` gemessen; derselbe Termin, in einer anderen Zeitzone gelesen, ist deshalb keine Verschiebung. Plainva nimmt `at` nur vom Termin selbst, nie aus `start`.

Werkzeuge sollten `at` unverändert lassen. Ein Eintrag ohne `at` wurde geschrieben, bevor es `at` gab: Plainva vergleicht `start` mit der Uhrzeit des Termins und trägt `at`, wo beide übereinstimmen, aus dem Termin nach. Ein Wert, der nicht genau diese Form hat, gilt als nicht vorhanden. Ein Wert in dieser Form, der auf einen anderen Zeitpunkt geändert wurde, lässt sich von einem echten nicht unterscheiden: der nächste Abgleich hält ihn für eine Verschiebung und schreibt das tatsächliche Datum des Termins, `start` und `at`. Der geänderte Wert wird nie zum Datum. Wer die Datums-Eigenschaft oder `start` von Hand ändert, schreibt nichts in den Termin. Trägt der Eintrag `at`, lässt der nächste Abgleich beide stehen, bis sich der Termin selbst verschiebt. Ohne `at` (ganztägiger Termin, Termin ohne eigene Zeitzone, älterer Eintrag) vergleicht Plainva `start` mit der Uhrzeit des Termins und schreibt bei einer Abweichung das Datum des Termins zurück. Ein Eintrag ohne gültige `uid` oder `dateField` wird übergangen. Einen Eintrag aus `events` zu entfernen, trennt die Notiz nur von ihrem Termin; beim Anbieter wird nichts gelöscht.

`templateFor` ist der Feldvertrag der Vorlagen-Zuordnung (siehe [Datenbanken](Databases_Base.md)): Auf einer Notiz im Vorlagen-Ordner listet es die Datenbanken, in deren **Eintrag**-Menü die Vorlage standardmäßig erscheint. Die Werte sind ganze Wiki-Links inklusive `.base`-Endung — bare (`"[[Tasks.base]]"` matcht die Datei dieses Namens in jedem Ordner, überlebt also reine Ordner-Verschiebungen) oder pfad-qualifiziert (`"[[Projekte/Tasks.base]]"` matcht exakt diesen Pfad). Plainva schreibt bare Links und qualifiziert nur, wenn zwei gleichnamige `.base`-Dateien existieren. Ein Skalar statt einer Liste wird toleriert. Beim Erstellen eines Eintrags aus der Vorlage wird `templateFor` — anders als die übrigen `plainva:`-Schlüssel — **nicht** in die neue Notiz übernommen.

### KI-Datenschutzregel (`plainva.ai` und `.agent/`)

`plainva: { ai: … }` legt fest, wohin der Inhalt der Notiz gehen darf, wenn KI im Spiel ist:

- `cloud: deny` — nie an einen KI-Empfänger in der Cloud: weder Text noch Titel, Dateiname, Linktext oder eine Zusammenfassung davon. Lokale Modelle auf dem Gerät bleiben erlaubt.
- `web: deny` — nie in einer Aufgabe, die zugleich das Web nutzt.

```yaml
plainva:
  ai:
    cloud: deny
```

Regeln für ganze Ordner stehen in `.agent/policy.yml`. Der eigene Wert der Notiz gewinnt, sonst die nächstgelegene Ordnerregel:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Neben `cloud` und `web` kann ein Ordner `write: direct` tragen — **Ohne Nachfrage ändern**: Der KI-Assistent darf dort Notizen direkt ändern und anlegen. `write: ask` nimmt das für einen Unterordner zurück; ohne den Schlüssel fragt jeder Ordner. Es ist keine Datenschutzregel und steht in keiner Notiz.

`true`/`false` gelten als `allow`/`deny`; jeder andere Wert wird ignoriert und öffnet nie etwas. Der Rest des versteckten Ordners `.agent/` — Skills (`skills/<name>/SKILL.md`), Gedächtnis und Gesprächsnotizen — gehört Plainvas Assistenten. Plainva folgt einer Datei dort, die neu oder geändert ist, erst, wenn Du sie auf dem jeweiligen Gerät freigegeben hast; ein Werkzeug sollte deshalb nur dann in `.agent/` schreiben, wenn Du genau das verlangst.

### Das Gedächtnis des Assistenten (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Zwei Markdown-Dateien halten fest, was der Assistent über die Nutzerin oder den Nutzer wissen soll: `.agent/active_memory.md` geht in jedes neue Gespräch, `.agent/MEMORY.md` wird nachgeschlagen, wenn eine Frage es braucht. Ein Eintrag ist ein Listenpunkt der obersten Ebene (`-`, `*` oder `+`); eingerückte Zeilen setzen ihn fort, Überschriften gruppieren Einträge, und ein YAML-Block am Anfang der Datei sowie eingezäunter Code werden übersprungen. Was Plainva über einen Eintrag weiß, steht in genau einem HTML-Kommentar dahinter:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — der Tag, an dem der Eintrag hinzukam (`YYYY-MM-DD`).
- `by` — `user`, oder `assistant` für einen Entwurf, den die Nutzerin oder der Nutzer angenommen hat.
- `source` — der Titel des Gesprächs, aus dem ein Entwurf stammt.
- `deny` — `cloud`, `web` oder beides: die Empfänger, von denen der Eintrag ferngehalten wird, wie bei einer Notiz.

Ein Werkzeug, das einen Eintrag schreibt, hält ihn bei einer Zeile mit höchstens 500 Zeichen und lässt die Kommentare anderer Einträge, wie sie sind. Ein beschädigter Kommentar — nicht geschlossen, doppelt vorhanden oder mit einer Regel, die Plainva nicht kennt — hält den Eintrag von jedem Modell fern. Ein Eintrag ohne Kommentar hat keine eigene Regel; ein Werkzeug darf deshalb nie den Kommentar eines Eintrags fallen lassen, den es neu schreibt. Was der Assistent tun soll, steht nicht hier: Regeln sind Zeilen der `AGENTS.md`.

### Das Lern-Protokoll (`.agent/logs/learning.md`)

Eine Zeile für alles, was aus einem Vorschlag des Assistenten übernommen wurde — ein neuer Skill, andere Anweisungen für einen Skill, eine Regel in `AGENTS.md` —, und für jede Rückkehr zu einer früheren Fassung eines Skills: die Minute, was sich geändert hat, und der Titel des Gesprächs, aus dem es stammt. Plainva fügt Zeilen an und liest keine davon zurück.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

Die Datei ist eine Liste unter einer Überschrift und lässt sich kürzen oder löschen. Sie enthält kein Wort des Modells, das den Vorschlag gemacht hat, und nie dessen Namen. Über 100.000 Zeichen hinaus lässt Plainva die ältesten Zeilen der Liste fallen.

### Links

- **Wiki-Link:** `[[Notizname]]` — über den Notiznamen vault-weit aufgelöst. Mit Überschriften-Anker: `[[Notiz#Abschnitt]]` — ein Klick öffnet die Notiz **an dieser Überschrift**; `[[#Abschnitt]]` springt innerhalb der aktuellen Notiz, und ein Slug im GitHub-Stil (`[[Notiz#cool-header]]`) wird ebenfalls aufgelöst. Mit Block-Referenz: `[[Notiz#^id]]` für eine Zeile, die auf `^id` endet. Mit Anzeigetext: `[[Notiz|angezeigter Text]]`.
- **Wie das Ziel eines Wiki-Links aufgelöst wird** — für einen Klick, eine Einbettung, eine Relation, den Graph und die Backlinks gleich, am Desktop wie am Telefon. In dieser Reihenfolge: (1) ein ausdrücklicher Pfad — `/Ordner/Notiz` ab der Vault-Wurzel, `./Notiz` oder `../Ordner/Notiz` ab dem Ordner der verlinkenden Notiz — und für ein solches Ziel nichts sonst; (2) der Vault-Pfad wie geschrieben — eine Datei, die genau so geschrieben ist —, dann die Notiz an diesem Pfad (`.md`); (3) das Ende des Pfades einer Notiz: der Dateiname allein oder mit Ordnern davor (`Kunden/Brief` findet `Projekte/Kunden/Brief.md`); (4) eine Datei, die keine Notiz ist (`plan.pdf`, `Tasks.base`, `LICENSE`), über ihren Pfad oder das Ende ihres Pfades — nach den Notizen, ein Ziel ohne Endung meint also eine Notiz, wo immer es eine gibt; (5) der `title` aus den Eigenschaften einer Notiz. Namen werden ohne Rücksicht auf Groß- und Kleinschreibung verglichen, und die zusammengesetzte und die zerlegte Schreibung eines Buchstabens gelten als derselbe Name. Passen mehrere Dateien: zuerst die Schreibung wie geschrieben, dann der Pfad vom Ordner der verlinkenden Notiz aus (bei einem bloßen Namen die Notiz daneben), dann der kürzeste Pfad, dann die alphabetische Reihenfolge. Die Schritte 1 bis 4 sind auch der Weg, auf dem Obsidian eine Datei findet — bei mehreren gleichnamigen wählt es womöglich eine andere; ein Link über den `title` (Schritt 5) funktioniert nur in Plainva — Plainvas eigene Auswahllisten schreiben deshalb den Dateinamen.
- **Markdown-Link:** `[Text](Ziel)`. Das Ziel wird zuerst vom Ordner der verlinkenden Notiz aus gelesen — die Datei in genau dieser Schreibung, dann die Notiz an diesem Pfad (`.md`); liegt dort nichts, wird es wie das Ziel eines Wiki-Links aufgelöst (Schritte 2 bis 5 oben: der Pfad ab der Vault-Wurzel, das Ende eines Pfades, eine Datei, die keine Notiz ist, der `title`). Ein ausdrücklicher Pfad — `/Ordner/Datei`, `./Datei`, `../Ordner/Datei` — nennt einen Ort, und nichts sonst wird dafür versucht. Ein Ziel, das auf `/` endet, nennt einen Ordner und führt zu dessen `index.md`. Die Prozent-Kodierung wird aufgelöst (`Mein%20Brief.md`), spitze Klammern und ein Titel werden wie in CommonMark gelesen (`[x](<Mein Brief.md> "Titel")`), und das erste geschriebene `#` beginnt ein Fragment: mit `[Text](#cool-header)` oder `[Text](andere.md#cool-header)` landet der Klick an der Überschrift; ein `#`, das zum Dateinamen gehört, schreibt man `%23`. Links in jedem der drei Formate von Obsidian — kürzester Pfad, relativer Pfad, absoluter Pfad im Vault — werden so aufgelöst; liegt eine Datei am Pfad vom Ordner der verlinkenden Notiz und eine andere am selben Pfad ab der Vault-Wurzel, nimmt Plainva die erste, wie ein Markdown-Betrachter außerhalb der App. Plainva selbst schreibt relative, prozent-kodierte Markdown-Links (Ordner-Übersichten, vorbereitete Übersichten). Die Antwort ist für einen Klick, den Graph und die Backlinks dieselbe, am Desktop und am Telefon.
- **Backlinks** werden automatisch abgeleitet, auch aus Frontmatter-Wiki-Links (deshalb tauchen Relationen als Backlinks auf).

---

### Abhängigkeiten (`blockedBy`)

Eine gewöhnliche Notiz-Eigenschaft — nicht im `plainva:`-Namensraum — nach **RFC 9253**, dem Vokabular, das auch das TaskNotes-Plugin schreibt:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # Wiki-Link auf den Vorgänger
    reltype: FINISHTOSTART        # Vokabular aus RFC 9253
    gap: P1D                      # optionaler Abstand, ISO 8601
```

- Speichere **nur eine Richtung** (der Nachfolger nennt seine Vorgänger). Die Gegenrichtung wird abgeleitet; ein gespeichertes Paar sind zwei Tatsachen, die einander widersprechen können.
- `reltype` darf `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` oder `STARTTOFINISH` sein. Plainva **wertet und zeichnet nur `FINISHTOSTART`**; der Rest bleibt unangetastet erhalten.
- `gap` ist eine ISO-8601-Dauer und optional.
- Schreibe keinen Zyklus. Plainva lehnt ihn ab und nennt den Pfad, den er schließen würde.

## Datenbanken (`.base`)

Eine `.base`-Datei ist YAML. Sie speichert eine *Ansicht* über Notizen — welche Notizen (Quellen), wie sie dargestellt werden (Ansichten), wie gefiltert und sortiert wird, und das Spaltenschema. Sie speichert **keine Notizwerte**. Das Format ist mit Obsidians Bases-Plugin kompatibel.

### Harte Regeln — bei einem Verstoß lehnt Obsidian die ganze Datei ab

- **Nur diese Top-Level-Schlüssel:** `filters`, `formulas`, `properties`, `summaries`, `views`. Niemals einen weiteren Top-Level-Schlüssel ergänzen. (Historisch machte ein Top-Level-`columns:` jede Datei kaputt — dieses Muster nicht wiederbeleben.)
- **Jede View braucht einen nicht-leeren String-`name`.**
- **Ein `filters`-Objekt trägt auf jeder Ebene genau eines von `and` / `or` / `not`** — nie zwei nebeneinander.

Plainva selbst heilt ältere Dateien, die gegen die letzten beiden Regeln verstoßen, beim nächsten Speichern; ein Werkzeug, das direkt schreibt, muss sie aber von vornherein einhalten.

### Eigenschafts-Bezeichner: wann das `note.`-Präfix gilt

Das ist die häufigste Stolperfalle, deshalb ausdrücklich:

| Wo | Form | Beispiel |
|---|---|---|
| Schlüssel der `properties:`-Map | mit Präfix | `note.status`, `file.name` |
| `order:`-Liste einer View | mit Präfix | `[file.name, note.status]` |
| `sort[].property` einer View | mit Präfix | `note.frist` |
| In **Filter**-Ausdrücken | **bare** | `status == "Erledigt"` |
| In `plainva`-Unterschlüsseln (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **bare** | `groupBy: status` |

Faustregel: Die *Obsidian-zugewandten* Strukturfelder nutzen `note.<key>` (und `file.<x>` für Eingebautes wie `file.name`, `file.folder`, `file.mtime`); alles innerhalb einer **Filter-Formel** oder eines **`plainva`-Blocks** nutzt den bloßen Frontmatter-Schlüssel.

### Top-Level-Schlüssel

- **`filters`** — welche Notizen zur Datenbank gehören. In Plainva stehen hier nur die **Quellen** (Ordner/Tag); Eigenschafts-Filterbedingungen werden pro Ansicht unter `views[i].filters` gespeichert. Siehe [Filter](#filter).
- **`properties`** — das Spaltenschema, nach Eigenschafts-ID indiziert. Native Obsidian-Unterschlüssel wie `displayName` (Spalten-Überschrift) sind erlaubt und werden erhalten; alle Plainva-Reichhaltigkeit liegt unter `properties[id].plainva`.
- **`views`** — eine geordnete Liste von Ansichten. Jede braucht `name` und `type`.
- **`formulas`** — ein Obsidian-Feature. Plainva legt sie nicht an, erhält sie aber unverändert.

### Die `plainva:`-Unterschlüssel-Karte

Alles Plainva-Spezifische ist namespaced. Drei Orte:

**`properties[<note.key>].plainva`** — pro Spalte:

| Schlüssel | Wert | Bedeutung |
|---|---|---|
| `input` | einer der Input-Typen unten | Der Feldtyp der Spalte |
| `options` | Liste aus Options-Objekten | Kuratierte Werte für Auswählen/Status/Mehrfachauswahl |
| `relationBase` | vault-relativer `.base`-Pfad | Ziel-Datenbank der Relation (siehe [Relationen](#relationen-der-zweiseitige-vertrag)) |
| `relationLimit` | `one` | Kardinalität: genau ein Link. Weglassen = unbegrenzt. |
| `reverseOf` | `{ base, property }` | Kennzeichnet eine **berechnete Rückrelations**-Spalte (kein `input`) |
| `rollup` | `{ through, of, fn, where }` | Kennzeichnet eine **berechnete Auswertungs**-Spalte (kein `input`) — siehe unten |
| `previousKeys` | Liste früherer bloßer Schlüssel (max. 8) | Umbenennungs-Spur: eine an diese Spalte geheftete Anmerkung findet sie nach einer Umbenennung wieder. Erhalten, niemals erfinden. |

**`views[i].plainva`** — pro View:

| Schlüssel | Wert | Bedeutung |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Plainva-only-Ansichtsart (siehe unten) |
| `groupBy` | bare Eigenschaftsschlüssel | Gruppierungsspalte des Boards |
| `dateField` | bare Eigenschaftsschlüssel | Startdatum für Kalender/Zeitleiste |
| `endField` | bare Eigenschaftsschlüssel | Enddatum der Zeitleiste |
| `coverImage` | bare Eigenschaftsschlüssel | Titelbild-Eigenschaft der Galerie |
| `subItemsProperty` | bare Eigenschaftsschlüssel | Eltern-Spalte (Self-Relation) für die Unterelemente-Verschachtelung |
| `widths` | Map id → px | Spaltenbreiten |
| `dateFormat` | String | Datumsformat pro View (`default` ist implizit — weglassen) |
| `boardColorMode` | `column` | Board: die ganze Spalte in der Farbe ihrer Gruppe tönen (`chip` — nur der Chip in der Überschrift — ist implizit; weglassen) |
| `boardLaneBy` | bare Eigenschaftsschlüssel | Board-Bahnen: die zweite Gruppierungsachse |
| `boardWipLimits` | Map Gruppenwert → Zahl | Board: Obergrenze gleichzeitiger Karten je Spalte |
| `colorBy` | bare Eigenschaftsschlüssel | Zeitleisten-Balken und Board-Karten nehmen die Optionsfarbe dieser Eigenschaft an (am Board gewinnt die eigene Farbe der Notiz) |
| `pinboardOrder` | Liste vault-relativer Pfade | Manuelle Reihenfolge der NICHT angepinnten Pinnwand-Karten |
| `pinboardPinned` | Liste vault-relativer Pfade | Angepinnte Karten; die Listenreihenfolge ist die Reihenfolge der Sektion |
| `pinboardFilterBy` | `tags` oder barer Mehrfachauswahl-Schlüssel | Label-Quelle der Chip-Leiste der Pinnwand (`tags` ist implizit — weglassen) |

Neben dem `plainva`-Block kann eine View ein natives **`views[i].filters`**-Objekt tragen — die **Filter pro Ansicht** (dieselbe einwurzelige `and`/`or`/`not`-Grammatik wie das dateiweite `filters`). Plainva speichert Eigenschafts-Filterregeln hier, ein Satz pro View, sodass jede View unabhängig filtert; das dateiweite `filters` behält dann nur die Quellen. Obsidian wendet `views[i].filters` pro View nativ an.

**`views[0].plainva`** — dateiweite Schlüssel, nur auf der **ersten** View erlaubt:

| Schlüssel | Wert | Bedeutung |
|---|---|---|
| `fileIconColor` | Hex-Farbe | Tönung des Datenbank-Icons (Baum/Tabs/Header) |
| `newItemFolder` | vault-relativer Ordner | Ablage-Ordner des „Neu"-Knopfs |
| `newItemTemplate` | vault-relativer `.md`-Pfad | Standard-Vorlage neuer Elemente |
| `contextFilters` | Liste bloßer Eigenschaftsschlüssel | Selbstverweis-Filter („Diese Notiz") — siehe unten |
| `taskList` | `"<Konto-ID> <Listen-ID>"` | Aufgabenliste beim Anbieter, in der neue Aufgaben zusätzlich angelegt werden — siehe unten |

`contextFilters` ist Plainvas Pendant zu Notions „this page"-Filter. Jeder Eintrag ist ein Eigenschaftsschlüssel; ist die Datenbank in eine Notiz eingebettet, werden ihre Zeilen über diese Eigenschaft auf die Wirtsnotiz gefiltert (aufgelöst über den Link-Index — eine Owning-/Wiki-Link-Eigenschaft matcht Zeilen, die auf den Wirt zeigen, eine berechnete Rückspalte das, worauf der Wirt zeigt). Er wird bewusst **nicht** in die nativen `filters` geschrieben, sodass Obsidian ihn ignoriert und alle Zeilen zeigt; alleine in Plainva geöffnet entfällt er ebenfalls (kein Wirt) und zeigt alle Zeilen. Mehrere Einträge werden UND-verknüpft.

`taskList` benennt die Aufgabenliste, in der eine **in Plainva angelegte** Aufgabe zusätzlich beim Anbieter entsteht (Google Tasks, iCloud-Erinnerungen, Microsoft). Der Wert ist Konto-ID und Listen-ID, getrennt durch das **erste** Leerzeichen — eine CalDAV-Listen-ID darf selbst Leerzeichen enthalten. Fehlt der Schlüssel, bleibt eine neue Aufgabe eine reine Notiz. Löst der Wert nicht mehr auf (Konto entfernt, Liste gelöscht), verhält sich Plainva wie ohne Schlüssel, statt eine andere Liste zu raten. Obsidian ignoriert ihn.

### Input-Typen

`plainva.input` ist einer von:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Eine berechnete **Rück**-Spalte hat **kein** `input` — sie wird allein durch `reverseOf` gekennzeichnet.
Eine **`rating`**-Spalte hält in der Datei eine schlichte **Zahl** — `stimmung: 4` — und wird als Marken gezeichnet. Zwei optionale Unterschlüssel steuern das:

```yaml
    note.stimmung:
      plainva:
        input: rating
        ratingMax: 5        # 1 bis 10, Vorgabe 5
        ratingGlyph: "★"      # ein Zeichen, Vorgabe ein Punkt
```

Sortiert und gefiltert wird wie bei `number`. Obsidian kennt `rating` nicht und zeigt die Spalte als Zahl — was sie ist.

**`file.day`** ist ein virtuelles Feld: der Tag, für den der **Dateiname** einer Tagesnotiz steht, nach Ordner und Format des Vaults. Es steht in **keiner** Notiz, wird beim Abfragen berechnet und ist nur lesbar; benutzbar ist es allein als `dateField` einer Kalender- oder Zeitleisten-Ansicht. Obsidian kennt es nicht — eine Ansicht, die es benutzt, bleibt dort leer.

### Auswertungen (Rollups)

Eine **Auswertungs**-Spalte hat ebenfalls **kein** `input`. Sie rechnet einen Wert aus den Notizen, auf die eine Verknüpfungsspalte DIESER Datenbank zeigt:

```yaml
properties:
  note.offen:
    displayName: Offen
    plainva:
      rollup:
        through: aufgaben      # Relations- ODER Rückspalte dieser Datenbank
        of: status             # Eigenschaft der verknüpften Notizen
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` ist eines von: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` entfällt nur bei `count`. `where` ist nur bei `countWhere` und `percentWhere` erlaubt und dort Pflicht.
- Ein leerer Operand (`value: ""`) ist der Ist-leer-Operator, genau wie in den Filtern.
- **Der Wert steht in keiner Datei.** Schreibe ihn nie ins Frontmatter — er wird bei jeder Abfrage neu gerechnet, und ein geschriebener Wert wäre ab der ersten Änderung falsch.
- Eine unvollständige oder unbekannte Auswertung wird beim Lesen **verworfen**, nicht als Fehler behandelt: die Spalte bleibt leer, die Datei öffnet.
- Obsidian kennt den Schlüssel nicht und zeigt die Spalte leer. Die Datei bleibt gültig.

### Optionen und Farben

Auswählen-/Status-/Mehrfachauswahl-Spalten können eine kuratierte Optionsliste tragen. Jede Option:

```yaml
options:
  - value: Offen         # Pflicht
    color: amber         # optionaler Paletten-Name (siehe unten)
    group: Aktiv         # optional; NUR Status — ordnet Optionen in Stufen
  - value: Erledigt
    color: green
    group: Abgeschlossen
```

`color` ist ein **Paletten-Name**, keine CSS-Farbe. Gültige Namen: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Eine unbekannte Farbe fällt auf eine aus dem Wert abgeleitete Farbe zurück.

### Ansichtstypen

`views[i].type` ist auf der Platte ein nativer Obsidian-Typ. Plainva-only-Ansichten werden als `type: table` plus `plainva.render`-Hinweis geschrieben, sodass Obsidian sie zur einfachen Tabelle degradiert:

| Du willst | `type` auf der Platte | `plainva.render` |
|---|---|---|
| Tabelle | `table` | — |
| Liste | `list` | — |
| Galerie | `cards` | — |
| Board | `table` | `board` |
| Kalender | `table` | `calendar` |
| Zeitleiste | `table` | `timeline` |

### Filter

`filters` wählt aus, welche Notizen in der Datenbank sind, und grenzt sie ein.

**Quellen-Bedingungen** entscheiden über die Mitgliedschaft:

- Ordner: `file.folder == "Pfad/Zum/Ordner"` (vault-relativ; der Wurzelordner ist `""`).
- Tag: `file.hasTag("projekt")` (ohne führendes `#`).

Mehrere Quellen sind einfach mehrere Einträge. Gar kein `filters` = jede Notiz im Vault.

**Wo Eigenschafts-Bedingungen stehen:** Auf Dateiebene gilt `filters` für jede Ansicht. Plainva speichert Eigenschafts-Filterregeln stattdessen **pro Ansicht** in `views[i].filters` (gleiche einwurzelige Struktur) und behält auf Dateiebene nur die Quellen, sodass jede Ansicht unabhängig filtern kann. Beides ist gültiges Obsidian; ein Werkzeug darf beides schreiben. Eine Altdatei mit Eigenschafts-Bedingungen auf Dateiebene funktioniert weiterhin — Plainva verteilt sie beim nächsten Speichern in jede Ansicht.

**Eigenschafts-Bedingungen** nutzen bloße Eigenschaftsnamen und diese Operatoren:

| Operator | Ausdruck |
|---|---|
| ist gleich | `status == "Erledigt"` |
| ist ungleich | `status != "Erledigt"` |
| enthält | `contains(labels, "dringend")` |
| enthält nicht | `!contains(labels, "dringend")` |
| größer / kleiner | `prio > "2"`, `prio < "5"` |
| mindestens / höchstens | `prio >= "2"`, `prio <= "5"` |
| ist leer | `status == ""` |
| ist nicht leer | `status != ""` |

**Struktur (einwurzelig!):** eines von `and` / `or` / `not`, dessen Einträge Bedingungs-Strings sind — oder eine Ebene verschachtelter `{and:[...]}` / `{or:[...]}`-Gruppenobjekte (Notion-artige Gruppen). Beispiel mit Quelle, Bedingung und ODER-Gruppe:

```yaml
filters:
  and:
    - 'file.folder == "Projekte"'
    - 'status != "Erledigt"'
    - or:
        - 'prio == "1"'
        - 'prio == "2"'
```

### Eine vollständige, kommentierte `.base`

```yaml
filters:
  and:
    - 'file.folder == "Projekte"'          # Quelle: Notizen im Ordner Projekte
properties:
  note.status:                             # Spalten-ID ist note.-präfigiert
    displayName: Status                    # optionale Obsidian-Spaltenbeschriftung
    plainva:
      input: status
      options:
        - value: Offen
          color: amber
          group: Aktiv
        - value: Erledigt
          color: green
          group: Abgeschlossen
views:
  - type: table                            # erste View: trägt auch die dateiweiten Schlüssel
    name: Alle Projekte                    # jede View braucht einen Namen
    order: [file.name, note.status]        # order nutzt note.-präfigierte IDs
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projekte
  - type: table                            # ein Board ist eine native Tabelle + Render-Hinweis
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy nutzt den BAREN Schlüssel
```

---

## Relationen (der zweiseitige Vertrag)

Eine Relation verknüpft Notizen miteinander. Das ist das Fehleranfälligste beim Schreiben von Hand, weil es sich über **drei** Stellen erstreckt. Halte alle drei konsistent.

1. **Der Wert steht im Frontmatter der Quell-Notiz**, als Wiki-Link (oder eine Liste davon):

   ```markdown
   ---
   type: Task
   projekt: "[[Projekt Alpha]]"
   ---
   ```

2. **Die Quell-`.base` deklariert die Relations-Spalte** (`relationBase` = die Ziel-Datenbank; `relationLimit: one` für einen einzelnen Link):

   ```yaml
   properties:
     note.projekt:
       plainva:
         input: relation
         relationBase: Projekte.base
         relationLimit: one
   ```

3. **Die Ziel-`.base` kann die Rückrichtung** mit einer **berechneten** Spalte zeigen. Ihre Werte werden **nirgends** gespeichert — sie werden aus den Links der Quell-Notizen abgeleitet:

   ```yaml
   properties:
     note.aufgaben:
       plainva:
         reverseOf:
           base: Aufgaben.base    # die Quell-.base (vault-relativer Pfad)
           property: projekt      # der BARE Quell-Eigenschaftsschlüssel
   ```

### Durchgespieltes Beispiel: Aufgaben ↔ Projekte

**`Aufgaben.base`**

```yaml
filters:
  and:
    - 'file.folder == "Aufgaben"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Offen
          color: amber
        - value: Erledigt
          color: green
  note.projekt:
    plainva:
      input: relation
      relationBase: Projekte.base
      relationLimit: one
views:
  - type: table
    name: Alle Aufgaben
    order: [file.name, note.status, note.projekt]
```

**`Projekte.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projekte"'
properties:
  note.aufgaben:
    plainva:
      reverseOf:
        base: Aufgaben.base
        property: projekt
views:
  - type: table
    name: Alle Projekte
    order: [file.name, note.aufgaben]
```

**`Aufgaben/Angebot schreiben.md`**

```markdown
---
type: Task
status: Offen
projekt: "[[Projekt Alpha]]"
---
# Angebot schreiben
```

**`Projekte/Projekt Alpha.md`**

```markdown
---
type: Project
---
# Projekt Alpha
```

Ergebnis: In `Projekte.base` listet die berechnete `aufgaben`-Spalte von **Projekt Alpha** „Angebot schreiben", weil das `projekt`-Feld dieser Aufgabe darauf zurückverweist. Beachte: `Projekt Alpha.md` hat **kein** `aufgaben:`-Feld — die Rückseite wird berechnet, nie gespeichert.

### Relations-DON'Ts

- **Schreibe keine Rückwerte in Notizen.** Eine `reverseOf`-Spalte ist berechnet. Ein `aufgaben:`-Feld in `Projekt Alpha.md` zu schreiben ist falsch und überlebt keinen Roundtrip.
- **Sorge dafür, dass Link-Ziele auflösen.** `"[[Projekt Alpha]]"` muss zu einem existierenden Notiznamen passen, sonst erscheint der Link als defekt.
- **Halte Pfade vault-relativ** mit Schrägstrichen und ohne führendes `./` (`Projekte.base`, `DB/Projekte.base`).
- **`reverseOf.property` ist der bare Quell-Schlüssel** (`projekt`), nicht `note.projekt`.

### Self-Relationen und Unterelemente

Für eine Relation, deren Ziel dieselbe Datenbank ist, zeigt `relationBase` auf genau diese `.base`. Um Kinder unter Eltern in einer Tabellenansicht zu verschachteln, setze `views[i].plainva.subItemsProperty` auf den baren Eltern-Relations-Schlüssel. Zyklen werden abgefangen; ohne Unterelemente bleiben die Zeilen flach und die Werte erhalten.

---

## `index.md` (Inhaltsverzeichnis eines Ordners)

`index.md` ist ein reservierter Name für das Inhaltsverzeichnis eines Ordners.

- **Nur die Wurzel-`index.md` darf Frontmatter tragen**, und dort nur `okf_version` — die Version der Konvention, der der Vault folgt (aktuell `"0.2"`; sie kennzeichnet den Vault als OKF-aktiv). Einen Vault, der noch `"0.1"` deklariert, hebst Du unter **Einstellungen → Vault → Wartung → OKF-Format → Bundle-Version → Anheben…** an; dabei kann das veraltete `okf_version`-Feld aus den Notizen mit entfernt werden. Eine `index.md` außerhalb der Wurzel muss **frontmatter-frei** sein — Frontmatter dort ist ein Reservname-Verstoß.
- Eine Plainva-**verwaltete** `index.md` endet mit dem Marker `<!-- plainva:index generated -->` (ein HTML-Kommentar, in der Leseansicht unsichtbar). Sein Vorhandensein bedeutet, dass Plainva die Datei automatisch aktuell hält. Bearbeitest Du so eine Datei von Hand, dann erhalte entweder den Marker (und die generierte Form) oder entferne ihn bewusst, um die Datei dauerhaft zu übernehmen.
- Generierte Listings sind Abschnitte aus Links in der Form `* [Titel](relativer/url) - beschreibung`.

Erzeugst Du eine Ordnerübersicht von Hand, ist die sichere Wahl, den Marker **nicht** zu setzen — dann überschreibt Plainva sie nie.

---

### Graph-Ansichten (`plainva.render: "graph"`)

Eine Graph-Ansicht wird wie jede nicht-native Ansicht gespeichert: `type: table` plus Render-Hinweis. Ihre Optionen liegen im SELBEN `views[i].plainva`-Namensraum:

```yaml
views:
  - type: table
    name: Netz
    plainva:
      render: graph
      graphEdges: [projekt]        # Relations-Eigenschaften, die als Kanten erscheinen
      graphColorBy: status         # Auswahl-/Status-Eigenschaft -> Knotenfarbe
      graphSizeBy: prio            # Zahl-Eigenschaft -> Knotengröße
      graphShowExternal: true      # Relationsziele außerhalb der Ansicht einblenden
      graphShowIncoming: true      # Relationen aus ANDEREN Datenbanken, die hierauf zeigen (z. B. die Aufgaben eines Projekts)
```

Alle Graph-Options-Schlüssel sind optional; ungesetzte werden komplett weggelassen. Obsidian rendert dieselbe Datei als einfache Tabelle und darf keinen Fehler zeigen.

Eine **Board**-Ansicht (`plainva.render: "board"`) kann zusätzlich `views[i].plainva.boardColumnOrder` tragen — eine Liste von Gruppen-Spalten-Schlüsseln (`__UNGROUPED__` markiert die Spalte ohne Wert), die eine manuelle Spaltenreihenfolge merkt. Auswahl/Status-Boards ordnen stattdessen die `options` der Eigenschaft um. Ungesetzt weglassen.

### Die Pinnwand-Ansicht (`plainva.render: "pinboard"`)

Eine Pinnwand wird wie jede nicht-native Ansicht gespeichert: `type: table` plus Render-Hinweis. Ihre Schlüssel liegen im selben `views[i].plainva`-Namensraum:

```yaml
views:
  - type: table
    name: Pinnwand
    plainva:
      render: pinboard
      pinboardOrder:                  # manuelle Reihenfolge der nicht angepinnten Karten
        - "Zettel/Einkauf.md"
      pinboardPinned:                 # angepinnt; Listenreihenfolge = Sektionsreihenfolge
        - "Zettel/Idee.md"
      pinboardFilterBy: note.labels   # Label-Quelle der Chip-Leiste; weglassen = Tags
```

Regeln: Angepinnte Pfade stehen nicht zusätzlich in `pinboardOrder`. Karten, die in keiner Liste stehen, zeigt Plainva oben, neueste zuerst (Anlagezeit). Einträge, deren Datei nicht mehr existiert oder aus der Quellmenge gefallen ist, werden ignoriert und beim nächsten Speichern bereinigt. Beim Umbenennen oder Verschieben einer Notiz zieht Plainva die Pfade in beiden Listen automatisch nach; externe Werkzeuge müssen dasselbe tun. Obsidian ignoriert die Schlüssel und zeigt die Ansicht als Tabelle.

## Nicht-anfassen und Sicherheit

- **`.plainva/`** enthält Backups und internen Zustand. Niemals daraus Programmlogik lesen oder hineinschreiben.
- **`.agent/`** enthält Plainvas KI-Regeln, Skills und Gedächtnis. Nur ändern, wenn Du genau das verlangst; `cloud: deny` und `web: deny` beachten (siehe KI-Datenschutzregel oben).
- **Unbekannte Schlüssel sind heilig.** Wenn Du eine `.base` oder eine Notiz neu schreibst, trage jeden Schlüssel unverändert mit, den Du nicht ändern wolltest. Plainva selbst erhält unbekannte `.base`-Schlüssel über eine interne Rohkopie; ein Fremd-Schreiber sollte dasselbe tun (parsen → nur das Gemeinte ändern → serialisieren).
- **Werte ändern sich in der Notiz, nicht in der `.base`.** Um eine Zelle zu setzen, bearbeite das Frontmatter der Notiz. Die `.base` entscheidet nur, welche Notizen und Spalten gezeigt werden.
- **Ergänze keine Top-Level-`.base`-Schlüssel** über `filters` / `formulas` / `properties` / `summaries` / `views` hinaus.
- **Encoding:** UTF-8. Neue Dateien: LF-Zeilenenden, kein BOM. Eine Notiz oder Textdatei, die schon CRLF-Zeilenenden oder ein BOM hat, behält sie — Plainva ändert sie nicht, und ein Werkzeug sollte es auch nicht tun. Die eine Ausnahme ist eine `.base`: Plainva schreibt sie neu, mit LF und ohne BOM, sobald sich ihre Konfiguration ändert. Ein Wagenrücklauf allein als Zeilenende (alte Mac-Dateien) wird gelesen, aber nicht bewahrt: Plainva speichert eine solche Datei mit LF, sobald es sie zum ersten Mal ändert.

## Siehe auch

- [Notizen & Markdown](Notes_and_Markdown.md) — dasselbe Material aus dem Blickwinkel „von Hand in der App schreiben"
- [Datenbanken (.base)](Databases_Base.md) — Datenbanken für den Alltag erklärt
- [OKF](OKF.md) — `type`, die Bundle-Version, die Trust-Felder aus OKF 0.2, index.md und die Vault-Konvertierung

## Farbstreifen / Icon / Tags · ganze Notiz

Filtere nach Farbstreifen, Icon, Tags der ganzen Notiz oder der Label-Eigenschaft der Pinnwandansicht. Tags werden als ganze Werte verglichen: #work trifft weder #workshop noch #work/child. Tags aus Text und Frontmatter werden zusammengeführt. Die Wertauswahl bleibt auch bei null Treffern aus der ganzen Quelle verfügbar; unbekannte gespeicherte Icon-Namen bleiben erhalten.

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

- `enthält nicht`: `!file.tags.contains("#work")`
- `ist leer`: `file.tags.isEmpty()`
- `ist nicht leer`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Aufgaben-Eigenschaften: Uhrzeit, Priorität, Erinnerung, Zustände

- **Uhrzeit der Fälligkeit.** Die Fälligkeits-Eigenschaft einer Aufgabe — die Datumsspalte der Datenbank, in einem deutschen Vault `frist` — kann eine Uhrzeit tragen: `frist: 2026-09-21T14:00`. Plainva liest die Uhrzeit unabhängig vom Typ der Spalte; ein reiner Tag (`2026-09-21`) und Mitternacht (`T00:00`) bedeuten beide „keine Uhrzeit“. Eine von Plainva angelegte Aufgaben-Datenbank typisiert die Spalte als Datum & Uhrzeit; eine ältere behält ihre reine Datumsspalte, bis Du das einmalige Angebot zur Umstellung annimmst. Zu Google, Microsoft und CalDAV reist eine Aufgabe weiterhin nur mit ihrem Tag.
- **Priorität.** Eine Auswahl-Spalte, deren Name in einer der zehn Plainva-Sprachen „Priorität“ bedeutet (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). Der Rang ist die Position der Option: erste = hoch, zweite = mittel, dritte = niedrig; leer = keine. Den Wortlaut der Optionen bestimmst Du.
- **Erinnerungs-Ausnahme.** `remind: off` schaltet die Erinnerung einer einzelnen Aufgabe stumm; `remind: 30` erinnert 30 Minuten vor ihrer Uhrzeit (nur sinnvoll bei einer Aufgabe mit Uhrzeit). Ohne die Eigenschaft gelten die Einstellungen.
- **Checkbox-Zustände.** `- [ ]` offen, `- [x]` erledigt, `- [/]` in Arbeit, `- [-]` abgebrochen. „In Arbeit“ zählt als offen, „abgebrochen“ als geschlossen; eine abgebrochene Unteraufgabe verlässt die Zählung `file.tasks`. Plainva schreibt `[/]` und `[-]` nur, wenn Du **Zustand setzen** wählst.
- **Prioritäts-Zeichen an einer Checkbox.** Gelesen: 🔺 ⏫ (hoch), 🔼 (mittel), 🔽 ⏬ (niedrig). Geschrieben: ⏫, 🔼 oder 🔽, vor dem ersten Datumsfeld.

<!-- journal-2026-09-20 -->
## Journal-Einträge

- **Wo.** Unter einer Überschrift der Tagesnotiz, deren Text die Journal-Überschrift des Vaults ist (Einstellung **Überschrift des Journals**, Vorgabe `Journal`); die Ebene der Überschrift (`#` bis `######`) spielt keine Rolle. Der Abschnitt endet an der nächsten Überschrift der obersten Ebene der Notiz. Zeilen in Code-Zäunen und HTML-Kommentaren sind keine Einträge.
- **Geschriebene Form.** `- HH:mm Text` — 24-Stunden-Ortszeit des Geräts, ein Leerzeichen, dann der Text. Weitere Zeilen desselben Eintrags sind Folgezeilen, eingerückt bis zum Text. Ein Aufgaben-Eintrag trägt das Kästchen vor der Uhrzeit: `- [ ] HH:mm Text`.
- **Ebenfalls gelesen.** `HH:mm:ss`, eine einstellige Stunde (`9:05`), die Aufzählungszeichen `*` und `+`, jeder Kästchen-Zustand (`[ ]`, `[x]`, `[/]`, `[-]`) und Listen mit Leerzeilen zwischen den Einträgen. Eine Listenzeile ohne Uhrzeit ist kein Eintrag und bleibt unberührt.
- **Reihenfolge.** Neue Einträge werden ans Ende des Abschnitts angehängt, vor abschließenden Leerzeilen; die Liste behält das Aufzählungszeichen und die Abstände, die die Notiz schon verwendet. Eine fehlende Überschrift wird mit dem eingestellten Text als `## Journal` am Ende der Notiz angelegt, mit einer Leerzeile Abstand. Keine bestehende Zeile wird umformatiert; Zeilenenden (LF oder CRLF) und das Frontmatter bleiben, wie sie sind.
- **Zusammenführen.** Haben zwei Geräte an denselben Abschnitt angehängt, vereinigt der Sync die Einträge nach Uhrzeit — ganze Einträge, nie einzelne Zeilen; identische Zeilen einmal, bei gleicher Uhrzeit die lokale zuerst. Das gilt auch, wenn beide Geräte die Notiz angelegt haben. Jeder andere Unterschied ist ein Konflikt wie bisher.
- **Einstellung.** `journalHeading` gehört zum Einstellungsprofil des Vaults, neben Ordner und Format der Tagesnotiz, damit jedes Gerät dieselbe Überschrift liest.
