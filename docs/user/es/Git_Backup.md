# Copia de seguridad del vault con Git

Última actualización: 2026-12-19

Plainva no trae Git integrado. Aun así, puedes hacer tú mismo una copia de seguridad de tu vault con Git en tu equipo: un vault puede ser un repositorio Git, y Plainva no toca la carpeta `.git`. No aparece en el árbol de archivos ni en la búsqueda, Plainva no la sincroniza, la copia de seguridad ZIP la deja fuera y el asistente no la ve. Así, Git complementa las **Copias de seguridad y versionado** de Plainva (consulta [Copias de seguridad e historial de versiones](Backups_and_Versioning.md)), pero no las sustituye.

## Requisitos

Git está instalado en el equipo (`git --version` en una terminal muestra una versión) y conoces la ruta de la carpeta de tu vault.

## En cinco pasos

1. **Crear el repositorio:** en una terminal, ve a la carpeta del vault y configura Git:

   ```bash
   cd "/ruta/a/tu/vault"
   git init
   ```

2. **Crear un `.gitignore`:** un archivo `.gitignore` en la carpeta del vault con este contenido (el porqué, más abajo):

   ```gitignore
   # Plainva: índice, historial de versiones, estado de sincronización y cuentas de este dispositivo
   .plainva/
   .plainva-tmp-*
   # Obsidian, si también abres el vault allí: su papelera y la disposición por dispositivo
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # sistema operativo
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **Primera copia:**

   ```bash
   git add -A
   git commit -m "Primera copia"
   ```

4. **Opcional: enviarlo a un servicio:** crea un repositorio **privado** en un servicio Git y conéctalo:

   ```bash
   git branch -M main
   git remote add origin <dirección de tu repositorio>
   git push -u origin main
   ```

5. **Copias regulares:** `git add -A`, `git commit -m "Copia"` y, si está conectado, `git push`. Puedes hacerlo a mano o como tarea programada del sistema (cron, launchd, Programador de tareas).

Para recuperar un estado anterior: `git log -- "Carpeta/Nota.md"` muestra las copias de una nota, y `git restore --source <commit> -- "Carpeta/Nota.md"` vuelve a escribir el estado de una de ellas.

## Bueno saberlo

- **Git es una copia de seguridad, no una sincronización.** Plainva no sincroniza a través de Git y no hace commits por sí mismo. En el teléfono, Plainva no tiene Git. Si usas la sincronización de Plainva, los cambios del teléfono llegan al equipo y entran en la siguiente copia.
- **Un repositorio, un equipo.** La sincronización de Plainva deja fuera `.git`, así que los demás dispositivos reciben las notas sin el repositorio. No traigas cambios de un segundo equipo a un vault que Plainva sincroniza (`git pull`, `git merge`). Un conflicto de fusión escribe marcas como `<<<<<<<` en la nota, y la sincronización lleva la nota tal cual a todos los dispositivos. Resuelve un conflicto antes de que Plainva vea el archivo.
- **Restaurar es un cambio como cualquier otro.** Plainva adopta lo que Git escribe en el vault y lo sincroniza. El estado anterior no lo guarda en el **Historial de versiones**, que solo contiene lo que escribió el propio Plainva. Por eso, haz antes un commit. Si una nota está abierta con cambios sin guardar cuando Git la modifica, tu texto queda al lado como copia de conflicto (`.CONFLICT`) allí donde no se puede fusionar.
- **Ningún segundo programa de sincronización sobre `.git`.** Si otro programa sincroniza la misma carpeta incluida `.git` (por ejemplo, el cliente de Drive, OneDrive o Dropbox del sistema, o Syncthing), puede dañar el repositorio. Excluye `.git` allí o no pongas el repositorio en una carpeta así.
- **Git no olvida nada.** Una nota eliminada sigue en el historial, igual que cada adjunto, y los adjuntos grandes hacen que el repositorio sea grande para siempre. Lo que envías a un servicio queda allí. Las reglas de privacidad del asistente (`cloud: deny`) no se aplican a Git.
- **`.agent/` se queda dentro.** Las reglas, las habilidades y la memoria del asistente forman parte del vault, y la sincronización de Plainva también las lleva. Plainva solo sigue un archivo nuevo o modificado allí en un dispositivo cuando lo has aprobado en ese dispositivo. Si los recuerdos no deben ir a un servicio, añade `.agent/` al `.gitignore`; entonces tampoco viajan las reglas.
- **Los comentarios sin espacio de trabajo** están en `.plainva/sync/` y no quedan respaldados con el `.gitignore` de arriba. Si quieres respaldarlos también, sustituye la línea `.plainva/` por estas cuatro:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  No incluyas el resto de `.plainva/sync/`: allí también están tus cuentas y, cifradas, las contraseñas.
