# Sauvegardes & historique des versions

Dernière mise à jour : 2026-12-24

Plainva protège votre travail à deux niveaux : les **versions de fichiers** (instantanés automatiques de chaque fichier lors de l'édition et de la suppression) et les **sauvegardes du vault** (archives ZIP régulières de tout le vault, stockées en dehors du dossier du vault). Les deux fonctionnent en arrière-plan sans aucune configuration et peuvent être ajustés dans les paramètres sous **Sauvegarde & historique des versions**.

## Versions de fichiers (instantanés)

Avant chaque enregistrement, Plainva stocke un instantané de l'état précédent — sous forme de copie texte ordinaire dans `.plainva/backups/` à l'intérieur du vault (ce dossier est masqué dans l'arborescence de fichiers, la recherche et la synchronisation). Pour éviter des centaines de copies pendant que vous tapez, un **Intervalle des instantanés** s'applique (par défaut : au plus une nouvelle version toutes les 2 minutes). **La suppression crée toujours un instantané**, quel que soit l'intervalle.

Conservation (configurable par vault) :

- **Intervalle des instantanés** : À chaque modification / 30 s / 1 min / 2 min / 5 min / 10 min
- **Versions par fichier** : par défaut 100 — au-delà, les plus anciennes sont supprimées
- **Âge maximal** : par défaut 90 jours — les versions plus anciennes sont supprimées **définitivement** par un nettoyage quotidien (« Illimité » désactive cette limite)
- **Fichiers volumineux** : au-delà de 5 Mo, seule la version la plus récente est conservée — voir ci-dessous

Lorsque vous renommez ou déplacez un fichier, son historique de versions le suit. Deux choses sont conservées quel que soit l'intervalle des instantanés : un fichier avant sa suppression, et une note avant qu'une suggestion acceptée n'y soit écrite (voir [Commentaires et suggestions](Comments_and_Suggestions.md)).

**Pourquoi les fichiers volumineux sont traités différemment :** une pièce jointe de 90 Mo modifiée à répétition pourrait sinon remplir le vault de cent copies — neuf gigaoctets pour un seul fichier. Au-delà de la limite, Plainva conserve la version la plus récente plutôt que tout l'historique, et le signale une fois par vault. Les notes et les images ordinaires sont bien en dessous et ne sont pas concernées. **Une suppression est toujours sauvegardée intégralement**, quelle que soit la taille : la nouvelle version d'un fichier enregistré est encore sur le disque, un fichier supprimé ne l'est plus — l'instantané est alors le seul retour possible.

## Consulter et restaurer des versions

Un clic droit sur un fichier dans l'arborescence (ou sur son onglet), ou le menu **⋮** en haut à droite de l'éditeur → **Historique des versions…** ouvre la liste des versions — aussi pour une note dans sa propre fenêtre, là-même :

- À gauche : tous les instantanés, groupés par jour, avec l'heure et la taille.
- **Restaurer** remplace le contenu actuel par la version sélectionnée. Ne vous inquiétez pas : l'état actuel est lui-même d'abord enregistré comme instantané — une restauration peut donc toujours être annulée.
- **Restaurer en tant que copie** crée la version sous forme de nouveau fichier à côté de l'original (`Name (Version 2026-07-05 14-30).md`) sans toucher à celui-ci.

Les images ont aussi des versions (avec aperçu) ; les autres fichiers binaires peuvent être restaurés sans aperçu. Sur le téléphone, maintiens un fichier dans la liste des fichiers et choisis **Historique des versions…**. Une version que l'assistant IA a écrite avec **Appliquer directement** est marquée **IA** dans l'historique ; Plainva conserve la version précédant chaque modification de ce genre (voir [Assistant IA](AI_Assistant.md)).

## Restaurer des fichiers supprimés

Comme chaque suppression crée d'abord un instantané du fichier, Plainva peut ramener des fichiers supprimés : un clic droit sur le nom du vault en haut de l'arborescence → **Restaurer les fichiers supprimés…** (également accessible sous **Paramètres → Vault → Sauvegarde & historique des versions → Historique des versions**). La liste affiche tous les fichiers dont les instantanés existent encore alors que l'original a disparu — **Restaurer** recrée l'état le plus récent à l'emplacement d'origine (les dossiers sont recréés si nécessaire), **Versions…** ouvre l'historique complet du fichier supprimé.

Si une note est ouverte avec des modifications non enregistrées au moment où vous la supprimez, Plainva les enregistre d'abord : sa version la plus récente contient donc ce que vous avez tapé en dernier. Si cet enregistrement échoue, la note n'est pas supprimée.

**Supprimer demande un filet.** Un fichier ou un dossier supprimé va dans la corbeille du système d'exploitation, et un fichier est en outre enregistré au préalable sous forme d'instantané, pour que la liste ci-dessus le retrouve. Là où la corbeille n'est pas disponible — par exemple sur un lecteur réseau —, Plainva enregistre un instantané de chaque fichier qui partirait, y compris ceux d'un dossier, avant de supprimer définitivement, et le signale. Ce n'est que si cet instantané ne peut pas non plus être écrit (un disque plein suffit) qu'il demande **Supprimer sans sauvegarde ?** et nomme les fichiers qui seraient perdus : **Annuler** garde tout, seul **Supprimer quand même** supprime. Le téléphone n'a pas de corbeille du tout ; là, chaque fichier supprimé est d'abord enregistré, et la même question apparaît en cas d'échec (voir [L'application mobile](Mobile_App.md)).

## Sauvegardes automatiques du vault (ZIP)

De plus, Plainva sauvegarde tout le vault sous forme de fichier ZIP — par défaut **une fois par jour** en arrière-plan (à l'ouverture du vault, si la dernière sauvegarde date de plus de 24 heures). Cela vous protège même si le dossier du vault lui-même est perdu ou endommagé, car les ZIP se trouvent **en dehors** du vault :

- La destination par défaut est le dossier de données de l'application (affiché sous **Dossier de destination** dans les paramètres ; **Ouvrir le dossier** vous y mène directement).
- Via **Choisir un dossier…**, vous pouvez à la place choisir un disque externe ou un NAS ; **Par défaut** revient au dossier de données de l'application. Si la destination est actuellement inaccessible (NAS éteint), la barre d'état le signale discrètement et Plainva réessaiera plus tard.
- **Sauvegardes à conserver** (par défaut : 7) limite le nombre ; les ZIP les plus anciens du même vault sont supprimés automatiquement. Les fichiers étrangers dans le dossier de destination ne sont jamais touchés.
- **Sauvegarder maintenant** démarre une sauvegarde manuellement à tout moment ; la barre d'état affiche l'exécution et son résultat.

Les fichiers ZIP sont nommés `VaultName_2026-07-05_14-30-00.zip` et contiennent toutes les notes, les pièces jointes et votre configuration `.obsidian` — ils ne contiennent **pas** le dossier interne `.plainva` (l'index de recherche est reconstruit à la prochaine ouverture ; les versions de fichiers ne font délibérément pas partie du ZIP).

**Restaurer à partir d'un ZIP :** le ZIP est une archive tout à fait normale. Extrayez-la où vous voulez et ouvrez le dossier extrait dans Plainva comme vault — c'est terminé.

## Paramètres en un coup d'œil

Paramètres → **Vault** → **Sauvegarde & historique des versions** :

| Paramètre | Par défaut | Signification |
|---|---|---|
| **Sauvegarde automatique du vault (ZIP)** | Activé | ZIP quotidien en arrière-plan |
| **Dossier de destination** | Dossier de données de l'application | Emplacement de stockage des ZIP, librement modifiable |
| **Sauvegardes à conserver** | 7 | Nombre de ZIP conservés |
| **Intervalle des instantanés** | 2 min | Fréquence maximale de création d'une nouvelle version de fichier pendant la frappe |
| **Versions par fichier** | 100 | Limite supérieure par fichier |
| **Âge maximal** | 90 jours | Les versions plus anciennes sont supprimées définitivement |

## Bon à savoir

- Les versions de fichiers sont de simples copies dans `.plainva/backups/` — en cas de besoin, vous pouvez les ouvrir sans Plainva dans n'importe quel gestionnaire de fichiers.
- La synchronisation propre de Plainva ne transfère jamais `.plainva`. Si vous synchronisez le dossier du vault avec un client tiers (p. ex. l'application Nextcloud), les instantanés voyagent avec lui — cela coûte un peu d'espace de stockage, mais ne cause aucun dommage.
- Les conflits de synchronisation sont en plus protégés via des fichiers `.CONFLICT` (voir la [FAQ](FAQ.md)) ; l'historique des versions complète cela avec la chronologie de chaque fichier.
- Vous pouvez aussi sauvegarder vous-même un vault avec Git ; ce qu'il faut savoir se trouve sous [Sauvegarder un vault avec Git](Git_Backup.md).

Sur le téléphone, **Sauvegardes ZIP** est le premier groupe de la page **Sauvegarde & historique des versions** ; l’**Historique des versions** vient ensuite, avec **Restaurer les fichiers supprimés** à sa fin.

Sur mobile, l’échec de l’enregistrement d’une note interrompt le changement, le rechargement ou le retrait du vault. Le texte reste en attente d’une nouvelle tentative. Les notes portant le même nom dans des vaults différents conservent des enregistrements et brouillons séparés. Un conflit préserve la version concernée ; le texte saisi ensuite est enregistré séparément ou conservé dans une autre copie de conflit. Les deux interfaces ordonnent les écritures et suppressions du journal des brouillons pour qu’une opération tardive ne supprime pas une copie plus récente. L’échec d’une copie de conflit ne remplace pas le texte de l’éditeur mobile.

Une sauvegarde ZIP n’est considérée comme réussie qu’après la lecture de tous les fichiers sélectionnés et l’enregistrement de l’archive complète. Un échec ne supprime aucune archive antérieure et ne change pas la date de la dernière sauvegarde réussie. Sur mobile, le message d’échec automatique nomme le vault ; **Sauvegarder maintenant** sous **Sauvegarde & historique des versions** → **Sauvegardes ZIP** permet de réessayer. Les réglages utilisateur cachés, comme `.obsidian`, sont inclus sur les deux plateformes. Les dossiers `.plainva`, `.git`, `.trash` et `node_modules` sont exclus à tous les niveaux. Plusieurs archives créées dans la même seconde reçoivent un suffixe tel que `_001`. Après un échec, la sauvegarde automatique sur le téléphone attend un jour, puis chaque fois deux fois plus, une semaine au plus, au lieu de réessayer à chaque démarrage ; un fichier qui disparaît pendant la sauvegarde est laissé de côté.

L’enregistrement n’est indiqué comme terminé qu’après confirmation de l’écriture. Le texte saisi pendant un enregistrement reste en attente jusqu’à l’écriture de sa propre version. Sur ordinateur, chaque brouillon appartient à sa session d’édition : la fin d’une ancienne session ne supprime pas le brouillon d’un éditeur nouvellement ouvert. Si des modifications externes arrivent en même temps, Plainva fusionne les changements compatibles ; en cas de conflit, le texte reste disponible dans le brouillon et une copie de conflit.

<!-- accounts-tasks-2026-09-11 -->
## Des choix clairs pour comparer les fichiers

Les deux noms de fichiers et emplacements sont visibles. La confirmation indique la source et la destination avant le remplacement. Si un fichier change entre-temps, la comparaison est rechargée.

- **Remplacer le fichier actuel par la copie en conflit**: Le contenu de ce fichier sera écrasé : Fichier actuel  Le nouveau contenu provient de : copie de conflit  La copie en conflit sera ensuite supprimée.
- **Conserver les deux fichiers**: Ce fichier reste inchangé : Fichier actuel  La copie en conflit est conservée dans un fichier séparé : copie de conflit
- **Supprimer la copie en conflit**: Cette copie en conflit sera supprimée : copie de conflit  Ce fichier reste inchangé : Fichier actuel
- **Décider plus tard**

Ces fichiers correspondent à des tâches différentes. Des tâches récurrentes de même titre peuvent être des occurrences distinctes. Les deux contenus sont conservés séparément.

**Conserver comme tâches séparées**

Un fichier a changé depuis l’ouverture. La comparaison a été rechargée. Vérifie les contenus actuels et choisis à nouveau.

La fusion ligne par ligne est un outil de bureau ; ici, vous adoptez une version entière ou conservez les deux.

## Comparer la sauvegarde sélectionnée

La version sélectionnée affiche les lignes ajoutées et supprimées par rapport à la note actuelle, même lorsque le diff est masqué. **Ouvrir dans une nouvelle fenêtre** conserve exactement cette sauvegarde sur ordinateur. Si elle disparaît, Plainva l’indique. Les gros fichiers peuvent ne pas afficher de nombre de lignes ; les fichiers binaires n’ont pas de comparaison textuelle. Les mêmes nombres figurent dans la comparaison mobile complète.
