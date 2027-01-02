# Notes & Markdown

Dernière mise à jour : 2027-01-02

Chaque note dans Plainva est un fichier Markdown ordinaire (`.md`). Cette page explique comment écrire confortablement et ce qui se retrouve réellement dans le fichier — car c'est exactement ce qui rend vos notes portables : n'importe quel éditeur de texte, Obsidian ou un diff git peut les lire.

## Le principe fondamental : tout est texte

Tout ce que vous voyez dans Plainva — texte mis en forme, tableaux, propriétés, icônes — est stocké comme du texte ouvert :

```markdown
---
type: Note
tags: [projet]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Mon projet

Une pensée en **gras** avec un lien vers [[Autre note]].

- [ ] Première tâche
```

Le bloc entre les lignes `---` est le **frontmatter** (YAML) : c'est là que résident les propriétés de la note. En dessous vient le texte Markdown normal. La présentation propre à Plainva (icône, couleur d'en-tête) est regroupée sous la seule clé `plainva:` — les autres programmes l'ignorent simplement.

## Écrire en aperçu en direct

L'**aperçu en direct** est le mode par défaut : le Markdown se rend au fur et à mesure que vous tapez tout en restant modifiable à tout moment.

### Le menu slash

Tapez `/` pour ouvrir le menu d’insertion : en début de ligne, après une espace, une parenthèse, un signe de ponctuation ou un emoji ; un `/` juste après une lettre ou un chiffre, comme dans `et/ou`, reste une barre oblique. Le bouton ＋ du téléphone et Ctrl+Espace ouvrent le menu partout. Il est organisé en sections :

- **Blocs de base** — Texte, Titre 1–6, Liste à puces, Liste numérotée, Liste de tâches, Citation, Bloc de code, Tableau, Séparateur, **Date**, **Heure**, **Date et heure**, **Formule (LaTeX)**, **Diagramme Mermaid**
- **Mise en forme** — Gras, Italique, Barré, Code en ligne, Surlignage, **Emoji**
- **Liens & médias** — Lien, Lien interne, Image (web), Image interne, Intégration, Intégrer une base de données, Créer une base de données intégrée
- **Document** — Icône du document, Couleur d'en-tête, Insérer un modèle
- **Callouts** — 13 variantes (Note, Info, À faire, Résumé, Conseil, Succès, Question, Avertissement, Échec, Danger, Bug, Exemple, Citation)

### Autres aides à l'écriture

- **Barre d'outils de sélection** — sélectionnez du texte et une petite barre propose **Gras**, **Italique**, **Barré**, **Code en ligne**, **Surlignage** et **Lien**.
- **Mentions `@`** — tapez `@` n'importe où dans le texte pour insérer une **Date** (Aujourd'hui, Demain, Hier, ou **Choisir une date…**, stockée comme date ISO), un lien vers une **Note**, ou une intégration de **Base de données**.
- **Date et heure** — les commandes slash **Date**, **Heure** et **Date et heure** (`/date`, `/heure`, `/datetime`) écrivent la date du jour sous la forme `YYYY-MM-DD` et l’heure actuelle sous la forme `HH:mm`, la date comme `@` **Aujourd'hui**, l’heure comme le journal. C’est du texte simple : il reste tel qu’il a été écrit et n’avance pas avec l’horloge.
- **Emoji** — la commande slash **Emoji** (`/emoji`) ouvre un sélecteur d'emoji à l'endroit du curseur ; ou tapez `:name` (par exemple `:rocket`) pour des suggestions en ligne. Dans les deux cas, Plainva insère le **caractère** emoji réel (Unicode portable), jamais un `:shortcode:` — la note reste ainsi lisible dans Obsidian, sur GitHub et partout ailleurs. (Ceci est distinct de l'**icône du document** de la note, qui est stockée dans le frontmatter.)
- **Poignées de bloc** — une poignée apparaît à gauche de chaque paragraphe au survol : glissez-la pour déplacer le bloc, cliquez dessus pour ouvrir les **Actions de bloc** (**Transformer en** Texte/Titre/Liste/À faire/Citation/Bloc de code, **Dupliquer**, **Monter**/**Descendre**, **Supprimer le bloc**). Si vous glissez une liste à côté d'une autre liste du même type, Plainva insère une ligne de séparation invisible `<!-- -->` pour que les deux listes restent distinctes — en Markdown, des listes de même style fusionneraient sinon malgré la ligne vide (aussi dans Obsidian).
- **Tableaux** — rendus comme un widget avec des cellules éditables en un clic. L'affichage des cellules rend la mise en forme (**gras**, *italique*, `code`, surlignage), les liens cliquables (`[[Lien interne]]`, adresses web) et `<br>` comme un saut de ligne ; en édition, vous voyez le texte brut. Le menu du tableau propose l'insertion/suppression de lignes et de colonnes ainsi que l'alignement (**Aligner à gauche**/**Centrer**/**Aligner à droite**). La cellule s’ouvre dans un champ qui grandit et se replie avec le texte : **Entrée** enregistre, **Shift+Entrée** ajoute un saut de ligne (écrit `<br>`), **Esc** annule. Un tableau peut aussi se trouver dans une citation, un callout ou un élément de liste ; l'**Aperçu en direct** l'y affiche comme un tableau, et ce que vous modifiez dans une cellule ou via le menu du tableau, Plainva l'écrit à sa place, sans toucher aux autres lignes. Laissez une ligne vide sous le tableau (dans une citation ou un callout, une ligne avec seulement `>`) : une ligne juste en dessous devient une ligne de plus du tableau, même sans `|`, comme en Markdown.
- **Les listes se poursuivent d'elles-mêmes** (Entrée insère la marque de liste suivante), les blocs de code bénéficient d'une coloration syntaxique selon le langage (aussi en mode lecture), le contenu collé est converti en Markdown (collage intelligent), et les titres peuvent être repliés. Ce que vous copiez ou coupez dans Plainva et recollez dans Plainva garde son Markdown : titres, liens, tâches et listes indentées ; il en va de même pour un passage que vous faites glisser à l'intérieur d'une note.
- **Replier les listes** — un clic sur la puce d’un élément qui a des sous-éléments les replie ; la puce prend la couleur d’accent et un « … » marque l’endroit, un second clic déplie. Le fichier ne change jamais. Les puces alternent selon le niveau (• ◦ ▪) et les lignes de continuation se placent exactement sous le texte de leur élément — sur le téléphone aussi, où la puce est la seule commande de repli.
- **Replier les sections** — dans l’**Aperçu en direct**, une petite flèche suit chaque titre sous lequel il y a du contenu ; un clic (un toucher sur le téléphone) replie la section jusqu’au titre suivant de même niveau ou de niveau supérieur, la flèche prend la couleur d’accent et pointe sur le côté, un second clic la déplie. Au clavier, `Ctrl+Shift+[` et `Ctrl+Shift+]` (macOS : `⌘⌥[` et `⌘⌥]`) font de même, aussi en **Source Markdown**. Dans une très grande note tout juste ouverte, la section se replie dès que Plainva a lu jusqu’à sa fin. Le fichier ne change jamais, et une fois la note fermée tout est de nouveau déplié. Ce que vous tapez à la fin d’une ligne repliée reste sur cette ligne ; Entrée commence une nouvelle ligne sous la section repliée ; après un élément de liste, une citation ou un callout repliés, Entrée y poursuit la liste ou la citation, comme à la fin de la dernière ligne masquée. Si Entrée devait modifier cette ligne elle-même, par exemple terminer un élément de liste vide, il commence plutôt une ligne simple, ou la section se déplie seulement. Suppr et les raccourcis de suppression n’emportent rien de masqué depuis cet endroit : la section se déplie d’abord, et l’appui suivant efface ce que vous voyez. Il en va de même pour déplacer des lignes (`Alt+↑`, `Alt+↓`) et échanger deux caractères (`Ctrl+T` sur macOS) : sur une ligne repliée, la section se déplie d’abord, et l’appui suivant déplace ce que vous voyez. Si toute la section est sélectionnée, elle se déplace repliée. Retour arrière efface comme d’habitude le dernier caractère visible. Quand le plan, un lien ou la recherche vous mène à un endroit d’une section repliée, celle-ci se déplie d’elle-même. Les titres dans les citations, les callouts et les listes n’ont pas de flèche propre ; ils se replient avec leur bloc.
- **Position de défilement** — chaque note s’ouvre là où vous l’aviez laissée ; mémorisé par appareil, non synchronisé.
- **Rechercher & remplacer** dans la note actuelle : `Ctrl+F` (voir [Recherche](Search.md)).
- **Vérification orthographique** — désactivée par défaut. Activez-la sous **Paramètres → App → Éditeur et notes** et les mots mal orthographiés sont soulignés dans les notes, les cellules de tableau, les e-mails, les commentaires, les entrées du journal et les tâches ; le code, les adresses web, les clés et les mots de passe ne sont jamais vérifiés. Plainva utilise le correcteur orthographique de votre système et ses langues et n'apporte aucun dictionnaire. Tant qu'elle est activée, un clic droit dans un tel texte ouvre le menu du système avec les suggestions au lieu de celui de Plainva ; une cellule de tableau garde son menu de tableau. Le réglage appartient à cet appareil. Sous Linux, les dictionnaires viennent du système, dans les langues qui y sont configurées : si rien n'est souligné, installez le dictionnaire Hunspell de votre langue (par exemple le paquet `hunspell-fr`) et redémarrez Plainva.

## Liens et backlinks

- **Liens internes** : `[[Nom de la note]]` (lien wiki) — via le menu slash ou `@` avec recherche de notes intégrée. Les liens Markdown classiques `[texte](chemin.md)` fonctionnent également, y compris vers un dossier, une image ou tout autre fichier du vault. L'apparence des liens se choisit sous **Paramètres → App → Apparence** : **Liens vers des notes** — liens wiki et liens Markdown dans le vault — **Souligné**, **Teinté**, **Couleur seule** ou **Discret** ; **Liens vers le web** **Souligné** ou **Couleur seule**. Par défaut, les deux sont soulignés ; un lien vers une note qui n'existe pas encore reste atténué et en pointillés quelle que soit l'apparence.
- **Comment un lien trouve sa note** : un lien wiki désigne une note par son **nom de fichier** — n'importe où dans le vault, majuscules et minuscules confondues — ou par son chemin, ou seulement la fin de celui-ci (`[[Clients/Lettre]]`). Si les propriétés d'une note portent un `title`, ce titre mène lui aussi à la note ; un fichier qui *s'appelle* comme le lien passe toujours en premier. Quand deux notes portent le même nom, celle qui se trouve dans le même dossier que la note contenant le lien l'emporte, puis celle dont le chemin est le plus court — et une note de ce nom au niveau supérieur du vault passe avant les deux. Pour désigner exactement un endroit, écrivez un chemin : `/Dossier/Note` depuis le niveau supérieur du vault, `./Note` ou `../Dossier/Note` depuis le dossier de la note actuelle. La réponse est la même sur le bureau et sur le téléphone, dans le graphe, dans les backlinks et dans les bases de données. Quand vous choisissez une note après `[[` ou `@`, Plainva écrit son nom de fichier et garde comme texte du lien un titre qui se lit autrement (`[[Lettre|Lettre d'offre]]`) ; si deux notes portent ce nom, il écrit le chemin.
- **Comment un lien Markdown trouve son fichier** : un lien Markdown `[texte](cible)` est lu d'abord depuis le dossier de la note actuelle — `[Lettre](Classement/Lettre.md)` dans `Projets/Plan.md` désigne `Projets/Classement/Lettre.md`, comme le lit tout lecteur Markdown. S'il n'y a rien à cet endroit, il mène là où mène le lien wiki du même texte : le chemin depuis le niveau supérieur du vault, puis le nom du fichier ou la fin de son chemin n'importe où dans le vault, enfin le `title` d'une note. Ainsi `[Lettre](Lettre.md)` et `[Lettre](Lettre)` trouvent la note dans n'importe quel dossier. Le `.md` peut être omis, la casse n'a pas d'importance, et chaque espace s'écrit `%20` — ou bien la cible se place entre chevrons : `[x](<Ma lettre.md>)`. `/Dossier/Fichier`, `./Fichier` et `../Dossier/Fichier` désignent exactement un endroit. Une cible qui se termine par une barre oblique désigne un **dossier** (`[Classement](Classement/)`) : le lien ouvre l'`index.md` du dossier, ou affiche le dossier s'il n'en a pas. La réponse est la même sur le bureau et sur le téléphone — dans l'éditeur et en mode lecture, dans les cellules de tableau, le journal et les commentaires —, dans le graphe et dans les backlinks.
- **Liens vers une section** : `[[Note#Titre]]` ouvre la note à ce titre, `[[#Titre]]` saute dans la note courante, et `[texte](#titre)` à la GitHub fait de même — le texte littéral du titre et le slug (`cool-header`) se résolvent tous deux ; `[[Note#^id]]` atteint une ligne qui se termine par `^id`. Taper `[[Note#` propose les titres de la note. Un titre qui n'existe plus le dit dans un message au lieu de ne rien faire.
- **Cibles qui n'existent pas encore** : un lien wiki vers une note qui n'a pas encore été créée s'affiche **atténué, avec un soulignement en tirets** (aussi bien en aperçu en direct qu'en mode lecture). **Cliquer dessus crée la note** et l'ouvre — elle est placée dans le dossier de la note actuelle (ou au chemin indiqué si le lien en contient un, par exemple `[[Dossier/Nouvelle note]]`). Pour être invité au préalable, activez **Paramètres → App → Éditeur et notes → Demander avant de créer des liens vides**. Un lien Markdown fait de même lorsque sa cible est un nom de note seul (`[x](Nouvelle note)`, `[x](Nouvelle note.md)`). Un lien Markdown qui désigne un chemin, un dossier ou un autre type de fichier et ne mène nulle part signale que la cible est introuvable et ne crée rien.
- **Liens vers l'extérieur** : Plainva n'ouvre que les liens web (`http://`, `https://`), les adresses e-mail (`mailto:`) et les numéros de téléphone (`tel:`) — depuis une note, une cellule de tableau, une propriété de type URL, e-mail ou téléphone, le journal ou un e-mail. Tout autre schéma (`javascript:`, `file:`, liens vers d'autres apps comme `obsidian://`) ne s'ouvre pas, et un message le signale ; sur l'ordinateur comme sur le téléphone.
- **Backlinks** : la section **Backlinks** dans la barre latérale droite montre quelles notes renvoient à la note active — regroupées par fichier source, avec un compteur pour les occurrences multiples. Sous chaque fichier, chaque occurrence est listée avec les titres et éléments de liste qui la précèdent et la ligne elle-même ; un clic y mène directement. Sur le téléphone, la feuille de contexte de la note montre les mêmes emplacements. Les lignes sont classées par **Titre** ; le bouton de tri placé au-dessus passe à **Dernière modification** ou **Nombre de liens**, choisir à nouveau la même clé inverse le sens, et le choix est mémorisé sur cet appareil. Chaque occurrence montre sa ligne avec la ligne d’avant et celle d’après, tant qu’elles appartiennent au même passage ; le lien lui-même apparaît dans la couleur des liens, et une longue ligne est raccourcie autour du lien (sur le téléphone aussi).
- **Renommer avec soin des liens** : quand vous renommez un fichier dans l'arborescence de fichiers, Plainva met à jour tous les liens qui pointent vers lui dans tout le vault (les ancres comme `#Section` sont conservées) et signale : « N lien(s) dans M fichier(s) ont été mis à jour vers le nouveau nom. » Un lien qui atteint la note par le `title` de ses propriétés reste tel quel — ce titre ne change pas avec le nom du fichier.
- **Tags** : `#projet` — ou imbriqué, `#projet/site` — n'importe où dans le texte est un tag. Il s'affiche comme une petite pastille à l'écriture comme à la lecture, et un clic dessus ouvre les notes qui le portent (sur le téléphone : un appui en mode lecture). Ce qui compte comme tag et comment les tags prennent une couleur : [Recherche](Search.md).

## Liens vers une note depuis l'extérieur

Chaque note a une adresse qui l'ouvre depuis n'importe où : un événement du calendrier, une tâche dans la liste de ton fournisseur, un e-mail, un favori, un chat ou une autre app :

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Copier le lien** place cette adresse dans le presse-papiers : sur l'ordinateur dans le menu ⋮ de la note, le menu de l'onglet et le menu contextuel de l'arborescence ; sur le téléphone dans le menu de la note et la feuille d'un fichier.
- **À un titre ou une ligne** : le menu de bloc (la poignée à gauche d'un bloc ; sur le téléphone, la feuille du bloc) et, sur l'ordinateur, le menu du clic droit dans l'éditeur proposent **Copier le lien** — l'adresse de ce titre ou de ce bloc précis — et **Copier le lien du bloc** — un lien pour tes notes comme `[[Plan#Objectifs]]` ou `[[Plan#^k3x9qa]]`. Un bloc sans identifiant en reçoit un : Plainva écrit ` ^k3x9qa` (six lettres et chiffres) à la fin du paragraphe ou de l'élément de liste, pour un tableau sur une ligne à part en dessous — comme si tu l'avais tapé, l'annulation le retire. Le frontmatter, les blocs de code, les formules et les lignes vides n'en reçoivent pas. Dans l'éditeur, un identifiant apparaît estompé en fin de ligne, et tel qu'il est écrit tant que le curseur est dans cette ligne ; le mode lecture le masque.
- **Suggestions** : en tapant `[[Note#^`, les identifiants de bloc que la note possède déjà s'affichent avec le début de leur texte.
- **Dans un événement** : **Lier une note** dans l'éditeur d'événement ajoute `[Titre](plainva://open?…)` à la description. L'aperçu de l'événement l'affiche comme une puce au nom de la note ; un clic l'ouvre.
- **Cliqué dans Plainva** : un lien `plainva://` dans une note, un e-mail, un événement ou une tâche ouvre la note dans Plainva, sur l'ordinateur comme sur le téléphone. Il n'est jamais transmis au système.

Ce qu'un lien peut faire, et ce qu'il ne peut pas :

- Il ne fait qu'**ouvrir**. Il ne crée jamais de note, n'écrit rien, n'exécute rien et ne change aucun réglage ; les paramètres que Plainva ne connaît pas sont ignorés.
- `vault` est le **nom** du vault tel que Plainva l'affiche — jamais son dossier sur le disque. Sur un autre appareil, le lien fonctionne si le vault y porte le même nom. Si le nom appartient à un autre vault de cet appareil, Plainva demande avant de changer ; si aucun vault — ou plusieurs — de cet appareil ne porte ce nom, il le dit. Renommer un vault casse les liens qui portent l'ancien nom. Si le vault n'est pas sur cet appareil mais que la note se trouve dans le vault ouvert, Plainva demande s'il faut l'y ouvrir.
- `path` est le chemin de la note dans le vault. Si la note a été déplacée, ou renommée alors que son ancien nom reste le `title` de ses propriétés, Plainva la retrouve selon la règle des liens wiki. Sinon, il dit que la note n'est pas là.
- `heading=` ou `block=` (l'un des deux) saute à un titre ou à un bloc.
- Un lien ouvre des notes, des bases de données, des images et des fichiers texte — jamais un programme ni un autre fichier que le système ouvrirait. Les fichiers et dossiers dont le nom commence par un point — fichiers cachés, dossiers propres à Plainva — ne sont jamais ouverts par un lien. Un lien qui attendait un vault est abandonné au bout d'une minute.
- Les liens commencent toujours par `plainva://`. Les versions de développement et Labs répondent à `plainva-dev://` et `plainva-labs://`, elles ne prennent donc jamais les liens de l'app installée.
- Le système apprend l'adresse lors de l'installation de Plainva (installateur Windows, app macOS, paquet deb ou rpm, Android, iOS). Un AppImage sans intégration au bureau n'est pas enregistré ; les liens cliqués dans Plainva y fonctionnent quand même.

## Propriétés (frontmatter)

La section **Propriétés** dans la barre latérale droite montre le frontmatter de la note sous forme de formulaire. Chaque propriété est une ligne : icône de type, nom, valeur et, au bord droit, ce que la ligne permet — un cadenas sur les champs protégés et, au survol, **Supprimer la propriété** et la bulle de commentaire. Les valeurs se modifient sur place et passent à la ligne au lieu d'être coupées. **Ajouter une propriété** en crée de nouvelles ; chaque propriété a un **type de champ** :

| Groupe | Types |
|---|---|
| **Essentiels** | Texte, Nombre, Case à cocher, Date, Date & heure |
| **Choix** | Sélection, Statut, Sélection multiple |
| **Listes & relations** | Liste, Tags, Relation |
| **Web & contact** | URL, E-mail, Téléphone |

Les types à choix peuvent porter des options fixes avec une **Couleur** et (pour **Statut**) un **Groupe**/une étape — ces listes d'options se gèrent dans les bases de données (`.base`), voir [Bases de données (.base)](Databases_Base.md).

**Renommer :** le nom d'une propriété se modifie dans sa ligne — dans cette note seulement. La valeur, le commentaire et l'ordre restent, et un nom que la note porte déjà (quelle que soit la casse) est refusé avec un message. Sur le téléphone, un appui sur la propriété dans **Détails de la note** → **Propriétés** ouvre sa fiche, avec **Renommer** en bas (un appui long le propose aussi). Une colonne de base de données, en revanche, se renomme dans toutes ses notes, voir [Bases de données (.base)](Databases_Base.md).

Sont protégés les **champs système OKF** gérés par Plainva : `type` (la valeur se choisit dans une liste déroulante de types connus, le nom/type de champ/la suppression sont verrouillés) et — là où d'anciennes notes le portent encore — `okf_version` (affichage seul ; depuis l'OKF 0.2, le champ n'a sa place que dans l'`index.md` racine). Contexte : [OKF](OKF.md).

### Statut, avis de péremption et marque de relecture (OKF 0.2)

Cinq propriétés facultatives de l'OKF 0.2 permettent à une note de dire d'où elle vient et si elle tient toujours — Plainva les affiche sans aucun réglage :

- **Badge de statut :** si une note porte `status: draft` ou `status: deprecated`, l'en-tête du document affiche le badge **Brouillon** ou **Obsolète**. `stable` reste silencieux. Une colonne `status` à vous avec d'autres valeurs (disons `Open`) n'est pas concernée — c'est une propriété ordinaire et elle n'obtient aucun badge.
- **Avis de péremption :** une fois `stale_after` passé, **Marquée comme périmée (depuis le …)** apparaît au-dessus de la note avec **Ouvrir les propriétés**. L'avis ne change rien dans la note ; il ne fait que rappeler.
- **Confiance et provenance :** une section à part dans le panneau des propriétés résume `generated` (Générée), `verified` (Vérifiée), `sources` (Sources, cliquables), `status` (Statut) et `stale_after` (Périmée après) et en déduit un niveau — **Non vérifiée**, **Confirmée par la machine** ou **Relue par une personne**. Elle apparaît tant que l'IA est activée sur cet appareil, ou quand la note porte de tels champs.
- **Marquer comme relue :** le bouton de cette section ajoute votre nom avec l'instant présent à la liste verified (`human:<nom>`) ; Plainva demande le nom une fois par vault et le garde uniquement sur cet appareil (modifiable sous **Paramètres → Vault → Notes et rangement → Annotations → Votre nom (annotations et relectures)**). Sur le téléphone, la même action se trouve dans la fiche contextuelle de la note.

Plainva ne définit `generated` et `sources` que là où il crée les notes lui-même — dans l'importeur, dans la capture d'e-mails, dans la synchronisation des tâches, quand vous gardez une réponse de l'IA avec **Conserver comme note**, et quand l'IA crée une note ou une entrée de base de données (comme brouillon que vous créez, ou aussitôt avec **Appliquer directement**) ; une note créée par un agent externe porte aussi `generated`. L'éditeur ne tamponne jamais, et les notes existantes ne sont pas tamponnées après coup. Le contrat de champ se trouve dans la [Référence du format de fichier](File_Format_Reference.md), le contexte sous [OKF](OKF.md).

## Icône du document et couleur d'en-tête

Chaque note peut porter une icône (façon Notion au-dessus du titre, visible aussi dans les onglets et l'arborescence de fichiers) et une bande de couleur pleine largeur :

- En aperçu en direct, survolez au-dessus du titre : **Ajouter une icône** / **Ajouter une couleur d'en-tête** (plus tard : **Changer l'icône** / **Changer la couleur d'en-tête**) — ou utilisez les commandes slash **Icône du document** et **Couleur d'en-tête**.
- Le sélecteur d'icônes a deux modes — **Emoji** et **Icônes** — qui se manient de la même façon : une seule zone d'en-tête, une seule recherche, des **catégories** (onglets) dans les deux modes et une section **Utilisés récemment** qui survit à un redémarrage.
- Le jeu comprend environ **400 icônes sélectionnées** en dix catégories (Savoir & fichiers, Travail & tâches, Technique, Personnes & contact, Création & médias, Quotidien & maison, Nature & météo, Voyages & lieux, Argent & chiffres, Symboles & états). La recherche porte sur les noms et les mots-clés.
- En mode icônes, tu choisis une **couleur** en haut — la même palette que la bande d'en-tête, **A** pour la couleur par défaut, le disque à l'anneau de teintes (**Couleur personnalisée …**) pour une valeur libre ; elle s'applique à l'icône que tu choisis ensuite. La même grille apparaît partout où Plainva demande une couleur, aussi sur le téléphone.
- Les deux sont stockés dans le frontmatter sous `plainva:` (`icon`, `icon_color`, `header_color`) — pure présentation qui n'affecte pas les autres programmes.

## Modèles

Définissez un **Dossier de modèles** sous **Paramètres → Vault → Notes et rangement** (**Choisir un dossier…** à côté du champ permet de choisir le dossier directement dans le vault). Insérez ensuite des modèles via `Ctrl+Alt+T` ou la commande slash **Insérer un modèle**. Les modèles définissent entièrement le contenu des nouveaux fichiers — frontmatter compris : si un modèle apporte son propre `type`, le modèle l'emporte. Lors de l'insertion dans une note existante, le frontmatter du modèle est omis — seul le contenu est inséré.

**Espaces réservés** : les modèles remplissent des espaces réservés nommés — pas de scripts, pas d'expressions ; rien de tout cela n'exécute de code.

| Espace réservé | Ce qu'il insère |
| --- | --- |
| `{{title}}` | Le titre de la note |
| `{{date}}`, `{{time}}` | La date et l'heure ; avec votre propre format : `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Une date décalée, combinable avec un format |
| `{{yesterday}}`, `{{tomorrow}}` | La veille, le lendemain |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Ce jour de la semaine, de la semaine en cours ou de la suivante ; un format suit un second deux-points : `{{weekday:monday:DD.MM.}}`. Le jour où la semaine commence dépend de votre paramètre de calendrier |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Un lien vers la note quotidienne d'aujourd'hui, de demain ou d'hier ; avec votre propre libellé : `{{daily+1:Demain}}` — « aujourd’hui » est le jour en cours selon **La journée se termine à** ; dans une note quotidienne ou de réunion, le jour de cette note |
| `{{folder}}`, `{{vault}}` | Le dossier de la note, le nom du vault tel que Plainva l'affiche (le nom que vous lui avez donné, sinon, sur ordinateur, son dossier) |
| `{{cursor}}` | Aucun texte — indique où le curseur atterrit ensuite |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Vous demande du texte (affiché comme *Label*) |
| `{{select:Label\|A,B,C}}` | Vous propose une liste de choix |
| `{{date_prompt:Label}}` | Vous demande une date |
| `{{selection}}` | Le texte sélectionné — lors de l'insertion d'un modèle |
| `{{clipboard}}` | Le presse-papiers — il arrive comme une **question pré-remplie**, jamais discrètement dans la note |
| `\{{date}}` | L'espace réservé lui-même, non résolu |

**Langue des dates** : les noms de jours et de mois (`dddd`, `MMMM`) suivent la langue de l'application — dans une interface allemande, `{{date:dddd, D. MMMM YYYY}}` écrit donc *Mittwoch, 29. Juli 2026*. Le **nom de fichier** d'une note quotidienne reste volontairement en anglais : il doit correspondre au format qui l'a créé, sinon Plainva ne retrouve plus les notes quotidiennes existantes.

**Insérer dans une note quotidienne** : un modèle que vous insérez dans une note quotidienne remplit `{{date}}`, `{{date+1}}` et `{{daily-1}}` avec le jour de cette note, pas avec aujourd'hui — comme lorsque la note quotidienne est créée à partir de son modèle. `{{time}}` reste l'heure actuelle ; dans toute autre note, `{{date}}` est aujourd'hui.

Quand un modèle demande quelque chose, Plainva pose **toutes** les questions dans une seule boîte de dialogue avant que la note soit écrite — que vous insériez ou créiez ; annuler ne crée rien. Seules les notes créées en arrière-plan (la synchronisation des tâches, par exemple) ne sont jamais interrogées : là, les réponses restent vides. Un espace réservé que Plainva ne connaît pas reste visible — ainsi, une faute de frappe ressemble à une faute de frappe.

**Sur le téléphone**, le même moteur fonctionne : les espaces réservés sont remplis, les questions d'un modèle arrivent ensemble dans une seule feuille (annuler ne crée rien), et les règles **dossier → modèle** et **type de note → modèle** s'y appliquent aussi — de sorte qu'une note dans `Projekte/` démarre de la même façon sur les deux appareils. Les règles peuvent aussi être définies sur le téléphone (**Paramètres → Notes et rangement**), et `{{weekday:…}}` y suit le réglage **Début de la semaine** sous **Paramètres → Apparence** ; ce réglage appartient au vault ouvert et le suit sur vos autres appareils, si bien que le même modèle donne la même date sur les deux.

**Réglages propres au modèle** : un modèle peut porter des réglages qui ne valent que pour lui — que ses tâches restent hors de la vue **Tâches**, ou les bases de données auxquelles il appartient. Une note créée à partir de lui n’en hérite pas. Les notes que vous avez créées à partir d’un modèle jusqu’à la version 0.8.5 peuvent encore les porter ; la [FAQ](FAQ.md) explique comment les retrouver.

**Modèles par dossier** : sous **Paramètres → Vault → Notes et rangement → Modèles**, vous associez un dossier à un modèle — chaque nouvelle note qui y est créée part alors de ce modèle, sans que vous ayez rien à choisir. L'association couvre aussi les sous-dossiers ; en cas de correspondances multiples, le chemin le plus long l'emporte (`Projets/Clients` l'emporte sur `Projets`). Vous associez un modèle à un **type de note** de la même façon ; il s'applique quand aucune règle de dossier ne couvre la note — le dossier l'emporte sur le type. **Nouvelle note à partir d'un modèle …** (clic droit dans l'arborescence de fichiers, la palette de commandes ou le sélecteur rapide) vous permet d'en choisir un explicitement — ce qui l'emporte sur toute association. Les associations vivent dans les paramètres, pas dans les notes, et voyagent vers vos autres appareils via la synchronisation des paramètres.

La création de modèles se fait depuis n'importe où : la palette de commandes (`Ctrl+P`) propose **Créer un modèle** (un nouveau modèle s'ouvre pour être modifié) et **Enregistrer la note actuelle comme modèle** (copie la note ouverte dans le dossier de modèles). Les modèles sont des fichiers Markdown ordinaires — modifiez-les, renommez-les ou supprimez-les directement dans l'arborescence de fichiers. Sur le téléphone, les deux figurent aussi dans la palette de commandes (`>` dans le champ de recherche) ; pour la seconde, ouvrez-la depuis le menu **⋮** de la note → **Commandes**.

## Notes quotidiennes

**Note quotidienne** (barre latérale) ou un clic dans le **Calendrier** crée la note du jour selon le **Format des notes quotidiennes** dans le **Dossier des notes quotidiennes** configuré, éventuellement à partir d'un modèle.

Une note quotidienne peut aussi contenir un **journal** : de courtes entrées avec une heure (`- 14:05 Texte`) sous le titre **Journal**, écrites avec `Ctrl+Shift+J` ou **Entrée de journal**, et lues sur tous les jours dans la vue du journal. Ce sont de simples lignes de liste — voir [Journal](Journal.md).

## Tâches, formules, diagrammes et notes de bas de page

- **Cases à cocher de tâches** : `- [ ] tâche` se rend comme une case à cocher partout — et en **mode lecture**, vous pouvez cliquer dessus : Plainva réécrit `[x]` ou `[ ]` dans le fichier. Une tâche terminée s'affiche atténuée et barrée — dans la note comme dans la vue des tâches.
- **Callouts** : une citation qui commence par `> [!tip] Titre` (ou l'une des 13 variantes du menu slash) s'affiche comme une seule carte — un trait fin dans la couleur du callout, une teinte légère et le titre dans cette couleur ; sans titre, la carte affiche le nom de sa variante. L'aspect est le même dans l'aperçu en direct, en mode lecture et sur le téléphone ; une citation ordinaire garde sa barre.
- **Listes imbriquées** : à partir du deuxième niveau, un trait fin sous chaque puce parente montre quels éléments vont ensemble — dans l'aperçu en direct et en mode lecture.
- **Formules mathématiques (LaTeX)** : `$E = mc^2$` en ligne et `$$…$$` en bloc se rendent comme des formules en mode lecture ET dans l'aperçu en direct (KaTeX). Quand le curseur se trouve dans une formule, la syntaxe est visible ; cliquer sur une formule rendue l'ouvre pour la modifier. Seul le mode source affiche toujours la syntaxe brute. Inutile de retenir par cœur le bloc `$$…$$` — la commande slash **Formule (LaTeX)** (`/katex`) l'insère et y place le curseur. Un lien wiki `[[…]]` reste un lien même entre des signes dollar : s'il se trouve dans une formule, le mode lecture et l'aperçu en direct affichent ce passage comme du texte avec le lien, et non comme une formule (par exemple `$A[[1,2]]$`).
- **Diagrammes Mermaid** : un bloc de code avec le langage `mermaid` (le plus rapide via la commande slash **Diagramme Mermaid**, `/mermaid`) se dessine comme un diagramme en mode lecture et dans l'aperçu en direct — cliquer sur le diagramme affiche le code pour le modifier :

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Notes de bas de page** : `Texte[^1]` plus `[^1] : La note de bas de page.` à la fin — le mode lecture rend la référence et l'appareil de notes avec des marques de saut. Le plus rapide est la commande slash **Note de bas de page** (`/footnote`) : elle insère la prochaine référence libre et saute directement dans la définition à la fin de la note.
- **Requêtes Tasks** : un bloc de code `tasks` écrit pour Obsidian est dessiné comme une liste de tâches dans l'aperçu en direct et en mode lecture — vous pouvez y cocher les tâches directement. La requête elle-même reste intacte dans la note ; voir [Requêtes Tasks depuis Obsidian](Tasks.md#requêtes-tasks-depuis-obsidian).

## Texte de droite à gauche

L'arabe, l'hébreu, le persan et les autres écritures de droite à gauche sont composés automatiquement de droite à gauche — paragraphe par paragraphe, sans réglage à activer. Chaque paragraphe, titre, élément de liste, ligne de citation et cellule de tableau suit sa première lettre après la syntaxe Markdown : un paragraphe qui commence par un mot arabe part de la droite, un paragraphe qui commence par un mot latin part de la gauche, et une même note peut mélanger les deux. Puces, cases à cocher, barre de citation et retrait passent à droite avec le texte ; le `x` de `- [x]` ne compte pas comme un mot, une tâche terminée reste donc à droite. Une ligne sans lettre (un nombre, un nouvel élément de liste vide) garde la direction de la ligne au-dessus.

- La même règle s'applique en **Aperçu en direct**, en **Source Markdown** et en **Mode lecture**, sur l'ordinateur comme sur le téléphone, ainsi que sur les cartes du **Tableau d'affichage** et du **Journal**.
- Les blocs de code, les formules et les propriétés en tête de note restent toujours de gauche à droite.
- L'interface garde sa langue et sa mise en page : les noms dans l'arborescence, dans les résultats de recherche et dans les listes restent à leur place et affichent seulement leurs caractères dans le bon ordre.
- Un paragraphe qui commence par un mot latin (un nom de produit, par exemple) va de gauche à droite. Commencez-le par un mot de votre langue et il s'inverse.

## Imprimer et enregistrer en PDF

Le menu **⋮** de l'éditeur et la palette de commandes (`Ctrl+P`) proposent **Imprimer / Enregistrer en PDF…** : l'impression utilise toujours la vue de lecture (depuis l'aperçu en direct/source, Plainva y bascule d'abord). Dans la boîte de dialogue système, vous pouvez choisir « Enregistrer en PDF » au lieu d'une imprimante.

## Exporter une note

- **Exporter en Markdown…** (menu **⋮** de l'éditeur ou palette de commandes) : enregistre une copie de la note n'importe où via la boîte de dialogue système — par exemple pour la transmettre à un autre programme. Les pièces jointes liées (images) ne sont pas copiées ; si la note en référence, Plainva affiche un bref avis. Si la note porte des annotations ouvertes, Plainva demande d'abord **Inclure les annotations ?** — **En liste à la fin (lisible partout)** ou **Marquées dans le texte (CriticMarkup)** ; les marqueurs d'ancrage invisibles disparaissent dans tous les cas.
- **PDF** : utilisez **Imprimer / Enregistrer en PDF…** (ci-dessus) et choisissez « Enregistrer en PDF » dans la boîte de dialogue système.

## Ouvrir une note dans un autre éditeur

Vos notes sont de simples fichiers `.md`, donc n'importe quel éditeur Markdown peut les ouvrir. Le menu **⋮** de l'éditeur propose **Ouvrir dans l'application par défaut**, qui transmet la note actuelle au programme que votre système utilise pour les fichiers Markdown (Byword, MacDown, VS Code, etc.). Plainva continue de surveiller le fichier, donc les modifications que vous y apportez apparaissent ici automatiquement.

## Images et pièces jointes

- **Insérer** : commandes slash **Image interne** (rechercher & intégrer depuis le vault) ou **Image (web)** (par URL). Vous pouvez aussi simplement **coller** un fichier depuis le presse-papiers (Ctrl+V) — une image comme un PDF ou un tableur. Et vous pouvez **glisser des fichiers depuis l'explorateur de fichiers dans l'éditeur** : les images s'intègrent (`![[…]]`), les autres fichiers sont copiés et liés (`[[…]]`). L'endroit où ces fichiers atterrissent est un réglage : **Paramètres → Vault → Notes et rangement → Dossier des pièces jointes** (par défaut `Attachments`, avec un explorateur de dossiers). Laissez-le vide pour les garder à côté de la note, comme Plainva le faisait avant ce réglage. Le dossier voyage avec la synchronisation des paramètres : l'ordinateur et le téléphone classent donc les pièces jointes au même endroit.
- **Joindre un fichier…** : la commande slash **Joindre un fichier…** et la même entrée dans le menu **⋮** de la note ouvrent la boîte de dialogue de fichiers de votre système ; sur le téléphone, elle se trouve dans la feuille **＋** sous **Fichier de l'appareil…**. Le fichier est copié dans le dossier des pièces jointes — les images s'intègrent (`![[…]]`), tout le reste est lié (`[[…]]`).
- **Le son se lit** : un fichier audio intégré (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) affiche un lecteur au lieu de son nom — dans l'éditeur, en mode lecture, sur les cartes du tableau et dans les lignes du journal. Un son joint est donc intégré comme une image (`![[…]]`) et non simplement lié. Plainva ne lit pas de vidéo ; un `.mp4` intégré s'affiche comme une carte de fichier (point suivant).
- **Autres fichiers en carte** : un fichier intégré qui n'est ni une image, ni un son, ni une note — `![[Bail.pdf]]`, un tableur, une archive, une vidéo — s'affiche comme une carte avec son nom, sa taille et son dossier, dans l'éditeur et en mode lecture, sur l'ordinateur comme sur le téléphone. **Ouvrir** le confie au système : sur l'ordinateur, le programme associé à ce type l'ouvre ; sur le téléphone, le menu de partage propose les apps qui le peuvent. Plainva n'affiche pas de PDF dans la note. Un ajout comme `#height=600` d'Obsidian après le nom reste dans le fichier et ne change rien. Si le fichier n'est pas dans le vault, la carte indique qu'il est introuvable.
- **Incorporations dans du HTML** — une incorporation entre des balises HTML (`<p align="center">`, `<details>`) reste du texte dans l'éditeur, comme en mode lecture et dans Obsidian, qui n'affiche pas de Markdown dans du HTML. Laissez une ligne vide dans l'élément et l'image s'affiche.
- **Lier** : tapez `[[` et Plainva propose d'abord les notes, puis en dessous, sous **Pièces jointes**, les fichiers de votre vault.
- **Visualiser** : les fichiers image (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) s'ouvrent dans la visionneuse d'images intégrée avec **Zoom avant**/**Zoom arrière**, **Ajuster** et **Taille réelle (1:1)**.
- **Modifier** : le bouton **Modifier** ouvre l'éditeur d'image avec **Rogner**, pivoter/retourner, **Redimensionner**, des outils de dessin (**Crayon**, **Flèche**, **Rectangle**, **Texte**) plus **Annuler**/**Rétablir**. Enregistrez sur place ou **Enregistrer comme copie…**. Les formats modifiables sont PNG, JPG et WebP ; les autres formats s'ouvrent en lecture seule.
- **Les fichiers texte** s'ouvrent dans Plainva : `.txt`, `.csv`, `.json`, `.yaml`, le code source et similaires. Si votre vault en demande davantage, ajoutez les extensions sous **Paramètres → Vault → Notes et rangement → Autres fichiers texte** — la liste ne peut qu'ajouter, jamais retirer. Si le début du fichier révèle qu'il ne s'agit pas de texte, Plainva ne l'affiche pas et propose le programme par défaut : l'afficher et l'enregistrer l'endommagerait. Il en va de même pour un fichier — une note aussi — écrit dans un autre encodage que l’UTF-8, comme Windows-1252 : Plainva affiche **Ce fichier n'est pas du texte** et n’écrit rien par-dessus. Un fichier ouvert ainsi conserve ses fins de ligne et son BOM à l'enregistrement, comme une note — il vous appartient, pas à Plainva. La seule exception est un fichier aux fins de ligne des anciens Mac (un retour chariot seul) : Plainva l'enregistre avec des LF à sa première modification, et vous le signale. En édition, Plainva colore le texte selon l'extension du fichier — la même coloration syntaxique que reçoit un bloc de code dans une note. Les outils de note restent désactivés : pas d'aperçu en direct, pas d'en-tête de propriétés, pas de `[[links]]`, pas de menu "/". Rechercher et remplacer reste, car c'est une fonctionnalité de texte et non une fonctionnalité de note. Sur le téléphone, **Autres fichiers texte** se trouve au même endroit.
- Les autres pièces jointes s'ouvrent d'un simple clic dans le programme par défaut du système — dans l'arborescence comme via un `[[lien]]`, un signet ou la recherche.

## Et Obsidian ?

Tout reste du Markdown standard avec un frontmatter standard. Obsidian ouvre les fichiers entièrement ; il affiche la clé regroupée `plainva:` comme un objet non modifiable dans son panneau de propriétés — c'est voulu et sans conséquence.

## Voir aussi

- [Bases de données (.base)](Databases_Base.md) — les notes en tableau, board ou calendrier
- [OKF](OKF.md) — ce que signifient `type`, la version du bundle et les champs d'OKF 0.2
- [Recherche](Search.md) et [Raccourcis clavier](Keyboard_Shortcuts.md)

## Mise en forme d’une sélection

Quand une sélection couvre plusieurs lignes, le **gras**, l’*italique*, le barré, le surlignage et le code en ligne sont appliqués séparément à chaque ligne non vide. Les préfixes de liste, citation, titre et tâche restent hors des marqueurs. Les liens restent sur une seule ligne, car un libellé de lien multiligne n’est pas un Markdown portable.

Un titre ATX et une tâche GFM sont deux types de blocs alternatifs. Plainva n’écrit donc pas de combinaison invalide. La mise en forme en ligne reste disponible dans les deux blocs ; utilisez `- [ ] **Tâche importante**` pour mettre un titre de tâche en évidence.

## Inclure des sections et des blocs

`![[Note#Titre]]` affiche la section et ses sous-titres jusqu’au prochain titre de niveau égal ou supérieur. `![[Note#^block-id]]` affiche le paragraphe, l’élément de liste ou le bloc précédant un identifiant placé seul sur une ligne. Le lien normal `[[Note#^block-id]]` y mène aussi en mode lecture.

Pour les titres répétés, utilise une hiérarchie unique (`#Projet#Résultat`) ou une ancre numérotée (`#résultat-1`). Les cibles absentes ou ambiguës affichent un message et la source reste accessible. L’imbrication est limitée ; les exemples de code n’exécutent pas d’inclusions. Sur le téléphone, les sections et blocs ne sont pas tronqués aux quatre lignes de l’aperçu général. Les fichiers existants restent inchangés.

## Utiliser les listes

Un élément de liste se replie uniquement après un appui ou un clic terminé sur sa puce. Un glissement, un défilement, un contact annulé ou un geste à plusieurs doigts ne le replie pas. Le retrait reste stable lors des changements de police et dans les fenêtres étroites ; le texte source, les tabulations et la position du curseur sont conservés.

## Barres de sélection visibles

Sur ordinateur, la barre de mise en forme suit la sélection pendant le défilement et garde une marge avec les bords de l’écran ; si l’espace manque, elle change de côté ou répartit ses boutons sur plusieurs lignes. Sur le téléphone, rien ne flotte au-dessus d’une sélection, car le menu du système y apparaît : pendant l’écriture, **Code en ligne**, **Surlignage** et **Lien** rejoignent la barre d’édition tant que du texte est sélectionné ; pendant la lecture, **Copier**, **Tout sélectionner** et les actions de modification, de commentaire et d’IA disponibles se trouvent dans une barre en bas de l’écran, chacune sous forme de symbole avec un mot court en dessous.

## Compléter les propriétés

À l’ajout, les noms connus affichent leur type et leur fréquence. Les noms déjà présents et réservés sont exclus. Le type de la base concernée est prioritaire, puis celui de l’index et du registre local. Les suggestions de texte et de listes viennent du dossier de la note ; « Rechercher dans tout le vault » élargit la recherche. Les listes proposent chaque valeur séparément. Les options définies par la base restent exclusives, même si leur liste est vide. La saisie libre reste possible ; seule une modification confirmée change la note. Textes et listes conservent leur type, dans les propriétés et les cellules de base, sur ordinateur et mobile.

### Ouvrir l’image

**Ouvrir l’image** est disponible pour les images locales en lecture, en aperçu et dans le menu contextuel. Le visualiseur mobile propose le zoom à deux doigts, le double appui et les boutons ; **Réinitialiser le zoom** affiche toute l’image. Retour ramène à la note. L’appui long conserve les actions du système et les régions d’image restent commentables.

## Notes très volumineuses

Une note peut devenir si volumineuse qu'un appareil ne peut plus la lire mise en forme : un tableau de milliers de lignes, une liste de dizaines de milliers d'éléments, des mégaoctets de texte dans un paragraphe. Pour qu'elle s'ouvre malgré tout sur tous les appareils, Plainva lit alors ses parties les plus lourdes comme du texte brut. Sur un ordinateur, cette limite est environ quatre fois plus haute que sur un téléphone, qui a moins de mémoire. Au-dessus de la note s'affiche **Cette note est très volumineuse. Une partie est affichée en texte.** ; le ⓘ à côté explique ce que cela signifie, et **Y aller** vous amène dans l'éditeur au premier endroit concerné.

Dans ces parties, seule la mise en forme manque : les tableaux, les listes, les liens et les mises en valeur apparaissent sous forme de source. Pour le reste, le texte compte comme n'importe quel autre : la recherche le trouve, ses liens apparaissent dans les rétroliens et le graphe, ses tags et ses tâches sont trouvées, et quand vous renommez une note, Plainva réécrit aussi ses liens. Si la suite de caractères `]:` figure quelque part dans une telle note — dans une note de bas de page (`[^1]: …`), une référence (`[1]: https://…`), mais aussi dans du code —, Plainva ne lit parfois pas les liens et les tags des paragraphes qui contiennent des crochets : ce qu'une note de bas de page ou une référence ailleurs dans la note fait de ces crochets, Plainva ne peut pas le savoir à cet endroit. Quand vous renommez une note, Plainva signale s'il y laisse des liens. Les titres et les propriétés sont conservés aussi longtemps que possible ; un titre contenant une référence comme `[texte][1]` peut apparaître tel qu'il est écrit dans le plan, dans la recherche et comme cible de lien, si le titre lui-même ou la définition se trouve dans une partie affichée en texte. Divisez la note en plusieurs et tout est à nouveau mis en forme.

Certaines parties, Plainva ne les lit pas, même par morceaux ; la note affiche alors **Une partie de cette note est affichée en texte, et ses liens ne sont pas lus.** Cela arrive avec un seul paragraphe trop volumineux même pour cela (à partir d'environ un quart de mégaoctet sans ligne vide, y compris dans une citation ; dans une citation dont la profondeur change d'une ligne à l'autre, dès environ 100 kilo-octets ; sur un ordinateur, ces limites sont au moins une fois et demie plus élevées) et avec un bloc qui ne peut pas être divisé aux éléments d'une liste, comme une longue liste sous un seul élément, ainsi qu'avec le reste de la note après une seule ligne de plus d'environ 50 mégaoctets (sur un ordinateur, environ 200). Rarement, Plainva ne peut pas déterminer avec certitude la structure d'une note ; tout ce qui suit ses propriétés forme alors une telle partie. Les liens d'une telle partie manquent alors dans les rétroliens et le graphe, et renommer une note les laisse tels quels ; si une telle partie nomme la note renommée, Plainva signale que des références à l'ancien nom peuvent subsister. La recherche la trouve quand même, et ses tâches sont trouvées ; ses tags, Plainva ne les trouve pas dans toute partie de ce genre, pour qu'aucun tag erroné ne s'ajoute. **Y aller** vous mène à cette partie. Divisez la note en notes plus petites, et elle est de nouveau lue ; un long paragraphe l'est aussi si vous le divisez par des lignes vides, une longue citation si vous la divisez en plusieurs citations (par une ligne entièrement vide, sans `>`), une longue liste sous un élément aussi si vous remontez ses éléments d'un niveau.

Pendant que vous écrivez dans une telle note, une partie affichée en texte reste du texte jusqu'à ce que la note soit nettement plus petite : un seul caractère ne la fait pas basculer entre texte et mise en forme.

La première lecture d'une note très volumineuse peut prendre plus de temps qu'avant, par exemple lorsque de nombreux titres et tâches s'y suivent sans ligne vide, ou avec une longue citation sans ligne vide, que Plainva lit comme du texte.

**Mesurer la mémoire** dans **À propos et diagnostic** détermine quelle taille de note votre appareil peut lire : Plainva lit des notes générées de taille croissante et retient la plus grande que l'appareil a pu lire. Le résultat va dans l'export de diagnostic, sans le contenu d'aucune note ; la mesure prend jusqu'à une minute. Si l'appareil arrête l'app pendant la mesure, Plainva indique ensuite à quelle taille elle s'est arrêtée.
