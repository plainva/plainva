# Plainva-gebruikershandleiding

Laatst bijgewerkt: 2026-12-18

Deze vertaling is automatisch gegenereerd — correcties zijn welkom.

Plainva is een Markdown-vault-editor: je notities zijn gewone Markdown-bestanden in een map (een "vault") op je computer — geen database-silo, geen verplicht cloudaccount. Deze handleiding legt uit hoe je met Plainva werkt en hoe de bestandsformaten werken.

## Inhoud

| Pagina | Waar het over gaat |
|---|---|
| [Aan de slag](Getting_Started.md) | Een vault openen of aanmaken, de interface, editormodi, tabbladen en gesplitste weergave |
| [Notities & Markdown](Notes_and_Markdown.md) | Hoe Markdown-bestanden werken: schrijven, opmaak, eigenschappen (frontmatter), iconen, links, sjablonen, afbeeldingen |
| [Databases (.base)](Databases_Base.md) | Notities als database bekijken — weergaven, filters, eigenschappen, relaties, nieuwe items (vergelijkbaar met Notion, maar bestandsgebaseerd) |
| [Database-referentie (.base)](Base_Reference.md) | Alles wat een `.base`-bestand kan bevatten en wat Plainva ermee doet: sleutels, filters, weergavetypen, samenvattingen, beperkingen, verschillen met Obsidian |
| [Importeren uit een andere app](Import.md) | Notities overnemen uit Notion, Evernote, Google Keep, Simplenote, Logseq of een Markdown-map — en wat elke import niet kan meenemen |
| [OKF](OKF.md) | Het Open Knowledge Format (0.2): `type`, herkomst- en controlemarkeringen, de bundleversie, index.md-beheer en de optionele vault-conversie |
| [Bestandsformaat-referentie](File_Format_Reference.md) | Het exacte bestandsformaat van elk vault-bestand op schijf — voor tools, scripts of een KI die notities en `.base`-bestanden rechtstreeks bewerkt |
| [Automatisering & scripts](Automation_and_Scripts.md) | Plainva uitbreiden zonder plugins: hoe scripts, CLI-tools en KI-agents een vault veilig lezen en schrijven |
| [Back-ups & versiegeschiedenis](Backups_and_Versioning.md) | Automatische bestandsversies, herstellen (ook van verwijderde bestanden) en dagelijkse ZIP-back-ups van de vault |
| [Een vault met Git back-uppen](Git_Backup.md) | De vault op de computer ook met Git back-uppen: stappen, `.gitignore` en waar je op moet letten |
| [De mobiele app](Mobile_App.md) | Plainva op Android en iOS: opbouw, bewerken, databases, synchronisatie en het vangnet |
| [Sync instellen](Sync_Setup.md) | Stap voor stap per provider: WebDAV/Nextcloud, Google Drive, OneDrive, Dropbox, S3 |
| [Beveiliging en delen](Security_and_Sharing.md) | Persoonlijke versleutelde workspace, herstel, migratie en vergrendeling |
| [Opmerkingen en voorstellen](Comments_and_Suggestions.md) | Opmerkingen, voorstelmodus, overzicht en meldingen — in elke kluis, met of zonder versleuteling |
| [Sync-compatibiliteit](Sync_Compatibility.md) | Welke diensten vandaag werken — rechtstreeks, via WebDAV, of via de desktop-client van de provider |
| [Google Drive (BYO)](Google_Drive_BYO_Guide.md) | Google Drive-sync instellen met je eigen toegangsgegevens |
| [OneDrive & Dropbox (BYO)](OneDrive_and_Dropbox_BYO_Guide.md) | OneDrive- en Dropbox-sync instellen met je eigen app-registratie |
| [Zoeken](Search.md) | Volledige-tekstzoekfunctie, snelkiezer, zoeken & vervangen, tags |
| [Taken](Tasks.md) | De vault-brede Taken-weergave: elk selectievakje in al je notities, met filters op status, tag, map en vervaldatum, en met één klik omschakelen |
| [AI-assistent (Beta)](AI_Assistant.md) | Vragen stellen over je notities met een AI-model van jouw keuze: providers en sleutels, profielen, context, privacyregels en geschiedenis |
| [Vaardigheden (Beta)](AI_Skills.md) | Instructies voor terugkerend werk: de veertien meegeleverde, je eigen, importeren en goedkeuren wat binnenkomt voordat het draait |
| [Scripts (Beta)](AI_Scripts.md) | Kleine programma's die je vault lezen en een resultaat berekenen: een script uitvoeren en schrijven, wat de hulpmiddelen teruggeven, de grenzen, en goedkeuren wat binnenkomt voordat het draait |
| [Geheugen (Beta)](AI_Memory.md) | Wat de AI over jou moet weten zonder dat je het opnieuw hoeft te vertellen: de twee plekken, zelf items toevoegen, de AI iets laten onthouden, regels, privacy en de twee bestanden |
| [AI-apps koppelen (bèta)](Connect_AI_Apps.md) | AI-apps op deze computer (Claude Code, Claude Desktop, editors) de vault laten lezen via de MCP-server van Plainva: inschakelen, koppelen, mappen, wat een app ziet, en een app wijzigingen laten voorstellen |
| [Externe agents (Beta)](External_Agents.md) | Een AI-agent van een andere maker in de map van een vault starten: wat Plainva in zijn sessie beheerst en wat niet, een agent toevoegen, aanmelden, voorstellen en nieuwe notities |
| [Journaal](Journal.md) | De snelle invoer in de dagnotitie van vandaag: vastleggen vanaf overal, de journaalweergave over alle dagen, hoe items worden opgeslagen, en de optionele globale sneltoets |
| [Agenda & externe taken](Calendar_and_Tasks.md) | CalDAV-/Google-/Microsoft-agenda's verbinden, het agenda-tabblad, vergadernotities en het synchroniseren van externe takenlijsten naar de takendatabase |
| [E-mail vastleggen](Email_Capture.md) | Alleen-lezen IMAP: de sandbox-viewer, e-mails opslaan als notitie/.eml/taak, en inhoud naar buiten krijgen zonder te versturen |
| [Graaf](Graph.md) | Contextgraaf, vault-kaart met opruimmodus en tijdreis, graaf als databaseweergave |
| [Sneltoetsen](Keyboard_Shortcuts.md) | Alle sneltoetsen in één oogopslag |
| [FAQ & probleemoplossing](FAQ.md) | Veelgestelde vragen: Obsidian-compatibiliteit, conflictbestanden, back-ups en meer |

## Kernprincipes

- **Je bestanden zijn van jou.** Een vault is gewoon een map met Markdown-bestanden. Je kunt hem op elk moment openen, kopiëren of back-uppen met elk ander programma.
- **Puur Markdown is het canonieke formaat.** Zelfs extra functies (eigenschappen, iconen, databases) worden opgeslagen in open, leesbare tekstformaten.
- **Obsidian-compatibel.** Bestaande Obsidian-vaults worden nooit beschadigd of geherformatteerd; Obsidian kan elk bestand openen dat Plainva aanmaakt.
