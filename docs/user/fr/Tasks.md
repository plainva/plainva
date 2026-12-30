# Tâches

Dernière mise à jour : 2026-12-30

La vue Tâches réunit en un seul endroit chaque case à cocher de votre vault : tous les éléments de liste `- [ ]` et `- [x]` de toutes vos notes, regroupés par la note où ils se trouvent. C'est la vue « qu'est-ce qu'il me reste à faire ? » sur du Markdown pur — aucun plugin, aucun fichier spécial.

Une ligne de case à cocher dans le Frontmatter, en haut d'une note, fait partie de ses **Propriétés** et n'est pas une tâche : elle n'apparaît pas dans la liste.

## Pourquoi une vue séparée (et pas une `.base`)

Une [base de données (`.base`)](Databases_Base.md) fonctionne sur des notes entières — une ligne par note. Une case à cocher n'est qu'une seule *ligne* à l'intérieur d'une note, et une note peut en contenir plusieurs, donc une `.base` ne peut pas les lister. La vue Tâches est basée sur les lignes : elle lit directement les lignes de tâches, si bien qu'une seule note de projet avec dix sous-tâches en affiche bien dix.

## Ouvrir la vue Tâches

- Cliquez sur l'**icône de liste de tâches** dans la barre d'actions tout à gauche, ou
- ouvrez la **palette de commandes** (`Ctrl/Cmd+P`) et exécutez **Ouvrir les tâches**.

Elle s'ouvre comme un onglet, comme n'importe quelle note.

## Sur le téléphone

La vue Tâches existe aussi sur mobile. Vous l'ouvrez via **Rubriques** dans la barre de navigation (ou en appuyant longuement sur la barre), et vous pouvez la placer dans la barre de navigation elle-même (**Paramètres** → **Barre de navigation**).

Elle affiche les deux mêmes sections qu'au bureau : la **Base de tâches** en haut, la liste de cases à cocher **Depuis les notes** en dessous, avec les filtres **Ouvertes**/**Terminées**/**Toutes** et la recherche en texte libre. Cocher, **Changer le statut**, déplacer une case à cocher **vers la base de données**, **+ Nouvelle tâche**, **Bloquer du temps** et la **Répétition** fonctionnent comme décrit ci-dessus et écrivent les mêmes fichiers : la même note avec son frontmatter, le même `[[lien wiki]]` dans la ligne d'origine, la même règle sous `plainva.repeat`.

Quelle base de données votre vault utilise comme base de tâches se règle sur le téléphone, sous **Paramètres** → **Notes et rangement**. Le réglage voyage via la [synchronisation des paramètres](Sync_Setup.md), vous ne le choisissez donc qu'une seule fois, sur l'appareil de votre choix.

Les quatre filtres de la barre de bureau apparaissent sur le téléphone sous forme de puces au-dessus de la liste : **Dossier**, **Étiquette**, **Avec échéance** et **Afficher les masqués**. Des puces plutôt que des menus déroulants, car une barre de filtres au-dessus d'une liste déjà étroite coûte plus de place qu'elle n'en fait gagner — un appui ouvre le choix, un second l'efface à nouveau.

## Lire la liste

Les tâches sont regroupées par note ; le titre de la note est un en-tête sur lequel vous pouvez cliquer pour ouvrir la note. Chaque tâche affiche sa case à cocher et son texte, barré une fois qu'elle est terminée. Une **date d'échéance** écrite sous la forme `📅 2026-08-01` dans la ligne de tâche apparaît comme un petit badge.

Un lien dans le texte d'une tâche s'affiche comme son texte : `[[Alexander Gaas|Alex]]` affiche **Alex**, `[[Personnes/Anna]]` affiche **Anna**, avec l'aspect d'un lien. Un clic ou un appui sur le lien ouvre cette note ; un clic sur le reste de la ligne ouvre la tâche. Cela vaut pour chaque liste de tâches, sur le bureau comme sur le téléphone. Un lien vers une note qui n'existe pas encore a l'aspect qu'il a dans l'éditeur — atténué et en pointillés —, et un clic dessus crée la note.

## Filtrer

La barre en haut restreint la liste :

- **Ouvertes / Terminées / Toutes** — selon l'état de la case à cocher (commence sur **Ouvertes**). Ce filtre appartient à la liste **Toutes** ; les listes du planificateur **Aujourd'hui**, **À venir**, **Boîte de réception** et **Terminées** répondent à cette question par elles-mêmes.
- **Filtrer les tâches…** — texte libre ; correspond au texte de la tâche.
- **Tous les dossiers** — uniquement les tâches du dossier choisi (et de ses sous-dossiers).
- **Toutes les étiquettes** — uniquement les tâches portant un `#tag` en ligne choisi.
- **Avec échéance** — uniquement les tâches ayant une date `📅`.

Les étiquettes et les dates d'échéance sont lues directement dans la ligne de tâche — par exemple `- [ ] Payer la facture #finance 📅 2026-08-01`.

## Cocher des tâches

Cliquez sur la **case à cocher** d'une tâche pour basculer entre ouverte et terminée. La modification est réécrite directement dans la note (comme une écriture de fichier normale et sûre — seul le caractère `[ ]`/`[x]` change), si bien que la note, Obsidian et toute synchronisation restent en phase. Cliquez plutôt sur le **texte** de la tâche pour ouvrir la note et sauter à cette ligne.

Si une note a changé depuis la construction de la liste, un basculement obsolète est ignoré et la liste s'actualise — utilisez le bouton **actualiser** en haut à droite pour recharger à tout moment.

## Base de tâches par défaut

Les cases à cocher permettent de noter rapidement, mais parfois une ligne devient une « vraie » tâche — avec un statut, une échéance et sa propre note. Pour cela, choisissez une **Base de tâches par défaut** dans les paramètres, sous **Notes et rangement** : une [base de données (`.base`)](Databases_Base.md) où ces tâches vivent comme leurs propres notes. **Créer une base…** en prépare une toute faite (un dossier de stockage plus une `.base` avec une **colonne de case à cocher terminé** (`fait`), une colonne de statut, une colonne d'échéance, ainsi qu'une vue tableau, une vue kanban et une vue chronologie — la chronologie place chaque tâche à son jour d'échéance) ; vous pouvez tout aussi bien choisir une base de données existante. La propriété de case à cocher fait foi de l'achèvement d'une tâche (activée/désactivée, comme chez les fournisseurs) ; la colonne de statut reste cohérente lorsque vous la cochez. Une base de données sans colonne de case à cocher revient à la convention de statut : première option = ouvert, dernière = terminé.

Une fois définie, la vue Tâches affiche deux sections : les entrées de la **Base de tâches** en haut, et **Depuis les notes** en dessous — la liste de cases à cocher habituelle. Le statut est modifiable directement dans l'aperçu : la case à cocher est la propriété de case à cocher terminé de la note et la bascule (la colonne de statut suit), et cliquer sur la puce de statut ouvre un menu avec toutes les options (**Changer le statut**). Les filtres **Ouvertes**/**Terminées**/**Toutes** s'appliquent aux deux sections, et **Ouvrir comme base** saute vers la vue complète de la base de données avec son kanban et ses filtres. **Actualiser** déclenche en plus une véritable synchronisation avec le fournisseur quand des comptes sont connectés.

## Transformer une case à cocher en tâche de base de données

Chaque ligne de case à cocher porte une icône de base de données : **Déplacer vers la base de tâches**. Un clic

- crée une nouvelle note dans le dossier de stockage de la base de données (en utilisant son modèle par défaut, s'il y en a un),
- transfère une date `📅` dans la colonne d'échéance, définit la première option de statut pour les tâches ouvertes et enregistre les `#tags` de la ligne comme tags de la note,
- relie la nouvelle note à sa note d'origine via une propriété `source`, et
- remplace la ligne de case à cocher dans la note d'origine par un lien wiki vers la nouvelle note de tâche — l'élément reste lisible là où il a été écrit, et la tâche vit désormais dans la base de données.

**Clic droit** sur l'icône pour choisir une autre base de données comme cible à la place ; sans base de tâches par défaut, le clic ouvre directement ce sélecteur. Tout reste du Markdown pur : la nouvelle tâche est une note ordinaire avec un frontmatter, et le lien dans la note d'origine est un `[[lien wiki]]` normal.

**+ Nouvelle tâche** dans l'en-tête de la section place le curseur dans le champ de saisie au-dessus des listes (voir *Planificateur, saisie rapide, priorité et états* plus bas). La tâche est créée directement dans la base de tâches — même dossier de stockage, même modèle et mêmes valeurs par défaut qu'une case à cocher promue — et une notification propose **Ouvrir**. Les cases à cocher écrites dans une note restent dans cette note — elles ne deviennent des tâches de la base de données que lorsque vous les déplacez.

## Bloquer du temps pour une tâche

Une tâche a une date d'échéance et peut porter une **heure de la journée** (`2026-09-21T14:00`) — c'est à ce moment-là que Plainva vous le rappelle. Une heure est un instant, pas une durée. Lorsque vous voulez réserver un créneau pour l'une d'elles, Plainva crée un **événement** — c'est l'objet qui possède une plage horaire, s'affiche avec ses chevauchements dans la grille et se synchronise avec votre compte d'agenda.

L'icône d'agenda sur une ligne de tâche ouvre **Bloquer du temps** : la date (préremplie avec l'échéance), le début et la **Durée** (15 min, 30 min, 1 h, 2 h ou **Personnalisée**), plus un sélecteur d'agenda si plusieurs agendas acceptent l'écriture. L'événement reprend le titre de la tâche et renvoie vers la note. Un **clic droit** sur la ligne affiche les mêmes actions que la feuille sur le téléphone : terminée/ouverte, déplacer vers la base, répétition, bloquer du temps.

Pour une tâche issue de la base de données, la note mémorise aussi le blocage dans son frontmatter (`plainva.blocks`), de sorte que le lien est visible des deux côtés. Une ligne à cocher n'a pas de note propre — seul l'événement est créé, pointant vers la note qui contient la ligne. L'icône n'apparaît que si un compte d'agenda est connecté.

## Tâches récurrentes

Une tâche qui revient régulièrement reçoit une **répétition** via l'icône de répétition dans la section **Base de tâches**. Plainva ne crée pas de **série** : cocher la tâche crée la **suivante** comme sa propre note à côté de celle qui est terminée, avec la nouvelle échéance. Ainsi, il n'y a jamais qu'une seule tâche ouverte à la fois, celle qui est terminée reste comme trace de ce qui a été fait, et il n'existe pas de série invisible dont on pourrait tout supprimer par accident — supprimez une tâche et la chaîne s'arrête.

La boîte de dialogue propose trois choses :

- **Rythme** — Quotidienne, Hebdomadaire, Mensuelle ou Annuelle, plus l'intervalle sous **Tous les** (par exemple « Tous les 3 » + « Quotidienne » = tous les trois jours).
- **Compté à partir de : L'échéance** — une cadence fixe (« tous les lundis »). Cochez tardivement une tâche en retard et Plainva saute à la prochaine échéance **à venir** au lieu de remplir la liste avec celles que vous avez manquées.
- **Compté à partir de : L'achèvement** — le rythme démarre le jour où vous la cochez (« tous les trois jours après avoir arrosé les plantes »).

**Ne pas répéter** retire à nouveau la répétition. Les tâches mensuelles ne dépassent jamais la fin d'un mois : le 31 janvier plus un mois donne le 28 ou le 29 février, pas le 3 mars.

Dans le **calendrier**, une tâche récurrente n'apparaît donc qu'**une fois**, à sa date d'échéance actuelle, avec un symbole de répétition sur la ligne. Ce n'est pas un défaut, mais le revers du générateur : il n'existe pas de série dont le calendrier pourrait tirer d'autres occurrences, et des lignes sans note derrière elles ne pourraient pas s'ouvrir. Régler la répétition sur l'**événement lié** à la place (via **Bloquer du temps**) crée une véritable série d'événements : votre fournisseur la développe et vous voyez de nombreuses occurrences — mais cela ne crée **aucune tâche**, seulement des événements.

La règle vit dans le frontmatter de la note (`plainva.repeat`) et voyage donc avec votre synchronisation — pas dans un réglage caché de l'application, ni non plus comme colonne de la base de données, car elle appartient à **cette** tâche, et non à chaque entrée de la base de données. Les tâches reflétées depuis une liste de tâches de votre fournisseur n'offrent pas la répétition : elles se répètent là-bas, et un second rythme en plus renverrait des doublons vers le fournisseur.

## Masquer des notes de la vue Tâches

Certaines notes contiennent des cases à cocher qui ne sont jamais de « vraies » tâches — les **modèles** en premier lieu. Pour les tenir à l'écart de la liste, une note peut s'exclure elle-même. La vérité reste dans le fichier : l'exclusion est un champ de frontmatter dans la note, pas un réglage caché de l'application. Elle se synchronise, est visible dans Obsidian et peut être vérifiée avec n'importe quel éditeur de texte :

```yaml
---
plainva:
  tasks: false
---
```

Vous n'avez pas besoin d'écrire ce champ à la main :

- **Masquer des tâches** — une icône en forme d'œil se trouve à droite de la ligne d'en-tête de chaque note ; un clic écrit le marqueur dans cette note et la masque.
- **Afficher les masqués** — cette option dans la barre de filtres fait réapparaître les notes masquées (estompées), chacune avec une icône **Réafficher dans les tâches** qui retire le marqueur.
- **Masquer les modèles** — si votre dossier de modèles contient des notes avec des cases à cocher, un bouton **Masquer les modèles** apparaît en haut à droite et appose le marqueur sur toutes en une fois.
- **Notes avec des clés d'un modèle** — une note créée à partir d'un modèle jusqu'à la version 0.8.5 a pu reprendre les clés propres au modèle (`plainva.tasks: false`, `plainva.templateFor`) ; ses tâches manquent alors ici. Lorsque de telles notes existent hors du dossier des modèles, un avis les liste, chacune avec une case : **Retirer les clés…** retire les deux clés des notes cochées, rien d'autre n'y change. Décochez une note que vous avez masquée exprès ; **Masquer** range l'avis jusqu'à ce qu'une autre note s'ajoute.

Les modèles nouvellement créés portent le marqueur automatiquement. Quand vous créez une note **à partir** d'un modèle, il est retiré à nouveau — la nouvelle note est du contenu réel et affiche normalement ses tâches.

## Rappels pour les cases à cocher

Une case à cocher vous rappelle sa tâche quand sa date d'échéance porte une heure : écrivez l'heure juste après la date, au format `HH:MM` sur 24 heures (`00:00` compte comme sans heure). Le sélecteur de date l'écrit aussi pour vous : activez **Heure** et choisissez-la.

```markdown
- [ ] Appeler Bob 📅 2026-11-02 14:30
```

Activez-le dans **Paramètres → Calendrier → Rappels** avec **Cases à cocher avec une heure** — par vault et sur cet appareil, désactivé jusqu'à ce que vous l'activiez. Le rappel arrive à cette heure, moins l'avance réglée sous **Avance pour les tâches avec une heure**. Sur le téléphone, il propose **Cocher**, **Dans 1 heure** et **Demain matin**, comme le rappel d'une tâche de la base de tâches ; sur l'ordinateur, la notification à côté propose **Ouvrir la tâche**. Dans les deux cas, vous arrivez dans la note à la ligne de la tâche, même après que la note a été renommée ou déplacée.

Une case que vous cochez, supprimez ou à laquelle vous donnez une autre heure est replanifiée en quelques secondes. Une case avec une date mais sans heure ne rappelle rien, et les notes avec `plainva.tasks: false` restent à l'écart. Plainva n'écrit rien dans la note pour un rappel. Obsidian ne connaît pas d'heure : il ne lit plus une date `📅` suivie d'une heure.

## Compatibilité Obsidian

Les tâches sont des cases à cocher GFM (GitHub-Flavored Markdown) ordinaires. Plainva n'ajoute jamais de syntaxe spéciale : les mêmes lignes `- [ ]` se rendent comme des cases à cocher dans Obsidian et se lisent proprement dans n'importe quel éditeur. Les conventions `📅 date` et `#tag` correspondent au style courant d'Obsidian-Tasks, mais ce ne sont que du texte dans votre note.

## Requêtes Tasks depuis Obsidian

Une note venue d'Obsidian peut contenir un bloc de code `tasks` avec une requête. Plainva le dessine sous forme de liste de tâches — dans l'aperçu en direct et en mode lecture, sur le bureau comme sur le téléphone, y compris à l'intérieur d'une citation ou d'un callout :

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

La requête reste dans la note exactement comme vous l'avez écrite ; Plainva n'écrit jamais dans le bloc. Le mode source affiche toujours le texte brut.

### Travailler avec la liste

- Cochez la case d'une tâche : Plainva écrit la ligne de la tâche dans sa propre note — avec la date d'achèvement et la récurrence, comme dans la vue Tâches.
- Cliquez ou touchez une ligne : la note s'ouvre à la ligne de la tâche.
- Clic droit sur une ligne sur le bureau, ou appui long sur le téléphone, pour ouvrir le menu de la ligne : **Terminées**/**Ouvertes**, **Modifier l'échéance**, **Définir la priorité**, **Définir l'état**.
- Dans une note intégrée (`![[…]]`), la liste est en lecture seule : ni case à cocher, ni menu.
- Quand le curseur se trouve dans le bloc, l'éditeur affiche la requête sous forme de texte. **Modifier la requête** place le curseur dans la requête ; sur le téléphone, la note passe d'abord en modification.

Le pied du bloc affiche le nombre de tâches (« 12 tâches »), l'interrupteur **Explication** et **Modifier la requête**. **Explication** montre comment Plainva a lu chaque ligne de la requête, avec les dates sous forme de jours réels. Un grand résultat n'est pas tronqué en silence : Plainva affiche les 100 premières lignes, puis **Tout afficher (n)**.

### Ce que Plainva comprend

Plainva lit ces lignes du langage de requête de Tasks :

| Sujet | Lignes |
|---|---|
| États | `done`, `not done`, `status.type is …` |
| Dates | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, chacune avec `on`, `before`, `after`, `on or before`, `on or after` ou `in` ; comme jours : `2026-11-04`, `today`, `tomorrow`, `yesterday`, jours de la semaine, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — les semaines vont du lundi au dimanche, comme dans Tasks |
| Date présente ou non | `has due date`, `no scheduled date`, `due date is invalid` |
| Récurrence | `is recurring`, `recurrence includes …` |
| Priorité | `priority is high`, `priority is above none` — six niveaux, du plus haut au plus bas |
| Texte et emplacement | `description`, `path`, `filename`, `folder`, `root` et `heading`, chacun avec `includes` ou `does not include` |
| Étiquettes | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Sous-éléments | `exclude sub-items` |
| Combinaison | `AND`, `OR`, `NOT`, `XOR`, avec `( )`, `[ ]`, `{ }` ou `" "` autour des parties |
| Tri | `sort by …` avec toutes les clés sauf `random`, `status.name` et `id`, au besoin avec `reverse` ; après vos propres lignes, l'ordre par défaut d'Obsidian, urgence comprise |
| Regroupement | `group by …`, jusqu'à trois niveaux |
| Affichage et quantité | `show tree`, `hide backlink`, `hide task count` et similaires, `limit 20`, `limit groups 5`, `explain` |
| Commentaires et espaces réservés | lignes commençant par `#` ; espaces réservés comme `{{query.file.path}}`, qui renvoient à la note où se trouve la requête |

### Lignes que Plainva ne peut pas suivre

Chaque ligne d'une requête relève de l'un de ces trois cas :

- Une ligne qu'Obsidian connaît et que Plainva ne connaît pas encore — par exemple du code (`filter by function` ; Plainva n'exécute jamais de code issu des notes), des expressions régulières (`regex matches`), des dépendances (`is blocked`), des préréglages ou d'autres formulations de date. Une indication au-dessus de la liste nomme la ligne et la raison ; la ligne est ignorée, si bien que la liste peut afficher plus de tâches que dans Obsidian — ou dans un autre ordre, pour les lignes `sort by` et `group by`.
- Une ligne de mise en page sans équivalent dans Plainva (`hide edit button`, `short mode`, …) est acceptée sans bruit.
- Une ligne qu'Obsidian rejette lui aussi (faute de frappe, parenthèses mélangées, date impossible) affiche une erreur avec la ligne et la raison, et aucune liste.

### Différences avec Obsidian

- « Aujourd'hui » est le jour du calendrier.
- Les notes avec `plainva.tasks: false` comptent ici ; Obsidian ne connaît pas cette propriété.
- Un filtre global et une requête globale définis dans Obsidian sont nommés dans l'**Explication**, mais pas appliqués.
- Les caractères d'état personnalisés (`[>]`, `[!]`, …) ne sont pas des tâches dans Plainva.

Les blocs Dataview restent du texte brut.

## Voir aussi

- [Notes & Markdown](Notes_and_Markdown.md) — écrire des listes de tâches dans l'éditeur
- [Recherche](Search.md) — recherche en texte intégral dans tout le vault
- [Bases de données (.base)](Databases_Base.md) — bases de données au niveau des notes

## Terminer depuis la vue d’ensemble

Cocher une tâche dans la vue d’ensemble écrit la case dans la note source et actualise cette note dans l’index de recherche avant de relire la liste. La tâche quitte donc immédiatement **Ouvert** sans réapparaître depuis un ancien index.

<!-- accounts-tasks-2026-09-11 -->
## Séparer les tâches de même titre

Les tâches du fournisseur sont associées selon leur identité. Les occurrences distinctes ont leurs propres fichiers. Les faux conflits existants peuvent être conservés comme tâches séparées.

Ces fichiers correspondent à des tâches différentes. Des tâches récurrentes de même titre peuvent être des occurrences distinctes. Les deux contenus sont conservés séparément.

**Conserver comme tâches séparées** — Ce fichier reste inchangé : Fichier actuel  La copie en conflit est conservée dans un fichier séparé : copie de conflit

<!-- task-names-2026-09-24 -->
## Comment les tâches du fournisseur sont nommées

Une tâche que Plainva reflète depuis une liste de tâches de votre fournisseur porte le nom de son titre : « Appeler le dentiste » devient `Appeler le dentiste.md` dans le dossier de votre base de tâches. Si le nom est déjà pris — par une note à vous ou par une deuxième tâche du même titre —, la nouvelle tâche reçoit le numéro libre suivant, comme toute autre note : `Courses 2.md`, `Courses 3.md`.

Ce n'est pas le nom qui dit quelle tâche se trouve dans quel fichier, mais le marqueur du frontmatter (`plainva.pim`, voir la [Référence du format de fichier](File_Format_Reference.md)). Plainva ne reprend donc un nom existant que si le fichier contient la même tâche, et crée les nouvelles tâches dans le même ordre sur chaque appareil : deux appareils attribuent ainsi les mêmes numéros. Si le titre change chez le fournisseur, Plainva met à jour le titre de la note sans renommer le fichier : les liens vers la note restent valides. Vous pouvez la renommer ou la déplacer vous-même à tout moment ; le marqueur conserve le lien.

**Nettoyer les noms avec identifiant.** Entre le 12 et le 24 septembre 2026, Plainva ajoutait un identifiant au nom des nouvelles notes de tâche (`Appeler le dentiste — 3f9a1c0b7d2e4a61.md`). Si votre vault contient encore de tels noms, la vue des tâches — sur l'ordinateur comme sur le téléphone — affiche une fois un avis avec la liste ancien → nouveau et le nombre de liens mis à jour avec elles. **Nettoyer les noms…** redemande confirmation, puis renomme les notes d'après leur titre, en numérotant celles de même titre comme ci-dessus ; les liens vers elles sont mis à jour. **Masquer** met l'avis de côté jusqu'à ce que d'autres noms de ce type apparaissent. Plainva ne reconnaît que les noms qu'il a attribués lui-même : l'identifiant doit correspondre au marqueur du même fichier. Rien n'est jamais renommé de lui-même. Vos autres appareils reçoivent les changements de nom comme un déplacement dès qu'ils ont la même version ; une version plus ancienne y voit à la place des notes supprimées et de nouvelles notes, et soit demande s'il faut les supprimer, soit garde l'ancien nom à côté du nouveau — mettez de préférence ces appareils à jour avant. Sur l'ordinateur, l'avis apparaît dans la fenêtre principale.

<!-- task-lists-silent-2026-11-16 -->
## Quand les tâches du fournisseur n’apparaissent pas

Les tâches d’une liste de tâches de votre fournisseur deviennent des notes de votre **Base de tâches par défaut**. S’il n’y en a pas, une ligne discrète le dit une seule fois — au-dessus de la vue des tâches et sur la page du compte sous **Listes de tâches**, sur le bureau et sur le téléphone — avec **Créer une base…**, qui en crée une et la définit ; les listes arrivent alors à la synchronisation suivante. **Masquer** retire la ligne pour ce vault sur cet appareil ; elle ne revient que si une base de tâches est définie puis retirée plus tard. Pendant la première synchronisation d’un appareil, rien n’apparaît : la base ou le réglage n’est peut-être simplement pas encore arrivé. Une vraie erreur apparaît en revanche comme avertissement, avec **Réessayer** : la base de tâches ne peut pas être lue ou n’indique aucun dossier pour les nouvelles notes, la note d’une nouvelle tâche n’a pas pu être créée, ou, sur le téléphone, l’index du vault n’est pas ouvert. L’avertissement disparaît dès que les tâches passent.

<!-- tasks-jex-2026-09-14 -->
## Métadonnées Tasks et répétition

Sur ordinateur, mobile et en aperçu direct : ➕ création, ✅ fin, 📅 échéance (aussi 📆 ou 🗓), ⏳ planification (aussi ⌛), 🛫 début, 🆔 ID et 🔁 répétition. Les dates utilisent YYYY-MM-DD. Les ID existants suivent les déplacements de lignes ; les données inconnues restent dans le Markdown. Comme le plugin Tasks, Plainva ne compte 📆, 🗓 et ⌛ que parmi les champs en fin de ligne ; au milieu du texte, ils restent du texte. Si la suppression d'une échéance faisait d'une seconde date d'échéance la nouvelle échéance, Plainva laisse la ligne telle quelle et vous le signale.

Seules les règles anglaises `every [N] day/week/month/year[s] [when done]` (N : 1–999) sont automatiques. La fin avance d’une période, même encore en retard ; `when done` part du jour de fin. Les écarts entre dates sont conservés et les fins de mois limitées. Sans date, la suite reste sans date. Règles complexes, dépendances, ID de bloc ou en double, dates invalides, contenu indenté, répétition native et tâches de fournisseur désactivent cette génération.

Cocher ajoute la date de fin aux tâches avec métadonnées. Une répétition prise en charge ajoute si nécessaire un ID et donne à la suite un ID `pv-…`. Tout forme une seule modification Markdown, annulable dans l’éditeur. Rouvrir puis recocher conserve la suite existante et ses modifications.

Les tâches natives de base de données sautent toujours les périodes manquées. Un plan de destination enregistré empêche les doublons. Si la suite n’est pas confirmée, vérifiez le dossier ; rouvrir et recocher peut reprendre après une erreur d’écriture. Si la source a changé, aucune copie différente n’est produite : vérifiez les notes et créez la suite manuellement si nécessaire. Une suite confirmée puis supprimée n’est pas recréée.

## Retrouver les filtres des tâches

Le statut, le texte recherché, le dossier, l’étiquette, les tâches avec échéance et l’affichage des tâches masquées sont mémorisés par vault sur cet appareil, même après ouverture d’une note ou redémarrage. « Réinitialiser les filtres » revient aux tâches ouvertes sans autre filtre. Les dossiers et étiquettes indisponibles restent visibles et peuvent être retirés dans leur sélecteur. Oublier le vault efface cet état. La base de tâches par défaut reste le réglage du vault ; les filtres ne sont pas synchronisés.

<!-- planner-capture-2026-09-20 -->
## Planificateur, saisie rapide, priorité et états

La vue Tâches s'ouvre sur **Aujourd'hui**. Les listes — une barre à gauche sur le bureau, un segment au-dessus de la liste sur le téléphone — sont **Aujourd'hui** (ce qui est dû aujourd'hui, avec **En retard** en haut), **À venir** (les 14 prochains jours, par jour), **Boîte de réception** (tâches ouvertes sans date), **Toutes** (les deux sections décrites ci-dessus, avec le filtre **Ouvertes**/**Terminées**/**Toutes**) et **Terminées**. Chaque liste puise dans les deux sources, la base de tâches et les cases à cocher de vos notes, triées par priorité, puis par heure, puis par titre. Les autres filtres s'appliquent à chaque liste, et la liste choisie est mémorisée par vault. Sur le bureau, la barre liste aussi les tags les plus fréquents comme filtres en un clic ; sur le téléphone, l'écran **Aujourd'hui** mène à l'**Aujourd'hui** du planificateur.

Au-dessus des listes se trouve le champ de saisie ; sur le téléphone, **+ Nouvelle tâche** et le bouton **＋** l'ouvrent sous forme de feuille. Tapez une ligne — `Envoyer offre demain 14h !!! #client chaque semaine` — et appuyez sur Entrée : Plainva crée la tâche dans la base de tâches. Il comprend aujourd'hui, demain, après-demain, les jours de la semaine, « dans 3 jours », « la semaine prochaine », les dates en chiffres, une heure (`14:30`, `14h`), un rythme (quotidien, hebdomadaire, mensuel, annuel, « chaque lundi », « toutes les 2 semaines »), `!`, `!!` et `!!!` pour une priorité basse, moyenne et haute, et `#tags` — les mots dans la langue de l'application, les chiffres et les signes dans n'importe quelle langue. Tout ce qui est reconnu est marqué dans le champ et listé en dessous sous la forme d'un bloc amovible **avant** que quoi que ce soit ne soit enregistré ; retirez un bloc et ses mots recomptent simplement comme titre. Sur le téléphone, des boutons rapides écrivent les mêmes mots pour vous. Si la base de tâches désigne une liste d'un fournisseur, une puce décide si la tâche y est créée aussi. Sans base de tâches, la tâche devient une case à cocher dans la note quotidienne d'aujourd'hui, comme Siri et Raccourcis la créent — par exemple `- [ ] 10:15 Envoyer offre 📅 2026-11-06 14:00`, ses tags, sa priorité et son rythme écrits avec les marques qu'Obsidian connaît ; le champ l'indique et propose **Créer une base de tâches**.

**Définir la priorité** dans le menu d'une ligne (clic droit sur le bureau, appui long sur le téléphone) propose **haute**, **moyenne**, **basse** et **aucune** ; un drapeau devant le titre l'indique. Dans la base de tâches, la priorité est une colonne à sélection : une base créée maintenant l'a déjà, une plus ancienne l'obtient la première fois que vous définissez une priorité — jamais par simple ouverture. Une case à cocher porte la marque de priorité d'Obsidian sur sa ligne : Plainva lit 🔺 et ⏫ comme haute, 🔼 comme moyenne, 🔽 et ⏬ comme basse, et écrit ⏫, 🔼 ou 🔽.

`- [/]` (**En cours**) et `- [-]` (**Annulée**) sont aussi des tâches. Elles reçoivent leur propre case dans l'éditeur, en mode lecture et dans chaque liste ; en cours compte comme ouverte, annulée comme fermée. Un clic continue de basculer seulement entre ouverte et terminée — il termine une tâche en cours et rouvre une tâche annulée. **Définir l'état** dans le menu de la ligne fixe les deux états ; Plainva ne les écrit jamais de lui-même.

**La date d'une tâche est le moyen de la modifier.** Appuyez sur la date d'une tâche (à l'intérieur d'un jour, sur son heure) et le sélecteur de date s'ouvre — sous la date sur le bureau, en feuille sur le téléphone. **Modifier l'échéance** dans le menu de la ligne ouvre le même sélecteur ; c'est aussi ainsi qu'une tâche sans date en reçoit une. Sur le téléphone, **Nouvelle tâche** et la cellule de date d'une base de données choisissent leur jour dans le même calendrier, et non dans la molette de dates du système. Une case à cocher dans une note — dans l'éditeur, la vue de lecture et le journal — est dimensionnée pour le doigt sur le téléphone. Une entrée de la base de données des tâches garde son heure, une case à cocher reçoit ou change sa date `📅`. À côté du titre **En retard**, **Tout à aujourd'hui** reporte d'un coup toutes les tâches en retard à aujourd'hui. Les deux sont confirmés par un message qui propose **Annuler**. Dans le champ de saisie, `[[` propose des notes et `#` des tags, comme dans l'éditeur : `Entrée` ou `Tab` prend la proposition surlignée, `Esc` ferme la liste.

**Choix rapides et heure.** Au-dessus du calendrier, le sélecteur propose **Aujourd'hui**, **Demain**, **Ce week-end**, **La semaine prochaine** et **Pas de date**, chacun avec son jour de la semaine. Ce week-end est le samedi qui vient — aujourd'hui, si l'on est samedi ou dimanche ; la semaine prochaine est le premier jour de la semaine suivante, selon **Début de la semaine**. En bas, **Heure** a un interrupteur : désactivé, la tâche est due toute la journée ; activé, vous choisissez l'heure à côté. Un choix rapide ou un jour conserve une heure déjà définie ; pour ne changer que l'heure, appuyez sur **Terminé**. Une entrée de la base de tâches enregistre l'heure dans sa valeur d'échéance (`2026-10-26T10:00`). Une case à cocher dans une note reçoit l'heure juste après sa date — `📅 2026-11-06 14:30`, l'écriture décrite dans *Rappels pour les cases à cocher* ; en désactivant l'interrupteur, l'heure disparaît à nouveau, et rien d'autre ne change sur la ligne. Obsidian lit une telle heure comme une partie de la description. Si **Cases à cocher avec une heure** est désactivé pour le vault, le sélecteur affiche cet interrupteur sous l'heure — le même réglage que dans les rappels. Si la colonne d'échéance de la base n'affiche que des jours, Plainva propose une fois **Passer à date et heure**.

D'autres façons d'y entrer : **Nouvelle tâche** dans le menu de la zone de notification sur le bureau (quand Plainva continue de tourner en arrière-plan), sur Android le raccourci du lanceur **Nouvelle tâche** (appui long sur l'icône de l'application), et sur le téléphone **Créer comme tâche** quand vous partagez quelque chose vers Plainva — le texte et les pièces jointes finissent dans la note de la tâche. La façon dont une tâche avec une heure vous le rappelle est décrite dans [Calendrier et tâches externes](Calendar_and_Tasks.md). Sur un iPhone ou un iPad, Siri et Raccourcis prennent aussi une tâche (**Ajouter une tâche**) ; Plainva la crée à sa prochaine ouverture — voir [L'application mobile](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Cocher depuis un widget

La case du widget **Aujourd’hui** enregistre une demande : la coche apparaît aussitôt, la note change à la prochaine ouverture de Plainva, et c’est alors que la récurrence et la synchronisation ont lieu. Jusque-là, la ligne indique **appliqué à l’ouverture de Plainva**. Une tâche terminée, supprimée ou déplacée entre-temps est laissée telle quelle. Sur iPhone, cela demande iOS 17 ; en dessous, un appui sur la ligne ouvre la tâche. Détails : [L’application mobile](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Sous-tâches, puces et ce qui est terminé aujourd'hui

**Sous-tâches.** Une case à cocher en retrait sous une autre est sa sous-tâche, comme `show tree` dans les blocs `tasks` d'Obsidian. Dans les listes **Aujourd'hui**, **À venir**, **Boîte de réception** et **Terminées**, une tâche porte ses sous-tâches en retrait sous elle — ouvertes et terminées, ces dernières barrées — et une flèche en bout de ligne les replie. Une sous-tâche ayant sa propre date figure aussi à son propre jour ; une sous-tâche sans date est listée sous sa tâche et non seule dans la **Boîte de réception**. La liste **Toutes** garde chaque case à cocher dans l'ordre de sa note. Une tâche avec des sous-tâches indique combien de ses sous-tâches directes sont terminées — **1 sur 3 terminées** —, même quand **Sous-tâches** est désactivé. Sur le téléphone, la liste choisie porte son nombre, comme **Aujourd'hui** le fait toujours.

**Puces.** Les puces simples en retrait sous une tâche — questions, remarques — s'affichent sous son titre comme un aperçu de deux lignes au plus ; la note garde le reste.

Les deux sont activées tant que vous ne les désactivez pas : **Sous-tâches** et **Puces** se trouvent avec les autres filtres (cases à cocher sur le bureau, rangée de filtres sur le téléphone) et sont mémorisées avec eux.

**Terminées aujourd'hui.** Sous **Aujourd'hui**, une ligne repliée **Terminées (n)** rassemble ce qui a été coché aujourd'hui — une case à cocher selon sa date d'achèvement `✅` (que Plainva écrit à chaque coche), une entrée de la base de tâches selon le jour où sa note a été modifiée pour la dernière fois, car une base n'a pas de date d'achèvement propre. Une case terminée sans date n'est pas comptée : rien n'indique quand elle a été terminée. Le pli est fermé tant que vous ne l'ouvrez pas ; l'appareil mémorise votre choix. L'écran **Aujourd'hui** ne montre pas ce qui est terminé : une tâche cochée là quitte la liste **Sans heure** et se trouve ensuite dans ce pli.

**La case sur le téléphone.** Dans l'éditeur, en mode lecture, dans la zone Tâches et sous **Aujourd'hui**, le téléphone dessine chaque case de tâche de la même façon : grande et arrondie, remplie d'une coche quand elle est terminée, à moitié remplie pour **En cours**, barrée pour **Annulée**. Le bureau garde ses cases plus petites, conçues pour la souris.
