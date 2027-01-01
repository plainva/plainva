# Primeros pasos

Última actualización: 2026-12-31

Esta página te lleva desde la instalación hasta tu primer trabajo real: abrir o crear un vault, conocer la interfaz y entender los tres modos del editor.

**Paquete comunitario para Arch Linux:** [plainva en AUR](https://aur.archlinux.org/packages/plainva) se mantiene de forma independiente. Revisa el PKGBUILD antes de compilar; Plainva no verifica estas compilaciones comunitarias. La aplicación sigue bajo la licencia AGPL-3.0-only.

## Requisitos del sistema

Plainva dibuja su ventana con el motor web del sistema: es el motor, no el procesador, quien marca el mínimo:

- **Windows** 10 o posterior con el entorno de ejecución WebView2 (Windows 11 ya lo incluye; en 10 lo añade el instalador)
- **macOS 13.3 (Ventura)** o posterior, Apple Silicon o Intel
- **Linux** con WebKitGTK 2.40 o posterior (compruébalo con `pkg-config --modversion webkit2gtk-4.1`)

El límite del motor es **Safari 16.4**, y en macOS lo decide la versión del sistema: una app dibuja su ventana con la WebView del sistema, que llega con las actualizaciones de macOS y no con Safari. En un Mac que Apple ya no actualiza, Safari puede por tanto ser mucho más reciente que el motor que recibe cualquier otra app: Monterey se queda en Safari 15.6.1 por muy actualizado que esté su Safari. Ventura alcanzó la 16.4 en la versión 13.3, que es donde se sitúa el mínimo; instalar un Safari más reciente no lo desplaza.

En un sistema por debajo de ese mínimo, Plainva te lo dice al arrancar en lugar de abrir una ventana en blanco.

**Linux: qué archivo elegir.** En Fedora, openSUSE y otras distribuciones basadas en RPM instala el `.rpm`, en Debian y Ubuntu el `.deb` — ambos usan las bibliotecas WebKitGTK, Mesa y Wayland de tu sistema. El `.AppImage` es el recurso para distribuciones sin paquete: lleva sus propias copias de algunas bibliotecas, y en un sistema muy nuevo (Mesa 25 o posterior) estas pueden chocar con la pila gráfica del sistema anfitrión. Las AppImages creadas después de la 0.8.0 lo evitan al iniciar; si una ventana sigue apareciendo en blanco, inícialo desde una terminal y lee el mensaje — `EGL_BAD_PARAMETER` señala justo esto, y el `.rpm` o `.deb` es la forma de evitarlo. Una ventana en blanco en una tarjeta NVIDIA es otra cosa: prueba `WEBKIT_DISABLE_DMABUF_RENDERER=1 ./Plainva*.AppImage` (un ajuste de WebKitGTK, consulta las [notas de Tauri sobre gráficos en Linux](https://v2.tauri.app/develop/debug/linux-graphics/)).

## ¿Qué es un vault?

Un vault es una carpeta normal en tu equipo que contiene tus notas en Markdown. Plainva añade una subcarpeta oculta `.plainva/` para el índice de búsqueda y la configuración — tus notas en sí siguen siendo archivos `.md` sin tocar. Puedes tener varios vaults (p. ej. "Personal" y "Trabajo") y cambiar entre ellos.

## Abrir o crear un vault

En el **primerísimo** arranque — antes de que hayas abierto nunca un vault — Plainva muestra una sola vez **Bienvenido a Plainva**. La acción principal es **Probar con el tour**: un clic crea el vault del tour de Plainva en una carpeta nueva dentro de tus Documentos y lo abre; la tarjeta **Vault del tour** indica antes qué carpeta será. Si ese nombre ya existe, el tour va a una carpeta al lado y un aviso la indica. Al lado, **Abrir una carpeta existente** abre una carpeta que ya contiene notas, por ejemplo un vault de Obsidian. Debajo, **Nuevo vault vacío** e **Importar desde Notion, Evernote, Obsidian …** llevan a los otros dos caminos. Si el tour no se puede crear ahí – por ejemplo, porque macOS no permite el acceso a tus Documentos –, la bienvenida lo dice y ofrece **Elegir otro lugar**. Debajo, plainva.com y la **Guía del usuario** te cuentan más. **Más tarde** o la ✕ cierran la bienvenida y te dejan en la pantalla de bienvenida normal; no vuelve a aparecer, salvo que la pidas de nuevo en **Configuración → Inicio y comportamiento → Pantalla de bienvenida**. Mientras un vault sigue vacío, el área vacía del editor muestra una única invitación: **Escribe tu primera nota**, con el botón **Nueva nota**. Si un vault que se sincroniza con la nube aún está vacío aquí, muestra en su lugar **Tu vault se está cargando** hasta que termine la primera sincronización tras abrirlo. Si esa sincronización falla, el vault muestra lo que contiene y el estado de la sincronización dice por qué; el aviso no vuelve hasta que abras el vault de nuevo. Si falla la creación del tour, Plainva quita lo que escribió y que sigue tal como lo escribió; un archivo que se modificó entretanto se queda. Un nuevo intento crea el tour entero: en la misma carpeta, aunque no se haya podido quitar todo, y en una carpeta al lado si allí se modificó un archivo.

Después de una actualización, el mismo lugar muestra qué ha cambiado: el cambio más importante de esa versión con un título propio, y el resto en una línea cada uno. Esto aparece una vez por versión — puedes volver a mostrarlo en cualquier momento en **Configuración → Inicio y comportamiento → Mostrar lo nuevo de la versión de nuevo**.

Al iniciar, la pantalla de bienvenida te saluda:

- **Abrir vault** — Plainva pregunta primero **"¿Dónde está tu vault?"**: **Carpeta local** abre una carpeta existente con archivos Markdown en este equipo (los vaults de Obsidian funcionan sin más); **Vault en línea** sincroniza un vault existente desde la nube en una carpeta local — con cualquier proveedor mediante el mismo asistente que en **Cuentas en la nube**: elige la ficha del proveedor (con búsqueda), **Iniciar sesión**, elige la carpeta en la nube (**Elegir carpeta…**) y por último **Elegir carpeta local y abrir**; ver [Configurar la sincronización](Sync_Setup.md).
- **Nuevo vault** — la primera pregunta es **"¿Dónde debería estar tu vault?"** (**En este equipo** o **En un servicio en línea**), luego eliges la estructura inicial: empieza vacío o desde una estructura de carpetas preparada; ambos se pueden ajustar en cualquier momento. El **Vault vacío** contiene solo un resumen `index.md`. Plantillas disponibles: **Plainva Tour**, **PARA**, **Zettelkasten**, **ACE (Linking Your Thinking)**, **Johnny.Decimal**, **GTD**, **Journal** y **Proyecto** — cada una crea carpetas, una nota de bienvenida con una guía rápida y resúmenes `index.md` mantenidos automáticamente en el [formato OKF](OKF.md) (los nombres de carpetas y archivos siguen el idioma de la aplicación). La plantilla **Plainva Tour** es el punto de partida recomendado: llena diez carpetas y siete bases de datos con ejemplos, así que ves cada vista en acción una vez — tablón, calendario, galería, tablero, cronología, tabla y la vista de árbol con subelementos — además de plantillas de nota, reglas de carpetas y una referencia rápida de Markdown. Aquí nada es intocable: borra lo que no necesites y renombra el resto. La plantilla **Journal** además configura las notas diarias del vault. Las plantillas **Plainva Tour**, **PARA**, **GTD**, **Zettelkasten**, **Journal** y **Proyecto** también incluyen [bases de datos](Databases_Base.md) ya enlazadas con sus correspondientes plantillas de nota — por ejemplo, proyectos con un tablero de estado y un enlace a su área, o tareas que apuntan a su proyecto. La plantilla **Proyecto** muestra las herramientas de proyecto en acción: cuatro bases de datos conectadas, una columna que cuenta las tareas abiertas de un proyecto, un pie de columna que suma el esfuerzo planificado, dependencias entre tareas e hitos que aparecen como un rombo en la cronología. En la ruta en línea sigue el mismo asistente: eliges el proveedor, inicias sesión, eliges la carpeta en la nube o creas una nueva mediante **Nueva carpeta**, eliges la carpeta local — la estructura elegida se crea en la carpeta local y se sube a la nube en la primera sincronización.

**Vaults recientes** lista todo lo que has abierto antes. **Quitar de la lista** elimina una entrada solo de Plainva — los archivos permanecen en el disco. Activa **Abrir automáticamente el último vault al iniciar** para saltarte la pantalla de bienvenida en el futuro. Al quitarlo, Plainva pregunta si además quieres olvidar todos los datos de la aplicación del vault (índice de búsqueda, ajustes, disposición de la ventana, credenciales de sincronización, calendario y buzones; las copias ZIP automáticas solo mediante la casilla adicional); tu carpeta del vault queda intacta en cualquier caso.

## Plainva Tour · Índice

Empieza con un pequeño ejercicio o abre una base directamente. Las cinco primeras paradas muestran el uso diario; el resto es opcional. Calcula unos 10–15 minutos para una primera visita y todo el tiempo que necesites para probar. Los ejemplos son ficticios y puedes cambiarlos.

**Abrir:** `Recorrido/01 Escribir y enlazar.md`

1. Escribir y enlazar
2. De una nota a una tarea
3. Planificar un proyecto
4. Encontrar y organizar
5. Organizar un día
6. Revisar una nota
7. Comparar versiones
8. Descubrir a tu ritmo
9. Cuentas, dispositivos e importación
10. Compartir y automatizar

El paquete ficticio contiene exactamente dos notas con el tag tour-import y ninguna eliminada. El informe debe mostrar dos notas importadas. Para deshacerlo, elimina solo la nueva subcarpeta.

Los espacios cifrados y sus funciones de compartir son experimentales: necesitan identidades, claves y un servicio conectado. Explora roles, invitaciones y publicaciones con datos de prueba separados. Scripts y automatizaciones exigen configuración y permisos deliberados. La plantilla no ejecuta scripts, contacta servicios ni simula accesos.

Versión de datos: 2026-09-11. Las fechas corresponden a la creación de este Vault. Las actualizaciones de plantillas solo afectan a futuros Vaults nuevos; nunca modifican ni completan este.

Elige una carpeta local nueva y vacía y, para crear en línea, una carpeta de nube vacía. Los Vaults existentes se abren sin aplicar plantillas. Eliminar archivos o cambiar de dispositivo nunca permite aplicarles una actualización de plantilla.

## La interfaz

- **Barra lateral izquierda** — tres vistas: **Archivos** (el árbol de archivos), **Etiquetas** (todas las `#etiquetas` del vault) y **Bases de datos** (cada `.base` del vault, agrupada por carpeta — haz clic para abrirla); **Abiertos recientemente** y **Marcadores** son secciones encima del selector de vistas, así que permanecen visibles en las tres vistas. En la parte superior está el campo de búsqueda, con un **+** al lado para Nueva nota, Nueva carpeta, Nueva base y Nota diaria. El texto de ejemplo del campo de búsqueda indica qué se está buscando, y las pestañas muestran su nombre mientras el panel sea suficientemente ancho — a medida que se estrecha, primero solo la pestaña activa conserva su nombre, y después solo quedan los iconos. Abajo: el selector de vaults, **Nota diaria** y **Configuración**. El botón de doble flecha junto a las tres vistas contrae o expande todas las carpetas de una vez, y **Mostrar en el árbol de archivos** en el menú ⋮ del editor muestra la nota abierta directamente en el árbol. En la vista **Archivos**, un encabezado muestra el nombre y el icono del vault actual.
- **Ordenar**: el botón junto al campo de búsqueda ordena el árbol de archivos por **Título**, **Última modificación** o **Creación**; elegir la misma opción otra vez invierte la dirección. Las subcarpetas y el `index.md` de una carpeta siempre van delante; la elección se recuerda en este dispositivo. Mientras hay una búsqueda activa, el mismo botón ordena los resultados: **Relevancia**, **Última modificación**, **Título** o **Ruta**.
- **Barra de título** — tus pestañas abiertas. Las pestañas se pueden reordenar arrastrándolas y mover entre paneles del editor.
- **Área del editor** — donde lees y escribes. A través del menú de la pestaña (**Dividir a la derecha** / **Dividir abajo**) o los atajos `Ctrl+Alt+V` / `Ctrl+Alt+S` divides el editor en dos paneles, por ejemplo una nota junto a una base de datos.
- **Más ventanas**: una nota en su propia ventana muestra a la derecha la misma barra lateral de contexto (esquema, grafo, bases de datos, backlinks, propiedades; el calendario se queda en la ventana principal), que se pliega y despliega desde la barra de título. El menú **⋮** del editor hace ahí lo mismo que en la ventana principal: **Historial de versiones…** y la resolución de conflictos se abren en la ventana de la nota, **Mostrar en el árbol de archivos** trae al frente la ventana con el árbol de archivos y selecciona el archivo, y el clic derecho en una pestaña ofrece el mismo menú de la pestaña (sin **Abrir en una ventana nueva** — la pestaña ya está en una).
- **Barra lateral derecha** — siete secciones, reordenables por arrastre: **Calendario** (notas diarias), **Diario** (las entradas de diario del día), **Esquema** (encabezados de la nota activa), **Grafo** (el entorno de la nota), **Bases de datos** (las bases de datos a las que pertenece la nota), **Retroenlaces** (quién enlaza aquí) y **Propiedades** (el frontmatter de la nota). Puedes mostrarlas, ocultarlas y reordenarlas en **Configuración → Vault → Barras y áreas**.
- **Barra de estado** — recuento de palabras/caracteres, estado de sincronización (Local/En línea/Sin conexión) y estado de guardado (**Guardando...** / **Guardado**). Si falla un guardado, el estado muestra **No guardado — se volverá a intentar** y Plainva lo intenta de nuevo por sí solo tras un segundo, luego a intervalos crecientes de hasta 30 segundos; escribir o `Ctrl+S` lo intenta al momento. Si tras unos cinco minutos no lo consigue, se detiene, muestra **¡Error al guardar!** y el motivo al pasar el puntero por encima; el siguiente intento llega cuando escribes, guardas o vuelves a la ventana. Tras un conflicto, o con un archivo que ya no existe o ya no es texto, muestra **¡Error al guardar!** de inmediato y espera por ti. Tu texto permanece en el editor todo el tiempo. Si cambias a otra nota o cierras la pestaña mientras el guardado sigue fallando, Plainva sigue intentándolo en segundo plano con la misma regla hasta que lo logra, vuelves a abrir la nota o cierras el vault; el texto permanece todo el tiempo en el diario de borradores. El teléfono lo reintenta igual, y otra vez cuando vuelves a la app.
- **Listas vacías** — una lista sin contenido dice qué espera y ofrece el primer paso: el árbol de archivos, las bases de datos, el grafo, el correo, las tareas.

## Los tres modos del editor

Cambia de modo en la parte superior derecha del editor:

| Modo | Para qué sirve |
|---|---|
| **Modo lectura** | Vista totalmente renderizada para leer y navegar. Los enlaces se abren directamente dentro de Plainva. |
| **Vista previa en vivo** | El modo predeterminado para escribir: el Markdown se renderiza mientras escribes; los caracteres de formato solo aparecen donde estás trabajando. |
| **Código fuente Markdown** | Todos los caracteres de Markdown quedan visibles, con números de línea. Los encabezados, la negrita, la cursiva y los enlaces siguen con formato; las tablas, fórmulas, diagramas y etiquetas quedan tal como están escritos. Para un control total. |

En qué modo se abren tus notas depende de ti: elige la **Vista predeterminada** en **Configuración → App → Editor y notas** (lectura, en vivo o código fuente). Cambiar el modo en el editor se aplica a ese archivo durante la sesión actual. Una nota recién creada siempre se abre para escribir: si el valor predeterminado es **Modo lectura**, se abre en **Vista previa en vivo**.

También puedes alternar entre **Ancho de lectura** y **Ancho completo**.

## Fundamentos del árbol de archivos

- **Crear:** clic derecho en una carpeta → **Nueva nota aquí**, **Nueva carpeta** o **Nueva base de datos (.base)**. El gran botón **Nuevo** crea dentro de la carpeta seleccionada actualmente (o la carpeta padre de un archivo seleccionado).
- **Seleccionar:** un clic selecciona, `Ctrl`+clic añade o quita elementos individualmente, `Shift`+clic selecciona un rango, el clic central abre en una nueva pestaña.
- **Menú contextual:** incluye **Renombrar** (actualiza los enlaces en todo el vault), **Duplicar**, **Abrir en panel dividido (derecha)** / **Abrir en panel dividido (abajo)**, **Añadir marcador**, **Copiar ruta**, **Mostrar en el administrador de archivos**, **Eliminar**.
- **Mover a…** en el menú contextual mueve una nota, una carpeta o toda la selección múltiple a la carpeta que elijas: el mismo camino que arrastrar y soltar, pero sin arrastrar; las pestañas abiertas, las referencias del tablero y el índice lo siguen. El texto sin guardar de una nota que se mueve o renombra se guarda primero; si eso falla, nada se mueve, Plainva explica por qué y tu texto sigue abierto. Si el traslado funcionó pero falló un paso posterior, el mensaje dice que el elemento ya está en su nuevo lugar e indica qué salió mal.
- **Las mismas acciones en las secciones encima del árbol:** hacer clic derecho en una entrada de **Abiertos recientemente** o **Marcadores** abre el mismo menú — sin las entradas de carpeta, y con **Quitar de la lista** añadido (eso solo quita la entrada de la lista, nunca el archivo). Renombrar ahí se hace mediante un diálogo en lugar de un campo en la fila. Las vistas de calendario y tareas también pueden estar en **Abiertos recientemente**; se pueden abrir y quitar de la lista, pero no renombrar ni eliminar — son vistas, no archivos.
- **Selección múltiple:** eliminar pregunta una sola vez por todos los elementos, duplicar y mover por arrastre funcionan sobre toda la selección. Los elementos eliminados van a la papelera del sistema operativo.
- Las notas nuevas empiezan automáticamente con un `# Encabezado` derivado del nombre del archivo.
- El propio `index.md` de una carpeta (su resumen) se ordena en el árbol al **principio** de esa carpeta, por encima de sus subcarpetas y archivos — no alfabéticamente entre las demás notas.
- **Volver a leer:** la flecha circular en el encabezado del árbol (o **F5**) vuelve a leer el vault — Plainva concilia el índice con la carpeta y, en vaults en línea, también obtiene los archivos de la nube. Un breve informe indica luego qué fue nuevo, modificado, eliminado u omitido. Para una sola carpeta está **Volver a leer esta carpeta** en el menú contextual.

## Notas diarias

El botón **Nota diaria** en la barra de acciones de la izquierda abre o crea la nota de hoy. Configura la carpeta base, el formato de fecha y una plantilla opcional en **Configuración → Vault → Notas diarias y diario** (**Elegir carpeta…** junto al campo permite elegir la carpeta directamente en el vault).

El formato de fecha usa los mismos tokens que Obsidian: `YYYY` año, `MM` mes, `DD` día, `dddd` nombre del día — `YYYY-MM-DD dddd` da `2026-07-29 Wednesday`. El texto que debe quedar tal cual va entre corchetes: `[Diario] YYYY-MM-DD`. Los nombres de meses y días siempre están en inglés, así cambiar el idioma de la aplicación nunca hace que tus notas diarias existentes queden ilocalizables.

El **Calendario** de la derecha es una vista general por días: **hacer clic** en una fecha abre la [pestaña de calendario](Calendar_and_Tasks.md) en ese día —sin una cuenta de calendario, su nota diaria, porque el calendario solo podría decir que no hay ninguna conectada—; un **clic derecho** abre un menú que nombra el día en la parte superior y ofrece **Abrir calendario**, **Nota diaria** y los eventos y las tareas con fecha límite de ese día. Los días con una nota diaria aparecen en negrita con un anillo discreto, los días con eventos llevan puntos de color por calendario. El botón **Hoy** te devuelve al mes actual; al hacer clic en el nombre del mes se abre un selector rápido de mes y año. Ahí también puedes activar **Mostrar números de semana** para añadir una columna de semana ISO — el ajuste se recuerda y vale para todos los calendarios de este dispositivo (consulta [Calendario](Calendar_and_Tasks.md)).

La forma más rápida de entrar en la nota de hoy es el **diario**: `Ctrl+Shift+J` toma una línea, marca la hora y la añade bajo el encabezado **Journal** de la nota diaria de hoy — sin abrir la nota. **Abrir diario** en la barra de acciones muestra las entradas de todos los días como un flujo. Ver [Diario](Journal.md).

## Configuración

**Configuración** (icono de engranaje abajo en la barra de acciones del extremo izquierdo, o `Ctrl+,`) se cierra con la **X** de arriba a la derecha, `Esc` o un clic fuera de la ventana. Los cambios se guardan de inmediato y automáticamente — solo las credenciales en la nube se aplican deliberadamente en el asistente de la zona **Cuentas en la nube** (ver [Configurar la sincronización](Sync_Setup.md)). La configuración tiene dos partes; cada área del panel izquierdo abre su propia página, donde los ajustes se organizan en tarjetas de grupo con nombre:

- **App** — todo lo que se aplica a toda la app, en cuatro áreas, y se aplican a este dispositivo (un botón de información en la sección lo dice una vez). **Apariencia**, en cinco grupos. **Diseño**: el selector de **Tema** como tarjetas de vista previa — además de **Petrol** (el predeterminado) tienes **Nord**, **Solarized**, **Gruvbox**, **Catppuccin**, **Papel** (parecido a E-Ink, máximamente tranquilo), **Sepia** (papel cálido), **Bosque**, **Medianoche** (negro OLED), **Alto contraste** y **Fósforo verde**/**Fósforo ámbar** (terminal retro con líneas de escaneo sutiles); además el **Modo** (**Claro**/**Oscuro**/**Predeterminado del sistema**; los temas de un solo modo como **Medianoche** fijan el modo, y el interruptor claro/oscuro de la barra de título se desactiva mientras están activos). **Fuentes**: tres campos — **Interfaz**, **Contenido** y **Código** — más el **Tamaño de fuente del contenido**; cada campo ofrece **Predeterminada del tema**, serif, sans-serif, monoespaciada o **Personalizada…** (el campo **Código** solo monoespaciada), y tras elegir esta última aparece una lista en la que cada tipografía se muestra en su propia forma e indica si este dispositivo la tiene; una fuente no instalada no se puede elegir, y debajo queda un campo de texto libre para todo lo demás. Las fuentes se guardan por dispositivo. **Idioma y región**: **Idioma** e **Inicio de semana** — una excepción: el inicio de semana pertenece al vault abierto y viaja con él a tus otros dispositivos (un vault que nunca lo tuvo sigue la última elección de este dispositivo). **Visualización**: **Densidad**, **Zoom de la interfaz** y **Animaciones**. **Enlaces y etiquetas**: cómo se ven los enlaces y **Colorear etiquetas**. **Editor y notas**, en tres grupos. **Vista**: **Vista predeterminada** y **Abrir notas nuevas en una pestaña nueva** (una nota nueva obtiene entonces una pestaña propia en lugar de sustituir la nota de la pestaña activa). **Escritura**: **Corrección ortográfica** y **Preguntar antes de crear enlaces vacíos**. **Diario**: **Permitir añadir un lugar a las entradas del diario**. **Inicio y comportamiento**, en cuatro grupos. **Inicio**: **Iniciar con el sistema**, **Abrir automáticamente el último vault al iniciar** y **Restaurar la disposición de ventanas**. **Segundo plano**: **Seguir en el área de notificación al cerrar**. Siguen **Captura rápida global** y **Avisos** (avisos de compatibilidad). La ventana principal vuelve con el tamaño, la posición y el estado de maximizada que tenía al cerrarla; si esa posición queda en una pantalla que ya no está conectada, se abre centrada. **Acerca de y diagnóstico**, en los grupos **Aplicación**, **Actualizaciones**, **Llavero** y **Diagnóstico**: datos de versión, el estado del **Llavero del sistema** con los **Accesos guardados**, **Métricas de rendimiento**, **Medir memoria** (lee notas generadas de tamaño creciente como las lee el índice y añade al export de diagnóstico la mayor que este dispositivo pudo leer), **Exportar diagnóstico…** (sin contenido de notas) e **Informar de un problema**. Grupo **Actualizaciones** (solo en el escritorio): Plainva comprueba silenciosamente si hay versiones nuevas al iniciar y muestra un aviso si las encuentra — haz clic en él para descargar e instalar la actualización de inmediato (permanece visible hasta que Plainva se reinicie). Desactivable mediante **Buscar actualizaciones al iniciar**. Si un gestor de paquetes instaló Plainva y lo mantiene al día (como el paquete de Nix), el grupo muestra en su lugar **Actualizado mediante Nix** y Plainva no busca ni instala actualizaciones por sí mismo. Los atajos de teclado están siempre accesibles con `F1` o **Mostrar atajos de teclado** abajo a la izquierda.
- **Vault** — el vault seleccionado aparece como una pequeña tarjeta en el panel (el vault activo lleva un punto); con varios vaults, **Cambiar** debajo de ella abre una lista de selección. Debajo, las áreas por vault: **Cuentas en la nube** es el único lugar para todos los inicios de sesión en la nube — **Conectar cuenta…** elige el proveedor (Microsoft, Google, Nextcloud, Dropbox, S3, WebDAV o un buzón de correo) y los servicios (**Archivos**, **Calendario y tareas**, **Correo**) que esa cuenta debe llevar. Las áreas de servicio **Sincronización** (ver [Configurar la sincronización](Sync_Setup.md)), **Calendario** (ver [Calendario y tareas](Calendar_and_Tasks.md)) y **Correo** (ver [Captura de correo](Email_Capture.md)) solo aparecen cuando una cuenta conectada lleva ese servicio. Siempre presentes: **Notas y organización** (**Carpetas**: **Carpeta de plantillas**, **Carpeta de entrada** y **Carpeta de adjuntos**; **Plantillas** con las reglas **carpeta → plantilla** y **tipo de nota → plantilla**, que también se aplican en el teléfono; **Notas nuevas**; **Bases de datos** con la **Base de datos de tareas predeterminada** y las extensiones para `.base`; **Anotaciones**), **Notas diarias y diario** (**Notas diarias** con su **Plantilla**, además del **Diario**), **Copias de seguridad y versionado** (incluido restaurar archivos eliminados) y **Mantenimiento** (primero las **Estadísticas del vault**, luego **Reconstruir índice** y **Formato OKF** — ver [OKF](OKF.md)).

**Buscar.** Arriba, en la barra izquierda, está el campo **Buscar en la configuración**. Encuentra ajustes concretos, no solo páginas: cada resultado muestra dónde está el ajuste (página › grupo), y un clic abre la página, se desplaza hasta el ajuste y lo resalta brevemente; `Enter` abre el primer resultado. Se busca en el nombre, en la línea de debajo, en el texto tras el ⓘ y en otras palabras habituales — «modo oscuro» encuentra **Modo**. Si un ajuste pertenece a una página que ahora no aparece porque ninguna cuenta gestiona su servicio, se muestra con el aviso **Aparece cuando una cuenta gestiona este servicio.**, y un clic abre **Cuentas en la nube**. En el teléfono, el mismo campo de búsqueda está encima de la lista de áreas de la configuración. El campo también está en el segundo nivel de **Seguridad y uso compartido**.

**Detalles de la bóveda.** Bajo la tarjeta de la bóveda, **Detalles de la bóveda** abre su propia página, como en el teléfono: **Cambiar nombre** le da un nombre en Plainva (solo en este dispositivo; la carpeta conserva el suyo), **Exportar el vault** la escribe como ZIP en un archivo que elijas, y en **Acciones peligrosas**, **Eliminar bóveda** hace que Plainva la olvide: se van el índice de búsqueda, los ajustes y las credenciales; la carpeta con tus notas se queda donde está.

## Tabs

- **Clic derecho en una pestaña** para abrir su menú: **Fijar**, **Recargar**, **Abrir en panel dividido (derecha)**, **Copiar ruta**, **Mostrar en el administrador de archivos** y el grupo de cierre.
- **Fijar** mantiene una pestaña en su lugar: se mueve al principio de la barra de pestañas, muestra un pin en lugar de la cruz de cierre y sobrevive a cada **Cerrar las demás** / **Cerrar a la izquierda** / **Cerrar a la derecha** / **Cerrar todo**. Para cerrarla, primero elige **Dejar de fijar**.
- **Recargar** descarta la vista actual y vuelve a leer el archivo desde el disco — útil cuando otro programa lo ha modificado. Si la pestaña tiene cambios sin guardar, Plainva se niega a recargar en lugar de sobrescribir tu trabajo.
- **Muchas pestañas** ya no se desplazan de lado: las pestañas se estrechan a medida que se abren más, hasta el punto en que todavía caben el icono, un título abreviado y el botón de cerrar. Lo que ya no cabe espera tras un botón que indica cuántas son (**3 pestañas más**): un clic las lista. La pestaña activa siempre queda a la vista, y Plainva nunca cierra una pestaña por su cuenta.

## Varias ventanas

Plainva no tiene por qué quedarse en una sola ventana. Lo que necesites ahora mismo puede colocarse junto a tu trabajo:

- **Clic derecho en una pestaña → Abrir en una ventana nueva.** La pestaña deja esta ventana y sigue viva en la nueva; no queda ninguna copia atrás.
- **Clic derecho en la barra de acciones** sobre **Grafo**, **Tareas**, **Calendario** o **Correo** ofrece la misma opción. Si después vuelves a hacer clic en la entrada, Plainva trae esa ventana al frente en lugar de abrir la vista por segunda vez.
- **Paleta de comandos → Abrir ventana de comunicación** inicia una ventana ya dividida: correo a la izquierda, calendario a la derecha.
- **Paleta de comandos → Abrir una segunda ventana** abre de nuevo toda la interfaz — barras laterales, barra de acciones, pestañas, barra de estado. Esa es la opción para un segundo monitor.
- Mientras **redactas un mensaje**, el icono de Abrir en su propia ventana saca la redacción a una ventana propia — con todo lo que ya has escrito.

Una ventana independiente es un Plainva completo: tiene **pestañas**, se puede **dividir** y guarda a través de la misma cadena que la ventana principal. Lo que deliberadamente no tiene son las barras laterales y la barra de acciones — está pensada para mostrar una sola cosa.

Una **segunda ventana** sí las tiene — y tiene su **propio vault**. Se abre con el vault de la ventana principal; el selector de vaults, abajo a la izquierda, la cambia a otro sin arrastrar la ventana principal consigo. La configuración, el asistente de importación y **crear** un vault se quedan en la ventana principal — los botones están ahí, y al pulsar uno traes la ventana principal al frente y la abres **allí**. Todo lo relacionado con tu trabajo es igual en ambas: editar, guardar, buscar y el estado de sincronización en la barra de estado. El ancho de las barras laterales y lo que hayas colapsado pertenecen a cada ventana por separado.

**Un mismo contenido solo está abierto en UNA ventana a la vez.** Si abres una nota que ya se muestra en otro lugar, esa ventana pasa al frente. Esto es intencionado: dos editores sobre el mismo archivo son la forma más segura de perder trabajo. Redactar es la excepción — escribir dos mensajes a la vez es algo normal.

El botón **Siempre visible** en el título de la ventana la mantiene en primer plano mientras trabajas en la otra.

Al iniciar de nuevo, todos los vaults que tenían una ventana regresan, y sus ventanas auxiliares vuelven a aparecer donde estaban. Si prefieres que no sea así: **Configuración → Inicio y comportamiento → Inicio**. Un **mensaje sin enviar** nunca se restaura — lo que hay en una ventana de redacción vive en memoria, y una ventana que afirmara haberlo conservado sería peor que ninguna ventana. Lo que muestran las ventanas lo decide **Al iniciar** en el mismo grupo: **Como lo dejaste** vuelve a abrir las pestañas de la última vez, **Espacio de trabajo vacío** empieza sin pestañas — el tamaño de la ventana y las barras laterales se mantienen. Solo vale para el inicio; un vault que abras después trae sus pestañas.

## Varios vaults a la vez

Dos vaults uno junto al otro — trabajo y privado, proyecto y archivo — necesitan dos ventanas: **una ventana muestra exactamente un vault**. Abre una segunda ventana (paleta de comandos → **Abrir una segunda ventana**) y cambia su vault abajo a la izquierda. A partir de ahí ambas funcionan por su cuenta: su propia búsqueda, su propia sincronización, sus propios recordatorios.

- **Cada vault sincroniza por su cuenta.** El estado en la barra de estado siempre pertenece al vault de la ventana en la que estás.
- **La misma cuenta en ambos vaults no es un problema.** Plainva renueva el inicio de sesión una sola vez y se lo pasa al otro vault en lugar de dejar que se invaliden mutuamente.
- **Un vault dentro de otro vault se rechaza.** Si la carpeta está **dentro** de un vault que ya está abierto — o al revés — Plainva te lo dice y explica por qué: ambos vigilarían y sincronizarían los mismos archivos.
- **El mismo vault en dos ventanas** está permitido; las ventanas lo comparten, y una nota sigue abriéndose solo en una de ellas.
- **La última mirada lo cierra.** En cuanto ninguna ventana vuelve a mirar un vault, Plainva lo guarda — antes termina lo que se esté escribiendo.

## Barras y áreas

La barra de acciones del extremo izquierdo, las pestañas de la barra lateral izquierda, las secciones sobre el árbol de archivos y las secciones de la barra lateral derecha funcionan todas de la misma manera.

La barra de acciones ofrece **Nueva nota**, **Nueva carpeta** y **Nueva base de datos (.base)**. Las tres crean el elemento dentro de la **carpeta seleccionada** del árbol de archivos; con un archivo seleccionado, en la carpeta de ese archivo; sin nada seleccionado, en la raíz. La **Nota diaria** no sigue esa regla — siempre va a la carpeta que hayas configurado para ella en los ajustes. Si no necesitas una de las tres, ocúltala.

**Justo donde están:** **mantén pulsado** un botón o un encabezado de sección y arrástralo a su nuevo lugar — un simple clic sigue solo activándolo, y si te desplazas mientras mantienes pulsado, te desplazas (el arrastre se cancela). `Esc` cancela un arrastre en curso. Un **clic derecho** ofrece las mismas acciones sin mantener pulsado: **Subir**, **Ocultar** y **Personalizar barras…**.

**En un solo lugar:** en **Configuración → Vault → Barras y áreas** las cinco barras están una debajo de otra, incluida la barra de navegación del teléfono, que así puedes organizar en la pantalla grande. Cada una es **una única** lista con una línea divisoria: todo lo que está por encima es visible, todo lo que está por debajo está oculto. Aquí mueves las entradas con el asa de arrastre — en esta página se está organizando una lista, que es exactamente para lo que sirve un asa. Arrastrar hasta el borde superior o inferior hace que la página se desplace también, de modo que una entrada puede pasar de la parte más baja a la más alta en un solo movimiento. **Organizar barras …**, el botón con los reguladores al final del grupo superior de la barra de acciones, abre esta página directamente.

Dos cosas no se pueden ocultar a propósito: **Mostrar atajos de teclado** y **Configuración** en la parte inferior de la barra de acciones, y la pestaña **Archivos** de la barra lateral izquierda. Todo lo demás puedes ocultarlo; las acciones ocultas de la barra siguen siendo accesibles desde la **paleta de comandos** (`Ctrl+P`). Las secciones de la barra lateral derecha que no tienen nada que mostrar para la nota abierta nunca llegan a aparecer.

Esta disposición pertenece al vault y viaja a tus otros dispositivos mediante [Configurar la sincronización](Sync_Setup.md). Un vault que no has adaptado sigue tu **valor predeterminado** — configúralo con **Guardar como predeterminado**, y **Restablecer el valor predeterminado** devuelve un vault adaptado a ese valor.

## Personalizar la interfaz

- **Alternar las barras laterales** con los dos botones de la barra de título o con `Ctrl+Alt+B` (izquierda) / `Ctrl+Alt+R` (derecha) — ideal para escribir concentrado. Plainva recuerda el estado.
- **Paleta de comandos**: `Ctrl+P` abre **Comandos** — escribe y pulsa `Intro` para ejecutar (nueva nota, nota diaria, dividir, barras laterales, **Crear copia de seguridad ahora** y mucho más).
- **Densidad**: en **Configuración → App → Apariencia**, elige entre **Cómodo** y **Compacto** — Compacto reduce listas, menús y filas de tabla; el contenido de las notas no se ve afectado.
- **Colorear etiquetas**: en **Configuración → App → Apariencia**, activa **Colorear etiquetas** y cada etiqueta recibe un color que se deriva de su nombre — las etiquetas anidadas comparten el color de su etiqueta superior — en notas, propiedades, bases de datos y la lista de etiquetas. Desactivado de forma predeterminada; se aplica a este dispositivo y no guarda nada.
- **Enlaces**: en **Configuración → App → Apariencia** eliges cómo se ven los **Enlaces a notas** (**Subrayado**, **Tintado**, **Solo color**, **Discreto**) y los **Enlaces a la web** (**Subrayado**, **Solo color**); una frase debajo muestra la elección. De forma predeterminada ambos van subrayados; se aplica a este dispositivo.
- **Tema personalizado**: la tarjeta **Mi tema** en **Configuración → App → Apariencia** selecciona el tema y el lápiz sobre ella abre su página: tono base (claro/oscuro), un fondo dentro de un rango de luminosidad, cualquier acento y las esquinas (las fuentes se eligen en la tarjeta **Fuentes** de la misma página). Plainva deriva los colores del texto para que nunca se pierda en el fondo; un acento demasiado pálido se corrige a al menos 3:1 y el editor lo indica. En el teléfono, los mismos controles están en la pantalla **Apariencia**. Los ambientes claro y oscuro conservan sus propios colores; las esquinas son comunes. Se conserva el ambiente guardado. El opuesto empieza como una propuesta y solo se guarda al adoptarlo. Con ambos, **Sistema** sigue al dispositivo. Mientras la página **Mi tema** está abierta, toda la app muestra el modo elegido, incluso una propuesta aún no adoptada; al salir vuelve a aplicarse lo que indique **Modo**, y la vista previa no guarda nada. Si tu diseño solo tiene un modo, **Modo** queda fijado: adopta el otro modo en **Mi tema**.
- **Sincronización personal del diseño**: En la página de tu diseño, activa expresamente **Sincronizar mediante esta bóveda**. Elige una bóveda desbloqueada en cada dispositivo y activa la sincronización de ajustes. Solo una bóveda proporciona tu diseño personal; los demás miembros no tienen que usarlo. Se adopta un diseño ya recibido o, si no existe, se comparte el local. Los cambios simultáneos conservan ambas variantes para elegir. Desactivar la sincronización mantiene el diseño local. Este interruptor no sincroniza las fuentes ni la elección de otro tema.
- **Fuentes**: en **Configuración → App → Apariencia**, la tarjeta **Fuentes** define las fuentes de **Interfaz**, **Contenido** y **Código** (predeterminada del tema, serif, sans-serif, monoespaciada o el nombre de cualquier fuente instalada) y el **Tamaño de fuente del contenido** (12–24 px) — el tamaño solo escala el editor y la vista de lectura; la interfaz permanece igual.
- **Lista de fuentes**: bajo **Personalizada…** aparece una lista con las fuentes de tu sistema, cada fila en su propia fuente; la que no está instalada lo indica y no se puede elegir. El campo de nombre de abajo acepta cualquier otra fuente instalada.
- **Zoom de la interfaz**: escala TODA la interfaz entre el 80 % y el 150 % — en **Configuración → App → Apariencia** o con `Ctrl+Plus`/`Ctrl+Minus` (`Ctrl+0` restablece el zoom).
- **Animaciones**: **Sistema** sigue al sistema operativo («reducir movimiento»), **Activadas** muestra transiciones y animaciones igualmente, **Desactivadas** las quita — en **Configuración → App → Apariencia**, en el teléfono en **Configuración → Apariencia**. La elección vale para este dispositivo. Los indicadores de carga y las barras de progreso siguen moviéndose también con **Desactivadas**: muestran que algo está en marcha.
- **Diálogos y avisos sin ventanas nativas**: las confirmaciones aparecen como diálogos de Plainva con el estilo de tu tema (las acciones destructivas tienen un botón rojo), los avisos breves como notificaciones discretas abajo a la derecha — se acabaron las ventanas emergentes del sistema.

## El grafo

A través de **Ctrl/Cmd+Shift+G** (o la sección **Grafo** en la barra lateral derecha) ves tu vault como un mapa: carpetas como burbujas, notas como nodos, relaciones como aristas etiquetadas — incluyendo un modo de limpieza y viaje en el tiempo. Más detalles: [Grafo](Graph.md).

## Memoria de la barra lateral derecha

Las secciones que no tienen nada que mostrar para la nota abierta — **Esquema**, **Retroenlaces**, **Propiedades**, **Bases de datos** — no aparecen en absoluto, en lugar de quedarse ahí atenuadas. Toda la barra lateral derecha recuerda una única preferencia global para las notas; las vistas de pantalla completa sin contexto de nota solo la cierran temporalmente.

**Cuando arrastras el panel para estrecharlo** cambia en tres pasos, para que nada se rompa. Cuenta el ancho del propio panel — que su contenido se desplace o no no cambia nada — y una ventana nueva lo abre con 300 px:

- **280 px o más** — como siempre.
- **232–280 px** — cada fila pone el nombre encima del valor en lugar de al lado (tanto las propiedades como los campos de la base de datos), los valores largos pasan a la línea siguiente, las secciones se comprimen.
- **por debajo de 232 px** — el calendario muestra **una semana en lugar del mes** (siete días, número de semana abajo a la derecha); una cuadrícula mensual tendría aquí celdas de 14 píxeles y dejaría de ser un calendario. El grafo se vuelve más corto, y los retroenlaces muestran el nombre del archivo sin la línea de ruta.

La barra lateral derecha no puede bajar de **200 px** — ninguna sección es utilizable por debajo de eso. La izquierda sigue bajando hasta 150 px, porque los nombres de archivo simplemente se truncan.

## Ver también

- [Notas y Markdown](Notes_and_Markdown.md) — todo sobre cómo escribir
- [Atajos de teclado](Keyboard_Shortcuts.md)
- [FAQ y solución de problemas](FAQ.md)

## Devolver una pestaña

En una ventana separada o en una segunda ventana completa, haz clic derecho en la pestaña y elige **Volver a la ventana principal**. Se conservan texto, selección, vista, desplazamiento, historial y fijación. La pestaña de origen solo se cierra tras la confirmación. Sin ella, se conservan la pestaña y el borrador. Si la nota se renombra o se mueve entretanto, en esta ventana o en otra, la pestaña llega con su nuevo nombre; si la devolución falla, el diálogo indica el motivo. Si la ventana principal tuviera que cambiar de vault mientras tiene abierto un mensaje con datos sin guardar, no acepta la pestaña: pasa al frente y lo indica, y la pestaña se queda donde está. Cambiar el nombre, mover o eliminar en una ventana llega a todas las ventanas: las pestañas abiertas muestran el nuevo nombre, junto con el texto que aún no se había guardado; la pestaña de una nota eliminada se cierra, salvo que contenga texto sin guardar. Los marcadores se actualizan en todas las ventanas.

## Marcadores de carpetas

Añade un marcador desde el menú contextual de un archivo o una carpeta. Los marcadores de carpetas muestran un icono de carpeta: en el móvil abren la carpeta y en el escritorio la expanden en el árbol. Mover o renombrar elementos en Plainva actualiza también los marcadores de subcarpetas y archivos. Los destinos ausentes permanecen señalados; elimina esos marcadores expresamente. Para cambiar el orden, arrastra un marcador a su sitio en la barra lateral — o pulsa `Alt+↑` / `Alt+↓` en la fila enfocada; en el teléfono, el título **Marcadores** abre la lista, donde arrastras el asa al final de una fila.

Al abrir una bóveda, Plainva adopta los marcadores de archivos y carpetas de Obsidian, incluidos los grupos, cada uno una sola vez: un marcador que quitas en Plainva no vuelve, y uno que añades más tarde en Obsidian sí llega. El tipo y la ruta evitan duplicados. El archivo de Obsidian no cambia. Los perfiles de configuración transportan las carpetas por separado; un perfil antiguo sin ese campo conserva los marcadores de carpetas existentes.

<!-- planner-capture-2026-09-20 -->
## Una lista de pendientes sobre tus notas

La [vista de tareas](Tasks.md) convierte las casillas de tus notas y las entradas de tu base de datos de tareas en una única lista de pendientes: **Hoy** con lo atrasado arriba, **Próximamente**, **Bandeja de entrada** y **Hechas**. Un campo de captura entiende una frase completa — `Llamar al dentista mañana 9:30 !!` — y muestra lo que entendió antes de guardar nada.
