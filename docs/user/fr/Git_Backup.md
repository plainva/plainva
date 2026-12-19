# Sauvegarder un vault avec Git

Dernière mise à jour : 2026-12-19

Plainva n'intègre pas Git. Vous pouvez néanmoins sauvegarder vous-même votre vault avec Git sur votre ordinateur : un vault peut être un dépôt Git, et Plainva ne touche pas au dossier `.git`. Il n'apparaît ni dans l'arborescence des fichiers ni dans la recherche, Plainva ne le synchronise pas, la sauvegarde ZIP l'exclut et l'assistant ne le voit pas. Git complète ainsi la **Sauvegarde & historique des versions** de Plainva (voir [Sauvegardes & historique des versions](Backups_and_Versioning.md)), sans la remplacer.

## Prérequis

Git est installé sur l'ordinateur (`git --version` dans un terminal affiche une version), et vous connaissez le chemin du dossier de votre vault.

## En cinq étapes

1. **Créer le dépôt :** dans un terminal, placez-vous dans le dossier du vault et initialisez Git :

   ```bash
   cd "/chemin/vers/votre/vault"
   git init
   ```

2. **Créer un `.gitignore` :** un fichier `.gitignore` dans le dossier du vault, avec ce contenu (pourquoi, voir plus bas) :

   ```gitignore
   # Plainva : index, historique des versions, état de synchronisation et comptes de cet appareil
   .plainva/
   .plainva-tmp-*
   # Obsidian, si vous ouvrez aussi le vault avec : sa corbeille et la disposition par appareil
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # système d'exploitation
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Première sauvegarde :**

   ```bash
   git add -A
   git commit -m "Première sauvegarde"
   ```

4. **Facultatif : l'envoyer à un service :** créez un dépôt **privé** chez un service Git et connectez-le :

   ```bash
   git branch -M main
   git remote add origin <adresse de votre dépôt>
   git push -u origin main
   ```

5. **Sauvegarder régulièrement :** `git add -A`, `git commit -m "Sauvegarde"` et, si le dépôt est connecté, `git push`. À la main ou comme tâche planifiée du système (cron, launchd, Planificateur de tâches).

Pour retrouver un ancien état : `git log -- "Dossier/Note.md"` liste les sauvegardes d'une note, et `git restore --source <commit> -- "Dossier/Note.md"` réécrit l'état de l'une d'elles.

## Bon à savoir

- **Git est une sauvegarde, pas une synchronisation.** Plainva ne synchronise pas via Git et ne fait lui-même aucun commit. Sur le téléphone, Plainva n'a pas de Git. Si vous utilisez la synchronisation de Plainva, les modifications du téléphone arrivent sur l'ordinateur et entrent dans la sauvegarde suivante.
- **Un dépôt, un ordinateur.** La synchronisation de Plainva exclut `.git` : les autres appareils reçoivent les notes sans le dépôt. N'apportez pas de modifications d'un second ordinateur dans un vault que Plainva synchronise (`git pull`, `git merge`). Un conflit de fusion écrit des marqueurs comme `<<<<<<<` dans la note, et la synchronisation porte la note telle quelle sur tous les appareils. Résolvez un conflit avant que Plainva ne voie le fichier.
- **Restaurer est une modification comme une autre.** Plainva reprend ce que Git écrit dans le vault et le synchronise. L'état précédent, il ne le conserve pas dans l'**Historique des versions**, qui ne contient que ce que Plainva a écrit lui-même. Faites donc d'abord un commit. Si une note est ouverte avec des modifications non enregistrées quand Git la change, votre texte reste à côté sous forme de copie de conflit (`.CONFLICT`) là où il ne peut pas être fusionné.
- **Pas de second programme de synchronisation sur `.git`.** Si un autre programme synchronise le même dossier, `.git` compris (par exemple le client Drive, OneDrive ou Dropbox du système, ou Syncthing), il peut endommager le dépôt. Excluez-y `.git`, ou ne placez pas le dépôt dans un tel dossier.
- **Git n'oublie rien.** Une note supprimée reste dans l'historique, de même que chaque pièce jointe, et les grosses pièces jointes grossissent le dépôt pour de bon. Ce que vous envoyez à un service y reste. Les règles de confidentialité de l'assistant (`cloud: deny`) ne s'appliquent pas à Git.
- **`.agent/` reste dedans.** Les règles, les compétences et la mémoire de l'assistant font partie du vault, et la synchronisation de Plainva les transporte aussi. Plainva ne suit un fichier nouveau ou modifié à cet endroit sur un appareil qu'une fois que vous l'avez approuvé sur cet appareil. Si les souvenirs ne doivent pas aller chez un service, ajoutez `.agent/` au `.gitignore` ; les règles ne voyagent alors pas non plus.
- **Les commentaires sans espace de travail** se trouvent sous `.plainva/sync/` et ne sont pas sauvegardés avec le `.gitignore` ci-dessus. Pour les sauvegarder aussi, remplacez la ligne `.plainva/` par ces quatre-ci :

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  N'incluez pas le reste de `.plainva/sync/` : on y trouve aussi vos comptes et, chiffrés, des mots de passe.
