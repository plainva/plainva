# Referencia del formato de archivo

Última actualización: 2026-12-31

Esta página es el contrato exacto, tal como queda en el disco, para **cada archivo de un vault de Plainva**. Está escrita para que una herramienta — u otro programa, un script o un asistente de IA — pueda leer y editar con seguridad los archivos del vault directamente, sin pasar por la interfaz de Plainva. Si solo usas la aplicación, nunca necesitas esta página; las [demás páginas de la guía](README.md) cubren el uso normal.

Todo aquí es texto UTF-8 puro. Las notas son Markdown con frontmatter YAML; las bases de datos son YAML. Nada es propietario ni está oculto.

## Reglas de oro (leer primero)

1. **La nota es la fuente de la verdad. Una `.base` es solo una vista.** Los *valores* de las propiedades viven en el frontmatter de las notas individuales — nunca en la `.base`. Para cambiar un valor, edita la nota.
2. **Las notas siguen siendo nativas de Obsidian.** En el frontmatter de una nota, escribe siempre solo escalares y listas simples (string, número, booleano, fecha ISO, lista YAML). Nunca escribas un objeto anidado ni un indicador de "activo/seleccionado" en una nota.
3. **Una `.base` usa solo las cinco claves de nivel superior de Obsidian** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian no entiende ninguna otra clave de nivel superior. Por eso todos los datos específicos de Plainva van bajo subclaves anidadas `plainva:`.
4. **Conserva lo que no entiendas.** Las claves desconocidas deben sobrevivir intactas a un ciclo de lectura/escritura. No "limpies" claves que no reconozcas.
5. **Escribe UTF-8. Un archivo nuevo lleva finales de línea LF y no lleva BOM; uno que ya existe conserva los que tiene.** Plainva hace lo mismo: lo que crea empieza con LF y sin BOM, y lo que encuentra conserva sus finales de línea y su BOM — si editas una nota, solo cambian las líneas que has cambiado. Un archivo que mezcla ambos tipos de final de línea pasa, la primera vez que se edita, al tipo que tiene la mayoría de sus líneas. Un retorno de carro solo como final de línea — lo que tienen los archivos antiguos de Mac — se lee, pero no se conserva: la primera vez que se modifica un archivo así, Plainva lo guarda con LF (con CRLF si la mayoría de sus otros finales de línea son CRLF) y te lo indica.

## El vault de un vistazo

Un vault es una carpeta normal. Los tipos de archivo que encontrarás:

| Archivo | Qué es | Editable como texto |
|---|---|---|
| `*.md` | Una nota: frontmatter YAML + cuerpo Markdown | Sí |
| `*.base` | Una vista de base de datos sobre notas (YAML) | Sí |
| `index.md` | El índice de contenidos gestionado de una carpeta (nombre reservado) | Sí, con cuidado — ver [index.md](#indexmd-índice-de-contenidos-de-una-carpeta) |
| `log.md` | Nombre reservado, actualmente sin uso | Dejar en paz |
| imágenes, PDFs, … | Adjuntos | No (binario) |
| `.plainva/` | Carpeta interna de Plainva (copias de seguridad, estado) | **No — nunca tocar** |

Los nombres reservados `index.md` y `log.md` nunca son notas normales; no crees contenido ordinario bajo esos nombres.

Archivos y carpetas que empiezan por punto — como `.notas.md` o `.attachments/` — forman parte de la bóveda: Plainva los guarda en su índice y los sincroniza como cualquier otro archivo, pero no los muestra, igual que Obsidian. No aparecen en ninguna búsqueda, lista de archivos, grafo, sugerencia, lista de vínculos entrantes, lista de etiquetas o de tareas ni base de datos. Un enlace que nombra uno sigue abriéndolo. La carpeta propia de Plainva `.plainva/` y la de Obsidian `.obsidian/` tienen sus propias reglas.

---

## Notas (`.md`)

Una nota es un archivo Markdown. Un bloque opcional de frontmatter YAML (entre dos líneas `---`) en la parte superior contiene sus propiedades; a continuación sigue el cuerpo Markdown.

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

Un bloque puede estar vacío: `---` seguido directamente de `---` es un bloque sin propiedades, no dos separadores; el texto de la nota empieza en la línea siguiente. Plainva no deja ningún bloque vacío: cuando se elimina la última propiedad, las dos líneas `---` desaparecen con ella. Solo permanecen cuando el propio texto empieza con una línea `---`, que de otro modo se leería como el inicio de un bloque. Un bloque que solo contiene un comentario se queda, con el comentario.

Un bloque que Plainva no puede leer como propiedades se deja tal como está: texto entre las dos líneas `---` que no es YAML, o YAML que es una lista en lugar de líneas `clave: valor`. Una sola línea de texto, un número o un conjunto (`!!set`) entre las dos líneas también es un bloque así: la búsqueda, los enlaces y las bases de datos tampoco leen de él ninguna propiedad. **Propiedades** lo indica en lugar de no mostrar ninguna propiedad, y cambiar una propiedad de una nota así —allí, en una base de datos, en un tablón, en la lista de tareas, o su icono y su color— no cambia nada, y Plainva lo dice: **No se pudo guardar la propiedad**, seguido del motivo. Corrige el bloque en el texto de la nota y el cambio se aplicará. Un solo valor con una forma inesperada no hace ilegible un bloque: Plainva lo lee tal como está escrito —un `tags:` vacío es una nota sin etiquetas, un número entre las etiquetas (`- 2024`) es la etiqueta `2024`, un número como `title` es ese título, y un `timestamp` que es una fecha es una propiedad como cualquier otra. `tag` y `alias` en singular son propiedades corrientes —como en Obsidian desde la 1.9—, así que una etiqueta es solo lo que está bajo `tags`.

### Campos de frontmatter OKF

Plainva sigue OKF (Open Knowledge Format), una convención mínima — actualmente **versión 0.2**. Un campo de nivel superior es obligatorio, todo lo demás es opcional:

| Campo | Tipo | Significado |
|---|---|---|
| `type` | string | Qué clase de documento es (`Note`, `Daily Note`, `Project`, …). El único campo que OKF realmente exige. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | ver más abajo | Los campos de confianza y ciclo de vida de OKF 0.2 — todos opcionales; ver «Confianza y ciclo de vida» justo después de esta sección. |
| `okf_version` | string | **Solo el `index.md` raíz**: la versión de la convención que sigue todo el vault, p. ej. `"0.2"` (entre comillas para que YAML la conserve como string). Plainva solía escribir este campo en cada nota individual hasta OKF 0.1; desde 0.2 ya no lo hace. Las entradas existentes no son un error — la actualización del bundle puede eliminarlas si lo pides. |

Un archivo **sin** `type` se abre igualmente bien; simplemente "no es conforme con OKF". Que a una nota le falte `okf_version` — o que todavía lo conserve — no es una infracción. Cuando creas una nota nueva, añadir `type` es buena práctica — no hace falta nada más. Ver [OKF](OKF.md) para la justificación completa.

### Confianza y ciclo de vida (OKF 0.2)

OKF 0.2 añade cinco campos de nivel superior **opcionales** con los que una nota dice de dónde viene, si alguien la ha revisado y si sigue siendo válida. Plainva los lee todos; los escribe según reglas fijas (ver más abajo).

| Campo | Forma | Significado |
|---|---|---|
| `generated` | objeto `{ by, at }` | Quién generó la nota y cuándo. `at` es un instante ISO 8601 en UTC (`2026-08-21T10:11:12Z`). |
| `verified` | lista de `{ by, at }` | Quién ha revisado la nota. Una lista, porque cada revisión se añade al final — el historial de revisiones se conserva; cuenta la entrada más reciente. |
| `sources` | lista de `{ resource, id?, title?, … }` | De qué se hizo la nota. `resource` es un identificador (una URL, `mid:<Message-ID>` de un correo, una ruta de archivo); se permiten más claves. |
| `stale_after` | fecha (`2026-12-31`) o instante | A partir de cuándo el contenido cuenta como caducado. Pura información — Plainva muestra un aviso y no cambia nada. |
| `status` | `draft` \| `stable` \| `deprecated` | El estado del ciclo de vida. Exactamente estos tres valores; `draft` y `deprecated` aparecen como una insignia, `stable` se mantiene en silencio. |

**Los actores** (`by` en `generated` y `verified`) siguen una convención: una persona es `human:<nombre>`, un programa es `<productor>/<versión>`. Plainva escribe `plainva-import/<versión>`, `plainva-mail-capture/<versión>`, `plainva-task-sync/<versión>` y, para la IA, `plainva-ai/<modelo>` — y, para una revisión, `human:<tu nombre>`. Cuando otro escritor crea la nota, esta lleva su identificador en este dispositivo: `mcp:<cliente>` para un programa a través del servidor MCP de Plainva, `acp:<agente>` para un agente externo, `script:<nombre>` para un script.

Ejemplo de una nota importada y revisada más tarde:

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

**Reglas de escritura — quién escribe qué:**

- `generated` y `sources` los escriben solo las rutas de escritura **automáticas** de Plainva: el importador (un instante por ejecución; el informe de importación también lo lleva), la captura de correo (con `sources: [{ resource: "mid:<Message-ID>" }]` cuando el mensaje tiene un Message-ID estable), la sincronización de tareas (solo cuando crea una nota — una sincronización posterior deja el sello tal cual), **Conservar como nota** en una respuesta de la IA (con las páginas, notas e imágenes que leyó como `sources`) y cada nota y entrada de base de datos que la IA, un programa a través del servidor MCP o un script crea como borrador — tanto si tú creas el borrador como si se crea al instante con **Aplicar directamente** (con `sources` cuando el borrador los indica). Una nota que crea un agente externo lleva solo `generated`. Un cambio en una nota existente nunca sella.
- `verified` solo lo escribe **Marcar como revisada** (escritorio: la sección **Confianza y procedencia** del panel de propiedades; móvil: la hoja de contexto de la nota) — y se añade al final en vez de sobrescribir.
- El editor nunca toca ninguno de estos campos por sí solo, y **las notas existentes nunca se sellan después de creadas**. Un campo ausente solo significa: sin afirmación.
- `status` y `stale_after` los defines tú (como propiedad o directamente en el frontmatter). Un valor fuera de `draft`/`stable`/`deprecated` — por ejemplo la columna `status: Open` de una base de datos de tareas — **no** es un estado de ciclo de vida sino una propiedad ordinaria; Plainva no muestra ninguna insignia para él.
- Las herramientas y scripts que crean notas deberían fijar `generated` con su propio actor (`<tu-herramienta>/<versión>`) y conservar sin cambios los campos de confianza que no reconozcan.

### Serialización de los valores de propiedad

Cada clave de frontmatter es una propiedad. Escribe el valor en la forma YAML nativa de su tipo:

| Tipo de propiedad | Forma YAML | Ejemplo |
|---|---|---|
| Texto | string escalar | `title: Hello` |
| Número | número | `priority: 3` |
| Casilla de verificación | booleano | `done: true` |
| Fecha | string de fecha ISO | `due: 2026-07-20` |
| Fecha y hora | string de fecha y hora ISO | `at: 2026-07-20T14:30:00` |
| Lista | lista YAML de strings | `authors: [Ada, Alan]` |
| Etiquetas | lista YAML de strings | `tags: [project, active]` |
| Selección / Estado | un único string escalar | `status: Done` |
| Selección múltiple | lista YAML de strings | `labels: [urgent, later]` |
| URL / Correo electrónico / Teléfono | string escalar | `site: https://example.org` |
| Relación (simple) | **string** de wiki-link | `project: "[[Project Alpha]]"` |
| Relación (múltiple) | lista YAML de strings de wiki-link | `related: ["[[A]]", "[[B]]"]` |

El valor "activo" de una propiedad de Selección/Estado es justo ese escalar simple. La *paleta de opciones permitidas* y sus colores **no** viven en la nota — viven en la `.base` que la gobierna (ver [Opciones y colores](#opciones-y-colores)). Esto mantiene la nota 100 % nativa de Obsidian.

> Pon los valores de wiki-link entre comillas (`"[[X]]"`). Un `[[X]]` sin comillas es una secuencia de flujo YAML y no se interpretará como pretendes.

### El namespace `plainva:` en las notas

Los extras específicos de Plainva para notas se agrupan bajo una única clave `plainva:` para que otros editores puedan ignorarlos:

| Clave | Valor | Significado |
|---|---|---|
| `icon` | grafema emoji, o `lucide:<kebab-name>` | Icono del documento (al estilo Notion) |
| `icon_color` | color hex (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tinte para un icono `lucide:` (los emojis lo ignoran) |
| `header_color` | color hex | Franja de encabezado a todo lo ancho |
| `tasks` | `false` | Excluye las casillas de esta nota de la [vista Tareas](Tasks.md) |
| `templateFor` | lista de wiki-links a archivos `.base` | Asigna una **plantilla** a las bases de datos indicadas (solo tiene sentido en notas dentro de la carpeta de plantillas) |
| `pim` | mapa (ver más abajo) | Ancla que vincula la nota con un evento de calendario, una tarea o un correo externos |
| `events` | lista de mapas (ver más abajo) | Vincula una entrada de base de datos con la cita como la que se añadió al calendario |
| `ai` | mapa `{cloud, web}`, cada uno `allow` o `deny` | Regla de privacidad de IA de esta nota (ver abajo) |

Todos son opcionales. Si no escribes ninguno, omite la clave `plainva:` por completo. Los valores inválidos se ignoran al leer, nunca se tratan como error.

`pim` es el ancla de las integraciones PIM (ver [Calendario y tareas externas](Calendar_and_Tasks.md) y [Captura de correo](Email_Capture.md)). Es un pequeño mapa que Plainva escribe cuando una nota refleja un objeto externo: `uid` más su origen, y según el tipo `calendar` (notas de reunión), `kind: task` + `list` (tareas sincronizadas) o `kind: email` + `mailbox` (correos capturados). Las herramientas deben conservarlo sin cambios; eliminar el ancla solo desvincula la nota de su objeto remoto (no se elimina nada de forma remota por ello). Ejemplo:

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

**Lo que describe el origen.** Para una tarea, lo que cuenta son `uid` y `list` — un `uid` es único en UN proveedor, no entre dos. `provider` (`google`, `microsoft`, `caldav`) e `identity` (la identidad de cuenta verificada, cuando el proveedor ofrece una) lo acotan más, y ambos sobreviven a una reconexión. `account` es el id de cuenta LOCAL: Plainva sigue escribiéndolo para que las versiones antiguas puedan leer el ancla, pero ya no lo compara — se genera de nuevo en cada conexión, que es precisamente por qué una cuenta reconectada solía importar sus tareas por segunda vez. Si escribes anclas tú mismo, define `uid` y `list`; `provider`/`identity` son recomendables, `account` no es necesario. Plainva añade `recurring: true` a un ancla de tarea en cuanto ha visto que el proveedor hace volver la tarea (completada y después abierta de nuevo con el mismo `uid` y una fecha posterior — o, si el propio proveedor indica que la tarea se repite, como hace un recordatorio en el iPhone, simplemente abierta con el mismo `uid` y una fecha posterior). La clave es puramente informativa, nunca se compara y se puede quitar.

**El nombre de archivo no forma parte de la identidad.** Una tarea reflejada se llama como su título (`<título>.md`, con el mismo título `<título> 2.md`, etc.); la asignación se hace solo por el ancla. Las herramientas pueden renombrar y mover el archivo mientras el ancla se conserve. Los nombres con la forma `<título> — <16 o 64 dígitos hexadecimales>.md` proceden de las versiones de Plainva del 12 al 24 de septiembre de 2026: los dígitos son el comienzo de un SHA-256 sobre proveedor, identidad, lista y `uid`. La vista de tareas ofrece una vez renombrarlos según su título, solo si los dígitos coinciden con el ancla del mismo archivo.

`events` lo escribe **Añadir al calendario** (ver [Calendario y tareas externas](Calendar_and_Tasks.md)): un mapa por cada cita como la que la entrada se añadió al calendario. Ejemplo:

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

`uid` es el identificador de la cita en el proveedor, `account` el identificador local de la cuenta y `calendar` el calendario en el que se creó. `dateField` nombra la propiedad que guarda la fecha de la entrada: cuando la cita se mueve, Plainva escribe allí la nueva fecha. `start` es la fecha (`YYYY-MM-DD`) o la fecha y hora (`YYYY-MM-DD HH:MM`) escrita allí por última vez, en la hora local del dispositivo que la escribió. `at` es el inicio de la cita como instante en UTC, al minuto, exactamente con la forma `YYYY-MM-DDTHH:MM:00Z`. Plainva solo lo escribe para una cita con hora cuyo inicio es un instante fijo, y nunca para una cita de todo el día ni para una sin zona horaria propia. Un cambio de hora se juzga por `at`, así que la misma cita leída en otra zona horaria no es un cambio. Plainva toma `at` solo de la propia cita, nunca de `start`.

Las herramientas deberían dejar `at` sin cambios. Una entrada sin `at` se escribió antes de que existiera `at`: Plainva compara `start` con la hora de la cita y, donde coinciden, completa `at` a partir de la cita. Un valor que no tenga exactamente esa forma cuenta como ausente. Un valor con esa forma pero cambiado a otro instante no se distingue de uno real: la siguiente sincronización lo toma por un cambio y escribe la fecha real de la cita, `start` y `at`. El valor cambiado nunca se convierte en la fecha. Cambiar a mano la propiedad de fecha o `start` no escribe nada en la cita. Si la entrada lleva `at`, la siguiente sincronización deja ambos hasta que la propia cita se mueva. Sin `at` (una cita de todo el día, una sin zona horaria propia, una entrada más antigua), Plainva compara `start` con la hora de la cita y, donde difieren, vuelve a escribir la fecha de la cita. Una entrada sin `uid` o `dateField` válidos se ignora. Quitar una entrada de `events` solo desvincula la nota de su cita; en el proveedor no se borra nada.

`templateFor` es el contrato de campo de la asignación de plantilla (ver [Bases de datos (.base)](Databases_Base.md)): en una nota dentro de la carpeta de plantillas, enumera las bases de datos cuyo menú **Entrada** muestra la plantilla por defecto. Los valores son wiki-links completos, incluida la extensión `.base` — sin cualificar (`"[[Tasks.base]]"` coincide con el archivo de ese nombre en cualquier carpeta, por lo que sobrevive a simples traslados de carpeta) o cualificados con ruta (`"[[Projekte/Tasks.base]]"` coincide exactamente con esa ruta). Plainva escribe enlaces sin cualificar y solo cualifica cuando existen dos archivos `.base` con el mismo nombre. Se tolera un escalar en lugar de una lista. Cuando se crea una entrada a partir de la plantilla, `templateFor` — a diferencia de las demás claves `plainva:` — **no** se copia en la nota nueva.

### Regla de privacidad de IA (`plainva.ai` y `.agent/`)

`plainva: { ai: … }` indica adónde puede ir el contenido de la nota cuando interviene la IA:

- `cloud: deny` — nunca a un destinatario de IA en la nube: ni el texto, ni el título, el nombre de archivo, el texto de enlace o un resumen. Los modelos locales del dispositivo siguen permitidos.
- `web: deny` — nunca en una tarea que también use la web.

```yaml
plainva:
  ai:
    cloud: deny
```

Las reglas para carpetas enteras están en `.agent/policy.yml`. Gana el valor propio de la nota; si no, la regla de carpeta más cercana:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Además de `cloud` y `web`, una carpeta puede llevar `write: direct` — **Cambiar sin preguntar**: el asistente de IA puede cambiar y crear allí notas directamente. `write: ask` lo retira para una subcarpeta; sin la clave, cada carpeta pregunta. No es una regla de privacidad y no aparece en ninguna nota.

`true`/`false` se leen como `allow`/`deny`; cualquier otro valor se ignora y nunca abre nada. El resto de la carpeta oculta `.agent/` — skills (`skills/<name>/SKILL.md`), memoria y notas de conversación — pertenece al asistente de Plainva. Plainva no sigue un archivo nuevo o modificado allí hasta que el usuario lo aprueba en ese dispositivo, así que una herramienta no debería escribir en `.agent/` salvo que el usuario pida exactamente eso.

### La memoria del asistente (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Dos archivos Markdown guardan lo que el asistente debe saber sobre el usuario: `.agent/active_memory.md` va en cada conversación nueva y `.agent/MEMORY.md` se consulta cuando una pregunta lo necesita. Una entrada es un elemento de lista de primer nivel (`-`, `*` o `+`); las líneas con sangría la continúan, los encabezados agrupan entradas, y se omiten un bloque YAML al principio del archivo y los bloques de código. Lo que Plainva sabe de una entrada está en un único comentario HTML que la sigue:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — el día en que se añadió la entrada (`YYYY-MM-DD`).
- `by` — `user`, o `assistant` para un borrador que el usuario aceptó.
- `source` — el título de la conversación de la que viene un borrador.
- `deny` — `cloud`, `web` o ambos: los destinatarios a los que no debe llegar la entrada, igual que en una nota.

Una herramienta que escribe una entrada la limita a una línea de 500 caracteres como máximo y deja los comentarios de las demás entradas como están. Un comentario dañado —sin cerrar, presente dos veces o con una regla que Plainva no conoce— mantiene la entrada fuera de todo modelo. Una entrada sin comentario no tiene regla propia, así que una herramienta nunca debe quitar el comentario de una entrada que reescribe. Lo que el asistente debe hacer no se escribe aquí: las reglas son líneas de `AGENTS.md`.

### El registro de aprendizaje (`.agent/logs/learning.md`)

Una línea por cada cosa que se aceptó a partir de una sugerencia del asistente —una habilidad nueva, otras instrucciones para una habilidad, una regla en `AGENTS.md`— y por cada vuelta a una versión anterior de una habilidad: el minuto, qué cambió y el título de la conversación de la que viene. Plainva añade líneas y no vuelve a leer ninguna.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

El archivo es una lista bajo un encabezado y se puede acortar o eliminar. No contiene ninguna palabra del modelo que hizo la sugerencia y nunca incluye su nombre. Cuando el archivo supera los 100.000 caracteres, Plainva elimina las líneas más antiguas de la lista.

### Enlaces

- **Wiki-link:** `[[Nombre de la nota]]` — resuelto por nombre de nota en todo el vault. Con ancla de encabezado: `[[Nota#Sección]]` — un clic abre la nota **en ese encabezado**; `[[#Sección]]` salta dentro de la nota actual, y un slug al estilo de GitHub (`[[Nota#cool-header]]`) también se resuelve. Con referencia de bloque: `[[Nota#^id]]` para una línea que termina en `^id`. Con texto mostrado: `[[Nota|texto mostrado]]`.
- **Cómo se resuelve el destino de un wiki-link** — igual para un clic, una inserción, una relación, el grafo y los retroenlaces, en el escritorio y en el teléfono. En este orden: (1) una ruta explícita — `/Carpeta/Nota` desde la raíz del vault, `./Nota` o `../Carpeta/Nota` desde la carpeta de la nota que enlaza — y nada más para un destino así; (2) la ruta del vault tal como está escrita — un archivo escrito exactamente así —, después la nota en esa ruta (`.md`); (3) el final de la ruta de una nota: el nombre de archivo solo o con carpetas delante (`Clientes/Carta` encuentra `Proyectos/Clientes/Carta.md`); (4) un archivo que no es una nota (`plan.pdf`, `Tasks.base`, `LICENSE`), por su ruta o por el final de su ruta — después de las notas, de modo que un destino sin extensión es una nota siempre que exista una; (5) el `title` de las propiedades de una nota. Los nombres se comparan sin distinguir mayúsculas de minúsculas, y la forma compuesta y la descompuesta de una letra cuentan como el mismo nombre. Si coinciden varios archivos: primero la grafía tal como está escrita, después la ruta leída desde la carpeta de la nota que enlaza (para un nombre solo, la nota de al lado), después la ruta más corta, después el orden alfabético. Los pasos 1 a 4 son también la forma en que Obsidian encuentra un archivo, aunque puede elegir otro cuando varios comparten nombre; un enlace por `title` (paso 5) solo funciona en Plainva — por eso los selectores de Plainva escriben el nombre de archivo.
- **Enlace Markdown:** `[texto](destino)`. El destino se lee primero desde la carpeta de la nota que enlaza — el archivo escrito exactamente así, después la nota en esa ruta (`.md`); si allí no hay nada, se resuelve como el destino de un wiki-link (pasos 2 a 5 de arriba: la ruta desde la raíz del vault, el final de una ruta, un archivo que no es una nota, el `title`). Una ruta explícita — `/Carpeta/Archivo`, `./Archivo`, `../Carpeta/Archivo` — nombra un único lugar, y no se prueba nada más para ella. Un destino que termina en `/` nombra una carpeta y lleva a su `index.md`. La codificación porcentual se decodifica (`Mi%20carta.md`), los paréntesis angulares y un título se leen como en CommonMark (`[x](<Mi carta.md> "Título")`), y el primer `#` que se escribe inicia un fragmento: con `[texto](#cool-header)` o `[texto](otra.md#cool-header)` el clic aterriza en el encabezado; un `#` que forma parte de un nombre de archivo se escribe `%23`. Los enlaces en cualquiera de los tres formatos de Obsidian — ruta más corta, ruta relativa, ruta absoluta en el vault — se resuelven así; si un archivo está en la ruta desde la carpeta de la nota que enlaza y otro en la misma ruta desde la raíz del vault, Plainva toma el primero, como lo hace un lector de Markdown fuera de la aplicación. El propio Plainva escribe enlaces Markdown relativos y codificados con porcentaje (resúmenes de carpeta, resúmenes preparados). La respuesta es la misma para un clic, el grafo y los retroenlaces, en el escritorio y en el teléfono.
- Los **retroenlaces** se derivan automáticamente, incluso desde wiki-links en frontmatter (eso es lo que hace que las relaciones aparezcan como retroenlaces).

---

### Dependencias (`blockedBy`)

Una propiedad de nota corriente —fuera del espacio de nombres `plainva:`— conforme a **RFC 9253**, el vocabulario que también escribe el plugin TaskNotes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # enlace wiki al predecesor
    reltype: FINISHTOSTART        # vocabulario de RFC 9253
    gap: P1D                      # desfase opcional, ISO 8601
```

- Guarda **solo una dirección** (el sucesor nombra a sus predecesores). La inversa se deduce; un par guardado son dos hechos que pueden contradecirse.
- `reltype` puede ser `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` o `STARTTOFINISH`. Plainva **solo evalúa y dibuja `FINISHTOSTART`**; el resto se conserva intacto.
- `gap` es una duración ISO-8601 y es opcional.
- No escribas un ciclo. Plainva lo rechaza y nombra la ruta que cerraría.

## Bases de datos (`.base`)

Un archivo `.base` es YAML. Guarda una *vista* sobre notas — qué notas (fuentes), cómo mostrarlas (vistas), cómo filtrarlas y ordenarlas, y el esquema de columnas. No guarda **ningún valor de nota**. El formato es compatible con el plugin Bases de Obsidian.

### Reglas estrictas — rompe una y Obsidian rechaza todo el archivo

- **Solo estas claves de nivel superior:** `filters`, `formulas`, `properties`, `summaries`, `views`. Nunca añadas otra clave de nivel superior. (Históricamente, una clave `columns:` de nivel superior rompía todos los archivos — no reintroduzcas ese patrón.)
- **Cada vista necesita un `name` de tipo string no vacío.**
- **Un objeto `filters` lleva exactamente uno de `and` / `or` / `not` en cada nivel** — nunca dos uno al lado del otro.

Plainva mismo repara los archivos antiguos que infringen las dos últimas reglas la próxima vez que los guarda, pero una herramienta que escribe directamente debe respetarlas desde el principio.

### Identificadores de propiedad: cuándo usar el prefijo `note.`

Esto confunde a la gente, así que se explica de forma explícita:

| Dónde | Forma | Ejemplo |
|---|---|---|
| Claves del mapa `properties:` | con prefijo | `note.status`, `file.name` |
| La lista `order:` de una vista | con prefijo | `[file.name, note.status]` |
| `sort[].property` de una vista | con prefijo | `note.due` |
| Dentro de expresiones de **filtro** | **sin prefijo** | `status == "Done"` |
| Dentro de subclaves de `plainva` (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **sin prefijo** | `groupBy: status` |

Regla general: los campos estructurales *de cara a Obsidian* usan `note.<key>` (y `file.<x>` para los integrados como `file.name`, `file.folder`, `file.mtime`); todo lo que está dentro de una **fórmula de filtro** o de un **bloque `plainva`** usa la clave de frontmatter tal cual, sin prefijo.

### Claves de nivel superior

- **`filters`** — qué notas pertenecen a esta base de datos. En Plainva esta clave contiene únicamente las **fuentes** (carpeta/etiqueta); las condiciones de filtro de propiedad se guardan por vista en `views[i].filters`. Ver [Filtros](#filtros).
- **`properties`** — el esquema de columnas, indexado por id de propiedad. Las subclaves nativas de Obsidian como `displayName` (etiqueta del encabezado de columna) están permitidas y se conservan; toda la riqueza de Plainva vive bajo `properties[id].plainva`.
- **`views`** — una lista ordenada de vistas. Cada una necesita un `name` y un `type`.
- **`formulas`** — una función de Obsidian. Plainva no las crea, pero las conserva sin modificar.

### El mapa de subclaves `plainva:`

Todo lo específico de Plainva está bajo namespace. Tres ubicaciones:

**`properties[<note.key>].plainva`** — por columna:

| Clave | Valor | Significado |
|---|---|---|
| `input` | uno de los tipos de entrada de abajo | El tipo de campo de la columna |
| `options` | lista de objetos de opción | Valores curados para selección/estado/selección múltiple |
| `relationBase` | ruta `.base` relativa al vault | Base de datos de destino de la relación (ver [Relaciones](#relaciones-el-contrato-bidireccional)) |
| `relationLimit` | `one` | Cardinalidad: un único enlace. Omitir para ilimitado. |
| `reverseOf` | `{ base, property }` | Marca una columna de **relación inversa calculada** (sin `input`) |
| `rollup` | `{ through, of, fn, where }` | Marca una columna de **agregación calculada** (sin `input`) — véase abajo |
| `previousKeys` | lista de claves simples anteriores (máx. 8) | Rastro de renombrado: un comentario anclado a esta columna vuelve a encontrarla tras un renombrado. Consérvalo; nunca inventes entradas. |

**`views[i].plainva`** — por vista:

| Clave | Valor | Significado |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Tipo de vista exclusivo de Plainva (ver abajo) |
| `groupBy` | clave de propiedad sin prefijo | Columna de agrupación del tablero |
| `dateField` | clave de propiedad sin prefijo | Fecha de inicio del calendario/cronología |
| `endField` | clave de propiedad sin prefijo | Fecha de fin de la cronología |
| `coverImage` | clave de propiedad sin prefijo | Propiedad de imagen de portada de la galería |
| `subItemsProperty` | clave de propiedad sin prefijo | Columna de relación padre (auto-relación) para anidar subelementos |
| `widths` | mapa de id → px | Anchos de columna |
| `dateFormat` | string | Formato de fecha por vista (`default` es implícito — omitirlo) |
| `boardColorMode` | `column` | Tablero: teñir toda la columna con el color de su grupo (`chip` — solo el chip de la cabecera — es implícito; omítelo) |
| `boardLaneBy` | clave de propiedad sin prefijo | Carriles del tablero: el segundo eje de agrupación |
| `boardWipLimits` | mapa de valor de grupo → número | Tablero: límite de trabajo en curso por columna |
| `colorBy` | clave de propiedad sin prefijo | Las barras de la cronología y las tarjetas del tablero toman el color de opción de esta propiedad (en el tablero gana el color propio de la nota) |
| `pinboardOrder` | lista de rutas relativas al vault | Orden manual de las tarjetas del tablón SIN fijar |
| `pinboardPinned` | lista de rutas relativas al vault | Tarjetas fijadas; el orden de la lista es el orden de la sección |
| `pinboardFilterBy` | `tags` o una clave de selección múltiple sin prefijo | Origen de las etiquetas de la barra de chips del tablón (`tags` es implícito — omitirlo) |

Además del bloque `plainva`, una vista puede llevar un objeto nativo **`views[i].filters`** — los **filtros de propiedad por vista** (la misma gramática de raíz única `and`/`or`/`not` que el `filters` de nivel de archivo). Plainva guarda aquí las reglas de filtro de propiedad, un conjunto por vista, de modo que cada vista filtra de forma independiente; el `filters` de nivel de archivo conserva entonces solo las fuentes. Obsidian aplica `views[i].filters` por vista de forma nativa.

**`views[0].plainva`** — claves de todo el archivo, permitidas **solo en la primera vista**:

| Clave | Valor | Significado |
|---|---|---|
| `fileIconColor` | color hex | Tinte del icono de la base de datos (árbol/pestañas/encabezado) |
| `newItemFolder` | carpeta relativa al vault | Dónde guarda el botón "Nuevo" los elementos nuevos |
| `newItemTemplate` | ruta `.md` relativa al vault | Plantilla predeterminada para elementos nuevos |
| `contextFilters` | lista de claves de propiedad simples | Filtros de autorreferencia ("Esta nota") — ver abajo |
| `taskList` | `"<id de cuenta> <id de lista>"` | Lista de tareas del proveedor donde también se crean las tareas nuevas — ver abajo |

`contextFilters` es el equivalente en Plainva al filtro "esta página" de Notion. Cada entrada es una clave de propiedad; cuando la base de datos está incrustada en una nota, sus filas quedan acotadas a esa nota anfitriona a través de esa propiedad (resuelto mediante el índice de enlaces — una propiedad de enlace propia (de relación o de wiki-link simple) hace coincidir las filas que apuntan al anfitrión, una columna inversa calculada hace coincidir aquello a lo que apunta el anfitrión). Deliberadamente **no** se escribe en el `filters` nativo, de modo que Obsidian lo ignora y muestra todas las filas; abierta de forma independiente en Plainva también se descarta (no hay anfitrión) y muestra todas las filas. Varias entradas se combinan con Y.

`taskList` indica la lista de tareas donde una tarea **creada en Plainva** también se crea en el proveedor (Google Tasks, recordatorios de iCloud, Microsoft). El valor es el id de la cuenta y el id de la lista separados por el **primer** espacio — un id de lista de CalDAV puede contener espacios por sí mismo. Sin la clave, una tarea nueva sigue siendo solo una nota. Si el valor deja de resolverse (cuenta eliminada, lista eliminada), Plainva se comporta como si la clave estuviera ausente en lugar de adivinar otra lista. Obsidian la ignora.

### Tipos de entrada

`plainva.input` es uno de:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

Una columna calculada de **relación inversa** **no** tiene `input` — se identifica únicamente por `reverseOf`.
Una columna **`rating`** guarda en el archivo un **número** simple — `animo: 4` — y se dibuja como puntos. Dos subclaves opcionales lo gobiernan:

```yaml
    note.animo:
      plainva:
        input: rating
        ratingMax: 5        # 1 a 10, predeterminado 5
        ratingGlyph: "★"      # un carácter, predeterminado un punto
```

Se ordena y se filtra como `number`. Obsidian no conoce `rating` y muestra la columna como un número, que es lo que es.

**`file.day`** es un campo virtual: el día que representa el **nombre de archivo** de una nota diaria, según la carpeta y el formato de la bóveda. No está en **ninguna** nota, se calcula al consultar y es de solo lectura; solo puede usarse como `dateField` de una vista de calendario o línea de tiempo. Obsidian no lo conoce: una vista que lo use queda vacía allí.

### Agregación

Una columna de **agregación** **no** tiene `input` tampoco. Calcula un valor a partir de las notas a las que apunta una columna de enlace de ESTA base de datos:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # una columna de relación O inversa de esta base de datos
        of: status             # una propiedad de las notas enlazadas
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` es uno de: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` se omite solo para `count`. `where` solo se permite para `countWhere` y `percentWhere`, donde es obligatorio.
- Un operando vacío (`value: ""`) es el operador está-vacío, exactamente igual que en los filtros.
- **El valor no vive en ningún archivo.** Nunca lo escribas en el frontmatter — se recalcula en cada consulta, y un valor escrito estaría mal desde el primer cambio.
- Una agregación incompleta o desconocida se **descarta** al leerla en lugar de tratarse como un error: la columna queda vacía, el archivo se abre.
- Obsidian no conoce la clave y muestra la columna vacía. El archivo sigue siendo válido.

### Opciones y colores

Las columnas de Selección/Estado/Selección múltiple pueden llevar una lista curada de opciones. Cada opción:

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` es un **nombre de paleta**, no un color CSS. Nombres válidos: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. Un color desconocido recurre a un color derivado del valor.

### Tipos de vista

`views[i].type` en el disco es un tipo nativo de Obsidian. Las vistas exclusivas de Plainva se escriben como `type: table` más un indicador `plainva.render`, de modo que Obsidian las degrada a una tabla sencilla:

| Quieres | `type` en el disco | `plainva.render` |
|---|---|---|
| Tabla | `table` | — |
| Lista | `list` | — |
| Galería | `cards` | — |
| Tablero | `table` | `board` |
| Calendario | `table` | `calendar` |
| Cronología | `table` | `timeline` |

### Filtros

`filters` selecciona qué notas están en la base de datos y las acota.

**Las condiciones de fuente** deciden la pertenencia:

- Carpeta: `file.folder == "Path/To/Folder"` (relativo al vault; la carpeta raíz es `""`).
- Etiqueta: `file.hasTag("project")` (sin `#` inicial).

Varias fuentes son simplemente varias entradas. Ningún `filters` en absoluto = todas las notas del vault.

**Dónde viven las condiciones de propiedad:** a nivel de archivo, `filters` se aplica a todas las vistas. Plainva, en cambio, guarda las reglas de filtro de propiedad **por vista** en `views[i].filters` (la misma estructura de raíz única) y conserva a nivel de archivo solo las fuentes, de modo que cada vista puede filtrar de forma independiente. Ambos son válidos para Obsidian; una herramienta puede escribir cualquiera de los dos. Un archivo antiguo con condiciones de propiedad a nivel de archivo sigue funcionando — Plainva las distribuye a cada vista la próxima vez que se guarda.

**Las condiciones de propiedad** usan nombres de propiedad sin prefijo y estos operadores:

| Operador | Expresión |
|---|---|
| igual a | `status == "Done"` |
| distinto de | `status != "Done"` |
| contiene | `contains(labels, "urgent")` |
| no contiene | `!contains(labels, "urgent")` |
| mayor / menor | `priority > "2"`, `priority < "5"` |
| como mínimo / como máximo | `priority >= "2"`, `priority <= "5"` |
| está vacío | `status == ""` |
| no está vacío | `status != ""` |

**Estructura (¡de raíz única!):** uno de `and` / `or` / `not`, cuyas entradas son strings de condición — o un nivel de objetos de grupo anidados `{and:[...]}` / `{or:[...]}` (grupos al estilo Notion). Ejemplo combinando una fuente, una condición y un grupo OR:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### Una `.base` completa y anotada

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

## Relaciones (el contrato bidireccional)

Una relación enlaza notas entre sí. Es lo más propenso a errores al escribir a mano, porque abarca **tres** lugares. Mantén los tres consistentes.

1. **El valor vive en el frontmatter de la nota de origen**, como un wiki-link (o una lista de ellos):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **La `.base` de origen declara la columna de relación** (`relationBase` = la base de datos de destino; `relationLimit: one` para un enlace único):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **La `.base` de destino puede mostrar la relación inversa** con una columna **calculada**. Sus valores **no** se guardan en ningún sitio — se derivan de los enlaces de las notas de origen:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Ejemplo trabajado: Tareas ↔ Proyectos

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

Resultado: en `Projects.base`, la columna calculada `tasks` de **Project Alpha** lista "Write proposal", porque el `project` de esa tarea enlaza de vuelta a ella. Fíjate en que `Project Alpha.md` **no** tiene una clave `tasks:` — el lado inverso es calculado, nunca guardado.

### Lo que NO debes hacer con las relaciones

- **No escribas valores inversos en las notas.** Una columna `reverseOf` es calculada. Escribir una clave `tasks:` en `Project Alpha.md` es incorrecto y no sobrevivirá a un ciclo de lectura/escritura.
- **Haz que los destinos del enlace se resuelvan.** `"[[Project Alpha]]"` debe coincidir con el nombre de una nota existente, o el enlace aparecerá roto.
- **Mantén las rutas relativas al vault** con barras normales y sin `./` inicial (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` es la clave de origen sin prefijo** (`project`), no `note.project`.

### Auto-relaciones y subelementos

Para una relación cuyo destino es la misma base de datos, apunta `relationBase` a esa misma `.base`. Para anidar hijos bajo padres en una vista de tabla, establece `views[i].plainva.subItemsProperty` a la clave de relación padre sin prefijo. Los ciclos se gestionan; con los subelementos desactivados, las filas quedan planas y los valores se conservan.

---

## `index.md` (índice de contenidos de una carpeta)

`index.md` es un nombre reservado para el índice de contenidos de una carpeta.

- **Solo el `index.md` de la raíz puede llevar frontmatter**, y solo `okf_version` — la versión de la convención que sigue el vault (actualmente `"0.2"`; marca el vault como activo en OKF). Un vault que todavía declara `"0.1"` se actualiza en **Configuración → Vault → Mantenimiento → Formato OKF → Versión del bundle → Actualizar…**; el campo heredado `okf_version` se puede eliminar de las notas en el mismo paso. Un `index.md` que no esté en la raíz debe estar **libre de frontmatter** — el frontmatter ahí es una infracción del nombre reservado.
- Un `index.md` **gestionado** por Plainva termina con el marcador `<!-- plainva:index generated -->` (un comentario HTML, invisible en el modo de lectura). Su presencia significa que Plainva mantiene el archivo actualizado automáticamente. Si editas ese archivo a mano, conserva el marcador (y mantén la forma generada) o elimínalo deliberadamente para hacerte cargo del archivo de forma permanente.
- Los listados generados son secciones de enlaces con la forma `* [Título](url/relativa) - descripción`.

Si generas una descripción de carpeta a mano, la opción segura es **no** añadir el marcador — así Plainva nunca la sobrescribirá.

---

### Vistas de grafo (`plainva.render: "graph"`)

Una vista de grafo se guarda como cualquier vista no nativa: `type: table` más el indicador de render. Sus opciones viven en el MISMO namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # relation property keys drawn as edges
      graphColorBy: status         # select/status property -> node color
      graphSizeBy: prio            # number property -> node size
      graphShowExternal: true      # include relation targets outside the view
      graphShowIncoming: true      # incluir relaciones de OTRAS bases de datos que apuntan hacia aquí (p. ej. las tareas de un proyecto)
```

Todas las claves de opción del grafo son opcionales; omítelas por completo cuando no estén definidas. Obsidian renderiza el mismo archivo como una tabla sencilla y no debe dar error.

Una vista de **tablero** (`plainva.render: "board"`) puede llevar además `views[i].plainva.boardColumnOrder` — una lista de claves de columnas de grupo (`__UNGROUPED__` marca la columna sin valor) que recuerda un orden de columnas manual. Los tableros de Selección/Estado reordenan en su lugar las `options` de la propiedad. Omite la clave si no está definida.

### La vista de tablón (`plainva.render: "pinboard"`)

Un tablón se guarda como cualquier vista no nativa: `type: table` más el indicador de render. Sus claves viven en el mismo namespace `views[i].plainva`:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # orden manual de las tarjetas sin fijar
        - "Notes/Groceries.md"
      pinboardPinned:                 # fijadas; el orden de la lista = el orden de la sección
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # origen de las etiquetas de la barra de chips; omitir = tags
```

Reglas: las rutas fijadas no se repiten en `pinboardOrder`. Las tarjetas que no están en ninguna de las dos listas se muestran arriba del todo, las más nuevas primero (por fecha de creación). Las entradas cuyo archivo ya no existe o que salieron del conjunto de fuentes se ignoran y se limpian en el siguiente guardado. Cuando una nota se renombra o se mueve, Plainva reajusta automáticamente las rutas en ambas listas; las herramientas externas deben hacer lo mismo. Obsidian ignora las claves y muestra la vista como una tabla.

## No tocar y seguridad

- **`.plainva/`** contiene copias de seguridad y estado interno. Nunca leas lógica de programa desde ahí ni escribas en ella.
- **`.agent/`** contiene las reglas de IA, los skills y la memoria de Plainva. Modifícala solo si el usuario pide exactamente eso, y respeta `cloud: deny` y `web: deny` (ver la regla de privacidad de IA más arriba).
- **Las claves desconocidas son sagradas.** Cuando reescribas una `.base` o una nota, arrastra sin cambios cada clave que no tenías intención de modificar. Plainva mismo conserva las claves desconocidas de `.base` mediante una copia interna en bruto; un escritor externo debería hacer lo mismo (analizar → cambiar solo lo que se pretende → serializar).
- **Los valores cambian en la nota, no en la `.base`.** Para fijar una celda, edita el frontmatter de la nota. La `.base` solo decide qué notas y columnas se muestran.
- **No añadas claves `.base` de nivel superior** más allá de `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Codificación:** UTF-8. Archivos nuevos: finales de línea LF, sin BOM. Una nota o un archivo de texto que ya tiene finales de línea CRLF o un BOM los conserva — Plainva no los cambia, y una herramienta tampoco debería. La única excepción es un `.base`: Plainva lo escribe de nuevo, con LF y sin BOM, cada vez que cambia su configuración. Un retorno de carro solo como final de línea (archivos antiguos de Mac) se lee, pero no se conserva: Plainva guarda un archivo así con LF la primera vez que lo modifica.

## Ver también

- [Notas y Markdown](Notes_and_Markdown.md) — el mismo material desde el ángulo de escribir a mano en la app
- [Bases de datos (.base)](Databases_Base.md) — bases de datos explicadas para el uso cotidiano
- [OKF](OKF.md) — `type`, la versión del bundle, los campos de confianza de OKF 0.2, index.md y la conversión del vault

## Franja de color / Icono / Etiquetas · nota completa

Filtra por franja de color, icono, tags de toda la nota o propiedad de etiquetas elegida para el panel. Los tags coinciden exactamente: #work no coincide con #workshop ni #work/child. Se combinan texto y frontmatter. Los valores siguen disponibles desde toda la fuente incluso sin resultados; se conservan nombres de iconos desconocidos.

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

- `no contiene`: `!file.tags.contains("#work")`
- `está vacío`: `file.tags.isEmpty()`
- `no está vacío`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Propiedades de la tarea: hora, prioridad, recordatorio, estados

- **Hora de vencimiento.** La propiedad de vencimiento de una tarea — la columna de fecha de la base de datos, `vencimiento` en un vault en español — puede llevar una hora: `vencimiento: 2026-09-21T14:00`. Plainva lee la hora sea cual sea el tipo de la columna; un día puro (`2026-09-21`) y la medianoche (`T00:00`) significan ambos «sin hora». Una base de datos de tareas creada por Plainva tipa la columna como fecha y hora; una más antigua conserva su columna de fecha simple hasta que aceptas la oferta puntual de cambiar. Hacia Google, Microsoft y CalDAV, una tarea sigue viajando solo con su día.
- **Prioridad.** Una columna de selección cuyo nombre significa «prioridad» en uno de los diez idiomas de Plainva (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). El rango es la posición de la opción: la primera = alta, la segunda = media, la tercera = baja; vacía = ninguna. El texto de las opciones lo decides tú.
- **Excepción de recordatorio.** `remind: off` silencia el recordatorio de una tarea; `remind: 30` avisa 30 minutos antes de su hora (solo tiene sentido en una tarea con hora). Sin la propiedad se aplican los ajustes.
- **Estados de la casilla.** `- [ ]` abierta, `- [x]` hecha, `- [/]` en curso, `- [-]` cancelada. En curso cuenta como abierta, cancelada como cerrada; una subtarea cancelada sale del recuento `file.tasks`. Plainva escribe `[/]` y `[-]` solo cuando eliges **Establecer estado**.
- **Marcas de prioridad en una casilla.** Leídas: 🔺 ⏫ (alta), 🔼 (media), 🔽 ⏬ (baja). Escritas: ⏫, 🔼 o 🔽, colocadas delante del primer campo con fecha.

<!-- journal-2026-09-20 -->
## Entradas del diario

- **Dónde.** Bajo un encabezado de la nota diaria cuyo texto es el encabezado del diario configurado en el vault (ajuste **Encabezado del diario**, predeterminado `Journal`); el nivel del encabezado (`#` a `######`) no importa. La sección termina en el siguiente encabezado del nivel superior de la nota. Las líneas dentro de bloques de código y comentarios HTML no son entradas.
- **Forma escrita.** `- HH:mm Texto` — hora local del dispositivo en formato de 24 horas, un espacio y después el texto. Las líneas siguientes de la misma entrada son líneas de continuación, sangradas hasta el texto. Una entrada de tarea lleva la casilla delante de la hora: `- [ ] HH:mm Texto`.
- **También se lee.** `HH:mm:ss`, una hora de un solo dígito (`9:05`), las viñetas `*` y `+`, todos los estados de casilla (`[ ]`, `[x]`, `[/]`, `[-]`), y listas con líneas en blanco entre las entradas. Una línea de lista sin hora no es una entrada y se deja como está.
- **Orden.** Las entradas nuevas se añaden al final de la sección, antes de las líneas en blanco finales; la lista conserva la viñeta y el espaciado que la nota ya usa. Un encabezado que falta se añade con el texto configurado como `## Journal` al final de la nota, con una línea en blanco de separación. Ninguna línea existente se reformatea; los finales de línea (LF o CRLF) y el frontmatter se quedan como están.
- **Fusión.** Cuando dos dispositivos añadieron a la misma sección, la sincronización une las entradas por hora — entradas completas, nunca líneas sueltas; las líneas idénticas una sola vez, con la local primero en caso de horas iguales. Esto también se aplica cuando ambos dispositivos crearon la nota. Cualquier otra diferencia es un conflicto como antes.
- **Ajuste.** `journalHeading` forma parte del perfil de configuración del vault, junto a la carpeta y el formato de la nota diaria, para que todos los dispositivos lean el mismo encabezado.
