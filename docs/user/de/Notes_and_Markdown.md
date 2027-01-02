# Notizen & Markdown

Stand: 2027-01-02

Jede Notiz in Plainva ist eine gewöhnliche Markdown-Datei (`.md`). Diese Seite erklärt, wie Du komfortabel schreibst und was dabei tatsächlich in der Datei landet — denn genau das macht Deine Notizen portabel: Jeder Text-Editor, Obsidian oder ein Git-Diff kann sie lesen.

## Das Grundprinzip: alles ist Text

Was Du in Plainva siehst — formatierter Text, Tabellen, Eigenschaften, Icons — wird als offener Text gespeichert:

```markdown
---
type: Note
tags: [projekt]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Mein Projekt

Ein **fetter** Gedanke mit einem Link auf [[Andere Notiz]].

- [ ] Erste Aufgabe
```

Der Block zwischen den `---`-Zeilen heißt **Frontmatter** (YAML): Dort liegen die Eigenschaften der Notiz. Darunter folgt der normale Markdown-Text. Plainva-eigene Darstellung (Icon, Header-Farbe) liegt gebündelt unter dem Schlüssel `plainva:` — andere Programme ignorieren ihn einfach.

## Schreiben in der Live-Vorschau

Die **Live-Vorschau** ist der Standard-Modus: Markdown wird beim Tippen gerendert, bleibt aber jederzeit editierbar.

### Das Slash-Menü

Tippe `/`, um das Einfüge-Menü zu öffnen: am Zeilenanfang, nach einem Leerzeichen, einer Klammer, einem Satzzeichen oder einem Emoji; ein `/` direkt hinter einem Buchstaben oder einer Ziffer, wie in `und/oder`, bleibt ein Schrägstrich. Der Knopf ＋ am Telefon und Strg+Leertaste öffnen das Menü überall. Es ist in Sektionen gegliedert:

- **Grundlagen** — Text, Überschrift 1–6, Aufzählung, Nummerierte Liste, Aufgabenliste, Zitat, Code-Block, Tabelle, Trennlinie, **Datum**, **Uhrzeit**, **Datum und Uhrzeit**, **Formel (LaTeX)**, **Mermaid-Diagramm**
- **Text formatieren** — Fett, Kursiv, Durchgestrichen, Inline-Code, Markierung, **Emoji**
- **Verknüpfen & Einbetten** — Link, Interner Link, Bild (Web), Internes Bild, Einbettung, Datenbank einbetten, Inline-Datenbank erstellen
- **Dokument** — Dokument-Icon, Header-Farbe, Vorlage einfügen
- **Callouts** — 13 Varianten (Notiz, Info, To-do, Zusammenfassung, Tipp, Erfolg, Frage, Warnung, Fehlschlag, Gefahr, Bug, Beispiel, Zitat)

### Weitere Schreibhelfer

- **Auswahl-Toolbar** — markiere Text, und eine kleine Leiste bietet **Fett**, **Kursiv**, **Durchgestrichen**, **Inline-Code**, **Markierung** und **Link** an.
- **`@`-Mentions** — tippe `@` mitten im Text: fügt **Datum** (Heute, Morgen, Gestern oder **Datum wählen…**, gespeichert als ISO-Datum), Links auf **Notizen** oder **Datenbanken** ein.
- **Datum und Uhrzeit** — die Slash-Befehle **Datum**, **Uhrzeit** und **Datum und Uhrzeit** (`/datum`, `/uhrzeit`, `/datetime`) schreiben das heutige Datum als `YYYY-MM-DD` und die aktuelle Uhrzeit als `HH:mm`, das Datum wie `@` **Heute**, die Uhrzeit wie das Journal. Es ist reiner Text: Er bleibt, wie er geschrieben wurde, und läuft nicht mit der Uhr mit.
- **Emoji** — der Slash-Befehl **Emoji** (`/emoji`) öffnet an der Schreibmarke einen Emoji-Picker; oder tippe `:name` (zum Beispiel `:rocket`) für Inline-Vorschläge. In beiden Fällen fügt Plainva das echte Emoji-**Zeichen** ein (portables Unicode), nie einen `:shortcode:` — so bleibt die Notiz in Obsidian, auf GitHub und überall sonst lesbar. (Das ist unabhängig vom **Dokument-Icon** der Notiz, das im Frontmatter liegt.)
- **Block-Griffe** — links neben jedem Absatz erscheint beim Überfahren ein Griff: per Drag verschiebst Du den Block, per Klick öffnet sich das Menü **Block-Aktionen** (**Umwandeln in** Text/Überschrift/Liste/Aufgabe/Zitat/Code-Block, **Duplizieren**, **Nach oben**/**Nach unten**, **Block löschen**). Ziehst Du eine Liste neben eine gleichartige Liste, fügt Plainva eine unsichtbare Trennzeile `<!-- -->` ein, damit beide Listen getrennt bleiben — in Markdown verschmelzen gleichartige Listen sonst trotz Leerzeile (auch in Obsidian).
- **Tabellen** — als Widget mit Klick-Editing in jeder Zelle. Die Zellen-Anzeige rendert Formatierung (**fett**, *kursiv*, `Code`, Markierung), klickbare Links (`[[Interner Link]]`, Web-Adressen) und `<br>` als Zeilenumbruch; beim Bearbeiten siehst Du den Rohtext. Das Tabellen-Menü bietet Zeilen/Spalten einfügen und löschen sowie die Ausrichtung (**Linksbündig**/**Zentriert**/**Rechtsbündig**). Die Zelle öffnet sich in einem Feld, das mit dem Text wächst und umbricht: **Eingabe** speichert, **Umschalt+Eingabe** setzt einen Zeilenumbruch (geschrieben als `<br>`), **Esc** verwirft. Eine Tabelle darf auch in einem Zitat, einem Callout oder einem Listenpunkt stehen; die **Live-Vorschau** zeichnet sie dort als Tabelle, und was Du in einer Zelle oder über das Tabellen-Menü änderst, schreibt Plainva an ihren Platz, ohne die übrigen Zeilen anzufassen. Lass unter der Tabelle eine Leerzeile (in einem Zitat oder Callout eine Zeile nur mit `>`): eine Zeile direkt darunter wird eine weitere Zeile der Tabelle, auch ohne `|`, wie in Markdown.
- **Listen** schreiben sich weiter (Enter setzt das nächste Listenzeichen), Code-Blöcke werden je Sprache farbig hervorgehoben (auch im Lesemodus), eingefügte Inhalte werden als Markdown übernommen (Smart-Paste), Überschriften lassen sich einklappen (Faltung). Was Du in Plainva kopierst oder ausschneidest und in Plainva wieder einfügst, behält sein Markdown: Überschriften, Links, Aufgaben und eingerückte Listen; das gilt auch für einen Abschnitt, den Du innerhalb einer Notiz ziehst.
- **Listen falten** — ein Klick auf den Punkt eines Listeneintrags mit Untereinträgen klappt sie ein; der Punkt wird zur Akzentfarbe und ein „…“ markiert die Stelle, ein zweiter Klick klappt wieder auf. Die Datei ändert sich dabei nie. Die Punkte wechseln je Ebene (• ◦ ▪), Folgezeilen stehen exakt unter dem Text ihres Eintrags — auch am Telefon, wo der Punkt die einzige Falt-Fläche ist.
- **Abschnitte falten** — in der **Live-Vorschau** steht hinter jeder Überschrift, unter der etwas steht, ein kleiner Pfeil; ein Klick (am Telefon ein Tipp) klappt den Abschnitt bis zur nächsten Überschrift gleicher oder höherer Stufe ein, der Pfeil wird zur Akzentfarbe und zeigt zur Seite, ein zweiter Klick klappt ihn wieder auf. Per Tastatur geht dasselbe mit `Strg+Umschalt+[` und `Strg+Umschalt+]` (macOS: `⌘⌥[` und `⌘⌥]`), auch im **Markdown-Quelltext**. Ist eine sehr große Notiz gerade erst geöffnet, klappt der Abschnitt ein, sobald Plainva sein Ende gelesen hat. Die Datei ändert sich dabei nie, und nach dem Schließen der Notiz ist alles wieder aufgeklappt. Was Du am Ende einer gefalteten Zeile tippst, landet in dieser Zeile; Enter beginnt eine neue Zeile unter dem gefalteten Abschnitt; hinter einem gefalteten Listenpunkt, Zitat oder Callout schreibt Enter dort die Liste oder das Zitat weiter, wie am Ende der letzten verborgenen Zeile. Würde Enter diese Zeile selbst ändern, etwa einen leeren Listenpunkt beenden, beginnt stattdessen eine einfache Zeile, oder der Abschnitt klappt nur auf. Entf und die Lösch-Kürzel nehmen von dort nichts Verborgenes mit: der Abschnitt klappt zuerst auf, und der nächste Druck löscht, was Du siehst. Dasselbe gilt für das Verschieben von Zeilen (`Alt+↑`, `Alt+↓`) und das Tauschen zweier Zeichen (`Ctrl+T` am Mac): an einer gefalteten Zeile klappt der Abschnitt zuerst auf, und der nächste Druck verschiebt, was Du siehst. Ist der ganze Abschnitt markiert, wandert er gefaltet mit. Die Rücktaste löscht wie gewohnt das letzte sichtbare Zeichen. Springst Du über die Gliederung, einen Link oder die Suche an eine Stelle in einem eingeklappten Abschnitt, klappt er von selbst auf. Überschriften in Zitaten, Callouts und Listen tragen keinen eigenen Pfeil; sie falten mit ihrem Block.
- **Scrollposition** — jede Notiz öffnet dort, wo Du sie verlassen hast; gemerkt wird das je Gerät, nicht synchronisiert.
- **Suchen & Ersetzen** in der aktuellen Notiz: `Strg+F` (siehe [Suche](Search.md)).
- **Rechtschreibprüfung** — in der Voreinstellung aus. Schalte sie unter **Einstellungen → App → Editor & Notizen** ein, und falsch geschriebene Wörter werden in Notizen, Tabellenzellen, E-Mails, Kommentaren, Journal-Einträgen und Aufgaben unterstrichen; Code, Web-Adressen, Schlüssel und Passwörter werden nie geprüft. Plainva nutzt die Rechtschreibprüfung Deines Systems und dessen Sprachen und bringt keine eigenen Wörterbücher mit. Solange sie an ist, öffnet ein Rechtsklick in solchem Text das Menü des Systems mit den Korrekturvorschlägen statt Plainvas eigenem; eine Tabellenzelle behält ihr Tabellenmenü. Die Einstellung gehört zu diesem Gerät. Unter Linux kommen die Wörterbücher vom System, in den Sprachen, die das System eingestellt hat: Wird nichts unterstrichen, installiere das Hunspell-Wörterbuch Deiner Sprache (etwa das Paket `hunspell-de-de`) und starte Plainva neu.

## Links und Backlinks

- **Interne Links**: `[[Notizname]]` (Wiki-Link) — per Slash-Menü oder `@` mit eingebauter Notiz-Suche. Klassische Markdown-Links `[Text](Pfad.md)` funktionieren ebenso, auch auf einen Ordner, ein Bild oder jede andere Datei des Vaults. Wie Links aussehen, wählst Du unter **Einstellungen → App → Erscheinungsbild**: **Links zu Notizen** — Wiki-Links und Markdown-Links in den Vault — **Unterstrichen**, **Getönt**, **Nur Farbe** oder **Dezent**, **Links ins Web** **Unterstrichen** oder **Nur Farbe**. Voreingestellt ist beides unterstrichen; ein Link auf eine Notiz, die es noch nicht gibt, bleibt in jeder Form gedämpft und gestrichelt.
- **Wie ein Link seine Notiz findet**: Ein Wiki-Link nennt eine Notiz bei ihrem **Dateinamen** — irgendwo im Vault, Groß- und Kleinschreibung spielt keine Rolle — oder bei ihrem Pfad, auch nur dessen Ende (`[[Kunden/Brief]]`). Trägt eine Notiz in ihren Eigenschaften einen `title`, führt auch dieser Titel zu ihr; eine Datei, die so *heißt* wie der Link, geht immer vor. Tragen zwei Notizen denselben Namen, gewinnt die im selben Ordner wie die verlinkende Notiz, dann die mit dem kürzeren Pfad — und eine Notiz dieses Namens auf der obersten Ebene des Vaults geht vor beiden. Um genau einen Ort zu nennen, schreibst Du einen Pfad: `/Ordner/Notiz` ab der obersten Ebene des Vaults, `./Notiz` oder `../Ordner/Notiz` ab dem Ordner der aktuellen Notiz. Die Antwort ist am Desktop und am Telefon dieselbe, im Graph, in den Backlinks und in Datenbanken. Wählst Du nach `[[` oder `@` eine Notiz aus, schreibt Plainva ihren Dateinamen und behält einen Titel, der anders lautet, als Linktext (`[[Brief|Angebotsbrief]]`); tragen zwei Notizen den Namen, schreibt es den Pfad.
- **Wie ein Markdown-Link seine Datei findet**: Ein Markdown-Link `[Text](Ziel)` wird zuerst vom Ordner der aktuellen Notiz aus gelesen — `[Brief](Ablage/Brief.md)` in `Projekte/Plan.md` ist `Projekte/Ablage/Brief.md`, wie jeder Markdown-Betrachter es liest. Liegt dort nichts, führt er dorthin, wohin der Wiki-Link desselben Textes führt: zum Pfad ab der obersten Ebene des Vaults, dann zum Dateinamen oder zum Ende eines Pfades irgendwo im Vault, zuletzt zum `title` einer Notiz. So finden `[Brief](Brief.md)` und `[Brief](Brief)` die Notiz in jedem Ordner. `.md` darf fehlen, Groß- und Kleinschreibung spielt keine Rolle, und ein Leerzeichen schreibst Du als `%20` — oder Du setzt das Ziel in spitze Klammern: `[x](<Mein Brief.md>)`. `/Ordner/Datei`, `./Datei` und `../Ordner/Datei` nennen genau einen Ort. Ein Ziel, das auf einen Schrägstrich endet, nennt einen **Ordner** (`[Ablage](Ablage/)`): der Link öffnet dessen `index.md` oder zeigt den Ordner, wenn er keine hat. Die Antwort ist am Desktop und am Telefon dieselbe — im Editor und im Lesemodus, in Tabellenzellen, im Journal und in Kommentaren —, im Graph und in den Backlinks.
- **Links auf einen Abschnitt**: `[[Notiz#Überschrift]]` öffnet die Notiz an dieser Überschrift, `[[#Überschrift]]` springt innerhalb der aktuellen Notiz, und `[Text](#überschrift)` im GitHub-Stil tut dasselbe — der wörtliche Überschriftentext und der Slug (`cool-header`) werden beide aufgelöst; `[[Notiz#^id]]` erreicht eine Zeile, die auf `^id` endet. Beim Tippen von `[[Notiz#` werden die Überschriften der Notiz angeboten. Eine Überschrift, die es nicht mehr gibt, meldet sich mit einer Nachricht, statt nichts zu tun.
- **Noch nicht angelegte Ziele**: Ein Wiki-Link auf eine Notiz, die es noch nicht gibt, wird **gedämpft und gestrichelt** dargestellt (in der Live-Vorschau wie im Lesemodus). Ein **Klick legt die Notiz an** und öffnet sie — sie liegt im Ordner der aktuellen Notiz (bzw. im angegebenen Pfad, wenn der Link einen enthält, z. B. `[[Ordner/Neue Notiz]]`). Möchtest Du vorher gefragt werden, aktiviere **Einstellungen → App → Editor & Notizen → Vor dem Anlegen leerer Links fragen**. Ein Markdown-Link tut dasselbe, wenn sein Ziel ein bloßer Notizname ist (`[x](Neue Notiz)`, `[x](Neue Notiz.md)`). Ein Markdown-Link, der einen Pfad, einen Ordner oder eine andere Art von Datei nennt und ins Leere führt, meldet, dass das Ziel nicht gefunden wurde, und legt nichts an.
- **Links nach draußen**: Plainva öffnet nur Web-Links (`http://`, `https://`), Mail-Adressen (`mailto:`) und Telefonnummern (`tel:`) — aus einer Notiz, einer Tabellenzelle, einer Eigenschaft vom Typ URL, E-Mail oder Telefon, dem Journal oder einer Mail. Jedes andere Schema (`javascript:`, `file:`, Links in andere Apps wie `obsidian://`) öffnet sich nicht, und eine Meldung sagt das; am Desktop wie am Telefon.
- **Backlinks**: Der Abschnitt **Backlinks** in der rechten Seitenleiste zeigt, welche Notizen auf die aktive verlinken — pro Quelldatei zusammengefasst, mit Zähler bei mehreren Vorkommen. Unter jeder Datei steht jede Fundstelle mit den Überschriften und Listenpunkten darüber und der Zeile selbst; ein Klick springt genau dorthin. Am Telefon zeigt das Kontext-Blatt der Notiz dieselben Fundstellen. Die Zeilen sind nach **Titel** geordnet; der Sortierknopf darüber wechselt zu **Zuletzt geändert** oder **Anzahl der Verweise**, dieselbe Wahl noch einmal kehrt die Richtung um, und dieses Gerät merkt sich die Wahl. Jede Fundstelle zeigt ihre Zeile mitsamt der Zeile davor und danach, soweit sie zum selben Abschnitt gehören; der Link selbst steht in der Linkfarbe, und eine lange Zeile wird um den Link herum gekürzt (am Telefon ebenso).
- **Umbenennen mit Link-Pflege**: Benennst Du eine Datei im Dateibaum um, aktualisiert Plainva alle Links darauf im ganzen Vault (Anker wie `#Abschnitt` bleiben erhalten) und meldet: „N Link(s) in M Datei(en) wurden auf den neuen Namen aktualisiert." Ein Link, der die Notiz über den `title` ihrer Eigenschaften erreicht, bleibt, wie er ist — dieser Titel ändert sich nicht mit dem Dateinamen.
- **Tags**: `#projekt` — oder verschachtelt `#projekt/website` — irgendwo im Text ist ein Tag. Es steht als kleine Pille da, beim Schreiben wie beim Lesen, und ein Klick darauf öffnet die Notizen, die es tragen (am Telefon: ein Tipp im Lesemodus). Was als Tag zählt und wie Tags Farbe bekommen: [Suche](Search.md).

## Links auf eine Notiz von außen

Jede Notiz hat eine Adresse, die sie von überall öffnet – aus einem Termin, einer Aufgabe in der Liste Deines Anbieters, einer Mail, einem Lesezeichen, einem Chat oder einer anderen App:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Link kopieren** legt diese Adresse in die Zwischenablage: am Desktop im ⋮-Menü der Notiz, im Tab-Menü und im Kontextmenü des Dateibaums, am Telefon im Menü der Notiz und im Blatt einer Datei.
- **An einer Überschrift oder Zeile**: Das Blockmenü (der Griff links neben einem Block, am Telefon das Block-Blatt) und am Desktop das Rechtsklick-Menü im Editor bieten **Link kopieren** – die Adresse genau dieser Überschrift oder dieses Blocks – und **Block-Link kopieren** – einen Link für Deine Notizen wie `[[Plan#Ziele]]` oder `[[Plan#^k3x9qa]]`. Ein Block ohne Kennung bekommt eine: Plainva schreibt ` ^k3x9qa` (sechs Buchstaben und Ziffern) ans Ende des Absatzes oder Listenpunkts, bei einer Tabelle in eine eigene Zeile darunter – als hättest Du es getippt, Rückgängig nimmt es zurück. Frontmatter, Codeblöcke, Formeln und leere Zeilen bekommen keine Kennung. Im Editor steht eine Kennung abgeschwächt am Ende ihrer Zeile und so, wie sie geschrieben ist, solange die Schreibmarke in der Zeile steht; der Lesemodus blendet sie aus.
- **Vorschläge**: Wenn Du `[[Notiz#^` tippst, erscheinen die Block-Kennungen, die die Notiz schon hat, mit dem Anfang ihres Texts.
- **In einem Termin**: **Notiz verlinken** im Termin-Editor fügt `[Titel](plainva://open?…)` in die Beschreibung ein. Die Termin-Vorschau zeigt den Link als Chip mit dem Namen der Notiz; ein Klick öffnet sie.
- **In Plainva angeklickt**: Ein `plainva://`-Link in einer Notiz, einer Mail, einem Termin oder einer Aufgabe öffnet die Notiz in Plainva, am Desktop und am Telefon. Er geht nie ans System.

Was ein Link kann und was nicht:

- Er **öffnet** nur. Er legt nie eine Notiz an, schreibt nichts, führt nichts aus und ändert keine Einstellung; Parameter, die Plainva nicht kennt, werden übergangen.
- `vault` ist der **Name** des Vaults, wie Plainva ihn zeigt – nie sein Ordner auf dem Datenträger. Auf einem anderen Gerät funktioniert der Link, wenn der Vault dort genauso heißt. Gehört der Name zu einem anderen Vault auf diesem Gerät, fragt Plainva, bevor es wechselt; hat kein Vault – oder mehr als einer – auf diesem Gerät den Namen, sagt Plainva das. Benennst Du einen Vault um, führen Links mit dem alten Namen nicht mehr hin. Gibt es den Vault auf diesem Gerät nicht, steht die Notiz aber im geöffneten Vault, fragt Plainva, ob sie dort geöffnet werden soll.
- `path` ist der Pfad der Notiz im Vault. Wurde die Notiz verschoben oder umbenannt, während ihr alter Name noch als `title` in ihren Eigenschaften steht, findet Plainva sie nach der Regel der Wiki-Links. Sonst sagt es, dass die Notiz nicht da ist.
- `heading=` oder `block=` (eines von beiden) springt zu einer Überschrift oder einem Block.
- Ein Link öffnet Notizen, Datenbanken, Bilder und Textdateien – nie ein Programm oder eine andere Datei, die das System öffnen würde. Dateien und Ordner, deren Name mit einem Punkt beginnt – versteckte Dateien, Plainvas eigene Ordner –, öffnet ein Link nie. Ein Link, der auf einen Vault gewartet hat, verfällt nach einer Minute.
- Links beginnen immer mit `plainva://`. Die Entwicklungs- und die Labs-Version antworten auf `plainva-dev://` und `plainva-labs://` und nehmen der installierten App so nie ihre Links weg.
- Das System lernt die Adresse bei der Installation von Plainva (Windows-Installer, macOS-App, deb- oder rpm-Paket, Android, iOS). Ein AppImage ohne Desktop-Integration ist nicht angemeldet; in Plainva angeklickte Links funktionieren dort trotzdem.

## Eigenschaften (Frontmatter)

Der Abschnitt **Eigenschaften** in der rechten Seitenleiste zeigt das Frontmatter der Notiz als Formular. Jede Eigenschaft ist eine Zeile: Typ-Symbol, Name, Wert und am rechten Rand, was die Zeile kann — ein Schloss bei geschützten Feldern, beim Überfahren **Eigenschaft löschen** und die Kommentar-Blase. Werte bearbeitest Du an Ort und Stelle; sie brechen um, statt abgeschnitten zu werden. Mit **Eigenschaft hinzufügen** legst Du neue an; jede Eigenschaft hat einen **Feldtyp**:

| Gruppe | Typen |
|---|---|
| **Einfach** | Text, Zahl, Kontrollkästchen, Datum, Datum & Uhrzeit |
| **Auswahl** | Auswählen, Status, Mehrfachauswahl |
| **Listen & Relationen** | Liste, Tags, Relation |
| **Web & Kontakt** | URL, E-Mail, Telefon |

Auswahl-Typen können feste Optionen mit **Farbe** und (bei **Status**) **Gruppe**/Stufe tragen — diese Optionslisten werden in Datenbanken (`.base`) gepflegt, siehe [Datenbanken (.base)](Databases_Base.md).

**Umbenennen:** Der Name einer Eigenschaft wird in ihrer Zeile geändert — nur in dieser Notiz. Wert, Kommentar und Reihenfolge bleiben, und einen Namen, den die Notiz schon trägt (gleich in welcher Schreibweise), lehnt Plainva mit einer Meldung ab. Am Telefon öffnet ein Tipp auf die Eigenschaft unter **Notiz-Details** → **Eigenschaften** ihr Blatt; unten steht **Umbenennen** (ebenso nach langem Drücken). Eine Spalte einer Datenbank benennst Du dagegen in allen ihren Notizen um, siehe [Datenbanken (.base)](Databases_Base.md).

Geschützt sind die **OKF-Systemfelder**, die Plainva verwaltet: `type` (der Wert ist als Dropdown bekannter Typen wählbar, Name/Feldtyp/Löschen sind gesperrt) und — wo es in älteren Notizen noch steht — `okf_version` (reine Anzeige; seit OKF 0.2 gehört das Feld nur in die Wurzel-`index.md`). Hintergrund: [OKF](OKF.md).

### Status, Veraltet-Hinweis und Prüfvermerk (OKF 0.2)

Fünf optionale Eigenschaften aus OKF 0.2 lassen eine Notiz sagen, woher sie stammt und ob sie noch gilt — Plainva zeigt sie an, ohne dass Du etwas einrichten musst:

- **Status-Abzeichen:** Trägt eine Notiz `status: draft` oder `status: deprecated`, steht im Dokumentkopf das Abzeichen **Entwurf** bzw. **Eingestellt**. `stable` bleibt still. Eine eigene `status`-Spalte mit anderen Werten (etwa `Offen`) ist davon unberührt — sie ist eine gewöhnliche Eigenschaft und bekommt kein Abzeichen.
- **Veraltet-Hinweis:** Ist `stale_after` überschritten, erscheint über der Notiz **Als veraltet markiert (seit …)** mit **Eigenschaften öffnen**. Der Hinweis ändert nichts an der Notiz; er erinnert nur.
- **Vertrauen & Herkunft:** Ein eigener Abschnitt im Eigenschaften-Bereich fasst `generated` (Erzeugt), `verified` (Geprüft), `sources` (Quellen, anklickbar), `status` und `stale_after` (Veraltet ab) zusammen und leitet daraus eine Stufe ab — **Nicht geprüft**, **Maschinell bestätigt** oder **Von einer Person geprüft**. Er erscheint, solange die KI auf diesem Gerät an ist oder die Notiz solche Felder trägt.
- **Als geprüft markieren:** Der Knopf in diesem Abschnitt hängt Deinen Namen mit dem aktuellen Zeitpunkt an die Geprüft-Liste an (`human:<Name>`); Plainva fragt den Namen einmal pro Vault ab und merkt ihn sich nur auf diesem Gerät (änderbar unter **Einstellungen → Vault → Notizen & Ablage → Anmerkungen → Dein Name (Anmerkungen und Prüfungen)**). Am Telefon findest Du dieselbe Aktion im Kontext-Blatt der Notiz.

`generated` und `sources` setzt Plainva nur dort, wo es selbst Notizen erzeugt — beim Import, bei der E-Mail-Erfassung, beim Aufgaben-Abgleich, wenn Du eine Antwort der KI mit **Als Notiz festhalten** behältst, und wenn die KI eine Notiz oder einen Datenbank-Eintrag anlegt (als Entwurf, den Du anlegst, oder sofort mit **Direkt übernehmen**); eine Notiz, die ein externer Agent anlegt, trägt ebenfalls `generated`. Der Editor stempelt nie, und bestehende Notizen werden nicht nachträglich bestempelt. Den Feldvertrag findest Du in der [Dateiformat-Referenz](File_Format_Reference.md), die Hintergründe unter [OKF](OKF.md).

## Dokument-Icon und Header-Farbe

Jede Notiz kann ein Icon (Notion-artig über dem Titel, auch im Tab und Dateibaum sichtbar) und einen Farbstreifen über die volle Breite tragen:

- In der Live-Vorschau über dem Titel: **Icon hinzufügen** / **Farbstreifen hinzufügen** (später: **Icon ändern** / **Farbstreifen ändern**) — oder per Slash-Befehle **Dokument-Icon** und **Header-Farbe**.
- Der Icon-Picker kennt zwei Modi — **Emoji** und **Icons** —, die gleich bedient werden: dieselbe Kopfzone, dieselbe Suche, in beiden Modi **Kategorien** (Reiter) und ein Bereich **Zuletzt verwendet**, der auch einen Neustart überlebt.
- Der Icon-Satz umfasst rund **400 kuratierte Icons** in zehn Kategorien (Wissen & Dateien, Arbeit & Aufgaben, Technik, Menschen & Kontakt, Kreativ & Medien, Alltag & Zuhause, Natur & Wetter, Reisen & Orte, Geld & Zahlen, Zeichen & Zustände). Die Suche greift auf Namen und Stichwörter, auch deutsche.
- Im Icon-Modus wählst Du oben eine **Farbe** — dieselbe Palette wie beim Farbstreifen, **A** für die Standardfarbe, die Scheibe mit dem Farbring (**Eigene Farbe …**) für einen freien Wert; sie gilt für das Icon, das Du anschließend antippst. Dasselbe Raster findest Du überall, wo Plainva eine Farbe fragt — auch am Telefon.
- Gespeichert wird beides im Frontmatter unter `plainva:` (`icon`, `icon_color`, `header_color`) — reine Darstellung, die andere Programme nicht stört.

## Vorlagen (Templates)

Lege einen **Vorlagen-Ordner** in den **Einstellungen → Vault → Notizen & Ablage** (über **Ordner auswählen…** neben dem Feld wählst Du den Ordner auch direkt im Vault) fest. Dann fügst Du Vorlagen per `Strg+Alt+T` oder Slash-Befehl **Vorlage einfügen** ein. Vorlagen bestimmen den Inhalt neuer Dateien vollständig — inklusive Frontmatter: Bringt die Vorlage ein eigenes `type` mit, gewinnt es. Beim Einfügen in eine bestehende Notiz bleibt das Frontmatter der Vorlage außen vor — es landet nur der Inhalt.

**Platzhalter**: Vorlagen setzen benannte Platzhalter ein — keine Skripte, keine Ausdrücke; nichts davon führt Code aus.

| Platzhalter | Was er einsetzt |
| --- | --- |
| `{{title}}` | Den Titel der Notiz |
| `{{date}}`, `{{time}}` | Datum bzw. Uhrzeit; mit eigenem Format: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Verschobenes Datum, mit Format kombinierbar |
| `{{yesterday}}`, `{{tomorrow}}` | Vortag, Folgetag |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Den Wochentag dieser bzw. der nächsten Woche; Format nach einem zweiten Doppelpunkt: `{{weekday:monday:DD.MM.}}`. Wo die Woche beginnt, folgt Deiner Kalender-Einstellung |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Einen Link auf die Tagesnotiz von heute, morgen oder gestern; mit eigener Beschriftung: `{{daily+1:Morgen}}` — „heute“ ist der Tag, der nach **Der Tag endet um** gerade läuft; in einer Tages- oder Besprechungsnotiz der Tag dieser Notiz |
| `{{folder}}`, `{{vault}}` | Ablageordner der Notiz, Name des Vaults, wie Plainva ihn nennt (der Name, den Du ihm gegeben hast, sonst am Desktop sein Ordner) |
| `{{cursor}}` | Kein Text — markiert, wo die Schreibmarke danach steht |
| `{{prompt:Label}}`, `{{prompt:Label\|Vorgabe}}` | Fragt Dich nach Text (angezeigt als *Label*) |
| `{{select:Label\|A,B,C}}` | Fragt Dich mit einer Auswahlliste |
| `{{date_prompt:Label}}` | Fragt Dich nach einem Datum |
| `{{selection}}` | Den markierten Text — beim Einfügen einer Vorlage |
| `{{clipboard}}` | Die Zwischenablage — sie erscheint als **vorbelegte Frage**, nie unbemerkt in der Notiz |
| `\{{date}}` | Den Platzhalter selbst, unaufgelöst |

**Sprache der Datumsangaben**: Wochentage und Monatsnamen (`dddd`, `MMMM`) erscheinen in der Sprache der App — in einer deutschen Oberfläche schreibt `{{date:dddd, D. MMMM YYYY}}` also *Mittwoch, 29. Juli 2026*. Der **Dateiname** einer Tagesnotiz bleibt bewusst englisch: er muss zu dem Format passen, mit dem er angelegt wurde, sonst findet Plainva bestehende Tagesnotizen nicht mehr wieder.

**Einfügen in eine Tagesnotiz**: Eine Vorlage, die Du in eine Tagesnotiz einfügst, füllt `{{date}}`, `{{date+1}}` und `{{daily-1}}` mit dem Tag dieser Notiz, nicht mit heute — wie beim Anlegen der Tagesnotiz aus ihrer Vorlage. `{{time}}` bleibt die aktuelle Uhrzeit; in jeder anderen Notiz ist `{{date}}` heute.

Fragt eine Vorlage etwas, stellt Plainva **alle** Fragen zusammen in einem Dialog, bevor die Notiz geschrieben wird — beim Einfügen wie beim Anlegen; ein Abbruch legt nichts an. Nur bei Notizen, die im Hintergrund entstehen (etwa beim Aufgaben-Abgleich), wird nicht gefragt: dort bleiben die Antworten leer. Ein Platzhalter, den Plainva nicht kennt, bleibt sichtbar stehen — so sieht ein Tippfehler wie ein Tippfehler aus.

**Auf dem Telefon** arbeitet dieselbe Engine: Die Platzhalter werden ersetzt, die Fragen einer Vorlage erscheinen zusammen in einem Blatt (ein Abbruch legt nichts an), und die Zuordnungen Ordner → Vorlage und Notiztyp → Vorlage greifen auch dort — eine Notiz in `Projekte/` beginnt also auf beiden Geräten gleich. Zuordnen kannst Du auch am Telefon (**Einstellungen → Notizen & Ablage**), und `{{weekday:…}}` richtet sich dort nach **Wochenbeginn** unter **Einstellungen → Erscheinungsbild**; diese Einstellung gehört zum geöffneten Vault und reist mit ihm auf Deine anderen Geräte, sodass dieselbe Vorlage auf beiden dasselbe Datum ergibt.

**Vorlagen-eigene Angaben**: Eine Vorlage kann Angaben tragen, die nur für sie selbst gelten — dass ihre Aufgaben nicht in der **Aufgaben**-Übersicht auftauchen, oder zu welchen Datenbanken sie gehört. Eine daraus erstellte Notiz erbt sie nicht. Notizen, die Du bis Version 0.8.5 aus einer Vorlage erstellt hast, können sie noch tragen; wie Du sie findest, steht in den [Häufigen Fragen](FAQ.md).

**Vorlagen je Ordner**: Unter **Einstellungen → Vault → Notizen & Ablage → Vorlagen** ordnest Du einem Ordner eine Vorlage zu — jede neue Notiz dort startet dann aus ihr, ohne dass Du etwas wählst. Die Zuordnung gilt auch für Unterordner; passen mehrere, gewinnt der längste Pfad (`Projekte/Kunden` schlägt `Projekte`). Genauso ordnest Du eine Vorlage einem **Notiztyp** zu; sie greift, wenn für den Ordner nichts hinterlegt ist — Ordner schlägt Typ. Über **Neue Notiz aus Vorlage …** (Rechtsklick im Dateibaum, Befehls-Palette oder Schnellöffner) wählst Du eine Vorlage ausdrücklich — das schlägt jede Zuordnung. Die Zuordnungen liegen in den Einstellungen, nicht in den Notizen, und reisen über die Einstellungs-Synchronisation auf Deine anderen Geräte.

Vorlagen erstellen geht von überall: Die Befehls-Palette (`Strg+P`) bietet **Neue Vorlage erstellen** (eine frische Vorlage öffnet sich zum Bearbeiten) und **Aktuelle Notiz als Vorlage speichern** (kopiert die offene Notiz in den Vorlagen-Ordner). Vorlagen sind gewöhnliche Markdown-Dateien — bearbeite, benenne oder lösche sie direkt im Dateibaum. Auf dem Telefon stehen beide ebenfalls in der Befehlspalette (`>` im Suchfeld); für den zweiten öffnest Du sie aus dem **⋮**-Menü der Notiz → **Befehle**.

## Tägliche Notizen

**Tagesnotiz** (Seitenleiste) oder ein Klick im **Kalender** erstellt die Notiz des Tages nach Deinem **Datumsformat** im eingestellten **Basis-Ordner für Tagesnotizen**, optional aus einer Vorlage.

Eine Tagesnotiz kann auch ein **Journal** tragen: kurze Einträge mit Uhrzeit (`- 14:05 Text`) unter der Überschrift **Journal**, geschrieben mit `Strg+Umschalt+J` oder **Journal-Eintrag** und über alle Tage hinweg gelesen in der Journal-Ansicht. Es sind gewöhnliche Listenzeilen — siehe [Journal](Journal.md).

## Aufgaben, Formeln, Diagramme und Fußnoten

- **Aufgaben-Checkboxen**: `- [ ] Aufgabe` wird überall als Checkbox angezeigt — und im **Lesemodus** kannst Du sie direkt anklicken: Plainva schreibt `[x]` bzw. `[ ]` in die Datei zurück. Eine erledigte Aufgabe steht gedämpft und durchgestrichen da — in der Notiz genauso wie in der Aufgabenansicht.
- **Callouts**: Ein Zitat, das mit `> [!tip] Titel` beginnt (oder einer der 13 Varianten aus dem Slash-Menü), steht als eine Karte da — feine Linie in der Farbe des Callouts, leichte Tönung, der Titel in dieser Farbe; ohne Titel zeigt die Karte den Namen ihrer Variante. Das sieht in der Live-Vorschau, im Lesemodus und am Telefon gleich aus; ein gewöhnliches Zitat behält seinen Balken.
- **Verschachtelte Listen**: Ab der zweiten Ebene zeigt eine feine Linie unter jedem übergeordneten Punkt, welche Einträge zusammengehören — in der Live-Vorschau und im Lesemodus.
- **Mathe (LaTeX)**: `$E = mc^2$` im Fließtext und `$$…$$` als Block werden im Lesemodus UND in der Live-Vorschau als Formeln gerendert (KaTeX). Steht die Schreibmarke in der Formel, siehst Du die Syntax; ein Klick auf eine gerenderte Formel öffnet sie zum Bearbeiten. Nur der Quelltext-Modus zeigt immer die rohe Syntax. Den `$$…$$`-Block musst Du nicht auswendig kennen — der Slash-Befehl **Formel (LaTeX)** (`/katex`) fügt ihn ein und setzt die Schreibmarke hinein. Ein Wiki-Link `[[…]]` bleibt auch zwischen Dollarzeichen ein Link: Steht er in einer Formel, zeigen Lesemodus und Live-Vorschau diese Stelle als Text mit dem Link, nicht als Formel (etwa `$A[[1,2]]$`).
- **Mermaid-Diagramme**: Ein Codeblock mit der Sprache `mermaid` (am schnellsten über den Slash-Befehl **Mermaid-Diagramm**, `/mermaid`) wird im Lesemodus und in der Live-Vorschau als Diagramm gezeichnet — ein Klick auf das Diagramm zeigt den Code zum Bearbeiten:

  ````markdown
  ```mermaid
  graph TD
    Idee --> Notiz --> Wissen
  ```
  ````

- **Fußnoten**: `Text[^1]` und am Ende `[^1]: Die Fußnote.` — der Lesemodus rendert Verweis und Fußnotenapparat mit Sprungmarken. Am schnellsten geht es über den Slash-Befehl **Fußnote** (`/fußnote`): Er fügt den nächsten freien Verweis ein und springt direkt in die Definition am Notizende.
- **Tasks-Abfragen**: Ein Codeblock `tasks`, geschrieben für Obsidian, wird in der Live-Vorschau und im Lesemodus als Aufgabenliste gezeichnet — die Aufgaben kannst Du dort direkt abhaken. Die Abfrage selbst bleibt unverändert in der Notiz; siehe [Tasks-Abfragen aus Obsidian](Tasks.md#tasks-abfragen-aus-obsidian).

## Text von rechts nach links

Arabisch, Hebräisch, Persisch und andere Schriften, die von rechts nach links laufen, setzt Plainva automatisch von rechts nach links — Absatz für Absatz, ohne Einstellung. Jeder Absatz, jede Überschrift, jeder Listenpunkt, jede Zitatzeile und jede Tabellenzelle richtet sich nach dem ersten Buchstaben hinter der Markdown-Syntax: Ein Absatz, der mit einem arabischen Wort beginnt, läuft von rechts, einer mit einem lateinischen Wort von links, und eine Notiz darf beides mischen. Aufzählungspunkte, Kästchen, Zitatbalken und Einzug wandern mit dem Text nach rechts; das `x` in `- [x]` zählt nicht als Wort, eine erledigte Aufgabe bleibt also rechts. Eine Zeile ohne Buchstaben (eine Zahl, ein neuer leerer Listenpunkt) behält die Richtung der Zeile darüber.

- Dieselbe Regel gilt in der **Live-Vorschau**, im **Markdown-Quelltext** und im **Lesemodus**, am Desktop wie am Telefon, und auf den Karten der **Pinnwand** und im **Journal**.
- Codeblöcke, Formeln und die Eigenschaften am Kopf einer Notiz bleiben immer links-nach-rechts.
- Die Oberfläche behält ihre Sprache und ihr Layout: Namen im Dateibaum, in Suchtreffern und in Listen bleiben an ihrem Platz und zeigen nur ihre Zeichen in der richtigen Reihenfolge.
- Beginnt ein Absatz mit einem lateinischen Wort (etwa einem Produktnamen), läuft er von links nach rechts. Stell ein Wort Deiner Sprache an den Anfang, dann dreht er sich.

## Drucken und als PDF speichern

Im **⋮**-Menü des Editors und in der Befehls-Palette (`Strg+P`) findest Du **Drucken / Als PDF…**: Gedruckt wird immer die Leseansicht (aus Live/Quelltext wechselt Plainva vorher automatisch hinein). Im Systemdialog kannst Du statt eines Druckers auch „Als PDF speichern" wählen.

## Notiz exportieren

- **Als Markdown exportieren…** (⋮-Menü des Editors oder Befehls-Palette): speichert über den Systemdialog eine Kopie der Notiz an einen beliebigen Ort — zum Beispiel für ein anderes Programm. Verknüpfte Anhänge (Bilder) werden nicht mitkopiert; verweist die Notiz auf welche, zeigt Plainva einen kurzen Hinweis. Trägt die Notiz offene Anmerkungen, fragt Plainva vorher **Anmerkungen mitexportieren?** — **Als Liste am Ende (überall lesbar)** oder **Im Text markieren (CriticMarkup)**; die unsichtbaren Anker-Markierungen fallen in jedem Fall weg.
- **PDF**: Nutze **Drucken / Als PDF…** (oben) und wähle im Systemdialog „Als PDF speichern".

## Notiz in einer anderen App öffnen

Deine Notizen sind einfache `.md`-Dateien, jeder Markdown-Editor kann sie öffnen. Im **⋮**-Menü des Editors gibt es **In Standard-App öffnen**: Damit übergibt Plainva die aktuelle Notiz an die App, die Dein System für Markdown-Dateien verwendet (etwa Byword, MacDown oder VS Code). Plainva beobachtet die Datei weiter, sodass dort gemachte Änderungen hier automatisch erscheinen.

## Bilder und Anhänge

- **Einfügen**: Slash-Befehle **Internes Bild** (aus dem Vault suchen & einbetten) oder **Bild (Web)** (per URL). Außerdem: Eine Datei aus der Zwischenablage einfach **einfügen** (Strg+V) — ein Bild ebenso wie ein PDF oder eine Tabelle. Und Du kannst Dateien **aus dem Datei-Explorer in den Editor ziehen**: Bilder werden eingebettet (`![[…]]`), andere Dateien kopiert und verlinkt (`[[…]]`). Wohin diese Dateien kommen, ist eine Einstellung: **Einstellungen → Dein Vault → Notizen & Ablage → Anhänge-Ordner** (Vorgabe `Attachments`, mit Ordner-Browser). Lässt Du sie leer, bleiben die Dateien neben der Notiz — so wie Plainva es vor dieser Einstellung gemacht hat. Der Ordner reist mit der Einstellungs-Synchronisation, also legen Rechner und Telefon Anhänge am selben Ort ab.
- **Datei anhängen…**: Der Slash-Befehl **Datei anhängen…** und derselbe Eintrag im **⋮**-Menü der Notiz öffnen den Dateidialog Deines Systems; am Telefon findest Du ihn im **＋**-Blatt unter **Datei vom Gerät…**. Die Datei wird in den Anhänge-Ordner kopiert — Bilder werden eingebettet (`![[…]]`), alles andere verlinkt (`[[…]]`).
- **Ton wird abgespielt**: Eine eingebettete Tondatei (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) zeigt einen Abspieler statt ihres Namens — im Editor, im Lesemodus, auf Pinnwand-Karten und in Journal-Zeilen. Angehängter Ton wird deshalb wie ein Bild eingebettet (`![[…]]`) und nicht nur verlinkt. Filme spielt Plainva nicht ab; eine eingebettete `.mp4` erscheint als Dateikarte (nächster Punkt).
- **Andere Dateien als Karte**: Eine eingebettete Datei, die weder Bild noch Ton noch Notiz ist — `![[Mietvertrag.pdf]]`, eine Tabelle, ein Archiv, ein Film —, erscheint als Karte mit Name, Größe und Ordner, im Editor und im Lesemodus, am Computer und am Telefon. **Öffnen** gibt sie ans System: Am Computer öffnet sie das Programm, das für diesen Typ eingestellt ist, am Telefon bietet das Teilen-Menü die Apps an, die es können. Eine PDF zeigt Plainva nicht in der Notiz. Ein Zusatz wie Obsidians `#height=600` hinter dem Namen bleibt in der Datei und ändert nichts. Liegt die Datei nicht im Vault, sagt die Karte, dass sie nicht gefunden wurde.
- **Einbettungen in HTML** — Eine Einbettung zwischen HTML-Tags (`<p align="center">`, `<details>`) bleibt im Editor Text, wie im Lesemodus und in Obsidian, das in HTML kein Markdown darstellt. Lass eine Leerzeile im Element, dann erscheint das Bild.
- **Verlinken**: Tippst Du `[[`, schlägt Plainva zuerst Notizen vor und darunter, unter **Anhänge**, die Dateien Deines Vaults.
- **Ansehen**: Bilddateien (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) öffnen im eingebauten Bildviewer mit **Vergrößern**/**Verkleinern**, **Einpassen** und **Originalgröße (1:1)**.
- **Bearbeiten**: Der Knopf **Bearbeiten** öffnet den Bild-Editor mit **Zuschneiden**, Drehen/Spiegeln, **Größe ändern**, Zeichenwerkzeugen (**Stift**, **Pfeil**, **Rechteck**, **Text**) sowie **Rückgängig**/**Wiederholen**. Speichern direkt oder **Als Kopie speichern…**. Bearbeitbar sind PNG, JPG und WebP; andere Formate öffnen nur zur Ansicht.
- **Textdateien** öffnen in Plainva selbst: `.txt`, `.csv`, `.json`, `.yaml`, Quelltext und Ähnliches. Braucht Dein Vault mehr, trägst Du die Endungen unter **Einstellungen → Dein Vault → Notizen & Ablage → Weitere Textdateien** ein — die Liste kann nur erweitern, nie etwas wegnehmen. Verrät der Dateianfang, dass es doch keine Textdatei ist, zeigt Plainva sie nicht an, sondern bietet das Standardprogramm an: sie anzuzeigen und zu speichern würde sie beschädigen. Ebenso eine Datei — auch eine Notiz —, die in einer anderen Kodierung als UTF-8 geschrieben ist, etwa Windows-1252: Plainva zeigt **Diese Datei ist kein Text** und schreibt nichts über sie. Eine so geöffnete Datei behält beim Speichern ihre Zeilenenden und ihr BOM, wie eine Notiz auch — sie gehört Dir, nicht Plainva. Die eine Ausnahme ist eine Datei mit alten Mac-Zeilenenden (ein Wagenrücklauf allein): Plainva speichert sie beim ersten Ändern mit LF und weist Dich darauf hin. Beim Bearbeiten färbt Plainva den Text anhand der Dateiendung ein — dieselbe Hervorhebung wie in einem Codeblock innerhalb einer Notiz. Die Notiz-Werkzeuge bleiben dabei aus: keine Live-Vorschau, kein Eigenschaften-Kopf, keine `[[Links]]`, kein „/"-Menü. Suchen und Ersetzen bleibt, weil das eine Textfunktion ist und keine Notiz-Funktion. Am Telefon steht **Weitere Textdateien** an derselben Stelle.
- Sonstige Anhänge öffnen per Klick im Standardprogramm des Systems — im Dateibaum ebenso wie über einen `[[Link]]`, ein Lesezeichen oder die Suche.

## Und Obsidian?

Alles bleibt Standard-Markdown mit Standard-Frontmatter. Obsidian öffnet die Dateien vollständig; den gebündelten `plainva:`-Schlüssel zeigt es als nicht editierbares Objekt in den Properties an — das ist beabsichtigt und stört nicht.

## Siehe auch

- [Datenbanken (.base)](Databases_Base.md) — Notizen als Tabelle, Board oder Kalender
- [OKF](OKF.md) — was `type`, die Bundle-Version und die Felder aus OKF 0.2 bedeuten
- [Suche](Search.md) und [Tastenkürzel](Keyboard_Shortcuts.md)

## Auswahl formatieren

Erstreckt sich eine Auswahl über mehrere Zeilen, werden **Fett**, *Kursiv*, Durchgestrichen, Hervorhebung und Inline-Code getrennt auf jede nichtleere Zeile angewandt. Listen-, Zitat-, Überschriften- und Aufgabenpräfixe bleiben außerhalb der Inline-Markierungen. Links bleiben einzeilig, weil ein mehrzeiliger Linktext kein portables Markdown ist.

Eine ATX-Überschrift und eine GFM-Aufgabe sind alternative Blocktypen. Plainva schreibt deshalb keine fehlerhafte Mischform. Inline-Formatierungen funktionieren in beiden Blöcken vollständig; nutze `- [ ] **Wichtige Aufgabe**` für einen hervorgehobenen Aufgabentitel.

## Abschnitte und Blöcke einbetten

`![[Notiz#Überschrift]]` zeigt den Abschnitt einschließlich seiner Unterüberschriften bis zur nächsten gleich- oder höherstufigen Überschrift. `![[Notiz#^block-id]]` zeigt den adressierten Absatz, Listeneintrag oder den vor einer allein stehenden Block-ID liegenden Block. Ein normaler Link `[[Notiz#^block-id]]` springt auch im Lesemodus dorthin.

Bei gleichen Überschriften kannst Du eine eindeutige Abschnittskette (`#Projekt#Ergebnis`) oder den nummerierten Anker (`#ergebnis-1`) verwenden. Fehlende oder mehrdeutige Ziele zeigen einen Hinweis. Die Quelle bleibt über die Einbettung erreichbar. Verschachtelungen sind begrenzt; Codebeispiele werden nicht als Einbettungen ausgeführt. Auf dem Telefon zeigt die Karte den gewählten Abschnitt oder Block ohne die vierzeilige Kürzung der allgemeinen Notizvorschau. Bestehende Dateien werden nicht verändert.

## Listen sicher bedienen

Ein Listeneintrag wird erst nach einem abgeschlossenen Tipp oder Klick auf seinen Punkt eingeklappt. Ziehen, Scrollen, ein abgebrochener Kontakt oder eine Mehrfinger-Geste klappen ihn nicht ein. Die Einrückung bleibt auch bei Schriftwechsel und schmalen Fenstern ruhig; Quelltext, Tabs und Cursorposition bleiben erhalten.

## Auswahlleisten im sichtbaren Bereich

Am Desktop folgt die Formatierungsleiste Deiner Auswahl auch beim Scrollen und bleibt mit Abstand zum Bildschirmrand sichtbar; bei wenig Platz wechselt sie die Seite der Auswahl oder bricht ihre Knöpfe um. Am Telefon schwebt über einer Auswahl nichts, denn dort erscheint das Menü des Systems: Beim Schreiben kommen **Inline-Code**, **Markierung** und **Link** in die Bearbeitungsleiste, solange Text markiert ist; beim Lesen stehen **Kopieren**, **Alles auswählen** und die verfügbaren Bearbeitungs-, Kommentar- und KI-Aktionen in einer Leiste am unteren Rand, jede als Symbol mit einem kurzen Wort darunter.

## Eigenschaften vervollständigen

Beim Hinzufügen erscheinen bekannte Namen mit Typ und Häufigkeit. Bereits vorhandene und reservierte Namen werden nicht angeboten. Der Typ einer zuständigen Datenbank hat Vorrang, danach folgen der Indextyp und das lokale Typregister. Für Text und Listen werden passende Werte aus dem Notizordner vorgeschlagen; „Im ganzen Vault suchen“ erweitert den Bereich. Listen werden als einzelne Werte angeboten. Definierte Datenbank-Optionen bleiben exklusiv, auch bei einer leeren Liste. Freie Eingaben bleiben möglich; erst die bestätigte Bearbeitung ändert die Notiz. Text und Listen behalten ihren Typ. Dies gilt für die Notizeigenschaften und Datenbank-Zellen am Desktop und mobil.

### Bild öffnen

**Bild öffnen** steht bei lokalen Bildern in der Lesedarstellung und Live-Vorschau sowie im Bild-Kontextmenü bereit. Mobil vergrößerst Du im Bildbetrachter mit zwei Fingern, einem Doppeltipp oder den Zoomknöpfen; **Zoom zurücksetzen** zeigt das ganze Bild. Zurück führt zur Notiz. Langes Drücken auf das eingebettete Bild bleibt für die Bildaktionen des Betriebssystems erhalten, ebenso die Markierung einer Bildregion für Kommentare.

## Sehr große Notizen

Eine Notiz kann so groß werden, dass ein Gerät sie nicht mehr formatiert lesen kann: eine Tabelle mit Tausenden Zeilen, eine Liste mit Zehntausenden Punkten, Megabytes an Text in einem Absatz. Damit sie trotzdem auf jedem Gerät öffnet, liest Plainva dann ihre schwersten Teile als reinen Text. Am Computer liegt diese Grenze etwa viermal so hoch wie am Telefon, weil er mehr Speicher hat. Über der Notiz steht **Diese Notiz ist sehr groß. Ein Teil davon wird als Text gezeigt.**; das ⓘ daneben erklärt, was das heißt, und **Zur Stelle** springt im Editor zur ersten solchen Stelle.

In diesen Teilen fehlt nur die Formatierung: Tabellen, Listen, Links und Hervorhebungen erscheinen als Quelltext. Sonst zählt der Text wie jeder andere: die Suche findet ihn, seine Links erscheinen in Backlinks und Graph, seine Tags und Aufgaben werden gefunden, und beim Umbenennen einer Notiz schreibt Plainva auch seine Links um. Steht irgendwo in einer solchen Notiz die Zeichenfolge `]:` – bei einer Fußnote (`[^1]: …`), einem Verweis (`[1]: https://…`), aber auch in Code –, liest Plainva in Absätzen mit eckigen Klammern mitunter Links und Tags nicht: Was eine Fußnote oder ein Verweis anderswo in der Notiz aus diesen Klammern macht, kann Plainva dort nicht wissen. Beim Umbenennen einer Notiz meldet Plainva, wenn es dort Links stehen lässt. Überschriften und Eigenschaften bleiben so lange wie möglich erhalten; eine Überschrift mit einem Verweis wie `[Text][1]` kann in Gliederung, Suche und als Sprungziel so erscheinen, wie sie geschrieben ist, wenn sie selbst oder die Definition in einem als Text gezeigten Teil steht. Teilst Du die Notiz in mehrere auf, wird alles wieder formatiert.

Manche Teile liest Plainva auch stückweise nicht; dann steht über der Notiz **Ein Teil dieser Notiz wird als Text gezeigt, seine Links werden nicht gelesen.** Das geschieht bei einem einzelnen Absatz, der auch dafür zu groß ist (ab etwa einem Viertel Megabyte ohne Leerzeile, auch in einem Zitat; in einem Zitat, dessen Tiefe von Zeile zu Zeile wechselt, schon ab etwa 100 Kilobyte; am Computer liegen diese Grenzen mindestens anderthalbmal so hoch), und bei einem Block, der sich nicht an den Punkten einer Liste teilen lässt, etwa einer langen Liste unter einem einzigen Punkt, und mit dem Rest der Notiz hinter einer einzelnen Zeile von mehr als etwa 50 Megabyte (am Computer etwa 200). Selten kann Plainva den Aufbau einer Notiz nicht sicher bestimmen; dann gilt alles unter ihren Eigenschaften als ein solcher Teil. Die Links eines solchen Teils fehlen dann in Backlinks und Graph, und beim Umbenennen einer Notiz bleiben sie, wie sie sind; nennt ein solcher Teil die umbenannte Notiz, meldet Plainva, dass Verweise auf den alten Namen bestehen bleiben können. Die Suche findet ihn trotzdem, und seine Aufgaben werden gefunden; seine Tags findet Plainva nicht in jedem solchen Teil, damit kein falsches dazukommt. **Zur Stelle** springt zu diesem Teil. Teilst Du die Notiz in kleinere auf, wird er wieder gelesen – einen langen Absatz liest Plainva auch, wenn Du ihn mit Leerzeilen aufteilst, ein langes Zitat, wenn Du es in mehrere Zitate teilst (mit einer ganz leeren Zeile ohne `>`), eine lange Liste unter einem Punkt auch, wenn Du ihre Punkte eine Ebene höher stellst.

Während Du in einer solchen Notiz schreibst, bleibt ein Teil, der als Text gezeigt wird, Text, bis die Notiz deutlich kleiner geworden ist: ein einzelnes Zeichen lässt ihn nicht zwischen Text und Formatierung hin- und herspringen.

Das erste Einlesen einer sehr großen Notiz kann länger dauern als bisher, etwa wenn darin viele Überschriften und Aufgaben ohne Leerzeile aufeinander folgen, oder bei einem langen Zitat ohne Leerzeile, das Plainva als Text liest.

**Speicher messen** unter **Über & Diagnose** prüft, wie große Notizen Dein Gerät lesen kann: Plainva liest erzeugte Notizen steigender Größe und merkt sich die größte, die das Gerät lesen konnte. Das Ergebnis kommt in den Diagnose-Export, ohne den Inhalt einer Notiz; das Messen dauert bis zu einer Minute. Beendet das Gerät die App beim Messen, zeigt Plainva danach, bei welcher Größe sie endete.
