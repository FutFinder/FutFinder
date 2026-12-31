# Moderación

Quién modera, qué puede hacer y desde dónde. Se trasladó desde Pendientes el 2026-12-02, cuando las dos secciones ya estaban cerradas.

## Quién modera, y la pantalla (2026-10-14)

- **La decisión (Vicente): modera él, y solo él.** Con 32 usuarios no hace falta más, y no reparte un poder que después cuesta quitar. Queda **una fila** en `public.moderadores`, puesta desde el panel porque la tabla no tiene políticas ni privilegios de cliente: la app ni lee el padrón ni puede nombrar a nadie.
- **La pantalla** (`src/screens/ModeracionScreen.js`) muestra las tres colas de `moderacion_cola()` y resuelve dos: retirar o mantener una sanción revisada, y reabrir un resultado en disputa. **Actualización del 2026-11-05:** desde la migración **164** (aplicada el 2026-10-19) hay una **cuarta cola, «Recintos esperando revisión»** (`recintos_esperando`), con un botón «Aprobar recinto» que llama a `moderacion_aprobar_recinto()` (misma puerta de `es_moderador()`, idempotente, no publica: publicar sigue siendo del dueño). Nació de un hueco real: `admin_solicitar_revision_complejo()` sólo marcaba `revision_pedida_at` y no avisaba a nadie; «los mojojo» llevaba 35 días esperando. **Rechazar un recinto sigue sin existir a propósito** (motivo, si se puede volver a pedir, qué ve el dueño: decisión de producto, igual que los reportes). Arnés `164_recinto_esperando_revision_test.sql`, no re-ejecutado el 2026-11-05. Detalle operativo en [Aprobar recintos](aprobar-recintos.md). Se llega por Configuración → Moderación, y **esa entrada sólo se dibuja para quien está en el padrón**.
- **Esconder la entrada es cosmética y el código lo dice.** `es_moderador()` decide en el servidor y las tres RPC lo comprueban por su cuenta; la pantalla nunca es la autoridad.
- **Los reportes se resuelven desde el 2026-11-18** (migración 194; ver la sección de abajo). Hasta entonces se mostraban sin botones.
- **«Vacía» y «no se pudo leer» se dibujan distinto.** En una pantalla de sanciones sin resolver, confundirlas es grave: la primera dice que no hay nada, la segunda ofrece reintentar.
- **Verificación, con la sesión real de Vicente:**
  - La entrada aparece en Configuración y la pantalla abre con las colas de producción (2 reportes, 0 revisiones, 0 disputas).
  - **Las filas accionables se vieron dibujadas** —con su expediente, su campo de nota y sus botones— fabricando la respuesta de `moderacion_cola()` con el arnés de `fetch`, de sólo lectura. Las dos colas estaban vacías en producción y no se iba a sembrar una sanción para mirarla.
  - **El camino de acción está probado de punta a punta sin escribir nada:** al confirmar «Retirar sanción» sobre una fila inventada, la pantalla mostró **«No se pudo — Esa revisión no existe»**, que es un texto que vive dentro de `resolver_revision_sancion`. Para llegar ahí la RPC se llamó, `es_moderador()` devolvió **true** (si no, habría sido un 42501, no un `ok:false`) y el cliente leyó `data.ok === false`. Lo único sin ejercitar es la rama de éxito, que necesita una sanción real.
  - **La puerta cierra por los cuatro lados:** con una cuenta fuera del padrón, `es_moderador()` da false y `moderacion_cola()`, `moderacion_reabrir_resultado()` y `moderacion_resolver_revision()` responden **42501**; y `public.moderadores` no se puede leer desde la app.

## Qué se hace con un reporte (migración 194, 2026-11-18)

Apple (guía 1.2) y Google Play exigen actuar sobre lo reportado: quitar el contenido y sacar a quien lo publica, en un plazo razonable. La **194** (aplicada el 2026-11-18) lo decide así:

- **Quién:** quien está en el padrón (`es_moderador()`), desde Ajustes → Moderación. `moderacion_resolver_reporte()` lo vuelve a comprobar (42501 si no).
- **Cuatro decisiones:** descartar (sin aviso), advertir (aviso, sin medida), quitar el contenido (borra la foto de club o de perfil reportada; en un club, escudo, portada y descripción; en un partido, descripción y portada; si se reportó a la persona, su foto, portada y bio) y suspender 7 o 30 días (el servidor acepta de 1 a 365). Los otros reportes pendientes sobre lo mismo se cierran con la misma decisión; queda quién decidió, qué y una nota interna (`moderado_por`, `decision`, `nota_moderacion`).
- **La suspensión de moderación** (`moderacion_suspensiones`) impide CREAR contenido —mensajes, partidos, clubes, fotos, solicitudes de amistad, desafíos abiertos, calificaciones— con un mensaje que dice hasta cuándo. Reportar sigue permitido. Es distinta de la de TrueScore (`profiles.estado`), que sólo impide inscribirse.
- **Fotos de perfil** (migración 252, aplicada en producción el 2026-12-26): la suspensión tampoco deja poner foto o portada nueva ni pisar un archivo del bucket `avatars`; quitarlas sí.
- **Apelación:** por correo a futfindercl@gmail.com, que es lo que dice el mensaje de la suspensión y lo que ya decían los términos. No hay apelación dentro de la app.
- **Plazo:** 24 horas, en [Revisión diaria](revision-diaria.md).
- **Mensajes y trofeos (283, aplicada en producción el 2026-12-31):** `reportar_contenido()` acepta `mensaje` (sólo de un chat en que estás; guarda una copia en `evidencia`) y `trofeo`. Se reportan con la bandera de cada mensaje ajeno y de cada trofeo.
- **Quién responde (283):** `_responsable_de_contenido()` lo decide al reportar y otra vez al quitar; el aviso va a esa persona. Quien es parte de un reporte o de un desafío no lo resuelve si hay otra persona del equipo que pueda.
- **Notas:** la de un reporte es interna y queda en `moderacion_decisiones`; la de una revisión de sanción **la leen los clubes**, y la pantalla lo dice. Una revisión de cancelación sólo se cierra: no hay sanción que retirar.
- **Un reporte no se borra con la cuenta de quien lo hizo** (283): `reporter_id` queda vacío.
- **La suspensión alcanza** subir fotos de perfil y de recinto, y cambiar nombre, fotos o descripción de un recinto o cancha (283). La agenda y las cancelaciones del recinto siguen.
- **Verificación:** arnés `194_resolver_reportes_test.sql` 12/12 contra producción revertido. Sin probar con la sesión real: [Por probar](por-probar.md), 6i.

## Notas relacionadas

- [Revisión diaria](revision-diaria.md)
- [Aprobar recintos](aprobar-recintos.md)
- [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md)
- [Por probar](por-probar.md)
