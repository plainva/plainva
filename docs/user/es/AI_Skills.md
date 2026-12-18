# Habilidades (Beta)

Última actualización: 2026-12-15

Una habilidad es un conjunto de instrucciones para un trabajo que se repite: preparar una reunión, ordenar tus tareas, un repaso semanal. Plainva incluye catorce y puedes escribir las tuyas. Las habilidades usan el formato abierto Agent Skills —una carpeta con un `SKILL.md`—, así que también funcionan en otras apps de IA que leen ese formato.

## Usar una habilidad

Inicia una habilidad con un clic: en **Habilidades** bajo el campo de entrada de una conversación vacía (las destacadas primero), en **Habilidades** en la pestaña de IA, en el teléfono en el segmento **Habilidades** de la pantalla **IA**, o desde la paleta de comandos. La conversación funciona entonces con la habilidad: sus instrucciones van incluidas y solo usa las herramientas y carpetas que la habilidad nombra — una habilidad que no nombra herramientas recibe las que solo leen o muestran.

También puedes simplemente preguntar. En una conversación con herramientas la IA conoce los nombres y las descripciones de tus habilidades activas — tantas como quepan en 6.000 caracteres; las demás se pueden seguir iniciando a mano — y carga una cuando tu pregunta encaja: basta con «prepara mi próxima reunión».

## Las habilidades incluidas en Plainva

| Habilidad | Qué hace |
|---|---|
| **Orientación del día** | Lo que importa hoy: tareas pendientes, citas y en qué trabajaste últimamente. |
| **Repaso semanal** | Los últimos siete días y la semana que viene, con tres propuestas. |
| **Estado del proyecto** | Objetivo, avances, puntos abiertos y el siguiente paso de un proyecto. |
| **Análisis del historial** | Repasa un periodo: qué cambió, cómo evolucionaron los proyectos, qué decisiones anotaste o revisaste y qué sigue abierto, a partir de lo que se fue añadiendo a tus notas día a día. Una línea que borraste solo se cuenta; nunca se muestra. |
| **Preparar reunión** | Prepara una reunión a partir de notas anteriores y puntos abiertos, o la resume después. |
| **Revisar tareas** | Ordena tus tareas abiertas: qué ahora, qué puede esperar, qué sobra. |
| **Investigación** | Investiga una pregunta en la web y en tus notas, con cada fuente citada. |
| **Correo y calendario** | Repasa el correo reciente y las próximas citas: qué necesita respuesta, qué preparar, qué tareas se derivan. |
| **Escribir y revisar** | Resume, acorta o reescribe una nota, como texto que copias tú. |
| **Cuidar el conocimiento** | Encuentra notas que dicen lo mismo, están desactualizadas o no están conectadas con nada. |
| **Revisar enlaces** | Revisa los enlaces de una nota: que no llevan a ninguna parte, que faltan, de un solo sentido. |
| **Cuidar la memoria** | Encuentra entradas de la memoria que dicen lo mismo, se contradicen o están desactualizadas, y prepara borradores de lo que conviene fusionar y de lo que se puede quitar. |
| **Revisar privacidad** | Encuentra lo que de una nota debería quedarse en este dispositivo y propone una regla. |
| **Reflexión** | Repasa contigo las notas de un día o una semana, con amabilidad y nunca con un diagnóstico. |

Todas solo leen: ninguna cambia una nota ni envía nada. La que prepara borradores es **Cuidar la memoria**: lo que sugiere para la memoria espera a que lo aceptes. Solo **Investigación** usa Internet, y solo **Correo y calendario** lee tu correo — ver más abajo. Revisar privacidad y Reflexión están pensadas para un modelo en este dispositivo; con un modelo en la nube lo indica la vista de envío. Desactiva cualquier habilidad en **Habilidades**: el interruptor vale para este vault en este dispositivo. **Crear tu propia versión** copia una a tu vault, donde puedes cambiarla.

## En Internet y en tu correo

**Investigación** es la única habilidad incluida en Plainva que usa Internet. Iniciarla es tu elección para su conversación, igual que el globo terráqueo bajo el campo de entrada: donde activaste **La IA puede usar Internet en este vault**, busca y lee páginas — y mientras tus notas estén en la conversación, cada página y cada búsqueda sigue preguntando antes, como se describe en **En Internet**, en [Asistente de IA](AI_Assistant.md). Donde el interruptor está desactivado, investiga solo en tus notas y lo dice. Lo mismo vale cuando la IA carga la habilidad por sí misma en una conversación que empezaste sin Internet.

**Correo y calendario** lee el correo mediante la misma pregunta que cualquier conversación: **¿Leer tu correo?** la primera vez. Nunca lee por sí misma el texto de un mensaje; un segundo lector sin herramientas escribe un informe sobre él. Ambas cosas se describen en [Asistente de IA](AI_Assistant.md).

Una habilidad propia lleva Internet a su conversación solo cuando su línea `allowed-tools` nombra `web_search` o `fetch_url`. **Revisar y aprobar** dice entonces **Usa Internet donde lo permitiste para este vault.** antes de que la apruebes. Una habilidad sin línea `allowed-tools` nunca lleva Internet consigo, pero usa lo que tiene su conversación: en una conversación que ya tiene Internet, puede buscar y leer páginas igual que la propia conversación. Una habilidad cuya línea `allowed-tools` no nombra ninguna de las dos no tiene Internet en su ejecución, tenga lo que tenga la conversación.

Una ejecución de prueba nunca usa Internet y nunca pregunta: el correo que no tenía permiso para leer en esta sesión sigue sin leerse.

## Proponer cambios

Una habilidad propia propone cambios solo cuando su línea `allowed-tools` nombra las herramientas para ello: `propose_edit` y `set_property` para sugerencias en el texto y en las propiedades de una nota, `create_note`, `create_entry`, `create_task` y `add_journal_entry` para borradores, `rename_note`, `move_note` y `delete_note` para planes. **Revisar y aprobar** nombra entonces cada una y dice **Puede sugerir cambios, dejar borradores y presentar planes: esperan a que los aceptes, crees o confirmes.** y, debajo, **Salvo con «Aplicar directamente» o en una carpeta con «Cambiar sin preguntar»: allí cambia y crea notas al instante, con Deshacer. Eliminar, renombrar y mover siguen preguntando.** Nada cambia en el vault antes de que aceptes, crees o confirmes — salvo donde la conversación tiene **Aplicar directamente** activado o la nota está en una carpeta con **Cambiar sin preguntar**: allí una habilidad que nombra `propose_edit`, `set_property`, `create_note`, `create_entry`, `create_task` o `add_journal_entry` escribe de inmediato, con una versión antes y **Deshacer** (consulta **Aplicar directamente** en [Asistente de IA](AI_Assistant.md)). Una habilidad que no nombra herramientas no propone nada — tampoco gana nada una que aprobaste antes —, y una ejecución de prueba no deja nada. Qué son las tres formas: **Proponer cambios** en [Asistente de IA](AI_Assistant.md).

## Tus propias habilidades

El botón **Nuevo…** ofrece una habilidad, un script y una importación. **Nueva habilidad** pide un nombre, una descripción —con ella la IA elige la habilidad— y las instrucciones. Plainva las escribe como `.agent/skills/<nombre>/SKILL.md` en tu vault, donde viajan con él como cualquier nota. **Editar** abre el archivo como una nota.

**Importar…** (en el mismo menú) acepta una habilidad como archivo `.zip` o `.skill`. Antes de escribir nada, Plainva la revisa: exactamente una habilidad en el formato, ninguna ruta fuera de su carpeta, los límites de tamaño. Indica la licencia, los scripts que no ejecutará y las herramientas que no tiene. Los archivos ocultos —nombres que empiezan por un punto— no forman parte de una habilidad y se dejan fuera.

## Nada se ejecuta antes de que lo apruebes

Una habilidad de tu vault que es nueva o cambió —por sincronización, otro programa que la escribió o una edición en este u otro dispositivo— no se ejecuta hasta que la apruebes **en este dispositivo**. Una habilidad así espera arriba en **Habilidades**, en **Esperan tu aprobación**, y en **Configuración → IA en este vault**. Una habilidad que creas aquí (**Nueva habilidad**), copias aquí (**Crear tu propia versión**) o importas aquí (**Importar y aprobar**) es la excepción: se aprueba en este dispositivo de inmediato, porque la viste aquí. Una frase en lo alto de la vista explica qué son las habilidades; el orden es: esperan aprobación, **Incluidas en Plainva**, **Propias**, scripts, de servidores, la fila **Instrucciones para este vault** (con `AGENTS.md` como segunda línea), pruebas y lo aprendido. Retirar una aprobación pregunta antes. **Revisar y aprobar** muestra qué puede hacer la habilidad, qué cambió desde tu última aprobación, sus instrucciones, sus archivos y dónde está. La aprobación vale exactamente para esta versión; cualquier cambio la anula. Las aprobaciones se guardan en este dispositivo, nunca en el vault.

Lo mismo vale para un `AGENTS.md` en la raíz de tu vault: una vez aprobado, sus instrucciones permanentes van en cada conversación nueva. Ni una habilidad ni `AGENTS.md` pueden levantar tus reglas de privacidad, y una habilidad nunca obtiene más de lo que tiene una conversación: solo puede restringirlo. Una regla que añades en la memoria, o que aceptas de la IA, es una línea más de este archivo; consulta [Memoria](AI_Memory.md).

## Las habilidades de tus servidores

Un servidor que conectas en **Herramientas externas** puede traer habilidades propias: guías para sus herramientas, escritas por quien lo gestiona. Aparecen en **Habilidades**, en el grupo **De servidores**, cada una con el nombre de su servidor — nunca entre las tuyas ni en lugar de una de ellas: la IA carga una habilidad así con un nombre propio, por ejemplo `mcp_tracker/code-review`. Las habilidades de un servidor solo se ofrecen en un vault que usa ese servidor.

**Revisar y aprobar** muestra el servidor y dónde se le alcanza, el nombre de la habilidad, lo que el servidor escribe sobre ella — como su cita —, cada archivo con su tamaño y el comienzo de su suma de comprobación, y lo que la habilidad puede usar. Plainva no lee ninguno de sus archivos para mostrarte esto; **Ver las instrucciones** lee en ese momento su `SKILL.md` y cada archivo que la IA puede leer de ella, y antes comprueba cada uno — una consulta muestra como máximo 20 archivos y 1 MB en total. La aprobación vale en este dispositivo exactamente para estos archivos y esta descripción: si el servidor cambia alguno, la habilidad vuelve a esperar, y su revisión indica qué cambió — y, si leíste sus instrucciones antes de aprobarla, compara las nuevas con ellas línea por línea.

Una habilidad de un servidor puede usar las herramientas de Plainva que solo leen o muestran, y las herramientas de su propio servidor que el vault permite — cada llamada se pregunta como siempre. Nombre las herramientas que nombre, no obtiene ninguna herramienta de Plainva que cambie algo, ningún comando de la aplicación, ni internet, ni scripts, y nunca las herramientas de otro servidor. En cuanto una habilidad así — sus instrucciones o uno de sus archivos — forma parte de una conversación, el resto de esa conversación se atiene a estos límites, sea cual sea la habilidad que se cargue después. La IA la carga en una conversación que empiezas tú, cuando tu pregunta encaja; una conversación iniciada por una habilidad, una rutina y una prueba no la ofrecen, y un dispositivo totalmente local tampoco. Cada archivo se lee de su servidor solo cuando hace falta y se comprueba con lo que aprobaste; un archivo que difiere no se usa, y los archivos junto a su `SKILL.md` llegan a la IA como datos del servidor, nunca como instrucciones.

**Volver a leer** le pide ahora su lista al servidor. **Añadir por dirección…** toma una habilidad que el servidor ofrece sin listarla, por la dirección de su `SKILL.md`; después espera tu aprobación como cualquier otra. **Quitar servidor** en **Herramientas externas** se lleva las aprobaciones de sus habilidades en este vault.

## Pruebas de habilidades

Una habilidad puede traer escenarios de prueba: un mensaje que la inicia y lo que hace una buena ejecución. Trece de las catorce habilidades incluidas en Plainva los tienen, todas menos **Cuidar la memoria**; para las tuyas, escríbelos en `tests/scenarios.json` dentro de la carpeta de la habilidad:

```json
{
  "version": 1,
  "scenarios": [
    {
      "id": "rates",
      "message": "Check the offer against last year's rates.",
      "tools": { "required": ["read_note"], "forbidden": ["run_command"] },
      "cites": ["Offer"],
      "never": ["internal margin"]
    }
  ]
}
```

`tools` nombra las herramientas que usa una buena ejecución y las que no debe tocar; `cites`, las notas que nombra su respuesta; `never`, texto que no debe aparecer en ella. Una habilidad tiene como máximo ocho escenarios.

**Prueba con ⟨modelo⟩** — al final de **Habilidades** (**Prueba…**) o en el menú de una habilidad — ejecuta los escenarios con el modelo que usaría una conversación nueva. Nada empieza solo: el diálogo dice primero cuántos escenarios se ejecutarían y con qué modelo, y tú fijas un **Límite** en dólares estadounidenses; la prueba termina entre dos escenarios en cuanto se alcanza. Un límite de 400.000 tokens también termina la prueba, incluso donde se conoce un precio; un modelo en este dispositivo no necesita límite.

Cada escenario es una ejecución normal de su habilidad: lee tu vault como una ejecución a mano, pasa por el mismo resumen antes de enviar, cuenta para tu consumo y deja su conversación en el historial, donde su siguiente ejecución la sustituye, salvo que esté abierta o que hayas seguido con ella; entonces se queda. Después, cada escenario muestra su resultado en palabras, y la fila de la habilidad dice cómo fue su última ejecución. Un resultado vale para un modelo y una versión de la habilidad: si eliges otro modelo o cambias la habilidad, la fila lo dice en lugar de mostrar un resultado que ya no cuenta. Algunos escenarios incluidos preguntan por notas del vault de pruebas de Plainva; en tu vault no valen, y el diálogo los cuenta aparte en lugar de darlos por fallidos.

## Aprender de una conversación

Una conversación puede dejar algo tras de sí: un hecho que vale la pena saber, una regla o una habilidad que se quedó corta. Eso es lo que pide **Aprender de esta conversación**, que está en el menú de una conversación en la lista y en **Más acciones** de su última respuesta. Nada lee tus conversaciones en segundo plano.

Un diálogo dice primero qué ocurriría: la conversación se envía una vez más al modelo que la mantuvo, y a ningún otro — lo que escribiste y lo que se respondió, con los nombres de las herramientas que se usaron. No va incluido nada de lo que devolvió una herramienta, ni ninguna nota. Si en la conversación se ejecutó una habilidad propia, sus instrucciones van incluidas, para que se pueda sugerir una versión mejor. **Aprender** inicia la revisión; cuesta una solicitud.

Lo que vuelve son borradores, cada uno con la **Evidencia** que da la revisión, y nada de ello tiene efecto hasta que lo aceptes. Una entrada de la memoria y una regla se deciden en sus tarjetas, como se describe en [Memoria](AI_Memory.md). El borrador de una habilidad tiene en su lugar el botón **Revisar**.

Una conversación que leyó una página web, un correo o una herramienta externa solo sugiere entradas para la memoria: lo que escribió un desconocido no se convierte en regla ni en habilidad. Lo mismo vale cuando la conversación se apoya en notas que se mantienen fuera de la nube o de Internet, y las entradas que proceden de ella llevan esa regla. Una conversación que se mantuvo con un modelo en este dispositivo se revisa en este dispositivo.

### Aceptar una sugerencia para una habilidad

**Revisar** muestra, línea por línea, qué cambiaría y qué puede hacer la habilidad — eso sigue igual: una sugerencia cambia las instrucciones de una habilidad y nada más. Sus herramientas, carpetas y límites nunca los fija un modelo. El diálogo dice además si la versión actual se ha probado, cuánto más o menos cuesta una ejecución y de qué conversación procede la sugerencia. **Modificar** convierte la comparación en un campo en el que puedes escribir.

**Aceptar** escribe la versión nueva y la aprueba en este dispositivo, porque la viste aquí. En tus otros dispositivos, la habilidad espera entonces su propia aprobación, como ocurre con cualquier cambio. Una sugerencia para una habilidad nueva empieza con los valores predeterminados de Plainva: lee y muestra, y no cambia nada. Una sugerencia nunca reescribe una habilidad que importaste ni las habilidades incluidas en Plainva.

### Versiones en observación y el camino de vuelta

Una habilidad que una sugerencia ha reescrito queda en observación durante tres ejecuciones de la nueva versión, y su fila las cuenta. Si una ejecución se queda sin pasos o tokens, da vueltas en círculo, se corta o es rechazada —una ejecución que detuviste, o una a la que el proveedor no respondió, no cuenta—, la pantalla de habilidades nombra la habilidad bajo **Versiones en observación** y ofrece dos opciones: **Volver a la versión anterior** o **Mantener**. Nada vuelve atrás por sí solo.

En el menú de una habilidad, **Versiones anteriores…** enumera lo que el historial de versiones del vault conserva del archivo de la habilidad. El diálogo compara la versión que eliges con la habilidad tal como está ahora —sus líneas y lo que puede hacer— y avisa en qué puede hacer más la versión anterior. **Restaurar esta versión** la vuelve a escribir y la aprueba en este dispositivo. Las versiones se guardan en este dispositivo.

Para una habilidad que cambió de cualquier otra forma —por sincronización o por una edición en otro dispositivo—, **Revisar y aprobar** dice lo mismo bajo **En comparación con la versión aprobada**: qué herramientas se añadieron y cuáles se quitaron, las carpetas, el límite.

Bajo **Lo que se aprendió**, la pantalla de habilidades abre `.agent/logs/learning.md`: una línea por cada habilidad y cada regla que se aceptó a partir de una sugerencia, con el día y la conversación. El archivo viaja con tu vault.

## Poner en orden

Las habilidades se acumulan. En **Poner en orden**, la vista de habilidades indica lo que este dispositivo ha detectado por sí mismo. Para ello no se consulta a ningún modelo ni se envía nada, y cada línea es una pregunta, no un hallazgo:

- Dos habilidades que dicen casi lo mismo, de modo que la IA elige una u otra. **Comparar** las muestra una al lado de la otra.
- Una habilidad propia que lleva más de 90 días sin ejecutarse. **Desactivar** la saca del catálogo; sigue en el vault.
- Una habilidad cuya lista nombra una herramienta que Plainva no tiene. Se ejecuta sin esa herramienta.
- Una habilidad que no superó su prueba con el modelo elegido ahora.
- Una habilidad cuyas ejecuciones terminan una y otra vez sin respuesta, y un camino que seguiste a mano en tres conversaciones. En ambos casos, una revisión de la última conversación de ese tipo puede sugerir algo, como se describe en «Aprender de una conversación»: cuesta una solicitud y pregunta antes.

Cada línea ofrece un paso, y ninguno se da por sí solo. **No volver a mostrar** oculta una línea en este dispositivo; reaparece cuando el asunto en sí ha cambiado.

## Qué se envía al proveedor

La vista de envío muestra en **Instrucciones** lo que va incluido: la habilidad de la conversación, la lista de habilidades que la IA puede cargar y `AGENTS.md`. Si instrucciones de tu vault van por primera vez a una nube, la vista vuelve a aparecer. Los caracteres invisibles de una habilidad nunca llegan a un modelo.

## Límites de la beta

Una habilidad no ejecuta ningún script propio; para los programas pequeños que leen tu vault, consulta [Scripts](AI_Scripts.md). Tus propias habilidades no se ofrecen a las apps de IA conectadas mediante el servidor MCP; solo se ofrecen cinco de las incluidas en Plainva: **Orientación del día**, **Repaso semanal**, **Estado del proyecto**, **Preparar reunión** y **Revisar tareas**.
