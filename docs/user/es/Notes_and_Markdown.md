# Notas y Markdown

Última actualización: 2027-01-02

Cada nota en Plainva es un archivo Markdown normal (`.md`). Esta página explica cómo escribir cómodamente y qué termina realmente en el archivo — porque eso es exactamente lo que hace que tus notas sean portables: cualquier editor de texto, Obsidian o un diff de git pueden leerlas.

## El principio central: todo es texto

Todo lo que ves en Plainva — texto con formato, tablas, propiedades, iconos — se guarda como texto abierto:

```markdown
---
type: Note
tags: [project]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# Mi proyecto

Un pensamiento en **negrita** con un enlace a [[Otra nota]].

- [ ] Primera tarea
```

El bloque entre las líneas `---` es el **frontmatter** (YAML): ahí es donde viven las propiedades de la nota. Debajo viene el texto normal en Markdown. La presentación específica de Plainva (icono, color de cabecera) se agrupa bajo la única clave `plainva:` — otros programas simplemente la ignoran.

## Escribir en la vista previa en vivo

**Vista previa en vivo** es el modo predeterminado: el Markdown se renderiza mientras escribes, pero sigue siendo editable en todo momento.

### El menú de barra oblicua

Escribe `/` para abrir el menú de inserción: al principio de una línea, después de un espacio, un paréntesis, un signo de puntuación o un emoji; una `/` justo después de una letra o un dígito, como en `y/o`, se queda como barra. El botón ＋ del teléfono y Ctrl+Espacio abren el menú en cualquier lugar. Está agrupado en secciones:

- **Bloques básicos** — Texto, Encabezado 1–6, Lista de viñetas, Lista numerada, Lista de tareas, Cita, Bloque de código, Tabla, Separador, **Fecha**, **Hora**, **Fecha y hora**, **Fórmula (LaTeX)**, **Diagrama Mermaid**
- **Formato** — Negrita, Cursiva, Tachado, Código en línea, Resaltado, **Emoji**
- **Enlaces y medios** — Enlace, Enlace interno, Imagen (web), Imagen interna, Incrustación, Incrustar base de datos, Crear base de datos integrada
- **Documento** — Icono del documento, Color de cabecera, Insertar plantilla
- **Callouts** — 13 variantes (Nota, Info, Por hacer, Resumen, Consejo, Éxito, Pregunta, Advertencia, Fallo, Peligro, Bug, Ejemplo, Cita)

### Más ayudas para escribir

- **Barra de herramientas de selección** — selecciona algo de texto y una pequeña barra ofrece **Negrita**, **Cursiva**, **Tachado**, **Código en línea**, **Resaltado** y **Enlace**.
- **Menciones con `@`** — escribe `@` en cualquier parte del texto para insertar una **Fecha** (Hoy, Mañana, Ayer o **Elegir una fecha…**, guardada como fecha ISO), un enlace a una **Nota**, o una incrustación de **Base de datos**.
- **Fecha y hora** — los comandos de barra **Fecha**, **Hora** y **Fecha y hora** (`/date`, `/time`, `/datetime`) escriben la fecha de hoy como `YYYY-MM-DD` y la hora actual como `HH:mm`, la fecha como `@` **Hoy**, la hora como el diario. Es texto normal: queda como se escribió y no avanza con el reloj.
- **Emoji** — el comando de barra oblicua **Emoji** (`/emoji`) abre un selector de emojis en el cursor; o escribe `:name` (por ejemplo `:rocket`) para sugerencias en línea. En cualquier caso, Plainva inserta el **carácter** emoji real (Unicode portable), nunca un `:shortcode:` — así la nota se mantiene legible en Obsidian, en GitHub y en cualquier otro sitio. (Esto es independiente del **icono del documento** de la nota, que se guarda en el frontmatter.)
- **Manejadores de bloque** — al pasar el cursor aparece un manejador a la izquierda de cada párrafo: arrástralo para mover el bloque, haz clic para abrir **Acciones de bloque** (**Convertir en** Texto/Encabezado/Lista/Tarea/Cita/Bloque de código, **Duplicar**, **Mover arriba**/**Mover abajo**, **Eliminar bloque**). Si arrastras una lista junto a otra lista del mismo tipo, Plainva inserta una línea separadora invisible `<!-- -->` para que ambas listas se mantengan separadas — en Markdown, las listas del mismo estilo se fusionarían de otro modo pese a la línea en blanco (también en Obsidian).
- **Tablas** — se renderizan como un widget con celdas editables con un clic. La vista de la celda renderiza el formato (**negrita**, *cursiva*, `código`, resaltado), enlaces en los que se puede hacer clic (`[[Enlace interno]]`, direcciones web) y `<br>` como salto de línea; al editar ves el texto sin procesar. El menú de la tabla ofrece insertar/eliminar filas y columnas además de alineación (**Alinear a la izquierda**/**Centrar**/**Alinear a la derecha**). La celda se abre en un campo que crece y se ajusta con el texto: **Enter** guarda, **Shift+Enter** añade un salto de línea (escrito como `<br>`), **Esc** descarta. Una tabla también puede estar dentro de una cita, un callout o un elemento de lista; la **Vista previa en vivo** la dibuja allí como tabla, y lo que cambias en una celda o con el menú de la tabla, Plainva lo escribe en su sitio, sin tocar las demás líneas. Deja una línea en blanco debajo de la tabla (en una cita o un callout, una línea solo con `>`): una línea justo debajo se convierte en otra fila de la tabla, incluso sin `|`, como en Markdown.
- **Las listas se continúan solas** (Enter inserta el siguiente marcador de lista), los bloques de código reciben resaltado según el lenguaje (también en el modo lectura), el contenido pegado se convierte a Markdown (pegado inteligente) y los encabezados se pueden plegar. Lo que copias o cortas en Plainva y vuelves a pegar en Plainva conserva su Markdown: encabezados, enlaces, tareas y listas con sangría; lo mismo vale para un fragmento que arrastras dentro de una nota.
- **Plegar listas**: un clic en la viñeta de un elemento con subelementos los pliega; la viñeta toma el color de acento y un «…» marca el lugar, un segundo clic los despliega. El archivo nunca cambia. Las viñetas alternan por nivel (• ◦ ▪) y las líneas de continuación quedan justo bajo el texto de su elemento, también en el teléfono, donde la viñeta es el único control de plegado.
- **Plegar secciones**: en la **Vista previa en vivo**, detrás de cada encabezado que tiene algo debajo hay una pequeña flecha; un clic (en el teléfono, un toque) pliega la sección hasta el siguiente encabezado del mismo nivel o de uno superior, la flecha toma el color de acento y apunta hacia un lado, y un segundo clic la despliega. Con el teclado se hace lo mismo con `Ctrl+Shift+[` y `Ctrl+Shift+]` (macOS: `⌘⌥[` y `⌘⌥]`), también en **Código fuente Markdown**. En una nota muy grande recién abierta, la sección se pliega en cuanto Plainva ha leído hasta su final. El archivo nunca cambia y, al cerrar la nota, todo vuelve a estar desplegado. Lo que escribes al final de una línea plegada queda en esa línea; Intro empieza una línea nueva debajo de la sección plegada; tras un elemento de lista, una cita o un callout plegados, Intro continúa allí la lista o la cita, como al final de la última línea oculta. Si Intro fuera a cambiar esa misma línea, por ejemplo terminar un elemento de lista vacío, empieza en su lugar una línea simple, o la sección solo se despliega. Supr y los atajos de borrado no se llevan desde ahí nada oculto: primero se despliega la sección y la siguiente pulsación borra lo que ves. Lo mismo vale para mover líneas (`Alt+↑`, `Alt+↓`) e intercambiar dos caracteres (`Ctrl+T` en macOS): en una línea plegada, primero se despliega la sección y la siguiente pulsación mueve lo que ves. Si toda la sección está seleccionada, se mueve plegada. Retroceso borra como siempre el último carácter visible. Si el esquema, un enlace o la búsqueda te llevan a un punto dentro de una sección plegada, esta se despliega sola. Los encabezados dentro de citas, callouts y listas no tienen flecha propia; se pliegan con su bloque.
- **Posición de desplazamiento**: cada nota se abre donde la dejaste; se recuerda por dispositivo, sin sincronizar.
- **Buscar y reemplazar** dentro de la nota actual: `Ctrl+F` (ver [Buscar](Search.md)).
- **Corrección ortográfica** — desactivada de forma predeterminada. Actívala en **Configuración → App → Editor y notas** y las palabras mal escritas se subrayan en notas, celdas de tabla, correos, comentarios, entradas del diario y tareas; el código, las direcciones web, las claves y las contraseñas nunca se revisan. Plainva usa el corrector ortográfico de tu sistema y sus idiomas y no trae diccionarios propios. Mientras está activada, un clic derecho en ese texto abre el menú del sistema con las sugerencias en lugar del de Plainva; una celda de tabla conserva su menú de tabla. El ajuste pertenece a este dispositivo. En Linux, los diccionarios vienen del sistema, en los idiomas configurados en él: si no se subraya nada, instala el diccionario Hunspell de tu idioma (por ejemplo el paquete `hunspell-es`) y reinicia Plainva.

## Enlaces y retroenlaces

- **Enlaces internos**: `[[Nombre de la nota]]` (enlace interno) — mediante el menú de barra oblicua o `@` con búsqueda integrada de notas. Los enlaces clásicos de Markdown `[texto](ruta.md)` también funcionan, incluso cuando apuntan a una carpeta, una imagen o cualquier otro archivo del vault. Cómo se ven los enlaces lo eliges en **Configuración → App → Apariencia**: **Enlaces a notas** — enlaces wiki y enlaces Markdown dentro del vault — **Subrayado**, **Tintado**, **Solo color** o **Discreto**; **Enlaces a la web** **Subrayado** o **Solo color**. De forma predeterminada ambos van subrayados; un enlace a una nota que todavía no existe sigue atenuado y discontinuo en cualquier aspecto.
- **Cómo encuentra un enlace su nota**: Un enlace interno nombra una nota por su **nombre de archivo** — en cualquier lugar del vault, sin distinguir mayúsculas de minúsculas — o por su ruta, o solo por el final de ella (`[[Clientes/Carta]]`). Si las propiedades de una nota llevan un `title`, ese título también conduce a ella; un archivo que *se llama* como el enlace siempre va primero. Cuando dos notas comparten nombre, gana la que está en la misma carpeta que la nota que enlaza, después la de ruta más corta — y una nota con ese nombre en el nivel superior del vault va antes que ambas. Para nombrar exactamente un lugar, escribe una ruta: `/Carpeta/Nota` desde el nivel superior del vault, `./Nota` o `../Carpeta/Nota` desde la carpeta de la nota actual. La respuesta es la misma en el escritorio y en el teléfono, en el grafo, en los retroenlaces y en las bases de datos. Al elegir una nota tras `[[` o `@`, Plainva escribe su nombre de archivo y conserva como texto del enlace un título que se lea distinto (`[[Carta|Carta de oferta]]`); si dos notas comparten el nombre, escribe la ruta.
- **Cómo encuentra un enlace Markdown su archivo**: Un enlace Markdown `[texto](destino)` se lee primero desde la carpeta de la nota actual — `[Carta](Archivador/Carta.md)` en `Proyectos/Plan.md` es `Proyectos/Archivador/Carta.md`, tal como lo lee cualquier lector de Markdown. Si allí no hay nada, lleva adonde lleva el enlace interno con el mismo texto: a la ruta desde el nivel superior del vault, después al nombre del archivo o al final de su ruta en cualquier lugar del vault y, por último, al `title` de una nota. Así, `[Carta](Carta.md)` y `[Carta](Carta)` encuentran la nota en cualquier carpeta. El `.md` puede omitirse, no se distingue entre mayúsculas y minúsculas, y un espacio se escribe `%20` — o el destino va entre paréntesis angulares: `[x](<Mi carta.md>)`. `/Carpeta/Archivo`, `./Archivo` y `../Carpeta/Archivo` nombran exactamente un lugar. Un destino que termina en una barra oblicua nombra una **carpeta** (`[Archivador](Archivador/)`): el enlace abre el `index.md` de la carpeta o, si no tiene ninguno, muestra la carpeta. La respuesta es la misma en el escritorio y en el teléfono — en el editor y en el modo lectura, en las celdas de tabla, el diario y los comentarios —, en el grafo y en los retroenlaces.
- **Enlaces a una sección**: `[[Nota#Encabezado]]` abre la nota en ese encabezado, `[[#Encabezado]]` salta dentro de la nota actual, y `[texto](#encabezado)` al estilo de GitHub hace lo mismo: se resuelven tanto el texto literal del encabezado como el slug (`cool-header`); `[[Nota#^id]]` llega a una línea que termina en `^id`. Al escribir `[[Nota#` se ofrecen los encabezados de la nota. Un encabezado que ya no existe lo dice en un mensaje en lugar de no hacer nada.
- **Destinos que aún no existen**: un enlace interno a una nota que todavía no se ha creado se muestra **atenuado y con un subrayado discontinuo** (tanto en la vista previa en vivo como en el modo lectura). **Hacer clic en él crea la nota** y la abre — se coloca en la carpeta de la nota actual (o en la ruta indicada si el enlace la incluye, por ejemplo `[[Carpeta/Nueva nota]]`). Para que se te pregunte primero, activa **Configuración → App → Editor y notas → Preguntar antes de crear enlaces vacíos**. Un enlace Markdown hace lo mismo cuando su destino es un nombre de nota a secas (`[x](Nueva nota)`, `[x](Nueva nota.md)`). Un enlace Markdown que nombra una ruta, una carpeta u otro tipo de archivo y no lleva a ningún sitio avisa de que no se encontró el destino y no crea nada.
- **Enlaces hacia fuera**: Plainva solo abre enlaces web (`http://`, `https://`), direcciones de correo (`mailto:`) y números de teléfono (`tel:`), ya vengan de una nota, una celda de tabla, una propiedad de tipo URL, correo o teléfono, el diario o un correo. Cualquier otro esquema (`javascript:`, `file:`, enlaces a otras apps como `obsidian://`) no se abre, y un mensaje lo indica; igual en el escritorio que en el teléfono.
- **Retroenlaces**: La sección **Retroenlaces** de la barra lateral derecha muestra qué notas enlazan a la activa — agrupadas por archivo de origen, con un contador para varias apariciones. Debajo de cada archivo aparece cada aparición con los encabezados y elementos de lista que la preceden y la propia línea; un clic salta justo ahí. En el teléfono, la hoja de contexto de la nota muestra los mismos lugares. Las filas se ordenan por **Título**; el botón de ordenar situado encima cambia a **Última modificación** o **Número de enlaces**, elegir la misma clave otra vez invierte el sentido, y la elección se recuerda en este dispositivo. Cada aparición muestra su línea junto con la línea anterior y la siguiente, siempre que pertenezcan al mismo pasaje; el enlace aparece en el color de los enlaces, y una línea larga se acorta alrededor del enlace (también en el teléfono).
- **Renombrar con cuidado de los enlaces**: Cuando renombras un archivo en el árbol de archivos, Plainva actualiza cada enlace hacia él en todo el vault (los anclajes como `#Sección` se conservan) e informa: "N enlace(s) en M archivo(s) se actualizaron al nuevo nombre". Un enlace que llega a la nota mediante el `title` de sus propiedades se queda como está — ese título no cambia con el nombre del archivo.
- **Etiquetas**: `#proyecto` — o anidada, `#proyecto/web` — en cualquier lugar del texto es una etiqueta. Se dibuja como una pequeña píldora al escribir y al leer, y un clic en ella abre las notas que la llevan (en el teléfono: un toque en modo lectura). Qué cuenta como etiqueta y cómo reciben color: [Buscar](Search.md).

## Enlaces a una nota desde fuera

Cada nota tiene una dirección que la abre desde cualquier sitio: un evento del calendario, una tarea en la lista de tu proveedor, un correo, un marcador, un chat u otra app:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Copiar enlace** pone esa dirección en el portapapeles: en el escritorio, en el menú ⋮ de la nota, en el menú de la pestaña y en el menú contextual del árbol de archivos; en el teléfono, en el menú de la nota y en la hoja de un archivo.
- **En un encabezado o una línea**: el menú de bloque (el asa a la izquierda de un bloque; en el teléfono, la hoja del bloque) y, en el escritorio, el menú del clic derecho del editor ofrecen **Copiar enlace** —la dirección de exactamente ese encabezado o bloque— y **Copiar enlace de bloque** —un enlace para tus notas como `[[Plan#Objetivos]]` o `[[Plan#^k3x9qa]]`—. Un bloque sin ID recibe uno: Plainva escribe ` ^k3x9qa` (seis letras y cifras) al final del párrafo o del elemento de lista; en una tabla, en una línea propia debajo. Es como si lo hubieras escrito tú, así que deshacer lo quita. El frontmatter, los bloques de código, las fórmulas y las líneas vacías no reciben ID. En el editor, un ID aparece atenuado al final de su línea, y tal como está escrito mientras el cursor está en esa línea; el modo lectura lo oculta.
- **Sugerencias**: al escribir `[[Nota#^` aparecen los ID de bloque que la nota ya tiene, con el comienzo de su texto.
- **En un evento**: **Enlazar una nota** en el editor de eventos añade `[Título](plainva://open?…)` a la descripción. La vista previa del evento lo muestra como un chip con el nombre de la nota; un clic la abre.
- **Pulsado en Plainva**: un enlace `plainva://` en una nota, un correo, un evento o una tarea abre la nota en Plainva, en el escritorio y en el teléfono. Nunca se entrega al sistema.

Lo que un enlace puede hacer y lo que no:

- Solo **abre**. Nunca crea una nota, no escribe, no ejecuta nada ni cambia ajustes; los parámetros que Plainva no conoce se ignoran.
- `vault` es el **nombre** del vault tal como lo muestra Plainva, nunca su carpeta en el disco. En otro dispositivo el enlace funciona si el vault se llama igual allí. Si el nombre pertenece a otro vault de este dispositivo, Plainva pregunta antes de cambiar; si ningún vault —o más de uno— de este dispositivo tiene ese nombre, lo dice. Si renombras un vault, los enlaces con el nombre antiguo dejan de llevar a él. Si el vault no está en este dispositivo pero la nota está en el vault abierto, Plainva pregunta si abrirla allí.
- `path` es la ruta de la nota en el vault. Si la nota se movió, o se renombró mientras su nombre anterior sigue siendo el `title` de sus propiedades, Plainva la encuentra con la regla de los enlaces wiki. Si no, dice que la nota no está.
- `heading=` o `block=` (uno de los dos) salta a un encabezado o a un bloque.
- Un enlace abre notas, bases de datos, imágenes y archivos de texto; nunca un programa ni otro archivo que abriría el sistema. Los archivos y carpetas cuyo nombre empieza por un punto —archivos ocultos, las carpetas propias de Plainva— nunca se abren con un enlace. Un enlace que esperaba a un vault se descarta al cabo de un minuto.
- Los enlaces siempre empiezan por `plainva://`. Las versiones de desarrollo y Labs responden a `plainva-dev://` y `plainva-labs://`, así que nunca le quitan los enlaces a la app instalada.
- El sistema aprende la dirección al instalar Plainva (instalador de Windows, app de macOS, paquete deb o rpm, Android, iOS). Un AppImage sin integración de escritorio no queda registrado; los enlaces pulsados dentro de Plainva funcionan igualmente.

## Propiedades (frontmatter)

La sección **Propiedades** de la barra lateral derecha muestra el frontmatter de la nota como un formulario. Cada propiedad es una fila: icono de tipo, nombre, valor y, en el borde derecho, lo que la fila permite — un candado en los campos protegidos y, al pasar el ratón, **Eliminar propiedad** y el bocadillo de comentario. Los valores se editan en el sitio y pasan a la línea siguiente en lugar de cortarse. **Añadir propiedad** crea nuevas; cada propiedad tiene un **Tipo de campo**:

| Grupo | Tipos |
|---|---|
| **Básicos** | Texto, Número, Casilla de verificación, Fecha, Fecha y hora |
| **Elección** | Selección, Estado, Selección múltiple |
| **Listas y relaciones** | Lista, Etiquetas, Relación |
| **Web y contacto** | URL, Correo electrónico, Teléfono |

Los tipos de elección pueden llevar opciones fijas con un **Color** y (para **Estado**) un **Grupo**/etapa — estas listas de opciones se gestionan en las bases de datos (`.base`), ver [Bases de datos (.base)](Databases_Base.md).

**Renombrar:** el nombre de una propiedad se cambia en su fila, solo en esta nota. El valor, el comentario y el orden se mantienen, y un nombre que la nota ya lleva (con cualquier combinación de mayúsculas) se rechaza con un aviso. En el teléfono, un toque en la propiedad en **Detalles de la nota** → **Propiedades** abre su hoja, con **Renombrar** al pie (también con una pulsación larga). Una columna de una base de datos, en cambio, se renombra en todas sus notas; consulta [Bases de datos (.base)](Databases_Base.md).

Protegidos están los **campos de sistema OKF** que gestiona Plainva: `type` (el valor se puede elegir en un desplegable de tipos conocidos, nombre/tipo de campo/eliminar están bloqueados) y — donde las notas más antiguas todavía lo lleven — `okf_version` (solo visualización; desde OKF 0.2 el campo pertenece únicamente al `index.md` raíz). Contexto: [OKF](OKF.md).

### Estado, aviso de caducidad y marca de revisión (OKF 0.2)

Cinco propiedades opcionales de OKF 0.2 dejan que una nota diga de dónde viene y si sigue siendo válida — Plainva las muestra sin ninguna configuración:

- **Insignia de estado:** si una nota lleva `status: draft` o `status: deprecated`, la cabecera del documento muestra la insignia **Borrador** u **Obsoleta**. `stable` se mantiene en silencio. Una columna `status` propia con otros valores (por ejemplo `Open`) no se ve afectada — es una propiedad ordinaria y no recibe ninguna insignia.
- **Aviso de caducidad:** en cuanto pasa `stale_after`, aparece **Marcada como caducada (desde …)** encima de la nota junto con **Abrir propiedades**. El aviso no cambia nada en la nota; solo recuerda.
- **Confianza y procedencia:** una sección propia en el panel de propiedades resume `generated` (Generada), `verified` (Verificada), `sources` (Fuentes, con enlaces), `status` y `stale_after` (Caduca después de) y deriva de ellos un nivel — **Sin verificar**, **Confirmada por la máquina** o **Revisada por una persona**. Aparece mientras la IA está activada en este dispositivo o cuando la nota lleva esos campos.
- **Marcar como revisada:** el botón de esa sección añade tu nombre con el instante actual al final de la lista verified (`human:<nombre>`); Plainva pide el nombre una vez por vault y lo guarda solo en este dispositivo (se puede cambiar en **Configuración → Vault → Notas y organización → Anotaciones → Tu nombre (anotaciones y revisiones)**). En el teléfono, la misma acción vive en la hoja de contexto de la nota.

Plainva fija `generated` y `sources` solo donde ella misma crea notas — en el importador, en la captura de correo, en la sincronización de tareas, cuando guardas una respuesta de la IA con **Conservar como nota**, y cuando la IA crea una nota o una entrada de base de datos (como borrador que tú creas, o al instante con **Aplicar directamente**); una nota que crea un agente externo también lleva `generated`. El editor nunca sella, y las notas existentes no se sellan después de creadas. El contrato de campos está en la [Referencia del formato de archivo](File_Format_Reference.md), el contexto en [OKF](OKF.md).

## Icono del documento y color de cabecera

Cada nota puede llevar un icono (al estilo Notion, encima del título, también visible en las pestañas y el árbol de archivos) y una franja de color a todo lo ancho:

- En la vista previa en vivo, pasa el cursor por encima del título: **Añadir icono** / **Añadir color de cabecera** (más tarde: **Cambiar icono** / **Cambiar color de cabecera**) — o usa los comandos de barra oblicua **Icono del documento** y **Color de cabecera**.
- El selector de iconos tiene dos modos — **Emoji** e **Iconos** — que se manejan igual: una misma zona superior, una misma búsqueda, **categorías** (pestañas) en ambos modos y una sección **Usados recientemente** que sobrevive a un reinicio.
- El conjunto abarca unos **400 iconos seleccionados** en diez categorías (Conocimiento y archivos, Trabajo y tareas, Tecnología, Personas y contacto, Creatividad y medios, Día a día y hogar, Naturaleza y clima, Viajes y lugares, Dinero y números, Símbolos y estados). La búsqueda usa nombres y palabras clave.
- En el modo de iconos eliges un **color** arriba: la misma paleta que la franja de cabecera, **A** para el color estándar y el disco con el anillo de tonos (**Color propio …**) para un valor libre; se aplica al icono que pulses a continuación. La misma cuadrícula aparece en todos los sitios donde Plainva pide un color, también en el teléfono.
- Ambos se guardan en el frontmatter bajo `plainva:` (`icon`, `icon_color`, `header_color`) — pura presentación que no afecta a otros programas.

## Plantillas

Configura una **Carpeta de plantillas** en **Configuración → Vault → Notas y organización** (**Elegir carpeta…** junto al campo permite elegir la carpeta directamente en el vault). Después inserta plantillas con `Ctrl+Alt+T` o el comando de barra oblicua **Insertar plantilla**. Las plantillas definen por completo el contenido de los archivos nuevos — incluido el frontmatter: si una plantilla trae su propio `type`, gana la plantilla. Al insertar en una nota existente, el frontmatter de la plantilla se omite: solo se inserta el contenido.

**Marcadores de posición**: las plantillas rellenan marcadores de posición con nombre — sin scripts, sin expresiones; nada de esto ejecuta código.

| Marcador de posición | Qué inserta |
| --- | --- |
| `{{title}}` | El título de la nota |
| `{{date}}`, `{{time}}` | La fecha y la hora; con tu propio formato: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | Una fecha desplazada, combinable con un formato |
| `{{yesterday}}`, `{{tomorrow}}` | El día anterior, el día siguiente |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | Ese día de la semana, de esta semana o de la siguiente; un formato sigue a los segundos dos puntos: `{{weekday:monday:DD.MM.}}`. El día en que empieza la semana depende de tu configuración de calendario |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | Un enlace a la nota diaria de hoy, de mañana o de ayer; con tu propia etiqueta: `{{daily+1:Mañana}}` — «hoy» es el día en curso según **El día termina a las**; en una nota diaria o de reunión, el día de esa nota |
| `{{folder}}`, `{{vault}}` | La carpeta de la nota, el nombre del vault tal como lo muestra Plainva (el nombre que le diste; si no, en el escritorio, su carpeta) |
| `{{cursor}}` | Sin texto — marca dónde queda el cursor después |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Te pide texto (mostrado como *Label*) |
| `{{select:Label\|A,B,C}}` | Te pregunta con una lista de opciones |
| `{{date_prompt:Label}}` | Te pide una fecha |
| `{{selection}}` | El texto seleccionado — al insertar una plantilla |
| `{{clipboard}}` | El portapapeles — llega como una **pregunta previamente rellenada**, nunca de forma inadvertida en la nota |
| `\{{date}}` | El propio marcador de posición, sin resolver |

**Idioma de las fechas**: los nombres de días y meses (`dddd`, `MMMM`) siguen el idioma de la aplicación — en una interfaz alemana, `{{date:dddd, D. MMMM YYYY}}` escribe *Mittwoch, 29. Juli 2026*. El **nombre de archivo** de una nota diaria permanece deliberadamente en inglés: debe coincidir con el formato que lo creó, o Plainva dejará de encontrar las notas diarias que ya tienes.

**Insertar en una nota diaria**: una plantilla que insertas en una nota diaria rellena `{{date}}`, `{{date+1}}` y `{{daily-1}}` con el día de esa nota, no con hoy, igual que al crear la nota diaria a partir de su plantilla. `{{time}}` sigue siendo la hora actual; en cualquier otra nota `{{date}}` es hoy.

Cuando una plantilla pregunta algo, Plainva hace **todas** las preguntas en un único diálogo antes de escribir la nota — tanto si insertas como si creas; cancelar no crea nada. Solo en las notas creadas en segundo plano (por ejemplo, en la sincronización de tareas) nunca se pregunta nada: allí las respuestas quedan vacías. Un marcador de posición que Plainva no conoce permanece visible — así, una errata parece una errata.

**En el teléfono** funciona el mismo motor: los marcadores de posición se rellenan, las preguntas de una plantilla llegan juntas en una sola hoja (cancelarla no crea nada), y las reglas **carpeta → plantilla** y **tipo de nota → plantilla** también se aplican ahí — de modo que una nota en `Projekte/` empieza igual en ambos dispositivos. Las reglas también se pueden definir en el teléfono (**Ajustes → Notas y organización**), y `{{weekday:…}}` sigue allí el ajuste **Inicio de semana** de **Ajustes → Apariencia**; el ajuste pertenece al vault abierto y viaja con él a tus otros dispositivos, así que la misma plantilla da la misma fecha en ambos.

**Ajustes propios de la plantilla**: una plantilla puede llevar ajustes que solo valen para ella misma — que sus tareas queden fuera de la vista **Tareas**, o a qué bases de datos pertenece. Una nota creada a partir de ella no los hereda. Las notas que hayas creado a partir de una plantilla hasta la versión 0.8.5 todavía pueden llevarlos; el [FAQ](FAQ.md) explica cómo encontrarlos.

**Plantillas por carpeta**: en **Configuración → Vault → Notas y organización → Plantillas** asignas una plantilla a una carpeta — cada nota nueva creada allí parte entonces de ella, sin que tengas que elegir nada. La asignación también cubre las subcarpetas; cuando coinciden varias, gana la ruta más larga (`Proyectos/Clientes` le gana a `Proyectos`). Asignas una plantilla a un **tipo de nota** de la misma manera; se aplica cuando ninguna regla de carpeta cubre la nota — la carpeta le gana al tipo. **Nueva nota desde plantilla …** (clic derecho en el árbol de archivos, la paleta de comandos o el selector rápido) te permite elegir una explícitamente — eso le gana a cualquier asignación. Las asignaciones viven en la configuración, no en las notas, y viajan a tus otros dispositivos mediante la sincronización de la configuración.

Crear plantillas funciona desde cualquier lugar: la paleta de comandos (`Ctrl+P`) ofrece **Crear nueva plantilla** (se abre una plantilla nueva para editarla) y **Guardar la nota actual como plantilla** (copia la nota abierta en la carpeta de plantillas). Las plantillas son archivos Markdown normales — edítalas, renómbralas o elimínalas directamente en el árbol de archivos. En el teléfono ambos están también en la paleta de comandos (`>` en el campo de búsqueda); para el segundo, ábrela desde el menú **⋮** de la nota → **Comandos**.

## Notas diarias

**Nota diaria** (barra lateral) o un clic en el **Calendario** crea la nota de hoy con el **Formato de las notas diarias** en la **Carpeta de notas diarias** configurada, opcionalmente a partir de una plantilla.

Una nota diaria también puede llevar un **diario**: entradas breves con una hora (`- 14:05 Texto`) bajo el encabezado **Journal**, escritas con `Ctrl+Shift+J` o **Entrada de diario** y leídas a través de todos los días en la vista del diario. Son líneas de lista normales — ver [Diario](Journal.md).

## Tareas, fórmulas, diagramas y notas al pie

- **Casillas de tareas**: `- [ ] tarea` se renderiza como una casilla de verificación en todas partes — y en el **modo lectura** puedes hacer clic en ella: Plainva escribe `[x]` o `[ ]` de vuelta en el archivo. Una tarea completada se muestra atenuada y tachada, en la nota igual que en la vista de tareas.
- **Callouts**: una cita que empieza con `> [!tip] Título` (o cualquiera de las 13 variantes del menú de barra) se dibuja como una sola tarjeta: una línea fina en el color del callout, un tinte suave y el título en ese color; sin título, la tarjeta muestra el nombre de su variante. Se ve igual en la vista previa en vivo, en el modo lectura y en el teléfono; una cita normal conserva su barra.
- **Listas anidadas**: a partir del segundo nivel, una línea fina bajo cada viñeta superior muestra qué elementos van juntos, en la vista previa en vivo y en el modo lectura.
- **Matemáticas (LaTeX)**: `$E = mc^2$` en línea y `$$…$$` como bloque se renderizan como fórmulas en modo lectura Y en la vista previa en vivo (KaTeX). Con el cursor dentro de una fórmula ves la sintaxis; al hacer clic en una fórmula renderizada se abre para editarla. Solo el modo fuente muestra siempre la sintaxis sin procesar. No necesitas memorizar el bloque `$$…$$` — el comando de barra oblicua **Fórmula (LaTeX)** (`/katex`) lo inserta y coloca el cursor dentro. Un enlace wiki `[[…]]` sigue siendo un enlace también entre signos de dólar: si está dentro de una fórmula, el modo lectura y la vista previa en vivo muestran ese tramo como texto con el enlace, no como fórmula (por ejemplo `$A[[1,2]]$`).
- **Diagramas Mermaid**: un bloque de código con el lenguaje `mermaid` (la forma más rápida es el comando de barra oblicua **Diagrama Mermaid**, `/mermaid`) se dibuja como diagrama en modo lectura y en la vista previa en vivo — al hacer clic en el diagrama se muestra el código para editarlo:

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Notas al pie**: `Texto[^1]` más `[^1]: La nota al pie.` al final — el modo lectura renderiza la referencia y el aparato de notas al pie con marcas de salto. La forma más rápida es el comando de barra oblicua **Nota al pie** (`/footnote`): inserta la siguiente referencia libre y salta directamente a la definición al final de la nota.
- **Consultas de Tasks**: un bloque de código `tasks` escrito para Obsidian se dibuja como una lista de tareas en la vista previa en vivo y en el modo lectura — puedes marcar las tareas ahí mismo. La consulta en sí queda intacta en la nota; consulta [Consultas Tasks de Obsidian](Tasks.md#consultas-tasks-de-obsidian).

## Texto de derecha a izquierda

El árabe, el hebreo, el persa y las demás escrituras de derecha a izquierda se componen automáticamente de derecha a izquierda — párrafo a párrafo, sin ningún ajuste que activar. Cada párrafo, encabezado, elemento de lista, línea de cita y celda de tabla sigue a su primera letra después de la sintaxis Markdown: un párrafo que empieza con una palabra árabe va desde la derecha, uno que empieza con una palabra latina desde la izquierda, y una misma nota puede mezclar ambos. Viñetas, casillas, la barra de cita y la sangría pasan a la derecha con el texto; la `x` de `- [x]` no cuenta como palabra, así que una tarea terminada se queda a la derecha. Una línea sin letras (un número, un elemento de lista nuevo y vacío) conserva la dirección de la línea de arriba.

- La misma regla se aplica en **Vista previa en vivo**, en **Código fuente Markdown** y en **Modo lectura**, en el escritorio y en el teléfono, y en las tarjetas del **Tablón** y del **Diario**.
- Los bloques de código, las fórmulas y las propiedades al principio de una nota siempre van de izquierda a derecha.
- La interfaz conserva su idioma y su disposición: los nombres en el árbol de archivos, en los resultados de búsqueda y en las listas se quedan en su sitio y solo muestran sus caracteres en el orden correcto.
- Un párrafo que empieza con una palabra latina (el nombre de un producto, por ejemplo) va de izquierda a derecha. Empiézalo con una palabra de tu idioma y se da la vuelta.

## Imprimir y guardar como PDF

El menú **⋮** del editor y la paleta de comandos (`Ctrl+P`) tienen **Imprimir / Guardar como PDF…**: la impresión siempre usa la vista de lectura (desde vista previa en vivo/fuente, Plainva cambia primero a ella). En el diálogo del sistema puedes elegir "Guardar como PDF" en lugar de una impresora.

## Exportar una nota

- **Exportar como Markdown…** (menú **⋮** del editor o paleta de comandos): guarda una copia de la nota donde quieras mediante el diálogo del sistema — por ejemplo, para pasarla a otro programa. Los adjuntos vinculados (imágenes) no se copian junto con ella; Plainva muestra un aviso breve cuando la nota hace referencia a alguno. Si la nota tiene anotaciones abiertas, Plainva pregunta antes **¿Incluir las anotaciones?**: **Como lista al final (legible en todas partes)** o **Marcadas en el texto (CriticMarkup)**; las marcas de anclaje invisibles se eliminan en todos los casos.
- **PDF**: usa **Imprimir / Guardar como PDF…** (arriba) y elige "Guardar como PDF" en el diálogo del sistema.

## Abrir una nota en otro editor

Tus notas son archivos `.md` normales, así que cualquier editor Markdown puede abrirlas. El menú **⋮** del editor tiene **Abrir en la aplicación predeterminada**, que entrega la nota actual a la aplicación que tu sistema usa para archivos Markdown (Byword, MacDown, VS Code, entre otras). Plainva sigue vigilando el archivo, así que los cambios que hagas ahí aparecen aquí automáticamente.

## Imágenes y adjuntos

- **Insertar**: comandos de barra oblicua **Imagen interna** (buscar e incrustar desde el vault) o **Imagen (web)** (mediante una URL). También: simplemente **pega** un archivo desde el portapapeles (Ctrl+V) — tanto una imagen como un PDF o una hoja de cálculo. Y puedes **arrastrar archivos desde el explorador de archivos al editor**: las imágenes se incrustan (`![[…]]`), otros archivos se copian y se enlazan (`[[…]]`). Dónde aterrizan estos archivos es un ajuste: **Ajustes → Tu bóveda → Notas y organización → Carpeta de adjuntos** (predeterminado `Attachments`, con explorador de carpetas). Déjalo vacío para mantenerlos junto a la nota, como hacía Plainva antes de este ajuste. La carpeta viaja con la sincronización de ajustes, así que el ordenador y el teléfono archivan los adjuntos en el mismo sitio.
- **Adjuntar archivo…**: el comando de barra oblicua **Adjuntar archivo…** y la misma entrada en el menú **⋮** de la nota abren el diálogo de archivos de tu sistema; en el teléfono está en la hoja **＋** como **Archivo del dispositivo…**. El archivo se copia a la carpeta de adjuntos — las imágenes se incrustan (`![[…]]`), todo lo demás se enlaza (`[[…]]`).
- **El sonido se reproduce**: un archivo de audio incrustado (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) muestra un reproductor en lugar de su nombre: en el editor, en el modo de lectura, en las tarjetas del tablón y en las líneas del diario. Por eso el audio adjunto se incrusta como una imagen (`![[…]]`) y no solo se enlaza. Plainva no reproduce vídeo; un `.mp4` incrustado se muestra como tarjeta de archivo (punto siguiente).
- **Otros archivos como tarjeta**: un archivo incrustado que no es ni imagen, ni sonido, ni nota — `![[Contrato.pdf]]`, una hoja de cálculo, un archivo comprimido, un vídeo — se muestra como una tarjeta con su nombre, tamaño y carpeta, en el editor y en el modo de lectura, en el ordenador y en el teléfono. **Abrir** lo entrega al sistema: en el ordenador lo abre el programa configurado para ese tipo, en el teléfono el menú de compartir ofrece las apps que pueden hacerlo. Plainva no muestra PDF dentro de la nota. Un añadido como `#height=600` de Obsidian detrás del nombre se queda en el archivo y no cambia nada. Si el archivo no está en el vault, la tarjeta dice que no se encontró.
- **Incrustaciones dentro de HTML** — una incrustación entre etiquetas HTML (`<p align="center">`, `<details>`) queda como texto en el editor, igual que en el modo lectura y en Obsidian, que no muestra Markdown dentro de HTML. Deja una línea en blanco dentro del elemento y la imagen aparece.
- **Enlazar**: escribe `[[` y Plainva sugiere primero notas y, debajo, bajo **Adjuntos**, los archivos de tu bóveda.
- **Ver**: los archivos de imagen (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) se abren en el visor de imágenes integrado con **Acercar**/**Alejar**, **Ajustar** y **Tamaño real (1:1)**.
- **Editar**: el botón **Editar** abre el editor de imágenes con **Recortar**, girar/voltear, **Cambiar tamaño**, herramientas de dibujo (**Lápiz**, **Flecha**, **Rectángulo**, **Texto**) además de **Deshacer**/**Rehacer**. Guarda en el propio archivo o **Guardar como copia…**. Los formatos editables son PNG, JPG y WebP; otros formatos se abren solo para ver.
- **Los archivos de texto** se abren dentro de Plainva: `.txt`, `.csv`, `.json`, `.yaml`, código fuente y similares. Si tu bóveda necesita más, añade las extensiones en **Ajustes → Tu bóveda → Notas y organización → Más archivos de texto**: la lista solo puede añadir, nunca quitar. Si el comienzo del archivo revela que no es texto, Plainva no lo muestra y ofrece el programa predeterminado: mostrarlo y guardarlo lo dañaría. Lo mismo ocurre con un archivo —también una nota— escrito en otra codificación que no sea UTF-8, como Windows-1252: Plainva muestra **Este archivo no es texto** y no escribe nada encima. Un archivo abierto así conserva sus finales de línea y su BOM al guardarse, igual que una nota: es tuyo, no de Plainva. La única excepción es un archivo con los finales de línea antiguos de Mac (un retorno de carro solo): Plainva lo guarda con LF la primera vez que se modifica, y te lo indica. Al editar, Plainva colorea el texto según su extensión de archivo — el mismo resaltado que recibe un bloque de código dentro de una nota. Las herramientas de nota permanecen desactivadas: sin vista previa en vivo, sin cabecera de propiedades, sin `[[links]]`, sin menú "/". Buscar y reemplazar se mantiene, porque es una función de texto y no una función de nota. En el teléfono, **Más archivos de texto** está en el mismo lugar.
- Otros adjuntos se abren con un clic en el programa predeterminado del sistema: en el árbol de archivos igual que mediante un `[[enlace]]`, un marcador o la búsqueda.

## ¿Y Obsidian?

Todo permanece como Markdown estándar con frontmatter estándar. Obsidian abre los archivos por completo; muestra la clave agrupada `plainva:` como un objeto no editable en su panel de propiedades — eso es intencional e inofensivo.

## Ver también

- [Bases de datos (.base)](Databases_Base.md) — notas como tabla, tablero o calendario
- [OKF](OKF.md) — qué significan `type`, la versión del bundle y los campos de OKF 0.2
- [Buscar](Search.md) y [Atajos de teclado](Keyboard_Shortcuts.md)

## Formato de una selección

Cuando una selección abarca varias líneas, **negrita**, *cursiva*, tachado, resaltado y código en línea se aplican por separado a cada línea no vacía. Los prefijos de lista, cita, encabezado y tarea quedan fuera de las marcas. Los enlaces siguen siendo de una sola línea porque una etiqueta multilínea no es Markdown portátil.

Un encabezado ATX y una tarea GFM son tipos de bloque alternativos. Plainva no escribe combinaciones inválidas. El formato en línea funciona en ambos bloques; usa `- [ ] **Tarea importante**` para destacar el título.

## Insertar secciones y bloques

`![[Nota#Título]]` muestra la sección y sus subtítulos hasta el siguiente título de nivel igual o superior. `![[Nota#^block-id]]` muestra el párrafo, elemento de lista o bloque anterior a un ID de bloque en una línea independiente. El enlace normal `[[Nota#^block-id]]` también salta allí en modo lectura.

Si hay títulos repetidos, usa una jerarquía única (`#Proyecto#Resultado`) o un ancla numerada (`#resultado-1`). Los destinos ausentes o ambiguos muestran un aviso y el origen sigue accesible. El anidamiento está limitado; los ejemplos de código no ejecutan inserciones. En el teléfono, las secciones y bloques no se recortan a las cuatro líneas de la vista previa general. No se modifican archivos existentes.

## Usar listas

Un elemento de lista solo se contrae al completar un toque o clic en su viñeta. Arrastrar, desplazarse, cancelar el contacto o usar varios dedos no lo contrae. La sangría permanece estable al cambiar de fuente o usar ventanas estrechas; se conservan el texto fuente, los tabuladores y la posición del cursor.

## Barras de selección visibles

En el escritorio, la barra de formato sigue la selección al desplazarse y mantiene un margen respecto a los bordes; si falta espacio, cambia al otro lado de la selección o distribuye sus botones en varias líneas. En el teléfono no flota nada sobre una selección, porque allí aparece el menú del propio sistema: al escribir, **Código en línea**, **Resaltado** y **Enlace** se suman a la barra de edición mientras haya texto seleccionado; al leer, **Copiar**, **Seleccionar todo** y las acciones disponibles de edición, comentarios e IA están en una barra en el borde inferior de la pantalla, cada una como su símbolo con una palabra corta debajo.

## Completar propiedades

Al añadir una propiedad aparecen nombres conocidos con su tipo y frecuencia. Se excluyen nombres existentes y reservados. Tiene prioridad el tipo de la base correspondiente, después el del índice y el registro local. Las sugerencias de texto y listas proceden de la carpeta de la nota; « Buscar en toda la bóveda » amplía el ámbito. Las listas ofrecen valores individuales. Las opciones definidas por la base son exclusivas, incluso si la lista está vacía. Se permite la entrada libre; solo una edición confirmada cambia la nota. Textos y listas conservan su tipo en propiedades y celdas de bases, tanto en escritorio como en móvil.

### Abrir imagen

**Abrir imagen** está disponible para imágenes locales en lectura, vista previa y el menú contextual. En el visor móvil, amplía con dos dedos, un doble toque o los botones; **Restablecer zoom** muestra la imagen completa. Atrás vuelve a la nota. La pulsación larga conserva las acciones del sistema y sigue siendo posible seleccionar una región para comentarla.

## Notas muy grandes

Una nota puede crecer tanto que un dispositivo ya no pueda leerla con formato: una tabla de miles de filas, una lista de decenas de miles de elementos, megabytes de texto en un párrafo. Para que aun así se abra en cualquier dispositivo, Plainva lee sus partes más pesadas como texto sin formato. En un ordenador ese límite está unas cuatro veces más alto que en un teléfono, que tiene menos memoria. Sobre la nota aparece **Esta nota es muy grande. Una parte se muestra como texto.**; la ⓘ de al lado explica qué significa, y **Ir allí** te lleva en el editor al primer lugar así.

En esas partes solo falta el formato: las tablas, las listas, los enlaces y los énfasis aparecen como texto fuente. Por lo demás, el texto cuenta como cualquier otro: la búsqueda lo encuentra, sus enlaces aparecen en los vínculos entrantes y en el grafo, sus etiquetas y tareas se encuentran y, al renombrar una nota, Plainva también reescribe sus enlaces. Si en algún lugar de una nota así aparece la secuencia `]:` —en una nota al pie (`[^1]: …`), en una referencia (`[1]: https://…`), pero también en código—, Plainva a veces no lee enlaces ni etiquetas en los párrafos con corchetes: lo que una nota al pie o una referencia de otra parte de la nota hace con esos corchetes, Plainva no puede saberlo allí. Al renombrar una nota, Plainva te avisa si deja enlaces allí. Los encabezados y las propiedades se conservan todo lo posible; un encabezado con una referencia como `[texto][1]` puede aparecer en el esquema, en la búsqueda y como destino de enlace tal como está escrito, si el propio encabezado o la definición está en una parte mostrada como texto. Divide la nota en varias y todo vuelve a tener formato.

Algunas partes Plainva no las lee ni siquiera por fragmentos; entonces sobre la nota aparece **Una parte de esta nota se muestra como texto y sus enlaces no se leen.** Ocurre con un único párrafo demasiado grande incluso para eso (a partir de un cuarto de megabyte aproximadamente sin línea en blanco, también dentro de una cita; en una cita cuya profundidad cambia de una línea a otra, ya desde unos 100 kilobytes; en un ordenador estos límites son al menos una vez y media más altos) y con un bloque que no se puede dividir en los elementos de una lista, como una lista larga bajo un único elemento, y con el resto de la nota tras una sola línea de más de unos 50 megabytes (en un ordenador, unos 200). En raras ocasiones, Plainva no puede determinar con certeza cómo está construida una nota; entonces todo lo que hay debajo de sus propiedades es una de esas partes. Los enlaces de esa parte faltan entonces en los vínculos entrantes y en el grafo, y al renombrar una nota se quedan como están; si esa parte nombra la nota renombrada, Plainva te avisa de que pueden quedar referencias al nombre anterior. La búsqueda la encuentra igualmente, y sus tareas se encuentran; sus etiquetas Plainva no las encuentra en todas las partes así, para que no se añada ninguna incorrecta. **Ir allí** te lleva a esa parte. Si divides la nota en otras más pequeñas, se vuelve a leer; un párrafo largo también si lo divides con líneas en blanco, una cita larga si la divides en varias citas (con una línea totalmente vacía, sin `>`), y una lista larga bajo un elemento también si subes sus elementos un nivel.

Mientras escribes en una nota así, una parte que se muestra como texto sigue siendo texto hasta que la nota se ha vuelto claramente más pequeña: un solo carácter no la hace saltar entre texto y formato.

La primera lectura de una nota muy grande puede tardar más que antes, por ejemplo cuando en ella se suceden muchos encabezados y tareas sin línea en blanco, o con una cita larga sin línea en blanco, que Plainva lee como texto.

**Medir memoria** en **Acerca de y diagnóstico** averigua qué tamaño de nota puede leer tu dispositivo: Plainva lee notas generadas de tamaño creciente y recuerda la mayor que el dispositivo pudo leer. El resultado va a la exportación de diagnóstico, sin el contenido de ninguna nota; la medición tarda hasta un minuto. Si el dispositivo cierra la app durante la medición, Plainva muestra después con qué tamaño se cerró.
