# Référence du format de fichier

Dernière mise à jour : 2026-12-31

Cette page est le contrat précis, tel qu'il est stocké sur le disque, pour **chaque fichier d'un vault Plainva**. Elle est écrite pour qu'un outil — un autre programme, un script ou un assistant IA — puisse lire et modifier en toute sécurité les fichiers du vault directement, sans passer par l'interface de Plainva. Si vous utilisez seulement l'application, vous n'avez jamais besoin de cette page ; les [autres pages du guide](README.md) couvrent l'usage normal.

Tout ici est du texte UTF-8 pur. Les notes sont du Markdown avec un frontmatter YAML ; les bases de données sont du YAML. Rien n'est propriétaire, rien n'est caché.

## Règles d'or (à lire en premier)

1. **La note est la source de vérité. Une `.base` n'est qu'une vue.** Les *valeurs* des propriétés vivent dans le frontmatter des notes individuelles — jamais dans la `.base`. Pour changer une valeur, modifiez la note.
2. **Les notes restent natives d'Obsidian.** Dans le frontmatter d'une note, n'écrivez que des scalaires et des listes simples (chaîne, nombre, booléen, date ISO, liste YAML). N'écrivez jamais un objet imbriqué ou un indicateur « actif/sélectionné » dans une note.
3. **Une `.base` n'utilise que les cinq clés de premier niveau d'Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian ne comprend aucune autre clé de premier niveau. C'est pourquoi toutes les données propres à Plainva vont sous des sous-clés imbriquées `plainva:`.
4. **Préservez ce que vous ne comprenez pas.** Les clés inconnues doivent survivre inchangées à un cycle de lecture/écriture. Ne « nettoyez » pas les clés que vous ne reconnaissez pas.
5. **Écrivez en UTF-8. Un nouveau fichier reçoit des fins de ligne LF et pas de BOM ; un fichier existant garde ce qu'il a.** Plainva fait de même : ce qu'il crée commence avec des LF et sans BOM, et ce qu'il trouve garde ses fins de ligne et son BOM — modifiez une note, et seules les lignes que vous avez modifiées changent. Un fichier qui mélange les deux types de fin de ligne passe, à la première modification, au type qu'ont la plupart de ses lignes. Un retour chariot seul comme fin de ligne — ce qu'ont les anciens fichiers Mac — est lu, mais n'est pas conservé : à la première modification d'un tel fichier, Plainva l'enregistre avec des LF (avec des CRLF si la plupart de ses autres fins de ligne sont des CRLF) et vous le signale.

## Le vault en un coup d'œil

Un vault est un dossier ordinaire. Les types de fichiers que vous rencontrerez :

| Fichier | Ce que c'est | Modifiable comme texte |
|---|---|---|
| `*.md` | Une note : frontmatter YAML + corps Markdown | Oui |
| `*.base` | Une vue de base de données sur des notes (YAML) | Oui |
| `index.md` | La table des matières gérée d'un dossier (nom réservé) | Oui, avec précaution — voir [index.md](#indexmd-table-des-matières-dun-dossier) |
| `log.md` | Nom réservé, actuellement inutilisé | Ne pas toucher |
| images, PDF, … | Pièces jointes | Non (binaire) |
| `.plainva/` | Le dossier interne de Plainva (sauvegardes, état) | **Non — ne jamais toucher** |

Les noms réservés `index.md` et `log.md` ne sont jamais des notes ordinaires ; ne créez pas de contenu normal sous ces noms.

Les fichiers et dossiers dont le nom commence par un point — comme `.notes.md` ou `.attachments/` — font partie du vault : Plainva les garde dans son index et les synchronise comme tout autre fichier, mais ne les affiche pas, comme Obsidian. Ils n’apparaissent dans aucune recherche, liste de fichiers, graphe, suggestion, liste de rétroliens, liste de tags ou de tâches, ni base de données. Un lien qui en nomme un l’ouvre quand même. Le dossier `.plainva/` de Plainva et le dossier `.obsidian/` d’Obsidian gardent leurs propres règles.

---

## Notes (`.md`)

Une note est un fichier Markdown. Un bloc de frontmatter YAML optionnel (entre deux lignes `---`) tout en haut contient ses propriétés ; le corps Markdown suit.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

Un bloc peut être vide : `---` directement suivi de `---` est un bloc sans propriétés, et non deux séparateurs — le texte de la note commence à la ligne suivante. Plainva ne laisse aucun bloc vide derrière lui : lorsque la dernière propriété est supprimée, les deux lignes `---` disparaissent avec elle. Elles ne restent que si le texte lui-même commence par une ligne `---`, qui serait sinon lue comme le début d'un bloc. Un bloc qui ne contient plus qu'un commentaire reste, avec le commentaire.

Un bloc que Plainva ne peut pas lire comme des propriétés est laissé tel quel : du texte entre les deux lignes `---` qui n'est pas du YAML, ou du YAML qui est une liste au lieu de lignes `clé: valeur`. Une seule ligne de texte, un nombre ou un ensemble (`!!set`) entre les deux lignes est aussi un tel bloc : la recherche, les liens et les bases de données n'en lisent aucune propriété non plus. **Propriétés** l'indique au lieu de n'afficher aucune propriété, et modifier une propriété d'une telle note — là, dans une base de données, sur un tableau d'affichage, dans la liste des tâches, ou son icône et sa couleur — ne change rien, et Plainva le dit : **La propriété n'a pas pu être enregistrée**, suivi de la raison. Corrigez le bloc dans le texte de la note, et la modification passe. Une seule valeur d'une forme inattendue ne rend pas un bloc illisible : Plainva la lit telle qu'elle est écrite — un `tags:` vide est une note sans tags, un nombre parmi les tags (`- 2024`) est le tag `2024`, un nombre comme `title` est ce titre, et un `timestamp` qui est une date est une propriété comme une autre. `tag` et `alias` au singulier sont des propriétés ordinaires — comme dans Obsidian depuis la 1.9 —, une étiquette n'est donc que ce qui figure sous `tags`.

### Champs de frontmatter OKF

Plainva suit OKF (Open Knowledge Format), une convention minimale — actuellement en **version 0.2**. Un seul champ de premier niveau est obligatoire, tout le reste est facultatif :

| Champ | Type | Signification |
|---|---|---|
| `type` | chaîne | Quel genre de document c'est (`Note`, `Daily Note`, `Project`, …). Le seul champ qu'OKF exige réellement. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | voir plus bas | Les champs de confiance et de cycle de vie d'OKF 0.2 — tous facultatifs ; voir « Confiance et cycle de vie » juste après cette section. |
| `okf_version` | chaîne | **Uniquement dans l'`index.md` racine** : la version de la convention que suit tout le vault, p. ex. `"0.2"` (entre guillemets pour que YAML la garde comme chaîne). Plainva écrivait autrefois ce champ dans chaque note jusqu'à OKF 0.1 ; depuis la 0.2, ce n'est plus le cas. Les entrées existantes ne sont pas une erreur — la mise à niveau du bundle peut les retirer sur demande. |

Un fichier **sans** `type` s'ouvre quand même normalement ; il est simplement « non conforme à OKF ». Un `okf_version` absent d'une note — ou encore présent dans l'une d'elles — n'est pas une infraction. Quand vous créez une nouvelle note, ajouter `type` est une bonne pratique — rien de plus n'est nécessaire. Voir [OKF](OKF.md) pour la justification complète.

### Confiance et cycle de vie (OKF 0.2)

OKF 0.2 ajoute cinq champs **facultatifs** de premier niveau avec lesquels une note dit d'où elle vient, si quelqu'un l'a relue, et si elle tient toujours. Plainva les lit tous ; il les écrit selon des règles fixes (voir plus bas).

| Champ | Forme | Signification |
|---|---|---|
| `generated` | objet `{ by, at }` | Qui a produit la note et quand. `at` est un instant ISO 8601 en UTC (`2026-08-21T10:11:12Z`). |
| `verified` | liste de `{ by, at }` | Qui a relu la note. Une liste, car chaque relecture est ajoutée — l'historique des relectures reste ; la plus récente compte. |
| `sources` | liste de `{ resource, id?, title?, … }` | Ce à partir de quoi la note a été faite. `resource` est un identifiant (une URL, `mid:<Message-ID>` d'un e-mail, un chemin de fichier) ; d'autres clés sont autorisées. |
| `stale_after` | date (`2026-12-31`) ou instant | À partir de quand le contenu est considéré comme périmé. Pure information — Plainva affiche un indice et ne change rien. |
| `status` | `draft` \| `stable` \| `deprecated` | L'état de cycle de vie. Exactement ces trois valeurs ; `draft` et `deprecated` apparaissent comme un badge, `stable` reste silencieux. |

**Acteurs** (`by` dans `generated` et `verified`) suivent une convention : une personne est `human:<nom>`, un programme est `<producteur>/<version>`. Plainva écrit `plainva-import/<version>`, `plainva-mail-capture/<version>`, `plainva-task-sync/<version>` et, pour l'IA, `plainva-ai/<modèle>` — et, pour une relecture, `human:<votre nom>`. Quand un autre rédacteur crée la note, elle porte son identifiant sur cet appareil : `mcp:<client>` pour un programme passant par le serveur MCP de Plainva, `acp:<agent>` pour un agent externe, `script:<nom>` pour un script.

Exemple d'une note importée, relue par la suite :

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Règles d'écriture — qui définit quoi :**

- `generated` et `sources` ne sont écrits que par les chemins d'écriture **machine** de Plainva : l'importeur (un instant par exécution ; le rapport d'import le porte aussi), la capture d'e-mails (avec `sources: [{ resource: "mid:<Message-ID>" }]` quand le message a un Message-ID stable), la synchronisation des tâches (seulement quand elle crée une note — une synchronisation ultérieure laisse le tampon tranquille), **Conserver comme note** sur une réponse de l'IA (avec les pages, notes et images lues comme `sources`), et chaque note et entrée de base de données que l'IA, un programme passant par le serveur MCP ou un script crée comme brouillon — que vous créiez le brouillon ou qu'il soit créé aussitôt avec **Appliquer directement** (avec `sources` là où le brouillon en nomme). Une note créée par un agent externe ne porte que `generated`. Une modification d'une note existante ne tamponne jamais.
- `verified` n'est écrit que par **Marquer comme relue** (bureau : la section **Confiance et provenance** du panneau des propriétés ; téléphone : la feuille de contexte de la note) — et il ajoute au lieu d'écraser.
- L'éditeur ne touche jamais lui-même à aucun de ces champs, et **les notes existantes ne sont jamais tamponnées après coup**. Un champ manquant signifie simplement : aucune affirmation.
- `status` et `stale_after` sont à vous de définir (comme propriété ou directement dans le frontmatter). Une valeur en dehors de `draft`/`stable`/`deprecated` — disons la colonne `status: Open` d'une base de tâches — n'**est pas** un état de cycle de vie mais une propriété ordinaire ; Plainva n'affiche aucun badge pour elle.
- Les outils et scripts qui créent des notes devraient définir `generated` avec leur propre acteur (`<votre-outil>/<version>`) et faire survivre inchangés les champs de confiance qu'ils ne connaissent pas.

### Sérialisation des valeurs de propriété

Chaque clé de frontmatter est une propriété. Écrivez la valeur dans la forme YAML native de son type :

| Type de propriété | Forme YAML | Exemple |
|---|---|---|
| Texte | chaîne scalaire | `title: Hello` |
| Nombre | nombre | `priority: 3` |
| Case à cocher | booléen | `done: true` |
| Date | chaîne de date ISO | `due: 2026-07-20` |
| Date & heure | chaîne de date-heure ISO | `at: 2026-07-20T14:30:00` |
| Liste | liste YAML de chaînes | `authors: [Ada, Alan]` |
| Tags | liste YAML de chaînes | `tags: [project, active]` |
| Sélection / Statut | chaîne scalaire unique | `status: Done` |
| Sélection multiple | liste YAML de chaînes | `labels: [urgent, later]` |
| URL / E-mail / Téléphone | chaîne scalaire | `site: https://example.org` |
| Relation (simple) | **chaîne** de lien wiki | `project: "[[Project Alpha]]"` |
| Relation (multiple) | liste YAML de chaînes de liens wiki | `related: ["[[A]]", "[[B]]"]` |

La valeur « active » d'une propriété Sélection/Statut est simplement ce scalaire brut. La *palette des options autorisées* et leurs couleurs ne vivent **pas** dans la note — elles vivent dans la `.base` qui la régit (voir [Options et couleurs](#options-et-couleurs)). Cela garde la note 100 % native d'Obsidian.

> Mettez les valeurs de lien wiki entre guillemets (`"[[X]]"`). Un `[[X]]` sans guillemets est une séquence de flux YAML et ne sera pas analysé comme vous le souhaitez.

### L'espace de noms `plainva:` dans les notes

Les extras de note propres à Plainva sont regroupés sous une seule clé `plainva:` afin que les autres éditeurs puissent les ignorer :

| Clé | Valeur | Signification |
|---|---|---|
| `icon` | grapheme emoji, ou `lucide:<nom-kebab>` | Icône du document (façon Notion) |
| `icon_color` | couleur hex (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Teinte pour une icône `lucide:` (les emojis l'ignorent) |
| `header_color` | couleur hex | Bandeau d'en-tête pleine largeur |
| `tasks` | `false` | Exclut les cases à cocher de cette note de la [vue Tâches](Tasks.md) |
| `templateFor` | liste de liens wiki vers des fichiers `.base` | Associe un **modèle** aux bases de données listées (pertinent seulement pour les notes à l'intérieur du dossier de modèles) |
| `pim` | correspondance (voir plus bas) | Ancre reliant la note à un événement de calendrier, une tâche ou un e-mail externe |
| `events` | liste de correspondances (voir plus bas) | Relie une entrée de base de données au rendez-vous sous lequel elle a été inscrite au calendrier |
| `ai` | mapping `{cloud, web}`, chacun `allow` ou `deny` | Règle de confidentialité IA de cette note (voir ci-dessous) |

Toutes sont facultatives. Si vous n'en écrivez aucune, omettez entièrement la clé `plainva:`. Les valeurs invalides sont ignorées à la lecture, jamais traitées comme une erreur.

`pim` est l'ancre des intégrations PIM (voir [Calendrier & tâches externes](Calendar_and_Tasks.md) et [Capture d'e-mails](Email_Capture.md)). C'est une petite correspondance écrite par Plainva quand une note reflète un objet externe : `uid` plus l'origine, et selon le genre `calendar` (notes de réunion), `kind: task` + `list` (tâches synchronisées) ou `kind: email` + `mailbox` (e-mails capturés). Les outils doivent la préserver inchangée ; supprimer l'ancre détache simplement la note de son objet distant (rien n'est supprimé à distance par cette action). Exemple :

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

**Ce qui décrit l'origine.** Pour une tâche, ce qui compte, ce sont `uid` et `list` — un `uid` est unique chez UN fournisseur, pas à travers deux. `provider` (`google`, `microsoft`, `caldav`) et `identity` (l'identité de compte vérifiée, quand le fournisseur en propose une) le précisent davantage, et les deux survivent à une reconnexion. `account` est l'identifiant de compte LOCAL : Plainva continue de l'écrire pour que les anciennes versions puissent lire l'ancre, mais ne le compare plus — il est frappé à neuf à chaque connexion, ce qui explique précisément pourquoi un compte reconnecté importait autrefois ses tâches une seconde fois. Si vous écrivez vous-même des ancres, définissez `uid` et `list` ; `provider`/`identity` sont recommandés, `account` n'est pas nécessaire. Plainva ajoute `recurring: true` à une ancre de tâche dès qu'il a vu le fournisseur faire revenir la tâche (terminée, puis rouverte sous le même `uid` avec une date ultérieure — ou, lorsque le fournisseur indique lui-même que la tâche se répète, comme le fait un rappel sur l'iPhone, simplement ouverte sous le même `uid` avec une date ultérieure). Cette clé est purement informative, n'est jamais comparée et peut être supprimée.

**Le nom de fichier ne fait pas partie de l'identité.** Une tâche reflétée porte le nom de son titre (`<titre>.md`, à titre égal `<titre> 2.md`, etc.) ; l'association se fait uniquement par l'ancre. Les outils peuvent renommer et déplacer le fichier tant que l'ancre reste. Les noms de la forme `<titre> — <16 ou 64 chiffres hexadécimaux>.md` proviennent des versions de Plainva du 12 au 24 septembre 2026 : les chiffres sont le début d'un SHA-256 sur fournisseur, identité, liste et `uid`. La vue des tâches propose une fois de les renommer d'après leur titre — seulement si les chiffres correspondent à l'ancre du même fichier.

`events` est écrit par **Ajouter au calendrier** (voir [Calendrier & tâches externes](Calendar_and_Tasks.md)) : une correspondance par rendez-vous sous lequel l'entrée a été inscrite au calendrier. Exemple :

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

`uid` est l'identifiant du rendez-vous chez le fournisseur, `account` l'identifiant local du compte et `calendar` le calendrier dans lequel il a été créé. `dateField` nomme la propriété qui porte la date de l'entrée : quand le rendez-vous est déplacé, Plainva y écrit la nouvelle date. `start` est la date (`YYYY-MM-DD`) ou la date et l'heure (`YYYY-MM-DD HH:MM`) écrites là en dernier, à l'heure locale de l'appareil qui les a écrites. `at` est le début du rendez-vous comme instant en UTC, à la minute, exactement sous la forme `YYYY-MM-DDTHH:MM:00Z`. Plainva ne l'écrit que pour un rendez-vous avec heure dont le début est un instant fixe, et jamais pour un rendez-vous sur la journée entière ni pour un rendez-vous sans fuseau horaire propre. Un déplacement se juge à `at` : le même rendez-vous lu dans un autre fuseau horaire n'est donc pas un déplacement. Plainva ne prend `at` que du rendez-vous lui-même, jamais de `start`.

Les outils doivent laisser `at` inchangé. Une entrée sans `at` a été écrite avant que `at` n'existe : Plainva compare `start` à l'heure du rendez-vous et, là où elles concordent, complète `at` à partir du rendez-vous. Une valeur qui n'a pas exactement cette forme compte comme absente. Une valeur de cette forme mais changée pour un autre instant ne se distingue pas d'une vraie : la synchronisation suivante la prend pour un déplacement et écrit la date réelle du rendez-vous, `start` et `at`. La valeur changée ne devient jamais la date. Modifier à la main la propriété de date ou `start` n'écrit rien dans le rendez-vous. Si l'entrée porte `at`, la synchronisation suivante laisse les deux jusqu'à ce que le rendez-vous lui-même soit déplacé. Sans `at` (un rendez-vous sur la journée entière, un rendez-vous sans fuseau horaire propre, une entrée plus ancienne), Plainva compare `start` à l'heure du rendez-vous et, là où elles diffèrent, réécrit la date du rendez-vous. Une entrée sans `uid` ou `dateField` valide est ignorée. Retirer une entrée de `events` détache seulement la note de son rendez-vous ; rien n'est supprimé chez le fournisseur.

`templateFor` est le contrat de champ de l'association de modèle (voir [bases de données](Databases_Base.md)) : sur une note à l'intérieur du dossier de modèles, il liste les bases de données dont le menu **Entrée** affiche le modèle par défaut. Les valeurs sont des liens wiki complets, extension `.base` incluse — nus (`"[[Tasks.base]]"` correspond au fichier de ce nom dans n'importe quel dossier, et survit donc à un simple déplacement de dossier) ou qualifiés par un chemin (`"[[Projekte/Tasks.base]]"` correspond exactement à ce chemin). Plainva écrit des liens nus et ne les qualifie que lorsque deux fichiers `.base` de même nom existent. Un scalaire à la place d'une liste est toléré. Quand un élément est créé à partir du modèle, `templateFor` — contrairement aux autres clés `plainva:` — n'est **pas** copié dans la nouvelle note.

### Règle de confidentialité IA (`plainva.ai` et `.agent/`)

`plainva: { ai: … }` indique où le contenu de la note peut aller quand l'IA intervient :

- `cloud: deny` — jamais vers un destinataire IA dans le cloud : ni le texte, ni le titre, le nom de fichier, le texte d'un lien ou un résumé. Les modèles locaux de l'appareil restent autorisés.
- `web: deny` — jamais dans une tâche qui utilise aussi le web.

```yaml
plainva:
  ai:
    cloud: deny
```

Les règles pour des dossiers entiers se trouvent dans `.agent/policy.yml`. La valeur propre de la note l'emporte, sinon la règle de dossier la plus proche :

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Outre `cloud` et `web`, un dossier peut porter `write: direct` — **Modifier sans demander** : l'assistant IA peut y modifier et créer des notes directement. `write: ask` le retire pour un sous-dossier ; sans la clé, chaque dossier demande. Ce n'est pas une règle de confidentialité et elle ne figure dans aucune note.

`true`/`false` valent `allow`/`deny` ; toute autre valeur est ignorée et n'ouvre jamais rien. Le reste du dossier caché `.agent/` — skills (`skills/<name>/SKILL.md`), mémoire et notes de conversation — appartient à l'assistant de Plainva. Plainva ne suit un fichier nouveau ou modifié à cet endroit qu'après l'approbation de l'utilisateur sur cet appareil ; un outil ne devrait donc écrire dans `.agent/` que si l'utilisateur demande exactement cela.

### La mémoire de l'assistant (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Deux fichiers Markdown contiennent ce que l'assistant doit savoir sur l'utilisateur : `.agent/active_memory.md` accompagne chaque nouvelle conversation, `.agent/MEMORY.md` est consulté quand une question en a besoin. Une entrée est un élément de liste de premier niveau (`-`, `*` ou `+`) ; les lignes indentées la prolongent, les titres regroupent les entrées, et un bloc YAML en tête de fichier ainsi que les blocs de code délimités sont ignorés. Ce que Plainva sait d'une entrée figure dans un seul commentaire HTML placé derrière elle :

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — le jour où l'entrée a été ajoutée (`YYYY-MM-DD`).
- `by` — `user`, ou `assistant` pour un brouillon que l'utilisateur a accepté.
- `source` — le titre de la conversation d'où vient un brouillon.
- `deny` — `cloud`, `web` ou les deux : les destinataires dont l'entrée est tenue à l'écart, comme pour une note.

Un outil qui écrit une entrée la limite à une ligne de 500 caractères au plus et laisse tels quels les commentaires des autres entrées. Un commentaire endommagé — non fermé, présent deux fois, ou nommant une règle que Plainva ne connaît pas — tient l'entrée à l'écart de tous les modèles. Une entrée sans commentaire n'a pas de règle propre ; un outil ne doit donc jamais supprimer le commentaire d'une entrée qu'il réécrit. Ce que l'assistant doit faire n'est pas écrit ici : les règles sont des lignes de `AGENTS.md`.

### Le journal d'apprentissage (`.agent/logs/learning.md`)

Une ligne pour tout ce qui a été accepté à partir d'une suggestion de l'assistant — une nouvelle compétence, d'autres instructions pour une compétence, une règle dans `AGENTS.md` — et pour chaque retour à une version antérieure d'une compétence : la date et l'heure à la minute près, ce qui a changé et le titre de la conversation d'où cela provient. Plainva ajoute des lignes et n'en relit aucune.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

Le fichier est une liste sous un titre et peut être raccourci ou supprimé. Il ne contient aucun mot du modèle qui a fait la suggestion, et jamais son nom. Au-delà de 100 000 caractères, Plainva retire les lignes les plus anciennes de la liste.

### Liens

- **Lien wiki :** `[[Nom de la note]]` — résolu par nom de note à travers tout le vault. Avec une ancre de titre : `[[Note#Section]]` — un clic ouvre la note **à ce titre** ; `[[#Section]]` saute dans la note courante, et un slug à la GitHub (`[[Note#cool-header]]`) se résout aussi. Avec une référence de bloc : `[[Note#^id]]` pour une ligne qui se termine par `^id`. Avec un texte d'affichage : `[[Note|texte affiché]]`.
- **Comment la cible d'un lien wiki est résolue** — de la même façon pour un clic, une inclusion, une relation, le graphe et les backlinks, sur le bureau comme sur le téléphone. Dans cet ordre : (1) un chemin explicite — `/Dossier/Note` depuis la racine du vault, `./Note` ou `../Dossier/Note` depuis le dossier de la note contenant le lien — et rien d'autre pour une telle cible ; (2) le chemin du vault tel qu'il est écrit — un fichier orthographié exactement ainsi —, puis la note à ce chemin (`.md`) ; (3) la fin du chemin d'une note : le nom de fichier seul ou précédé de dossiers (`Clients/Lettre` trouve `Projets/Clients/Lettre.md`) ; (4) un fichier qui n'est pas une note (`plan.pdf`, `Tasks.base`, `LICENSE`), par son chemin ou par la fin de son chemin — après les notes, si bien qu'une cible sans extension désigne une note dès qu'il en existe une ; (5) le `title` des propriétés d'une note. Les noms sont comparés sans tenir compte de la casse, et la forme composée et la forme décomposée d'une lettre comptent comme le même nom. Si plusieurs fichiers correspondent : d'abord la graphie telle qu'elle est écrite, puis le chemin lu depuis le dossier de la note contenant le lien (pour un nom seul, la note voisine), puis le chemin le plus court, puis l'ordre alphabétique. Les étapes 1 à 4 sont aussi la manière dont Obsidian trouve un fichier, même s'il peut en choisir un autre quand plusieurs portent le même nom ; un lien par `title` (étape 5) ne fonctionne que dans Plainva — c'est pourquoi les sélecteurs de Plainva écrivent le nom de fichier.
- **Lien Markdown :** `[texte](cible)`. La cible est lue d'abord depuis le dossier de la note contenant le lien — le fichier orthographié exactement ainsi, puis la note à ce chemin (`.md`) ; s'il n'y a rien à cet endroit, elle est résolue comme la cible d'un lien wiki (étapes 2 à 5 ci-dessus : le chemin depuis la racine du vault, la fin d'un chemin, un fichier qui n'est pas une note, le `title`). Un chemin explicite — `/Dossier/Fichier`, `./Fichier`, `../Dossier/Fichier` — désigne un seul endroit, et rien d'autre n'est essayé pour lui. Une cible qui se termine par `/` désigne un dossier et mène à son `index.md`. L'encodage en pourcentage est décodé (`Ma%20lettre.md`), les chevrons et un titre sont lus comme dans CommonMark (`[x](<Ma lettre.md> "Titre")`), et le premier `#` écrit commence un fragment : avec `[texte](#cool-header)` ou `[texte](autre.md#cool-header)` le clic arrive sur le titre ; un `#` qui fait partie d'un nom de fichier s'écrit `%23`. Les liens dans chacun des trois formats d'Obsidian — chemin le plus court, chemin relatif, chemin absolu dans le vault — sont résolus ainsi ; lorsqu'un fichier se trouve au chemin depuis le dossier de la note contenant le lien et un autre au même chemin depuis la racine du vault, Plainva prend le premier, comme le fait un lecteur Markdown en dehors de l'application. Plainva écrit lui-même des liens Markdown relatifs, encodés en pourcentage (aperçus de dossier, aperçus préparés). La réponse est la même pour un clic, le graphe et les backlinks, sur le bureau et sur le téléphone.
- **Les backlinks** sont dérivés automatiquement, y compris depuis les liens wiki du frontmatter (c'est ce qui fait apparaître les relations comme des backlinks).

---

### Dépendances (`blockedBy`)

Une propriété de note ordinaire — hors de l'espace de noms `plainva:` — conforme à la **RFC 9253**, le vocabulaire qu'écrit aussi le plugin TaskNotes :

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # lien wiki vers le prédécesseur
    reltype: FINISHTOSTART        # vocabulaire de la RFC 9253
    gap: P1D                      # décalage facultatif, ISO 8601
```

- N'enregistrez **qu'une seule direction** (le successeur nomme ses prédécesseurs). L'inverse est déduit ; une paire enregistrée, ce sont deux faits qui peuvent se contredire.
- `reltype` peut valoir `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` ou `STARTTOFINISH`. Plainva **n'évalue et ne dessine que `FINISHTOSTART`** ; les autres sont conservés tels quels.
- `gap` est une durée ISO-8601, facultative.
- N'écrivez pas de cycle. Plainva le refuse et nomme le chemin qu'il fermerait.

## Bases de données (`.base`)

Un fichier `.base` est du YAML. Il stocke une *vue* sur des notes — quelles notes (sources), comment les afficher (vues), comment filtrer et trier, et le schéma des colonnes. Il ne stocke **aucune valeur de note**. Le format est compatible avec le plugin Bases d'Obsidian.

### Règles strictes — en enfreindre une fait rejeter le fichier entier par Obsidian

- **Seulement ces clés de premier niveau :** `filters`, `formulas`, `properties`, `summaries`, `views`. N'ajoutez jamais une autre clé de premier niveau. (Historiquement, une clé `columns:` de premier niveau cassait chaque fichier — ne réintroduisez pas ce motif.)
- **Chaque vue a besoin d'un `name` en chaîne non vide.**
- **Un objet `filters` porte exactement un de `and` / `or` / `not` à chaque niveau** — jamais deux côte à côte.

Plainva lui-même répare les anciens fichiers qui enfreignent les deux dernières règles la prochaine fois qu'il les enregistre, mais un outil qui écrit directement doit les respecter dès le départ.

### Identifiants de propriété : quand utiliser le préfixe `note.`

C'est ce qui trompe le plus, donc c'est explicite :

| Où | Forme | Exemple |
|---|---|---|
| Clés de la map `properties:` | préfixée | `note.status`, `file.name` |
| Liste `order:` d'une vue | préfixée | `[file.name, note.status]` |
| `sort[].property` d'une vue | préfixée | `note.due` |
| À l'intérieur des expressions de **filtre** | **nue (bare)** | `status == "Done"` |
| À l'intérieur des sous-clés `plainva` (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **nue (bare)** | `groupBy: status` |

Règle empirique : les champs structurels *tournés vers Obsidian* utilisent `note.<key>` (et `file.<x>` pour les champs intégrés comme `file.name`, `file.folder`, `file.mtime`) ; tout ce qui est à l'intérieur d'une **formule de filtre** ou d'un **bloc `plainva`** utilise la clé de frontmatter nue.

### Clés de premier niveau

- **`filters`** — quelles notes appartiennent à cette base de données. Dans Plainva, cette clé ne contient que les **sources** (dossier/tag) ; les conditions de propriété sont stockées par vue, sous `views[i].filters`. Voir [Filtres](#filtres).
- **`properties`** — le schéma des colonnes, indexé par identifiant de propriété. Les sous-clés natives d'Obsidian comme `displayName` (l'étiquette d'en-tête de colonne) sont autorisées et préservées ; toute la richesse de Plainva vit sous `properties[id].plainva`.
- **`views`** — une liste ordonnée de vues. Chacune a besoin d'un `name` et d'un `type`.
- **`formulas`** — une fonctionnalité d'Obsidian. Plainva ne les crée pas mais les préserve sans les modifier.

### La carte des sous-clés `plainva:`

Tout ce qui est spécifique à Plainva est namespacé. Trois emplacements :

**`properties[<note.key>].plainva`** — par colonne :

| Clé | Valeur | Signification |
|---|---|---|
| `input` | un des types de saisie ci-dessous | Le type de champ de la colonne |
| `options` | liste d'objets d'option | Valeurs sélectionnées pour sélection/statut/sélection multiple |
| `relationBase` | chemin `.base` relatif au vault | Base de données cible de la relation (voir [Relations](#relations-le-contrat-à-deux-faces)) |
| `relationLimit` | `one` | Cardinalité : lien unique. Omettre pour illimité. |
| `reverseOf` | `{ base, property }` | Marque une colonne de **relation inverse calculée** (pas d'`input`) |
| `rollup` | `{ through, of, fn, where }` | Marque une colonne d'**agrégation calculée** (pas d'`input`) — voir ci-dessous |
| `previousKeys` | liste d'anciennes clés nues (max. 8) | Trace de renommage : un commentaire ancré à cette colonne la retrouve après un renommage. À conserver ; ne jamais inventer d'entrées. |

**`views[i].plainva`** — par vue :

| Clé | Valeur | Signification |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Type de vue exclusif à Plainva (voir ci-dessous) |
| `groupBy` | clé de propriété nue | Colonne de regroupement du board |
| `dateField` | clé de propriété nue | Date de début du calendrier/de la chronologie |
| `endField` | clé de propriété nue | Date de fin de la chronologie |
| `coverImage` | clé de propriété nue | Propriété d'image de couverture de la galerie |
| `subItemsProperty` | clé de propriété nue | Colonne parente de l'auto-relation pour l'imbrication des sous-éléments |
| `widths` | map id → px | Largeurs de colonnes |
| `dateFormat` | chaîne | Format de date par vue (`default` est implicite — l'omettre) |
| `boardColorMode` | `column` | Board : teinter toute la colonne avec la couleur de son groupe (`chip` — seulement la puce de l'en-tête — est implicite ; à omettre) |
| `boardLaneBy` | clé de propriété nue | Couloirs du board : le second axe de regroupement |
| `boardWipLimits` | map valeur de groupe → nombre | Board : limite de travaux en cours par colonne |
| `colorBy` | clé de propriété nue | Les barres de la chronologie et les cartes du board prennent la couleur d'option de cette propriété (sur le board, la couleur propre de la note l'emporte) |
| `pinboardOrder` | liste de chemins relatifs au vault | Ordre manuel des cartes du tableau d'affichage NON épinglées |
| `pinboardPinned` | liste de chemins relatifs au vault | Cartes épinglées ; l'ordre de la liste est l'ordre de la section |
| `pinboardFilterBy` | `tags` ou une clé de sélection multiple nue | Source des libellés de la barre de puces du tableau d'affichage (`tags` est implicite — l'omettre) |

Outre le bloc `plainva`, une vue peut porter un objet natif **`views[i].filters`** — les **conditions de propriété par vue** (même grammaire à racine unique `and`/`or`/`not` que le `filters` de premier niveau). Plainva y stocke les conditions de propriété, un ensemble par vue, de sorte que chaque vue filtre indépendamment ; le `filters` de premier niveau ne conserve alors que les sources. Obsidian applique `views[i].filters` par vue nativement.

**`views[0].plainva`** — clés valables pour tout le fichier, autorisées **seulement sur la première vue** :

| Clé | Valeur | Signification |
|---|---|---|
| `fileIconColor` | couleur hex | Teinte de l'icône de la base de données (arborescence/onglets/en-tête) |
| `newItemFolder` | dossier relatif au vault | Où le bouton « Nouveau » stocke les nouveaux éléments |
| `newItemTemplate` | chemin `.md` relatif au vault | Modèle par défaut pour les nouveaux éléments |
| `contextFilters` | liste de clés de propriété nues | Filtres d'auto-référence (« cette note ») — voir plus bas |
| `taskList` | `"<ID de compte> <ID de liste>"` | Liste de tâches du fournisseur où les nouvelles tâches sont aussi créées — voir plus bas |

`contextFilters` est l'équivalent, chez Plainva, du filtre « cette page » de Notion. Chaque entrée est une clé de propriété ; quand la base de données est intégrée dans une note, ses lignes sont filtrées sur cette note hôte via cette propriété (la portée est résolue via l'index des liens : une propriété porteuse de lien — relation ou simple lien wiki — fait correspondre les lignes qui pointent vers l'hôte, une colonne de relation inverse calculée fait correspondre ce vers quoi l'hôte pointe). Il n'est délibérément **pas** écrit dans les `filters` natifs, de sorte qu'Obsidian l'ignore et affiche toutes les lignes ; ouvert de façon autonome dans Plainva, il est également abandonné (faute d'hôte) et affiche toutes les lignes. Plusieurs entrées se combinent avec un ET logique.

`taskList` indique la liste de tâches chez le fournisseur où une tâche **créée dans Plainva** est aussi créée (Google Tasks, rappels iCloud, Microsoft). La valeur est l'ID de compte et l'ID de liste séparés par le **premier** espace — un ID de liste CalDAV peut lui-même contenir des espaces. Sans cette clé, une nouvelle tâche reste une simple note. Si la valeur ne se résout plus (compte supprimé, liste supprimée), Plainva se comporte comme si la clé était absente plutôt que de deviner une autre liste. Obsidian l'ignore.

### Types de saisie

`plainva.input` est un des suivants :

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Une colonne **inverse** calculée n'a **pas** d'`input` — elle est identifiée uniquement par `reverseOf`.
Une colonne **`rating`** garde dans le fichier un simple **nombre** — `humeur: 4` — et s'affiche en points. Deux sous-clés optionnelles le pilotent :

```yaml
    note.humeur:
      plainva:
        input: rating
        ratingMax: 5        # 1 à 10, par défaut 5
        ratingGlyph: "★"      # un caractère, par défaut un point
```

Le tri et le filtre sont ceux de `number`. Obsidian ne connaît pas `rating` et affiche la colonne comme un nombre — ce qu'elle est.

**`file.day`** est un champ virtuel : le jour que représente le **nom de fichier** d'une note quotidienne, selon le dossier et le format du vault. Il ne figure dans **aucune** note, il est calculé à l'interrogation et il est en lecture seule ; le seul endroit où il sert est le `dateField` d'une vue calendrier ou frise. Obsidian ne le connaît pas — une vue qui l'utilise y reste vide.

### Agrégation

Une colonne **d'agrégation** n'a **pas** non plus d'`input`. Elle calcule une valeur à partir des notes vers lesquelles pointe une colonne de lien de CETTE base de données :

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # une colonne de relation OU inverse de cette base de données
        of: status             # une propriété des notes liées
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` est l'un de : `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` n'est omis que pour `count`. `where` n'est autorisé que pour `countWhere` et `percentWhere`, où il est obligatoire.
- Un opérande vide (`value: ""`) est l'opérateur est-vide, exactement comme dans les filtres.
- **La valeur ne vit dans aucun fichier.** Ne l'écrivez jamais dans le frontmatter — elle est recalculée à chaque requête, et une valeur écrite serait fausse dès la première modification.
- Une agrégation incomplète ou inconnue est **abandonnée** à la lecture plutôt que traitée comme une erreur : la colonne reste vide, le fichier s'ouvre.
- Obsidian ne connaît pas la clé et affiche la colonne vide. Le fichier reste valide.

### Options et couleurs

Les colonnes Sélection/Statut/Sélection multiple peuvent porter une liste d'options sélectionnées. Chaque option :

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` est un **nom de palette**, pas une couleur CSS. Noms valides : `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Une couleur inconnue retombe sur une couleur dérivée de la valeur.

### Types de vue

`views[i].type` sur le disque est un type natif d'Obsidian. Les rendus exclusifs à Plainva sont écrits comme `type: table` plus un indice `plainva.render`, de sorte qu'Obsidian les dégrade en simple tableau :

| Vous voulez | `type` sur le disque | `plainva.render` |
|---|---|---|
| Tableau | `table` | — |
| Liste | `list` | — |
| Galerie | `cards` | — |
| Board | `table` | `board` |
| Calendrier | `table` | `calendar` |
| Chronologie | `table` | `timeline` |

### Filtres

`filters` sélectionne quelles notes sont dans la base de données et les restreint.

**Les conditions de source** décident de l'appartenance :

- Dossier : `file.folder == "Path/To/Folder"` (relatif au vault ; le dossier racine est `""`).
- Tag : `file.hasTag("project")` (sans `#` en tête).

Plusieurs sources sont simplement plusieurs entrées. Aucun `filters` du tout = toutes les notes du vault.

**Où vivent les conditions de propriété :** au niveau du fichier, `filters` s'applique à toutes les vues. Plainva stocke au contraire les conditions de propriété **par vue** dans `views[i].filters` (même structure à racine unique) et ne conserve que les sources au niveau du fichier, de sorte que chaque vue puisse filtrer indépendamment. Les deux formes sont valides pour Obsidian ; un outil peut écrire l'une ou l'autre. Un ancien fichier avec des conditions de propriété au niveau du fichier fonctionne toujours — Plainva les répartit dans chaque vue au prochain enregistrement.

**Les conditions de propriété** utilisent des noms de propriété nus et ces opérateurs :

| Opérateur | Expression |
|---|---|
| égal à | `status == "Done"` |
| différent de | `status != "Done"` |
| contient | `contains(labels, "urgent")` |
| ne contient pas | `!contains(labels, "urgent")` |
| supérieur / inférieur | `priority > "2"`, `priority < "5"` |
| au moins / au plus | `priority >= "2"`, `priority <= "5"` |
| est vide | `status == ""` |
| n'est pas vide | `status != ""` |

**Structure (à racine unique !) :** un de `and` / `or` / `not`, dont les entrées sont des chaînes de condition — ou un niveau d'objets de groupe imbriqués `{and:[...]}` / `{or:[...]}` (groupes façon Notion). Exemple combinant une source, une condition et un groupe OR :

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Une `.base` complète et annotée

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # source: notes in the Projects folder
properties:
  note.status:                             # column id is note.-prefixed
    displayName: Status                    # optional Obsidian column label
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # first view: also carries file-wide keys
    name: All projects                     # every view needs a name
    order: [file.name, note.status]        # order uses note.-prefixed ids
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # a board is a native table + render hint
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy uses the BARE key
```

---

## Relations (le contrat à deux faces)

Une relation lie des notes entre elles. C'est la chose la plus sujette aux erreurs à écrire à la main, car elle s'étend sur **trois** endroits. Gardez ces trois cohérents.

1. **La valeur vit dans le frontmatter de la note source**, comme un lien wiki (ou une liste de liens wiki) :

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **La `.base` source déclare la colonne de relation** (`relationBase` = la base de données cible ; `relationLimit: one` pour un lien unique) :

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **La `.base` cible peut montrer l'inverse** avec une colonne **calculée**. Ses valeurs ne sont stockées **nulle part** — elles sont dérivées des liens des notes source :

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Exemple détaillé : Tâches ↔ Projets

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Résultat : dans `Projects.base`, la colonne calculée `tasks` de **Project Alpha** liste « Write proposal », parce que le `project` de cette tâche renvoie vers elle. Notez que `Project Alpha.md` n'a **aucune** clé `tasks:` — le côté inverse est calculé, jamais stocké.

### À NE PAS FAIRE avec les relations

- **N'écrivez pas de valeurs inverses dans les notes.** Une colonne `reverseOf` est calculée. Écrire une clé `tasks:` dans `Project Alpha.md` est incorrect et ne survivra pas à un aller-retour.
- **Assurez-vous que les cibles des liens se résolvent.** `"[[Project Alpha]]"` doit correspondre à un nom de note existant, sinon le lien apparaît comme rompu.
- **Gardez les chemins relatifs au vault**, avec des barres obliques et sans `./` en tête (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` est la clé source nue** (`project`), pas `note.project`.

### Auto-relations et sous-éléments

Pour une relation dont la cible est la même base de données, faites pointer `relationBase` vers cette même `.base`. Pour imbriquer des enfants sous des parents dans une vue tableau, définissez `views[i].plainva.subItemsProperty` sur la clé nue de relation parente. Les cycles sont gérés ; sous-éléments désactivés, les lignes restent plates et les valeurs sont conservées.

---

## `index.md` (table des matières d'un dossier)

`index.md` est un nom réservé pour la table des matières d'un dossier.

- **Seule la `index.md` racine peut porter un frontmatter**, et seulement `okf_version` — la version de la convention que suit le vault (actuellement `"0.2"` ; il marque le vault comme actif pour OKF). Un vault qui déclare encore `"0.1"` est mis à niveau sous **Paramètres → Vault → Maintenance → Format OKF → Version du bundle → Mettre à niveau…** ; le champ `okf_version` hérité peut être retiré des notes à la même étape. Une `index.md` non racine doit être **sans frontmatter** — un frontmatter là-bas est une infraction au nom réservé.
- Une `index.md` **gérée** par Plainva se termine par le marqueur `<!-- plainva:index generated -->` (un commentaire HTML, invisible en mode lecture). Sa présence signifie que Plainva garde le fichier à jour automatiquement. Si vous modifiez un tel fichier à la main, préservez le marqueur (et gardez la forme générée) ou retirez-le délibérément pour reprendre le fichier de façon permanente.
- Les listings générés sont des sections de liens sous la forme `* [Titre](url/relative) - description`.

Si vous générez un aperçu de dossier à la main, le choix sûr est de **ne pas** ajouter le marqueur — alors Plainva ne l'écrasera jamais.

---

### Vues graphe (`plainva.render: "graph"`)

Une vue graphe est stockée comme toute vue non native : `type: table` plus l'indice de rendu. Ses options vivent dans le MÊME espace de noms `views[i].plainva` :

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # clés de propriété de relation dessinées comme arêtes
      graphColorBy: status         # propriété sélection/statut -> couleur du nœud
      graphSizeBy: prio            # propriété nombre -> taille du nœud
      graphShowExternal: true      # inclure les cibles de relation hors de la vue
      graphShowIncoming: true      # inclure les relations d'AUTRES bases de données pointant vers celle-ci (p. ex. les tâches d'un projet)
```

Toutes les clés d'option du graphe sont facultatives ; omettez-les entièrement si elles ne sont pas définies. Obsidian affiche le même fichier comme un simple tableau et ne doit pas produire d'erreur.

Une vue **Board** (`plainva.render: "board"`) peut en outre porter `views[i].plainva.boardColumnOrder` — une liste de clés de colonnes de groupe (`__UNGROUPED__` marque la colonne sans valeur) qui mémorise un ordre de colonnes manuel. Les boards Sélection/Statut réordonnent à la place les `options` de la propriété. Omettez la clé si elle n'est pas définie.

### La vue tableau d'affichage (`plainva.render: "pinboard"`)

Un tableau d'affichage est stocké comme toute vue non native : `type: table` plus l'indice de rendu. Ses clés vivent dans le même espace de noms `views[i].plainva` :

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # ordre manuel des cartes non épinglées
        - "Notes/Groceries.md"
      pinboardPinned:                 # épinglées ; l'ordre de la liste = l'ordre de la section
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # source des libellés de la barre de puces ; omettre = tags
```

Règles : les chemins épinglés ne sont pas répétés dans `pinboardOrder`. Les cartes absentes des deux listes s'affichent en haut, les plus récentes en premier (date de création). Les entrées dont le fichier n'existe plus ou qui ont quitté l'ensemble source sont ignorées et nettoyées au prochain enregistrement. Quand une note est renommée ou déplacée, Plainva met automatiquement à jour les chemins dans les deux listes ; les outils externes doivent faire de même. Obsidian ignore les clés et affiche la vue comme un tableau.

## Ne pas toucher et sécurité

- **`.plainva/`** contient les sauvegardes et l'état interne. N'y lisez jamais de logique de programme et n'y écrivez jamais.
- **`.agent/`** contient les règles IA, les skills et la mémoire de Plainva. Ne le modifiez que si l'utilisateur demande exactement cela, et respectez `cloud: deny` et `web: deny` (voir la règle de confidentialité IA plus haut).
- **Les clés inconnues sont sacrées.** Quand vous réécrivez une `.base` ou une note, reportez chaque clé que vous n'aviez pas l'intention de changer. Plainva lui-même préserve les clés `.base` inconnues via une copie brute interne ; un rédacteur tiers devrait faire de même (analyser → ne changer que ce que vous voulez → sérialiser).
- **Les valeurs changent dans la note, pas dans la `.base`.** Pour définir une cellule, modifiez le frontmatter de la note. La `.base` décide seulement quelles notes et colonnes sont affichées.
- **N'ajoutez pas de clés `.base` de premier niveau** au-delà de `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Encodage :** UTF-8. Nouveaux fichiers : fins de ligne LF, pas de BOM. Une note ou un fichier texte qui a déjà des fins de ligne CRLF ou un BOM les garde — Plainva ne les change pas, et un outil ne devrait pas le faire non plus. Seule exception : un `.base`, que Plainva réécrit, avec des LF et sans BOM, chaque fois que sa configuration change. Un retour chariot seul comme fin de ligne (anciens fichiers Mac) est lu, mais n'est pas conservé : Plainva enregistre un tel fichier avec des LF la première fois qu'il le modifie.

## Voir aussi

- [Notes & Markdown](Notes_and_Markdown.md) — la même matière sous l'angle de l'écriture à la main dans l'application
- [Bases de données (.base)](Databases_Base.md) — les bases de données expliquées pour l'usage quotidien
- [OKF](OKF.md) — `type`, la version du bundle, les champs de confiance d'OKF 0.2, index.md et la conversion du vault

## Bande de couleur / Icône / Tags · note entière

Filtrez par bande de couleur, icône, tags de toute la note ou propriété d’étiquette choisie pour le panneau. Les tags correspondent exactement : #work ne correspond ni à #workshop ni à #work/child. Texte et frontmatter sont réunis. Les valeurs restent disponibles depuis toute la source même sans résultat ; les noms d’icônes inconnus sont conservés.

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

- `ne contient pas`: `!file.tags.contains("#work")`
- `est vide`: `file.tags.isEmpty()`
- `n'est pas vide`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Propriétés de la tâche : heure, priorité, rappel, états

- **Heure d'échéance.** La propriété d'échéance d'une tâche — la colonne de date de la base de tâches, `échéance` dans un vault en français — peut porter une heure : `échéance: 2026-09-21T14:00`. Plainva lit l'heure quel que soit le type de la colonne ; un jour seul (`2026-09-21`) et minuit (`T00:00`) signifient tous deux « pas d'heure ». Une base de tâches créée par Plainva type la colonne en date et heure ; une plus ancienne garde sa simple colonne de date jusqu'à ce que vous acceptiez l'offre unique de changement. Vers Google, Microsoft et CalDAV, une tâche continue de voyager avec son jour seul.
- **Priorité.** Une colonne à sélection dont le nom signifie « priorité » dans l'une des dix langues de Plainva (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). Le rang est la position de l'option : la première = haute, la deuxième = moyenne, la troisième = basse ; vide = aucune. Le libellé des options vous appartient.
- **Exception de rappel.** `remind: off` rend muet le rappel d'une tâche ; `remind: 30` rappelle 30 minutes avant son heure (utile seulement pour une tâche avec une heure). Sans la propriété, les réglages s'appliquent.
- **États de la case à cocher.** `- [ ]` ouverte, `- [x]` terminée, `- [/]` en cours, `- [-]` annulée. En cours compte comme ouverte, annulée comme fermée ; une sous-tâche annulée sort du décompte `file.tasks`. Plainva n'écrit `[/]` et `[-]` que lorsque vous choisissez **Définir l'état**.
- **Marques de priorité sur une case à cocher.** Lues : 🔺 ⏫ (haute), 🔼 (moyenne), 🔽 ⏬ (basse). Écrites : ⏫, 🔼 ou 🔽, placées devant le premier champ daté.

<!-- journal-2026-09-20 -->
## Entrées de journal

- **Où.** Sous un titre de la note quotidienne dont le texte est le titre du journal du vault (réglage **Titre du journal**, valeur par défaut `Journal`) ; le niveau du titre (`#` à `######`) n'a pas d'importance. La section se termine au titre suivant du niveau le plus haut de la note. Les lignes à l'intérieur des blocs de code et des commentaires HTML ne sont pas des entrées.
- **Forme écrite.** `- HH:mm Texte` — heure locale de l'appareil au format 24 heures, un espace, puis le texte. Les lignes suivantes de la même entrée sont des lignes de continuation, indentées jusqu'au texte. Une entrée de tâche porte la case à cocher devant l'heure : `- [ ] HH:mm Texte`.
- **Également lu.** `HH:mm:ss`, une heure à un seul chiffre (`9:05`), les puces `*` et `+`, chaque état de case à cocher (`[ ]`, `[x]`, `[/]`, `[-]`), et les listes avec des lignes vides entre les entrées. Une ligne de liste sans heure n'est pas une entrée et reste inchangée.
- **Ordre.** Les nouvelles entrées sont ajoutées à la fin de la section, avant les lignes vides finales ; la liste garde la puce et l'espacement que la note utilise déjà. Un titre manquant est ajouté avec le texte configuré comme `## Journal` à la fin de la note, à une ligne vide de distance. Aucune ligne existante n'est reformatée ; les fins de ligne (LF ou CRLF) et le frontmatter restent tels quels.
- **Fusion.** Quand deux appareils ont ajouté du contenu à la même section, la synchronisation réunit les entrées par heure — des entrées entières, jamais des lignes isolées ; les lignes identiques une seule fois, l'entrée locale en premier à heure égale. Cela vaut aussi quand les deux appareils ont créé la note. Toute autre différence reste un conflit comme avant.
- **Réglage.** `journalHeading` fait partie du profil des paramètres du vault, à côté du dossier et du format de la note quotidienne, afin que chaque appareil lise le même titre.
