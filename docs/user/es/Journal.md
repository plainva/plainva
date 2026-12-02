# Diario

Última actualización: 2026-12-02

El diario es la forma rápida de anotar algo sin abrir una nota: un pensamiento, una llamada, una línea sobre el día. Cada entrada es una línea de lista normal con una hora — `- 14:05 El router está en el sótano` — bajo un encabezado de la **nota diaria de hoy**. No hay ningún formato de archivo nuevo ni una base de datos: las entradas viven en tus notas diarias, legibles en cualquier editor y compatibles con los plugins de diario de Obsidian (Thino, Knomo).

## Escribir una entrada

Un campo, un **Enter**. Plainva pone la hora; tú solo escribes el texto. Las etiquetas, los enlaces y una segunda línea se escriben sin más — el texto es Markdown normal. Tras `[[` el campo sugiere notas y tras `#` etiquetas, como el editor: `Enter` o `Tab` toma la sugerencia resaltada, `Esc` cierra la lista.

- **En el escritorio:** `Ctrl+Shift+J` abre el campo **Entrada de diario** desde cualquier lugar de Plainva. El mismo campo está en el menú **＋** de la barra lateral, en la paleta de comandos y en el menú de la bandeja del sistema (**Entrada de diario**). `Enter` guarda, `Shift+Enter` empieza una nueva línea, `Esc` cierra; si ya has escrito algo, Plainva pregunta primero **¿Descartar los datos introducidos?**, igual que **Cancelar** y cualquier otro diálogo en el que escribes.
- **En el teléfono:** el botón **＋** ofrece **Entrada de diario**; la pantalla del diario tiene su propio botón de lápiz. Un toque largo sobre el icono de la app también ofrece **Entrada de diario** — como acceso directo de la app en Android, como acción rápida en iOS. Ahí, `Enter` sigue siendo un salto de línea; **Guardar entrada** guarda.
- **Desde el panel para compartir (teléfono):** elige Plainva y marca **Al diario** — el texto y el enlace se convierten en la entrada, los archivos compartidos van a la carpeta de adjuntos y se incrustan.
- **Con Siri y Atajos (iPhone, iPad):** di «Añade una entrada de diario en Plainva» o usa la acción **Añadir entrada de diario**. Plainva anota la entrada la próxima vez que la abres, con el minuto en que la dijiste — consulta [La aplicación móvil](Mobile_App.md).
- **Con una imagen:** el campo del teléfono tiene **Añadir foto**; en el escritorio pegas una imagen desde el portapapeles en el campo. La imagen va a donde van los adjuntos y se incrusta en la entrada.

Si la nota diaria de hoy todavía no existe, se crea sobre la marcha — a partir de tu plantilla de nota diaria, sin hacer sus preguntas. Después de guardar, un aviso dice **Entrada guardada** y ofrece **Deshacer**.

El campo hace una sola cosa: una entrada de diario. Debajo, **Crear una tarea en su lugar** pasa lo que escribiste a la [vista de tareas](Tasks.md), donde la tarea se crea como siempre, y cierra el campo. El chip **Como tarea** es otra cosa: deja la entrada en el diario y le da una casilla (`- [ ] 14:05 pedir el repuesto`), de modo que también aparece en la vista de tareas bajo **Desde notas**. La casilla del chip queda vacía hasta que lo eliges.

## La vista del diario

**Abrir diario** (barra de acciones en el escritorio, **Áreas** en el teléfono, o la paleta de comandos) muestra todos los días como un único flujo: el día más nuevo arriba, y dentro de un día, la entrada más nueva primero. Los enlaces se abren, las etiquetas son píldoras, una imagen incrustada aparece como vista previa, y una entrada larga queda plegada — **Más** la abre.

- **Flujo o tarjetas:** el conmutador en la cabecera de la vista — **Flujo** y **Tarjetas** — muestra las mismas entradas en dos formas. El flujo lee un día hacia abajo, el tablón de tarjetas permite abarcar una semana; cada día conserva su propio tablón con una línea encima. Las tarjetas hacen lo mismo que las filas: tocar abre el lugar en la nota, el clic derecho o una pulsación larga abre las mismas acciones, y las casillas de tareas se marcan. La elección la recuerda **el dispositivo**.
- **Buscar y filtrar:** el campo de búsqueda examina los días cargados; los chips **Todas**, **Solo tareas** y las etiquetas más frecuentes reducen el flujo. Un clic en una etiqueta de una entrada filtra por ella.
- **Días anteriores:** Plainva carga los últimos 14 días que tienen entradas. **Cargar anteriores** trae el siguiente tramo; **Ir a un día** abre el selector de fecha, en el que los días con entradas están marcados, y carga hacia atrás hasta el día que elijas.
- **Abrir nota** en el encabezado de un día abre esa nota diaria; un clic en una entrada abre la nota en esa línea.
- **Las casillas** de las entradas de tarea se pueden marcar directamente en el flujo. Se comportan como en la vista de tareas, incluida la fecha de finalización y la siguiente aparición de una tarea repetitiva.

Cada entrada tiene un menú (clic derecho o **⋯** en el escritorio; **⋯**, una pulsación larga o un deslizamiento en el teléfono): **Editar** cambia el texto en su sitio y conserva la hora, **Copiar** copia el texto, **Convertir en tarea** añade la casilla y **Volver a convertir en entrada** la quita, **Mostrar en la nota** salta a la línea, **Eliminar** quita la entrada — con **Deshacer** en el aviso que sigue. Si al **Editar** una entrada cambiaste el texto o **Como tarea** y luego cambias de área, vuelves atrás o cierras la vista, Plainva pregunta antes, en el escritorio y en el teléfono; los espacios en los extremos no cuentan.

Las entradas de un día concreto también aparecen donde miras ese día: como sección **Diario** en la barra lateral derecha del escritorio (para el día de la nota diaria abierta, si no, hoy) y en el móvil en la pantalla **Hoy** para el día elegido. En la barra lateral es una sección como cualquier otra: se pliega, lo recuerda, se puede ocultar y empieza cerrada. Sus filas ocupan una línea: allí no se maneja nada, todas empiezan en el mismo borde y una tarea lleva una marca discreta a la derecha en lugar de una casilla (márcala en el flujo o en la nota). El lápiz del encabezado abre el campo habitual **Entrada de diario** para ese mismo día, y **Todos los días** lleva al flujo.

## Hoy en el escritorio

**Hoy** muestra un día en una sola superficie: en el escritorio como pestaña, en el teléfono como pantalla propia ([App móvil](Mobile_App.md#hoy)). Lo abres desde la barra de acciones izquierda (el sol) o desde la paleta de comandos (**Abrir Hoy**). La cabecera nombra el día; las flechas van al día anterior y al siguiente, **Fecha …** abre el selector de fecha (los días con nota diaria están marcados, **Hoy** te devuelve) y **Entrada** pone el cursor en la línea de entrada del diario. Sin un día elegido, la vista pasa al nuevo día del diario (a medianoche o en el límite del día que hayas ajustado); un día elegido se mantiene.

A la izquierda están las **Citas** del día —primero las de todo el día, después por la hora, cada una con un trazo del color de su calendario—, lo que **Vence** en él —primero lo de ese día y, hoy, después lo atrasado, con su fecha en el color de aviso— y, en una línea, los nombres de las notas **Editadas este día**. A la derecha está el **Diario** del día, la entrada más temprana arriba, y debajo la línea de entrada: Intro guarda la entrada, **Como tarea** la convierte en tarea, **Crear una tarea en su lugar** pasa el texto a la vista de tareas. En reposo la línea de entrada es solo un campo; en cuanto tiene el cursor o contiene algo, aparecen la hora, el destino, **Como tarea**, la nota de voz y **Crear una tarea en su lugar**. Se guarda en la nota diaria del día para el que empezaste a escribirla, aunque entretanto hayas pasado a otro día o haya cambiado el día del diario; la línea bajo el campo nombra la nota diaria, resaltada cuando no es el día mostrado. Si sales de **Hoy** con texto en la línea o con una entrada que cambiaste, Plainva pregunta antes —una sola vez, como el diálogo de captura. Debajo está la **Nota diaria** con **Abrir** o **Crear**. En un panel estrecho las dos columnas quedan una debajo de la otra. Una sección sin contenido para el día lo dice en lugar de desaparecer.

La casilla delante de una tarea la marca como hecha; un clic en la tarea la abre, una casilla de verificación en su línea. Clic derecho —o Mayús+F10 sobre una fila— abre el menú de la fila: en una tarea **Abrir**, **Hechas**, **Cambiar vencimiento**, **Establecer prioridad** y, en una casilla de verificación, **Establecer estado** (mover a la base de datos, la repetición y bloquear tiempo los ofrece la vista de tareas); en una nota editada **Abrir**, **Abrir en nueva pestaña**, **Abrir en panel dividido (derecha)** y **Eliminar**; en una entrada de diario el mismo menú que en el diario. Una cita abre el calendario en su día con su vista previa. Con una cuenta de calendario, **+** junto a **Citas** (**Nuevo evento**) abre el calendario con una cita nueva ese día a las 09:00, que guardas allí.

## Cómo se guarda una entrada

```markdown
## Journal

- 09:12 Llamé al taller #cliente
- [ ] 10:30 Pedir el recambio
- 14:05 El router está en el sótano
  La llave la tiene la señora Berger.
```

- Las entradas se añaden al final de la sección, así que el archivo se lee de forma cronológica; la vista muestra la más nueva arriba.
- El encabezado es **Journal** de forma predeterminada y se puede cambiar por vault en **Configuración → Vault → Notas diarias y diario** (**Encabezado del diario**; en el teléfono en **Ajustes → Notas diarias y diario**). Su nivel no importa. Si falta el encabezado, Plainva añade `## Journal` al final de la nota. Cambiar el ajuste no renombra los encabezados existentes.
- **El día termina a las** (en el mismo lugar de los ajustes) mueve el borde del día más tarde: con **04:00**, todo lo que escribas entre medianoche y las cuatro sigue perteneciendo al día anterior — la entrada va a la nota diaria de ayer y conserva su hora real (`- 01:30 …`). El encabezado del día en el diario dice entonces **hasta las 04:00**. El límite se aplica a la nota diaria y al diario, **no** al calendario ni al vencimiento de las tareas: una cita a la 01:30 del miércoles sigue siendo del miércoles. El valor predeterminado es **Medianoche**; el ajuste pertenece a la bóveda y rige en todos los dispositivos.
- **Ánimo:** si el ajuste **Ánimo: propiedad de la nota diaria** (en el mismo lugar) lleva un nombre — por ejemplo `animo` —, el encabezado del día en el diario muestra cinco puntos y valoras el día con una pulsación. La nota diaria guarda entonces `animo: 4`; pulsar el valor actual lo borra. La misma propiedad puede ser una columna de tipo **Valoración** en una base de datos y ordenarse allí. Déjalo vacío y esta bóveda no valora días.
- **Nota de voz**: el icono del micrófono en el campo de captura graba. Mientras corre ves el tiempo transcurrido y tienes dos salidas: **Descartar** tira la toma, **Adjuntar** la escribe en la carpeta de adjuntos y la añade a la entrada. El nombre del archivo lleva la fecha y la hora (`Nota de voz 2026-09-22 1430.m4a`). Plainva pide acceso al micrófono en el **primer** toque, nunca al iniciar, y no graba nada mientras no empieces tú; la grabación se queda en tu bóveda y no va a ninguna parte. La toma es un archivo `.m4a` (AAC) siempre que el dispositivo pueda grabarlo — el formato que leen las apps de transcripción y de mensajería; donde el sistema no ofrece grabación AAC es un archivo `.webm`, que Plainva y Obsidian reproducen igual.
- **Lugar:** desactivado por defecto. Activa **Permitir añadir un lugar a las entradas del diario** (**Ajustes → Editor y notas → Diario**) y el campo de captura gana un segundo botón; una pulsación añade tus coordenadas a la entrada en su propia línea: `📍 52.5200, 13.4050`. Cuatro decimales son unos once metros: bastan para el edificio, no para la habitación. Puedes escribir el nombre del lugar tú mismo o borrar la línea; Plainva no se lo pregunta a ningún servicio en línea. **No se registra nada en silencio**: sin historial, sin mapa, sin seguimiento en segundo plano, solo esa posición en el momento en que pulsas. El sistema pide permiso en la primera pulsación. En el teléfono el botón siempre está; en un ordenador solo donde el sistema operativo le da una posición a la aplicación.
- Plainva también lee `- 14:05:30 Texto` (con segundos) y entradas con casilla, y continúa la lista tal como la escribe tu nota (`-`, `*` o `+`, con o sin líneas en blanco entre las entradas). Las líneas existentes nunca se reformatean.
- Un cambio que no se puede colocar de forma segura — por ejemplo porque un bloque de código de la sección nunca se cerró — se rechaza con un mensaje, y el campo conserva tu texto.

El formato exacto está en la [Referencia del formato de archivo](File_Format_Reference.md).

## Dos dispositivos al mismo tiempo

Si dos dispositivos añaden entradas a la misma nota diaria antes de haberse sincronizado, eso **no es un conflicto**: Plainva une las entradas por hora, y se conserva cada línea de ambos dispositivos. Esto también vale cuando ambos dispositivos crearon la nota del día de forma independiente. Cualquier otro cambio simultáneo en la nota se trata con el mismo cuidado que antes (ver [Compatibilidad de sincronización](Sync_Compatibility.md)).

## Captura rápida global (escritorio, opcional)

En **Configuración → Inicio y comportamiento → Captura rápida global** puedes activar **Capturar desde cualquier lugar con un atajo de todo el sistema**. El atajo — de forma predeterminada `Ctrl+Alt+J` (`Cmd+Option+J` en macOS) — abre entonces una pequeña ventana con el campo de entrada, incluso mientras otra aplicación está delante, siempre que Plainva esté en ejecución (también en la bandeja del sistema). `Enter` escribe la entrada en la nota diaria de hoy del vault que está abierto en Plainva y cierra la ventana; `Esc` descarta.

- **Cambiar** graba un atajo nuevo: pulsa la combinación que quieras, con `Ctrl`, `Alt` o la tecla Windows/Comando. **Restablecer el predeterminado** trae de vuelta el predeterminado.
- Si otra aplicación ya usa el atajo, o el sistema no lo acepta, Plainva lo indica bajo el interruptor en lugar de dejar un atajo que no hace nada.
- Bajo **Wayland** (Linux), el sistema no da a las aplicaciones ningún atajo de todo el sistema; Plainva lo indica y no registra nada. La entrada de la bandeja del sistema y `Ctrl+Shift+J` llevan al mismo campo.
- El atajo pertenece al dispositivo y no forma parte del perfil de configuración.
