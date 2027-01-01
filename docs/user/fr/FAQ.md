# FAQ & dépannage

Dernière mise à jour : 2026-12-30

Réponses aux questions les plus courantes — de la compatibilité Obsidian aux fichiers en conflit et aux sauvegardes.

## Fondamentaux

### Où vivent mes données ?

Exclusivement chez vous : un vault est un simple dossier de fichiers Markdown sur votre ordinateur. Plainva n'exécute aucun serveur propre et ne conserve de copies nulle part. Si vous synchronisez, cela se passe directement entre votre ordinateur et *votre* stockage (votre Nextcloud, votre OneDrive, votre bucket…). Les identifiants vivent dans le trousseau du système d'exploitation.

### Puis-je utiliser Plainva et Obsidian côte à côte ?

Oui — c'est une promesse fondamentale, avec une réserve honnête. Plainva écrit du Markdown pur avec un frontmatter standard ; tout ce qui est spécifique à Plainva est regroupé sous des clés `plainva:` (dans les notes et les fichiers `.base`), qu'Obsidian ignore simplement à l'ouverture des fichiers. Obsidian affiche la clé `plainva` comme un objet non modifiable dans ses propriétés — c'est sans conséquence. Les vues propres à Plainva comme Board ou Calendrier apparaissent dans Obsidian comme un simple tableau.

La réserve : **ouvrir est toujours sûr, modifier ne l'est pas toujours.** Un vault Obsidian existant peut être ouvert et modifié dans Plainva sans risque — rien n'est migré ni reformaté. Mais dès qu'un vault utilise des fonctionnalités Plainva (extensions de base de données comme les boards, les relations ou les colonnes inverses, des fichiers `index.md` gérés), modifier ces fichiers précis dans Obsidian peut casser la fonctionnalité Plainva, car Obsidian ne connaît pas les extensions `plainva:`. Les notes sans extension Plainva peuvent être modifiées partout, à tout moment. La première fois que vous utilisez une telle extension, un dialogue de rappel (**Extension Plainva**) le signale ; il peut être désactivé sous **Paramètres → App → Démarrage et comportement**.

### Plainva modifie-t-il mon vault existant ?

Pas sans vous demander. Les fichiers existants ne sont touchés que lorsque vous démarrez explicitement une action (p. ex. la [conversion OKF](OKF.md) — avec aperçu et sauvegardes). Seuls les fichiers nouvellement créés reçoivent automatiquement le petit en-tête frontmatter OKF.

## Fichiers & édition

### J'ai supprimé quelque chose — est-ce perdu ?

Non, à double titre : avant chaque suppression, Plainva enregistre le fichier comme instantané — un clic droit sur le nom du vault → **Restaurer les fichiers supprimés…** le ramène dans l'application. De plus, les fichiers et dossiers supprimés vont dans la corbeille du système d'exploitation (pour des dossiers entiers, la corbeille est le premier moyen de récupération). Détails : [Sauvegardes & historique des versions](Backups_and_Versioning.md).

### Existe-t-il d'anciennes versions de mes notes ?

Oui : Plainva crée automatiquement des versions de fichiers pendant que vous éditez. Un clic droit sur un fichier → **Historique des versions…** affiche tous les instantanés avec une vue de comparaison et **Restaurer**. De plus, Plainva sauvegarde tout le vault une fois par jour sous forme de ZIP en dehors du dossier du vault. Détails : [Sauvegardes & historique des versions](Backups_and_Versioning.md).

### Pourquoi mon index.md est-il en lecture seule ?

Il a été généré par Plainva et est maintenu à jour automatiquement (reconnaissable à la bannière « Cet index.md est géré par Plainva… »). **Modifier quand même** vous le confie durablement pour une gestion manuelle — il ne se mettra plus à jour automatiquement. Détails : [OKF](OKF.md).

### Que se passe-t-il quand je renomme une propriété dans une base de données ?

Le nouveau nom est écrit dans le frontmatter de **chaque note correspondante** (après confirmation, avec un indicateur de progression). Le même principe s'applique à la suppression : la case à cocher **Aussi la retirer du frontmatter des notes** nettoie également les notes sources. Les deux actions agissent donc sur vos fichiers — c'est exactement leur raison d'être.

### Puis-je annuler la conversion OKF ?

Avant toute modification, l'assistant sauvegarde le fichier dans `.plainva/backups/okf-conversion-<horodatage>/`. Le rapport final indique le dossier exact ; vous pouvez y recopier des fichiers individuels. Utilisez aussi l'**Aperçu (sans modifications)** avant de convertir.

### Une note créée à partir d'un modèle manque dans la vue Tâches

Une note que vous avez créée à partir d'un modèle jusqu'à la version 0.8.5 — y compris une note quotidienne — peut avoir hérité d'un réglage de son modèle qui masque ses tâches. Recherchez `"tasks: false"` dans le vault — **avec** les guillemets, sinon vous trouverez aussi des notes où les deux mots apparaissent simplement par hasard. Dans les résultats, la ligne se trouve dans le frontmatter sous un bloc `plainva:` ; supprimez-y `tasks: false` (et `templateFor:` s'il est présent) et la note revient. Laissez la ligne dans les modèles eux-mêmes, où elle a sa place. Les notes nouvellement créées à partir d'un modèle n'en héritent plus. La vue des tâches trouve désormais ces notes pour vous : un avis au-dessus des tâches les liste, et **Retirer les clés…** retire les deux clés de celles que vous cochez.

## Synchronisation

### Une note a disparu après l'avoir déplacée ou renommée

Avec la synchronisation WebDAV ou S3, Plainva 0.8.3 supprimait une note synchronisée que vous déplaciez ou renommiez dans l'application : le premier cycle de synchronisation suivant considérait la note à son nouvel emplacement comme supprimée sur le serveur et la retirait ici — juste avant d'envoyer le déplacement. Avec Google Drive, Dropbox et OneDrive, cela n'arrivait que de temps en temps. Dans 0.8.3, le cycle suivant supprimait ensuite la note sur le serveur aussi. Plainva 0.8.4 corrige cela sur ordinateur et sur téléphone.

**Mettez à jour chaque appareil qui travaille avec le même vault.** Un appareil encore en 0.8.3 continue de supprimer les notes synchronisées qui y sont déplacées ou renommées, et reproduit les suppressions sans demander.

Si cela vous est arrivé, la note existe encore à trois endroits au plus :

- **L'instantané dans le vault.** Avant de retirer un fichier, Plainva l'enregistre sous `.plainva/backups/<dossier>/<nom>.md.<horodatage>.bak`, où `<dossier>` est le dossier *vers lequel* vous avez déplacé la note. Sur ordinateur, clic droit sur le nom du vault → **Restaurer les fichiers supprimés…** ; sur téléphone, **Paramètres** → **Sauvegarde & historique des versions** → **Restaurer les fichiers supprimés**. La liste affiche la note sous son nouveau chemin, et **Restaurer** la remet à cet endroit. Le fichier `.bak` est du texte brut : n'importe quel gestionnaire de fichiers ou éditeur de texte peut aussi l'ouvrir.
- **La corbeille du système** (ordinateur) : le fichier lui-même est allé dans la corbeille de votre système d'exploitation.
- **La corbeille de votre serveur**, si la note y a aussi été supprimée (dans Nextcloud, par exemple, sous les fichiers supprimés).

Si vous avez déplacé ou renommé d'autres notes synchronisées avec 0.8.3, cherchez-les aussi à ces endroits.

### Qu'est-ce qu'un fichier .CONFLICT ?

Si le même fichier a été modifié ici et sur un autre appareil en même temps, Plainva essaie d'abord de fusionner automatiquement les deux versions. Si ce n'est pas possible, **votre** version est enregistrée en sécurité comme fichier `.CONFLICT` à côté de l'original — rien n'est jamais perdu. Les fichiers en conflit sont signalés dans l'arborescence de fichiers ; un clic droit permet de choisir **Conserver cette version** (la version en conflit remplace l'original) ou **Rejeter le conflit**.

Pour le résoudre, **Comparer les versions** (clic droit sur le fichier de conflit, le bandeau dans la note ou la boîte d’erreur de synchronisation) affiche les deux versions côte à côte — la note à gauche, la copie à droite — avec les issues **adopter**, **garder les deux**, **rejeter la copie** et **plus tard** ; sur l’ordinateur, le côté droit se fusionne aussi ligne par ligne. Chaque issue qui rejette quelque chose demande d’abord.

### Ma connexion Google expire sans cesse

Avec la configuration « Bring Your Own », votre projet Google reste en mode test ; Google met alors fin à la session au bout de 7 jours. Plainva renouvelle les jetons automatiquement en arrière-plan, mais une fois expirée, utilisez **Se reconnecter** sur la page du compte sous **Comptes cloud**. Détails : [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Mon vault vit dans un dossier OneDrive/Dropbox/iCloud et Plainva se comporte étrangement

Réglez le dossier du vault sur « toujours conserver sur cet appareil » / « disponible hors ligne » dans le client de synchronisation du fournisseur. Les fichiers d'espace réservé en ligne uniquement (Files On-Demand, « en ligne uniquement ») perturbent l'indexation et la synchronisation. Détails : [Compatibilité de synchronisation](Sync_Compatibility.md).

### Je suis hors ligne — qu'advient-il de mes modifications ?

Elles sont enregistrées localement comme d'habitude et rassemblées dans une file d'attente ; dès que la connexion revient, Plainva les transfère automatiquement. La barre d'état affiche **En ligne**/**Hors ligne**.

### La barre d'état indique Hors ligne alors que j'ai internet

Alors c'est la connexion de synchronisation elle-même qui est rompue — souvent parce que la connexion a expiré ou que les identifiants ont changé (p. ex. avec Google Drive). Cliquez sur **Hors ligne** dans la barre d'état ou sur le triangle d'avertissement à côté du nom du vault : le dialogue affiche le message d'erreur exact, et **Ouvrir les paramètres de synchronisation** vous amène aux paramètres de synchronisation ; la page du compte sous **Comptes cloud** montre son état et propose **Se connecter** ou **Se reconnecter** directement dans son en-tête. Chaque clic déclenche aussi immédiatement une nouvelle tentative de synchronisation.

### Pourquoi le fournisseur X manque-t-il (Proton, Tuta, iCloud Drive …) ?

Plainva connecte tout fournisseur qui propose une interface ouverte (IMAP, CalDAV, WebDAV, S3 ou une API documentée). Certains services n'offrent tout simplement aucun accès pour d'autres applications — ce n'est pas un choix de Plainva : **Proton Mail** est chiffré de bout en bout et ne parle IMAP que via le Proton Mail Bridge local et payant (il existe un préréglage pour cela) ; Proton Calendar et Proton Drive n'ont pas d'interface utilisable. **Tuta** ne propose délibérément ni IMAP ni CalDAV. **iCloud Drive** n'a pas d'interface pour les applications tierces (iCloud **Mail** et **Calendrier**, en revanche, fonctionnent via la tuile Apple). **Baidu Netdisk/TeraBox** et **NAVER MYBOX** ont fermé ou désactivé leurs interfaces pour les développeurs indépendants. S'il vous manque un fournisseur doté d'une interface ouverte, faites-le-nous savoir sur GitHub.

## Application

### Que fait F5, et où est le menu contextuel du navigateur ?

Plainva est une application de bureau, pas une page web. `F5` (et Ctrl+R) ne recharge donc pas la fenêtre — cela supprimerait vos onglets ouverts et vos modifications non enregistrées. La touche **relit plutôt le vault** : Plainva réconcilie l'index avec le dossier et, pour les vaults en ligne, récupère aussi les fichiers du cloud. Le menu contextuel intégré de la WebView reste masqué ; un clic droit sur du texte sélectionné propose toujours **Copier**, et l'arborescence des fichiers, les onglets et les tableaux conservent leurs propres menus contextuels.

### Pourquoi ne vois-je pas immédiatement les fichiers créés en externe ?

Normalement, Plainva remarque de lui-même quand un autre programme modifie quelque chose dans votre dossier de vault. Si cela échoue — par exemple sur des lecteurs réseau, dans des dossiers cloud, ou lorsque le fichier provient d'un autre ordinateur — utilisez **Relire le vault** :

* `F5`, ou la flèche circulaire dans l'en-tête de l'arborescence de fichiers,
* **Relire ce dossier** dans le menu contextuel d'un dossier (plus rapide pour les très grands vaults),
* la commande **Relire le vault** dans la palette de commandes (`Ctrl/Cmd+P`).

Plainva affiche ensuite un court rapport : combien de fichiers étaient nouveaux, modifiés ou supprimés — et **quelles entrées ont été ignorées**. Un dossier ignoré est la raison la plus fréquente pour laquelle un fichier n'« arrive » jamais : Plainva n'a pas pu le lire (droits manquants, lecteur réseau déconnecté) ou il pointe vers lui-même en boucle. Pour les vaults en ligne, le rapport indique en plus qu'une synchronisation complète du cloud a été demandée.

Plainva réconcilie en plus automatiquement dès que vous revenez à la fenêtre depuis un autre programme (au maximum toutes les 30 secondes ; le cloud au maximum toutes les 5 minutes). Si un fichier reste invisible malgré tout, utilisez **Reconstruire entièrement l'index** sous Paramètres → Vault → Maintenance.

### Il manque une partie de mon vault à la recherche, aux tags ou aux bases de données

En lisant le vault, Plainva suit les liens comme le fait le système : un lien vers un dossier est lu comme ce dossier, un lien vers un fichier comme ce fichier — sur l'ordinateur et dans un dossier que vous avez choisi sur l'iPhone. Ce qu'il ne peut pas lire, il le laisse de côté et le nomme : un lien vers un emplacement qui n'existe pas sur cet appareil (par exemple un dossier qui n'existe que sur un autre ordinateur et arrivé ici sous forme de lien) ou un dossier sans accès. Une notification les nomme une fois — **reste hors de l'index de recherche** — et le reste du vault est indexé comme d'habitude. Rien de ce qui se trouve sous une telle entrée n'est considéré comme supprimé, ni par l'index ni par la synchronisation d'un espace de travail chiffré.

Si l'index ne peut pas du tout être mis à jour, la notification dit pourquoi (**L'index de recherche n'a pas pu être mis à jour : …**) ; le vault reste ouvert avec ce que l'index contient déjà, et à la prochaine lecture du vault Plainva réessaie. Sur le téléphone, un index de recherche qui ne peut pas être ouvert est nommé lui aussi : la recherche, les tags, les bases de données, la synchronisation et le calendrier restent alors désactivés jusqu'à ce que Plainva puisse l'ouvrir. En attendant, vous pouvez lire, écrire et créer des notes, et elles arrivent à la synchronisation au prochain démarrage qui ouvre l'index ; dans un vault synchronisé, supprimer, renommer, déplacer et créer des dossiers restent indisponibles jusque-là, et le bandeau en haut le signale.

Si la base de données de l'index elle-même est endommagée, le vault ne s'ouvre pas ; l'écran de démarrage l'indique et propose **Reconstruire l'index** (sur le téléphone, dans le bandeau en haut). Plainva demande d'abord, puis met le fichier endommagé de côté et reconstruit l'index. Aucune note n'est supprimée, mais Plainva oublie où en était la synchronisation : là où une note diffère entre cet appareil et le serveur, la version du serveur se retrouve dans la note et la vôtre à côté, en copie de conflit. Les notes supprimées peuvent revenir, y compris celles que vous avez supprimées sur un autre appareil, tant qu'elles sont encore ici ; une note renommée peut apparaître en double. Plainva rétablit les comptes de calendrier et de tâches à partir de la synchronisation des réglages ; les comptes qui n'y figurent pas sont à reconnecter. Les tâches que vous aviez choisi de ne pas reprendre peuvent réapparaître ensuite comme notes. Le fichier endommagé reste à côté du nouveau, avec `.broken-` et la date dans son nom : dans le dossier de données de l'app Plainva ou, si l'index se trouve dans le dossier `.plainva` du vault, à cet endroit. Plainva garde les deux plus récents, ne les ouvre plus jamais et les supprime quand vous oubliez le vault sur cet appareil. Si seul l'index plein texte est endommagé, le vault s'ouvre quand même : la recherche le dit en une phrase, et Plainva reconstruit uniquement cet index à la prochaine ouverture du vault ; après le passage suivant, la recherche retrouve tout. Si cela échoue aussi, la recherche propose **Reconstruire l'index**, sauf dans un espace de travail chiffré. Tant que l'index n'est pas reconstruit, les modifications des notes n'y arrivent pas : liens, tags, bases de données et tâches restent dans leur ancien état. Dans un workspace chiffré, Plainva ne reconstruit pas la base de données, car elle contient des modifications qui n'ont pas encore atteint vos autres appareils ; de même lorsqu'il ne peut pas déterminer si le vault en est un. Une base de données simplement verrouillée par un autre programme, un disque plein ou des droits manquants sont indiqués en toutes lettres, avec ce qu'il faut faire.

Supprimez ou réparez l'entrée nommée par la notification, puis utilisez **Relire le vault** (sur le téléphone : tirez une liste vers le bas).

### J'ai déplacé un fichier en dehors de Plainva

Plainva le suit. L'arborescence affiche le fichier à son nouvel emplacement, même si vous l'avez déplacé dans le Finder, l'Explorateur ou un autre programme. Si la note est ouverte — ou si vous l'ouvrez à son ancien emplacement, par exemple depuis un signet —, Plainva la recherche : quand exactement un fichier ailleurs a le même contenu et la même date de modification, l'onglet le suit, un court message indique le nouveau dossier, et les signets, les places sur le tableau d'affichage et les commentaires de la note suivent aussi. Les modifications non enregistrées vont avec lui au nouvel emplacement. Si ce n'est pas certain, par exemple parce que le même contenu existe à plusieurs endroits, **Déplacé ?** demande de quel fichier il s'agit, et vous choisissez le bon. Si Plainva n'en trouve aucun, l'onglet reste sur **Ce fichier n'existe plus**, et Plainva retire de lui-même l'entrée obsolète de l'index. Si vous aviez des modifications non enregistrées, elles sont conservées, et **Enregistrer ici à nouveau** recrée le fichier à son ancien emplacement, tant qu'aucun autre fichier ne s'y trouve entre-temps. Plainva n'y écrit jamais de lui-même. Si un autre fichier a pris le nom entre-temps, la carte indique **Un autre fichier porte maintenant ce nom**, et **Ouvrir l'autre fichier** l'ouvre ; Plainva conserve d'abord vos modifications comme brouillon. Si le fichier a été supprimé dans Plainva même, dans une autre fenêtre par exemple, elle indique **Ce fichier a été supprimé**. Tant que la recherche parcourt encore tout le vault, **Recherche en cours ailleurs dans le vault…** l'indique.

Il en va de même pour un onglet ouvert contenant une base de données (`.base`) ou une image, et sur le téléphone pour les écrans de base de données et d'image : ils suivent le fichier déplacé, demandent **Déplacé ?** ou affichent **Ce fichier n'existe plus**. Une modification d'une base de données dont le fichier manquait à ce moment-là va avec lui au nouvel emplacement ; si Plainva ne trouve pas le fichier, la modification est conservée jusqu'à ce que vous choisissiez **Enregistrer ici à nouveau**. Les retouches inachevées d'une image passent dans l'onglet au nouvel emplacement et ne sont écrites que lorsque vous choisissez **Enregistrer**. Les PDF et les autres fichiers que Plainva confie à l'application du système n'ont pas d'onglet.

Sur le téléphone, rien ne surveille le dossier pendant que vous travaillez. Plainva relit plutôt le vault chaque fois que vous **revenez dans l'app** (au plus une fois par minute) et chaque fois que vous **tirez une liste vers le bas** — pour chaque vault, y compris celui de l'app, que l'app Fichiers affiche sous iOS. Une note déplacée y suit son fichier de la même façon, même ouverte ; si Plainva ne la trouve pas, **Cette note est introuvable.** s'affiche.

Plainva ignore les fichiers système : `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (icônes de dossier), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (tous deux à la racine d'un lecteur sous Windows) ainsi que les fichiers AppleDouble que macOS place à côté de chaque fichier sur les lecteurs réseau et les clés USB (`._Note.md`). Ils n'apparaissent pas dans l'arborescence et ne sont ni envoyés ni téléchargés. Une copie qu'une version antérieure a déjà envoyée reste intacte dans le cloud. Une de vos notes dont le nom commence simplement par `._` reste visible — Plainva reconnaît les fichiers AppleDouble à leur contenu, pas à leur nom.

### Pourquoi ne vois-je aucune animation ?

Plainva respecte le réglage « réduire les animations » de votre système. Si les transitions et les effets sont absents (les boutons, menus et surlignages ne bougent pas), les animations sont désactivées dans votre système d'exploitation. Sous **Windows** : Paramètres → Accessibilité → Effets visuels → activez **Effets d'animation**. Sous **macOS** : Réglages Système → Accessibilité → Écran → désactivez **Réduire les animations**. Pour les voir quand même dans Plainva, réglez **Animations** sur **Activées** sous **Paramètres → App → Apparence** (sur le téléphone **Paramètres → Apparence**) ; **Désactivées** fait l'inverse et ne les retire que dans Plainva.

### Comment changer la langue ?

**Paramètres → App → Apparence → Langue** ; sur téléphone, **Paramètres → Apparence → Langue**. Plainva parle dix langues : anglais, allemand, espagnol, français, italien, japonais, néerlandais, polonais, portugais (Brésil) et chinois simplifié.

### Pourquoi Plainva affiche-t-il 2:05 PM au lieu de 14:05 (ou l'inverse) ?

Les heures suivent ton appareil : si ton ordinateur ou ton téléphone utilise l'horloge de 24 heures, Plainva affiche 14:05 dans toutes les langues ; avec 12 heures, 2:05 PM. Les noms des jours et des mois et l'ordre d'une date suivent la langue de l'app. Change l'horloge dans les réglages de date et d'heure de ton système ; Plainva la reprend dès que tu reviens dans l'app ; sous Linux, il suit la région de ton format d'heure (`LC_TIME`) et voit un changement après ta prochaine ouverture de session — l'option 24 heures de l'horloge du tableau de bord du bureau n'est pas lue. Ce qui est écrit dans tes notes (`HH:mm` dans les entrées du journal et les échéances) reste au format 24 heures.

### « Rechercher des mises à jour » ne trouve rien

Tant qu'il n'y a pas encore de releases publiques, la vérification des mises à jour signale : « Aucune mise à jour publique (release) n'est encore disponible. » Ce n'est pas une erreur.

### « Plainva a refusé la mise à jour »

Avant toute installation, Plainva vérifie que le téléchargement est signé avec la clé du projet Plainva, et précisément pour la version proposée. Si la vérification échoue, la mise à jour est refusée : rien n'est installé et votre version continue de fonctionner telle quelle. Si le refus se répète, le téléchargement a été modifié en chemin ; signalez-le dans une issue.

### « Le trousseau n'a pas pu être lu. »

Plainva n'a pas pu lire vos accès enregistrés dans le trousseau du système d'exploitation. Dans cette situation, Plainva n'écrit rien dans vos **Accès enregistrés** et n'y supprime rien : tout reste en place. Vos notes restent lisibles et modifiables. La synchronisation, le calendrier et la messagerie sont en pause jusqu'à ce que le trousseau réponde, et un workspace chiffré dont la clé se trouve dans le trousseau ne s'ouvre pas. Déverrouillez le trousseau ou démarrez son service (statut : **Paramètres → App → À propos et diagnostic → Trousseau du système**) ; dès qu'il répond, Plainva reprend sans redémarrage. Un appareil qui conservait jusqu'ici ses accès dans le trousseau en a toujours besoin : si le trousseau ne répond plus du tout, par exemple parce que son service manque dans cette session, il n'existe pour l'instant aucun moyen de continuer sans le trousseau. Un appareil qui a fonctionné sans trousseau dès le départ n'est pas concerné.

### Y a-t-il des fonctionnalités cachées ?

Starfleet ne commente jamais les rumeurs. Mais il paraît que le logo dans la barre de titre réagit à des coups persistants — et que quiconque connaît ensuite les mots justes verra Plainva sous un tout autre jour. Certains disent : au nombre de quatre.

### Une partie de la fenêtre indique « Cette zone ne peut pas être affichée »

Une zone n’a pas pu être affichée : un onglet, une section de la barre latérale, une vue de base de données, un e-mail, une page de paramètres, une boîte de dialogue ou, sur le téléphone, un écran ou une feuille. Seule cette zone est remplacée ; tout le reste continue de fonctionner, et une note ouverte garde son texte. **Recharger cette zone** affiche la zone à nouveau. Si elle échoue une deuxième fois, le message le dit et reste affiché : fermez l’onglet (**Fermer l'onglet**) ou, sur le téléphone, touchez **Retour**, et redémarrez Plainva si cela se reproduit. L’erreur est consignée dans **À propos et diagnostic** ; l’export de diagnostic qui s’y trouve ne contient aucun contenu de note et aide à signaler un bug.

### Pourquoi la fermeture d'un vault prend-elle parfois un moment ?

Quand vous fermez, changez, rechargez ou retirez un vault, Plainva attend que les notes soient enregistrées et qu'une étape de synchronisation en cours soit terminée – avec un seul délai pour toute la fermeture. Si cela dure plus de 5 secondes, un message indique ce que Plainva attend. Au bout de 30 secondes, Plainva continue, et rien n'est perdu : un enregistrement pas encore terminé se termine en arrière-plan, et le texte est aussi gardé dans le brouillon ; une étape de synchronisation inachevée est arrêtée, et la synchronisation suivante rattrape ce qui manque. Un vault encore en cours d'ouverture quand vous le retirez est fermé et retiré dès qu'il répond. Si vous rouvrez le même vault pendant qu'il se ferme encore, Plainva le signale et l'ouvre dès qu'il est fermé et qu'aucune de ses requêtes n'est encore en cours chez le fournisseur – jamais deux fois en même temps. Si un autre vault utilise le même dossier de synchronisation, sa synchronisation ne démarre qu'une fois ce vault fermé. Les étapes qui arrêtent la synchronisation – par exemple quand vous configurez un espace chiffré ou changez un mot de passe – attendent elles aussi 30 secondes au plus ; ensuite, Plainva rouvre le vault et y termine l'étape. Si le vault est fermé ou rouvert entre-temps, ou ne peut pas être rouvert, une étape sur l'espace chiffré ou le dossier de synchronisation l'indique quand elle n'a pas été effectuée du tout ou n'a pas été terminée ; un nouveau mot de passe ou une nouvelle connexion n'en est pas bloqué. Si une synchronisation est bloquée depuis 15 minutes, la ligne d'état l'indique ; Plainva la relance dès que l'étape en cours se termine, et redémarrer l'app l'arrête aussitôt.

## Voir aussi

- [Configurer la synchronisation](Sync_Setup.md) et [Compatibilité de synchronisation](Sync_Compatibility.md)
- [OKF](OKF.md) — conversion, index.md, champs système
