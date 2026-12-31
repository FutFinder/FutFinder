# Partidos

Última revisión de cupos, ubicación y aprobación: 2026-09-15
Última revisión de salida, asistencia, búsqueda y evaluaciones: 2026-09-21
Última revisión de GPS, Trust Score y validación de edad: 2026-09-22
Última revisión de TrueScore: 2026-09-24
Última revisión de asientos y contador «confirmados/total»: 2026-11-14
Última revisión de modalidades (Fútbol 5) y valores iniciales de publicar: 2026-11-18
Última revisión de plazos de asistencia y límites conocidos (incluye mínimos de puntaje, cancelación con motivo e Inicio): 2026-11-05

## Propósito

Descubrir, publicar, administrar y completar partidos, incluyendo cupos, solicitudes, asistencia y reputación.

## Flujos actuales

`PartidosScreen` descubre y filtra; detalle decide su CTA con `matchRules`. Publicar usa un wizard de tres pasos e inserción idempotente por token cliente. El ingreso inmediato, aprobación manual, intercambio, salida, cancelación, cola y asistencia llaman RPC atómicas. Gestión permite al organizador resolver solicitudes y registrar asistencia; GPS confirma al jugador cerca de la cancha.

## Reglas y permisos

`matchRules.js` es la fuente de UI: 2 horas sin penalización, cupos 1–30, 200 m para GPS, la ventana de confirmación (30 minutos antes de la hora / 30 después del término) y 72 horas para asistencia final (`ATTENDANCE_WINDOW_HOURS`, **sólo sin TrueScore**: con la fase 1 activa el plazo son 24 horas desde el fin del partido, que sale de `truescore_config.confirmacion_plazo_horas` y llega a la pantalla con los ajustes del servidor). **Ser la fuente sólo sirve si las pantallas la usan**, y el 22-09 aparecieron tres que no: `EditMatchScreen` tenía su propia validación de edad sin los límites 12–99 de `matches_edad_check` —se podía guardar `edad_min = 5` y chocar con el error crudo de Postgres—, y la barra del chat del partido ofrecía «GPS» y «Calificar» sin mirar ninguna regla. Lo de GPS era lo peor: esa barra nace cuando el partido TERMINA y no se va nunca, así que el botón quedaba visible para siempre en cualquier hilo viejo respondiendo «Fuera de la ventana», y faltaba justo mientras la gente llega a la cancha, que es cuando sirve. Ahora la edad se valida con `validarRangoEdad()` en las dos pantallas y la barra usa `enVentanaGps()` y `puedeCalificar()`.

**El punto de Trust Score se anota sólo si de verdad ocurrió** (migración 132). `confirm_attendance_gps` sube con `LEAST(trust_score + 1, 100)` —el tope es correcto— pero escribía siempre una fila en `trust_score_history` con `change_amount = 1`. Como `trust_score` NACE en 100 y 32 de 34 perfiles estaban ahí, casi toda confirmación anotaba un punto que no se dio, y el historial que explica el puntaje dejó de cuadrar con el puntaje: dos usuarios tienen 100 y un historial que suma 101. Ahora el delta sale de restar el puntaje de antes y el de después con la fila bloqueada, la fila sólo se escribe si el delta es mayor que 0, y la respuesta devuelve `trust_delta` y `trust_score`. Del lado de la app, `textoConfirmacionGps()` redacta las tres frases posibles en un solo sitio —se dio el punto, ya estabas en el máximo, ya estaba confirmado—; antes eran cuatro copias con cuatro textos distintos y dos de ellas prometían «+1» pasara lo que pasara. Las dos filas ya escritas de más no se corrigieron: reescribir historial es otra decisión. PostgreSQL replica las reglas críticas: estado, cupos, elegibilidad, Trust Score, choques de horario, cola y una sola aplicación de asistencia. Desde la migración 122, salir, confirmar el GPS y guardar la asistencia reclaman su fila bajo bloqueo —partido primero, inscripción después— y aplican su efecto una sola vez aunque lleguen dos peticiones a la vez; la 125 hace lo mismo con la otra puerta de la salida, cambiarse de partido, y la 127 hace que ese cambio CANCELE el partido del anfitrión en vez de borrarlo —con sus inscritos, su chat y su aviso apuntando a algo que existe— y cierra en esas dos puertas la guarda de partidos entre clubes que la 50 no alcanzó. Sólo organizador actualiza/cancela/gestiona; asistentes autorizados participan en chat de partido.

En partidos normales, los cupos representan jugadores adicionales al organizador: «falta 1 jugador» admite al organizador y a un jugador más. `matches_guard_cupos` calcula la disponibilidad desde la nómina vigente, excluyendo al organizador (migraciones 104 y 105). Los partidos de clubes conservan su conteo propio. La regresión `supabase/tests/partidos_cupo_unico_test.sql` cubre ingreso inmediato, rechazo de un segundo jugador y aprobación manual para ese único cupo.

La ubicación del teléfono solo ordena sugerencias al publicar. El punto de la cancha se fija al elegir una sugerencia o pulsar «Usar mi ubicación»; `ubicacionPropuesta` lo vincula a la dirección y lo invalida si cambia el texto, también al editar. Sin punto válido no se publica ni se guarda la edición. Las pruebas están en `src/utils/__tests__/ubicacionPropuesta.test.js`.

En partidos de aprobación manual, `join_match` rechaza el ingreso directo incluso si el jugador tiene una solicitud pendiente (migraciones 103 y 105). `request_join` mantiene el cupo disponible y solo el organizador puede aprobar con `approve_join`. La regresión `supabase/tests/partidos_aprobacion_manual_test.sql` comprueba esa separación y el ingreso inmediato legítimo.

Editar un partido no es sólo guardar campos. Cambiar la dirección o el punto de la cancha cuenta como cambio de lugar y avisa a los inscritos —lo comprueban `cambioDeLugar()` en la confirmación del formulario y `notify_match_updated` en el servidor—, y mover la hora o la duración encima de otro partido de un inscrito lo rechaza el trigger `tg_matches_reprogramar` con `CHOQUE_AGENDA_INSCRITOS`; `EditMatchScreen` lo traduce con `traducirChoqueDeAgenda()` (migración 123).

El buscador pagina por el par `(hora, id)`, no sólo por la hora: dos partidos con la misma hora exacta en el corte entre dos páginas hacían desaparecer al segundo. Un fallo al pedir la página siguiente conserva la lista, el cursor y el botón —ahora dice «Reintentar»— en vez de parecerse a «no hay más partidos», y sólo la búsqueda vigente puede escribir el listado y la caché, para que una respuesta lenta de los filtros anteriores no pise a la actual. Las tres reglas viven en `src/utils/paginacionPartidos.js`, probadas en `src/utils/__tests__/paginacionPartidos.test.js`.

«Calificar a los jugadores» no se ofrece en un partido cancelado (`puedeCalificar`), y `RateMatchScreen` distingue tres estados que antes eran uno solo: no se pudo cargar (con reintento), el partido no se jugó, y no hay compañeros elegibles. Un cuarto, «muy pronto»: el servidor acepta calificar desde 90 minutos después de la HORA (`MINUTOS_PARA_CALIFICAR`), así que la app espera a eso y a que el partido termine (`evaluacionesAbiertas`).

Cambiarse de partido no se ofrece cuando `swap_match` lo va a rechazar (`motivoSinCambio`: faltan menos de 2 horas para el otro, o es de clubes); el organizador del otro lee «cancelar», no «salir» (`iAmHost` del conflicto). Con link de asiento, el botón de abajo toma ESE asiento (`ctaDelAsiento`). «Mi solicitud» también mira el estado del partido (`estadoDeMiSolicitud`).

**Mover un partido, en el servidor (migración 271, aplicada en producción el 2026-12-29):** la hora nueva tiene que ser futura y acortar no puede dejarlo terminado (`HORA_PASADA`); con jugadores inscritos, adelantar deja al menos 2 horas de aviso (`ADELANTO_SIN_AVISO`, espejo en `adelantoSinAviso`). Los encuentros entre clubes siguen con su propio acuerdo. Una agresión la confirma quien organiza sólo si la reportó otra persona. En un arnés, el paso del tiempo se simula como `postgres`, no como `authenticated`.

**Partido de punta a punta (2026-12-28):** al editar, el título armado por la app sigue a la modalidad y a la comuna (`conTituloAlDia`; uno escrito a mano no se toca) y el total no baja de los asientos ocupados. El motivo elegido al cancelar («Lluvia», «Cierre de cancha») se guarda como `motivo_cancelacion` junto al detalle escrito (`motivoParaLosJugadores`): antes sólo viajaba como tipo y el jugador leía «No dejó un motivo». Quien quedó atrasado o ausente tiene en el detalle del partido el camino a su historial, donde se reclama (`accesoAlReclamo`; sólo menciona el reclamo si hay compañeros suficientes). La migración 269 hace que «Cambió tu partido» diga la nueva fecha y hora: aplicada en producción el 2026-12-28.

## Asientos: «10/14» en vez de «faltan 4» (migración 182, 2026-11-14)

Un partido normal muestra **confirmados sobre total**. El total es `cupos_totales + 1` (las plazas más el organizador) y los confirmados `total - cupos_disponibles`: no hay columna nueva y los partidos anteriores se leen igual (uno de «falta 1» es «1/2»). Los partidos entre clubes no usan asientos.

Cinco tipos de asiento. **Creador** y **cuenta** viven en `attendees`, como siempre; **reservado** e **invitado por nombre** son filas de `match_asientos` (lo que NO tiene cuenta); **libre** es lo que sobra. `matches_guard_cupos` sigue siendo el único sitio que cuenta y ahora resta también los asientos sin cuenta, así que ninguna RPC de ingreso o salida cambió su aritmética.

- **Publicar** (`PublishMatchScreen`): el paso 1 pide **el total de jugadores y cuántos faltan**, y abre con **14 y falta 1** (`ARMADO_INICIAL` en `utils/asientos.js`: 12 reservados más el creador); «faltan» va de 1 al total menos el creador (`limitesDeFaltan`); los confirmados (la diferencia) nacen como asientos «Reservado». La lista (`ListaDeAsientos` con `libresFijos`) aparece al final del paso 3, después del resumen: en cada confirmado, «+» elige a un amigo (`SelectorDeAmigos`), el lápiz escribe sólo un nombre y ✕ lo devuelve a reservado; los libres no se tocan ahí, se cambian con «¿Cuántos te faltan?». Subir o bajar el total conserva a los confirmados. `publicar_partido_con_asientos` crea partido y asientos en una transacción (es `security invoker`: el INSERT corre con el GRANT por columnas, la RLS y los disparadores del alta directa) y exige que quede al menos un libre. El flujo antiguo de clubes (`clubChallengeId`) sigue con «Jugadores que faltan» y `createMatch`.
- **Gestionar** (`AsientosDelPartido` en la pestaña Confirmados): asignar amigo, reservar, escribir o corregir un nombre, reemplazar un nombre o una reserva por la cuenta de un amigo, liberar. Liberar devuelve el cupo al público y avanza la lista de espera por el disparador de siempre.
- **Link de invitación**: `https://www.futfinder.cl/p/<id>?inv=<token>`. El token vive en `match_invitaciones`, fuera de `matches`, porque la app lee partidos con `select *`. `tomar_asiento_reservado` convierte UNA reserva en inscripción y nunca toca los libres: sin reservas responde `SIN_RESERVAS`. El detalle muestra «Te guardaron un asiento» con el botón; quien llega sin sesión vuelve al link tras iniciar sesión **o registrarse** (`rutasTrasEntrar`, que ahora también consume `SuccessScreen`). El destino pendiente sigue en memoria: se pierde si la app se recarga entre medio.
- **La gente del organizador no pasa por los filtros de los cupos libres**: amigo asignado (`origen = 'asiento_asignado'`) y quien entra por link (`asiento_link`) se saltan el mínimo de puntaje, el rango de edad y el turno de la lista de espera; expulsión, suspensión, teléfono y choque de horario siguen. Al amigo se le avisa (`join_approved`, «te sumó a su partido») y **bajarse no le cuesta puntos** (`leave_match_penalized` y `truescore_costo_salida`); quien entró por link sí paga como cualquiera.
- **Nombres sólo durante el lanzamiento**: bandera `asientos_por_nombre` con `feature_flags.termina_at` (45 días desde que se aplica la migración). Se mueve o se apaga con un `UPDATE` de esa fila. Al vencer desaparece el lápiz y el servidor rechaza nombres nuevos; los ya escritos siguen hasta que su partido se juegue, y se pueden pasar a reservado, reemplazar o liberar.
- **Los asientos mueren con su partido**: `limpiar_asientos_vencidos` (cron cada hora) borra nombres, reservas y link 24 horas después del término o al cancelarse. **La nómina con cuenta no se toca**: de `attendees` cuelgan historial, asistencia, TrueScore, fair play, calificaciones, chat y la exportación de datos.
- **Búsqueda**: el filtro de disponibilidad nace en «Con cupos», así que un partido completo deja de salir; «Incluir completos» lo trae de vuelta para la lista de espera.

La presentación pura está en `src/utils/asientos.js` (pruebas en `__tests__/asientos.test.js`), la frontera con el servidor en `src/services/asientos.js` y el arnés en `supabase/tests/182_asientos_de_partido_test.sql` (13 casos, con cambio de rol).

## Modalidades: Fútbol 5, 7 y 11 (migración 183, 2026-11-18; sin aplicar en producción ese día)

`MODALIDADES` en `matchRules.js` es la lista única (valor, rótulo y total típico: 10, 14, 22) que usan publicar, editar, el filtro de búsqueda, las tarjetas y el detalle (`modalidadLabel`). La base la repite en `matches_modalidad_check`; la 183 suma `futbol5` y una prueba de Node compara ese CHECK con la lista. **Sólo los partidos normales**: `clubs`, `profiles` y los desafíos entre clubes siguen en 7 y 11, y el flujo antiguo de clubes de `PublishMatchScreen` no ofrece Fútbol 5. El formulario abre en Fútbol 7; si se elige otra modalidad con el total todavía en el típico de otra (los 14 de Fútbol 7 y Fútbol 5, por ejemplo), sugiere «Cambiar a 10 jugadores» sin cambiarlo solo —el total se fijó en el paso 1— y ese botón conserva cuántos faltan (`sugerenciaDeTotal`, `conTotalYFaltan`). Un total propio (16, con cambios) no se discute. Pruebas: `utils/__tests__/futbol5YArmadoInicial.test.js` y el arnés `supabase/tests/183_futbol_5_test.sql`.

## TrueScore (fase 1, detrás de su flag)

Las pantallas leen `useTrueScoreAjustes()` (`src/services/trueScore.js`) y cambian sólo con `truescore_fase1` activo. Gestionar partido confirma la asistencia en tres estados y una sola vez, con una hoja de confirmación, y ofrece sacar a un jugador desde la nómina; la cancelación pide el motivo (lluvia, cierre de cancha u otro) y muestra el costo que calcula `truescore_costo_salida`. El detalle y «Mi cupo» piden ese costo antes de salir, pero los botones siguen habilitados mientras se calcula o si falla: ver T04 en el listado de calidad. `TrueScoreChip` pinta el puntaje con el color de su nivel en solicitudes, lista de espera, nómina y organizador. La presentación pura vive en `src/utils/trueScore.js` (pruebas en `src/utils/__tests__/trueScore.test.js`) y **no calcula puntos**: todo número llega del servidor. Ajustes → Teléfono registra un celular chileno único sin SMS (migración 138); `telefono_obligatorio` y `telefono_verificacion_sms` siguen apagados en la comprobación de 2026-09-24.

Con `truescore_fase2`: el historial ofrece «Reclamar» en las tardanzas y ausencias dentro del plazo y muestra el estado del reclamo; el detalle del partido muestra `ReclamosDelPartido` (`src/components/partidos/ReclamosDelPartido.js`) para que los compañeros que asistieron confirmen; la lista de espera llega ordenada por `lista_de_espera` y marca «Prioridad»; y confirmar la asistencia avisa del bono ganado.

Con `truescore_fase3`: «Calificar jugadores» ofrece «Reportar a este jugador» con motivo; Gestionar partido muestra al organizador las agresiones físicas reportadas para confirmarlas; y la tarjeta de reputación del perfil suma el fair play.

## Arreglos de la auditoría profunda (2026-12-26)

- Desde la hora de inicio no se ofrece salirse; la migración **253** (aplicada en producción el 2026-12-26) lo rechaza en el servidor para un cupo confirmado. Una solicitud pendiente sí se retira.
- Gestionar y «Mi cupo» usan el mismo «10/14» del detalle; el cupo guardado para la lista de espera sale «En espera» y sin botones.
- La portada en Editar se guarda apenas se sube, y la pantalla lo dice.
- El listado se ordena por cercanía sólo cuando ya están todas las páginas; antes va por hora. «Zona del mapa» sobrevive a actualizar y a los filtros, salvo elegir región o comuna.
- Publicar: accesos rápidos sin días repetidos y con horas de la noche (`utils/accesosDePublicar.js`), aviso si la dirección cambia la comuna, y un asiento sin nombre no se cuenta como confirmado en el paso 3.
- La cuota por jugador tiene tope de $100.000 (`CUOTA_MAX`/`validarCuota` en `matchRules.js`), sólo en la app; al editar se revisa sólo si cambió.
- Al salirse alguien con cupo, al organizador le llega `match_left` (migración 276, aplicada en producción el 2026-12-29). Retirar una solicitud pendiente no avisa.
- Anotarse uno mismo en el mismo partido (pedir cupo o entrar directo) tiene tope de 5 veces al día (migración 277, aplicada en producción el 2026-12-29); `translateJoinError` muestra el mensaje del servidor.

## Pantallas y dependencias

- Pantallas: `PartidosScreen`, `MatchDetailScreen`, `PublishMatchScreen`, `EditMatchScreen`, `ManageMatchScreen`, `MatchRequestStatusScreen` y `MatchSpotScreen`.
- Código: `src/services/matches.js`, `attendance.js`, `matchRules.js` y `src/components/partidos/`.
- Backend: `matches`, `attendees`, `match_waitlist`, `match_asientos`, `match_invitaciones`, perfiles, avisos y RPC de las migraciones 33, 34 y 182.

## Estados, errores y problemas conocidos

**La ubicación no bloquea ninguna pantalla** (2026-09-29). `getCurrentLocation()` pasa por `conPlazo()` de `src/utils/geolocalizacion.js`, que garantiza que la promesa termina aunque la API de abajo no conteste: el Chrome de una de las Macs, con el permiso denegado, no llamaba a ninguno de los dos callbacks de `getCurrentPosition` y su propia opción `timeout` tampoco saltaba, así que la promesa quedaba viva dentro del `Promise.all` de la carga y el detalle del partido y Partidos se quedaban cargando para siempre. Además la ubicación salió del `Promise.all` en las dos: sólo alimenta la distancia y el encuadre del mapa, así que ningún contenido la espera. La regla general: el plazo de una API ajena no es nuestro plazo.

Se muestran estados de carga, vacío, sin red, sin ubicación y bloqueos accionables. Si faltan columnas o RPC de la migración 33, el servicio entrega un mensaje de migración pendiente. La conservación de cancelados y chat de sólo lectura depende de la migración 34 aplicada en el entorno; no puede verificarse desde este repositorio.

**Límites conocidos de este dominio** (comprobados leyendo el código el 2026-11-05):

- **Los mínimos de puntaje salen de los niveles del servidor** (`3df6d0a`). `TRUST_OPTS` ofrecía 50, 70 y 85, que no son ningún borde de nivel (los de `truescore_config.niveles`, migración 134, cortan en 50 «En observación», 75 «Confiable» y 90 «Muy confiable»): un «70 o más» dejaba entrar a gente que el resto de la app rotula «En observación». Publicar y Editar sacan ahora las opciones de la tabla de niveles con su nombre (`opcionesDeTrustMinimo()` en `matchRules.js`, con `useTrueScoreAjustes().niveles`); con la fase 1 apagada, o antes de que llegue la tabla, el respaldo `TRUST_OPTS` es 0/50/75/90. Un partido viejo con 70 u 85 conserva su mínimo y se agrega como opción al editarlo, y `validateDraft` acepta cualquier entero de 0 a 100 (lo que permite `matches_min_trust_score_check`). La prueba `minimoDeConfianza.test.js` lee los cortes de la propia migración 134.
- **`cancelMatchWithReason()` escribe `motivo_cancelacion` ANTES de llamar a `cancel_match`, y ya no lo deja huérfano** (`dc52a29`; `utils/motivoDeCancelacion.js`). El orden se mantiene porque `cancel_match` (migración 134) lee el motivo para el aviso a los jugadores («Motivo: …»). Lo que cambió: lee el motivo previo, no cancela si no puede guardar el nuevo (devuelve «No pudimos guardar el motivo de la cancelación») y, si la RPC falla o revienta —por ejemplo porque la 50 rechaza los partidos nacidos de un desafío—, restaura el motivo de antes.
- **La rama `canceledGone` de `ManageMatchScreen` ya no muestra jerga técnica** (`31d4e2f`): si el partido no se puede volver a leer tras cancelar, dice que no se pudo mostrar pero que la cancelación quedó hecha. Una prueba (`cancelacionSinJerga.test.js`) impide que vuelvan los nombres de RPC, migraciones o Supabase a esa rama.
- **El nombre del puntaje en los rótulos de partido sale de `nombrePuntajeDe`** (`e4c20dc`): `MatchDetailScreen`, `MatchSpotScreen` y `ManageMatchScreen` escribían «Trust Score» a mano en la rama con la fase 1 apagada; hoy el texto es igual, pero ahora sale de un solo lugar (`nombreTS`), con una prueba contra el literal en esas tres pantallas. **Quedan «Trust Score» escritos a mano fuera de ellas:** `matchRules.js` (el texto del GPS sin TrueScore y `leaveRuleText`), `TrustScoreHistoryScreen` y el valor por defecto de `TrustScoreCard`; ver [Pendientes](../operacion/pendientes.md).

**Inicio (portada).** Cuatro cosas cambiaron en `HomeScreen`, todas sin tocar el servidor. (I01) «Partidos cerca de ti» ya no pide los 20 más próximos del país y aplica el radio después: `listOpenMatches` acepta `cerca: { lat, lng, km }` y filtra por una caja de latitud/longitud antes del límite (`utils/cajaDeBusqueda.js`; el radio exacto lo sigue aplicando `applyFilters`), y la pantalla lee primero perfil y ubicación. (I02) Un fallo de `listOpenMatches` ya no se muestra como «Sin partidos en tu radio»: el bloque dice «No pudimos cargar los partidos» con **Reintentar**, o muestra lo último cargado con un aviso (`vistaDePartidosCerca`). (I04) Cada `load()` pide turno con `crearSecuencia` y, después de cada espera, si ya no es el vigente no escribe estado. (I06) «ADMIN · N CLUBES» cuenta sólo los clubes donde el rol es `admin` (`etiquetaAdminDeClubes`, mínimo 1 mientras las membresías no llegan). El próximo partido propio sale de `getMisInscripcionesYProximo()` en `matches.js` y no de consultas en la pantalla. **Sigue abierto I07:** el resumen puede decir «1 partido cerca» y la lista «Sin partidos en tu radio» cuando el único cercano ya está destacado en «Tu club juega».

**Revisión como jugador (2026-11-30).** Sin partidos y sin GPS, Partidos decía «Ubicación desactivada»: la lista nunca dependió de la ubicación (G01), así que ahora el vacío dice que no hay partidos y la pista del GPS va como línea aparte. Partidos parte en la región (y la comuna, si se eligió en Ajustes) guardada en `pref_region`/`pref_comuna`, que antes nadie leía (`utils/filtrosIniciales.js`). La Región Metropolitana va primera en toda lista de regiones (`REGIONES`). En el detalle, «Este partido ya terminó» va arriba, «Por qué no puedes unirte» ya no le sale al organizador ni a un partido terminado o cancelado, y «Detalles del partido» no repite modalidad, nivel ni duración.

**Revisión como jugador, prioridad media (2026-12-01).** El Inicio abre con «Lo próximo» (el partido o la reserva que pasa primero, `utils/loProximo.js`); salió la tarjeta grande de TrueScore y «Acceso rápido» es Reservar cancha · Publicar partido · Desafiar a un club · Mis reservas. El «+» de la barra abre una hoja con esas tres cosas (`utils/botonCrear.js`) en vez de ir directo a publicar. Publicar: la modalidad va primero y fija el total típico (`totalAlElegirModalidad`); el título es opcional y se arma con modalidad y comuna (`tituloDelPartido`). La lista de jugadores muestra la posición y dice «TrueScore», no «Trust».

## Categoría y partido compartido sin cuenta (2026-12-23, migraciones 232 y 234)

- **Categoría** (`matches.categoria`: masculino / mixto / femenino, o NULL para lo publicado antes): se pide en el paso 1 de «Publicar partido» (sin valor por defecto), se edita en «Editar partido», sale como etiqueta en la tarjeta y el detalle, y es un filtro de Partidos (resuelto en el servidor).
- **El enlace `/p/<id>` se ve sin cuenta**: `withAuthGuard(…, { VistaSinSesion })` muestra `PartidoPublicoView` (de `partido_publico`, sólo partidos abiertos que no son de clubes) con «Crear cuenta para unirme» y «Ya tengo cuenta»; el destino pendiente devuelve al partido al terminar. La guarda de `Main`, que va debajo, espera mientras haya una vista pública encima (`navigation/pantallasPublicas.js`).

## Agenda, partido terminado y niveles (2026-12-26, migraciones 242 y 243; aplicada en producción el 2026-12-26)

- **Un partido terminado no cambia de fecha, hora ni duración** (242, `tg_matches_a_terminado`; `EditMatchScreen` deja esos campos bloqueados). El resto se sigue editando.
- **Quien organiza no queda con dos partidos a la misma hora** (243, `tg_matches_organizador_agenda`), ni al publicar ni al mover. Publicar y Editar lo revisan antes con `getChoqueDeMiAgenda()` (`utils/agendaPropia.js`), así que la app lo frena aunque la base no tenga la 243. Los dos disparadores miran `current_setting('role') = 'authenticated'`: el SQL de mantenimiento y los arneses que preparan datos como `postgres` quedan libres.
- **Publicar sin saber quiénes son**: el borrador sigue abriendo con 14 y falta 1, y bajo la lista hay un botón que deja como cupos libres a los sin identificar (`soloIdentificados`).
- **Niveles**: partido (cinco) y perfil (A–D) no se cambian; se muestra la equivalencia en Publicar, Editar y Editar perfil (`utils/equivalenciaNivel.js`).

## Después de inscribirse (migración 284, 2026-12-31; pendiente de aplicar en producción)

- **A quien sentó el organizador** (`origen = 'asiento_asignado'`) y no marcó su llegada por GPS no se le cobra ausencia ni atraso: el evento queda `neutro`.
- **La lista de espera avanza** también al rechazar o retirar una solicitud y al anotarse con un cupo ya libre. La tarea de cada 5 minutos además encuentra cupos libres sin turno; en un partido con aprobación manual espera a que se respondan las solicitudes pendientes.
- **Un partido terminado no se cancela**, y «Pedir confirmación de asistencia» no se cambia desde la hora de inicio (`ASISTENCIA_YA_EMPEZO`).
- **Al guardar la asistencia**, si alguien fue, quien organiza y estaba inscrito queda también como asistente: puede calificar y ser calificado.
- **Avisos:** dos recordatorios para confirmar la asistencia (al terminar y cuando quedan 4 horas; `truescore_avisar_sin_confirmar`, tabla `avisos_de_asistencia`); el de calificar sale desde los 90 minutos del inicio y también al guardar la asistencia; mover la hora borra las marcas de los recordatorios; cambiar la duración avisa; y quien se cambia de partido avisa al organizador que lo pierde.
- **Fair play:** reporta y es reportado sólo quien estaba inscrito, y una agresión se confirma si la reportó alguien que asistió.

## Notas relacionadas

- [Reglas de negocio](../producto/reglas-de-negocio.md)
- [Base de datos](../arquitectura/base-de-datos.md)
- [Avisos y push](avisos-y-push.md)

## Partido en juego y terminado, y el orden del chat (2026-12-26)

- **Manda el reloj, no `estado`:** la base deja `abierto` hasta que una tarea cierra el partido. `estadoLabel` dice «En curso» o «Finalizado» por la hora, el detalle deja de ofrecer cupos y requisitos, y quien jugó ve «Partido jugado» con el chat a mano (`getCtaState` → `jugado`). El partido en juego sigue en «Lo próximo».
- **Gestionar** abre según `pestanaDeGestion`: Asistencia si terminó, Confirmados si se está jugando o la inscripción es inmediata, Solicitudes si es manual o hay alguien esperando.
- **Buscar un jugador por nombre no filtra por la región del perfil** (`lugarParaJugadores`): sólo por la elegida a mano. Casi ninguna cuenta tiene región, y no aparecían.
- **Bandeja de chats:** primero las conversaciones con mensajes; un partido sin mensajes trae como fecha la del partido y tapaba lo recién llegado. La salida de un jugador se ve como aviso (`avisoDeSalida` reconoce la frase exacta del servidor: si cambia, hay que cambiarla allí).
