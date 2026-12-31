# FAQ & Fehlerbehebung

Stand: 2026-12-30

Antworten auf die häufigsten Fragen — von Obsidian-Kompatibilität über Konfliktdateien bis zu Backups.

## Grundsätzliches

### Wo liegen meine Daten?

Ausschließlich bei Dir: Ein Vault ist ein normaler Ordner mit Markdown-Dateien auf Deinem Rechner. Plainva betreibt keinen eigenen Server und legt keine Kopien irgendwo ab. Synchronisierst Du, dann direkt zwischen Deinem Rechner und *Deinem* Speicher (Dein Nextcloud, Dein OneDrive, Dein Bucket …). Zugangsdaten liegen im Schlüsselbund des Betriebssystems.

### Kann ich Plainva und Obsidian parallel nutzen?

Ja — das ist ein Kernversprechen, mit einer ehrlichen Einschränkung. Plainva schreibt reines Markdown mit Standard-Frontmatter; alles Plainva-Spezifische liegt gebündelt unter `plainva:`-Schlüsseln (in Notizen und `.base`-Dateien), die Obsidian beim Öffnen einfach ignoriert. Obsidian zeigt den `plainva`-Schlüssel als nicht editierbares Objekt in den Properties — das ist harmlos. Plainva-Ansichten wie Board oder Kalender erscheinen in Obsidian als einfache Tabelle.

Die Einschränkung: **Öffnen ist immer sicher, Bearbeiten nicht immer.** Ein bestehender Obsidian-Vault lässt sich in Plainva gefahrlos öffnen und bearbeiten — nichts wird migriert oder umformatiert. Nutzt ein Vault aber Plainva-Funktionen (Datenbank-Erweiterungen wie Boards, Relationen oder Rückspalten, verwaltete `index.md`-Dateien), kann das Bearbeiten genau dieser Dateien in Obsidian die Plainva-Funktionalität beschädigen, weil Obsidian die `plainva:`-Erweiterungen nicht kennt. Notizen ohne Plainva-Erweiterungen kannst Du jederzeit überall bearbeiten. Beim ersten Einsatz einer solchen Erweiterung erinnert ein Hinweis-Dialog (**Plainva-Erweiterung**) daran; abschaltbar unter **Einstellungen → App → Start & Verhalten**.

### Verändert Plainva meinen bestehenden Vault?

Nicht ungefragt. Bestehende Dateien werden nur angefasst, wenn Du eine Aktion ausdrücklich startest (z. B. die [OKF-Konvertierung](OKF.md) — mit Vorschau und Backups). Nur neu angelegte Dateien bekommen automatisch den kleinen OKF-Frontmatter-Kopf.

## Dateien & Bearbeiten

### Ich habe etwas gelöscht — ist es weg?

Nein, gleich doppelt nicht: Vor jedem Löschen sichert Plainva die Datei als Snapshot — per Rechtsklick auf den Vault-Namen → **Gelöschte Dateien wiederherstellen…** holst Du sie in der App zurück. Zusätzlich landen gelöschte Dateien und Ordner im Papierkorb des Betriebssystems (bei ganzen Ordnern ist der Papierkorb der erste Weg). Details: [Backups & Versionsverlauf](Backups_and_Versioning.md).

### Gibt es ältere Fassungen meiner Notizen?

Ja: Plainva legt beim Bearbeiten automatisch Datei-Versionen an. Rechtsklick auf die Datei → **Versionsverlauf…** zeigt alle Snapshots mit Vergleichsansicht und **Wiederherstellen**. Zusätzlich sichert Plainva den ganzen Vault täglich als ZIP außerhalb des Vault-Ordners. Details: [Backups & Versionsverlauf](Backups_and_Versioning.md).

### Warum ist meine index.md schreibgeschützt?

Sie wurde von Plainva erzeugt und wird automatisch aktuell gehalten (erkennbar am Banner „Diese index.md wird von Plainva verwaltet…"). Mit **Trotzdem bearbeiten** übernimmst Du sie dauerhaft in eigene Pflege — sie wird dann nicht mehr automatisch aktualisiert. Details: [OKF](OKF.md).

### Was passiert beim Umbenennen einer Eigenschaft in einer Datenbank?

Der neue Name wird in das Frontmatter **aller passenden Notizen** geschrieben (nach Bestätigung, mit Fortschrittsanzeige). Gleiches Prinzip beim Löschen: Die Checkbox **Auch aus dem Frontmatter der Notizen entfernen** bereinigt die Quell-Notizen gleich mit. Beides wirkt also auf Deine Dateien — genau dafür ist es da.

### Kann ich die OKF-Konvertierung rückgängig machen?

Vor jeder Änderung sichert der Wizard die Datei nach `.plainva/backups/okf-conversion-<zeitstempel>/`. Der Abschlussbericht nennt den genauen Ordner; von dort kannst Du einzelne Dateien zurückkopieren. Nutze außerdem die **Vorschau (ohne Änderungen)**, bevor Du konvertierst.

### Eine Notiz aus einer Vorlage fehlt in der Aufgabenübersicht

Eine Notiz, die Du bis Version 0.8.5 aus einer Vorlage erstellt hast — auch eine Tagesnotiz —, kann eine Angabe aus ihrer Vorlage geerbt haben, die ihre Aufgaben ausblendet. Suche im Vault nach `"tasks: false"` — **mit** Anführungszeichen, sonst findest Du auch Notizen, in denen beide Wörter nur zufällig vorkommen. In den Treffern steht die Zeile im Frontmatter unter einem `plainva:`-Block; lösche dort `tasks: false` (und, falls vorhanden, `templateFor:`), dann erscheint die Notiz wieder. Lass die Zeile in den Vorlagen selbst stehen, dort gehört sie hin. Neu aus einer Vorlage erstellte Notizen erben das nicht mehr. Die Aufgaben-Ansicht findet solche Notizen inzwischen selbst: Ein Hinweis über den Aufgaben listet sie auf, und **Schlüssel entfernen …** nimmt beide Schlüssel aus den angehakten heraus.

## Sync

### Eine Notiz ist nach dem Verschieben oder Umbenennen verschwunden

Mit Sync über WebDAV oder S3 hat Plainva 0.8.3 eine synchronisierte Notiz entfernt, die Du in der App verschoben oder umbenannt hast: Der erste Sync-Zyklus danach hielt die Notiz am neuen Ort für auf dem Server gelöscht und entfernte sie hier — einen Augenblick, bevor er das Verschieben hochgeschickt hätte. Mit Google Drive, Dropbox und OneDrive geschah das nur ab und zu. In 0.8.3 löschte der nächste Zyklus die Notiz dann auch auf dem Server. Plainva 0.8.4 behebt das am Desktop und am Telefon.

**Aktualisiere jedes Gerät, das mit demselben Vault arbeitet.** Ein Gerät mit 0.8.3 löscht weiterhin synchronisierte Notizen, die dort verschoben oder umbenannt werden, und spiegelt Löschungen ohne Rückfrage.

Hat es Dich getroffen, liegt die Notiz noch an bis zu drei Orten:

- **Der Snapshot im Vault.** Bevor Plainva eine Datei entfernt, sichert es sie als `.plainva/backups/<Ordner>/<Name>.md.<Zeitstempel>.bak`; `<Ordner>` ist der Ordner, in den Du die Notiz verschoben hast. Am Desktop Rechtsklick auf den Vault-Namen → **Gelöschte Dateien wiederherstellen…**, am Telefon **Einstellungen** → **Backup & Versionierung** → **Gelöschte Dateien wiederherstellen**. Die Liste zeigt die Notiz unter ihrem neuen Pfad, **Wiederherstellen** legt sie dort wieder ab. Die `.bak`-Datei ist reiner Text, Du kannst sie also auch in jedem Dateimanager oder Texteditor öffnen.
- **Der Papierkorb des Systems** (Desktop): Die Datei selbst liegt im Papierkorb Deines Betriebssystems.
- **Der Papierkorb Deines Servers**, falls die Notiz auch dort gelöscht wurde (in Nextcloud etwa unter „Gelöschte Dateien“).

Hast Du mit 0.8.3 weitere synchronisierte Notizen verschoben oder umbenannt, lohnt es sich, auch nach ihnen an diesen Orten zu sehen.

### Was ist eine .CONFLICT-Datei?

Wurde dieselbe Datei gleichzeitig hier und auf einem anderen Gerät geändert, versucht Plainva zuerst, beide Fassungen automatisch zusammenzuführen. Geht das nicht, wird **Deine** Fassung sicher als `.CONFLICT`-Datei neben dem Original gespeichert — es geht nie etwas verloren. Konfliktdateien sind im Dateibaum markiert; per Rechtsklick wählst Du **Diese Version übernehmen** (die Konfliktfassung ersetzt das Original) oder **Konflikt verwerfen**.

Zum Auflösen öffnet **Fassungen vergleichen** (Rechtsklick auf die Konfliktdatei, der Hinweis in der Notiz oder der Sync-Fehlerdialog) beide Fassungen nebeneinander — links die Notiz, rechts die Kopie — mit den Ausgängen **übernehmen**, **beide behalten**, **Kopie verwerfen** und **später**; am Desktop lässt sich rechts auch zeilenweise zusammenführen. Jeder Ausgang, der etwas verwirft, fragt vorher nach.

### Meine Google-Anmeldung läuft ständig ab

Beim „Bring Your Own"-Setup bleibt Dein Google-Projekt im Testing-Modus; Google beendet die Anmeldung dann nach 7 Tagen. Plainva erneuert Tokens automatisch im Hintergrund, aber nach Ablauf hilft **Erneut anmelden** auf der Seite des Kontos unter **Cloud-Konten**. Details: [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Mein Vault liegt in einem OneDrive-/Dropbox-/iCloud-Ordner und Plainva verhält sich seltsam

Stelle den Vault-Ordner im Sync-Client des Anbieters auf „immer auf diesem Gerät behalten" / „offline verfügbar". Online-only-Platzhalterdateien (Files On-Demand, „online-only") stören Indexierung und Sync. Details: [Sync-Kompatibilität](Sync_Compatibility.md).

### Ich bin offline — was passiert mit meinen Änderungen?

Sie werden ganz normal lokal gespeichert und in einer Warteschlange gesammelt; sobald wieder Verbindung besteht, überträgt Plainva sie automatisch. Die Statusleiste zeigt **Online**/**Offline**.

### Die Statusleiste zeigt Offline, obwohl ich Internet habe

Dann ist die Sync-Verbindung selbst gestört — häufig, weil die Anmeldung abgelaufen ist oder sich Zugangsdaten geändert haben (z. B. bei Google Drive). Klicke auf **Offline** in der Statusleiste oder auf das Warndreieck neben dem Vault-Namen: Der Dialog zeigt die genaue Fehlermeldung, und **Sync-Einstellungen öffnen** führt zu den Sync-Einstellungen; die Seite des Kontos unter **Cloud-Konten** zeigt seinen Zustand und bietet **Anmelden** oder **Erneut anmelden** direkt im Kopf an. Jeder Klick stößt außerdem sofort einen neuen Sync-Versuch an.

### Warum fehlt Anbieter X (Proton, Tuta, iCloud Drive …)?

Plainva bindet jeden Anbieter an, der eine offene Schnittstelle bietet (IMAP, CalDAV, WebDAV, S3 oder eine dokumentierte API). Einige Dienste bieten technisch schlicht keinen Zugang für andere Apps — das ist keine Entscheidung von Plainva: **Proton Mail** ist Ende-zu-Ende-verschlüsselt und spricht IMAP nur über die lokal laufende, kostenpflichtige Proton Mail Bridge (dafür gibt es eine Voreinstellung); Proton Kalender und Proton Drive haben keine nutzbare Schnittstelle. **Tuta** bietet bewusst weder IMAP noch CalDAV an. **iCloud Drive** hat keine Schnittstelle für Drittanbieter-Apps (iCloud **Mail** und **Kalender** funktionieren dagegen über die Apple-Kachel). **Baidu Netdisk/TeraBox** und **NAVER MYBOX** haben ihre Schnittstellen für unabhängige Entwickler geschlossen bzw. abgeschaltet. Fehlt Dir ein Anbieter mit offener Schnittstelle, freuen wir uns über einen Hinweis auf GitHub.

## App

### Was macht F5, und wo ist das Rechtsklick-Menü des Browsers?

Plainva ist eine Desktop-App, keine Webseite. **F5** (und Strg+R) lädt deshalb nicht das Fenster neu — das würde Deine offenen Tabs und ungespeicherten Änderungen verwerfen. Stattdessen liest die Taste den **Vault neu ein**: Plainva gleicht den Index mit dem Ordner ab und holt bei Online-Vaults zusätzlich die Dateien aus der Cloud. Das eingebaute Rechtsklick-Menü der WebView ist ausgeblendet; ein Rechtsklick auf markierten Text bietet weiterhin **Kopieren**, und Dateibaum, Tabs und Tabellen behalten ihre eigenen Rechtsklick-Menüs.

### Warum sehe ich extern angelegte Dateien nicht sofort?

Normalerweise merkt Plainva von selbst, wenn ein anderes Programm etwas in Deinem Vault-Ordner ändert. Klappt das nicht — etwa auf Netzlaufwerken, in Cloud-Ordnern oder wenn die Datei über einen anderen Rechner kam — hilft **Vault neu einlesen**:

* **F5** oder der Kreispfeil in der Kopfzeile des Dateibaums,
* **Ordner neu einlesen** im Rechtsklick-Menü eines Ordners (schneller bei sehr großen Vaults),
* der Befehl **Vault neu einlesen** in der Befehlspalette (`Strg/Cmd+P`).

Danach zeigt Plainva einen kurzen Bericht: wie viele Dateien neu, geändert oder entfernt waren — und **welche Einträge übersprungen wurden**. Ein übersprungener Ordner ist der häufigste Grund dafür, dass eine Datei „nicht ankommt": Plainva konnte ihn nicht lesen (fehlende Rechte, getrenntes Netzlaufwerk) oder er verweist im Kreis auf sich selbst. Bei Online-Vaults nennt der Bericht zusätzlich, dass ein voller Cloud-Abgleich angefordert wurde.

Zusätzlich gleicht Plainva automatisch ab, sobald Du aus einem anderen Programm ins Fenster zurückkehrst (höchstens alle 30 Sekunden; die Cloud höchstens alle 5 Minuten). Bleibt eine Datei auch danach unsichtbar, hilft **Index vollständig neu aufbauen** unter Einstellungen → Vault → Wartung.

### Suche, Tags oder Datenbanken fehlt ein Teil meines Vaults

Beim Einlesen folgt Plainva Links so, wie das System es tut: Ein Link auf einen Ordner wird als dieser Ordner gelesen, ein Link auf eine Datei als diese Datei — am Desktop und in einem Ordner, den Du am iPhone ausgewählt hast. Was sich nicht lesen lässt, lässt Plainva aus und nennt es: einen Link auf einen Ort, den es auf diesem Gerät nicht gibt (etwa einen Ordner, der nur auf einem anderen Rechner liegt und hier als Link angekommen ist) oder einen Ordner ohne Zugriff. Ein Hinweis nennt sie einmal — **ließ sich nicht lesen und fehlt im Suchindex** —, der Rest des Vaults wird wie gewohnt erfasst. Nichts unter einem solchen Eintrag gilt als gelöscht, weder für den Index noch für den Sync eines verschlüsselten Workspace.

Lässt sich der Index gar nicht aktualisieren, sagt der Hinweis, warum (**Der Suchindex konnte nicht aktualisiert werden: …**); der Vault bleibt mit dem offen, was der Index schon enthält, und beim nächsten Einlesen versucht Plainva es erneut. Am Telefon wird auch ein Suchindex genannt, der sich nicht öffnen lässt: Suche, Tags, Datenbanken, die Synchronisation und der Kalender bleiben dann aus, bis Plainva ihn öffnen kann. Bis dahin kannst Du Notizen lesen, schreiben und anlegen, und sie erreichen die Synchronisation beim nächsten Start, der den Index öffnet; in einem Vault, der synchronisiert, bleiben Löschen, Umbenennen, Verschieben und neue Ordner bis dahin aus, und der Streifen oben sagt es.

Ist die Indexdatenbank selbst beschädigt, öffnet sich der Vault nicht; der Start sagt das und bietet **Index neu aufbauen** an (am Telefon im Streifen oben). Plainva fragt zuerst, legt die beschädigte Datei dann beiseite und baut den Index neu auf. Dabei wird keine Notiz gelöscht, aber Plainva vergisst den Stand der Synchronisation: Wo sich eine Notiz hier und auf dem Server unterscheidet, steht danach die Fassung des Servers in der Notiz und Deine als Konfliktkopie daneben. Gelöschtes kann zurückkommen, auch Notizen, die Du auf einem anderen Gerät gelöscht hast, solange sie hier noch liegen; Umbenanntes kann doppelt erscheinen. Kalender- und Aufgabenkonten stellt Plainva aus der Einstellungs-Synchronisation wieder her; Konten, die dort fehlen, verbindest Du neu. Aufgaben, die Du bewusst nicht übernommen hattest, können danach wieder als Notizen erscheinen. Die beschädigte Datei bleibt neben der neuen liegen, mit `.broken-` und dem Datum im Namen: im App-Datenordner von Plainva oder, wo der Index im Ordner `.plainva` des Vaults liegt, dort. Plainva behält die zwei jüngsten, öffnet sie nie wieder und entfernt sie, wenn Du den Vault auf diesem Gerät vergisst. Ist nur der Volltext-Index beschädigt, öffnet der Vault trotzdem: Die Suche sagt das in einem Satz, und Plainva baut beim nächsten Öffnen nur den Volltext-Index neu auf; nach dem nächsten Durchlauf findet die Suche wieder alles. Scheitert auch das, bietet die Suche **Index neu aufbauen** an, außer in einem verschlüsselten Workspace. Bis der Index neu aufgebaut ist, kommen Änderungen an Notizen dort nicht an: Links, Tags, Datenbanken und Aufgaben bleiben auf dem alten Stand. In einem verschlüsselten Workspace baut Plainva die Datenbank nicht neu auf, weil darin Änderungen liegen, die Deine anderen Geräte noch nicht erreicht haben; ebenso, wenn sich nicht feststellen lässt, ob der Vault einer ist. Eine Datenbank, die nur ein anderes Programm sperrt, ein voller Datenträger oder fehlende Rechte werden in Worten genannt, mit dem, was zu tun ist.

Entferne oder repariere den Eintrag, den der Hinweis nennt, und wähle dann **Vault neu einlesen** (am Telefon: eine Liste nach unten ziehen).

### Ich habe eine Datei außerhalb von Plainva verschoben

Plainva folgt ihr. Der Dateibaum zeigt die Datei am neuen Ort, auch wenn Du sie im Finder, im Explorer oder in einem anderen Programm verschoben hast. Ist die Notiz gerade offen — oder öffnest Du sie noch am alten Ort, etwa über ein Lesezeichen —, sucht Plainva sie: Liegt genau eine Datei mit demselben Inhalt und derselben Änderungszeit woanders, folgt der Tab ihr, eine kurze Meldung nennt den neuen Ordner, und Lesezeichen, Plätze auf der Pinnwand und Kommentare der Notiz ziehen mit um. Ungespeicherte Änderungen wandern mit an den neuen Ort. Ist das nicht eindeutig, etwa weil derselbe Inhalt an mehreren Stellen liegt, fragt **Verschoben?**, und Du wählst die richtige Datei aus. Findet Plainva keine, bleibt es bei **Diese Datei existiert nicht mehr**; den veralteten Eintrag im Index räumt Plainva dabei von selbst weg. Hattest Du ungespeicherte Änderungen, bleiben sie erhalten, und **Hier erneut speichern** legt die Datei wieder an ihrem alten Ort an, solange dort inzwischen keine andere Datei liegt. Von selbst schreibt Plainva dort nie. Liegt unter dem Namen inzwischen eine andere Datei, sagt die Karte **Unter diesem Namen liegt jetzt eine andere Datei**, und **Andere Datei öffnen** öffnet sie; Deine Änderungen legt Plainva vorher als Entwurf ab. Wurde die Datei in Plainva selbst gelöscht, etwa in einem anderen Fenster, steht dort **Diese Datei wurde gelöscht**. Solange die Suche noch den ganzen Vault durchgeht, steht **Suche noch an anderer Stelle im Vault …** dabei.

Das gilt genauso für einen geöffneten Tab mit einer Datenbank (`.base`) oder einem Bild und am Telefon für die Datenbank- und die Bildansicht: Sie folgen der verschobenen Datei, fragen **Verschoben?** oder zeigen **Diese Datei existiert nicht mehr**. Eine Änderung an einer Datenbank, deren Datei in diesem Moment fehlte, geht mit an den neuen Ort; findet Plainva die Datei nicht, bleibt die Änderung erhalten, bis Du **Hier erneut speichern** wählst. Unfertige Bearbeitungen eines Bildes ziehen mit in den Tab am neuen Ort und werden erst geschrieben, wenn Du **Speichern** wählst. PDFs und andere Dateien, die Plainva an das Systemprogramm übergibt, haben keinen Tab.

Am Telefon gibt es keine laufende Beobachtung des Ordners. Stattdessen liest Plainva den Vault neu ein, sobald Du **in die App zurückkehrst** (höchstens einmal pro Minute), und wenn Du eine Liste **herunterziehst** — das gilt für jeden Vault, auch für den in der App selbst, den unter iOS die Dateien-App zeigt. Eine verschobene Notiz folgt ihrer Datei dort genauso, auch eine gerade offene; findet Plainva sie nicht, erscheint **Diese Notiz wurde nicht gefunden.**

Systemdateien übergeht Plainva: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (Ordnersymbole), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (beide unter Windows im Stammverzeichnis eines Laufwerks) und die AppleDouble-Dateien, die macOS auf Netzlaufwerken und USB-Sticks neben jede Datei legt (`._Notiz.md`). Sie erscheinen nicht im Dateibaum und werden weder hoch- noch heruntergeladen. Eine Kopie, die eine frühere Version schon in die Cloud geladen hat, bleibt dort unangetastet. Eine eigene Notiz, deren Name nur zufällig mit `._` beginnt, bleibt sichtbar — Plainva erkennt AppleDouble-Dateien an ihrem Inhalt, nicht am Namen.

### Warum sehe ich keine Animationen?

Plainva respektiert die System-Einstellung „Animationen reduzieren". Wenn Übergänge und Effekte fehlen (Buttons, Menüs und Hervorhebungen bewegen sich nicht), sind in Deinem Betriebssystem die Animationen abgeschaltet. Unter **Windows**: Einstellungen → Barrierefreiheit → Visuelle Effekte → **Animationseffekte** einschalten. Unter **macOS**: Systemeinstellungen → Bedienungshilfen → Anzeige → **Bewegung reduzieren** ausschalten. Möchtest Du sie in Plainva trotzdem sehen, stell unter **Einstellungen → App → Erscheinungsbild** (am Telefon **Einstellungen → Erscheinungsbild**) **Animationen** auf **An**; **Aus** nimmt sie umgekehrt nur in Plainva heraus.

### Wie ändere ich die Sprache?

**Einstellungen → App → Erscheinungsbild → Sprache**; am Telefon **Einstellungen → Erscheinungsbild → Sprache**. Plainva spricht zehn Sprachen: Deutsch, Englisch, Spanisch, Französisch, Italienisch, Japanisch, Niederländisch, Polnisch, Portugiesisch (Brasilien) und vereinfachtes Chinesisch.

### Warum zeigt Plainva 2:05 PM statt 14:05 (oder umgekehrt)?

Uhrzeiten folgen Deinem Gerät: Ist Dein Computer oder Telefon auf 24 Stunden eingestellt, zeigt Plainva in jeder Sprache 14:05; bei 12 Stunden 2:05 PM. Tages- und Monatsnamen und die Reihenfolge eines Datums folgen der Sprache der App. Die Uhr stellst Du in den Datums- und Uhrzeit-Einstellungen Deines Systems um; Plainva übernimmt sie, sobald Du wieder zur App zurückkehrst; unter Linux folgt Plainva der Region Deines Zeitformats (`LC_TIME`) und sieht eine Änderung nach der nächsten Anmeldung — den 24-Stunden-Schalter der Uhr in der Leiste der Arbeitsumgebung liest es nicht. Was in Deine Notizen geschrieben wird (`HH:mm` in Journal-Einträgen und Fälligkeiten), bleibt im 24-Stunden-Format.

### „Nach Updates suchen" findet nichts

Solange es noch keine öffentlichen Releases gibt, meldet die Update-Suche: „Aktuell sind noch keine öffentlichen Updates (Releases) verfügbar." Das ist kein Fehler.

### „Plainva hat das Update abgelehnt“

Bevor etwas installiert wird, prüft Plainva, dass der Download mit dem Schlüssel des Plainva-Projekts signiert ist, und zwar für genau die angebotene Version. Schlägt die Prüfung fehl, wird das Update abgelehnt: Es wird nichts installiert, und Deine Version läuft unverändert weiter. Kommt die Ablehnung immer wieder, wurde der Download auf dem Weg zu Dir verändert; melde das bitte als Issue.

### „Der Schlüsselbund konnte nicht gelesen werden.“

Plainva konnte Deine gespeicherten Zugänge nicht aus dem Schlüsselbund des Betriebssystems lesen. In dieser Lage schreibt und löscht Plainva nichts unter **Gespeicherte Zugänge**: alles bleibt, wo es ist. Deine Notizen bleiben lesbar und bearbeitbar. Abgleich, Kalender und Mail ruhen, bis der Schlüsselbund antwortet, und ein verschlüsselter Workspace, dessen Schlüssel im Schlüsselbund liegt, öffnet sich nicht. Entsperre den Schlüsselbund oder starte seinen Dienst (Status: **Einstellungen → App → Über & Diagnose → Schlüsselbund des Systems**); sobald er antwortet, macht Plainva ohne Neustart weiter. Ein Gerät, das seine Zugänge bisher im Schlüsselbund gehalten hat, braucht ihn weiter: antwortet er dauerhaft nicht mehr, etwa weil sein Dienst in dieser Sitzung fehlt, gibt es derzeit keinen Weg, ohne den Schlüsselbund weiterzuarbeiten. Ein Gerät, das von Anfang an ohne Schlüsselbund lief, ist davon nicht betroffen.

### Gibt es versteckte Funktionen?

Die Sternenflotte kommentiert Gerüchte grundsätzlich nicht. Aber es heißt, das Logo in der Titelleiste reagiere auf beharrliches Klopfen — und wer dann die richtigen Worte kennt, sieht Plainva danach in einem völlig neuen Licht. Manche sagen: in vieren.

### Ein Teil des Fensters zeigt „Dieser Bereich kann nicht angezeigt werden“

Ein Bereich ließ sich nicht zeichnen — ein Tab, ein Abschnitt der Seitenleiste, eine Datenbank-Ansicht, eine Mail, eine Einstellungsseite, ein Dialog oder am Telefon ein Bildschirm oder ein Blatt. Ersetzt wird nur dieser Bereich; alles andere arbeitet weiter, und eine offene Notiz behält ihren Text. **Diesen Bereich neu laden** zeichnet den Bereich neu. Scheitert er ein zweites Mal, sagt die Meldung das und bleibt stehen: Schließe den Tab (**Tab schließen**) oder tippe am Telefon auf **Zurück**, und starte Plainva neu, wenn es wieder passiert. Der Fehler steht unter **Über & Diagnose**; der Diagnose-Export dort enthält keinen Notizinhalt und hilft bei einer Fehlermeldung.

### Warum dauert das Schließen eines Vaults manchmal einen Moment?

Beim Schließen, Wechseln, Neuladen oder Entfernen eines Vaults wartet Plainva, bis Notizen fertig gespeichert sind und ein laufender Sync-Schritt beendet ist – mit einer Frist für das ganze Schließen. Dauert es länger als 5 Sekunden, sagt ein Hinweis, worauf Plainva wartet. Nach 30 Sekunden geht Plainva weiter, und verloren geht nichts: Ein Speichern, das noch nicht fertig ist, läuft im Hintergrund zu Ende, und der Text liegt zusätzlich im Entwurf; einen Sync-Schritt, der nicht fertig wurde, hält Plainva an, und der nächste Abgleich holt nach, was fehlt. Ein Vault, der beim Entfernen noch geöffnet wird, wird geschlossen und entfernt, sobald er antwortet. Öffnest Du denselben Vault wieder, während er noch geschlossen wird, sagt Plainva das und öffnet ihn, sobald er geschlossen ist und keine seiner Anfragen beim Anbieter mehr läuft – nie zweimal zugleich. Nutzt ein anderer Vault denselben Sync-Ordner, startet dessen Sync erst, wenn dieser Vault geschlossen ist. Schritte, die den Sync anhalten – etwa beim Einrichten eines verschlüsselten Workspace oder beim Ändern eines Passworts –, warten ebenso höchstens 30 Sekunden; danach öffnet Plainva den Vault neu und führt den Schritt dort zu Ende. Wird der Vault währenddessen geschlossen oder neu geöffnet, oder lässt er sich nicht wieder öffnen, sagt ein Schritt am verschlüsselten Workspace oder am Sync-Ordner, wenn er gar nicht gelaufen oder nicht fertig geworden ist; ein neues Passwort oder eine neue Anmeldung hält das nicht auf. Hängt ein Abgleich 15 Minuten, zeigt die Statuszeile das an; Plainva startet ihn neu, sobald der laufende Schritt endet, und ein Neustart der App beendet ihn sofort.

## Siehe auch

- [Sync einrichten](Sync_Setup.md) und [Sync-Kompatibilität](Sync_Compatibility.md)
- [OKF](OKF.md) — Konvertierung, index.md, Systemfelder
