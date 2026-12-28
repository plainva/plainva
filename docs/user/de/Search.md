# Suche

Stand: 2026-12-28

Plainva bietet drei Suchwege: die Volltextsuche über den ganzen Vault, den Schnellwechsel zum Datei-Öffnen und Suchen & Ersetzen innerhalb einer Notiz.

## Volltextsuche im Vault

Das Suchfeld oben in der Seitenleiste durchsucht Titel und Inhalte im gesamten Vault. Der lokale Volltextindex (SQLite FTS5) wird beim Öffnen aufgebaut und bei Änderungen aktualisiert. Die Suche funktioniert offline.

Die Suche reagiert sofort beim Tippen: Schon Wortanfänge liefern Treffer („Projek" findet „Projektplan"), ohne dass Du Enter drücken musst. Das **X** rechts im Suchfeld löscht die aktuelle Suche (alternativ `Esc`); danach zeigt die Seitenleiste wieder den normalen Dateibaum.

Im Chinesischen, Japanischen, Thai und anderen Schriften ohne Leerzeichen zwischen Wörtern findet die Suche einen Begriff überall im Text: `議事録` findet „今日は会議の議事録を書いた", `搜索` findet „全文搜索". Auch lateinische Wörter mitten in solchem Text werden gefunden („Plainva" in „…でPlainvaを使った").

Die Suche zeigt einzelne Fundstellen mit Textausschnitt, Überschriftenpfad und Zeilennummer. Ein Klick öffnet genau die gewählte Stelle; auch mehrere Treffer derselben Notiz erscheinen einzeln. Die angezeigte Zahl zählt nur bereits geladene Ergebnisse. Weitere Fundstellen lassen sich nachladen. Pfeiltasten wechseln zwischen Fundstellen, Enter öffnet die Auswahl. Ladezustand, leere Suche und Fehler werden ausdrücklich angezeigt; eine neue Eingabe verwirft alte Antworten. Ist die Stelle inzwischen verändert und nicht mehr eindeutig auffindbar, erscheint ein Hinweis. Diese Fundstellen stehen auch im Quick Switcher und in der mobilen Suche zur Verfügung. Beim Zurückgehen auf Mobil werden Suchtext, nachgeladene Ergebnisse und Listenposition wiederhergestellt. Die Treffer kommen nach **Relevanz**, solange Du nicht über den Sortierknopf neben dem Suchfeld (am Telefon: in der Leiste der Suche) **Zuletzt geändert**, **Titel** oder **Pfad** wählst; das Nachladen behält die gewählte Reihenfolge bei. Am Telefon bleibt das Sortier-Blatt offen, bis Du **Fertig** tippst: ein zweiter Tipp auf die gewählte Reihenfolge kehrt die Richtung um.

Das Suchfeld wirkt auch auf die anderen Seitenleisten-Ansichten: In **Tags** filtert es die Tag-Liste, in **Lesezeichen** die Lesezeichen.

### Suchoperatoren

- `"exakte Phrase"` — Anführungszeichen suchen die Wortfolge exakt. Das eignet sich auch als Ganzwort-Suche für ein einzelnes Wort: `"plan"` findet „Plan", aber nicht „Projektplan". In Schriften ohne Leerzeichen ändern Anführungszeichen nichts – dort gibt es keine Wortgrenzen.
- `-begriff` — schließt Notizen aus, die den Begriff enthalten (auch mit Phrase: `-"alte Version"`).
- `path:ordner` — nur Dateien, deren Pfad den Text enthält (z. B. `path:Projekte`; mit Leerzeichen: `path:"Mein Ordner"`).
- `tag:name` — nur Notizen mit diesem Tag, inklusive Unter-Tags: `tag:projekt` findet auch `#projekt/intern`. `tag:#projekt` funktioniert ebenfalls.
- Operatoren lassen sich negieren (`-path:Archiv`, `-tag:erledigt`) und frei mit Suchbegriffen kombinieren: `plan tag:projekt -entwurf`.
- Mehrere Begriffe verknüpft die Suche mit UND. Sonderzeichen wie `- ( ) : *` in Suchbegriffen sind unproblematisch — Plainva behandelt die Eingabe wörtlich.

## Suche nach Bedeutung

Mit einem lokalen Modell findet die Suche Notizen auch nach dem, was sie bedeuten — nicht nur nach ihren Wörtern, und über Sprachen hinweg: Eine deutsche Frage findet eine englische Notiz, die dasselbe sagt. Das Modell rechnet auf diesem Gerät; Deine Notizen und die daraus berechneten Suchdaten verlassen es nie.

Einschalten unter **Einstellungen → KI**, in der Karte **Ohne Modell auf diesem Gerät** (die KI muss an sein): Die Zeile **Suche nach Bedeutung** zeigt, womit gerechnet wird, und **Ändern …** öffnet die Wahl des Modells und das Messen. Wähle ein Modell — empfohlen ist **Granite Embedding Multilingual R2 (97M)** —, und Plainva zeigt Größe, Quelle, Lizenz und eine geschätzte Dauer, bevor irgendetwas geladen wird. Jede Datei kommt aus einer festen Version auf huggingface.co und wird per SHA-256 geprüft; eine Anmeldung ist nicht nötig. Bevor die erste Notiz eingebettet wird, prüft Plainva, ob das Modell auf diesem Gerät richtig rechnet.

Statt eines Pakets kannst Du **Eigener Anbieter** wählen: Dann berechnet das Modell des Profils **Modell für die Suche** die Suchdaten — jedes Einbettungsmodell, das Dein Anbieter anbietet, zum Beispiel `text-embedding-3-small` bei OpenAI, `gemini-embedding-001` bei Gemini oder `nomic-embed-text` in Ollama. Mit Ollama oder LM Studio verlässt nichts Deinen Rechner. Bei einer Cloud zeigt die Übersicht einmal, was dorthin geht — jede Notiz, die Deine Datenschutzregeln durchlassen, jetzt und bei jeder Änderung, dazu Deine Suchfragen —, und **Dauerhaft freigeben** startet es; **Freigabe widerrufen** in den Einstellungen beendet es. Notizen, die Deine Regeln von der Cloud fernhalten, bleiben draußen, und in einem verschlüsselten Workspace rechnet nur ein Paket oder ein Server auf diesem Rechner. Antwortet unter demselben Namen ein anderes Modell — ein neues `ollama pull`, ein umgezogener Server —, bemerkt Plainva das vor der nächsten Notiz und berechnet die Suchdaten neu, statt zwei Modelle zu mischen. Ist der Anbieter nicht erreichbar, antwortet die Suche mit den Wörtern und sagt es. **Auf diesem Gerät ungenutzt** nennt Pakete und Suchdaten von Modellen, die Du nicht mehr nutzt; **Entfernen** räumt sie weg.

**Dieses Gerät messen** (neben **Pausieren**, solange ein Modell rechnet) prüft dieses Gerät gegen die Budgets, an die Plainva sich hält: den ersten Durchlauf über 5.000 Abschnitte, eine geänderte Notiz, die wieder gefunden wird, eine Suche über 20.000 Abschnitte, den Speicher der App auf ihrem Höhepunkt und den Download. Gemessen wird mit Beispieltext, nie mit Deinen Notizen, und das Einbetten wartet solange; **Ergebnisse kopieren** legt die Zahlen in die Zwischenablage — etwa für Deine Rückmeldung zur Beta.

Solange ein Modell aktiv ist, bietet der Kopf der Suchergebnisse **Wörter**, **Bedeutung** und **Beides**:

- **Wörter** ist die Volltextsuche wie oben beschrieben.
- **Bedeutung** listet die Notizen, deren Abschnitte Deiner Frage am nächsten kommen; ein Treffer öffnet an diesem Abschnitt.
- **Beides** (Standard) rankt die Treffer aus Wörtern und Bedeutung gemeinsam.

Bei **Bedeutung** und **Beides** erscheint jede Notiz einmal, und eine kleine Marke sagt, was sie gefunden hat: **Wörter**, **Bedeutung** oder **Wörter und Bedeutung**. Suchoperatoren (`path:`, `tag:`, `-Begriff`) begrenzen auch die Treffer nach Bedeutung. Die Wahl gilt für dieses Gerät.

Plainva bettet die Notizen im Hintergrund ein, die zuletzt geänderten zuerst; eine Notiz, die Du gerade bearbeitest, folgt wenige Sekunden, nachdem Du aufhörst zu tippen. Bis dahin wird sie nur über ihre Wörter gefunden — ein Treffer nach Bedeutung stammt nie aus dem alten Text einer Notiz. Eine Zeile unter den Ergebnissen zeigt, wie weit das ist, und bietet **Pausieren**. Am Telefon wird nur eingebettet, solange Plainva geöffnet ist. **Entfernen (mit den Suchdaten)** in den Einstellungen löscht das Modell und alles, was es berechnet hat.

### Verwandte Notizen

Neben der offenen Notiz zeigt Plainva bis zu drei Notizen, die ihr inhaltlich nah sind, aber noch nicht mit ihr verlinkt — am Desktop in der Sektion **Verwandt** der rechten Seitenleiste, nach **Backlinks**; am Telefon im Reiter **Verwandt** des Blatts zur Notiz. Sie entstehen aus den Suchdaten, die die Suche nach Bedeutung ohnehin auf diesem Gerät hält: Nichts wird gesendet, auch nicht an einen eigenen Anbieter. Ein Hinweis erscheint nur, wenn sich eine Notiz deutlich vom Rest des Vaults abhebt; Kopien und gemeinsamer Vorlagentext zählen nicht. Die meisten Notizen haben deshalb keinen Hinweis, und die Sektion verschwindet dann.

Jeder Hinweis nennt die zwei ähnlichsten Abschnitte — etwa „Produktion ↔ Drehtage › Aufteilung“ — und die Notizen, auf die beide verlinken. **Warum dieser Hinweis?** zeigt den Anfang beider Abschnitte (ein Klick springt hin); **Nicht hilfreich** blendet genau dieses Paar auf diesem Gerät aus und ändert nichts an der Suche. **Für diese Notiz pausieren** und **In diesem Vault pausieren** stehen im Menü der Sektion, am Telefon unter der Liste. **Verwandte Notizen zeigen** unter **Einstellungen → KI**, in der Karte **Ohne Modell auf diesem Gerät** (zusammen mit den Hinweisen), schaltet die Hinweise auf diesem Gerät ab; dort setzt Du auch einen pausierten Vault oder pausierte Notizen fort und holst ausgeblendete Hinweise zurück.

## Schnellwechsel (Quick Switcher)

`Strg+O` oder `Strg+K` öffnet den Schnellwechsel: tippen, mit den Pfeiltasten navigieren, mit `Enter` öffnen. Ohne Eingabe zeigt er die **Kürzlich geöffnet**-Liste — der schnellste Weg, zwischen Deinen aktuellen Notizen zu springen. Treffer lassen sich auch direkt in einem neuen Tab öffnen (die Fußzeile des Dialogs zeigt die jeweiligen Tasten).

Die Suche ist unscharf (Fuzzy): `prjplan` findet auch „Project Plan" — die Buchstaben müssen nur in der richtigen Reihenfolge vorkommen; Wortanfänge zählen mehr. Und wenn es die Notiz noch nicht gibt, zeigt die Liste **'…' erstellen**: `Enter` legt sie sofort an (im Vault-Stammordner) und öffnet sie — Name tippen, Enter, losschreiben.

Unter den Namens-Treffern erscheint zusätzlich die Gruppe **Inhalt**: Notizen, deren Text zur Eingabe passt, mit hervorgehobenem Fundstellen-Ausschnitt. Öffnest Du so einen Treffer, springt Plainva direkt zur Fundstelle in der Notiz — wie bei der Seitenleisten-Suche.

## Suchen & Ersetzen in der Notiz

`Strg+F` öffnet die Suchleiste des Editors (in der Live-Vorschau und im Quelltext-Modus):

- **Suchen** mit `Enter`/**weiter** und **zurück** durch die Treffer; **alle** hebt alle Fundstellen hervor.
- Optionen: **Groß/klein**, **ganzes Wort**, **Regex**.
- **Ersetzen**: einzelne Treffer **ersetzen** oder **alle ersetzen**.

### Im ganzen Vault

`Strg/Cmd+Umschalt+F` (oder **Im Vault suchen & ersetzen** in der Befehls-Palette) durchsucht alle Notizen auf einmal. Suchtext eingeben, **Suchen** drücken — die Treffer erscheinen nach Notiz gruppiert mit je einer Kontextzeile. Ersetzungstext eingeben, einzelne Notizen bei Bedarf abwählen, und **In N Notizen ersetzen** schreibt den Rest um — jede Notiz wird sicher zurückgeschrieben (atomarer Schreibvorgang + Versions-Schnappschuss), sodass eine veraltete Vorschau nie neueren Inhalt überschreibt. Groß/klein, ganzes Wort und Regex gelten auch hier; im Regex-Modus stehen `$1`/`$2`-Rückverweise in der Ersetzung zur Verfügung.

Jeder Treffer zeigt zwei Zeilen: **vorher** mit der Fundstelle und **nachher** mit dem Ergebnis — bei Regex mit aufgelösten `$1`-Rückverweisen, damit die Änderung prüfbar ist, bevor etwas geschrieben wird. Ein ungültiger Ausdruck wird direkt am Feld benannt statt als leere Liste; findet die Suche nichts, sagt der Leerzustand, was zu prüfen ist. Während des Ersetzens siehst Du den Fortschritt und kannst **Abbrechen** — bereits geschriebene Notizen bleiben geschrieben und werden genannt. Am Telefon zeigt jeder Treffer dieselben zwei Zeilen.

**Am Telefon** läuft dasselbe über die Lupe in der Kopfzeile, dann `>` und **Im Vault suchen & ersetzen**: Die Treffer sind nach Notiz gruppiert und eingeklappt, damit ein Begriff mit vierzig Fundstellen die Aktion nicht unter sich begräbt; ein Tipp öffnet eine Notiz, abgewählte bleiben unberührt, und der Knopf nennt seine eigene Reichweite (**In 2 Notizen ersetzen**). Verlässt Du die App, hält ein laufendes Ersetzen bei der nächsten Notiz an — bereits geschriebene Notizen bleiben geschrieben und werden benannt.

## Tags

Die Seitenleisten-Ansicht **Tags** listet alle `#tags` des Vaults mit Trefferzahl; ein Klick zeigt die **Dateien mit #tag**. Tags funktionieren im Text (`#projekt`) und im Frontmatter (`tags: [projekt]`). Das Suchfeld der Seitenleiste filtert die Tag-Liste mit.

In der Notiz steht ein Tag als kleine Pille — beim Schreiben wie beim Lesen; der Text selbst bleibt `#projekt/website`. Ein Klick auf die Pille (am Telefon: ein Tipp im Lesemodus) öffnet die Notizen, die das Tag tragen. Was als Tag zählt, ist überall dasselbe — in der Tag-Liste, in einer Aufgabe und beim Umbenennen: ein `#` am Zeilenanfang oder nach einem Leerzeichen, gefolgt von Buchstaben, Ziffern, `_`, `-` oder `/`. Nur Ziffern sind kein Tag (`#42` bleibt eine Nummer), ebenso wenig alles in Code oder in einem Link. **Tags einfärben** unter **Einstellungen → App → Erscheinungsbild** gibt jedem Tag eine Farbe, die aus seinem Namen folgt; verschachtelte Tags teilen die Farbe ihres obersten Tags. Die Einstellung gehört zu diesem Gerät und speichert nichts in Deinen Notizen.

**Einen Tag umbenennen** — im ganzen Vault: Rechtsklick auf einen Tag in der **Tags**-Ansicht und einen neuen Namen eingeben. Plainva schreibt den Tag überall um — in den Notiz-Texten (`#tag` und seine `#tag/kind`-Unter-Tags) und im Frontmatter (`tags:`) — und speichert jede betroffene Notiz über denselben sicheren Weg. Fremde Tags, die den Namen nur enthalten (etwa `#bereich/tag`), bleiben unangetastet. Steht der Tag im Text einer Notiz, muss der neue Name einer sein, den Plainva dort als Tag liest: Buchstaben, Ziffern, `_`, `-` und `/`, und nicht nur Ziffern. Ein Tag, der nur in den Eigenschaften steht, nimmt jeden Namen ohne Leerzeichen an, den die Eigenschaften als diesen einen Tag lesen. Bei jedem anderen Namen sagt Plainva das und benennt nichts um.

## Navigation in der Notiz

Die **Gliederung** in der rechten Seitenleiste listet alle Überschriften der aktiven Notiz — ein Klick springt zur Stelle. Für Sprünge zwischen Notizen helfen außerdem **Backlinks** (wer verlinkt hierher) und die **Zurück**/**Vorwärts**-Knöpfe des Editors.

## Siehe auch

- [Tastenkürzel](Keyboard_Shortcuts.md)
- [Datenbanken (.base)](Databases_Base.md) — strukturierte Abfragen über Eigenschaften statt Volltext
