# Aufgaben

Stand: 2026-12-30

Die Aufgabenansicht sammelt jede Checkbox Deines Vaults an einem Ort: alle `- [ ]`- und `- [x]`-Listeneinträge über alle Notizen hinweg, gruppiert nach der Notiz, in der sie stehen. Sie ist die „Was habe ich noch zu tun?"-Ansicht über reines Markdown — kein Plugin, keine Sonderdatei.

Eine Checkbox-Zeile im Frontmatter oben in einer Notiz gehört zu ihren **Eigenschaften** und ist keine Aufgabe: Sie erscheint nicht in der Liste.

## Warum eine eigene Ansicht (und keine `.base`)

Eine [Datenbank (`.base`)](Databases_Base.md) arbeitet auf ganzen Notizen — eine Zeile pro Notiz. Eine Checkbox ist eine einzelne *Zeile* innerhalb einer Notiz, und eine Notiz kann viele davon enthalten, deshalb kann eine `.base` sie nicht auflisten. Die Aufgabenansicht ist zeilenbasiert: Sie liest die Aufgabenzeilen direkt, sodass eine einzelne Projektnotiz mit zehn Unteraufgaben alle zehn zeigt.

## Aufgabenansicht öffnen

- Klicke auf das **Checklisten-Symbol** in der Aktionsleiste ganz links, oder
- öffne die **Befehls-Palette** (`Strg/Cmd+P`) und führe **Aufgaben öffnen** aus.

Sie öffnet sich als Tab, wie jede Notiz.

## Auf dem Telefon

Die Aufgabenansicht gibt es auch mobil. Du öffnest sie über **Bereiche** in der Navigationsleiste (oder langes Drücken auf die Leiste) und kannst sie auch direkt in die Navigationsleiste legen (**Einstellungen** → **Navigationsleiste**).

Sie zeigt dieselben zwei Bereiche wie am Desktop: oben die **Aufgaben-Datenbank**, darunter **Aus Notizen** die Checkbox-Liste, mit den Filtern **Offen**/**Erledigt**/**Alle** und der Freitext-Suche. Abhaken, **Status ändern**, eine Checkbox **zur Datenbank verschieben**, **+ Neue Aufgabe**, **Zeit blocken** und die **Wiederholung** funktionieren wie beschrieben und schreiben dieselben Dateien: dieselbe Notiz mit Frontmatter, derselbe `[[Wiki-Link]]` in der Ursprungszeile, dieselbe Regel unter `plainva.repeat`.

Welche Datenbank Dein Vault als Aufgaben-Datenbank nutzt, stellst Du mobil unter **Einstellungen** → **Notizen & Ablage** ein. Die Einstellung reist über die [Einstellungs-Synchronisation](Sync_Setup.md) mit — Du legst sie also nur einmal fest, auf dem Gerät Deiner Wahl.

Die vier Filter der Desktop-Leiste stehen mobil als Chips über der Liste: **Ordner**, **Tag**, **Nur mit Fälligkeit** und **Ausgeblendete anzeigen**. Als Chips statt als Auswahlfelder, weil eine Filterleiste über einer ohnehin schmalen Liste mehr Platz kostet als sie einbringt — ein Tipp öffnet die Auswahl, ein zweiter räumt sie wieder weg.

## Die Liste lesen

Aufgaben sind nach Notiz gruppiert; der Notiztitel ist eine Überschrift, die Du anklicken kannst, um die Notiz zu öffnen. Jede Aufgabe zeigt ihre Checkbox und ihren Text, durchgestrichen, sobald sie erledigt ist. Eine **Fälligkeit**, die als `📅 2026-08-01` in der Aufgabenzeile steht, erscheint als kleines Abzeichen.

Ein Link im Text einer Aufgabe steht als sein Text da: `[[Alexander Gaas|Alex]]` zeigt **Alex**, `[[Personen/Anna]]` zeigt **Anna**, im Aussehen eines Links. Ein Klick oder Tipp auf den Link öffnet diese Notiz, ein Klick auf den Rest der Zeile die Aufgabe. Das gilt für jede Aufgabenliste, am Desktop wie am Telefon. Ein Link auf eine Notiz, die es noch nicht gibt, sieht aus wie im Editor — gedämpft und gestrichelt —, und ein Klick darauf legt die Notiz an.

## Filtern

Die Leiste oben grenzt die Liste ein:

- **Offen / Erledigt / Alle** — nach Checkbox-Zustand (startet bei **Offen**). Dieser Filter gehört zur Liste **Alle**; die Planer-Listen **Heute**, **Demnächst**, **Eingang** und **Erledigt** beantworten diese Frage selbst.
- **Aufgaben filtern…** — Freitext; passt auf den Aufgabentext.
- **Alle Ordner** — nur Aufgaben im gewählten Ordner (und seinen Unterordnern).
- **Alle Tags** — nur Aufgaben mit einem gewählten Inline-`#tag`.
- **Nur mit Fälligkeit** — nur Aufgaben mit einem `📅`-Datum.

Tags und Fälligkeiten werden direkt aus der Aufgabenzeile gelesen — zum Beispiel `- [ ] Rechnung bezahlen #finanzen 📅 2026-08-01`.

## Aufgaben abhaken

Klicke auf die **Checkbox** einer Aufgabe, um sie zwischen offen und erledigt umzuschalten. Die Änderung wird direkt in die Notiz zurückgeschrieben (als normaler, sicherer Dateischreibvorgang — nur das einzelne `[ ]`/`[x]`-Zeichen ändert sich), sodass die Notiz, Obsidian und jede Synchronisation im Gleichschritt bleiben. Klicke stattdessen auf den **Text** der Aufgabe, um die Notiz zu öffnen und zu dieser Zeile zu springen.

Hat sich eine Notiz seit dem Aufbau der Liste geändert, wird ein veraltetes Umschalten übersprungen und die Liste aktualisiert — mit dem **Aktualisieren**-Knopf oben rechts kannst Du jederzeit neu laden.

## Standard-Aufgabendatenbank

Checkboxen sind schnell notiert, aber manchmal wächst eine Zeile zu einer „richtigen" Aufgabe heran — mit Status, Fälligkeit und eigener Notiz. Dafür legst Du in den Einstellungen unter **Notizen & Ablage** eine **Standard-Aufgabendatenbank** fest: eine [Datenbank (`.base`)](Databases_Base.md), in der solche Aufgaben als eigene Notizen leben. Mit **Neue Datenbank anlegen…** erstellt Plainva eine fertige Datenbank (Ablage-Ordner plus `.base` mit einer **Erledigt-Checkbox-Spalte** (`erledigt`), Status-Spalte, Fälligkeits-Spalte sowie Tabellen-, Board- und Zeitleisten-Ansicht — die Zeitleiste setzt jede Aufgabe auf ihren Fälligkeitstag); genauso kannst Du eine bestehende Datenbank auswählen. Die Checkbox-Eigenschaft ist die Erledigt-Wahrheit einer Aufgabe (an/aus, wie bei den Anbietern); die Status-Spalte wird beim Abhaken konsistent mitgeführt. Hat eine Datenbank keine Checkbox-Spalte, gilt die Status-Konvention: erste Option = offen, letzte = erledigt.

Ist sie festgelegt, zeigt die Aufgabenansicht zwei Bereiche: oben die Einträge der **Aufgaben-Datenbank**, darunter **Aus Notizen** — die gewohnte Checkbox-Liste. Der Status lässt sich direkt in der Übersicht ändern: das Kästchen ist die Erledigt-Checkbox-Eigenschaft der Notiz und schaltet sie um (die Status-Spalte folgt); ein Klick auf den Status-Chip öffnet ein Menü mit allen Optionen (**Status ändern**). Die Filter **Offen**/**Erledigt**/**Alle** wirken auf beide Bereiche, und **Als Datenbank öffnen** springt zur vollen Datenbank-Ansicht mit Board und Filtern. **Aktualisieren** stößt bei verbundenen Konten zusätzlich einen echten Abgleich mit dem Anbieter an.

## Eine Checkbox zur Datenbank-Aufgabe machen

Jede Checkbox-Zeile trägt ein Datenbank-Symbol: **Zur Aufgaben-Datenbank verschieben**. Ein Klick

- erstellt eine neue Notiz im Ablage-Ordner der Datenbank (mit deren Standard-Vorlage, falls eine eingestellt ist),
- übernimmt ein `📅`-Datum in die Fälligkeits-Spalte, setzt bei offenen Aufgaben die erste Status-Option und trägt die `#tags` der Zeile als Tags der Notiz ein,
- verlinkt die neue Notiz über eine `source`-Eigenschaft zurück auf die Ursprungsnotiz und
- ersetzt die Checkbox-Zeile in der Ursprungsnotiz durch einen Wiki-Link auf die neue Aufgaben-Notiz — der Eintrag bleibt an Ort und Stelle lesbar, die Aufgabe lebt ab jetzt in der Datenbank.

Mit einem **Rechtsklick** auf das Symbol wählst Du stattdessen eine andere Datenbank als Ziel; ohne festgelegte Standard-Datenbank öffnet schon der Klick diese Auswahl. Alles bleibt reines Markdown: Die neue Aufgabe ist eine gewöhnliche Notiz mit Frontmatter, der Link in der Ursprungsnotiz ein normaler `[[Wiki-Link]]`.

**+ Neue Aufgabe** in der Kopfzeile der Sektion setzt den Cursor in das Erfassungsfeld über den Listen (siehe unten *Planer, Schnellerfassung, Priorität und Zustände*). Die Aufgabe entsteht direkt in der Aufgaben-Datenbank — gleicher Ablage-Ordner, gleiche Vorlage und Vorbelegung wie beim Verschieben einer Checkbox —, und ein Hinweis bietet **Öffnen** an. In einer Notiz geschriebene Checkboxen bleiben in dieser Notiz — zu Datenbank-Aufgaben werden sie erst, wenn Du sie verschiebst.

## Zeit für eine Aufgabe blocken

Eine Aufgabe hat ein Fälligkeitsdatum und kann eine **Uhrzeit** tragen (`2026-09-21T14:00`) — zu ihr erinnert Dich Plainva. Eine Uhrzeit ist ein Zeitpunkt, kein Zeitraum. Wenn Du Dir für eine Aufgabe ein Zeitfenster reservieren willst, legt Plainva dafür einen **Termin** an — das ist das Objekt, das einen Zeitraum kennt, im Raster mit Überschneidungen dargestellt wird und mit Deinem Kalender-Konto synchronisiert.

Das Kalender-Symbol an einer Aufgabenzeile öffnet **Zeit blocken**: Datum (mit der Fälligkeit vorbelegt), Beginn und **Dauer** (15 min, 30 min, 1 h, 2 h oder **Eigene**), bei mehreren beschreibbaren Kalendern zusätzlich die Kalenderauswahl. Der Termin trägt den Titel der Aufgabe und verlinkt zurück auf die Notiz. Ein **Rechtsklick** auf die Zeile zeigt dieselben Aktionen wie das Blatt am Telefon: Erledigt/Offen, In Datenbank verschieben, Wiederholung, Zeit blocken.

Bei einer Aufgabe aus der Datenbank merkt sich die Notiz den Block zusätzlich im Frontmatter (`plainva.blocks`), sodass die Verknüpfung von beiden Seiten sichtbar ist. Eine Checkbox-Zeile hat keine eigene Notiz — dort entsteht nur der Termin, der auf die Notiz zeigt, in der die Zeile steht. Das Symbol erscheint nur, wenn ein Kalender-Konto verbunden ist.

## Wiederkehrende Aufgaben

Eine Aufgabe, die regelmäßig wiederkommt, bekommt über das Wiederhol-Symbol in der Sektion **Aufgaben-Datenbank** eine **Wiederholung**. Plainva legt dabei **keine Serie** an: Beim Abhaken entsteht die **nächste** Aufgabe als eigene Notiz neben der erledigten, mit der neuen Fälligkeit. Damit ist immer genau eine offene Aufgabe da, die erledigte bleibt als Nachweis liegen, und es gibt keine unsichtbare Serie, aus der man versehentlich alles löscht — löschst Du eine Aufgabe, endet die Kette.

Im Dialog stellst Du drei Dinge ein:

- **Rhythmus** — Täglich, Wöchentlich, Monatlich oder Jährlich, dazu unter **Alle** das Intervall (z. B. „Alle 3" + „Täglich" = alle drei Tage).
- **Gezählt ab: Fälligkeit** — fester Takt („jeden Montag"). Hakst Du eine überfällige Aufgabe spät ab, springt Plainva auf die nächste Fälligkeit **in der Zukunft** und legt nicht die verpassten Termine nach.
- **Gezählt ab: Erledigung** — der Takt beginnt an dem Tag, an dem Du abhakst („alle drei Tage, nachdem ich gegossen habe").

**Nicht wiederholen** entfernt die Wiederholung wieder. Monatliche Aufgaben rutschen nie über das Monatsende: Der 31. Januar plus ein Monat ist der 28. bzw. 29. Februar, nicht der 3. März.

Im **Kalender** erscheint eine wiederkehrende Aufgabe deshalb nur **einmal**, nämlich an ihrem aktuellen Fälligkeitstag; ein Wiederhol-Symbol an der Zeile weist darauf hin. Das ist kein Fehler, sondern die Kehrseite des Generators: Es gibt keine Serie, aus der der Kalender weitere Vorkommen zeichnen könnte, und Zeilen ohne dahinterliegende Notiz wären nicht anklickbar. Setzt Du dagegen die Wiederholung am **verknüpften Termin** (über **Zeit blocken**), ist das eine echte Terminserie: Dein Anbieter klappt sie auf, Du siehst viele Vorkommen — es entstehen dabei aber **keine Aufgaben**, nur Termine.

Die Regel steht im Frontmatter der Notiz (`plainva.repeat`) und wandert damit über die Synchronisation mit — nicht in einer versteckten App-Einstellung und auch nicht als Datenbank-Spalte, denn sie gehört zu **dieser** Aufgabe, nicht zu jedem Eintrag der Datenbank. Aufgaben, die aus einer Aufgabenliste Deines Anbieters gespiegelt sind, bieten die Wiederholung nicht an: Sie wiederholen sich dort, und ein zweiter Rhythmus darüber würde dem Anbieter Dubletten zurückschieben.

## Notizen aus der Aufgabenansicht ausblenden

Manche Notizen enthalten Checkboxen, die nie „echte" Aufgaben sind — allen voran **Vorlagen**. Damit sie die Liste nicht füllen, kann eine Notiz sich selbst ausschließen. Die Wahrheit bleibt dabei in der Datei: der Ausschluss steht als Frontmatter-Feld in der Notiz, nicht in einer versteckten App-Einstellung. Er synchronisiert mit, ist in Obsidian sichtbar und lässt sich mit jedem Texteditor prüfen:

```yaml
---
plainva:
  tasks: false
---
```

Dieses Feld musst Du nicht von Hand schreiben:

- **Aus Aufgaben ausblenden** — Am rechten Rand jeder Notiz-Kopfzeile sitzt ein Augen-Symbol; ein Klick schreibt den Marker in genau diese Notiz und blendet sie aus.
- **Ausgeblendete anzeigen** — Diese Option in der Filterleiste zeigt die ausgeblendeten Notizen wieder an (gedimmt), jeweils mit einem Symbol zum **Wiedereinblenden** (das den Marker entfernt).
- **Vorlagen ausblenden** — Enthält Dein Vorlagen-Ordner Notizen mit Checkboxen, erscheint oben rechts ein Knopf **Vorlagen ausblenden**, der den Marker in einem Rutsch in alle diese Notizen schreibt.
- **Notizen mit Schlüsseln aus einer Vorlage** — Eine Notiz, die bis Version 0.8.5 aus einer Vorlage entstand, kann die eigenen Schlüssel der Vorlage übernommen haben (`plainva.tasks: false`, `plainva.templateFor`); ihre Aufgaben fehlen dann hier. Gibt es solche Notizen außerhalb des Vorlagen-Ordners, listet ein Hinweis sie mit je einem Kästchen auf: **Schlüssel entfernen …** nimmt die beiden Schlüssel aus den angehakten heraus, sonst ändert sich nichts an ihnen. Nimm den Haken bei einer Notiz weg, die Du absichtlich ausgeblendet hast; **Ausblenden** legt den Hinweis weg, bis eine weitere Notiz dazukommt.

Neu erstellte Vorlagen tragen den Marker automatisch. Erstellst Du eine Notiz **aus** einer Vorlage, wird er wieder entfernt — die neue Notiz ist echter Inhalt und zeigt ihre Aufgaben ganz normal.

## Erinnerungen für Checkboxen

Eine Checkbox erinnert Dich, wenn ihr Fälligkeitsdatum eine Uhrzeit trägt: Schreib die Uhrzeit direkt hinter das Datum, als `HH:MM` im 24-Stunden-Format (`00:00` zählt als keine Uhrzeit). Der Datumswähler schreibt sie Dir auch hinein: **Uhrzeit** einschalten und wählen.

```markdown
- [ ] Bob anrufen 📅 2026-11-02 14:30
```

Einschalten kannst Du das unter **Einstellungen → Kalender → Erinnerungen** mit **Checkboxen mit Uhrzeit** — je Vault und auf diesem Gerät, aus, bis Du es einschaltest. Die Erinnerung kommt zu dieser Uhrzeit, abzüglich des Vorlaufs unter **Vorlauf für Aufgaben mit Uhrzeit**. Am Telefon bietet sie **Abhaken**, **In 1 Stunde** und **Morgen früh** an, wie die Erinnerung einer Aufgabe aus der Aufgaben-Datenbank; am Desktop bietet der Hinweis daneben **Aufgabe öffnen** an. So oder so landest Du in der Notiz an der Zeile der Aufgabe, auch nachdem die Notiz umbenannt oder verschoben wurde.

Eine Checkbox, die Du abhakst, löschst oder auf eine andere Uhrzeit setzt, wird binnen Sekunden neu eingeplant. Eine Checkbox mit Datum, aber ohne Uhrzeit erinnert nicht, und Notizen mit `plainva.tasks: false` bleiben draußen. Plainva schreibt für eine Erinnerung nichts in die Notiz. Obsidian kennt keine Uhrzeit: Ein `📅`-Datum, hinter dem eine Uhrzeit steht, liest es nicht mehr.

## Obsidian-Kompatibilität

Aufgaben sind gewöhnliche GFM-Checkboxen (GitHub Flavored Markdown). Plainva fügt nie eine Sondersyntax hinzu: Dieselben `- [ ]`-Zeilen werden in Obsidian als Checkboxen dargestellt und lesen sich in jedem Editor sauber. Die Konventionen `📅 Datum` und `#tag` sind der übliche Obsidian-Tasks-Stil, aber sie sind nur Text in Deiner Notiz.

## Tasks-Abfragen aus Obsidian

Eine Notiz aus Obsidian kann einen Codeblock `tasks` mit einer Abfrage enthalten. Plainva zeichnet ihn als Aufgabenliste — in der Live-Vorschau und im Lesemodus, am Desktop und am Telefon, auch innerhalb eines Zitats oder Callouts:

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

Die Abfrage bleibt genau so in der Notiz, wie Du sie geschrieben hast; Plainva schreibt nie in den Block. Der Quelltext-Modus zeigt immer den Text.

### Mit der Liste arbeiten

- Hake das Kästchen einer Aufgabe ab: Plainva schreibt die Zeile der Aufgabe in ihrer eigenen Notiz — mit Erledigt-Datum und Wiederholung, wie in der Aufgabenansicht.
- Klicke oder tippe auf eine Zeile: Die Notiz öffnet sich an der Zeile der Aufgabe.
- Rechtsklick auf eine Zeile am Desktop oder gedrückt halten am Telefon öffnet das Zeilenmenü: **Erledigt**/**Offen**, **Fälligkeit ändern**, **Priorität setzen**, **Zustand setzen**.
- In einer eingebetteten Notiz (`![[…]]`) ist die Liste nur zum Ansehen: kein Abhaken, kein Menü.
- Steht die Schreibmarke im Block, zeigt der Editor die Abfrage als Text. **Abfrage bearbeiten** setzt die Schreibmarke in die Abfrage; am Telefon wechselt die Ansicht dafür zuerst ins Bearbeiten.

Am Fuß des Blocks stehen die Anzahl der Aufgaben („12 Aufgaben“), der Schalter **Erklärung** und **Abfrage bearbeiten**. **Erklärung** zeigt, wie Plainva jede Zeile der Abfrage gelesen hat, Daten als echte Tage. Ein großes Ergebnis wird nicht stillschweigend abgeschnitten: Plainva zeigt die ersten 100 Zeilen, danach **Alle n zeigen**.

### Was Plainva versteht

Plainva liest diese Zeilen der Abfragesprache der `tasks`-Blöcke von Obsidian:

| Thema | Zeilen |
|---|---|
| Zustand | `done`, `not done`, `status.type is …` |
| Daten | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, jeweils mit `on`, `before`, `after`, `on or before`, `on or after` oder `in`; als Tage: `2026-11-04`, `today`, `tomorrow`, `yesterday`, Wochentage, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — Wochen laufen von Montag bis Sonntag, wie in Tasks |
| Datum vorhanden oder nicht | `has due date`, `no scheduled date`, `due date is invalid` |
| Wiederholung | `is recurring`, `recurrence includes …` |
| Priorität | `priority is high`, `priority is above none` — sechs Stufen von der höchsten bis zur niedrigsten |
| Text und Ort | `description`, `path`, `filename`, `folder`, `root` und `heading`, jeweils mit `includes` oder `does not include` |
| Tags | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Unteraufgaben | `exclude sub-items` |
| Verknüpfen | `AND`, `OR`, `NOT`, `XOR`, mit `( )`, `[ ]`, `{ }` oder `" "` um die Teile |
| Sortieren | `sort by …` mit jedem Schlüssel außer `random`, `status.name` und `id`, auf Wunsch mit `reverse`; nach Deinen eigenen Zeilen gilt die Standardreihenfolge von Obsidian, Dringlichkeit eingeschlossen |
| Gruppieren | `group by …`, bis zu drei Ebenen |
| Darstellung und Umfang | `show tree`, `hide backlink`, `hide task count` und Ähnliches, `limit 20`, `limit groups 5`, `explain` |
| Kommentare und Platzhalter | Zeilen, die mit `#` beginnen; Platzhalter wie `{{query.file.path}}`, die sich auf die Notiz beziehen, in der die Abfrage steht |

### Zeilen, denen Plainva nicht folgen kann

Jede Zeile einer Abfrage fällt in einen von drei Fällen:

- Eine Zeile, die Obsidian kennt und Plainva noch nicht — etwa Code (`filter by function`; Plainva führt nie Code aus Notizen aus), reguläre Ausdrücke (`regex matches`), Abhängigkeiten (`is blocked`), Presets oder andere Datumsangaben. Ein Hinweis über der Liste nennt die Zeile und den Grund; die Zeile wird ausgelassen, die Liste zeigt dann womöglich mehr Aufgaben als in Obsidian — bei `sort by`- und `group by`-Zeilen eine andere Reihenfolge.
- Eine Darstellungszeile ohne Gegenstück in Plainva (`hide edit button`, `short mode`, …) wird stillschweigend angenommen.
- Eine Zeile, die auch Obsidian ablehnt (Tippfehler, gemischte Klammern, ein unmögliches Datum), zeigt einen Fehler mit der Zeile und dem Grund — und keine Liste.

### Unterschiede zu Obsidian

- „Heute“ ist der Kalendertag.
- Notizen mit `plainva.tasks: false` zählen hier mit; Obsidian kennt diese Eigenschaft nicht.
- Ein in Obsidian gesetzter globaler Filter und eine globale Abfrage werden in der **Erklärung** genannt, aber nicht angewendet.
- Eigene Zustandszeichen (`[>]`, `[!]`, …) sind in Plainva keine Aufgaben.

Dataview-Blöcke bleiben einfacher Text.

## Siehe auch

- [Notizen & Markdown](Notes_and_Markdown.md) — Aufgabenlisten im Editor schreiben
- [Suche](Search.md) — Volltextsuche über den Vault
- [Datenbanken (.base)](Databases_Base.md) — Datenbanken auf Notiz-Ebene

## Abhaken in der Übersicht

Wenn Du eine Aufgabe in der Übersicht abhakst, schreibt Plainva den Haken in die Quellnotiz und aktualisiert diese Notiz im Suchindex, bevor die Liste erneut abgefragt wird. Die Aufgabe verschwindet dadurch sofort aus **Offen** und erscheint nicht aus einem veralteten Index erneut.

<!-- accounts-tasks-2026-09-11 -->
## Gleichnamige Aufgaben sicher trennen

Aufgaben vom Anbieter werden anhand ihrer Identität zugeordnet. Verschiedene Wiederholungen bekommen eigene Dateien. Vorhandene Fehlkonflikte lassen sich als getrennte Aufgaben behalten.

Diese Dateien gehören zu unterschiedlichen Aufgaben. Gleiche Titel bedeuten bei wiederkehrenden Aufgaben nicht dieselbe Instanz. Beide Inhalte bleiben als getrennte Aufgaben erhalten.

**Als getrennte Aufgaben behalten** — Diese Datei bleibt unverändert: Aktuelle Datei  Die Konfliktkopie bleibt als separate Datei erhalten: Konfliktkopie

<!-- task-names-2026-09-24 -->
## Wie Aufgaben vom Anbieter heißen

Eine Aufgabe, die Plainva aus einer Aufgabenliste Deines Anbieters spiegelt, heißt wie ihr Titel: aus „Zahnarzt anrufen“ wird `Zahnarzt anrufen.md` im Ordner Deiner Aufgabendatenbank. Ist der Name schon vergeben — durch eine eigene Notiz oder eine zweite Aufgabe mit demselben Titel —, bekommt die neue Aufgabe die nächste freie Nummer, genau wie jede andere Notiz: `Einkaufen 2.md`, `Einkaufen 3.md`.

Welche Aufgabe in welcher Datei steht, verrät nicht der Name, sondern die Frontmatter-Markierung (`plainva.pim`, siehe [Dateiformat-Referenz](File_Format_Reference.md)). Deshalb nimmt Plainva einen vorhandenen Namen nur, wenn die Datei dort dieselbe Aufgabe trägt, und legt neue Aufgaben auf jedem Gerät in derselben Reihenfolge an — zwei Geräte vergeben so dieselben Nummern. Ändert sich der Titel beim Anbieter, zieht Plainva die Überschrift der Notiz nach, benennt die Datei aber nicht um: Links auf die Notiz bleiben gültig. Umbenennen und verschieben darfst Du sie jederzeit selbst; die Markierung hält die Verbindung.

**Namen mit Kennung bereinigen.** Zwischen dem 12. und dem 24.09.2026 hängte Plainva an die Namen neuer Aufgaben-Notizen eine Kennung an (`Zahnarzt anrufen — 3f9a1c0b7d2e4a61.md`). Trägt Dein Vault noch solche Namen, zeigt die Aufgabenansicht — am Desktop wie am Telefon — einmal einen Hinweis mit der Liste alt → neu und der Zahl der Links, die mit angepasst werden. **Namen bereinigen …** fragt noch einmal nach und benennt die Notizen dann nach ihrem Titel um, gleichnamige wie oben mit Nummer; Links auf sie werden mit angepasst. **Ausblenden** legt den Hinweis beiseite, bis weitere solche Namen auftauchen. Plainva erkennt nur Namen, die es selbst vergeben hat: die Kennung muss zur Markierung in derselben Datei passen. Von allein wird nichts umbenannt. Deine anderen Geräte erhalten die Umbenennungen als Verschiebung, sobald sie auf demselben Stand sind; eine ältere Fassung sieht dort gelöschte und neue Notizen, fragt womöglich, ob sie löschen soll, oder behält den alten Namen neben dem neuen — aktualisiere diese Geräte am besten vorher. Am Desktop erscheint der Hinweis im Hauptfenster.

<!-- task-lists-silent-2026-11-16 -->
## Wenn Aufgaben vom Anbieter nicht erscheinen

Aufgaben aus einer Aufgabenliste Deines Anbieters werden Notizen in Deiner **Standard-Aufgabendatenbank**. Ist keine gesetzt, sagt das eine ruhige Zeile einmal — über den Aufgaben und auf der Seite des Kontos unter **Aufgabenlisten**, am Desktop und am Telefon — mit **Neue Datenbank anlegen…**, das eine anlegt und setzt; die Listen kommen dann mit der nächsten Synchronisation. **Ausblenden** nimmt die Zeile für diesen Vault auf diesem Gerät weg; sie kommt nur wieder, wenn eine Aufgabendatenbank gesetzt und später wieder entfernt wird. Während ein Gerät seine erste Synchronisation läuft, erscheint nichts: die Datenbank oder die Einstellung ist dann vielleicht schlicht noch nicht da. Ein echter Fehler erscheint dagegen als Warnung mit **Erneut versuchen**: die Aufgabendatenbank lässt sich nicht lesen oder nennt keinen Ordner für neue Notizen, für eine neue Aufgabe ließ sich keine Notiz anlegen, oder am Telefon ist der Index des Vaults nicht geöffnet. Die Warnung verschwindet, sobald die Aufgaben durchkommen.

<!-- tasks-jex-2026-09-14 -->
## Tasks-Metadaten und Wiederholungen

Desktop, Mobil und Live-Vorschau verstehen ➕ erstellt, ✅ erledigt, 📅 fällig (auch 📆 oder 🗓), ⏳ geplant (auch ⌛), 🛫 Start, 🆔 ID und 🔁 Wiederholung. Datumswerte haben das Format YYYY-MM-DD. Vorhandene IDs bleiben bestehen; sie identifizieren die Aufgabe auch nach einem Zeilenwechsel. Unbekannte Angaben bleiben im Markdown. 📆, 🗓 und ⌛ zählen wie im Tasks-Plugin nur in den Angaben am Ende der Zeile; mitten im Text bleiben sie Text. Würde beim Entfernen der Fälligkeit ein zweites Fälligkeitsdatum an ihre Stelle treten, lässt Plainva die Zeile unverändert und sagt es Dir.

Automatisch unterstützt sind ausschließlich die englischen Regeln `every [N] day/week/month/year[s] [when done]` mit N von 1 bis 999. Ein Abschluss erzeugt genau die nächste Periode, auch wenn sie noch überfällig ist; `when done` zählt ab dem Erledigungstag. Relative Datumsabstände bleiben erhalten, Monatsenden werden begrenzt. Ohne Termin entsteht eine Folge ohne Termin. Komplexe Regeln, Abhängigkeiten, Block-IDs, doppelte IDs, ungültige Daten und eingerückte Inhalte werden nicht automatisch fortgesetzt. Notizen mit einer nativen Plainva-Wiederholung oder Anbieterbindung erhalten keine zweite Wiederholung aus Tasks.

Das Abhaken ergänzt bei Tasks-Metadaten das Erledigt-Datum. Eine unterstützte Wiederholung ergänzt nötigenfalls eine ID; die Folge erhält eine eigene `pv-…`-ID. Checkbox und Folge sind eine Markdown-Änderung. Erneutes Öffnen der alten Aufgabe löscht eine vorhandene Folge nicht; erneutes Abhaken erhält sie einschließlich Deiner Änderungen. Editor-Rückgängig nimmt die gesamte Änderung zurück.

Native Datenbankaufgaben behalten ihr eigenes Verhalten: überfällige Perioden werden übersprungen. Ein dauerhaft gespeicherter Zielplan verhindert doppelte Folgen beim erneuten Abhaken. Meldet Plainva einen unbestätigten Folgeschritt, prüfe den Aufgabenordner. Nach einem Schreibfehler kann erneutes Öffnen und Abhaken den gespeicherten Plan fortsetzen. Wurde die Quelle inzwischen geändert, wird keine abweichende Kopie geschrieben; prüfe dann die vorhandenen Notizen und lege die gewünschte Folge bei Bedarf manuell an. Eine bereits bestätigte und später gelöschte Folge wird nicht wiederhergestellt.

## Filter wiederherstellen

Status, Suchtext, Ordner, Tag, „Nur mit Fälligkeit“ und die Anzeige ausgeblendeter Aufgaben bleiben pro Vault auf diesem Gerät erhalten, auch nach dem Öffnen einer Notiz oder einem Neustart. „Filter zurücksetzen“ zeigt wieder offene Aufgaben ohne weitere Filter. Nicht mehr verfügbare Ordner und Tags bleiben als solche sichtbar und können über die Ordner-/Tag-Auswahl entfernt werden. „Vault vergessen“ entfernt diesen Ansichtszustand. Die Standard-Aufgabendatenbank bleibt die bestehende Vault-Einstellung; Filter werden nicht synchronisiert.

<!-- planner-capture-2026-09-20 -->
## Planer, Schnellerfassung, Priorität und Zustände

Die Aufgabenansicht öffnet sich auf **Heute**. Die Listen — am Desktop eine Leiste links, am Telefon ein Segment über der Liste — sind **Heute** (was heute fällig ist, mit **Überfällig** obenauf), **Demnächst** (die nächsten 14 Tage, nach Tag), **Eingang** (offene Aufgaben ohne Datum), **Alle** (die beiden oben beschriebenen Sektionen mit dem Filter **Offen**/**Erledigt**/**Alle**) und **Erledigt**. Jede Liste schöpft aus beiden Quellen, der Aufgaben-Datenbank und den Checkboxen in Deinen Notizen, geordnet nach Priorität, dann Uhrzeit, dann Titel. Die übrigen Filter wirken auf jede Liste, und die gewählte Liste merkt sich Plainva je Vault. Am Desktop führt die Leiste außerdem die häufigsten Tags als Ein-Klick-Filter; am Telefon führt der Bildschirm **Heute** in die Planer-Liste **Heute**.

Über den Listen steht das Erfassungsfeld; am Telefon öffnen **+ Neue Aufgabe** und der **＋**-Knopf es als Blatt. Tippe eine Zeile — `Angebot abschicken morgen 14 Uhr !!! #kunde wöchentlich` — und drücke Enter: Plainva legt die Aufgabe in der Aufgaben-Datenbank an. Es versteht heute, morgen, übermorgen, Wochentage, „in 3 Tagen“, „nächste Woche“, Datumsangaben in Ziffern, eine Uhrzeit (`14:30`, `14 Uhr`), einen Rhythmus (täglich, wöchentlich, monatlich, jährlich, „jeden Montag“, „alle 2 Wochen“), `!`, `!!` und `!!!` für niedrige, mittlere und hohe Priorität sowie `#tags` — die Wörter in der Sprache der App, Ziffern und Zeichen in jeder Sprache. Alles Erkannte ist im Feld hinterlegt und steht darunter als abwählbarer Baustein, **bevor** etwas gespeichert wird; nimmst Du einen Baustein weg, zählen seine Wörter einfach wieder zum Titel. Am Telefon schreiben Schnellknöpfe dieselben Wörter für Dich. Nennt die Aufgaben-Datenbank eine Anbieter-Liste, entscheidet ein Chip, ob die Aufgabe auch dort angelegt wird. Ohne Aufgaben-Datenbank wird die Aufgabe eine Checkbox in der Tagesnotiz von heute, so wie Siri und Kurzbefehle sie anlegen — etwa `- [ ] 10:15 Angebot abschicken 📅 2026-11-06 14:00`, Tags, Priorität und Rhythmus als die Zeichen, die Obsidian kennt; das Feld sagt das und bietet **Aufgaben-Datenbank anlegen** an.

**Priorität setzen** im Menü einer Zeile (Rechtsklick am Desktop, gedrückt halten am Telefon) bietet **hoch**, **mittel**, **niedrig** und **keine**; eine Fahne vor dem Titel zeigt sie. In der Aufgaben-Datenbank ist die Priorität eine Auswahl-Spalte: eine jetzt angelegte Datenbank hat sie, eine ältere bekommt sie, wenn Du zum ersten Mal eine Priorität setzt — nie durch bloßes Öffnen. Eine Checkbox trägt das aus Obsidian bekannte Prioritätszeichen in ihrer Zeile: Plainva liest 🔺 und ⏫ als hoch, 🔼 als mittel, 🔽 und ⏬ als niedrig und schreibt ⏫, 🔼 oder 🔽.

`- [/]` (**In Arbeit**) und `- [-]` (**Abgebrochen**) sind ebenfalls Aufgaben. Sie bekommen im Editor, im Lesemodus und in jeder Liste ein eigenes Kästchen; „in Arbeit“ zählt als offen, „abgebrochen“ als geschlossen. Ein Klick schaltet weiterhin nur zwischen offen und erledigt — er erledigt eine Aufgabe in Arbeit und öffnet eine abgebrochene wieder. **Zustand setzen** im Zeilenmenü setzt die beiden Zustände; von sich aus schreibt Plainva sie nie.

**Das Datum einer Aufgabe ist der Weg, es zu ändern.** Tippe oder klicke auf das Datum einer Aufgabe (innerhalb eines Tages: auf ihre Uhrzeit), und die Datumswahl öffnet sich — am Desktop unter dem Datum, am Telefon als Blatt. **Fälligkeit ändern** im Menü der Zeile öffnet dieselbe Datumswahl; so bekommt auch eine Aufgabe ohne Datum eines. Am Telefon wählen **Neue Aufgabe** und die Datumszelle einer Datenbank ihren Tag aus demselben Kalender, nicht aus dem Datumsrad des Systems. Eine Checkbox in einer Notiz — im Editor, in der Leseansicht und im Journal — ist am Telefon auf den Finger zugeschnitten. Ein Eintrag der Aufgaben-Datenbank behält seine Uhrzeit, eine Checkbox bekommt oder ändert ihr `📅`-Datum. An der Überschrift **Überfällig** verschiebt **Alle auf heute** alle überfälligen Aufgaben in einem Schritt auf heute. Beides bestätigt ein Hinweis, der **Rückgängig** anbietet. Im Erfassungsfeld schlägt `[[` Notizen vor und `#` Tags, wie im Editor: `Enter` oder `Tab` übernimmt den markierten Vorschlag, `Esc` schließt die Liste.

**Schnellwahl und Uhrzeit.** Über dem Kalender stehen **Heute**, **Morgen**, **Dieses Wochenende**, **Nächste Woche** und **Kein Datum**, jeweils mit dem Wochentag. Dieses Wochenende ist der kommende Samstag — heute, wenn Samstag oder Sonntag ist; Nächste Woche ist der erste Tag der nächsten Woche, wie unter **Wochenbeginn** eingestellt. Unten hat **Uhrzeit** einen Schalter: aus ist die Aufgabe ganztägig fällig, an wählst Du daneben die Zeit. Eine Schnellwahl oder ein Tag behält eine schon gesetzte Uhrzeit; um nur die Uhrzeit zu ändern, tippe auf **Fertig**. Ein Eintrag der Aufgaben-Datenbank speichert die Uhrzeit in seinem Fälligkeitswert (`2026-10-26T10:00`). Eine Checkbox in einer Notiz bekommt die Uhrzeit direkt hinter ihr Datum — `📅 2026-11-06 14:30`, die Schreibweise aus *Erinnerungen für Checkboxen*; schaltest Du den Schalter aus, verschwindet die Uhrzeit wieder, und sonst ändert sich nichts an der Zeile. Obsidian liest eine solche Uhrzeit als Teil der Beschreibung. Ist **Checkboxen mit Uhrzeit** für den Vault aus, zeigt der Wähler diesen Schalter unter der Uhrzeit — dieselbe Einstellung wie bei den Erinnerungen. Zeigt die Fälligkeitsspalte der Datenbank nur Tage, bietet Plainva einmal **Auf Datum & Uhrzeit umstellen** an.

Weitere Wege hinein: **Neue Aufgabe** im Tray-Menü am Desktop (wenn Plainva im Hintergrund weiterläuft), unter Android der Startmenü-Eintrag **Neue Aufgabe** (App-Symbol gedrückt halten) und am Telefon **Als Aufgabe anlegen**, wenn Du etwas an Plainva teilst — Text und Anhänge landen in der Notiz der Aufgabe. Wie eine Aufgabe mit Uhrzeit erinnert, steht unter [Kalender & externe Aufgaben](Calendar_and_Tasks.md). Am iPhone und iPad nehmen auch Siri und Kurzbefehle eine Aufgabe an (**Aufgabe hinzufügen**); Plainva legt sie beim nächsten Öffnen an — siehe [Die mobile App](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Abhaken im Widget

Das Kästchen im Widget **Heute** nimmt einen Auftrag auf: der Haken erscheint sofort, die Notiz ändert sich beim nächsten Öffnen von Plainva, und dann passieren auch Wiederholung und Abgleich. Bis dahin sagt die Zeile **wird beim Öffnen übernommen**. Eine Aufgabe, die Du inzwischen erledigt, gelöscht oder verschoben hast, bleibt still unberührt. Am iPhone braucht das iOS 17; darunter öffnet ein Tipp auf die Zeile die Aufgabe. Einzelheiten: [Die mobile App](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Unteraufgaben, Stichpunkte und was heute erledigt ist

**Unteraufgaben.** Ein Kästchen, das unter einem anderen eingerückt steht, ist dessen Unteraufgabe — wie `show tree` in den `tasks`-Blöcken von Obsidian. In den Listen **Heute**, **Demnächst**, **Eingang** und **Erledigt** trägt eine Aufgabe ihre Unteraufgaben eingerückt unter sich — offene und erledigte, die erledigten durchgestrichen —, und ein Pfeil am Ende der Zeile klappt sie zu. Eine Unteraufgabe mit eigenem Datum steht zusätzlich an ihrem Tag; eine ohne Datum steht unter ihrer Aufgabe und nicht noch einmal allein im **Eingang**. Die Liste **Alle** behält jedes Kästchen in der Reihenfolge seiner Notiz. Eine Aufgabe mit Unteraufgaben sagt, wie viele ihrer direkten Unteraufgaben erledigt sind — **1 von 3 erledigt** —, auch wenn **Unteraufgaben** ausgeschaltet ist. Am Telefon trägt die gewählte Liste ihre Zahl, wie **Heute** es immer tut.

**Stichpunkte.** Einfache Punkte, die unter einer Aufgabe eingerückt stehen — Fragen, Notizen —, zeigt die Zeile unter dem Titel als bis zu zwei Zeilen Vorschau; den Rest hält die Notiz.

Beides ist an, bis Du es abschaltest: **Unteraufgaben** und **Stichpunkte** stehen bei den anderen Filtern (am Desktop als Häkchen, am Telefon als Chips) und werden mit ihnen gemerkt.

**Heute erledigt.** Unter **Heute** sammelt eine zugeklappte Zeile **Erledigt (n)**, was heute abgehakt wurde — ein Kästchen nach seinem Erledigt-Datum `✅` (das Plainva bei jedem Haken schreibt), ein Eintrag der Aufgaben-Datenbank nach dem Tag, an dem seine Notiz zuletzt geändert wurde, denn eine Datenbank hat kein eigenes Erledigt-Datum. Ein abgehaktes Kästchen ohne Datum zählt nicht mit: Nichts sagt, wann es erledigt wurde. Die Zeile ist zu, bis Du sie öffnest; das Gerät merkt sich Deine Wahl. Der Bildschirm **Heute** zeigt Erledigtes nicht: Eine dort abgehakte Aufgabe verlässt die Liste **Ohne Uhrzeit** und steht dann in dieser Zeile.

**Das Kästchen am Telefon.** Im Editor, im Lesemodus, im Bereich Aufgaben und unter **Heute** zeichnet das Telefon jedes Aufgaben-Kästchen gleich: groß und abgerundet, mit Haken gefüllt, wenn erledigt, halb gefüllt bei **In Arbeit**, durchgestrichen bei **Abgebrochen**. Der Desktop behält seine kleineren Kästchen, gemacht für die Maus.
