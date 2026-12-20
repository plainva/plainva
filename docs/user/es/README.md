# Guía de usuario de Plainva

Última actualización: 2026-12-18

Esta traducción se generó automáticamente — las correcciones son bienvenidas.

Plainva es un editor de vaults en Markdown: tus notas son archivos Markdown normales en una carpeta (un "vault") en tu equipo — sin silo de base de datos, sin obligación de una cuenta en la nube. Esta guía explica cómo trabajar con Plainva y cómo funcionan los formatos de archivo.

## Contenido

| Página | De qué trata |
|---|---|
| [Primeros pasos](Getting_Started.md) | Abrir o crear un vault, la interfaz, los modos del editor, pestañas y vista dividida |
| [Notas y Markdown](Notes_and_Markdown.md) | Cómo funcionan los archivos Markdown: escribir, formatear, propiedades (frontmatter), iconos, enlaces, plantillas, imágenes |
| [Bases de datos (.base)](Databases_Base.md) | Ver notas como una base de datos — vistas, filtros, propiedades, relaciones, nuevos elementos (similar a Notion, pero basado en archivos) |
| [Referencia de bases de datos (.base)](Base_Reference.md) | Todo lo que puede contener un archivo `.base` y lo que Plainva hace con ello: claves, filtros, tipos de vista, resúmenes, límites, diferencias con Obsidian |
| [Importar de otra aplicación](Import.md) | Traer notas desde Notion, Evernote, Google Keep, Simplenote, Logseq o una carpeta de Markdown — y qué es lo que cada importador no puede trasladar |
| [OKF](OKF.md) | El Open Knowledge Format (0.2): `type`, las marcas de procedencia y revisión, la versión del bundle, la gestión de index.md y la conversión opcional del vault |
| [Referencia del formato de archivo](File_Format_Reference.md) | El formato exacto en disco de cada archivo del vault — para herramientas, scripts o una IA que edite notas y archivos `.base` directamente |
| [Automatización y scripts](Automation_and_Scripts.md) | Ampliar Plainva sin plugins: cómo los scripts, las herramientas CLI y los agentes de IA leen y escriben un vault de forma segura |
| [Copias de seguridad e historial de versiones](Backups_and_Versioning.md) | Versiones automáticas de archivo, restauración (incluidos archivos eliminados) y copias de seguridad ZIP diarias del vault |
| [Copia de seguridad del vault con Git](Git_Backup.md) | Respaldar además el vault con Git en el equipo: pasos, `.gitignore` y qué tener en cuenta |
| [La aplicación móvil](Mobile_App.md) | Plainva en Android e iOS: estructura, edición, bases de datos, sincronización y red de seguridad |
| [Configurar la sincronización](Sync_Setup.md) | Paso a paso por proveedor: WebDAV/Nextcloud, Google Drive, OneDrive, Dropbox, S3 |
| [Seguridad y uso compartido](Security_and_Sharing.md) | Workspace personal cifrado, recuperación, migración y bloqueo |
| [Comentarios y sugerencias](Comments_and_Suggestions.md) | Comentarios, modo de sugerencia, resumen y avisos — en todo vault, con o sin cifrado |
| [Compatibilidad de sincronización](Sync_Compatibility.md) | Qué servicios funcionan hoy — directamente, mediante WebDAV o mediante el cliente de escritorio del proveedor |
| [Google Drive (BYO)](Google_Drive_BYO_Guide.md) | Configurar la sincronización con Google Drive usando tus propias credenciales |
| [OneDrive y Dropbox (BYO)](OneDrive_and_Dropbox_BYO_Guide.md) | Configurar la sincronización con OneDrive y Dropbox usando tu propio registro de app |
| [Buscar](Search.md) | Búsqueda de texto completo, selector rápido, buscar y reemplazar, etiquetas |
| [Tareas](Tasks.md) | La vista de tareas de todo el vault: todas las casillas de tus notas, con filtros de estado, etiqueta, carpeta y fecha límite, y cambio de estado con un clic |
| [Asistente de IA (Beta)](AI_Assistant.md) | Hacer preguntas sobre tus notas con un modelo de IA de tu elección: proveedores y claves, perfiles, contexto, reglas de privacidad e historial |
| [Habilidades (Beta)](AI_Skills.md) | Instrucciones para trabajo recurrente: las catorce incluidas, las tuyas, importar y aprobar lo que llega antes de que se ejecute |
| [Scripts (Beta)](AI_Scripts.md) | Programas pequeños que leen tu vault y calculan un resultado: ejecutar uno, escribir uno, qué devuelven sus herramientas, sus límites y aprobar lo que llega antes de que se ejecute |
| [Memoria (Beta)](AI_Memory.md) | Lo que la IA debe saber sobre ti sin que tengas que repetírselo: los dos lugares, añadir entradas por tu cuenta, dejar que la IA recuerde, reglas, privacidad y los dos archivos |
| [Conectar apps de IA (Beta)](Connect_AI_Apps.md) | Dejar que las apps de IA de este ordenador (Claude Code, Claude Desktop, editores) lean el vault a través del servidor MCP de Plainva: activarlo, emparejar, carpetas, lo que ve una app, y dejar que una app sugiera cambios |
| [Agentes externos (Beta)](External_Agents.md) | Iniciar un agente de IA de otro fabricante en la carpeta de un vault: qué controla Plainva en su sesión y qué no, añadir un agente, iniciar sesión, sugerencias y notas nuevas |
| [Diario](Journal.md) | La entrada rápida en la nota diaria de hoy: capturar desde cualquier lugar, la vista del diario en todos los días, cómo se guardan las entradas y el atajo global opcional |
| [Calendario y tareas externas](Calendar_and_Tasks.md) | Conectar calendarios CalDAV/Google/Microsoft, la pestaña de calendario, notas de reunión y la sincronización de listas de tareas externas con la base de datos de tareas |
| [Captura de correo](Email_Capture.md) | IMAP de solo lectura: el visor aislado, guardar correos como notas/.eml/tareas, y sacar contenido sin enviar |
| [Grafo](Graph.md) | Grafo de contexto, mapa del vault con modo de limpieza y viaje en el tiempo, grafo como vista de base de datos |
| [Atajos de teclado](Keyboard_Shortcuts.md) | Todos los atajos de teclado de un vistazo |
| [FAQ y solución de problemas](FAQ.md) | Preguntas frecuentes: compatibilidad con Obsidian, archivos en conflicto, copias de seguridad y más |

## Principios fundamentales

- **Tus archivos te pertenecen.** Un vault es una carpeta normal de archivos Markdown. Puedes abrirlo, copiarlo o respaldarlo con cualquier otro programa en cualquier momento.
- **El Markdown puro es el formato canónico.** Incluso las funciones adicionales (propiedades, iconos, bases de datos) se guardan en formatos de texto abiertos y legibles.
- **Compatible con Obsidian.** Los vaults de Obsidian existentes nunca se dañan ni se reformatean; Obsidian puede abrir todos los archivos que crea Plainva.
