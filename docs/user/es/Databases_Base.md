# Bases de datos (.base)

Última actualización: 2026-12-29

Con los archivos `.base` conviertes notas en bases de datos: tablas, tableros, calendarios — con filtros, propiedades tipadas y relaciones entre bases de datos. El concepto se parece a las bases de datos de Notion, con una diferencia decisiva: **los datos no viven en la base de datos, viven en tus notas.**

> **Consejo:** Si creas un nuevo vault a partir de la plantilla **PARA**, **GTD**, **Zettelkasten** o **Journal** (ver [Primeros pasos](Getting_Started.md)), ya tienes bases de datos correspondientes configuradas y enlazadas entre sí — un buen punto de partida para ver cómo encaja todo.

## El concepto central

Un archivo `.base` guarda solo la *vista* de tus notas: qué fuentes (carpetas, etiquetas), qué vistas, qué filtros y columnas. Los valores reales viven en el frontmatter de las notas individuales en Markdown — cada fila de la tabla *es* una nota.

En concreto, eso significa:

- Edita una celda en la tabla y Plainva escribe el valor en el frontmatter de la nota.
- Elimina el archivo `.base` y solo pierdes la vista — todos los datos permanecen en las notas.
- Las mismas notas pueden aparecer en cualquier número de bases de datos a la vez.

El formato de archivo es compatible con el formato Bases de Obsidian (detalles al final de esta página).

## Crear una base de datos

- **Árbol de archivos**: clic derecho → **Nueva base de datos (.base)** — o mediante el botón **Nuevo** de la barra lateral (**Nueva base de datos (.base)**).
- El asistente **Nueva base de datos** pregunta dos cosas: la **Fuente de datos** (al menos una **Carpeta** o una **Etiqueta**; combinarlas acota el resultado — un contador en vivo muestra cuántas notas coinciden) y las columnas (propiedades encontradas en las notas coincidentes, listas para adoptar). Luego **Crear base de datos**.
- **Dentro de una nota**: comando de barra oblicua **Incrustar base de datos** (mostrar una `.base` existente en línea) o **Crear base de datos integrada** (crear una nueva `.base` en la carpeta e incrustarla).

Cada base de datos puede llevar su propio icono con un **Color del icono de la base de datos** — visible en el árbol de archivos, las pestañas y el encabezado.

Una base de datos también puede servir como la **Base de datos de tareas predeterminada** del vault (Configuración → **Notas y organización**): la [vista Tareas](Tasks.md) muestra entonces sus entradas como una sección propia y puede mover casillas desde las notas a ella.

## Vistas

Una base de datos puede tener cualquier número de vistas; cada una tiene un **Tipo de vista**:

| Vista | Para qué sirve |
|---|---|
| **Tabla** | Cuadrícula clásica, ordenable, con edición en línea y subelementos opcionales |
| **Lista** | Un bloque por entrada: el título y, debajo, cada columna visible con su etiqueta y su valor, con saltos de línea, en el ordenador y en el teléfono. En el teléfono todavía faltan las propiedades del archivo, como el tamaño y la fecha de modificación. |
| **Galería** | Tarjetas con una **Imagen de portada** opcional |
| **Tablero** | Columnas al estilo Kanban agrupadas por una propiedad (**Agrupar por**) — arrastrar tarjetas entre columnas cambia el valor; arrastrar un **encabezado de columna** reordena las columnas |
| **Calendario** | Entradas por **Campo de fecha** en **Mes**, **Semana** o **Día**, arrastrables |
| **Cronología** | Eje temporal con **Fecha de inicio** y **Fecha de fin** opcional |
| **Tablón** | Tablero de notas adhesivas al estilo Google Keep — las tarjetas muestran el contenido renderizado de la nota (sección propia más abajo) |

**Añadir vista** crea más; **Opciones de vista** ofrece **Renombrar**, **Duplicar**, **Eliminar** y reordenar por arrastre. Plainva recuerda la última vista activa por archivo. Calendario y Cronología necesitan un campo de fecha (**Solo fecha** o **Fecha y hora** como **Formato**); las entradas muestran los campos activados en **Propiedades**.

## Configurar: pestañas para vista, columnas, filtro, orden, fuente de datos

El botón **Configurar** (arriba a la derecha) abre el panel **junto a** la vista activa, de modo que cada cambio se refleja de inmediato en la tabla o el tablero. Unas **pestañas** en la parte superior permiten elegir un área — solo se muestra una a la vez, en lugar de una lista larga. Un pequeño indicador muestra, en cada área, si afecta a **Esta vista** o a **Toda la base**:

- **Vista** — el **tipo de vista** como selector de mosaicos con iconos (Tabla, Lista, Tarjeta, Tablero, Galería, Calendario, Cronología, Tablón) junto con sus opciones específicas del tipo: agrupación y color de columna del tablero, el campo de fecha para calendario/cronología, la imagen de portada de la galería, subelementos, formato de fecha. Estos selectores solo ofrecen propiedades del **tipo correspondiente**: el **campo de fecha** solo propiedades de fecha, **Agrupar por** solo propiedades de selección/estado/selección múltiple/relación, la **imagen de portada** solo propiedades de texto/URL. Para el tipo de vista **Grafo**, la pestaña **Propiedades** está desactivada — el grafo no muestra columnas (el color, el tamaño y las aristas se configuran en su propia barra de herramientas).
- **Columnas** — las propiedades de la vista, divididas en **Visibles** y **Ocultas**. Haz clic en el ojo para mostrar u ocultar una columna; arrastra el asa para reordenar. Cada fila muestra una etiqueta con el tipo de campo, el engranaje abre el editor de columnas, **Nueva propiedad** añade una.
- **Filtro** — cada regla se muestra como una frase en **chip** legible (p. ej. "El estado no es Hecho"); haz clic para desplegar el editor (propiedad, operador, valor). Los operadores se adaptan al tipo de campo: **es** / **no es** / **contiene** / **no contiene** / **está vacío** / **no está vacío**, para números **mayor que** / **menor que** / **como mínimo** / **como máximo**, para fechas **después de** / **antes de** / **desde** / **hasta**. La **Lógica** de arriba decide si deben cumplirse **Todas** las condiciones (Y) o **Cualquiera** (O). **Añadir grupo** crea grupos de filtros al estilo Notion: un cuadro con su propia lógica Y/O dentro de la lógica principal. Los filtros muy anidados procedentes de Obsidian aparecen como **Filtro complejo (no editable)** — se conservan y se aplican. Los filtros se guardan **por vista**; todo vive en el archivo `.base`, no en un almacén aparte.
- **Orden** — varias reglas de orden (**Ascendente**/**Descendente**); cambia su prioridad arrastrando.
- **Fuente de datos** — las fuentes de carpeta y etiqueta de la base de datos (también se puede elegir la **Carpeta raíz**). Sin fuente = todos los archivos. Se aplica a toda la base de datos, no solo a la vista activa.

En el teléfono, **Configurar** abre las mismas áreas como una lista; tocar una de ellas entra en esa área de detalle, y la flecha atrás permite salir.

## Propiedades y tipos de campo

Al hacer clic en el encabezado de una columna se abre el editor de propiedades (**Propiedad: X**):

- **Nombre** — renombrar afecta a las notas: al guardar, la propiedad se renombra en el frontmatter de todas las notas coincidentes (con confirmación e indicador de progreso). Plainva pregunta antes a cada nota: si alguna no puede recibir el nuevo nombre —ya tiene una propiedad con ese nombre, o el bloque al principio no se puede leer como propiedades—, no se renombra nada y un mensaje nombra esas notas.
- **Tipo de campo** — Texto, Número, Valoración, Casilla de verificación, Fecha, Fecha y hora, Lista, Etiquetas, Selección, Estado, Selección múltiple, URL, Correo electrónico, Teléfono, Relación (el mismo menú de tipos agrupado que en el panel de **Propiedades** de las notas). Una propiedad de URL, correo o teléfono solo abre enlaces web, de correo y de teléfono ([Notas y Markdown](Notes_and_Markdown.md), «Enlaces hacia fuera»). Si una columna cambia entre **Fecha** y **Fecha y hora**, Plainva reescribe los valores en las notas: un día recibe las 12:00 y, antes de que se pierdan las horas, Plainva pregunta — en el editor de columna, en el **Formato** de una vista de calendario o de línea de tiempo y en el teléfono.
  Una **Valoración** es un número dibujado como puntos (cinco, salvo que la columna diga otra cosa). El archivo guarda `animo: 4`, un número simple que también leen Obsidian y cualquier hoja de cálculo; se ordena y se filtra como un número. Pulsas el punto que debe contar; pulsar el valor actual lo borra.
- **Día del nombre del archivo** (`file.day`) — los calendarios y las líneas de tiempo pueden colocar las notas diarias por su **nombre de archivo**, sin que la fecha esté además en el frontmatter. El campo aparece en el selector de campo de fecha en cuanto la bóveda nombra notas diarias (carpeta y formato en **Ajustes → Tu bóveda → Notas diarias y diario**); se calcula a partir del nombre, no está en ninguna nota y no se puede editar, así que una tarjeta colocada de este modo tampoco se puede arrastrar a otro día (eso renombraría el archivo). Obsidian no conoce este campo: una vista que lo use queda vacía allí.
- **Opciones** (para Selección/Estado/Selección múltiple) — valores fijos con un **Color** y, para **Estado**, un **Grupo**/etapa (p. ej. pendiente → en curso → hecho); reordenar arrastrando. Al abrir el editor de la columna, la lista de opciones ya viene rellenada con los valores que se usan en la base de datos, así que puedes asignarle un color a cada uno sin necesidad de volver a escribirlo.
- **Eliminar propiedad** — quita la columna, el esquema, los filtros y las reglas de orden de la base de datos. La casilla **Quitarla también del frontmatter de las notas** (activada por defecto) limpia además las notas de origen. Una nota que no se puede cambiar conserva la propiedad; un mensaje cuenta las notas modificadas y las que fallaron. Una nota que ya no está cuando le llega el turno cuenta como omitida, no como fallida — también al renombrar.

Notas sobre el comportamiento:

- Si a una propiedad le falta en algunas notas, Plainva ofrece **añadirla (vacía) a N archivos de origen**. En el teléfono, la hoja de la propiedad ofrece lo mismo en **Faltan valores**. En **Configurar**, el campo de fecha de un calendario o de una línea de tiempo y la agrupación de un tablero ofrecen **Crear campo nuevo**: Plainva crea la propiedad y la añade (vacía) a las notas mostradas.
- Para **Selección**, **Estado**, **Selección múltiple**, **Lista** y **Etiquetas**, una coma en un valor separa varias entradas; en el tipo **Texto** la coma se queda como texto normal.
- Los campos de sistema OKF `type` y `okf_version` también están protegidos aquí: nombre, tipo de campo y eliminar están bloqueados, y las celdas de `okf_version` son de solo lectura (contexto: [OKF](OKF.md)).

## Relaciones

Las relaciones enlazan notas entre sí — como en Notion, pero guardadas como `[[enlaces internos]]` completamente normales en el frontmatter (visibles en Obsidian como enlaces de propiedad en los que se puede hacer clic).

- **Crearlas**: añade una propiedad de tipo de campo **Relación**. Opcionalmente elige una **Base de datos de destino (.base)** — entonces el selector solo sugiere notas de esa base de datos (vacío = **Cualquier nota**; **Esta base de datos** permite auto-relaciones). La **Cardinalidad** limita a **Exactamente 1** o permite **Sin límite**.
- **Establecer valores**: el selector busca notas, excluye la entrada actual y puede crear un destino al vuelo mediante **Crear nueva nota**. Un chip que dice "La nota enlazada no existe" marca un enlace roto (destino eliminado o renombrado fuera de Plainva).
- **Abrir una nota enlazada**: un clic en un chip abre su nota; un clic junto a los chips abre el selector. En el teléfono, un toque hace lo mismo, en la tabla y en una tarjeta. Un valor en una columna de tipo correo electrónico o teléfono también se abre con un clic o un toque, y una URL también; en el ordenador, la URL tiene que empezar por `http://` o `https://`.
- **Relación inversa**: la opción **Mostrar en "X"** crea una columna calculada en la base de datos de destino que muestra los enlaces en sentido inverso — es directamente editable (las ediciones se escriben en las notas que enlazan). Eliminar la relación también elimina su columna inversa. En el teléfono, un toque junto a los chips de una celda así abre el selector con las notas de la base de datos que enlaza; elegir una escribe el enlace en esa nota.
- **Subelementos**: para las auto-relaciones puedes **Activar subelementos** — las entradas con una relación padre aparecen plegables bajo su entrada padre en la tabla (los ciclos se gestionan; desactivado, la lista permanece plana y los valores se conservan).
- **Tablero por relación**: los tableros pueden agruparse por una relación; arrastrar tarjetas entre columnas reescribe el enlace.
- **Filtrar por relaciones**: contiene / no contiene / está vacío / no está vacío, con un selector de notas.
- Los retroenlaces también cuentan: los enlaces del frontmatter aparecen en el panel de **Retroenlaces**, y los renombrados de archivos actualizan automáticamente los enlaces de relación.

## Agregaciones

Una **agregación** calcula un valor a partir de las notas hacia las que apunta un enlace — "cuántas de las tareas de este proyecto siguen abiertas", "cuánto esfuerzo hay en total en él", "cuándo vence la última".

- **Crearla**: una nueva propiedad de tipo de campo **Agregación**. Eliges tres cosas: el **enlace** a través del cual calcular (una relación o una relación inversa de esta base de datos), la **propiedad** de las notas enlazadas y el **cálculo**. **Recuento con condición** y **Porcentaje con condición** añaden una **condición** — con los mismos operadores que usan los filtros.
- **Cálculos**: recuento · recuento con condición · porcentaje con condición · suma · promedio · mediana · valor mínimo y máximo · fecha más antigua y más reciente · marcado y no marcado · con y sin valor · valores distintos.
- **Vista previa**: mientras la configuras, el editor muestra los valores que produciría para las primeras entradas. Siguen el mismo camino que la columna terminada, así que la vista previa no puede mostrar nada distinto de lo que mostrará la tabla.
- **El valor nunca se guarda.** Se calcula cada vez que se muestra — como la relación inversa. Ninguna nota indica "12 tareas abiertas", así que ninguna sincronización puede arrastrar un número obsoleto y ningún dispositivo puede afirmar otro distinto. La celda, por tanto, **no es editable**: lo que quieras cambiar, lo cambias en las notas enlazadas.
- **Nada que medir no es cero**: una suma sin un solo valor numérico queda vacía en lugar de afirmar 0. El **recuento**, en cambio, cuenta notas — un proyecto sin tareas tiene honestamente 0.
- **En Obsidian** la columna queda vacía: Obsidian no conoce la agregación y muestra la base de datos como una tabla sin esos valores. El archivo sigue siendo válido, no se pierde nada.
- **Límite**: una agregación no calcula sobre otra agregación. Si el enlace elegido apunta a una columna calculada, la nueva columna queda vacía.

## Resumen

Una columna de tabla puede llevar una línea debajo que la resuma — la **Suma** de un esfuerzo, la fecha **Más temprana**, o cuántas filas tienen siquiera un valor.

- **Configurar → Propiedades → Resumen**: El nombre de cada propiedad visible queda encima del selector. Elige un resumen debajo; Sin resumen lo elimina. Funciona en escritorio y móvil. Las fórmulas propias conservan su nombre y el archivo intacto; Plainva no las calcula.
- **Cálculos**: Promedio · Mín · Máx · Suma · Rango · Mediana · Desv. típica · Más temprana · Más tardía · Marcadas · Sin marcar · Sin valor · Con valor · Distintos.
- **El pie calcula sobre las filas que muestra la vista** — no sobre todo el vault. Por tanto, un filtro también cambia el número de debajo.
- **Nada que medir no es cero**: una columna sin un solo valor utilizable deja su pie de columna en blanco en lugar de afirmar 0. Una columna sin pie de columna propio queda en blanco y nunca toma prestado el número de la columna vecina.
- **Visible en Obsidian**: los pies de columna son una función propia de Obsidian, no una incorporación de Plainva. Lo que configuras aquí lo ves allí — y al revés. Las expresiones de fórmula personalizadas escritas en Obsidian se conservan en el archivo; Plainva simplemente no muestra ningún valor para ellas.

## Planificar proyectos: hitos, dependencias, esfuerzo

La vista de cronología convierte una base en un plan. Cuatro elementos lo sostienen, y todos viven en las notas, no en el archivo `.base`:

- **Un hito** es una entrada con fecha y **sin fin**. La cronología lo dibuja como un rombo en lugar de una barra: un momento, no un periodo. No hay nada que activar: deja vacía la propiedad de fin.
- **Las dependencias** dicen «esto no puede empezar hasta que aquello termine». La propiedad es `blockedBy` y su forma sigue **RFC 9253**, el mismo vocabulario que el plugin TaskNotes ya escribe:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"
    reltype: FINISHTOSTART
    gap: P1D
```

  Solo se guarda **una** dirección: un par guardado son dos hechos que pueden contradecirse. Solo se evalúa y dibuja `FINISHTOSTART`; los demás tipos sobreviven intactos en el archivo. Un ciclo se rechaza al escribirlo, nombrando la ruta que cerraría.
- **Un conflicto se informa, nunca se corrige.** Si una tarea empieza antes de que termine aquella a la que espera, la flecha se pone roja y sigue roja. Las fechas son tu afirmación; Plainva solo dice que dos de ellas no concuerdan.
- **El esfuerzo** es un simple número de minutos en la propiedad que elijas (la plantilla **Proyecto** la llama `effort`). Un pie de columna lo suma; un resumen lo acumula sobre las tareas de un proyecto.
- **El tiempo real** *no* se guarda. Se lee de las citas que la tarea bloqueó, así que sigue siendo correcto cuando mueves o redimensionas la cita. Sin cuenta de calendario, la columna muestra un guion en lugar de un cero: «no medido» y «medido, y no fue nada» son afirmaciones distintas.

## ¿Dónde encaja esta nota? (contexto de base de datos)

Cuando abres directamente una entrada de base de datos — desde el árbol de archivos, desde la búsqueda o mediante un `[[enlace]]` — Plainva ahora te dice de qué forma parte:

- Encima de la nota hay una **línea de contexto**: las bases de datos a las que pertenece la nota, como chips en los que se puede hacer clic (un clic abre la base de datos), seguidas de la ruta `entrada padre / esta nota` cuando la base de datos usa subelementos. Si la nota pertenece a **varias** bases de datos, aparecen todas — la línea se ajusta a varias líneas en lugar de omitir alguna.
- En la barra lateral derecha, la sección **Bases de datos** muestra lo que solo la base de datos sabe de la nota. Cada base de datos a la que pertenece tiene una línea con su nombre y su vista — un clic la abre — y la posición en la vista (**12 / 34**) con flechas a la entrada anterior y siguiente. Debajo están los campos que la base de datos **calcula** para esta nota y que no figuran en ningún archivo: agregaciones, relaciones inversas y datos del archivo como el momento de la última modificación. Las columnas que la propia nota lleva no se repiten: una línea las nombra (**En Propiedades: …**) y se editan una sola vez, en la sección **Propiedades**. Una nota que pertenece a varias bases de datos obtiene un bloque por cada una. Debajo siguen la **entrada padre**, los **subelementos** (plegables) y las entradas **enlazadas** mediante relaciones — cada una en la que se puede hacer clic. En el teléfono, lo mismo aparece en la pestaña **Bases de datos** de la ficha contextual de la nota.
- La posición solo aparece cuando la nota realmente **está** en la vista: la pertenencia a una base de datos deliberadamente no depende de los filtros de una vista, así que ambas pueden diferir legítimamente.
- La sección **Propiedades** es el lugar de esos valores: cada campo del frontmatter de la nota como una fila, editable en el sitio.
- Si una nota no pertenece a ninguna base de datos, no aparece ni la línea ni la sección. Nada de esto se escribe en la nota: el contexto se recalcula a partir de tus archivos `.base` y tus enlaces cada vez que la abres, y la nota en sí sigue siendo Markdown normal.

## Crear nuevos elementos

El botón **Entrada** de arriba a la izquierda (antes **Nuevo**; claramente separado del **Nuevo** global de la barra lateral) crea un nuevo elemento:

- El nombre del archivo sigue el patrón `{nombre de la base de datos}_{número correlativo}` (los espacios se convierten en `_`); la nota empieza con un encabezado a juego y hereda las fuentes de etiquetas de la base de datos y los valores de filtro simples, de modo que aparece de inmediato en la vista. Después se abre la ventana de vista previa para rellenarla.
- **Carpeta de almacenamiento**: los elementos nuevos siempre acaban en una carpeta designada. Si la base de datos no tiene ninguna fuente de carpeta, un diálogo te guía una vez por su creación; con varias fuentes de carpeta eliges una vez. Cámbialo en cualquier momento mediante el menú de flecha del botón → **Cambiar carpeta de almacenamiento…**.
- **Plantillas**: el menú de flecha (**Plantillas y carpeta de almacenamiento**) lista las plantillas de la carpeta de plantillas de tu vault — úsala una vez, márcala con una estrella mediante **Establecer como predeterminada** (entonces cada clic en **Entrada** de esta base de datos la usará) o **Crear nueva plantilla** (una plantilla nueva empieza con un encabezado `# {{title}}`, de modo que las entradas creadas a partir de ella heredan el nombre de archivo como H1). El mismo menú también ofrece **Abrir carpeta de plantillas**, que muestra la carpeta de plantillas en el árbol de archivos: las plantillas son notas normales que puedes editar, renombrar o eliminar allí. Sin plantilla predeterminada, una **Entrada** empieza con la plantilla que **Plantillas por carpeta** indica para su carpeta de almacenamiento o **Plantillas por tipo de nota** para su tipo — como cualquier nota nueva, en el escritorio y en el teléfono.
- **Plantillas por base de datos**: las plantillas se pueden asignar a bases de datos. Por defecto, el menú de flecha solo muestra las plantillas asignadas a esta base de datos (más su plantilla predeterminada); todo lo demás es accesible mediante **Mostrar todas las plantillas (n)**. Asígnalas justo ahí — el icono de base de datos de cada fila indica **Asignar a esta base de datos** o **Quitar la asignación a esta base de datos** — o desde la propia plantilla: el menú **⋮** del editor ofrece **Bases de datos de destino…**, un diálogo con un campo de búsqueda donde asignas la plantilla a cualquier número de bases de datos. Una plantilla creada desde una base de datos mediante **Crear nueva plantilla** empieza asignada a ella. La asignación se guarda como una lista `plainva.templateFor` en el frontmatter de la plantilla (ver la [Referencia del formato de archivo](File_Format_Reference.md)); nunca se copia en las entradas creadas a partir de la plantilla, y cuando una `.base` se renombra o se mueve, o se renombra o mueve su carpeta, las asignaciones la acompañan, en el ordenador y en el teléfono. El comando de barra oblicua **Insertar plantilla** permanece deliberadamente sin filtrar — inserta texto en una nota existente y no tiene contexto de base de datos.
- **Listas de tareas**: si la base de datos es una base de datos de tareas y has conectado una cuenta de calendario/tareas, **Configurar → Fuente de datos** muestra la fila **Crear también nuevas tareas en**. Elige allí una lista y cada tarea creada en Plainva también se crea en esa lista en el proveedor — desde **+ Nueva tarea**, desde una casilla movida y desde un correo capturado como tarea, por igual; sin elegir nada, sigue siendo solo una nota, como antes. La elección pertenece a la base de datos (guardada como `plainva.taskList`, ver la [Referencia del formato de archivo](File_Format_Reference.md)), no a la tarea individual, y la fila solo aparece cuando una cuenta realmente ofrece una lista de tareas. Si la lista elegida desaparece más tarde (cuenta eliminada, lista eliminada), Plainva no crea la tarea en otro sitio — trata la base de datos como si no se hubiera elegido nada. La nueva tarea recuerda qué tarea le corresponde en el proveedor; sin esa nota, la próxima sincronización crearía una segunda nota para la misma tarea. Si la creación en el proveedor falla, la nota permanece y Plainva lo indica — la nota es el entregable, la tarea en el proveedor el añadido.
- **Marcadores de posición de las plantillas**: las plantillas interpolan `{{title}}`, `{{date}}` y `{{time}}`. Cuando *insertas* una plantilla en una nota (comando de barra oblicua **Insertar plantilla** / `Mod+Alt+T`), se resuelven dos más: `{{cursor}}` marca dónde queda el cursor después de insertar, y `{{prompt:Etiqueta}}` te pide un valor (etiquetado *Etiqueta*) e inserta tu respuesta. Crear una nota *nueva* a partir de una plantilla se comporta ahora de la misma manera: Plainva pregunta de una sola vez todos los valores `{{prompt:…}}` y coloca el cursor en `{{cursor}}` al abrirse la nota. Solo las rutas en segundo plano (sincronización de tareas, captura de correo) nunca se preguntan: ahí las respuestas quedan vacías. La lista completa de marcadores de posición está en [Notas y Markdown](Notes_and_Markdown.md).
- **Renombrar, duplicar, eliminar**: al hacer clic derecho en una entrada, cada vista (tabla, lista, tarjetas, tablero, calendario, línea de tiempo) ofrece **Abrir**, **Abrir en división**, **Renombrar…**, **Duplicar** y **Eliminar…**; la eliminación pasa por el diálogo en cascada habitual. Las mismas acciones están en el menú ⋮ de la ventana emergente, y un doble clic en su título también renombra. Si el encabezado aún refleja el nombre del archivo (el estado de una entrada `{nombre de la base}_{número}` recién creada), acompaña al renombrado; un encabezado escrito por ti nunca se toca.

## Tablón (notas adhesivas al estilo Google Keep)

El tipo de vista **Tablón** muestra las notas de la base de datos como tarjetas con su contenido renderizado — un tablón lleno de notas adhesivas. Las tarjetas renderizan texto, listas y casillas de verificación en las que se puede hacer clic (un clic marca la tarea directamente en la nota), imágenes y formato; las tablas, fórmulas e inclusiones aparecen como marcadores de posición discretos. Al hacer clic en una tarjeta se abre la nota en la ventana de vista previa.

- **Nueva entrada**: En un tablón, **Entrada** abre la ventana **Nueva entrada**: un campo de título y el editor completo en la vista en vivo — el mismo editor que en cualquier nota, con autocompletado, imágenes pegadas y comandos de barra. La nota se crea en la carpeta de almacenamiento de la base de datos en cuanto se abre la ventana (con una marca de tiempo como nombre). **Guardar** o Ctrl/Cmd+Enter la conserva: el título se convierte en el nombre del archivo y el primer encabezado; sin título se queda el nombre con la marca de tiempo. Cerrar (X o Esc) conserva todo lo que escribiste — una ventana vacía no deja nada. **Descartar** pregunta primero y mueve una nota con contenido a la papelera. La entrada toma las etiquetas activas del tablón y los valores de filtro de la vista; en **Heredado** quitas los que no quieras antes de guardar. Si la base de datos tiene una plantilla predeterminada, esta rellena el texto (sus preguntas van antes). El estado vacío de un tablón vacío y un tablón incrustado en una nota abren la misma ventana.
- **Fijar**: El botón de fijar (arriba a la derecha al pasar el cursor sobre una tarjeta) eleva una tarjeta a la sección **Fijadas**.
- **Organizar**: Arrastra las tarjetas para reordenarlas; el orden vive en el archivo `.base` y se sincroniza con él. Las tarjetas aún no organizadas (recién capturadas o creadas fuera de la app) aparecen arriba del todo, las más nuevas primero. Si hay una regla de orden establecida en **Configurar**, esta prevalece — entonces el arrastre queda desactivado.
- **Etiquetas**: La barra de chips encima del tablón filtra las tarjetas — por defecto por etiquetas, y se puede cambiar a una propiedad de selección múltiple (**Configurar** → **Origen de las etiquetas**). Varios chips filtran combinados con Y; la selección es efímera y nunca se escribe en el archivo. Edita las etiquetas de una tarjeta mediante **Etiquetas** en el menú contextual de la tarjeta.
- **Color**: El menú contextual tiñe la tarjeta. El color es el color de encabezado de la nota (`plainva.header_color`) — se aplica en todos los lugares donde aparece la nota, incluido el encabezado del editor.
- **Propiedades**: las propiedades marcadas en **Configurar** → **Propiedades** se muestran como líneas compactas en la parte inferior de cada tarjeta — las fechas siguen el formato de fecha de la vista, los valores vacíos se omiten.
- **Móvil**: En el teléfono, tocar abre la nota, mantener pulsado muestra las acciones (fijar, etiquetas, color, eliminar), arrastrar tras mantener pulsado reordena. **Entrada** (＋) abre la página **Nueva entrada** con título, editor y barra de formato — la misma nota que en el escritorio; **Listo** guarda y volver atrás conserva lo que escribiste. El teléfono muestra una base de datos incrustada en una nota como filas que llevan a la base de datos; la entrada nueva se crea allí. Consejo: apunta la base de datos a tu carpeta de entrada (**Ajustes** → **Carpetas**) y tanto las notas rápidas del ＋ como los textos compartidos desde otras apps caerán directamente en el tablón.

Nota para vaults sincronizados: si dos dispositivos organizan el tablón al mismo tiempo, puede aparecer una copia `.CONFLICT` del archivo `.base` — solo se ve afectada la organización, nunca el contenido de las notas; elimina o fusiona la copia.

## Uso cotidiano

- **Edición en línea**: un solo clic en una celda (o en el valor de una tarjeta) la hace editable — en todas las vistas. Un valor de texto se abre en un campo que crece y se ajusta con el texto, de modo que un valor largo sigue siendo legible por completo mientras lo cambias. Sigue siendo un solo valor: **Enter** guarda, y un salto de línea pegado se convierte en un espacio.
- **Abrir**: un clic en el título de una entrada abre la nota en la ventana de vista previa — una ventana flotante que puedes arrastrar por su barra de título y redimensionar desde la esquina. Mantiene su propio historial de **Atrás**/**Adelante** para las notas que abres dentro de ella, tiene un interruptor que muestra una columna de **Propiedades** para la nota mostrada, y ofrece **Abrir como pestaña** y **Abrir en panel dividido**. `Ctrl`+clic abre directamente en el panel dividido; alternativamente, arrastra una tarjeta a la zona de destino **Suelta aquí: abrir en panel dividido**. La columna de propiedades se puede ensanchar o estrechar arrastrando su borde izquierdo (mínimo 232 px); por debajo de 280 px coloca la etiqueta encima del valor, como la barra lateral derecha.
- **Arrastrar**: mientras arrastras tarjetas (Tablero, Calendario, Cronología), una tarjeta fantasma sigue al cursor. En un **Tablero** también puedes arrastrar un **encabezado de columna** para reordenar las columnas — en los tableros de **Selección**/**Estado** esto reordena las opciones de la propiedad (así que los desplegables en todas partes lo siguen); los tableros de relación y de texto libre recuerdan el orden por vista.
- **Ancho de columna**: en la tabla, arrastra el borde derecho de la cabecera de una columna para hacerla más ancha o más estrecha; Escape cancela el arrastre. El ancho se guarda en la vista. Las columnas sin ancho siguen ajustándose a su contenido, una tabla más ancha que la ventana se desplaza en horizontal, y en una columna con ancho un valor largo continúa en más líneas. Una columna nunca es más estrecha que los botones de su cabecera, las marcas de una **Valoración**, que pulsas directamente en la celda, o la flecha de la primera columna con **Subelementos**. Mientras editas una de sus celdas, o mientras una celda muestra un **Valor sugerido** o sus **Comentarios**, la columna se ensancha para ellos, y el ancho guardado sigue siendo el que elegiste. El teléfono también muestra los anchos guardados, exactamente como se guardaron y hasta 60 px, porque sus cabeceras de columna no tienen botones; allí estableces un ancho tocando la cabecera de una columna: en **Ancho en esta vista** eliges **Automático**, **Estrecho · 80**, **Medio · 140** o **Ancho · 220**. Un ancho que no es ninguno de estos, por ejemplo uno arrastrado en el escritorio, aparece como una etiqueta marcada propia, como **Personalizado · 173 px**, hasta que eliges un nivel; **Automático** elimina el ancho.
- **Color del tablero**: en los ajustes de **Vista** de un tablero, **Color de columna** permite que una columna adopte el color de su grupo — ya sea **Columna completa** (se tiñe toda la columna) o **Solo el chip** (solo el chip de la cabecera, la opción por defecto). Se aplica a los grupos de Selección/Estado/Selección múltiple.
- **Color de tarjeta**: una tarjeta del tablero se tiñe con el color propio de la nota — **Color** en el menú de la tarjeta lo establece; es el mismo color que muestran la cabecera de la nota y su tarjeta del tablón. **Color de tarjeta según** en los ajustes de **Vista** tiñe las demás tarjetas con el color de opción de una propiedad de Selección/Estado/Selección múltiple; el color propio de una nota tiene prioridad.
- **Lista de tareas en la tarjeta**: una tarjeta cuya nota contiene líneas `- [ ]` muestra una barra de progreso con el recuento; un clic despliega las líneas, ahí las marcas o añades una subtarea en el campo de abajo (se coloca después de la última casilla de la nota). El recuento es también la columna **Lista de tareas**, disponible en cada vista bajo **Propiedades**.
- **Carriles**: en **Vista** (en el teléfono: **Configurar**), **Carriles por** añade un segundo eje — una fila por cada valor de otra propiedad de selección, estado o relación (prioridad, responsable…), con las mismas columnas en cada fila. Arrastrar una tarjeta a una celda escribe la propiedad de la columna y la del carril; la flecha pliega un carril, y Plainva recuerda eso por archivo. En el teléfono los carriles se apilan, y el chip de carril en una tarjeta la mueve a otro carril.
- **Límite de WIP**: haz clic en el recuento del encabezado de columna e introduce el número máximo de tarjetas que debe tener la columna — el encabezado mostrará entonces `6/5` en el color de advertencia en cuanto la columna lo supere. Los ajustes de **Vista** (en el teléfono: **Configurar**) recogen los límites de todas las columnas; vacío significa sin límite.
- **Incrustar**: las bases de datos se pueden incrustar en notas (comando de barra oblicua **Incrustar base de datos** o `@` → **Bases de datos**) y usarse ahí con toda su funcionalidad.
- **Alcance automático dentro de un elemento relacionado**: cuando incrustas una base de datos dentro de un único elemento de una base de datos *relacionada*, se filtra automáticamente a ese elemento — incrusta la base de datos de tareas dentro de la nota de un proyecto y solo verás las tareas de ese proyecto. Esto funciona en ambos sentidos (incrusta el lado de "varios" para ver las filas que apuntan al elemento anfitrión, o el lado de "uno" para ver a qué apunta el anfitrión) y también con bases de datos autorreferenciales (auto-relaciones) que tienen una jerarquía de padre y subelementos (incrustar la base de datos dentro de un elemento muestra los subelementos de ese elemento, anidados). Un pequeño chip **Filtro** en el encabezado de la base de datos incrustada muestra a qué está acotada; úsalo para cambiar la relación o elegir **Mostrar todo**. El alcance nunca se escribe en el archivo `.base`, de modo que la misma base de datos muestra las filas correctas en cada elemento en el que está incrustada.
- **Las entradas nuevas heredan el enlace**: crear una entrada con **Entrada** dentro de una incrustación acotada de este tipo la enlaza automáticamente con el elemento anfitrión (una tarea que creas en la lista de tareas incrustada de un proyecto pertenece de inmediato a ese proyecto). En el sentido inverso, es el elemento anfitrión el que se enlaza con la nueva entrada; una relación de valor único ya asignada no se modifica.
- **Filtro explícito "Esta nota" (como el filtro "esta página" de Notion)**: en vez de depender del alcance automático, puedes hacerlo explícito y permanente. En **Configurar → Filtro**, añade una regla sobre una propiedad de relación y elige el valor **Esta nota**. La base de datos queda entonces acotada a la nota en la que esté incrustada — ideal para **plantillas**: incrusta la base de datos de tareas en una plantilla de proyecto, y cada proyecto creado a partir de ella muestra sus propias tareas. Funciona con cualquier propiedad de wiki-link, no solo con relaciones detectadas, y un filtro explícito **Esta nota** tiene prioridad sobre el alcance automático. Este filtro solo vive en Plainva (no se escribe en la `.base` como un filtro normal), de modo que tanto Obsidian como una apertura independiente muestran todas las filas.
- **Comentarios en una celda**: si una propiedad tiene anotaciones, su celda muestra un pequeño punto con el número de hilos abiertos — en **Tabla**, **Tablero** y **Galería**. Un comentario cuelga de la **nota y su clave de propiedad**, no del `.base`: la misma anotación aparece por eso en cada base de datos que muestre la nota, y en el panel **Propiedades** de la propia nota. **Comentar esta propiedad** en el menú de la celda inicia un hilo nuevo. Al renombrar una columna los comentarios la acompañan; si la propiedad se elimina, la tarjeta sigue siendo legible y nombra el valor que registró. Más sobre esto en [Seguridad y uso compartido](Security_and_Sharing.md).
- **Valores sugeridos**: cuando el asistente de IA propone un valor para una propiedad de una entrada, la celda de esa entrada lo muestra teñido, con un pequeño destello — junto a lo que la celda dice ahora, si dice algo. Haz clic en el valor y elige **Aceptar**, **Rechazar** o **Ver en la nota**; en el teléfono, toca la celda — su hoja se abre con la sugerencia arriba. Una línea sobre las filas dice cuántos valores se sugieren en esta vista; **Aplicar todo** y **Rechazar todo** los deciden de una vez. Un valor sugerido es una sugerencia en su nota como cualquier otra: no se escribe nada antes de que aceptes, cada valor se decide por separado, y uno que ya no encaja con lo que dice la entrada se queda en su nota. **Calendario**, **Cronología**, **Tablón** y **Grafo** muestran entradas en lugar de celdas y, por tanto, ningún valor sugerido. Más en [Asistente de IA (Beta)](AI_Assistant.md) y [Comentarios y sugerencias](Comments_and_Suggestions.md).
- **Rellenar una columna con IA**: con el asistente de IA activado, la cabecera de una columna muestra un destello junto a sus ajustes cuando la señalas — **Rellenar «…» con IA…**. El mismo botón está en la fila de la columna en **Configurar → Propiedades**; en el teléfono está al pie de la hoja que abre un toque en una celda, y en la hoja de la propia propiedad. Primero un diálogo dice lo que haría una pasada: cuántas entradas no tienen valor en esta columna — una pasada toma las primeras 25 — y a qué modelo se pregunta. **Sugerir valores** la inicia. El asistente lee la nota de cada una de esas entradas por separado, una nota por solicitud y nada de otra, y sugiere un valor solo a partir de lo que dice esa nota; si la nota no lo dice, la entrada se queda vacía. Una línea sobre las entradas muestra por dónde va la pasada, y **Detener** la termina — lo sugerido hasta entonces se queda. Los valores llegan como valores sugeridos a sus celdas (véase arriba): no se escribe nada antes de que aceptes. Una entrada que ya tiene un valor sugerido para la columna queda fuera de la siguiente pasada. Una columna con opciones solo recibe una de sus opciones; las columnas calculadas, las relaciones y las propiedades que Plainva se reserva no se pueden rellenar. Las notas que tus reglas de privacidad mantienen lejos del modelo elegido no se leen; el mensaje final las cuenta. No en un espacio cifrado.
- **Un filtro en palabras**: en **Configurar → Filtro**, el campo de arriba admite una frase — «ofertas abiertas de más de 5000» — y **Sugerir** la convierte en reglas de filtro. Primero se muestran, con el número de entradas que dejarían: **Aplicar** las añade a los filtros de la vista, donde las cambias como cualquier otra regla; **Descartar** las desecha. Para ello solo van al modelo las columnas de la base de datos — sus nombres, tipos y opciones — junto con tu frase; ninguna entrada y ninguna nota.

## Varias entradas a la vez

A veces un cambio no afecta a un elemento, sino a doce.

**Comentarios en una propiedad**: si una celda lleva un pequeño globo con un número, hay una anotación en esa propiedad; al pulsarlo se abre la entrada en la tarjeta correspondiente. Una nueva se inicia con un clic derecho en la celda, **Comentar propiedad**; en el teléfono la misma entrada está al final de la hoja que abre un toque en la celda. Se escribe en la nota, no en la base de datos: la misma anotación aparece en cada vista que muestra esta propiedad y en el panel de propiedades de la nota.

**Seleccionar (escritorio)**: En la **tabla** y en la **lista**, cada fila tiene una casilla delante. Se mantiene discreta hasta que la necesitas: aparece cuando el puntero está sobre la fila, cuando el teclado la alcanza, y en todas las filas en cuanto algo está seleccionado. `Shift`+clic selecciona un rango, la casilla del encabezado selecciona todo. Un clic en una **celda** sigue editándola — seleccionar no le quita ese clic. Un clic en una casilla marcada vuelve a desmarcar la fila; con **Mayús** abarcas un rango hasta la fila en la que hagas clic.

**Seleccionar (teléfono)**: Mantén pulsada una fila y elige **Seleccionar varios** — es la primera entrada de la hoja. A partir de ahí, un toque selecciona en lugar de abrir, hasta que borres la selección.

Mientras algo está seleccionado, una barra sustituye a la barra de herramientas e indica cuántas entradas son.

- **Eliminar**: Se hace UNA sola pregunta, no doce — y es la misma pregunta en cascada que hace una eliminación individual (ver más abajo). En el escritorio, la tecla `Supr` también lo hace; mientras escribes en un campo, la tecla pertenece al campo.
- **Definir un valor**: **Definir valor…** pide una propiedad y luego muestra el editor que ya tiene su tipo. En el teléfono son dos hojas, y la lista de propiedades dice **actualmente mixto** donde las entradas seleccionadas difieren. Un valor vacío **elimina** la propiedad, igual que al vaciar una celda.

Mientras se ejecuta ves el progreso («7 de 24») y puedes cancelarlo — lo que ya se escribió permanece y se informa. Un solo archivo que falle no termina la operación: al final se indica cuántos se cambiaron y cuántos no. Si el cambio afecta a una gran parte de la vista, aparece la misma segunda pregunta que al eliminar.

**El límite, deliberadamente**: definir un valor funciona para propiedades con *un* valor — texto, número, casilla, fecha, selección, estado, correo, teléfono. **No** para etiquetas, listas, selección múltiple y relaciones: ahí «poner todo a X» significaría que cada valor existente desaparece. Eso necesita su propio *añadir* y *quitar*, y llegará más adelante.

## Eliminar con vínculos (eliminación en cascada)

Cuando eliminas algo de lo que dependen otras entradas, Plainva muestra un resumen en lugar de una simple pregunta de sí o no:

- **Elemento con elementos asignados** (p. ej. un proyecto al que apuntan tareas mediante una relación): el diálogo enumera los elementos asignados — incluidos sus propios subelementos — agrupados por su base de datos de origen, y pregunta **Eliminar también los elementos asignados**. Los elementos **compartidos** (también asignados a otro elemento) se excluyen por defecto y llevan una insignia como «también "Campaña T3"».
- **Eliminar toda una base de datos**: al eliminar una `.base`, el diálogo pregunta si también deben desaparecer **todos los elementos** de la base de datos (**Eliminar también todos los elementos**). Solo viene marcada de antemano cuando la fuente de datos limita el vault a una carpeta o una etiqueta y Plainva aplica todas las condiciones de esa fuente; si no, la casilla empieza sin marcar, y sin tu marca solo se elimina el archivo de la base de datos. Los elementos que también son filas de *otra* base de datos se excluyen por defecto. Los resúmenes de carpeta (`index.md`) y los adjuntos siempre permanecen.
- **Bases de datos vinculadas**: cada base de datos vinculada mediante una relación recibe su propia tarjeta claramente identificada con dos pasos — primero solo los elementos **asignados**, opcionalmente **toda** la base de datos (archivo más todos los elementos). Ambos pasos están **desactivados** por defecto: nada de una base de datos vinculada se elimina sin tu marca explícita.

**Mostrar elementos** abre una lista por grupo con una casilla por elemento, para que puedas conservar elementos concretos. El botón rojo cuenta en vivo («Eliminar 15 archivos»). **Limpiar las referencias** (activado por defecto) elimina de las propiedades de las notas restantes las referencias a los elementos eliminados; los enlaces en el cuerpo del texto quedan intactos. Superado el umbral habitual de eliminación masiva, también aparece la segunda confirmación de seguridad, y con la sincronización activa, la eliminación también llega a la nube. Cada archivo eliminado conserva una instantánea de versión — recuperable mediante **Restaurar archivos eliminados**. Si se elimina la base de datos configurada como **Base de datos de tareas predeterminada**, Plainva restablece ese ajuste y quita las asignaciones de plantillas; las tareas en Google/Microsoft permanecen intactas. En el teléfono, el mismo resumen aparece como una hoja con marcas por grupo y un contador (sin exclusión individual por elemento).

## Ejemplo: así se ve un archivo .base

Los archivos `.base` son YAML — aquí una lista de proyectos sencilla:

```yaml
filters:
  and:
    - 'file.hasTag("project")'
properties:
  note.status:
    displayName: Status
    plainva:
      input: status
      options:
        - value: open
          color: teal
          group: Active
        - value: done
          color: gray
          group: Completed
views:
  - type: table
    name: All projects
  - type: table
    name: Board
    plainva:
      render: board
      groupBy: status
```

Todo lo específico de Plainva (colores, representación del tablero, relaciones, carpeta de almacenamiento) vive bajo claves `plainva:`.

## Editar archivos .base directamente (herramientas e IA)

Si un script o un asistente de IA escribe archivos `.base` sin pasar por Plainva, hay tres reglas estrictas importantes — rompe una y Obsidian se niega a abrir todo el archivo:

- **Solo las claves de nivel superior `filters`, `formulas`, `properties`, `summaries`, `views`.** Nunca añadas otra clave de nivel superior; todos los extras de Plainva van bajo subclaves anidadas `plainva:`.
- **Cada vista necesita un `name` de tipo string no vacío.**
- **Un objeto `filters` lleva exactamente uno de `and` / `or` / `not` por nivel** (nunca dos uno al lado del otro).

Una trampa más: los ids de propiedad llevan el prefijo `note.` en el mapa `properties:` y en el `order`/`sort` de una vista (`note.status`), pero van **sin prefijo** dentro de expresiones de filtro (`status == "Done"`) y dentro de subclaves de `plainva` (`groupBy: status`).

El contrato completo tal como queda en el disco — cada campo, el ejemplo completo de relaciones bidireccionales y las reglas de edición segura — está en la [Referencia del formato de archivo](File_Format_Reference.md).

## ¿Y Obsidian?

El formato coincide con el formato Bases de Obsidian; Plainva escribe sus extensiones exclusivamente en subclaves `plainva:`, que Obsidian ignora ("degradación elegante"):

- Obsidian abre el archivo sin errores; las vistas exclusivas de Plainva como Tablero/Calendario/Cronología aparecen ahí como una tabla normal.
- Las columnas de relación inversa aparecen vacías en Obsidian (son calculadas); los valores de relación en las notas se ven ahí como enlaces en los que se puede hacer clic.
- La primera vez que usas una de estas extensiones, un diálogo (**Extensión de Plainva**) lo señala; se puede desactivar en **Configuración** mediante **Bases de datos extendidas** o **Avisos**.

## Ver también

- [Referencia del formato de archivo](File_Format_Reference.md) — el contrato exacto en disco de `.base` para herramientas y edición manual
- [Referencia de bases de datos (.base)](Base_Reference.md) — cada clave, forma de filtro, tipo de vista y resumen que Plainva admite, y en qué se diferencia de Obsidian
- [Notas y Markdown](Notes_and_Markdown.md) — propiedades/frontmatter en detalle
- [OKF](OKF.md) — qué aporta en la práctica un `type` uniforme

## El calendario de una base: mes, semana, día

La vista de calendario muestra tres periodos: **Mes**, **Semana** y **Día**. El selector está arriba, junto a **Hoy**; ◀ y ▶ se mueven siempre según el periodo que estés viendo. Al cambiar se conserva el día en el que estás: de **Mes** a **Semana** verás la semana que contiene ese día.

Si la columna de fecha lleva una **hora**, esta aparece delante del título y las entradas de un día se ordenan por el reloj; las que no tienen hora van debajo. El **inicio de semana** sigue tu ajuste en **Apariencia**, igual que en el calendario real.

Si la vista tiene además una **fecha final** (Configurar → Vista), una entrada de varios días se dibuja como **una barra** sobre sus días, no como una cadena de tarjetas iguales. Donde sale de la semana, la barra se corta en el borde y continúa sin repetir su título.

## La cronología: barras, bordes, color

La cronología muestra **una fila por entrada** y, dentro, una **barra** desde su fecha de inicio hasta su fecha de fin. Arriba cambias entre **Semana**, **3 semanas** y **Trimestre**; una línea vertical marca **hoy** en todas las filas.

**Los bordes de una barra son tiradores.** Arrastra el borde derecho y Plainva escribe la **fecha de fin** en la nota; el borde izquierdo escribe la **fecha de inicio**. Arrastra la barra misma y ambas fechas se mueven juntas: su longitud sigue siendo la que era. Dos cosas que ningún gesto puede forzar: un borde nunca cruza al otro (un final antes de su comienzo sería un registro roto) y, sin una **fecha de fin** configurada, no se inventa ninguna: entonces solo el comienzo se puede mover.

Una barra que sobrepasa el periodo mostrado se corta en el borde y allí **no lleva tirador**: lo que ves es el borde de la ventana, no el final de la entrada.

**Color según propiedad:** en Configurar → Vista elige una propiedad de selección, estado o selección múltiple en **Color según**. Las barras toman entonces el color de su valor, el mismo que lleva como chip y en el tablero. Sin esa elección, todas las barras conservan el color de acento.

**Vencido:** en una base de datos que sabe qué significa *hecho* — una columna de casilla de verificación, o una columna de estado con opciones —, una barra o un rombo de una entrada sin terminar cuyo día ya ha llegado toma el color de advertencia, sea cual sea lo que diga **Color según**. La misma regla marca el chip de fecha en las tarjetas de tablero y galería, y la entrada en la vista de calendario. Una entrada terminada nunca se marca, y una base de datos sin esa columna (los contactos, por ejemplo) tampoco: un cumpleaños no está vencido.

## Franja de color, Icono, Etiquetas · nota completa

Filtra por franja de color, icono, tags de toda la nota o propiedad de etiquetas elegida para el panel. Los tags coinciden exactamente: #work no coincide con #workshop ni #work/child. Se combinan texto y frontmatter. Los valores siguen disponibles desde toda la fuente incluso sin resultados; se conservan nombres de iconos desconocidos.

El filtro cambia la selección visible, no los archivos. Los valores se ofrecen desde toda la fuente, incluso sin resultados.

## Exportar una tabla

Abre **Exportar tabla** en el menú de la base de datos de escritorio o usa el icono de exportación de la barra móvil. El diálogo muestra el número de filas del resultado y las columnas de la vista.

**Fórmulas (.base)** crea una tabla con una selección fija de las filas actuales. Estos cálculos mediante relaciones guardadas siguen siendo fórmulas: **Recuento**, **Sin valor**, **Con valor**, **Marcado**, **No marcado**. Abre el archivo en la misma bóveda con las notas enlazadas. El diálogo indica los cálculos no compatibles y las relaciones inversas; usa la exportación de valores para esas columnas.

**Valores (.csv)** contiene los valores calculados actuales y las rutas de los archivos. Los valores no se actualizarán; las listas permanecen como JSON. Los textos similares a fórmulas se protegen como texto para las hojas de cálculo. Ninguna opción escribe propiedades calculadas en las notas originales.

## Propiedades vacías

Un valor YAML vacío, `~` o `null` sin comillas aparece como una propiedad vacía y coincide con los filtros de valores vacíos. El texto entre comillas `"null"` sigue siendo texto. Esto se aplica a tablas, listas, tableros, galerías y paneles de notas. La actualización reconstruye solo el índice de búsqueda derivado; los archivos de notas no cambian.

## Buscar en el panel y volver

**Buscar en esta base de datos …** es un solo campo para todas las vistas: la lupa entre las acciones del encabezado despliega una fila debajo —el mismo lugar tenga la base dos vistas u ocho— y acota tabla, lista, galería, tablero, calendario, línea de tiempo, grafo y tablón a las entradas que coinciden, con el número al final de la fila. El campo crece con la fila; un primer Escape lo vacía y un segundo cierra la fila. Busca en títulos, texto de las notas, etiquetas y propiedades visibles; los filtros de la vista, las etiquetas elegidas y el texto se aplican juntos. Cerrar la fila se lleva la búsqueda, para que ningún filtro invisible reduzca la lista. La búsqueda dura la sesión y nunca se escribe en el archivo `.base`. Un tablón incrustado conserva su propio campo, porque allí no hay encabezado donde poner una lupa; una nota nueva se crea en cualquier tablón con **Entrada** (ver arriba). Al abrir una tarjeta y volver, se conservan búsqueda, etiquetas y posición de lectura. Las vistas previas existentes aparecen enseguida y el contenido cambiado se carga después; las imágenes cargan al entrar en pantalla. Se muestran las entradas de índice que faltan, y **Intentar de nuevo** ayuda tras un error de carga.
