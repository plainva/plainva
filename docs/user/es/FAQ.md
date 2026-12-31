# FAQ y solución de problemas

Última actualización: 2026-12-30

Respuestas a las preguntas más frecuentes — desde la compatibilidad con Obsidian hasta los archivos en conflicto y las copias de seguridad.

## Fundamentos

### ¿Dónde viven mis datos?

Exclusivamente contigo: un vault es una carpeta normal de archivos Markdown en tu equipo. Plainva no gestiona ningún servidor propio y no guarda copias en ningún sitio. Si sincronizas, va directamente entre tu equipo y *tu* almacenamiento (tu Nextcloud, tu OneDrive, tu bucket…). Las credenciales viven en el llavero del sistema operativo.

### ¿Puedo usar Plainva y Obsidian en paralelo?

Sí — es una promesa central, con una salvedad honesta. Plainva escribe Markdown puro con frontmatter estándar; todo lo específico de Plainva se agrupa bajo claves `plainva:` (en notas y archivos `.base`), que Obsidian simplemente ignora al abrir los archivos. Obsidian muestra la clave `plainva` como un objeto no editable en sus propiedades — eso es inofensivo. Las vistas exclusivas de Plainva como Tablero o Calendario aparecen en Obsidian como una tabla normal.

La salvedad: **abrir siempre es seguro, editar no siempre.** Un vault de Obsidian existente se puede abrir y editar en Plainva sin riesgo — nada se migra ni se reformatea. Pero en cuanto un vault usa funciones de Plainva (extensiones de base de datos como tableros, relaciones o columnas inversas, archivos `index.md` gestionados), editar esos archivos concretos en Obsidian puede romper la funcionalidad de Plainva, porque Obsidian no conoce las extensiones `plainva:`. Las notas sin extensiones de Plainva se pueden editar en cualquier lugar y en cualquier momento. La primera vez que usas una de estas extensiones, un diálogo recordatorio (**Extensión de Plainva**) lo señala; se puede desactivar en **Configuración → App → Inicio y comportamiento**.

### ¿Plainva modifica mi vault existente?

No sin preguntar. Los archivos existentes solo se tocan cuando inicias una acción explícitamente (p. ej. la [conversión OKF](OKF.md) — con vista previa y copias de seguridad). Solo los archivos recién creados reciben automáticamente el pequeño encabezado frontmatter OKF.

## Archivos y edición

### He eliminado algo — ¿ha desaparecido?

No, por partida doble: antes de cada eliminación, Plainva guarda el archivo como un snapshot — clic derecho en el nombre del vault → **Restaurar archivos eliminados…** lo recupera dentro de la app. Además, los archivos y carpetas eliminados van a la papelera del sistema operativo (para carpetas enteras, la papelera es la vía principal de recuperación). Detalles: [Copias de seguridad e historial de versiones](Backups_and_Versioning.md).

### ¿Hay versiones más antiguas de mis notas?

Sí: Plainva crea automáticamente versiones de archivo mientras editas. Clic derecho en un archivo → **Historial de versiones…** muestra todos los snapshots con una vista de comparación y **Restaurar**. Además, Plainva respalda todo el vault diariamente como un ZIP fuera de la carpeta del vault. Detalles: [Copias de seguridad e historial de versiones](Backups_and_Versioning.md).

### ¿Por qué mi index.md es de solo lectura?

Lo generó Plainva y se mantiene actualizado automáticamente (reconocible por el banner "Este index.md lo gestiona Plainva…"). **Editar de todos modos** lo pasa de forma permanente a tu cuidado manual — dejará de actualizarse automáticamente. Detalles: [OKF](OKF.md).

### ¿Qué pasa al renombrar una propiedad en una base de datos?

El nuevo nombre se escribe en el frontmatter de **todas las notas coincidentes** (tras confirmación, con indicador de progreso). El mismo principio se aplica al eliminar: la casilla **Quitarla también del frontmatter de las notas** limpia igualmente las notas de origen. Ambas acciones actúan sobre tus archivos — exactamente para eso están.

### ¿Puedo deshacer la conversión OKF?

Antes de cualquier cambio, el asistente respalda el archivo en `.plainva/backups/okf-conversion-<marca-de-tiempo>/`. El informe final indica la carpeta exacta; desde ahí puedes copiar archivos individuales de vuelta. Usa también **Vista previa (sin cambios)** antes de convertir.

### Una nota creada a partir de una plantilla falta en la vista Tareas

Una nota que hayas creado a partir de una plantilla hasta la versión 0.8.5 — también una nota diaria — puede haber heredado un ajuste de su plantilla que oculta sus tareas. Busca en el vault `"tasks: false"` — **con** las comillas, o también encontrarás notas en las que ambas palabras aparecen juntas solo por casualidad. En los resultados, la línea está en el frontmatter bajo un bloque `plainva:`; elimina ahí `tasks: false` (y `templateFor:`, si está presente) y la nota vuelve a aparecer. Deja la línea en las propias plantillas; ahí es donde debe estar. Las notas recién creadas a partir de una plantilla ya no lo heredan. La vista de tareas ahora encuentra esas notas por ti: un aviso sobre las tareas las enumera, y **Quitar claves…** quita ambas claves de las que marques.

## Sincronización

### Una nota desapareció después de moverla o renombrarla

Con la sincronización por WebDAV o S3, Plainva 0.8.3 eliminaba una nota sincronizada que movías o renombrabas dentro de la app: el primer ciclo de sincronización posterior interpretaba la nota en su nuevo lugar como eliminada en el servidor y la quitaba aquí, justo antes de enviar el movimiento. Con Google Drive, Dropbox y OneDrive ocurría solo de vez en cuando. En 0.8.3, el ciclo siguiente también la borraba en el servidor. Plainva 0.8.4 lo corrige en el escritorio y en el teléfono.

**Actualiza todos los dispositivos que trabajan con el mismo vault.** Un dispositivo que sigue en 0.8.3 continúa eliminando las notas sincronizadas que se mueven o renombran en él, y replica las eliminaciones sin preguntar.

Si te ocurrió, la nota sigue existiendo en hasta tres lugares:

- **El snapshot dentro del vault.** Antes de quitar un archivo, Plainva lo guarda como `.plainva/backups/<carpeta>/<nombre>.md.<marca de tiempo>.bak`, donde `<carpeta>` es la carpeta a la que moviste la nota. En el escritorio, clic derecho en el nombre del vault → **Restaurar archivos eliminados…**; en el teléfono, **Ajustes** → **Copias de seguridad y versionado** → **Restaurar archivos eliminados**. La lista muestra la nota con su nueva ruta y **Restaurar** la devuelve allí. El archivo `.bak` es texto plano, así que también puedes abrirlo con cualquier gestor de archivos o editor de texto.
- **La papelera del sistema** (escritorio): el propio archivo fue a la papelera de tu sistema operativo.
- **La papelera de tu servidor**, si la nota también se borró allí (en Nextcloud, por ejemplo, en los archivos eliminados).

Si con 0.8.3 moviste o renombraste otras notas sincronizadas, vale la pena buscarlas también en estos lugares.

### ¿Qué es un archivo .CONFLICT?

Si el mismo archivo se cambió aquí y en otro dispositivo al mismo tiempo, Plainva primero intenta combinar automáticamente ambas versiones. Si eso no es posible, **tu** versión se guarda de forma segura como un archivo `.CONFLICT` junto al original — nunca se pierde nada. Los archivos en conflicto están marcados en el árbol de archivos; con clic derecho eliges **Conservar esta versión** (la versión en conflicto sustituye al original) o **Descartar conflicto**.

Para resolverlo, **Comparar versiones** (clic derecho en el archivo de conflicto, el aviso en la nota o el diálogo de error de sincronización) muestra ambas versiones lado a lado —la nota a la izquierda, la copia a la derecha— con las salidas **adoptar**, **conservar ambas**, **descartar copia** y **más tarde**; en el escritorio el lado derecho también se puede fusionar línea a línea. Cada salida que descarta algo pregunta antes.

### Mi inicio de sesión de Google caduca constantemente

Con la configuración "Bring Your Own", tu proyecto de Google permanece en modo de prueba; Google entonces termina la sesión a los 7 días. Plainva renueva los tokens automáticamente en segundo plano, pero una vez caducados, usa **Volver a conectar** en la página de la cuenta bajo **Cuentas en la nube**. Detalles: [Google Drive (BYO)](Google_Drive_BYO_Guide.md).

### Mi vault vive en una carpeta de OneDrive/Dropbox/iCloud y Plainva se comporta de forma extraña

Configura la carpeta del vault como "mantener siempre en este dispositivo" / "disponible sin conexión" en el cliente de sincronización del proveedor. Los archivos marcador de posición solo en línea (Files On-Demand, "solo en línea") interfieren con la indexación y la sincronización. Detalles: [Compatibilidad de sincronización](Sync_Compatibility.md).

### Estoy sin conexión — ¿qué pasa con mis cambios?

Se guardan localmente como de costumbre y se acumulan en una cola; en cuanto vuelve la conexión, Plainva los transfiere automáticamente. La barra de estado muestra **En línea**/**Sin conexión**.

### La barra de estado dice Sin conexión aunque tengo internet

Entonces la propia conexión de sincronización está rota — a menudo porque el inicio de sesión ha caducado o las credenciales han cambiado (p. ej. con Google Drive). Haz clic en **Sin conexión** en la barra de estado o en el triángulo de advertencia junto al nombre del vault: el diálogo muestra el mensaje de error exacto, y **Abrir configuración de sincronización** te lleva a la configuración de sincronización; la página de la cuenta bajo **Cuentas en la nube** muestra su estado y ofrece **Iniciar sesión** o **Volver a conectar** directamente en su cabecera. Cada clic también dispara de inmediato un nuevo intento de sincronización.

### ¿Por qué falta el proveedor X (Proton, Tuta, iCloud Drive …)?

Plainva conecta con cualquier proveedor que ofrezca una interfaz abierta (IMAP, CalDAV, WebDAV, S3 o una API documentada). Algunos servicios simplemente no ofrecen acceso para otras apps — eso no es una decisión de Plainva: **Proton Mail** está cifrado de extremo a extremo y solo habla IMAP a través del Proton Mail Bridge local de pago (hay un ajuste preconfigurado para ello); Proton Calendar y Proton Drive no tienen ninguna interfaz utilizable. **Tuta** no ofrece deliberadamente ni IMAP ni CalDAV. **iCloud Drive** no tiene interfaz para apps de terceros (iCloud **Mail** y **Calendario**, en cambio, sí funcionan a través de la ficha de Apple). **Baidu Netdisk/TeraBox** y **NAVER MYBOX** cerraron o desactivaron sus interfaces para desarrolladores independientes. Si echas en falta un proveedor con interfaz abierta, cuéntanoslo en GitHub.

## Aplicación

### ¿Qué hace F5, y dónde está el menú contextual del navegador?

Plainva es una aplicación de escritorio, no una página web. Por eso `F5` (y Ctrl+R) no recarga la ventana — eso descartaría tus pestañas abiertas y los cambios sin guardar. En su lugar, la tecla **vuelve a leer el vault**: Plainva concilia el índice con la carpeta y, en vaults en línea, también obtiene los archivos de la nube. El menú contextual integrado de la WebView permanece oculto; hacer clic derecho sobre texto seleccionado sigue ofreciendo **Copiar**, y el árbol de archivos, las pestañas y las tablas conservan sus propios menús contextuales.

### ¿Por qué no veo de inmediato los archivos creados externamente?

Normalmente Plainva se da cuenta por sí solo cuando otro programa cambia algo en la carpeta de tu vault. Cuando eso falla — por ejemplo en unidades de red, en carpetas de la nube o cuando el archivo llegó desde otro ordenador — usa **Volver a leer el vault**:

* `F5`, o la flecha circular en el encabezado del árbol de archivos,
* **Volver a leer esta carpeta** en el menú contextual de una carpeta (más rápido en vaults muy grandes),
* el comando **Volver a leer el vault** en la paleta de comandos (`Ctrl/Cmd+P`).

Plainva muestra entonces un breve informe: cuántos archivos eran nuevos, se modificaron o se eliminaron — y **qué entradas se omitieron**. Una carpeta omitida es el motivo más frecuente por el que un archivo nunca "llega": Plainva no pudo leerla (faltan permisos, unidad de red desconectada) o se enlaza a sí misma en un bucle. En vaults en línea, el informe también indica que se solicitó una sincronización completa con la nube.

Además, Plainva concilia automáticamente cada vez que vuelves a la ventana desde otro programa (como máximo cada 30 segundos; la nube como máximo cada 5 minutos). Si un archivo sigue invisible aun así, usa **Reconstruir el índice por completo** en Configuración → Vault → Mantenimiento.

### A la búsqueda, las etiquetas o las bases de datos les falta parte de mi vault

Al leer el vault, Plainva sigue los enlaces como lo hace el sistema: un enlace a una carpeta se lee como esa carpeta y un enlace a un archivo como ese archivo, en el escritorio y en una carpeta que hayas elegido en el iPhone. Lo que no puede leer lo deja fuera y lo nombra: un enlace a un lugar que no existe en este dispositivo (por ejemplo, una carpeta que solo existe en otro ordenador y llegó aquí como enlace) o una carpeta sin acceso. Un aviso los nombra una vez —**queda fuera del índice de búsqueda**— y el resto del vault se indexa como siempre. Nada de lo que hay bajo una entrada así se trata como eliminado, ni por el índice ni por la sincronización de un espacio de trabajo cifrado.

Si el índice no se puede actualizar en absoluto, el aviso dice por qué (**No se pudo actualizar el índice de búsqueda: …**); el vault sigue abierto con lo que el índice ya contiene y, la próxima vez que se lea el vault, Plainva lo vuelve a intentar. En el teléfono también se nombra un índice de búsqueda que no se puede abrir: la búsqueda, las etiquetas, las bases de datos, la sincronización y el calendario quedan desactivados hasta que Plainva pueda abrirlo. Mientras tanto puedes leer, escribir y crear notas, y llegan a la sincronización en el próximo inicio que abra el índice; en un vault que se sincroniza, eliminar, cambiar de nombre, mover y crear carpetas no están disponibles hasta entonces, y la franja de arriba lo indica.

Si la propia base de datos del índice está dañada, el vault no se abre; el inicio lo indica y ofrece **Reconstruir índice** (en el teléfono, en la franja superior). Plainva pregunta primero, después aparta el archivo dañado y crea el índice de nuevo. No se elimina ninguna nota, pero Plainva olvida en qué punto estaba la sincronización: donde una nota difiere entre este dispositivo y el servidor, la versión del servidor queda en la nota y la tuya al lado como copia de conflicto. Las notas eliminadas pueden volver, también las que eliminaste en otro dispositivo, mientras sigan aquí; una nota renombrada puede aparecer dos veces. Plainva restaura las cuentas de calendario y de tareas desde la sincronización de ajustes; las cuentas que falten allí tendrás que conectarlas de nuevo. Las tareas que habías decidido no importar pueden volver a aparecer como notas. El archivo dañado queda junto al nuevo, con `.broken-` y la fecha en el nombre: en la carpeta de datos de la app de Plainva o, si el índice está en la carpeta `.plainva` del vault, allí. Plainva conserva los dos más recientes, no los vuelve a abrir y los elimina cuando olvidas el vault en este dispositivo. Si solo está dañado el índice de texto completo, el vault se abre igualmente: la búsqueda lo dice en una frase y Plainva reconstruye solo ese índice la próxima vez que se abre el vault; tras la siguiente pasada, la búsqueda vuelve a encontrarlo todo. Si eso también falla, la búsqueda ofrece **Reconstruir índice**, salvo en un espacio de trabajo cifrado. Hasta que el índice se reconstruye, los cambios en las notas no llegan a él: enlaces, etiquetas, bases de datos y tareas se quedan como estaban. En un workspace cifrado Plainva no reconstruye la base de datos, porque contiene cambios que aún no han llegado a tus otros dispositivos; tampoco cuando no puede saber si el vault es uno. Una base de datos que solo bloquea otro programa, un disco lleno o la falta de permisos se indican con palabras, junto con lo que hay que hacer.

Elimina o repara la entrada que nombra el aviso y usa después **Volver a leer el vault** (en el teléfono: desliza una lista hacia abajo).

### He movido un archivo fuera de Plainva

Plainva lo sigue. El árbol de archivos muestra el archivo en su nuevo lugar, aunque lo hayas movido en el Finder, en el Explorador o en otro programa. Si la nota está abierta (o la abres en su lugar anterior, por ejemplo desde un marcador), Plainva la busca: si exactamente un archivo en otro lugar tiene el mismo contenido y la misma fecha de modificación, la pestaña lo sigue, un breve mensaje indica la nueva carpeta, y los marcadores, los lugares en el tablón y los comentarios de la nota se mudan con él. Los cambios sin guardar van con él al nuevo lugar. Si no está claro, por ejemplo porque el mismo contenido está en varios lugares, **¿Movido?** pregunta y eliges el archivo correcto. Si Plainva no encuentra ninguno, la pestaña sigue mostrando **Este archivo ya no existe**, y Plainva elimina por sí mismo la entrada obsoleta del índice. Si tenías cambios sin guardar, se conservan, y **Guardar aquí de nuevo** vuelve a crear el archivo en su lugar anterior, siempre que mientras tanto no haya otro archivo allí. Plainva nunca escribe allí por su cuenta. Si mientras tanto otro archivo ha tomado el nombre, la tarjeta dice **Ahora otro archivo tiene este nombre**, y **Abrir el otro archivo** lo abre; antes, Plainva guarda tus cambios como borrador. Si el archivo se eliminó en el propio Plainva, por ejemplo en otra ventana, dice **Este archivo se eliminó**. Mientras la búsqueda recorre todo el vault, lo indica **Todavía buscando en otras partes del vault…**.

Lo mismo vale para una pestaña abierta con una base de datos (`.base`) o una imagen, y en el teléfono para las pantallas de base de datos e imagen: siguen al archivo movido, preguntan **¿Movido?** o muestran **Este archivo ya no existe**. Un cambio en una base de datos cuyo archivo faltaba en ese momento va con él al nuevo lugar; si Plainva no encuentra el archivo, el cambio se conserva hasta que eliges **Guardar aquí de nuevo**. Las ediciones sin terminar de una imagen pasan a la pestaña del nuevo lugar y solo se escriben cuando eliges **Guardar**. Los PDF y otros archivos que Plainva entrega a la aplicación del sistema no tienen pestaña.

En el teléfono nada vigila la carpeta mientras trabajas. En su lugar, Plainva vuelve a leer el vault cada vez que **regresas a la app** (como máximo una vez por minuto) y cada vez que **deslizas hacia abajo** una lista, en todos los vaults, incluido el que está dentro de la app y que en iOS muestra la app Archivos. Allí una nota movida sigue a su archivo de la misma manera, también una que está abierta; si Plainva no la encuentra, aparece **No se encontró esta nota.**

Plainva omite los archivos del sistema: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `Icon` (iconos de carpeta), `.Spotlight-V100`, `.Trashes`, `.fseventsd`, `$RECYCLE.BIN`, `System Volume Information` (ambos en la raíz de una unidad en Windows) y los archivos AppleDouble que macOS coloca junto a cada archivo en unidades de red y memorias USB (`._Nota.md`). No aparecen en el árbol de archivos y no se suben ni se descargan. Una copia que una versión anterior ya subió permanece intacta en la nube. Una nota tuya cuyo nombre simplemente empieza por `._` sigue visible: Plainva reconoce los archivos AppleDouble por su contenido, no por su nombre.

### ¿Por qué no veo animaciones?

Plainva respeta el ajuste "reducir movimiento" de tu sistema. Si faltan las transiciones y los efectos (los botones, menús y resaltados no se mueven), las animaciones están desactivadas en tu sistema operativo. En **Windows**: Configuración → Accesibilidad → Efectos visuales → activa **Efectos de animación**. En **macOS**: Ajustes del Sistema → Accesibilidad → Pantalla → desactiva **Reducir movimiento**. Si quieres verlas igualmente en Plainva, pon **Animaciones** en **Activadas** en **Configuración → App → Apariencia** (en el teléfono **Configuración → Apariencia**); **Desactivadas** hace lo contrario y las quita solo en Plainva.

### ¿Cómo cambio el idioma?

**Configuración → App → Apariencia → Idioma**; en el teléfono, **Ajustes → Apariencia → Idioma**. Plainva habla diez idiomas: inglés, alemán, español, francés, italiano, japonés, neerlandés, polaco, portugués (Brasil) y chino simplificado.

### ¿Por qué Plainva muestra 2:05 PM en lugar de 14:05 (o al revés)?

Las horas siguen a tu dispositivo: si tu ordenador o teléfono usa el reloj de 24 horas, Plainva muestra 14:05 en todos los idiomas; con 12 horas, 2:05 p. m. Los nombres de días y meses y el orden de una fecha siguen el idioma de la app. Cambia el reloj en los ajustes de fecha y hora de tu sistema; Plainva lo aplica la próxima vez que vuelvas a la app; en Linux sigue la región de tu formato de hora (`LC_TIME`) y ve un cambio después de tu próximo inicio de sesión — no lee el interruptor de 24 horas del reloj del panel del escritorio. Lo que se escribe en tus notas (`HH:mm` en entradas del diario y fechas de vencimiento) sigue en formato de 24 horas.

### "Buscar actualizaciones" no encuentra nada

Mientras no haya releases públicas todavía, la búsqueda de actualizaciones informa: "Aún no hay actualizaciones públicas (releases) disponibles." Eso no es un error.

### "Plainva ha rechazado la actualización"

Antes de instalar nada, Plainva comprueba que la descarga esté firmada con la clave del proyecto Plainva y precisamente para la versión ofrecida. Si la comprobación falla, la actualización se rechaza: no se instala nada y tu versión sigue funcionando como está. Si el rechazo se repite, la descarga se modificó por el camino; infórmalo como issue.

### "No se pudo leer el llavero."

Plainva no pudo leer tus accesos guardados del llavero del sistema operativo. En esta situación, Plainva no escribe nada en tus **Accesos guardados** ni borra nada de ellos: todo se queda donde está. Tus notas siguen siendo legibles y editables. La sincronización, el calendario y el correo se detienen hasta que el llavero responda, y un workspace cifrado cuya clave está en el llavero no se abre. Desbloquea el llavero o inicia su servicio (estado: **Configuración → App → Acerca de y diagnóstico → Llavero del sistema**); en cuanto responda, Plainva continúa sin reiniciar. Un dispositivo que hasta ahora guardaba sus accesos en el llavero lo sigue necesitando: si el llavero deja de responder del todo, por ejemplo porque su servicio falta en esta sesión, por ahora no hay forma de continuar sin el llavero. Un dispositivo que funcionó sin llavero desde el principio no se ve afectado.

### ¿Hay funciones ocultas?

La Flota Estelar, por principio, no comenta rumores. Pero se dice que el logo de la barra de título responde a llamadas persistentes — y quien conozca después las palabras adecuadas verá Plainva bajo una luz completamente nueva. Algunos dicen: en cuatro.

### Una parte de la ventana dice «No se puede mostrar esta área»

Un área no se pudo dibujar: una pestaña, una sección de la barra lateral, una vista de base de datos, un correo, una página de ajustes, un diálogo o, en el teléfono, una pantalla o una hoja. Solo se reemplaza esa área; todo lo demás sigue funcionando y una nota abierta conserva su texto. **Recargar esta área** vuelve a dibujar el área. Si falla una segunda vez, el mensaje lo dice y se queda: cierra la pestaña (**Cerrar pestaña**) o, en el teléfono, pulsa **Atrás**, y reinicia Plainva si vuelve a ocurrir. El error queda registrado en **Acerca de y diagnóstico**; la exportación de diagnóstico de allí no contiene el contenido de las notas y ayuda en un informe de error.

### ¿Por qué cerrar un vault a veces tarda un momento?

Al cerrar, cambiar, recargar o quitar un vault, Plainva espera a que las notas terminen de guardarse y a que termine un paso de sincronización en curso, con un único plazo para todo el cierre. Si tarda más de 5 segundos, un aviso dice a qué espera Plainva. A los 30 segundos Plainva continúa y no se pierde nada: un guardado que aún no ha terminado termina en segundo plano y el texto también queda en el borrador; un paso de sincronización que no terminó se detiene, y la siguiente sincronización recupera lo que falte. Un vault que todavía se está abriendo cuando lo quitas se cierra y se quita en cuanto responde. Si vuelves a abrir el mismo vault mientras aún se está cerrando, Plainva lo indica y lo abre en cuanto se ha cerrado y ninguna de sus solicitudes sigue en curso en el proveedor, nunca dos veces a la vez. Si otro vault usa la misma carpeta de sincronización, su sincronización empieza solo cuando este vault se ha cerrado. Los pasos que detienen la sincronización, por ejemplo al configurar un espacio cifrado o al cambiar una contraseña, también esperan como máximo 30 segundos; después Plainva vuelve a abrir el vault y termina el paso allí. Si el vault se cierra o se vuelve a abrir entretanto, o no se puede volver a abrir, un paso en el espacio cifrado o en la carpeta de sincronización lo indica cuando no llegó a ejecutarse o no terminó; una contraseña nueva o un nuevo inicio de sesión no se detienen por ello. Si una sincronización lleva 15 minutos bloqueada, la línea de estado lo indica; Plainva la reinicia en cuanto termine el paso en curso, y reiniciar la app la termina de inmediato.

## Ver también

- [Configurar la sincronización](Sync_Setup.md) y [Compatibilidad de sincronización](Sync_Compatibility.md)
- [OKF](OKF.md) — conversión, index.md, campos de sistema
