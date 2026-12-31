# Erste Schritte

Stand: 2026-12-31

Diese Seite bringt Dich von der Installation zum ersten Arbeiten: Vault öffnen oder anlegen, die Oberfläche kennenlernen, die drei Editor-Modi verstehen.

**Community-Paket für Arch Linux:** [plainva im AUR](https://aur.archlinux.org/packages/plainva) wird unabhängig gepflegt. Prüfe das PKGBUILD vor dem Bauen; diese Community-Builds werden nicht vom Plainva-Projekt geprüft. Die Anwendung bleibt unter AGPL-3.0-only lizenziert.

## Systemanforderungen

Plainva zeichnet sein Fenster mit der Web-Engine des Systems — die Engine, nicht der Prozessor, bestimmt die Untergrenze:

- **Windows** 10 oder neuer mit der WebView2-Laufzeit (Windows 11 bringt sie mit; unter 10 installiert das Installationsprogramm sie)
- **macOS 13.3 (Ventura)** oder neuer, Apple Silicon oder Intel
- **Linux** mit WebKitGTK 2.40 oder neuer (prüfen mit `pkg-config --modversion webkit2gtk-4.1`)

Die Grenze der Engine ist **Safari 16.4**, und unter macOS entscheidet darüber die Systemversion: Eine App zeichnet ihr Fenster mit der System-WebView, und die kommt mit den macOS-Updates, nicht mit Safari. Auf einem Mac, den Apple nicht mehr aktualisiert, kann Safari deshalb weit neuer sein als die Engine, die jede andere App bekommt — Monterey bleibt bei Safari 15.6.1, so aktuell sein Safari auch ist. Ventura erreichte 16.4 mit 13.3, dort liegt die Untergrenze; ein neueres Safari verschiebt sie nicht.

Auf einem System darunter sagt Plainva das beim Start, statt ein leeres Fenster zu öffnen.

**Linux: welche Datei.** Auf Fedora, openSUSE und anderen RPM-Distributionen installierst Du das `.rpm`, auf Debian und Ubuntu das `.deb` — beide nutzen WebKitGTK, Mesa und Wayland Deines Systems. Das `.AppImage` ist der Ausweg für Distributionen ohne Paket: Es bringt eigene Kopien einiger Bibliotheken mit, und auf einem sehr neuen System (Mesa 25 oder neuer) können die mit der Grafik des Systems kollidieren. AppImages nach 0.8.0 umgehen das beim Start; bleibt ein Fenster trotzdem leer, starte es aus einem Terminal und lies die Meldung — `EGL_BAD_PARAMETER` meint genau das, und das `.rpm` oder `.deb` ist der Weg daran vorbei. Ein leeres Fenster auf einer NVIDIA-Karte ist etwas anderes: Probiere `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (eine WebKitGTK-Einstellung, siehe [Tauris Hinweise zur Linux-Grafik](https://v2.tauri.app/develop/debug/linux-graphics/)).

## Was ist ein Vault?

Ein Vault ist ein ganz normaler Ordner auf Deinem Rechner, in dem Deine Markdown-Notizen liegen. Plainva legt darin einen versteckten Unterordner `.plainva/` für den Suchindex und Einstellungen an — Deine Notizen selbst bleiben unangetastete `.md`-Dateien. Du kannst mehrere Vaults haben (z. B. „Privat" und „Arbeit") und zwischen ihnen wechseln.

## Einen Vault öffnen oder anlegen

Beim **allerersten** Start — bevor Du je einen Vault geöffnet hast — zeigt Plainva einmalig **Willkommen bei Plainva**. Die Hauptaktion ist **Mit der Tour ausprobieren**: Ein Klick legt den Vault der Plainva-Tour in einem neuen Ordner in Deinen Dokumenten an und öffnet ihn; welchen Ordner, steht vorher auf der Karte **Tour-Vault**. Ist der Name schon vergeben, kommt die Tour in einen Ordner daneben, und eine Meldung nennt ihn. Daneben öffnet **Vorhandenen Ordner öffnen** einen Ordner, in dem schon Notizen liegen, etwa einen Obsidian-Vault. Darunter führen **Neuer leerer Vault** und **Aus Notion, Evernote, Obsidian … importieren** zu den beiden anderen Wegen. Lässt sich die Tour dort nicht anlegen – etwa weil macOS den Zugriff auf Deine Dokumente nicht erlaubt –, sagt das Willkommen das und bietet **Anderen Ort wählen**. Darunter führen plainva.com und das **Handbuch** weiter. Mit **Später** oder dem ✕ schließt Du das Willkommen und landest auf dem normalen Willkommensbildschirm; wieder erscheint es nicht — es sei denn, Du holst es unter **Einstellungen → Start & Verhalten → Willkommensbildschirm** zurück. Ist ein Vault noch leer, zeigt die leere Editorfläche genau eine Aufforderung: **Schreib Deine erste Notiz**, mit dem Knopf **Neue Notiz**. Ist ein Vault aus der Cloud hier noch leer, steht dort, bis der erste Abgleich nach dem Öffnen fertig ist, **Dein Vault wird geladen**. Scheitert dieser Abgleich, zeigt der Vault, was er hat, und der Sync-Status sagt, warum; bis Du den Vault neu öffnest, kommt der Hinweis nicht wieder. Scheitert das Anlegen der Tour, nimmt Plainva zurück, was es dabei geschrieben hat und was noch so dasteht; eine Datei, die inzwischen geändert wurde, bleibt. Ein neuer Versuch legt die Tour ganz an – im selben Ordner, auch wenn sich nicht alles entfernen ließ, und in einem Ordner daneben, wenn dort eine Datei geändert wurde.

Nach einem Update zeigt dieselbe Stelle, was sich geändert hat: die größte Neuerung dieser Version mit eigener Überschrift, der Rest als je eine Zeile. Er erscheint einmal je Version — unter **Einstellungen → Start & Verhalten → Neuerungen erneut anzeigen** kannst Du ihn jederzeit erneut aufrufen.

Beim Start begrüßt Dich der Willkommensbildschirm:

- **Vault öffnen** — Plainva fragt zuerst **„Wo liegt Dein Vault?"**: **Lokaler Ordner** öffnet einen bestehenden Ordner mit Markdown-Dateien auf diesem Computer (auch Obsidian-Vaults funktionieren direkt); **Online-Vault** synchronisiert einen bestehenden Vault aus der Cloud in einen lokalen Ordner — bei allen Anbietern über denselben Assistenten wie unter **Cloud-Konten**: Anbieter-Kachel mit Suche wählen, **Anmelden**, den Ordner in der Cloud wählen (**Ordner auswählen…**) und zuletzt **Lokalen Ordner wählen und öffnen**; siehe [Sync einrichten](Sync_Setup.md).
- **Neuer Vault** — zuerst kommt die Frage **„Wo soll Dein Vault liegen?"** (**Auf diesem Computer** oder **Bei einem Online-Dienst**), danach wählst Du die Startstruktur: leer oder mit einer vorbereiteten Ordnerstruktur; beides ist jederzeit anpassbar. Der **Leere Vault** enthält nur eine `index.md`-Übersicht. Als Vorlagen stehen die **Plainva-Tour**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** und **Projekt** bereit — jede legt Ordner, eine Willkommensnotiz mit Kurzanleitung und automatisch gepflegte `index.md`-Übersichten im [OKF-Format](OKF.md) an (Ordner- und Dateinamen folgen der App-Sprache). Die **Plainva-Tour** ist als Einstieg empfohlen: Sie füllt zehn Ordner und sieben Datenbanken mit Beispielen, sodass Du jede Ansicht einmal in Betrieb siehst — Pinnwand, Kalender, Galerie, Board, Graph, Zeitleiste, Tabelle und die Baum-Ansicht mit Unterelementen — dazu Notiz-Vorlagen, Ordner-Regeln und einen Markdown-Spickzettel. Hier ist nichts kostbar: Lösche, was Du nicht brauchst, und benenne den Rest um. Die **Journal**-Vorlage richtet zusätzlich die Tagesnotizen-Einstellungen des Vaults gleich mit ein. Die Vorlagen **Plainva-Tour**, **PARA**, **GTD**, **Zettelkasten**, **Journal** und **Projekt** bringen außerdem fertig verknüpfte [Datenbanken](Databases_Base.md) samt Notiz-Vorlagen mit — etwa Projekte mit Status-Board und Bereichs-Bezug oder Aufgaben, die auf ihr Projekt verweisen. Die **Projekt**-Vorlage zeigt das Projektwerkzeug in Betrieb: vier verbundene Datenbanken, eine Spalte, die die offenen Aufgaben eines Projekts zählt, eine Fußzeile, die den geplanten Aufwand summiert, Abhängigkeiten zwischen Aufgaben und Meilensteine, die in der Zeitleiste als Raute erscheinen. Beim Online-Weg folgt nach der Vorlage derselbe Assistent: Anbieter wählen, anmelden, den Ordner in der Cloud wählen oder über **Neuer Ordner** frisch anlegen, lokalen Ordner wählen — die gewählte Struktur entsteht im lokalen Ordner und wird beim ersten Sync in die Cloud hochgeladen.

Unter **Kürzliche Vaults** findest Du alles, was Du schon einmal geöffnet hast. Mit **Aus Liste entfernen** verschwindet ein Eintrag nur aus Plainva — die Dateien bleiben auf der Festplatte. Die Option **Letzten Vault beim Start automatisch öffnen** überspringt den Willkommensbildschirm künftig. Beim Entfernen fragt Plainva, ob zusätzlich alle App-Daten des Vaults vergessen werden sollen (Suchindex, Einstellungen, Fenster-Layout, Zugangsdaten für Sync, Kalender und Postfächer; automatische ZIP-Backups nur über die extra Checkbox) – Dein Vault-Ordner bleibt in jedem Fall unangetastet.

## Plainva Tour · Übersicht

Beginne mit der ersten kleinen Übung oder öffne unten direkt eine Datenbank. Die ersten fünf Stationen zeigen den Alltag; alles Weitere ist freiwillig. Für einen ersten Einblick kannst Du etwa 10–15 Minuten einplanen und Dir zum Ausprobieren beliebig mehr Zeit nehmen. Alle Beispiele sind erfunden und dürfen verändert werden.

**Öffnen:** `Tour/01 Schreiben und verknüpfen.md`

1. Schreiben und verknüpfen
2. Aus einer Notiz wird eine Aufgabe
3. Ein Projekt planen
4. Finden und ordnen
5. Einen Tag gestalten
6. Eine Notiz besprechen
7. Versionen vergleichen und Dateien behalten
8. Entdecken, was Dir hilft
9. Konten, Geräte und Import
10. Teilen und automatisieren

Das synthetische Paket enthält genau zwei Notizen mit dem Tag tour-import und keine gelöschten Notizen. Der Bericht sollte zwei importierte Notizen zeigen; die Tour-Dateien bleiben getrennt. Zum Rückgängigmachen kannst Du nur diesen neu angelegten Unterordner löschen.

Verschlüsselte Workspaces und ihre Freigaben sind experimentell und benötigen echte Identitäten, Schlüssel und einen verbundenen Dienst. Erkunde Rollen, Einladungen und Veröffentlichungen mit getrennten Demodaten. Automatisierung und Skripte verlangen bewusste Einrichtung und Berechtigungen; die Vorlage startet kein Skript, kontaktiert keinen Dienst, erzeugt keine Zugangsdaten und täuscht keine Freigabe vor. Wähle bei Bedarf einen kleinen Ablauf aus dem Handbuch.

Tour-Datenversion: 2026-09-11. Die Beispieldaten beziehen sich auf den Tag der Vault-Erstellung. Vorlagenupdates gelten ausschließlich für künftig neue Vaults; dieser Vault wird dadurch niemals verändert oder ergänzt.

Wähle einen neuen, leeren lokalen Ordner und bei einer Online-Neuanlage einen leeren Cloudordner. Bestehende Vaults werden ohne Anwendung einer Vorlage geöffnet. Das Entfernen von Dateien oder ein Gerätewechsel macht einen bestehenden Vault niemals zum Ziel eines Vorlagenupdates.

## Die Oberfläche

- **Linke Seitenleiste** — drei Ansichten: **Dateien** (der Dateibaum), **Tags** (alle `#tags` im Vault) und **Datenbanken** (jede `.base` im Vault, nach Ordner gruppiert — ein Klick öffnet sie); **Zuletzt geöffnet** und **Lesezeichen** stehen als Abschnitte über dem Ansichts-Umschalter und bleiben deshalb in allen drei Ansichten sichtbar. Ganz oben liegt das Suchfeld, daneben ein **+** für Neue Notiz, Neuer Ordner, Neue Base und Tagesnotiz. Der Platzhalter im Suchfeld sagt, was gerade durchsucht wird, und die Reiter tragen ihren Namen, solange die Leiste breit genug ist — wird sie schmaler, behält zuerst nur noch der aktive Reiter seinen Namen, dann bleiben die Symbole. Unten: Vault-Wechsler, **Tagesnotiz** und **Einstellungen**. Ein Klick auf das Doppelpfeil-Symbol neben den Ansichten klappt alle Ordner auf einmal ein oder aus, und **Im Dateibaum anzeigen** im ⋮-Menü des Editors zeigt die geöffnete Notiz direkt im Baum. In der Ansicht **Dateien** zeigt eine Kopfzeile den Namen und das Icon des aktuellen Vaults.
- **Sortieren** — der Knopf neben dem Suchfeld ordnet den Dateibaum nach **Titel**, **Zuletzt geändert** oder **Erstellt**; dieselbe Wahl noch einmal kehrt die Richtung um. Unterordner und die `index.md` eines Ordners bleiben immer vorn; die Wahl merkt sich dieses Gerät. Solange eine Suche aktiv ist, sortiert derselbe Knopf stattdessen die Treffer: **Relevanz**, **Zuletzt geändert**, **Titel** oder **Pfad**.
- **Titelleiste** — Deine geöffneten Tabs. Tabs lassen sich per Drag umsortieren und zwischen Editor-Bereichen verschieben.
- **Editor-Bereich** — hier liest und schreibst Du. Über das Tab-Menü (**Rechts teilen** / **Unten teilen**) oder die Kürzel `Strg+Alt+V` / `Strg+Alt+S` teilst Du den Editor in zwei Bereiche (Split), z. B. für Notiz + Datenbank nebeneinander.
- **Weitere Fenster** — eine Notiz in einem eigenen Fenster zeigt rechts dieselbe Kontext-Seitenleiste (Gliederung, Graph, Datenbanken, Backlinks, Eigenschaften; der Kalender bleibt beim Hauptfenster), ein- und ausklappbar über die Titelleiste. Das **⋮**-Menü des Editors tut dort dasselbe wie im Hauptfenster: **Versionsverlauf…** und die Konfliktlösung öffnen im Fenster der Notiz, **Im Dateibaum anzeigen** holt das Fenster mit dem Dateibaum nach vorn und markiert die Datei, und ein Rechtsklick auf einen Tab bietet dasselbe Tab-Menü (ohne **In neuem Fenster öffnen** — der Tab ist schon in einem).
- **Rechte Seitenleiste** — sieben Abschnitte, per Drag umsortierbar: **Kalender** (Tagesnotizen), **Journal** (die Journal-Einträge des Tages), **Gliederung** (Überschriften der aktiven Notiz), **Graph** (die Umgebung der Notiz), **Datenbanken** (die Datenbanken, zu denen die Notiz gehört), **Backlinks** (wer verlinkt hierher) und **Eigenschaften** (das Frontmatter der Notiz). Unter **Einstellungen → Vault → Leisten & Bereiche** blendest Du sie ein oder aus und ordnest sie an.
- **Statusleiste** — Wortzahl/Zeichen, Sync-Status (Lokal/Online/Offline) und Speicherstatus (**Speichert...** / **Gespeichert**). Scheitert ein Speichern, steht dort **Nicht gespeichert — neuer Versuch folgt**, und Plainva versucht es nach einer Sekunde von selbst erneut, dann in wachsenden Abständen bis höchstens 30 Sekunden; Tippen oder `Strg+S` versucht es sofort. Klappt es nach rund fünf Minuten nicht, hört Plainva auf, zeigt **Speichern fehlgeschlagen!** und nennt den Grund, wenn Du darauf zeigst; der nächste Versuch kommt beim Tippen, beim Speichern oder wenn Du zum Fenster zurückkehrst. Nach einem Konflikt und bei einer Datei, die weg oder kein Text mehr ist, steht sofort **Speichern fehlgeschlagen!**, und Plainva wartet auf Dich. Dein Text bleibt die ganze Zeit im Editor. Wechselst Du zu einer anderen Notiz oder schließt den Tab, während das Speichern weiter scheitert, versucht Plainva es im Hintergrund nach derselben Regel weiter, bis es gelingt, Du die Notiz wieder öffnest oder den Vault schließt; der Text bleibt die ganze Zeit im Entwurfs-Journal. Das Telefon versucht es genauso erneut und noch einmal, wenn Du zur App zurückkehrst.
- **Leere Listen** — eine Liste ohne Inhalt sagt, was sie erwartet, und bietet den ersten Schritt an: Dateibaum, Datenbanken, Graph, Post, Aufgaben.

## Die drei Editor-Modi

Oben rechts im Editor wechselst Du den Modus:

| Modus | Wofür |
|---|---|
| **Lesemodus** | Fertig gerenderte Ansicht zum Lesen und Navigieren. Links öffnen direkt in Plainva. |
| **Live-Vorschau** | Der Standard zum Schreiben: Markdown wird beim Tippen gerendert, Formatierungszeichen erscheinen nur, wo Du gerade arbeitest. |
| **Markdown-Quelltext** | Alle Markdown-Zeichen bleiben sichtbar, mit Zeilennummern. Überschriften, Fett, Kursiv und Links sind trotzdem formatiert; Tabellen, Formeln, Diagramme und Tags bleiben, wie sie geschrieben sind. Für volle Kontrolle. |

In welchem Modus Notizen öffnen, bestimmst Du über die **Standard-Ansicht** unter **Einstellungen → App → Editor & Notizen** (Lesen, Live oder Quelltext). Ein manueller Wechsel im Editor gilt je Datei für die laufende Sitzung. Eine frisch angelegte Notiz öffnet immer zum Schreiben — steht der Standard auf **Lesemodus**, öffnet sie in der **Live-Vorschau**.

Zusätzlich kannst Du zwischen **Lesbare Breite** und **Volle Breite** umschalten.

## Dateibaum-Grundlagen

- **Anlegen:** Rechtsklick auf einen Ordner → **Neue Notiz hier**, **Neuer Ordner hier** oder **Neue Datenbank (.base)**. Der große **Neu**-Knopf legt im gerade ausgewählten Ordner an (bzw. im Elternordner der ausgewählten Datei).
- **Auswählen:** Klick wählt aus, `Strg`+Klick fügt einzeln hinzu/entfernt, `Umschalt`+Klick wählt einen Bereich, Mittelklick öffnet in einem neuen Tab.
- **Kontextmenü:** u. a. **Umbenennen** (aktualisiert Links vault-weit), **Duplizieren**, **Im Split öffnen (rechts)** / **Im Split öffnen (unten)**, **Lesezeichen hinzufügen**, **Pfad kopieren**, **Im Dateimanager zeigen**, **Löschen**.
- **Verschieben nach…** im Kontextmenü verschiebt eine Notiz, einen Ordner oder die ganze Mehrfachauswahl in einen Ordner Deiner Wahl — derselbe Weg wie Drag & Drop, nur ohne Drag: offene Tabs, Pinnwand-Verweise und der Index ziehen mit. Ungesicherter Text in einer Notiz, die verschoben oder umbenannt wird, wird zuerst gespeichert; gelingt das nicht, bleibt alles, wo es ist, Plainva sagt warum, und Dein Text bleibt geöffnet. Hat das Verschieben selbst geklappt, aber ein späterer Schritt nicht, sagt die Meldung, dass es am neuen Ort liegt, und nennt, was schiefging.
- **Dieselben Aktionen in den Abschnitten über dem Baum:** Ein Rechtsklick auf einen Eintrag in **Zuletzt geöffnet** oder **Lesezeichen** öffnet dasselbe Menü — ohne die Ordner-Einträge, dafür mit **Aus der Liste entfernen** (das nimmt nur den Eintrag aus der Liste, nie die Datei). Umbenannt wird dort über einen Abfrage-Dialog statt im Feld der Zeile. Die Kalender- und Aufgabenübersicht kann ebenfalls in **Zuletzt geöffnet** stehen; sie lässt sich öffnen und aus der Liste nehmen, aber nicht umbenennen oder löschen — sie ist eine Ansicht, keine Datei.
- **Mehrfachauswahl:** Löschen mit einer Bestätigung, Duplizieren und Verschieben per Drag funktionieren für alle ausgewählten Elemente zusammen. Gelöschtes landet im Papierkorb des Betriebssystems.
- Neue Notizen starten automatisch mit einer `# Überschrift` aus dem Dateinamen.
- Die eigene `index.md` eines Ordners (seine Übersicht) sortiert im Baum an den **Anfang** dieses Ordners, über seine Unterordner und Dateien — nicht alphabetisch zwischen den übrigen Notizen.
- **Neu einlesen:** Der Kreispfeil in der Kopfzeile des Baums (oder **F5**) liest den Vault neu ein — Plainva gleicht den Index mit dem Ordner ab und holt bei Online-Vaults zusätzlich die Cloud-Dateien. Anschließend zeigt ein kurzer Bericht, was neu, geändert, entfernt oder übersprungen wurde. Für einzelne Ordner gibt es **Ordner neu einlesen** im Rechtsklick-Menü.

## Tägliche Notizen

Der Knopf **Tagesnotiz** in der linken Aktionsleiste öffnet bzw. erstellt die Notiz des Tages. Basis-Ordner, Datumsformat und eine optionale Vorlage stellst Du unter **Einstellungen → Vault → Tagesnotizen & Journal** (über **Ordner auswählen…** neben dem Feld wählst Du den Ordner auch direkt im Vault) ein.

Das Datumsformat nutzt dieselben Kürzel wie Obsidian: `YYYY` Jahr, `MM` Monat, `DD` Tag, `dddd` Wochentagsname — `YYYY-MM-DD dddd` ergibt `2026-07-29 Wednesday`. Text, der unverändert bleiben soll, gehört in eckige Klammern: `[Tagebuch] YYYY-MM-DD`. Monats- und Wochentagsnamen sind immer englisch, damit ein Wechsel der App-Sprache Deine vorhandenen Tagesnotizen nicht unauffindbar macht.

Der **Kalender** rechts ist eine Tagesübersicht: Ein **Klick** auf ein Datum öffnet den [Kalender-Tab](Calendar_and_Tasks.md) an diesem Tag — ohne Kalenderkonto seine Tagesnotiz, weil der Kalender sonst nur sagen könnte, dass keines verbunden ist; ein **Rechtsklick** öffnet ein Menü, das oben den Tag nennt und **Kalender öffnen**, **Tagesnotiz** sowie die Termine und fälligen Aufgaben des Tages anbietet. Tage mit einer Tagesnotiz stehen fett mit einem feinen Ring, Tage mit Terminen tragen farbige Punkte je Kalender. Der **Heute**-Knopf bringt Dich zurück zum aktuellen Monat; ein Klick auf das Monatslabel öffnet eine Schnellauswahl für Monat und Jahr. Dort blendest Du über **Kalenderwochen anzeigen** auch eine KW-Spalte ein — die Einstellung bleibt gespeichert und gilt für jeden Kalender auf diesem Gerät (siehe [Kalender](Calendar_and_Tasks.md)).

Der schnellste Weg in die heutige Notiz ist das **Journal**: `Strg+Umschalt+J` nimmt eine Zeile, setzt die Uhrzeit und hängt sie unter der Überschrift **Journal** an die heutige Tagesnotiz an — ohne die Notiz zu öffnen. **Journal öffnen** in der Aktionsleiste zeigt die Einträge aller Tage als einen Strom. Siehe [Journal](Journal.md).

## Einstellungen

**Einstellungen** (Zahnrad unten in der Aktionsleiste ganz links oder `Strg+,`) schließen über das **X** oben rechts, `Esc` oder einen Klick außerhalb des Fensters. Änderungen speichern sofort automatisch — nur Cloud-Zugangsdaten übernimmst Du bewusst im Assistenten des Bereichs **Cloud-Konten** (siehe [Sync einrichten](Sync_Setup.md)). Die Einstellungen sind zweigeteilt; jeder Bereich in der linken Leiste öffnet seine eigene Seite, auf der die Einstellungen in benannten Gruppen-Karten liegen:

- **App** — alles, was app-weit gilt, in vier Bereichen, und sie gelten für dieses Gerät (ein Info-Knopf am Abschnitt sagt es einmal). **Erscheinungsbild**, in fünf Gruppen. **Design**: die **Theme**-Auswahl als Vorschau-Karten — neben **Petrol** (Standard) stehen **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Papier** (E-Ink-artig, maximal ruhig), **Sepia** (warmes Papier), **Wald**, **Mitternacht** (OLED-Schwarz), **Hoher Kontrast** und **Phosphor Grün**/**Phosphor Amber** (Retro-Terminal mit dezenten Scanlines) bereit; dazu der **Modus** (**Hell**/**Dunkel**/**System-Standard**; Ein-Modus-Themes wie **Mitternacht** legen den Modus fest, der Hell/Dunkel-Schalter in der Titelleiste pausiert dann). **Schrift**: drei Felder — **Oberfläche**, **Inhalt** und **Code** — und die **Inhalts-Schriftgröße**; jedes Feld bietet **Theme-Standard**, Serif, Sans-Serif, Monospace oder **Benutzerdefiniert…** (das Feld **Code** nur Monospace), und hinter der eigenen Wahl steht eine Liste, in der sich jede Schrift in ihrer eigenen Form zeigt und dazusagt, ob dieses Gerät sie hat; nicht installierte Schriften lassen sich nicht wählen, und darunter bleibt ein Freitextfeld für alles Übrige. Schriften gelten je Gerät. **Sprache & Region**: **Sprache** und **Wochenbeginn** — eine Ausnahme: der Wochenbeginn gehört zum geöffneten Vault und reist mit ihm auf Deine anderen Geräte (ein Vault, der noch keinen hat, folgt der letzten Wahl dieses Geräts). **Darstellung**: **Kompaktheitsgrad**, **Oberflächen-Zoom** und **Animationen**. **Links & Tags**: wie Links aussehen und **Tags einfärben**. **Editor & Notizen**, in drei Gruppen. **Ansicht**: **Standard-Ansicht** und **Neue Notizen in neuem Tab öffnen** (eine neue Notiz bekommt dann einen eigenen Tab, statt die Notiz im aktiven Tab zu ersetzen). **Schreiben**: **Rechtschreibprüfung** und **Vor dem Anlegen leerer Links fragen**. **Journal**: **Ort an Journal-Einträge anhängen können**. **Start & Verhalten**, in vier Gruppen. **Start**: **Mit dem System starten**, **Letzten Vault beim Start automatisch öffnen** und **Fensteraufteilung wiederherstellen**. **Hintergrund**: **Beim Schließen im Infobereich weiterlaufen**. Dazu kommen **Globale Schnellerfassung** und **Hinweise** (Kompatibilitäts-Hinweise). Das Hauptfenster kommt mit der Größe, der Position und dem Maximiert-Zustand zurück, die es beim Schließen hatte; liegt diese Position auf einem Bildschirm, der nicht mehr angeschlossen ist, öffnet es zentriert. **Über & Diagnose**, in den Gruppen **Programm**, **Updates**, **Schlüsselbund** und **Diagnose**: Versionsangaben, Status des **Schlüsselbund des Systems** samt den **Gespeicherten Zugängen**, **Performance-Messwerte**, **Speicher messen** (liest erzeugte Notizen steigender Größe, wie der Index sie liest, und legt die größte, die dieses Gerät lesen konnte, in den Diagnose-Export), **Diagnose exportieren…** (ohne Notizinhalte) und **Problem melden**. Gruppe **Updates** (nur am Desktop): Plainva sucht beim Start still nach neuen Versionen und zeigt bei Funden einen Hinweis — ein Klick darauf lädt und installiert das Update direkt (der Hinweis bleibt bis zum Neustart stehen). Abschaltbar über **Beim Start nach Updates suchen**. Hat ein Paketmanager Plainva installiert und hält es aktuell (so das Nix-Paket), zeigt die Gruppe stattdessen **Aktualisiert über Nix**; Plainva sucht und installiert dann keine Updates selbst. Die Tastenkombinationen erreichst Du jederzeit per `F1` oder **Tastenkombinationen anzeigen** unten links.
- **Vault** — der gewählte Vault steht als kleine Karte in der Leiste (der aktive Vault trägt einen Punkt); bei mehreren Vaults öffnet **Wechseln** darunter eine Auswahl-Liste. Darunter die Bereiche pro Vault: **Cloud-Konten** ist der eine Ort für alle Cloud-Anmeldungen — **Konto verbinden…** wählt den Anbieter (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV oder ein E-Mail-Postfach) und die Dienste (**Dateien**, **Kalender & Aufgaben**, **E-Mail**), die dieses Konto tragen soll. Die Dienst-Bereiche **Synchronisation** (siehe [Sync einrichten](Sync_Setup.md)), **Kalender** (siehe [Kalender & Aufgaben](Calendar_and_Tasks.md)) und **E-Mail** (siehe [E-Mail-Erfassung](Email_Capture.md)) erscheinen erst, wenn ein verbundenes Konto den jeweiligen Dienst trägt. Dazu immer: **Notizen & Ablage** (**Ordner**: **Vorlagen-Ordner**, **Eingangsordner** und **Anhänge-Ordner**; **Vorlagen** mit den Zuordnungen **Ordner → Vorlage** bzw. **Notiztyp → Vorlage**, die auch auf dem Telefon greifen; **Neue Notizen**; **Datenbanken** mit der **Standard-Aufgabendatenbank** und den Erweiterungen für `.base`; **Anmerkungen**), **Tagesnotizen & Journal** (**Tagesnotizen** inkl. ihrer **Vorlage**, dazu das **Journal**), **Backup & Versionierung** (inkl. gelöschte Dateien wiederherstellen) und **Wartung** (**Vault-Statistik** zuerst, dann **Index neu aufbauen** und **OKF-Format** — siehe [OKF](OKF.md)).

**Suchen.** Oben in der linken Leiste steht das Feld **Einstellungen suchen**. Es findet einzelne Einstellungen, nicht nur Seiten: jeder Treffer zeigt, wo die Einstellung liegt (Seite › Gruppe), und ein Klick öffnet die Seite, rollt zur Einstellung und hebt sie kurz hervor; `Enter` öffnet den ersten Treffer. Gesucht wird im Namen, in der Zeile darunter, im Text hinter dem ⓘ und in gängigen anderen Wörtern — „Dunkelmodus“ findet den **Modus**. Gehört eine Einstellung zu einer Seite, die gerade fehlt, weil kein Konto ihren Dienst übernimmt, steht sie mit dem Hinweis **Erscheint, sobald ein Konto diesen Dienst übernimmt.** da, und ein Klick öffnet **Cloud-Konten**. Am Telefon steht dasselbe Suchfeld über der Bereichsliste der Einstellungen. Das Feld steht auch auf der zweiten Ebene von **Sicherheit & Freigaben**.

**Vault-Details.** Unter der Karte des Vaults öffnet **Vault-Details** seine eigene Seite, wie am Telefon: **Umbenennen** gibt ihm einen Namen in Plainva (nur auf diesem Gerät; der Ordner behält seinen), **Vault exportieren** schreibt ihn als ZIP in eine Datei Deiner Wahl, und unter **Gefährliche Aktionen** vergisst **Vault löschen** ihn in Plainva — Suchindex, Einstellungen und Zugangsdaten gehen, der Ordner mit Deinen Notizen bleibt, wo er ist.

## Tabs

- **Rechtsklick auf einen Tab** öffnet sein Menü: **Anheften**, **Neu laden**, **Im Split öffnen (rechts)**, **Pfad kopieren**, **Im Dateimanager zeigen** und die Schließen-Gruppe.
- **Anheften** hält einen Tab fest: Er rückt an den Anfang der Leiste, zeigt statt des Schließen-Kreuzes eine Nadel und überlebt jedes **Andere schließen** / **Links schließen** / **Rechts schließen** / **Alle schließen**. Zum Schließen erst wieder **Lösen**.
- **Neu laden** verwirft die Ansicht und liest die Datei frisch von der Platte — nützlich, wenn ein anderes Programm sie geändert hat. Hat der Tab ungespeicherte Änderungen, lehnt Plainva das Neuladen ab, statt Deine Arbeit zu überschreiben.
- **Viele Tabs** scrollen nicht mehr seitwärts: Tabs werden schmaler, je mehr offen sind, bis gerade noch Symbol, gekürzter Titel und Schließen-Knopf passen. Was dann nicht mehr passt, wartet hinter einem Knopf, der die Anzahl zeigt (**3 weitere Tabs**) — ein Klick listet sie auf. Der aktive Tab bleibt immer sichtbar, und Plainva schließt nie von sich aus einen Tab.

## Mehrere Fenster

Plainva muss nicht in einem Fenster bleiben. Was Du gerade brauchst, kann daneben stehen:

- **Rechtsklick auf einen Tab → In neuem Fenster öffnen.** Der Tab verlässt dieses Fenster und lebt im neuen weiter; eine Kopie bleibt nicht zurück.
- **Rechtsklick in der Aktionsleiste** auf **Graph**, **Aufgaben**, **Kalender** oder **E-Mail** → dieselbe Wahl. Klickst Du den Eintrag danach wieder an, holt Plainva das Fenster nach vorn, statt die Ansicht ein zweites Mal zu öffnen.
- **Befehls-Palette → Kommunikations-Fenster öffnen** startet ein Fenster, das gleich geteilt ist: E-Mail links, Kalender rechts.
- **Befehls-Palette → Zweites Fenster öffnen** startet die ganze Oberfläche noch einmal — Seitenleisten, Aktionsleiste, Reiter, Statusleiste. Das ist die Wahl für den zweiten Bildschirm.
- Beim **Verfassen einer Nachricht** löst das Ausklapp-Symbol das Fenster heraus — mitsamt allem, was Du schon getippt hast.

Ein herausgelöstes Fenster ist ein vollwertiges Plainva: es hat **Reiter**, lässt sich **teilen** und speichert über dieselbe Kette wie das Hauptfenster. Was es bewusst nicht hat, sind Seitenleisten und Aktionsleiste — es soll eine Sache zeigen.

Ein **zweites Fenster** hat beides — und es hat seinen **eigenen Vault**. Beim Öffnen zeigt es den des Hauptfensters; über den Vault-Wechsler unten links schaltet es auf einen anderen um, ohne das Hauptfenster mitzunehmen. Einstellungen, Import-Assistent und das **Anlegen** eines neuen Vaults bleiben beim Hauptfenster — die Knöpfe sind da, und ein Druck darauf holt das Hauptfenster nach vorn und öffnet die Fläche **dort**. Alles, was mit Deiner Arbeit zu tun hat, ist in beiden gleich: Bearbeiten, Speichern, Suchen und der Sync-Zustand in der Statusleiste. Breite der Seitenleisten und was Du eingeklappt hast, gehören jedem Fenster für sich.

**Ein Inhalt ist immer nur in EINEM Fenster offen.** Öffnest Du eine Notiz, die woanders schon aufgeschlagen ist, kommt dieses Fenster nach vorn. Das ist Absicht: zwei Editoren auf derselben Datei sind der sicherste Weg, Arbeit zu verlieren. Beim Verfassen von Nachrichten gilt das nicht — zwei Mails gleichzeitig zu schreiben ist normal.

Die **Nadel** im Fenstertitel hält ein Fenster im Vordergrund, während Du im anderen arbeitest.

Beim nächsten Start kommen alle Vaults zurück, die ein Fenster hatten, und ihre Zusatzfenster dorthin, wo sie waren. Wenn Du das nicht möchtest: **Einstellungen → Start & Verhalten → Start**. Eine **noch nicht gesendete Nachricht** wird nie wiederhergestellt — was in einem Verfassen-Fenster steht, lebt im Arbeitsspeicher, und ein Fenster, das behauptet, es aufbewahrt zu haben, wäre schlimmer als keins. Was in den Fenstern offen ist, entscheidet **Beim Start** in derselben Gruppe: **Wie verlassen** öffnet die Tabs vom letzten Mal wieder, **Leerer Arbeitsbereich** beginnt ohne Tabs — Fenstergröße und Seitenleisten bleiben. Das gilt nur für den Start; ein Vault, den Du danach öffnest, bringt seine Tabs mit.

## Mehrere Vaults gleichzeitig

Zwei Vaults nebeneinander — Arbeit und Privat, Projekt und Archiv — brauchen zwei Fenster: **ein Fenster zeigt genau einen Vault**. Öffne ein zweites Fenster (Befehls-Palette → **Zweites Fenster öffnen**) und wechsle darin unten links den Vault. Ab dann laufen beide: eigene Suche, eigener Sync, eigene Erinnerungen.

- **Jeder Vault synchronisiert für sich.** Der Zustand in der Statusleiste gehört immer dem Vault des Fensters, in dem Du gerade bist.
- **Dasselbe Konto in beiden Vaults ist in Ordnung.** Plainva erneuert die Anmeldung einmal und reicht sie an den anderen Vault weiter, statt sie sich gegenseitig ungültig zu machen.
- **Ein Vault in einem anderen Vault geht nicht.** Liegt der Ordner **innerhalb** eines schon geöffneten Vaults — oder umgekehrt —, lehnt Plainva ab und sagt warum: beide würden dieselben Dateien beobachten und synchronisieren.
- **Derselbe Vault in zwei Fenstern** ist dagegen erlaubt; die Fenster teilen ihn sich, und jede Notiz bleibt trotzdem nur in einem davon offen.
- **Der letzte Blick schließt.** Sobald kein Fenster mehr auf einen Vault schaut, räumt Plainva ihn ab — was gerade geschrieben wird, wird vorher zu Ende geschrieben.

## Leisten & Bereiche anpassen

Die Aktionsleiste ganz links, die Reiter der linken Seitenleiste, die Abschnitte über dem Dateibaum und die Abschnitte der rechten Seitenleiste folgen alle derselben Mechanik.

Die Aktionsleiste bietet **Neue Notiz**, **Neuer Ordner** und **Neue Datenbank (.base)** an. Alle drei legen im **ausgewählten Ordner** des Dateibaums an; ist eine Datei ausgewählt, in deren Ordner; ist nichts ausgewählt, auf der obersten Ebene. Die **Tagesnotiz** hält sich nicht daran — sie gehört immer in den Ordner, den Du in den Einstellungen dafür festgelegt hast. Brauchst Du eine der drei nicht, blende sie aus.

**Direkt an Ort und Stelle:** **Halte** einen Knopf oder eine Abschnitts-Überschrift gedrückt und ziehe ihn an seine neue Stelle — ein normaler Klick löst weiterhin nur aus, und wer beim Halten scrollt, scrollt (das Ziehen bricht dann ab). Mit `Esc` brichst Du ein laufendes Ziehen ab. Ein **Rechtsklick** bietet dieselben Aktionen ohne Halten: **Nach oben**, **Ausblenden** und **Leisten anpassen…**.

**Zentral:** Unter **Einstellungen → Vault → Leisten & Bereiche** liegen alle fünf Leisten untereinander — auch die Navigationsleiste des Telefons, die Du damit am großen Bildschirm anordnen kannst. Jede ist **eine** Liste mit einer Trennlinie: Was darüber steht, ist sichtbar; was darunter steht, ist ausgeblendet. Verschoben wird hier mit dem Zieh-Griff — auf dieser Seite wird eine Liste geordnet, deshalb ist der Griff hier richtig. Ziehst Du an den oberen oder unteren Rand, scrollt die Seite mit, sodass ein Eintrag auch von ganz unten nach ganz oben in einer Bewegung wandert. **Leisten anpassen …**, der Knopf mit den Schiebereglern am Ende der oberen Gruppe der Aktionsleiste, öffnet diese Seite direkt.

Zwei Dinge lassen sich bewusst nicht ausblenden: **Hilfe** und **Einstellungen** ganz unten in der Aktionsleiste, und der Reiter **Dateien** der linken Seitenleiste. Alles andere darfst Du ausblenden; ausgeblendete Aktionen der Aktionsleiste bleiben über die **Befehls-Palette** (`Strg+P`) erreichbar. Abschnitte der rechten Seitenleiste, die zur geöffneten Notiz nichts zu zeigen haben, erscheinen ohnehin gar nicht erst.

Die Anordnung gehört zum Vault und reist über die [Einstellungs-Synchronisation](Sync_Setup.md) zu Deinen anderen Geräten. Ein Vault, in dem Du nichts geändert hast, folgt Deinem **Standard** — den setzt Du mit **Als Standard übernehmen**, und mit **Auf Standard zurücksetzen** kehrt ein angepasster Vault dorthin zurück.

## Oberfläche anpassen

- **Seitenleisten ein-/ausblenden**: über die beiden Knöpfe in der Titelleiste oder `Strg+Alt+B` (links) / `Strg+Alt+R` (rechts) — ideal zum fokussierten Schreiben. Plainva merkt sich den Zustand.
- **Befehls-Palette**: `Strg+P` öffnet **Befehle** — tippen, mit `Enter` ausführen (Neue Notiz, Tagesnotiz, Teilen, Seitenleisten, **Jetzt sichern** u. v. m.).
- **Kompaktheitsgrad**: Unter **Einstellungen → App → Erscheinungsbild** wählst Du zwischen **Standard** und **Kompakt** — Kompakt verdichtet Dateibaum, Listen, Menüs und Tabellen; der Notiz-Inhalt bleibt unverändert.
- **Tags einfärben**: Unter **Einstellungen → App → Erscheinungsbild** schaltest Du **Tags einfärben** ein, und jeder Tag bekommt eine Farbe, die aus seinem Namen folgt — verschachtelte Tags teilen die Farbe ihres obersten Tags — in Notizen, Eigenschaften, Datenbanken und der Tag-Liste. Standardmäßig aus; gilt für dieses Gerät und speichert nichts.
- **Links**: Unter **Einstellungen → App → Erscheinungsbild** wählst Du, wie **Links zu Notizen** (**Unterstrichen**, **Getönt**, **Nur Farbe**, **Dezent**) und **Links ins Web** (**Unterstrichen**, **Nur Farbe**) aussehen; ein Satz darunter zeigt die Wahl. Voreingestellt ist beides unterstrichen; gilt für dieses Gerät.
- **Eigenes Design**: Die Karte **Mein Design** unter **Einstellungen → App → Erscheinungsbild** wählt das Design, der Stift darauf öffnet dessen Seite: Grundstimmung (hell/dunkel), Hintergrund aus einem begrenzten Helligkeitsbereich, Akzent frei, Rundung (die Schriften wählt die Karte **Schrift** auf derselben Seite). Textfarben leitet Plainva ab, damit Schrift nie im Hintergrund verschwindet; ein zu blasser Akzent wird auf mindestens 3:1 korrigiert, und der Editor sagt das. Am Telefon dieselben Regler im Bildschirm **Erscheinungsbild**. Helle und dunkle Stimmung haben eigene Farben, die Rundung gilt für beide. Eine bisher gespeicherte Stimmung bleibt erhalten. Die Gegenstimmung ist zunächst nur ein Vorschlag und wird erst mit **Stimmung übernehmen** gespeichert. Mit beiden Stimmungen wechselt **System** passend zum Gerät. Solange die Seite **Mein Design** offen ist, zeigt die ganze App die gewählte Stimmung, auch einen noch nicht übernommenen Vorschlag; beim Verlassen gilt wieder, was unter **Modus** steht, und gespeichert wird dabei nichts. Hat Dein Design nur eine Stimmung, ist der **Modus** festgelegt — die andere Stimmung übernimmst Du unter **Mein Design**.
- **Persönlicher Design-Abgleich**: Auf der Seite **Mein Design** kannst Du **Über diesen Vault abgleichen** ausdrücklich einschalten. Wähle dafür auf jedem Gerät einen entsperrten Vault; die Synchronisierung der Einstellungen muss aktiv sein. Genau ein Vault dient als Quelle für Dein eigenes Design. Andere Mitglieder erhalten keinen Designzwang. Ist schon ein Design angekommen, wird dieses übernommen; sonst wird Dein lokales Design bereitgestellt. Bei gleichzeitigen Änderungen bleiben beide Varianten zur Auswahl erhalten. Ausschalten behält Dein lokales Design. Schriften und die Auswahl eines anderen Designs werden dadurch nicht synchronisiert.
- **Schrift**: Unter **Einstellungen → App → Erscheinungsbild** stellst Du in der Karte **Schrift** die Schriften für **Oberfläche**, **Inhalt** und **Code** ein (Theme-Standard, Serif, Sans-Serif, Monospace oder der Name einer installierten Schriftart) sowie die **Inhalts-Schriftgröße** (12–24 px) — die Größe skaliert nur Editor und Leseansicht; die Oberfläche bleibt, wie sie ist.
- **Schriftliste**: Unter **Benutzerdefiniert…** steht eine Liste der Schriften Deines Systems, jede Zeile in ihrer eigenen Schrift; was nicht installiert ist, sagt es und lässt sich nicht wählen. Das Namensfeld darunter nimmt jede andere installierte Schrift.
- **Oberflächen-Zoom**: skaliert die GESAMTE Oberfläche zwischen 80 % und 150 % — unter **Einstellungen → App → Erscheinungsbild** oder per `Strg+Plus`/`Strg+Minus` (`Strg+0` setzt zurück).
- **Animationen**: **System** folgt dem Betriebssystem („Bewegung reduzieren“), **An** zeigt Übergänge und Animationen trotzdem, **Aus** nimmt sie heraus — unter **Einstellungen → App → Erscheinungsbild**, am Telefon unter **Einstellungen → Erscheinungsbild**. Die Wahl gilt für dieses Gerät. Ladeanzeigen und Fortschrittsbalken bewegen sich auch unter **Aus** weiter: sie zeigen, dass gerade etwas läuft.
- **Eigene Dialoge & Hinweise**: Bestätigungen erscheinen als Plainva-Dialoge im Stil Deines Themes (destruktive Aktionen mit rotem Knopf), kurze Meldungen als dezente Hinweise unten rechts — keine System-Popups mehr.

## Der Graph

Über **Strg/Cmd+Umschalt+G** (oder die Sektion **Graph** in der rechten Seitenleiste) siehst Du Dein Vault als Karte: Ordner als Blasen, Notizen als Knoten, Relationen als beschriftete Kanten — samt Aufräum-Modus und Zeitreise. Details: [Graph](Graph.md).

## Globale Einstellung der rechten Seitenleiste

Abschnitte, die zur geöffneten Notiz nichts zu zeigen haben — **Gliederung**, **Backlinks**, **Eigenschaften**, **Datenbanken** — erscheinen gar nicht erst, statt als graue Zeile stehen zu bleiben. Die gesamte rechte Seitenleiste merkt sich für Notizen eine globale Einstellung; Vollflächenansichten ohne Notizkontext schließen sie nur vorübergehend.

**Wenn Du die Leiste schmal ziehst**, wechselt sie in drei Stufen, damit nichts zerbricht. Maßgeblich ist die Breite der Leiste selbst — ob ihr Inhalt rollt, ändert nichts —, und ein neues Fenster öffnet sie mit 300 px:

- **ab 280 px** — wie gewohnt.
- **232–280 px** — in jeder Zeile steht der Name über dem Wert statt daneben (bei Eigenschaften wie bei den Feldern der Datenbank), lange Werte brechen um, die Abschnitte rücken enger.
- **unter 232 px** — der Kalender zeigt **eine Woche statt des Monats** (sieben Tage, Kalenderwoche rechts darunter); ein Monatsraster hätte hier 14 Pixel breite Zellen und wäre kein Kalender mehr. Der Graph wird flacher, und Backlinks zeigen nur noch den Dateinamen ohne Pfadzeile.

Schmaler als **200 px** lässt sich die rechte Leiste nicht ziehen — darunter ist kein Abschnitt mehr bedienbar. Die linke Leiste darf weiter bis 150 px, weil Dateinamen dort einfach kürzen.

## Siehe auch

- [Notizen & Markdown](Notes_and_Markdown.md) — alles über das Schreiben
- [Tastenkürzel](Keyboard_Shortcuts.md)
- [FAQ & Fehlerbehebung](FAQ.md)

## Einen Tab zurückgeben

Klicke in einem Nebenfenster oder zweiten Vollfenster mit rechts auf den Tab und wähle **Zurück ins Hauptfenster**. Plainva übernimmt Text, Auswahl, Ansicht, Scrollposition, Verlauf und Anheftung. Der Quelltab schließt erst nach bestätigter Übernahme. Ohne Bestätigung bleiben Tab und Entwurf erhalten. Wird die Notiz unterdessen umbenannt oder verschoben, in diesem oder einem anderen Fenster, kommt der Tab unter ihrem neuen Namen an; scheitert die Übergabe, nennt der Dialog den Grund. Müsste das Hauptfenster dafür den Vault wechseln, während dort eine Nachricht mit ungespeicherten Eingaben offen ist, übernimmt es den Tab nicht: Es kommt nach vorn und sagt, warum, und der Tab bleibt, wo er ist. Ein Umbenennen, Verschieben oder Löschen in einem Fenster erreicht jedes Fenster: Offene Tabs zeigen den neuen Namen, mit dem Text, der noch nicht gespeichert war; der Tab einer gelöschten Notiz schließt sich, außer er hält ungespeicherten Text. Lesezeichenänderungen erscheinen in allen Fenstern.

## Ordner als Lesezeichen

Im Kontextmenü einer Datei oder eines Ordners kannst Du ein Lesezeichen hinzufügen. Ordner-Lesezeichen zeigen ein Ordnersymbol: Mobil öffnen sie den Ordner, am Desktop wird er im Dateibaum aufgeklappt. Umbenennen und Verschieben in Plainva aktualisieren auch Lesezeichen auf Unterordner und enthaltene Dateien. Fehlende Ziele bleiben mit einem Hinweis sichtbar; entferne sie ausdrücklich aus den Lesezeichen. Die Reihenfolge änderst Du, indem Du ein Lesezeichen in der Seitenleiste an seinen Platz ziehst — oder mit `Alt+↑` / `Alt+↓` auf der fokussierten Zeile; am Telefon öffnet die Überschrift **Lesezeichen** die Liste, in der Du am Griff am Ende einer Zeile ziehst.

Beim Öffnen des Vaults übernimmt Plainva Datei- und Ordner-Lesezeichen aus Obsidian, auch aus Gruppen — jedes einmal: ein Lesezeichen, das Du in Plainva entfernst, bleibt entfernt, eines, das Du später in Obsidian setzt, kommt trotzdem herüber. Typ und Pfad verhindern doppelte Einträge. Die Obsidian-Datei bleibt unverändert. Im Einstellungsprofil reisen Ordner getrennt von Dateilesezeichen; ein älteres Profil ohne Ordnerfeld löscht vorhandene Ordner-Lesezeichen nicht.

<!-- planner-capture-2026-09-20 -->
## Eine To-do-Liste über Deinen Notizen

Die [Aufgabenansicht](Tasks.md) macht aus den Checkboxen in Deinen Notizen und den Einträgen Deiner Aufgaben-Datenbank eine To-do-Liste: **Heute** mit dem Überfälligen obenauf, **Demnächst**, **Eingang** und **Erledigt**. Ein Erfassungsfeld versteht einen ganzen Satz — `Zahnarzt anrufen morgen 9:30 !!` — und zeigt, was es verstanden hat, bevor es etwas speichert.
