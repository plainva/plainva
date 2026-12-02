# Journal

Dernière mise à jour : 2026-12-01

Le journal est le moyen le plus rapide de noter quelque chose sans ouvrir de note : une pensée, un appel téléphonique, une ligne sur la journée. Chaque entrée est une simple ligne de liste avec une heure — `- 14:05 Le routeur est au sous-sol` — sous un titre de la **note quotidienne d'aujourd'hui**. Il n'y a ni nouveau format de fichier ni base de données : les entrées vivent dans vos notes quotidiennes, lisibles dans n'importe quel éditeur et compatibles avec les plugins de journal d'Obsidian (Thino, Knomo).

## Écrire une entrée

Un champ, une touche **Entrée**. Plainva horodate l'entrée ; vous ne tapez que le texte. Les tags, les liens et une seconde ligne se tapent simplement — le texte est du Markdown ordinaire. Après `[[` le champ propose des notes et après `#` des tags, comme l'éditeur : `Entrée` ou `Tab` prend la proposition surlignée, `Esc` ferme la liste.

- **Sur le bureau :** `Ctrl+Shift+J` ouvre le champ **Entrée de journal** depuis n'importe où dans Plainva. Le même champ se trouve dans le menu **＋** de la barre latérale, dans la palette de commandes et dans le menu de la zone de notification (**Entrée de journal**). `Entrée` enregistre, `Shift+Entrée` commence une nouvelle ligne, `Esc` ferme ; si vous avez déjà écrit quelque chose, Plainva demande d’abord **Abandonner la saisie ?** — comme **Annuler** et tout autre dialogue dans lequel vous tapez.
- **Sur le téléphone :** le bouton **＋** propose **Entrée de journal** ; l'écran du journal a son propre bouton crayon. Un appui long sur l'icône de l'application propose aussi **Entrée de journal** — comme raccourci d'application sous Android, comme action rapide sous iOS. `Entrée` y reste un saut de ligne ; **Enregistrer l'entrée** enregistre.
- **Depuis la feuille de partage (téléphone) :** choisissez Plainva et cochez **Vers le journal** — le texte et le lien deviennent l'entrée, les fichiers partagés atterrissent dans le dossier des pièces jointes et sont intégrés.
- **Avec Siri et Raccourcis (iPhone, iPad) :** dites « Ajoute une entrée de journal dans Plainva », ou utilisez l'action **Ajouter une entrée de journal**. Plainva écrit l'entrée à sa prochaine ouverture, avec la minute à laquelle vous l'avez dite — voir [L'application mobile](Mobile_App.md).
- **Avec une image :** le champ du téléphone a **Ajouter une photo** ; sur le bureau, vous collez une image depuis le presse-papiers dans le champ. L'image va là où vont les pièces jointes et s'intègre dans l'entrée.

Si la note quotidienne d'aujourd'hui n'existe pas encore, elle est créée au passage — à partir de votre modèle de note quotidienne, sans poser ses questions. Après l'enregistrement, un avis indique **Entrée enregistrée** et propose **Annuler**.

Le champ ne fait qu'une chose : une entrée de journal. En dessous, **Créer plutôt une tâche** transmet ce que vous avez tapé à la [vue des tâches](Tasks.md), où la tâche se crée comme d'habitude, et ferme le champ. La puce **Comme tâche** est autre chose : elle laisse l'entrée dans le journal et lui donne une case (`- [ ] 14:05 commander la pièce`), si bien qu'elle apparaît aussi dans la vue des tâches sous **Depuis les notes**. La case de la puce reste vide tant que vous ne la choisissez pas.

## La vue du journal

**Ouvrir le journal** (barre d'actions sur le bureau, **Rubriques** sur le téléphone, ou la palette de commandes) affiche tous les jours comme un seul flux : le jour le plus récent en haut, et au sein d'un jour l'entrée la plus récente en premier. Les liens s'ouvrent, les tags sont des pastilles, une image intégrée s'affiche en aperçu, et une longue entrée est repliée — **Plus** l'ouvre.

- **Flux ou cartes** : le commutateur dans l'en-tête de la vue — **Flux** et **Cartes** — montre les mêmes entrées sous deux formes. Le flux lit une journée vers le bas, le tableau de cartes permet d'embrasser une semaine ; chaque jour garde son propre tableau avec un trait au-dessus. Les cartes font ce que font les lignes : un appui ouvre l'endroit dans la note, le clic droit ou un appui long ouvre les mêmes actions, et les cases des tâches se cochent. Le choix est retenu par **l'appareil**.
- **Rechercher et filtrer :** le champ de recherche parcourt les jours chargés ; les puces **Toutes**, **Tâches uniquement** et les tags les plus fréquents restreignent le flux. Un clic sur un tag dans une entrée filtre par ce tag.
- **Jours plus anciens :** Plainva charge les 14 derniers jours qui ont des entrées. **Charger les précédents** récupère le lot suivant ; **Aller à un jour** ouvre le sélecteur de date, où les jours avec des entrées sont marqués, et charge jusqu'au jour que vous choisissez.
- **Ouvrir la note** dans le titre d'un jour ouvre cette note quotidienne ; un clic sur une entrée ouvre la note à cette ligne.
- Les **cases à cocher** des entrées de tâche peuvent être cochées directement dans le flux. Elles se comportent comme dans la vue Tâches, y compris la date d'achèvement et la prochaine occurrence d'une tâche récurrente.

Chaque entrée a un menu (clic droit ou **⋯** sur le bureau ; **⋯**, un appui long ou un balayage sur le téléphone) : **Modifier** change le texte sur place et garde l'heure, **Copier** copie le texte, **Transformer en tâche** ajoute la case à cocher et **Retransformer en entrée** la retire, **Afficher dans la note** saute à la ligne, **Supprimer** retire l'entrée — avec **Annuler** dans l'avis qui suit.

Les entrées d'un jour donné apparaissent aussi là où vous regardez ce jour : comme section **Journal** de la barre latérale droite du bureau (pour le jour de la note quotidienne ouverte, sinon aujourd'hui) et, sur le téléphone, sur l'écran **Aujourd'hui** pour le jour choisi. Dans la barre latérale, c'est une section comme les autres : elle se replie, s'en souvient, peut être masquée et démarre fermée. Ses lignes tiennent sur une ligne : on n'y manipule rien, chaque ligne commence au même bord, et une tâche porte une marque discrète à droite plutôt qu'une case (cochez-la dans le flux ou dans la note). Le crayon du titre ouvre le champ habituel **Entrée de journal** pour ce jour précis, et **Tous les jours** mène au flux.

## Aujourd'hui sur l'ordinateur

**Aujourd'hui** montre une journée sur une seule surface — sur l'ordinateur comme onglet, sur le téléphone comme écran à part ([Application mobile](Mobile_App.md#aujourdhui)). Vous l'ouvrez depuis la barre d'actions de gauche (le soleil) ou la palette de commandes (**Ouvrir Aujourd'hui**). L'en-tête nomme le jour ; les flèches vont au jour précédent et au suivant, **Date …** ouvre le choix de la date (les jours avec une note quotidienne sont marqués, **Aujourd'hui** vous ramène) et **Entrée** place le curseur dans la ligne de saisie du journal. Sans jour choisi, la vue passe au nouveau jour du journal (à minuit ou à la limite du jour que vous avez réglée) ; un jour choisi reste.

À gauche se trouvent les **Rendez-vous** du jour — d'abord ceux de toute la journée, puis par heure, chacun avec un trait de la couleur de son calendrier —, ce qui est **À échéance** ce jour-là — d'abord ce qui concerne ce jour, puis, aujourd'hui, ce qui est en retard, sa date dans la couleur d'avertissement — et, sur une ligne, les noms des notes **Modifiées ce jour-là**. À droite se trouve le **Journal** du jour, l'entrée la plus ancienne en haut, et dessous la ligne de saisie : Entrée enregistre l'entrée, **Comme tâche** en fait une tâche, **Créer plutôt une tâche** transmet le texte à la vue des tâches. Au repos, la ligne de saisie n'est qu'un champ ; dès qu'elle a le curseur ou contient quelque chose, l'heure, la destination, **Comme tâche**, la note vocale et **Créer plutôt une tâche** apparaissent. Elle va dans la note quotidienne du jour pour lequel vous avez commencé à l'écrire, même si vous êtes passé entre-temps à un autre jour ou si le jour du journal a changé ; la ligne sous le champ nomme la note quotidienne, mise en évidence quand ce n'est pas le jour affiché. Si vous quittez **Aujourd'hui** avec du texte dans la ligne, Plainva demande d'abord, comme le dialogue de saisie. En dessous se trouve la **Note quotidienne** avec **Ouvrir** ou **Créer**. Dans un panneau étroit, les deux colonnes se placent l'une sous l'autre. Une section qui n'a rien pour ce jour le dit au lieu de disparaître.

La case devant une tâche la coche ; un clic sur la tâche l'ouvre, une case à cocher à sa ligne. Un clic droit — ou Maj+F10 sur une ligne — ouvre le menu de la ligne : pour une tâche **Ouvrir**, **Terminées**, **Modifier l'échéance**, **Définir la priorité** et, pour une case à cocher, **Définir l'état** (déplacer dans la base de données, la répétition et bloquer du temps sont proposés par la vue des tâches) ; pour une note modifiée **Ouvrir**, **Ouvrir dans un nouvel onglet**, **Ouvrir dans la vue scindée (droite)** et **Supprimer** ; pour une entrée de journal le même menu que dans le journal. Un rendez-vous ouvre le calendrier à son jour avec son aperçu. Avec un compte de calendrier, **+** près de **Rendez-vous** (**Nouvel événement**) ouvre le calendrier avec un nouveau rendez-vous ce jour-là à 09:00, que vous y enregistrez.

## Comment une entrée est enregistrée

```markdown
## Journal

- 09:12 Appelé l'atelier #client
- [ ] 10:30 Commander la pièce de rechange
- 14:05 Le routeur est au sous-sol
  La clé est chez Mme Berger.
```

- Les entrées sont ajoutées à la fin de la section, si bien que le fichier se lit chronologiquement ; la vue affiche la plus récente en haut.
- Le titre est **Journal** par défaut et peut être changé par vault sous **Paramètres → Vault → Notes quotidiennes et journal** (**Titre du journal** ; sur le téléphone sous **Paramètres → Notes quotidiennes et journal**). Son niveau n'a pas d'importance. Si le titre manque, Plainva ajoute `## Journal` à la fin de la note. Changer le réglage ne renomme pas les titres existants.
- **La journée se termine à** (au même endroit dans les réglages) décale la fin de la journée : réglée sur **04:00**, tout ce que vous écrivez entre minuit et quatre heures appartient encore au jour précédent — l'entrée va dans la note quotidienne d'hier et garde son heure réelle (`- 01:30 …`). Le titre du jour dans le journal indique alors **jusqu'à 04:00**. La limite s'applique à la note quotidienne et au journal, **pas** au calendrier ni à l'échéance des tâches : un rendez-vous à 01:30 le mercredi reste le mercredi. La valeur par défaut est **Minuit** ; le réglage appartient au vault et vaut sur tous les appareils.
- **Humeur** : quand le réglage **Humeur : propriété de la note quotidienne** (au même endroit) porte un nom — `humeur`, par exemple —, le titre du jour dans le journal affiche cinq points et vous évaluez la journée d'un appui. La note quotidienne garde alors `humeur: 4` ; appuyer sur la valeur actuelle l'efface. La même propriété peut être une colonne de type **Évaluation** dans une base et y être triée. Laissez vide et ce vault n'évalue aucune journée.
- **Note vocale** : l'icône du microphone dans le champ de saisie enregistre. Pendant l'enregistrement vous voyez le temps écoulé et avez deux sorties : **Supprimer** jette la prise, **Joindre** l'écrit dans le dossier des pièces jointes et l'ajoute à l'entrée. Le nom du fichier porte la date et l'heure (`Note vocale 2026-09-22 1430.m4a`). Plainva demande l'accès au microphone au **premier** appui, jamais au démarrage, et n'enregistre rien tant que vous ne lancez pas vous-même une prise ; l'enregistrement reste dans votre vault et ne part nulle part. La prise est un fichier `.m4a` (AAC) partout où l'appareil peut l'enregistrer — le format que lisent les applications de transcription et les messageries ; là où le système ne propose pas d'enregistrement AAC, c'est un fichier `.webm`, que Plainva et Obsidian lisent tout autant.
- **Lieu** : désactivé par défaut. Activez **Autoriser l'ajout d'un lieu aux entrées du journal** (**Paramètres → Éditeur et notes → Journal**) et le champ de saisie gagne un second bouton ; un appui ajoute vos coordonnées à l'entrée sur sa propre ligne : `📍 52.5200, 13.4050`. Quatre décimales font environ onze mètres — assez pour le bâtiment, pas pour la pièce. Vous pouvez écrire le nom du lieu vous-même ou supprimer la ligne ; Plainva ne le demande à aucun service en ligne. **Rien n'est enregistré en silence** : pas d'historique, pas de carte, pas de suivi en arrière-plan — seulement cette position au moment où vous appuyez. Le système demande l'autorisation au premier appui. Sur le téléphone le bouton est toujours là ; sur un ordinateur, seulement là où le système donne une position à l'application.
- Plainva lit aussi `- 14:05:30 Texte` (avec les secondes) et les entrées avec une case à cocher, et il poursuit la liste de la façon dont votre note l'écrit (`-`, `*` ou `+`, avec ou sans lignes vides entre les entrées). Les lignes existantes ne sont jamais reformatées.
- Une modification qui ne peut pas être placée en toute sécurité — par exemple parce qu'un bloc de code de la section n'a jamais été refermé — est refusée avec un message, et le champ garde votre texte.

Le format exact se trouve dans la [Référence du format de fichier](File_Format_Reference.md).

## Deux appareils en même temps

Si deux appareils ajoutent des entrées à la même note quotidienne avant de s'être synchronisés, ce **n'est pas un conflit** : Plainva fusionne les entrées par heure et conserve chaque ligne des deux appareils. Cela vaut aussi quand les deux appareils ont créé la note du jour indépendamment l'un de l'autre. Tout autre changement simultané apporté à la note est traité avec autant de précaution qu'avant (voir [Compatibilité de synchronisation](Sync_Compatibility.md)).

## Capture rapide globale (bureau, optionnel)

Sous **Paramètres → Démarrage et comportement → Capture rapide globale**, vous pouvez activer **Capturer de partout avec un raccourci à l'échelle du système**. Le raccourci — `Ctrl+Alt+J` par défaut (`Cmd+Option+J` sur macOS) — ouvre alors une petite fenêtre avec le champ de saisie, même quand une autre application est au premier plan, tant que Plainva fonctionne (aussi depuis la zone de notification). `Entrée` écrit l'entrée dans la note quotidienne d'aujourd'hui du vault ouvert dans Plainva et ferme la fenêtre ; `Esc` annule.

- **Modifier** enregistre un nouveau raccourci : appuyez sur la combinaison voulue, avec `Ctrl`, `Alt` ou la touche Windows/Commande. **Rétablir la valeur par défaut** ramène le raccourci par défaut.
- Si une autre application utilise déjà le raccourci, ou si le système ne l'accepte pas, Plainva le signale sous l'interrupteur au lieu de laisser un raccourci qui ne fait rien.
- Sous **Wayland** (Linux), le système ne donne aux applications aucun raccourci à l'échelle du système ; Plainva le signale et n'enregistre rien. L'entrée de la zone de notification et `Ctrl+Shift+J` mènent au même champ.
- Le raccourci appartient à l'appareil et ne fait pas partie du profil des paramètres.
