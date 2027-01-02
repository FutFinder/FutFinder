# Clubes

Última revisión: 2026-11-05

## Propósito

Gestionar clubes, membresías, administración, galería, desafíos y partidos entre clubes.

## Flujos actuales

La pestaña Clubes abre una PORTADA propia, no el detalle de un club: `ClubsScreen` deja de embeber `ClubDetailScreen` y el detalle queda a un toque explícito, desde «Mi club» o «Ver club». Con membresía muestra pendientes, próximo partido, accesos rápidos, resumen, actividad y rivales; sin ella, el estado de invitado con «Crear club» y «Explorar clubes». El estado lo sirve `ClubsHomeContext`, que es un contexto y no un hook suelto porque la portada y el badge de la barra inferior necesitan el MISMO número: con un hook por consumidor serían dos cargas completas y dos conteos que tarde o temprano discrepan. Creación agrega al fundador como administrador; solicitudes e invitaciones se resuelven en `club_join_requests`, cuyo trigger crea la membresía aprobada. Administra miembros, fotos, desafíos y la publicación de partido asociado.

## El club que se va (migración 282, 2026-12-31; aplicada en producción)

- **Borrar o archivar** lo decide `trg_club_se_archiva` (BEFORE DELETE en `clubs`), así que vale igual para «Eliminar club», para la última persona que sale, para el borrado de cuenta y para las apps ya instaladas. Sin historia, la fila se borra. Con desafíos, partidos, resultados, sanciones o reservas queda como **«Club eliminado»**: `eliminado_at`, slug `eliminado-<id>`, sin integrantes, datos, fotos ni chat. Sus rivales conservan resultados, sanciones y reservas.
- Un DELETE sobre un club con historia devuelve **0 filas** aunque haya salido bien (el disparador lo reemplaza). Por eso `leaveClub` borra la membresía y deja que `trg_auto_delete_empty_club` cierre el club.
- Antes de cerrarse cancela lo que tenía por venir, avisa al club rival y a los inscritos y suelta las canchas con el plazo de siempre (12 horas). Un partido ya jugado no se toca.
- Con una **sanción vigente** el club no se elimina ni queda sin integrantes hasta que termine. Borrar la cuenta sí se puede: el club se archiva y la sanción queda.
- Un club eliminado sólo lo leen sus rivales (`clubs_read`), no recibe desafíos ni integrantes, y su nombre vuelve a estar libre (el índice único ignora los cerrados). En la app se reconoce con `esClubEliminado` (`src/utils/clubEliminado.js`).
- **Fotos:** las borra la app de quien lo cerró; lo que quede está en `clubes_por_limpiar` y lo limpia la función `eliminar-cuenta` (cambio pendiente de desplegar).
- **Quien sale, es sacado o queda en pausa** deja sus partidos de club por venir y devuelve el cupo (`tg_deja_sus_partidos_de_club`).
- **En pausa** no se ejercen permisos delegados (`tiene_permiso_de_club`). Si quien administra borra su cuenta, hereda primero alguien activo; si no hay, se le quita la pausa a quien hereda.

## Administradores, escudo y postulaciones (auditoría profunda #89-91)

- **Quitar la administración** a otro admin se hace en Permisos → Por integrante y sólo lo puede quien creó el club o, si ya no lo administra, el administrador más antiguo (`puedeQuitarAdministracion`, `_puede_quitar_admins` desde la 282). La migración 244 lo hace cumplir en las escrituras directas e impide dejar el club sin admin por UPDATE (comprobación diferida, para que ceder siga funcionando). Sin la 244 el servidor deja a cualquier admin. **Expulsar** a otro admin desde Integrantes sigue abierto a cualquier admin.
- **Storage `club-logos`** sigue el permiso `editClub` (migración 245), igual que `clubs_update`.
- El aviso de **postulación a un partido de clubes** abre `ClubMatchRoster`: se reconoce por el título que escribe `join_club_match`, y `ManageMatch` redirige allá si se llega sin título (push).
- Las migraciones 244 y 245 no están aplicadas en producción.

## Medios de la auditoría (#93, #97, #98, #100-#102, #104)

- **Sacar ≠ salir** (migración 254): al sacado se le avisa y queda en `club_expulsados`; el enlace no lo vuelve a meter, una invitación o solicitud aprobada sí (y borra el registro). Borrar el club no avisa.
- **Cobros** (255): quien salió del club sigue viendo lo que debe y lo que le deben; la ficha se lo ofrece.
- La ficha explica la sanción vigente. Explorar pagina de a 30 y saca región/comuna de todo el catálogo. El tablero filtra formato/región/comuna en el servidor («Ver más»); la hora, en el teléfono.
- El desafío directo pide formato (`club_challenges.modalidad`); el título del aviso lo dice (257).
- Las migraciones 254, 255 y 257 no están aplicadas en producción.

## Bajos de la auditoría (#105-#123)

- Los avisos previos (club lleno, tope de 3, texto de compartir, contador del tablero, subida por lote) viven en `src/utils/clubAvisos.js`; quien manda sigue siendo el servidor.
- **Eliminar club** (Integrantes, sólo admin y con más de un integrante): dos confirmaciones, se bloquea con un desafío en curso y usa `delete_club_as_admin`. Si no se pudo revisar si hay desafíos, no sigue. Lo mismo al salir la última persona.
- La ficha `/clubes/{id}` sigue pidiendo cuenta: el mensaje de compartir lo avisa.

## Rediseño de Clubes (2026-11-26, primera fase)

Se implementó la primera vuelta de Claude Design: **reordenar, sin quitar ni agregar funciones**, salvo el nivel del club, que pidió Vicente.

- **Con club, la pestaña Clubes ES la ficha del club activo.** `ClubDetailScreen` exporta `FichaClub` y `ClubsScreen` la monta con la prop `portada`, que cambia volver por «Mis clubes» (hoja con mis clubes, rol, «Activo», crear o unirse mientras quede lugar) y agrega la campana. La portada y la ficha ya no pueden divergir: son el mismo componente. Esto reemplaza la portada de «centro de control» descrita en *Flujos actuales*.
- **Lo que encabezaba la portada vive tras la campana**: «Pendiente para ti», el próximo partido y la actividad reciente, en un `Modal` dentro de la pestaña (no una pantalla de la pila, porque `ClubsHomeContext` sólo envuelve las pestañas). La campana muestra el mismo `badgeCount` que la barra inferior.
- **Dónde quedó cada acceso rápido**: Integrantes → chip de la foto; Chat del club → chip bajo el nombre, con punto rojo si `getClubUnreadCount()` > 0 (sin número, sin backend nuevo); Calendario → ícono junto al logo; Buscar rivales → enlace de «Rivales cercanos»; Desafíos y **Alineación** → filas del club (el diseño no le daba lugar a Alineación y se le dio uno); Permisos → «Administración». El carrusel de resumen y el selector de chips se fueron a la hoja «Mis clubes».
- **Cabecera** (`ClubHeader`): foto del club, volver o «Mis clubes», editar (sólo con `editClub`) y compartir; integrantes y récord V·E·D en las esquinas; logo con el aro del tema; nombre, verificado, comuna · modalidad; chat (integrantes) o «Reportar club» (visitantes) y el nivel.
- **El tema del club es sólo un acento**: aro del logo, filete del banner, enlaces. Los botones principales son el verde de la app, y el banner sin foto es el respaldo gris, sin teñir. El rojo bajó de `#FF4B2E` a `#D9583F` (el coral del diseño, `#D9645E`, queda a 32 del rojo de derrota y la prueba exige 50) y el azul pasó a `#5BA8FF`.
- **Nivel del club (migración 199, aplicada en producción el 2026-11-26 con su arnés en 6/6 antes y después)**: `clubs.nivel` NO existía en producción —el chip «NIVEL …» nunca se dibujaba—. La 199 lo agrega con cinco valores (recreativo, amateur, intermedio, competitivo, elite), `null` = no eligió, y abre la columna a `authenticated` (los privilegios de `clubs` son por columna). Vocabulario en `src/utils/nivelClub.js`; chip lavanda con barras en `NivelChip`; selector en Crear y Editar club. Reemplaza al rating en la ficha y en las tarjetas de rival. Desde la 217 (2026-12-08) `matches.nivel` usa estos mismos cinco; las propuestas de desafío (`club_challenge_proposals`, 156) siguen con tres y el formulario las ofrece con `NIVELES_DESAFIO`.
- **Tarjeta de rival**: aro con el tema del rival, distancia, nivel y «Desafiar» en verde de la app. `RIVAL_CLUB_COLUMNS` ahora trae `modalidad`, que antes no se pedía. El récord del rival sólo se dibuja si llega: no se agregó una consulta por rival.
- **Segunda fase (2026-11-26)**: Integrantes con «+ Invitar» en la cabecera, el plantel y los administradores en el subtítulo, pestañas Miembros/Solicitudes subrayadas con el acento del club, chip de amistad por fila (Tú, Amigos, Agregar, Enviada, Aceptar) y solicitudes como tarjetas con Aceptar/Rechazar. Invitar muestra «@usuario» y ya no esconde a quien es del club: le pone «Ya es del club». Permisos pasa a «Por rol» (matriz Capitán/Jugador) y «Por integrante», con Restaurar y Guardar fijos abajo; **se perdió el atajo «Activar/Quitar todos» por grupo**, que no cabe en una matriz de dos columnas. «Armar alineación» sigue aunque la lámina no lo traía. La portada sin club y «Solicitud en revisión» siguen la lámina, sin «Clubes cerca de ti» (no hay ubicación del jugador para calcularlo). «Ceder la administración» sigue dentro de «Hacer administrador» cuando ya hay 3: el diseño lo pedía como enlace suelto y eso exigiría elegir a quién.
- **Tercera fase (2026-11-26)**: la regla del acento llegó a todo el módulo. Los botones de acción (desafíos, cambios de partido, tareas pendientes, próximo partido, partido de clubes, estados vacíos) son el verde de la app; chips elegidos y pastillas son contorno o velo del color del club; las superficies grandes ya no se tiñen. El tablero de desafíos tiene «+ Publicar desafío abierto» ancho bajo el título y el nivel del club en la tarjeta y en la hoja de detalle (`CLUB_COLUMNAS` ahora trae `nivel`). El calendario marca el día elegido en neutro y sus dos acciones van punteadas.
- **Cuarta fase (2026-11-26)**: Explorar clubes usa `RivalClubCard` a todo el ancho (nivel, «Desafiar», «Ver club» y el estado «Desafío enviado»); la tarjeta perdió el atajo a los integrantes, que siguen a un toque desde la ficha. El desafío directo lee al rival entero (`getClubById`) para mostrar su aro, comuna, modalidad y nivel. La nómina del partido entre clubes, en pantalla angosta, son dos pestañas —una por club, abre en la mía— y en pantalla ancha sigue en dos columnas.
- **Cuota por equipo en partidos de clubes (decisión de Vicente, 2026-11-26)**: en un partido entre clubes la cuota es lo que paga CADA CLUB, vengan los jugadores que vengan; en los partidos normales sigue siendo por persona. No hubo migración: el número sigue en `club_challenge_proposals.cuota_por_persona` (nombre conservado por las versiones ya instaladas) y en `matches.precio_cuota`, y ningún pago sale de él —se paga en la cancha—, así que sólo cambió cómo se lee. `cuotaPorEquipoLabel()` (`services/matchRules.js`) lo dice en la propuesta, el cambio de partido, `ClubMatchCard` y el detalle del partido cuando `esPartidoDeClubes`; la frase del cambio es «la cuota por equipo de $X a $Y». Al decidirlo no había ningún partido de clubes futuro (10 jugados, 2 con cuota, de prueba).
- **El chat del desafío es de administradores y capitanes (decisión de Vicente, 2026-11-26; migración 200, aplicada en producción el mismo día con su arnés en 6/6 antes y después)**: no se tocó el chat. Desde la 119 todo el acceso al hilo `challenge:<id>` —leer, escribir, la bandeja y el reparto por Broadcast— pregunta por el permiso `chatClubs`, y lo que dejaba fuera al capitán era que nacía apagado. La 200 hace que el capitán nazca con `chatClubs` encendido y lo enciende en los 13 clubes existentes (ninguno había tocado sus permisos). Sigue siendo un permiso: un administrador puede apagarlo. Los avisos de acción del desafío (`desafio_avisar()`) siguen yendo sólo a administradores, que son quienes pueden aceptar o aprobar. El subtítulo del hilo dice «Administradores y capitanes» según `canWrite`, no según el rol. Arnés `200_…_test.sql`: falla en K1 sin la migración y pasa 6/6 con ella.
- **Las acciones del partido van en el menú «⋯» del chat (decisión de Vicente, 2026-11-26)**: cancelar el encuentro, informar incomparecencia, pedir revisión y pedir un cambio dejaron de ir fijos sobre el hilo (la decisión de U5.1 de dejar cancelar «arriba, siempre visible» queda revertida a propósito). Viven en la hoja «Acciones del partido», que es el PRIMER ítem del menú del hilo del desafío. La sanción del club, que es información y no una acción, sigue visible sobre el hilo con su sujeto delante («Tu club está sancionado: …») y abre la hoja al tocarla. Los componentes (`CancelarEncuentroBar`, `IncomparecenciaYRevisionBar`) no cambiaron; sólo dónde se montan. Tampoco se implementaron edad ni nivel buscado en los desafíos, ni el mensaje en la solicitud de ingreso: son datos que no existen.
- **Un club juega varias modalidades (decisión de Vicente, 2026-11-26; migración 201, aplicada en producción el mismo día con su arnés en 5/5 antes y después)**: crear y editar club marcan Fútbol 5, 7 y 11 en cualquier combinación («Puedes marcar más de una»; crear exige al menos una, editar permite ninguna) y la ficha las junta: «Fútbol 5, 7», «Fútbol 5, 7, 11». No se pasó a arreglo: `clubs.modalidad` sigue siendo texto con un valor canónico por combinación (`futbol5_7`, `futbol5_11`, `futbol5_7_11`), y **7 y 11 se sigue guardando como `'ambos'`**, que es lo que tenían los clubes y lo que entienden las versiones instaladas (un valor que no conocen sólo deja de mostrarse). Todo pasa por `utils/clubModalidad.js` (`modalidadesDe`, `valorDeModalidades`, `alternarModalidad`, `modalidadInline`). Ninguna función de la base lee la columna (comprobado en `pg_proc`), así que la 201 sólo amplía el CHECK. El partido entre clubes se sigue acordando en UNA modalidad. Arnés `201_…_test.sql`: falla en M1 sin la migración y pasa 5/5 con ella (dry-run en producción, sin dejar nada).
- **Fuera de esta fase**: el resto de las láminas (integrantes, permisos, desafíos abiertos, calendario, explorar, partido entre clubes, chat de capitanes) y el estado sin club. La lámina «Publicar desafío abierto» trae campos que no existen (rango de edad, nivel del rival, cuota por equipo): agregarlos es una decisión de producto, no un reordenamiento.

## Reglas y permisos

**El plan del club volvió con la migración 208 (2026-12-01), primera etapa del [Premium de clubes](../decisiones/2026-12-01-premium-de-clubes.md).** `clubs.plan` (`gratis`/`premium`) y `clubs.premium_hasta` sólo los cambia `fijar_plan_club()` (ejecutable por `service_role`; el cliente ni los escribe ni la llama). Topes de `check_club_limits()`: gratis 15 integrantes, 2 administradores y 2 capitanes; Premium 26, 5 y 5. Sólo frena altas y ascensos: un club que baja de plan no pierde a nadie. `verificado` ahora es el **sello Premium** y lo deriva el disparador `clubs_verificado_es_premium` del plan (se conservó la columna porque las versiones nativas la piden); por eso los Premium salen primero en «Buscar rivales». En el cliente los números viven en `src/utils/clubLimits.js` (`LIMITES_POR_PLAN`, `limitesDelClub(club)`) y `cuposDelClub({ plan })`; un club sin plan cargado cuenta como gratis. Todavía no existen ni el pago ni el vencimiento: activar Premium es, por ahora, `select fijar_plan_club(club, 'premium', hasta)` a mano. El párrafo siguiente es la historia de la 152.

**Nómina final y estadísticas (migración 209, Premium).** Terminado un partido del club (`matches.club_local_id`/`club_visitante_id`, no cancelado y con `hora` pasada), un administrador o capitán completa la nómina final de SU club en `ClubNominaFinalScreen` (ruta `ClubNominaFinal`, `clubes/:clubId/nomina/:matchId`): asistió, goles, asistencias, amarillas (0–2), rojas (0–1) y un solo MVP. Se entra desde «Estadísticas» en el detalle del club (`ClubEstadisticasScreen`, ruta `ClubEstadisticas`), que muestra líderes, tabla por jugador y los últimos 20 partidos con el estado de su nómina (sin nómina / sin cerrar / cerrada). Datos en `club_nominas` y `club_nomina_jugadores`, **sin privilegios para el cliente**: todo pasa por `nomina_final_club`, `guardar_nomina_final` (volatile) y `estadisticas_club_premium`. Sólo cuentan las nóminas cerradas; cerrada se puede seguir corrigiendo. Las filas parten de los inscritos del club en `attendees` (el `no_asistio` del resultado parte como «No fue») y se puede sumar a cualquier integrante. **No toca TrueScore ni `attendees`**: la asistencia que sí cuenta para la reputación sigue siendo la del resultado (48). Sin Premium las lecturas devuelven `premium: false`, la pantalla lo explica y los datos quedan guardados. La lógica pura está en `src/utils/nominaFinal.js`.

**Cobros (migración 210, Premium).** En la nómina final se elige quién puso la plata de la cancha (cualquier integrante; se propone `matches.precio_cuota` como monto por persona) y cada fila que asistió lleva «Debe» o «Pagó»; el pagador y quien no fue quedan sin pago (el servidor lo fuerza). Los «Debe» se suman en `ClubCobrosScreen` (ruta `ClubCobros`, `clubes/:clubId/cobros`, acceso «Cobros» en el detalle del club): «Te deben» por persona con detalle por partido, «Recordar» y «Ya me pagó todo» / «Pagó» por partido; «Debes» con lo propio. **Cada uno ve sólo lo suyo** (`cobros_club`); sólo quien puso la plata marca (`marcar_deuda_pagada`) y recuerda (`recordar_deuda`, aviso `club_cobro_recordatorio`, **manual y con tope de uno cada 12 h por pareja**, registrado en `club_recordatorios_cobro`). La deuda cuenta en nóminas guardadas, cerradas o no. `guardar_nomina_final` pasó a 5 argumentos (`p_cobro`): con `null` no toca el cobro y una fila sin la llave `pago` conserva la que tenía, para que una versión vieja de la app no borre deudas al guardar. FutFinder no mueve esa plata.

**Resumen y logros (migración 211, Premium).** La PRIMERA vez que se cierra una nómina final, `publicar_resumen_partido` deja en el chat del club una tarjeta con marcador (o «Marcador por confirmar»), goleadores, asistencias, MVP y la racha; guardar de nuevo no republica. Los logros (`club_logros`: primera victoria, racha de 3 y de 5, 5 invicto, 10/25/50 partidos, valla invicta, goleada, hat-trick) los calcula `logros_cumplidos_club` desde los resultados confirmados y las nóminas cerradas; `evaluar_logros_club` guarda los nuevos y anuncia cada uno con su tarjeta. Se evalúa al cerrar una nómina y al confirmarse un resultado (`trg_logros_al_confirmar_resultado`); si quien actúa no es del club (el rival que confirma), firma el admin más antiguo del club, vía `insertar_tarjeta_club`, que cambia por un momento el `sub` del JWT porque `messages_force_server_fields` fuerza `sender_id := auth.uid()`, y lo repone. `estadisticas_club_premium` trae `racha` (victorias seguidas actuales; el 🔥 sale desde 3) y `logros`; `ClubEstadisticasScreen` los muestra con la grilla de los 10 logros. Nada de esto puede tumbar el cierre de la nómina ni la confirmación del resultado: va en un bloque con `exception when others`. Sin Premium no se evalúa ni publica nada.

**Partidos fuera de la app (migración 218, Premium; aplicada en producción el 2026-12-08).** Pedido de Vicente: anotar partidos jugados por fuera de FutFinder —rival escrito a mano, fecha, resultado, lugar opcional y la nómina con goles, asistencias, tarjetas y MVP— para que sumen a las estadísticas del club **pero nunca al registro público** (V-E-D), la racha, los logros, la actividad de la 213 ni el TrueScore. Por eso viven en tablas propias (`club_partidos_externos`, `club_partido_externo_jugadores`, sin privilegios de cliente) y ninguna de esas funciones las lee; `estadisticas_club_premium` las devuelve **aparte** (`ext_*` por jugador, lista `externos`, `externos_total`), y los campos de siempre siguen siendo sólo lo de la app. RPC: `partido_externo_club` (cualquier integrante), `guardar_partido_externo` y `borrar_partido_externo` (admin o capitán, volatile). **Vallas contra estadísticas infladas**: Premium; fecha pasada y de los últimos 180 días (hora de Chile); tope de **3 partidos nuevos por club cada 7 días**; en la nómina sólo integrantes actuales que no estén en pausa, sin repetidos y con un MVP; la suma de goles de los jugadores no puede pasar los goles a favor, y las asistencias tampoco; se guarda y se muestra quién lo cargó y quién lo editó. Cliente: `ClubPartidoExternoScreen` (ruta `ClubPartidoExterno`, `clubes/:clubId/partido-externo`, `?partidoId=` para abrir uno), la vista «Todo / En la app / Fuera de la app» y la sección «Fuera de la app» en `ClubEstadisticasScreen`, y la tarjeta `AccesoEstadisticas` (goleador, asistidor, MVP y «Registrar partido fuera de la app») en la ficha del club, que reemplaza la fila «Estadísticas». **Sin Premium es una vista previa** (pedido de Vicente, 2026-12-08, para vender Premium): la tarjeta y `ClubEstadisticasScreen` se dibujan enteras y vacías, con «Ver Premium», sin consultar al servidor. En la nómina el «−» va a la izquierda y el «+» a la derecha (lo cuida `components/__tests__/filaNominaOrden.test.js`), y los íconos de los accesos de la ficha van con el color del club, como el de Estadísticas. La fila de nómina se extrajo a `components/club/FilaNomina.js` y la comparten la nómina final y el partido externo. Lógica pura en `src/utils/partidosExternos.js`; arnés `supabase/tests/218_partidos_fuera_de_la_app_test.sql` (9/9 en local y en seco contra producción).

**Galería de Trofeos (migración 212, Premium).** `club_trofeos` (título ≤60, descripción ≤140, fecha que la app usa como año) con las fotos en el bucket `club-gallery` bajo `<club>/trofeos/` (un CHECK exige esa carpeta y el mismo club); las políticas de Storage del bucket ya limitaban subir y borrar a los admins del club. RLS: la ve cualquier persona con sesión si el club es Premium (es la vitrina), la agregan y quitan sólo los admins, sin UPDATE (un trofeo mal cargado se borra y se sube de nuevo), tope de 60. `ClubTrofeosScreen` (ruta `ClubTrofeos`, `clubes/:clubId/trofeos`) tiene un acceso propio en el detalle del club, visible para todos si es Premium y para los integrantes si no. Quitar borra la fila y después la foto. Sin Premium la tabla no devuelve nada y no se borra nada.

**Las fotos del club se comprimen antes de subir (2026-12-01).** `uploadClubPhoto` (`clubGallery.js`) y `agregarTrofeo` (`clubTrofeos.js`) subían el archivo tal como salía del selector: 1,2 MB de promedio y hasta 2,6 MB en `club-gallery`. Ahora pasan por `comprimirParaSubir()` de `services/storage.js` (1600 px por lado como mucho, JPEG al 70 %), igual que el avatar, la portada y la galería de perfil. `src/services/__tests__/fotosComprimidasAntesDeSubir.test.js` falla si un servicio llama a `.upload(` sin comprimir. Las fotos que ya estaban subidas no se tocaron: las más pesadas son de junio, de antes de la compresión.

**Pantalla Premium (sin migración).** `ClubPremiumScreen` (ruta `ClubPremium`, `clubes/:clubId/premium`): precio ($10.000 al mes, `PRECIO_PREMIUM_CLP`), cuánto pone cada integrante (`precioPorPersona`: el precio entre los integrantes, redondeado hacia arriba a la centena), los seis beneficios, que jugar no tiene límite en ningún plan, y la advertencia de dejar de pagar antes de contratar. Con el club en Premium muestra «Premium hasta el …» (`premium_hasta`). **El pago todavía no existe**: el botón dice «Pago disponible muy pronto» y está deshabilitado; activar hoy es `fijar_plan_club()` desde el servidor. Se llega desde la fila «Premium» del detalle del club (integrantes) y desde «Ver Premium» en las cuatro pantallas que explican que algo es Premium. Lógica en `src/utils/premiumClub.js`.

**Si el club deja de pagar (migración 213).** El cron `futfinder-vencer-premium` (minuto 7 de cada hora, `procesar_vencimientos_premium`) hace dos cosas. Al vencer `premium_hasta` avisa una vez a los admins (`club_premium_vencido`, marca `clubs.aviso_vencimiento_at`); el club sigue Premium 7 días de gracia. Cumplida la gracia, `aplicar_pausa_club`: deja 2 admins y 2 capitanes (los marcados y los más activos; el resto baja a jugador), pone en pausa (`club_members.congelado`) a los menos activos sobre 15, avisa a cada uno (`club_pausa`) y pasa el club a gratis. Actividad = partidos del club en 60 días con asistencia en la nómina o inscripción (`actividad_en_club`); en empate se pausa al más nuevo. `plan_de_pausa_club` es una sola consulta (sin temporales: PostgREST lee en transacciones de sólo lectura). Durante la gracia el admin ve el plan en `ClubPremiumScreen` y marca a quién mantener (`proteger_integrante` → `club_members.protegido`). En pausa: no ocupa cupo (`check_club_limits` no lo cuenta), no escribe en el chat del club ni se inscribe (disparadores `trg_en_pausa_no_escribe`, `trg_en_pausa_no_se_inscribe`), ve un aviso en el club, el chat del club le queda en solo lectura con la explicación (`getThreadAccess`, motivo `en_pausa`) y aparece «En pausa» en Integrantes. Todo conteo de integrantes de la app deja fuera a los pausados (`.eq('congelado', false)` en `services/clubs.js`, `integrantesActivos` en portada y encabezado); la guarda es `src/services/__tests__/pausadosNoOcupanCupo.test.js`. Renovar (`fijar_plan_club` premium) quita todas las pausas; si alguien se va y hay cupo, vuelve el pausado más activo (`trg_pausa_cupo_liberado`). `congelado` y `protegido` no los escribe el cliente: sin UPDATE de esas columnas y un disparador sin `security definer` anula el INSERT de tabla.

**Los clubes no tuvieron plan entre el 2026-10-02 y la 208 (migración 152, aplicada en producción ese día con su arnés en 7/7).** Se retiraron los planes Estándar (gratis) y Premium (de pago): la pantalla `ClubPlans`, la insignia GRATIS/PREMIUM de la cabecera del club, la tarjeta «Desbloquea Premium», el chip «Premium» del resumen y la sección «Mi Plan» de Ajustes. Lo único que el plan hacía de verdad era elegir el tope de `check_club_limits()`; ahora el tope es uno solo para todos —26 integrantes y 3 administradores, lo que antes era Premium, para que ningún club perdiera nada— y la columna `clubs.plan` se borró. En el cliente el número vive en `src/utils/clubLimits.js` (`CLUB_LIMITS`) y `cuposDelClub()` en `clubsHomeTasks.js`. `verificado` no tenía que ver con el plan y sigue igual. Las versiones nativas instaladas antes de este cambio piden `plan` en sus consultas de clubes y PostgREST las rechaza: hay que repartirles una versión nueva.

Una persona puede integrar hasta tres clubes y una sola vez cada club. Los topes del club dependen de su plan (ver arriba, migración 208); triggers validan topes, y desde la migración 130 toda escritura de la nómina se serializa por club y por jugador —en ese orden— antes de contar: sin eso, dos aceptaciones simultáneas pasaban el tope del club, dos altas del mismo jugador pasaban el máximo de tres clubes y dos administradores podían salir a la vez dejando el club sin ninguno. El administrador siempre puede gestionar club, miembros, fotos, desafíos y mensajes importantes; miembros leen y escriben el chat del club. Desde la migración 119, nueve de esas acciones (ver [Permisos del club](#permisos-del-club-migración-119)) son DELEGABLES por rol (capitán/jugador) o por integrante — el default con el que nace un club sigue siendo el mismo de siempre (sólo el admin, salvo capitán con la alineación), así que nada cambia hasta que un administrador entra a «Permisos de club» y lo cambia a propósito. Un desafío pendiente por par de clubes y la expiración a siete días se controlan en base de datos.

## Ciclo formal de desafíos (en construcción)

La migración 41 abre el ciclo formal: trece estados con transiciones autorizadas, plazos de negociación y prórroga, cupos por club, método de inscripción y la guarda de base de datos contra desafiar a un club propio. Las reglas viven en `src/services/clubChallengeRules.js`, con `desafio_reglas()` como espejo en PostgreSQL. Ver [Reglas de negocio](../producto/reglas-de-negocio.md). **Retar no pasa por una RPC**: no existe ninguna `crear_desafio` en las migraciones ni en `src/`. `createChallenge()` (`src/services/clubChallenges.js`) hace un `insert` directo en `club_challenges`, que nace `pendiente` por el default de la columna y lo autoriza la política `club_challenges_insert` (desde la 119, por el permiso `pubChallenge`); rechazar (`respondChallenge(id, false)`) y cancelar (`cancelChallenge()`) son `update` directos con el estado esperado en el `.eq`, y sólo aceptar pasa por una RPC, `aceptar_desafio()`.

La 42 agrega el chat grupal `challenge:<id>` con todos los administradores de ambos clubes y la RPC `aceptar_desafio()`, que abre el plazo de negociación con hora de servidor.

La 43 pone a correr ese tiempo. `procesar_vencimientos_desafios()` corre por `cron` cada cinco minutos y aplica, sobre cada fila y con el estado esperado en el `where`: pendiente de más de siete días a expirado, negociación vencida a prórroga de 24 h, prórroga vencida sin dos «Sí» a sin acuerdo, y el paso del partido publicado a en juego y a esperando resultado. `refrescar_desafio()` hace lo mismo sobre una sola fila para que la pantalla no espere al cron. Responde la prórroga un administrador por club —`club_challenge_extension_replies` con `unique (challenge_id, club_id)`—, un «No» cierra el desafío en el acto y dos «Sí» reabren la negociación borrando las respuestas de la prórroga cerrada. La propuesta oficial vive en `club_challenge_proposals`, es idempotente por `client_token`, admite una sola pendiente por desafío y la puede leer cualquier integrante de los dos clubes, no sólo los administradores.

La 43c exige que la propuesta traiga la cancha ubicada en el mapa: `matches.latitud` y `longitud` son NOT NULL, así que una propuesta sin coordenadas nacía imposible de aprobar. `ClubProposalScreen` usa `LocationAutocomplete` —el mismo buscador de `PublishMatchScreen`— y las coordenadas se validan otra vez en el servidor, por tipo y por rango. La 43d cierra en `rechazar_propuesta()` el mismo hueco de doble pertenencia que ya cubría la aprobación.

La 44 cierra el ciclo hasta la publicación. `aprobar_propuesta()` verifica, crea el partido y avisa dentro de una sola transacción: exige ser administrador de un club del desafío distinto al proponente **y** no pertenecer al club proponente en ningún rol, crea el `matches` con `cupos_totales = 2 × cupos_por_club`, pasa el desafío a `publicado` y avisa a todos los integrantes de los dos clubes con `club_match_published`. Volver a pulsar aprobar devuelve el mismo partido en vez de crear otro. El botón de aprobar vive en `ClubProposalScreen`, no en la barra del chat: «Revisar propuesta» lleva allí, porque publicar un partido sin haber leído cancha, hora, cupos y cuota sería demasiado fácil de pulsar por accidente.

El partido entre clubes es privado hasta que termina: sólo lo ven los integrantes de cualquiera de los dos clubes, con o sin rol de administrador, y para ellos aparece en Inicio, Partidos y mapa, con dirección exacta y «Cómo llegar». Para todos los demás no existe. Al finalizar, lo único público es el resultado en el historial del club: clubes, día, marcador y V/E/D. Ver [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md).

El partido publicado tiene tarjeta propia (`ClubMatchCard`): borde y halo verdes, franja «PARTIDO DE CLUBES», escudos y nombres de los dos clubes con VS, la fecha con más peso y CTA «Ver partido». Aparece en Partidos, en el detalle y en una sección propia de Inicio, «Tu club juega», que es la primera de la pantalla y sólo la ven los integrantes de alguno de los dos clubes. Muestra HASTA TRES partidos por venir —el primero en tarjeta completa y los siguientes compactos—, no sólo el más próximo: quien pertenece a dos clubes tiene dos calendarios. Los pide `listPartidosDeMisClubes()`, club por club a la base, y NO de la tanda general de `listOpenMatches()`: esa trae los N partidos abiertos más próximos de toda la app, así que los partidos ajenos se comían la ventana, y como pide sólo `'abierto'` el partido desaparecía de Inicio al llenarse la nómina. Inicio recarga con `useFocusEffect`, no sólo al montarse: el navegador de pestañas deja la pantalla montada y un partido publicado durante la sesión no llegaba a aparecer. `seleccionInicio()` decide destacados y resto a la vez para que el mismo partido no salga dos veces, y deduplica el partido entre dos clubes míos, que llega dos veces por pedirse por club. Los cupos NO se muestran como compartidos: «9 cupos para tu club» a los integrantes y «9 cupos por club» al resto, siempre desde `cupos_por_club`.

U3 está cerrada y sus migraciones 44e y 45 quedaron aplicadas en producción el 2026-08-13. `ClubMatchRosterScreen` muestra las dos nóminas, «X de Y inscritos de tu club», inscripción por llegada o postulación, confirmación/rechazo por un administrador del club del jugador, salida y retiro de postulación. Se refresca con Realtime para INSERT/UPDATE y sondeo de respaldo para DELETE/reconexiones. Proponer y aprobar preguntan por una reserva voluntaria con «No» predeterminado; la aprobación presenta un resumen final. Una reserva impedida no aborta la publicación y genera `club_match_reserva_omitida` sólo para la persona afectada. Las pruebas automatizadas y de esquema están completas.

La comprobación manual autenticada se hizo el 2026-08-13 con dos sesiones simultáneas y pasó: ambas cuentas ven las dos nóminas con los `username` reales y el conteo correcto por club; salir libera únicamente el cupo del club de quien se va y la otra sesión se actualiza sola por el sondeo de respaldo, sin recargar; inscribirse dos veces devuelve «Ya estabas en la nómina» y deja una sola fila. Los permisos de administración están cubiertos por el servidor y no por la interfaz: en un partido `orden_llegada` nadie queda `pendiente`, así que los botones de confirmar/rechazar no se dibujan, y quien lo demuestra es `45_inscripcion_por_club_test.sql` (caso 9: el administrador del club rival no puede confirmar; caso 11: nadie se confirma a sí mismo). El corte de 720 px se comprobó en Chrome a 390 × 845: las dos nóminas se apilan sin cortes ni superposiciones, los conteos y los `username` se leen completos y el botón de acción queda alcanzable bajo las listas. **U3 está cerrada desde el 2026-08-13.** Lo único que no tiene evidencia es el render nativo en un dispositivo físico; lo verificado es web a 904 px y a 390 px.

**El único administrador de un club no espera a nadie** (migración 292, sin aplicar en producción): en «Selección de administradores», al postular entra directo si queda cupo. Si hay otro administrador, lo confirma él: la regla de no confirmarse a uno mismo sigue igual.

La interfaz de esta pantalla se acepta como funcional pero **no definitiva**: se priorizan lógica, permisos, estados y flujos, y el rediseño visual es un trabajo posterior y explícito. Ver [la decisión del 2026-08-13](../decisiones/2026-08-13-funcionalidad-antes-que-rediseno.md).

La consulta de la nómina se arma en `src/utils/nominaQuery.js` y sus columnas se contrastan con `supabase/schema.sql` y las migraciones en una prueba. Es la corrección de un fallo real: la nómina pedía `profiles.nombre`, columna que no existe, y PostgREST rechazaba la consulta entera con 400 y `42703`. El nombre visible sale de `username`, que es el único identificador de persona en `profiles`. Además, `getNominaPartido()` ya no traduce un fallo de esquema a lista vacía: devuelve `data: null` con el error, y `ClubMatchRosterScreen` distingue «no hay nadie inscrito» de «no se pudo cargar» —en el segundo caso no dibuja conteos, listas ni botón de acción, sólo el aviso y «Reintentar»—, porque un «0 de 7» con las listas en blanco y «Inscribirme» a quien ya estaba dentro se ve igual que un partido vacío.

U4.4 —cambios negociados— quedó desplegada el 2026-08-13 con la migración 46. Publicado el partido, ningún club lo edita solo: un administrador pide el cambio desde el hilo de negociación (`ClubMatchChangeScreen`, con el valor actual al lado del propuesto y sólo viajando lo que de verdad cambia) y un administrador del club CONTRARIO lo acepta o lo rechaza desde `CambioPartidoCard`. Mientras la solicitud está pendiente el partido conserva sus valores. Se negocian hora, cancha y cuota; el plazo es de 2 horas antes del encuentro y lo calcula PostgreSQL, mirándolo al pedir y otra vez al responder. Quien propone no responde lo suyo, ni otro administrador de su club, ni quien pertenezca al club proponente en cualquier rol. Rechazar admite un motivo opcional y queda registrado en el chat con el club y el `username` del administrador. Las reglas viven en `src/utils/cambioPartido.js` y los argumentos de las RPC en `cambioRpc.js`, los dos puros y probados; los componentes no deciden nada. El hilo se refresca solo con `crearSondeo` cada 15 segundos: `club_match_changes` y `club_challenge_events` no están en Realtime, así que sin eso la sesión de quien pedía el cambio seguía viendo «pendiente» después de que el rival respondiera. A quien pidió el cambio se le dice «Esperando la respuesta de X», no la razón interna por la que no tiene botones. Los NOMBRES de los dos clubes salen del partido pasado por `withClubs()`, nunca de la fila del desafío: ni `getChallenge` (`select('*')`) ni `refrescar_desafio` (devuelve `club_challenges` a secas) traen los clubes embebidos, y derivarlos de ahí daba siempre vacío. Es además la misma fila con la que `accionesDeCambio()` decide los botones, así que texto y permisos no pueden discrepar. **U4.4 está cerrada desde el 2026-08-14**, con la comprobación manual aprobada: dos sesiones a la vez, solicitud de cuota, el proponente lee «Pediste un cambio» y «Esperando la respuesta de chatgpt2», el rival la ve aparecer sola con «chatgpt pide un cambio» y los dos botones, rechaza, y la tarjeta desaparece sola en la otra sesión con su evento en el chat. El partido conservó sus valores. Lo único sin evidencia sigue siendo el render nativo en un dispositivo físico: todo lo comprobado es web.

La Tarea 5.1 —cancelación del encuentro y sanción del club— tiene la migración 47 **aplicada en producción el 2026-08-14**, con el arnés `47_cancelacion_y_sancion_test.sql` en 25/25 contra el esquema ya aplicado, la 47b cerrando el `EXECUTE` de su función de trigger y `send-push` redesplegada en su versión 7. La comprobación manual con las dos cuentas se hizo y **encontró un fallo de interfaz**, ya corregido: en el hilo de un encuentro cancelado, la barra sobre el compositor mostraba «Club sancionado» con el motivo de una sanción ANTERIOR del club —por otro encuentro— justo donde se lee el motivo de esta cancelación. El servidor tenía el dato bien; el fallo era el orden de `getChallengeCta`, que preguntaba por la sanción antes de mirar si el desafío ya estaba cerrado. **El estado cerrado manda sobre la sanción**: en un desafío cerrado no hay ninguna acción que la sanción pueda impedir, así que se muestra su propio estado, y donde la sanción sí bloquea algo su motivo nunca va suelto —lleva delante «Tu club está sancionado:», porque un motivo sin sujeto se lee como el del hilo en el que está pintado—. **U5.1 está cerrada desde el 2026-08-14**, con la comprobación manual aprobada en dos pasadas y dos sesiones simultáneas. La primera verificó el fondo: cancelar dentro de las 2 horas sancionó al club 14 días, que no pudo enviar ni recibir desafíos mientras su partido ya publicado seguía activo; cancelar con anticipación avisó de que no habría sanción y no dejó ninguna; el motivo quedó en el evento del chat y en el detalle del partido, con la nómina disponible; y el Trust Score de las dos cuentas se quedó en 100. La segunda confirmó el arreglo: la zona inferior del hilo cancelado dice «Cancelado» y ya no repite el motivo de la otra sanción, la advertencia de la sanción del club sigue visible arriba y separada, enviar un desafío con el club sancionado se rechaza con «Tu club está sancionado hasta el 28/08/2026 y no puede enviar desafíos», y el hilo de control conserva su propio motivo y su evento de sanción. Lo único sin evidencia sigue siendo el render nativo en un dispositivo físico: todo lo comprobado es web. Un administrador de cualquiera de los dos clubes cancela el encuentro publicado sin aprobación del rival, desde la hoja «Acciones del partido» del menú «⋯» del hilo (hasta el 2026-11-26 era una barra fija ARRIBA del hilo; ver *Rediseño de Clubes*). El motivo es OBLIGATORIO —`club_sanctions.motivo` es `not null` con `check (length(trim(motivo)) > 0)` y la RPC rechaza el motivo en blanco antes de tocar nada—, queda en `matches.motivo_cancelacion`, en `club_challenges.motivo_cierre` y en el evento del hilo, y lo leen el club rival y los jugadores inscritos. El partido NO se borra: cambia a `cancelado` conservando chat, nómina e historial, reutilizando la lógica de la 34 pero **no** su función, porque `cancel_match()` descuenta Trust Score al organizador y en un partido de clubes ése es sólo el administrador que un día aprobó. Con más de 2 horas de anticipación no hay sanción; dentro de las 2 horas previas —y también con el partido ya empezado, que da diferencia negativa— el CLUB queda 14 días sin poder crear, aceptar, proponer ni aprobar desafíos nuevos, y **ninguna persona pierde un solo punto de Trust Score**. Quien administra los dos clubes no puede cancelar: la sanción recae sobre un club concreto y no hay forma de decidir cuál, el mismo conflicto de doble pertenencia que cierran la 43d y la 46. Los partidos que el club sancionado ya tenía publicados se conservan y se juegan (decisión C3 del plan): cancelarlos castigaría al club rival y a los inscritos, que no hicieron nada. Las reglas del cliente viven en `src/utils/cancelacionEncuentro.js`, puro y probado, y `CancelarEncuentroBar` no decide nada; la advertencia de la sanción se lee ANTES de confirmar, y sin hora legible se advierte igual, porque prometer «sin sanción» y que la haya es peor que lo contrario. La Tarea 5.2 —incomparecencia y revisión— tiene la migración 47c **aplicada en producción el 2026-08-15**, con los tres arneses en verde contra el esquema ya aplicado (47c 26/26, 47 25/25, 47b 5/5) y `send-push` en su versión 8. **U5.2 está cerrada desde el 2026-08-17**, con la comprobación manual de dos cuentas aprobada sobre `90e8f92`: las dos solicitudes de revisión, el congelamiento, la resolución intermedia y la restauración final se propagaron solas dentro del sondeo de 15 segundos, sin recargar ninguna sesión. El desafío volvió a `en_juego`, las dos sanciones quedaron `retirada` sin borrarse, no quedaron sanciones activas ni revisiones pendientes, y hay dos eventos y dos avisos de resolución sin duplicados. Con la 5.1 cerrada el 2026-08-14, **la Fase 5 queda cerrada**. Lo único sin evidencia sigue siendo el render nativo en un dispositivo físico: todo lo comprobado es web. La primera pasada encontró un fallo real de sincronización entre sesiones, corregido antes de cerrar: el hilo leía las sanciones, los informes y las revisiones sólo al montar y después de una acción PROPIA, así que tras la acusación cruzada el club acusado no veía «Solicitar revisión» hasta recargar la página. La premisa venía de la 47 —una sanción sobre mi club sólo podía nacer de que mi propio club cancelara algo, y por eso estaba excluida del sondeo «a propósito»— y la 47c la invirtió: informar deja la sanción sobre el club CONTRARIO, pedir la revisión congela el desafío para los dos, y **la resolución no la hace ninguna de las dos sesiones**, la ejecuta `service_role` desde el panel. Ahora el expediente entero entra en el mismo sondeo de 15 segundos que ya cubría la bitácora y los cambios de partido, junto con la fila del desafío, que se relee con `getChallenge` y no con `refrescar_desafio` porque esa RPC escribe. Todo lo que se refresca pasa por `refrescarDesafio`, incluidas las acciones propias, para que no queden dos caminos para el mismo dato. Las tres lecturas viven en `src/utils/expedienteSancion.js`, que recibe el cliente por parámetro —`clubSanctions.js` sólo le ata el de Supabase—, y eso es lo que permite que `expedienteSancion.test.js` recorra los cargadores reales y el sondeo real con dos sesiones y la RLS de la 47c aplicada a mano, en vez de pasarle la sanción a la función que decide el botón. Una rebanada que no se pudo leer conserva la que ya estaba en vez de vaciarse —si no, cada corte de red apagaría el botón— y sin novedades el expediente devuelve el mismo objeto para que la barra no se recalcule sola cada quince segundos. Cuando el estado del desafío cambia se vuelve a pedir `getThreadAccess`, que es lo que deja el compositor de solo lectura mientras dura el congelado. Informar una incomparecencia sólo se puede desde la hora del partido y hasta 24 horas después: el borde de abajo impide «informar» que alguien faltó a un partido que no ha empezado, y el de arriba cierra la denuncia tardía, que es la que no se puede comprobar. Informa un administrador contra el OTRO club, uno por partido y por club acusado, así que los dos pueden acusarse y cada acusación se revisa por separado. La sanción nace `provisional`: bloquea desde el primer momento —si esperara a la revisión no serviría de nada— pero se llama así porque todavía no la miró nadie, y el aviso lo dice. **Informar no congela nada**; el desafío pasa a `bloqueado_sancion` cuando alguien pide la revisión y vuelve a su estado exacto cuando se resuelve la última pendiente, con cualquiera de las dos decisiones. Mientras tanto el hilo queda de solo lectura —`bloqueado_sancion` no está en los `estados_activos` que mira `chat_puede_escribir_desafio()`— y la conversación se conserva entera. Retirar la sanción no borra su fila: la marca `retirada`. **La resolución esperó a la moderación y hoy sí tiene interfaz.** Al cerrar la 5.2, `resolver_revision_sancion` sólo la ejecutaba `service_role` desde el panel de Supabase, y por eso quedó anotado como P1. Lo cerró la **migración 151** (2026-10-01), que construyó la pieza de moderación: el padrón `public.moderadores` —nació vacío y sin políticas ni privilegios de cliente, así que nombrar a alguien es un `insert` desde el panel—, `es_moderador()`, `moderacion_cola()`, `moderacion_resolver_revision()` y `moderacion_reabrir_resultado()`; las tres funciones vuelven a comprobar el padrón por su cuenta. `ModeracionScreen` (`src/services/moderacion.js` y `src/utils/moderacion.js`) la usa: se llega desde Ajustes → Moderación y **esa entrada sólo se dibuja para quien está en el padrón**, pero esconderla es cosmético, la autoridad es el servidor. La cola trae cuatro listas —las revisiones de sanción, los resultados en disputa y los reportes de usuario sin mirar desde la 151, y los recintos esperando revisión desde la **164**—: la pantalla resuelve la primera (retirar o mantener la sanción), reabre la segunda y deja aprobar la cuarta; los reportes de usuario se resuelven desde la migración 194 (descartar, advertir, quitar el contenido o suspender). Según [Pendientes](../operacion/pendientes.md), desde el 2026-10-14 modera sólo Vicente, con una fila en el padrón. Quien modera no pertenece a ninguno de los dos clubes —eso es lo que lo hace imparcial— y por eso no ve el hilo del desafío, sólo el expediente que `club_sanction_reviews.contexto` copió al pedir la revisión. **Quién puede responder un reto lo decide una sola regla**, `src/utils/permisosDesafio.js`, y las dos pantallas que lo preguntan usan esa. Antes cada una lo resolvía por su cuenta y las dos se equivocaban con una cuenta que administra VARIOS clubes: «Avisos» comparaba `getMyClub()` —el primer club por `joined_at`— contra `clubRetadoId`, así que sólo el club más antiguo mostraba botones; y «Desafíos» deducía el rol de `listMembers(clubId)` sin distinguir «no soy admin» de «no pude averiguarlo», porque descartaba el `error` del servicio y un usuario nulo daba el mismo resultado. Lo encontró la comprobación manual de la 5.2: el aviso de un reto nuevo llegaba sin acciones mientras uno viejo —dirigido justamente al primer club— sí las conservaba. Ahora `getMisClubesAdmin()` trae todas las membresías administrativas en una consulta y devuelve `null` cuando falla, que **no** es lo mismo que `[]`: la bandeja lo dice en pantalla en vez de esconder los botones en silencio. Las dos secciones de la bandeja no se deciden igual —en «Recibidos» manda el club retado y en «Enviados» el retador—, y eso también está probado. U3 se desplegó en el orden 44e y después 45. El recorrido completo de las trece transiciones, con qué pieza mueve cada una y qué reglas no se pueden romper, está en [la decisión del 2026-08-17](../decisiones/2026-08-17-ciclo-desafios-clubes.md). El flujo antiguo sigue vivo: los desafíos en estado `aceptado` conservan su conversación directa entre dos administradores, permitida por `chat_valid_club_challenge_dm()`.

La Tarea 6.1 —resultado del encuentro— tiene las migraciones 48 y 48b **aplicadas en producción el 2026-08-17**, con `48_resultado_test.sql` en 19/19 contra el esquema ya aplicado, corrido dos veces (antes y después de la corrección 48b). Terminado el partido (`club_challenges.estado = 'esperando_resultado'`), un administrador de cualquiera de los dos clubes propone el marcador desde `ClubResultScreen` y marca quién llegó de verdad sobre la nómina ya cargada por U3: cada inscrito parte tildado como que asistió, y `proponer_resultado()` traduce lo que quede destildado a `no_asistio` sobre `attendees` (el resto, a `confirmado_gps`), reutilizando ese vocabulario en vez de inventar uno nuevo. Sólo un administrador del club CONTRARIO al proponente confirma o rechaza; aceptar cierra el desafío en `finalizado` y publica `matches.estado = 'finalizado'`, rechazar lo deja en `resultado_en_disputa` sin tocar ninguna estadística. `club_record()` e `historial_publico_club()` sólo cuentan `club_match_results.estado = 'confirmado'` — un resultado propuesto o rechazado no mueve el récord de nadie, y el historial público ya no devuelve el marcador nulo que la 44d dejaba pendiente. **Corregido el mismo día en la 48b**: la 48 dejaba a un club reabrir su propia disputa proponiendo de nuevo, contradiciendo la regla que ya vivía en `clubChallengeRules.js` («sólo la moderación puede reabrir una disputa; nunca se cierra sola») y en `getChallengeCta()`, que siempre mostró ese estado deshabilitado. `resultado_en_disputa` queda como un callejón sin salida para el club, del mismo tipo que `bloqueado_sancion`: sólo lo desatora la moderación —`moderacion_reabrir_resultado()`, migración 151, que devuelve el desafío a `esperando_resultado` y deja su evento en el hilo, sin aviso—, desde la cola «Resultados en disputa» de `ModeracionScreen`. Ojo: la **119** reescribió `proponer_resultado()` desde una copia anterior a la 48b y volvió a dejar abierta esa puerta hasta que la **159** la cerró de nuevo (y la 160 y la 161 repusieron las dos frases que la 119 también revirtió); el caso 11 del arnés de la 48 es el que la vigila. `ChatThreadScreen` ahora también carga el resultado activo del desafío —antes nunca se pedía, así que el CTA no podía distinguir «Registrar resultado» de «Confirmar resultado»— y se lo pasa a `challengeCtaContext()`. **La Fase 6 queda cerrada el 2026-08-17 con la Tarea 6.3**, que fue una auditoría del ciclo entero y no sólo un cierre administrativo. El recorrido durable —estados, piezas, reglas y pruebas— está en [la decisión del 2026-08-17](../decisiones/2026-08-17-ciclo-desafios-clubes.md), que es lo que hay que leer primero para entender el ciclo sin reconstruirlo. La auditoría encontró y corrigió cuatro incoherencias, tres de ellas invisibles para las pruebas que ya estaban en verde:

**Tablero abierto y sanciones (2026-12-28):** el tablero dejaba publicar y responder a un club sancionado, y el rechazo llegaba recién al aceptar. La app ahora lo avisa al entrar y esconde esas acciones; la migración 268 lo impide en la base y está **aplicada en producción (2026-12-28)**, 8/8 en local. Se publica con la modalidad del club por defecto y se puede abrir el perfil del rival antes de elegir. El panel «El rival no se presentó» se cierra sólo si el informe llegó.

**Ciclo completo repetido con dos cuentas en la base local (2026-12-27):** reto, chat, propuesta, cambio rechazado y aceptado, partido, resultado en disputa, reabierto y confirmado, y cancelación con sanción. Quedó distinto: «Quién llegó» va separado por club; quien confirma el marcador ve a quién dejaron como ausente; tras reabrir una disputa la asistencia se muestra cerrada, porque `proponer_resultado()` sólo escribe sobre quien sigue `inscrito`; el detalle muestra el marcador confirmado en vez de «VS»; y un club sancionado lo lee al abrir el formulario de desafío, no después de llenarlo. **267, aplicada el 2026-12-28 en producción:** el administrador inscrito (o en la lista de espera) recibía dos avisos por la misma cancelación; queda sólo `club_match_cancelled`, salvo que tenga `notif_clubs` apagado, donde conserva también `match_cancelled` para no perder el push.

1. **El aviso del rechazo contradecía la 48b.** «… rechazó el marcador propuesto para «X». **Propongan uno nuevo.**» — una instrucción que el servidor rechaza acto seguido, porque desde la 48b sólo la moderación reabre una disputa. Lo mismo el motivo de error al confirmar algo ya rechazado. La 48b corrigió la guarda y se olvidó de las dos frases que la gente sí lee. Las arreglan las migraciones **50 y 50b**; la 50b existe porque la 50 cambió «ya fue rechazado» por «quedó rechazado» y `48_resultado_test.sql` comprueba ese arranque en su caso 10: un arnés que se rompe sin que nada se haya roto enseña a ignorarlo.
2. **El partido entre clubes tenía dos puertas traseras.** `matches.id_organizador` de un encuentro entre clubes es el administrador que aprobó la propuesta, y eso lo dejaba pasar por dos RPC genéricas: `save_match_attendance()` (33) marcaba la asistencia con −15 de Trust Score por ausente y ponía `matches.estado = 'finalizado'` sin mirar `club_match_results` —un solo club daba por jugado el encuentro y castigaba a los jugadores del rival—, y `cancel_match()` (34) cancelaba penalizando al organizador y sin sancionar a ningún club, dejando el desafío apuntando a un partido cancelado. La interfaz ya no las ofrecía (`MatchDetailScreen` calcula `isOrganizer` con `&& !usaNominaClub`), pero eso es una convención del cliente, no una regla del servidor — el mismo razonamiento de la 44e y de la 48b. La **migración 50** las cierra con una guarda cada una, y su arnés comprueba que un partido NORMAL sigue funcionando exactamente igual. Es además la causa del síntoma que la 49 había tapado en la lectura: el «finalizado sin resultado confirmado» que el historial tenía que filtrar nacía justo ahí.
3. **Las tres burbujas del resultado tiraban su payload a la basura.** Decían «El resultado quedó confirmado» mientras el push del MISMO evento decía «chatgpt2 confirmó 3-1 en «…»»: el hilo al que ese push manda contaba menos que el push. Eran las únicas del ciclo que lo hacían —las de cambios (46), cancelación (47) y revisiones (47c) arman su frase con el payload en una utilidad pura—. Ahora salen de `textoResultadoPropuesto/Confirmado/Disputado` en `resultadoRpc.js`, con el club, el `username` y el marcador **anclado**: «3-1 (local-visitante)», porque el payload no dice qué club fue local y en un hilo donde están los dos un «3-1» suelto se lee al revés la mitad de las veces.
4. **El «tipo de partido» del historial era un valor por defecto disfrazado de dato.** Ni `club_challenges` ni `club_challenge_proposals` tienen nivel, y `aprobar_propuesta()` crea el `matches` sin ponerlo: los 7 partidos de clubes que existen están todos en `recreativo` por omisión, así que un encuentro competitivo se leía «Recreativo». Se dejó de mostrar —`historial_club()` sigue devolviendo la columna— y el nivel acordado quedó registrado como P3 en [Pendientes](../operacion/pendientes.md). **Resuelto después con las migraciones 156 y 157** (decisión de Vicente, 2026-10-14): el nivel **lo fija quien propone y no se negocia**, igual que la modalidad. `club_challenge_proposals.nivel` admite nulo —«no se eligió», no `'recreativo'`— y `ClubProposalScreen` lo ofrece como campo opcional («Nivel (opcional)»); el club rival lo ve antes de aceptar («Sin nivel declarado» si no se eligió) pero no lo contrapropone. `aprobar_propuesta()` (156) lo copia al `matches`, cayendo a `'recreativo'` sólo en esa tabla, que siempre tuvo ese valor por omisión. `historial_club()` (157) toma el nivel **de la propuesta y no del partido**: un encuentro anterior a la 156 devuelve `null` y la tarjeta no pinta nada, en vez de un «Recreativo» que nunca se eligió.

La 6.3 completó además lo que faltaba del historial: **«Ver todo» ya lleva al historial y no a la bandeja de desafíos**. `ClubHistoryScreen` (ruta `ClubHistory`) pide `historial_club()` con su tope real de 50 y reutiliza el servicio, la tarjeta y el resumen del perfil, sin duplicar ninguna regla; sólo aparece cuando hay más de tres encuentros. Las dos pantallas distinguen ahora **«no se pudo cargar» de «no hay partidos»** —el fallo de lectura mostraba «Aún no hay partidos en el historial», que es mentira sobre un club que sí jugó, el mismo error que la nómina cometió en la 45—. Y la tarjeta **no ofrece destino a quien no es del club**: al partido sólo entran los integrantes de los dos clubes (44d), así que a un externo el chevron le prometía un «este partido ya no está disponible».

La Fase 6 **queda cerrada del todo el 2026-10-21**: lo que faltaba era la comprobación manual en pantalla, y el ciclo entero se caminó con dos cuentas contra la base local —reto, aceptación, propuesta, aprobación, nóminas, resultado y confirmación—. Está en [Pruebas](../operacion/pruebas.md) con lo que se comprobó en la base y los cinco fallos que salieron. El recorrido del servidor ya estaba demostrado por `48_resultado_test.sql` 19/19, `49_historial_test.sql` 13/13 y `50_una_sola_puerta_test.sql` 8/8 contra el esquema aplicado; lo que el recorrido a mano agregó fue todo lo que esos arneses no miran: una pantalla que no abría, dos eventos sin frase, un texto que hablaba de un partido futuro que ya había terminado y un aviso que pedía confirmar algo confirmado.

La Tarea 6.2 —historial real y apagado de los fixtures— tiene la migración 49 **aplicada en producción el 2026-08-17**, con `49_historial_test.sql` en 13/13 contra el esquema ya aplicado. El perfil del club ya no muestra nada inventado: el historial sale de `historial_club()` y las estadísticas de `club_estadisticas()`, y los tres partidos de ejemplo («Deportivo Ñuñoa 1-0», «Atlético Maipú 2-3», «Los Cóndores 2-2») con su récord 1-1-1 se borraron junto al interruptor `DEMO_HISTORIAL` que los encendía en `__DEV__`. Con ellos se fue también el placeholder de la galería, que colgaba del mismo interruptor. **`historial_publico_club()` no se tocó**: su LEFT JOIN publica cualquier partido `finalizado` aunque nadie haya confirmado el marcador —y eso pasa de verdad, porque `save_match_attendance()` de la 33 pone `finalizado` sin mirar `club_match_results`—, así que la tarjeta lo pintaba como partido jugado con un «vs» donde va el score. `historial_club()` hace ese join INTERNO: sin resultado `confirmado` el encuentro no aparece. La proyección de la 44d se conserva tal cual porque su forma es el contrato que comprueba `44d_partido_privado_test.sql` (caso 15), y el caso 5 del arnés nuevo comprueba justamente que las dos sigan difiriendo. El MARCADOR SE LEE DESDE EL CLUB QUE SE MIRA, no desde el local: la misma fila «Club A 3-1 Club B» es «Victoria 3-1» en el perfil de A y «Derrota 1-3» en el de B, y quién fue local se dice aparte, en la línea de contexto de la tarjeta. La letra V/E/D se deriva de los dos números que la tarjeta pinta —no de la columna `resultado`— para que la insignia no pueda contradecir al marcador; una prueba comprueba que la derivación y el servidor coincidan en los cinco casos y desde los cuatro lados. `club_estadisticas()` envuelve `club_record()` en vez de copiar su `case` y agrega PJ, GF y GC, que el cliente no puede calcular sin mentir porque el historial viaja paginado; `getClubRecord()` se retiró de `clubResults.js` para no dejar dos caminos de cliente al mismo dato. La lógica vive en `src/utils/historialClub.js`, que recibe el cliente por parámetro —`clubMatches.js` sólo le ata el de Supabase—, y ahí se corrigió un corrimiento de día real: `new Date('2026-07-28')` es medianoche UTC y en Chile eso es el 27, así que la fecha se parte a mano. Hoy `club_match_results` está vacía en producción, de modo que todos los perfiles muestran el estado vacío —«Aún no hay partidos en el historial»— y quien demuestra el caso poblado es el arnés SQL.

## El tablero abierto de desafíos

Hasta la migración 112, desafiar era siempre 1 a 1: se elige un club rival
CONCRETO desde su ficha y se le manda el desafío a él. La 112 agrega un
segundo camino EN PARALELO, no en vez de él: un club publica que busca
rival —sin elegir a nadie todavía—, otros clubes cercanos responden, y el
que publicó elige una respuesta y descarta el resto. El ciclo formal de
arriba (pendiente → negociación → propuesta oficial → partido) no se
duplica: en el instante en que se elige una respuesta, la RPC
`aceptar_respuesta_desafio_abierto()` inserta una fila normal de
`club_challenges` y llama a `aceptar_desafio()` tal cual (migración 42) —
mismo hilo de negociación, misma propuesta oficial, mismo partido. El
truco de permisos: la fila nueva nace con `club_retador_id` = el club que
RESPONDIÓ y `club_retado_id` = el club que PUBLICÓ, porque `aceptar_desafio()`
exige que quien acepta administre el retado, y acá quien acepta —elige la
respuesta— es justamente el que publicó.

`club_open_challenges` (una publicación por fila, un club puede tener
varias a la vez) y `club_open_challenge_responses` (`unique
(open_challenge_id, club_id)`: retirar y volver a responder mueven el
`estado` de la MISMA fila, nunca crean una segunda) llegaron con la 112, sin
migraciones intermedias — a diferencia de la alineación, esta se implementó
completa de una vez porque el diseño (reusar `aceptar_desafio()` en vez de
duplicar su lógica) quedó claro antes de escribir la primera línea de SQL.

**Responder una publicación no avisaba a nadie hasta la 204** (2026-11-28,
lo encontró Vicente publicando con Los Papi Pasty y respondiendo con
SixSiete): el acceso «Desafíos» marcaba 1 pero la campana no traía nada. La
112 sólo avisaba lo que pasa después de elegir (`aceptar_desafio()`). La
migración 204 suma el tipo `club_open_challenge_response` y un disparador
que, cuando una respuesta queda `pendiente` (al nacer o al volver a
responder), avisa a los integrantes del club que publicó con permiso
`answerChallenge`. No excluye a quien respondió: si administra los dos
clubes, le llega igual. Tocar el aviso abre `ClubChallenges` con
`respuestasDe` = la publicación, directo en sus respuestas. **Aplicada en
producción el 2026-11-28**, con el arnés 5/5 contra el esquema aplicado, y
`send-push` redesplegada (versión 14) para respetar la preferencia de avisos
de clubes.

**Corresponde a un pedido explícito del usuario de construir la funcionalidad
de verdad** (mockup «FutFinder Desafíos»), tras preguntar y descartar dos
alternativas más chicas —redisño visual nada más, o un híbrido con sólo
búsqueda real—. El mockup de referencia trae «nivel del rival» y
«valoración» por club, y etiquetas «Revancha»/«Invicto» — **ninguno de los
tres existe en la base**, `clubMeta.js` ya lo documentaba antes de esta
migración («Hoy NO existe cálculo de nivel en la BD» / «Hoy no existe el
campo rating»), así que no se agregó ninguno de los tres: sería inventar un
dato, no traducir el diseño. Lo que sí es real y se usa tal cual: `modalidad`
(mismo vocabulario que `matches.modalidad`), la distancia real por comuna
(`distanciaEntreClubesKm`, el mismo cálculo de «Buscar rivales») y el
historial real V/E/D (`club_estadisticas()`, migración 49) — ambos
se piden por club candidato al armar la lista, no se inventan.

También se dejó afuera, todo documentado en el propio archivo de la
migración: **«pausar» una publicación** (no existe un estado intermedio,
sólo abierto/cerrado/cancelado/expirado — el ciclo 1 a 1 tampoco tiene
pausa), **«deshacer» una aceptación** (el ciclo formal no lo tiene una vez
en negociación, inventarlo acá sería una regla nueva), **el calendario con
«Entrenamiento»/«Fecha 4 · Liga Maipú»** del mockup (no existe ningún
concepto de entrenamientos ni ligas; tras aceptar se abre el chat de
negociación real, no un calendario que todavía no tendría nada que
mostrar), y del filtro del mockup: el calendario de rango de fechas y el
tope de «jugadores por equipo» (ningún dato respalda ninguno de los dos:
no hay cupos por publicación). Región, comuna y horario del filtro SÍ se
implementaron — no son fabricados: el club ya tiene región/comuna
registradas (`clubs.region`/`clubs.comuna`) y la hora sale de la propia
`fecha_propuesta`; sólo faltaba exponerlos como filtro. «Nivel del rival»
del filtro del mockup sigue afuera, como el resto de nivel/valoración.

`ClubChallengesScreen` se rediseñó una segunda vez porque la primera
versión (dos pestañas «Tablero abierto»/«Directos», tarjetas sin distancia
ni «Cerca», filtros en línea) **no calzaba con el mockup entregado** —
el usuario lo marcó explícitamente («no es el mismo diseño»), tanto en lo
visual como en la pestaña de más, que nunca se pidió. La versión actual es
una sola pantalla, sin pestañas: arriba un carrusel horizontal deslizable
(«Tus desafíos activos», con indicador de puntos) para las publicaciones
propias; abajo la lista de otros clubes, con tarjeta de candidato
(escudo, etiqueta «Cerca» real cuando `distanciaKm` está bajo 5 km,
distancia, chips de modalidad/fecha/zona, «Cierra en…» (7 días desde que se publicó, o la fecha del partido si es antes; con la fecha pasada no se lista) con color de alerta
si quedan menos de 24 h) que al tocarla abre una hoja de detalle con grilla
de datos (Formato/Cuándo/Zona/Cierra) y ahí mismo el mensaje + responder —
ya no un botón «Responder» aparte en la tarjeta. Los filtros (modalidad +
orden) también pasaron a una hoja propia en vez de chips en línea, igual
que en el mockup. **Directos** (recibidos/enviados de siempre, misma
lógica intacta) dejó de ser pestaña: pasó a vivir tras un ícono pequeño en
el header (con el contador de pendientes como insignia) que empujaba una
pantalla propia con su propio header — el mockup de referencia no modela
«Directos» en absoluto, así que ese ícono y esa pantalla fueron un agregado
nuestro para no perder el flujo 1 a 1 al sacarlo de las pestañas.

**«Directos» se quitó del todo, pedido explícito.** Los mismos avisos
(desafío recibido, aceptado, rechazado…) ya aparecen en «Actividad
reciente» de la portada de Clubes y se aceptan o rechazan desde Avisos
(`NotificationsScreen`), así que mantener una segunda puerta acá —el ícono,
el contador de pendientes y la pantalla `DirectosScreen`/`DirectosLista`—
era redundante. El ciclo formal 1 a 1 no cambió en nada: sigue viviendo en
`services/clubChallenges.js`, sólo se dejó de ofrecer un atajo duplicado
desde el tablero abierto.

**Avisos, dentro de un club, queda fijo en «clubes» — pedido explícito.**
Al entrar a `NotificationsScreen` desde «Actividad reciente» (con `clubId`
en la ruta), los chips de categoría («Todos»/«Clubes»/«Partidos»/«Social»)
se ocultan y el filtro queda forzado a `clubes`, filtrado además por
`avisoDelClub()` para que sólo aparezcan los avisos de ESE club: entrar
desde la portada de un club y encontrar ahí un aviso de un partido casual o
de una amistad contradecía lo que «Actividad reciente» ya prometía mostrar.
Sin `clubId` (entrando por el ícono de campana de cualquier otra pestaña)
los chips y las cuatro categorías siguen enteros.

**Crear un partido de club se pide desde Inicio, no desde `ClubDetailScreen`.**
El botón «Crear partido de club» de `MyClubCard` (Inicio) abre una hoja
propia con dos opciones —«Buscar rival» (va a `ExploreClubs` en modo rival)
y «Desafío abierto» (va a `ClubChallenges` con `abrirPublicar: true`, el
borrador en blanco del tablero)— que reemplaza la hoja que antes vivía en
`ClubDetailScreen`. Esa pantalla («Ver club») dejó de ofrecer «Crear
desafío» y la bandeja «Desafíos» por completo: es sólo para ver el club,
no para crear nada nuevo. Retar a UN rival puntual sigue existiendo ahí
(«Desafiar a este club» mirando otro club, «Buscar rivales» para un
integrante del propio) porque es distinto de «crear un partido para mi
club» — no compite con las dos opciones de Inicio.

`cierraEnLabel`/`esCerca`/`cierraPronto` (`openChallengeBoard.js`) calculan
esos tres datos de verdad a partir de `created_at`/`distanciaKm` — nunca
inventados. Una diferencia deliberada que se mantiene frente al mockup:
el escudo de respaldo sigue siendo el ícono `Shield` genérico (igual que
en el resto de Clubes), no las iniciales con color por club del mockup —
reintroducir eso habría fragmentado visualmente lo que la unificación de
estética de toda la app recién había resuelto. `ClubChallengesScreen` usa
los tokens `reservas`/`radios`/`medidas`/`fuentes`
(la paleta única de toda la app) más `temaDeClub(clubActual)` para el
acento de color del club, igual que el resto de Clubes ya rediseñado.
Publicar, editar, ver respuestas y aceptar/rechazar exigen
`soyAdminDeEsteClub` (`clubesAdmin.includes(clubId)`, la misma fuente que
`getMisClubesConPermiso(['pubChallenge','answerChallenge'])` llena desde la
migración 119); un
jugador ve el tablero pero sólo navega, no publica ni responde — la RLS de
la 112 ya lo exige del lado del servidor, la interfaz sólo deja de mostrar
un botón que el servidor rechazaría.

Tercera corrección, sobre filtros y el formulario de publicar: el usuario
marcó que ninguno de los dos calzaba con lo entregado. La hoja de filtros
ganó Región y Comuna (mismo `PickerSheet` que ya usa Partidos, con
`REGIONES`/`getComunasOfRegion` de `regiones-chile.js`) y «Horario
posible» (dos topes de hora con +/−, igual que el mockup); «Ordenar por»
se sacó de la hoja — vive sólo como el botón aparte junto a «Filtros» que
ya existía, sin repetirse dos veces. El formulario de publicar/editar
ganó un subtítulo real bajo el título (`{club} · admin` al publicar,
`Publicada hace {N} · {M} respuestas` al editar, con `haceCuanto()` y el
conteo real de `club_open_challenge_responses`) y una línea de resumen en
vivo antes del botón (`Fútbol 7 · 25/12/2026 20:00 · Cancha X`, o «Completa
la fecha y hora para continuar.» si falta algo) — igual función que el
`formSummary` del mockup, pero con los campos que de verdad existen acá:
sin «cancha obligatoria» (en el ciclo 1 a 1 la zona/cancha también es
opcional, `ClubChallengeScreen.js`; volverla obligatoria sólo acá habría
sido una inconsistencia nueva) y sin la máscara de fecha en vivo del
mockup (deliberado desde la primera versión: el ciclo 1 a 1 valida al
enviar, no en vivo, y tener dos maneras de escribir la misma fecha en la
misma app sería peor que no calzar con el mockup en ese detalle).
Las tarjetas de «Tus desafíos activos» también pasaron a mostrar el
estado real («Publicado» / «Sin respuestas») y el CTA con el conteo real
(«Ver 4 respuestas» en vez de «Ver respuestas» siempre), en vez de un
badge «Publicado» fijo que no decía nada.

## La portada de Clubes y sus tareas

Las reglas viven en dos módulos puros y probados; `ClubsHomeContext` sólo ata servicios y ordena rondas. `clubsHomeSources.js` decide QUÉ FILAS entran y `clubsHomeTasks.js` las convierte en tareas y calcula el badge.

Una tarea está `abierta`, `vencida` o `resuelta`, y el vocabulario terminal es UNO POR TABLA porque las tres usan palabras distintas: un desafío queda `sin_acuerdo`, una propuesta `caducada` en femenino y un cambio `caducado` en masculino. Lo resuelto NO se dibuja —un desafío `finalizado` o un cambio `aceptado` salieron bien y pintarlos «vencida» diría que algo falló—; lo vencido se dibuja apagado y **no suma al badge**, que cuenta sólo tareas con acción.

Los desenlaces duran **siete días** en la portada (`DIAS_DESENLACE_VISIBLE`). La ventana no es cosmética: `listChallengesForClub()` devuelve el historial completo del club, sin límite, así que sin acotarla cada cierre se quedaría en pantalla para siempre.

De los cuatro cierres malos de un desafío recibido sólo entra `sin_acuerdo`, y los otros tres quedan fuera por motivos distintos. `expirado` no se le muestra al retado porque la migración 43 avisa sólo al retador y lo argumenta —«el retado nunca respondió, y avisarle de algo que decidió ignorar es ruido»—; `rechazado` lo decide el propio retado; y `cancelado` no escribe fecha de cierre y describe otra cosa, un encuentro ya publicado que se canceló. La ventana de `sin_acuerdo` se ancla en `prorroga_vence_at || negociacion_vence_at`, el plazo que corría al cerrarse, porque la 43 no toca `responded_at` en ninguno de sus dos caminos. Del cambio de partido entra el `caducado`; por eso la portada pide `getCambiosDelPartido()` y no `getCambioPendiente()`, que filtra por `'pendiente'` en la base.

De las propuestas entra la `pendiente` y la `rechazada` **que propuso el club propio**, dentro de la misma ventana: responder una propuesta le toca al club que NO la propuso (43:1078), así que un rechazo de propuesta ajena lo decidió uno mismo. Para alcanzarlo, la portada pide la propuesta de los desafíos en `esperando_aprobacion` y también en `negociacion`, que es donde CAE el desafío cuando una propuesta se rechaza (43d:130).

**`caducada` no se cablea, y es una desviación deliberada.** Las tres únicas escrituras de ese estado —`44:329`, `44b:438` y `45:855`— son la misma sentencia dentro del RPC de aprobación: las demás propuestas del desafío quedan caducadas cuando una se aprueba. No hay cron ni plazo que lo produzca, de modo que una propuesta `caducada` implica que otra se APROBÓ y el partido se publicó. Mostrarla como vencida diría que la negociación falló justo cuando terminó bien. Su texto sí está escrito y probado, por si una reparación manual en la base deja una suelta, que es el caso que el comentario de la migración 44 dice estar cubriendo.

**Los accesos rápidos son siete, y dicen a dónde van.** `QuickActionGrid`: Alineación, Desafíos, Buscar rivales, **Calendario**, Integrantes, **Chat del club** y Permisos de club (este último sólo con `can.gestionarPermisos`). El tile del calendario se llamaba «Próximo partido» y abre `ClubMatchCalendar`, que lista los encuentros pasados y los que vienen; seguía diciéndolo incluso en un club sin ninguno, así que ese nombre quedó reservado para la tarjeta que sí abre un encuentro concreto. «Chat del club» es nuevo en la grilla: el hilo `club:<id>` existía sólo detrás de un icono de globo sin texto dentro de Integrantes —había que adivinar que la conversación del club vive dentro de la nómina—, y ese icono además no tenía nombre ni rol en el árbol de accesibilidad.

**El badge del tile «Desafíos» cuenta lo que hay en su destino.** Contaba los desafíos DIRECTOS recibidos: el número era correcto y el destino también —el tile abre el tablero abierto—, pero la pareja no, porque desde la migración 112 esa pantalla ya no tiene bandeja de directos. Prometía trabajo pendiente y llevaba donde no estaba, el mismo defecto de los hallazgos 1 y 2; además esos desafíos ya tienen su propia tarjeta en «Pendiente para ti». Ahora cuenta las **respuestas que esperan decisión en las publicaciones del club** (`countRespuestasPendientes()`, `services/clubOpenChallenges.js`), que es lo único pendiente que de verdad vive ahí y que hasta ahora sólo se descubría entrando. Sólo `estado = 'pendiente'` y sólo de publicaciones `abierto`: el `respuestasCount` de `listMyOpenChallenges()` cuenta todo lo que no se retiró —aceptadas y rechazadas incluidas— y sirve para rotular «Respuestas (3)» en la tarjeta, no para prometer tres decisiones. Son dos consultas planas y ningún embed, por el mismo motivo que `nominaQuery.js`: un embed mal nombrado no degrada, PostgREST rechaza la consulta entera con 400 y se cae la portada. Sin la migración 112 devuelve 0 y el badge no se dibuja. El rótulo que oye un lector de pantalla también cambió: dice «3 respuestas por decidir», no «3 pendientes».

**La nota bajo los accesos rápidos sale de los permisos EFECTIVOS**, no del rol. Decía que responder desafíos, cambios y ajustes «queda en manos de un administrador» a cualquiera que no repartiera permisos, pero desde la migración 119 seis de esas facultades se delegan: alguien con el permiso concedido leía una instrucción para pedirle a otro lo que él mismo podía hacer. `notaDeAccesos()` (`clubsHomeTasks.js`, puro y probado) nombra primero lo que sí tiene habilitado —de `getMisPermisosEnClub()`, que el contexto expone como `misPermisos`— y deja para el final las DOS que de verdad son exclusivas del administrador: responder los cambios de partido (la 46 los ata a `rol = 'admin'` en sus líneas 415 y 654) y repartir permisos. Sin nada concedido dice lo mismo de antes, que en ese caso era cierto.

Los **rivales sugeridos** viajan con su distancia y ordenados de más cerca a más lejos. `listRivalCandidates()` no calcula distancia y ordena por «verificados primero, luego los más nuevos», así que la portada los pasa por `rivalesPorCercania()`, que añade `distanciaKm` con `distanciaEntreClubesKm()` —inyectado, porque `clubMeta.js` arrastra `services/matches` y con él `./supabase`— y deja al final los clubes sin comuna conocida, conservando entre ellos el orden del servicio. Sin eso la tarjeta leía un campo que nadie escribía y decía «Distancia N.A.» siempre. Lo que la tarjeta **sigue** sin poder decir es la modalidad, la valoración y el nivel: `RIVAL_CLUB_COLUMNS` no los pide, y `rating` y `nivel` no existen en el esquema. **Lo que no se sabe ya no ocupa sitio ni se escribe en siglas:** `nivelInline()`/`nivelBadge()` devuelven `null` y quien llama esconde el chip, `modalidadInline()`/`modalidadBadges()` hacen lo mismo, y `metaRival()` arma la línea sólo con los datos reales —antes componía siempre los dos huecos y la tarjeta de un club nuevo decía «Distancia N.A. · Fútbol N.A.» y «Nivel N.A.», tres siglas que se leen como un error de la app—. La valoración es la excepción: `ratingLabel()` conserva el centinela `'N.A.'` porque varias tarjetas lo miran para decidir cómo dibujar la ausencia, y cada una lo traduce a español («Sin valorar», con la estrella apagada). En la misma línea, los rótulos del récord se escriben enteros —«Victorias», «Empates», «Derrotas», «Valoración» en vez de «V», «E», «D» y «RATING»— en `ClubSummaryCard` y en `ClubStatsRow`, y un club sin partidos jugados ya no muestra cuatro casillas vacías sino una sola frase.

El **estado sin club** no ofrece «clubes sugeridos» con botón «Unirse», ni tampoco durante `pending`. No es una limitación técnica —`listRivalCandidates` acepta `retadorClubId: null`, `searchClubs('')` no necesita ningún club y `requestToJoin()` está completo—: es que la consulta ordena por verificado y antigüedad, sin geografía ni afinidad, así que rotular eso «sugeridos» prometería un criterio inexistente. En su lugar, «Explorar clubes» abre el explorador con buscador y filtros de región y comuna.

Las **invitaciones recibidas** son una tarea más, y van primeras en el orden. No es un adorno: `<Invitaciones>` sólo se dibujaba en los estados sin club, así que una invitación a quien YA pertenece a un club era invisible —y la migración 13 no crea aviso a propósito, «las invitaciones las ve el jugador en su pestaña»—. Como se puede estar hasta en 3 clubes, el caso roto era el normal. La tarea no depende del rol (una invitación es personal), se deduplica por `request_id`, y en vez de un `cta` trae DOS acciones, aceptar y rechazar, que `PendingTaskCard` dibuja como dos botones y que se resuelven sin salir de la portada. El badge las cuenta **en todos los estados de membresía**, incluida la rama sin club activo, que antes lo forzaba a 0.

El **tope de 3 clubes no se comprueba en el cliente**: lo aplica el trigger `check_user_club_limit` (migración 24) con un BEFORE INSERT sobre `club_members`. Quien ya está en 3 sigue viendo sus invitaciones —esconderlas sería inventar una política que el servidor no tiene—, rechazarlas funciona igual y aceptarlas devuelve el motivo real del servidor.

**«Solicitar unirme» en `ClubDetailScreen` ya no se esconde por poder desafiar.** La acción principal bajo la ficha del club elegía UNA sola tarjeta según `soyAdmin` → `puedoDesafiar` → `!soyMiembro && !tengoMaxClubs` → `soyMiembro`, en ese orden — así que quien administraba otro club veía sólo «Desafiar a este club» al mirar uno del que no era miembro, y nunca la opción de pedir entrar, aunque las dos cosas son independientes: se puede administrar un club y a la vez querer sumarse a otro como jugador. Ahora `!soyMiembro && !tengoMaxClubs` (puedo pedir entrar) pasa a decidirse antes que `puedoDesafiar`, y cuando las dos son ciertas se muestran las DOS acciones — «Solicitar unirme»/«Cancelar solicitud» como principal, «Desafiar a este club» como botón secundario debajo—, en vez de que una tape a la otra. El único caso que sigue mostrando sólo «Desafiar» es el que de verdad no puede pedir entrar: ya está en el tope de 3 clubes.

**Fútbol 5 como modalidad de club** (migración 195, aplicada el 2026-11-19 con el sí de Vicente). Crear y editar club ofrecen Fútbol 5, Fútbol 7, Fútbol 11 y «Fútbol 7 y Fútbol 11» (`ambos`, que conserva su significado). `clubs.modalidad` es descriptiva —ninguna función ni política la lee—, así que bastó con ampliar el CHECK. Las etiquetas viven en un solo lugar, `src/utils/clubModalidad.js` (`modalidadBadges`, `modalidadInline`, con prueba), y `clubMeta.js`, `MyClubCard` y `ClubSummaryCard` las usan. **Desde la migración 197** (aplicada el 2026-11-19, `20261119165559`) los desafíos entre clubes, las propuestas y el tablero abierto también aceptan Fútbol 5 (cinco por lado cabe en los 4–15 cupos por club), y la alineación tiene modo 5 con las formaciones `F5` (2-2, 1-2-1, 2-1-1, 1-1-2, 3-1, 1-3); un club de Fútbol 5 abre el tablero en 5 (`modoInicialDeClub`). La 197 cambió sólo la línea de modalidades de `crear_propuesta_oficial` sobre el cuerpo de producción.

**Crear club exige nombre, modalidad, región y comuna** — dejaron de ser opcionales. Antes sólo el nombre bloqueaba el botón (`nombre.trim().length < 3`); modalidad/región/comuna eran opcionales tanto en la pantalla como en `createClub()`, así que nacía un club sin comuna conocida —inutilizable para calcular distancia a rivales— sin que nada lo impidiera. Ahora el botón se deshabilita sin los cuatro datos (`listo`, en `CreateClubScreen.js`) y `createClub()` repite la misma exigencia del lado del servicio, por si alguna vez se llama sin pasar por esa pantalla. **A propósito no se marcan como «(obligatorio)» en la interfaz** — pedido explícito: que el botón simplemente no se pueda tocar sin todo completo, sin tener que explicarlo con una etiqueta. Por la misma razón, **tampoco Descripción ni el logo dicen «(opcional)»** ya: siguen sin ser obligatorios —uno es una reseña libre y el otro una foto, ninguno es un dato que la app necesite para ubicar al club o calcular nada— pero dejar de mencionarlo hace que la interfaz no distinga con etiquetas lo que ya distingue con el botón. `EditClubScreen` (edición posterior) no se tocó — región/comuna ahí siguen opcionales, y sí dicen «(opcional)» — así que hoy es posible crear un club con los cuatro datos y luego, al editar, dejar región/comuna en blanco; si eso importa, es un cambio aparte. La región parte en la de la persona (`regionParaFormulario`: Ajustes o perfil), igual que en «Publicar partido».

**Un solo aviso por ingreso (migración 278, aplicada en producción el 2026-12-29).** Al aceptar una invitación, los administradores reciben `club_invite_accepted` y el resto `club_member_joined`; al aprobar una solicitud, quien la aprobó no recibe nada. Por el enlace, todos reciben `club_member_joined`.

**`EditClubScreen` usa dos columnas en pantallas anchas (`useWindowDimensions`, ≥860px)** — pedido explícito, porque el formulario de una sola columna con ancho máximo de 600px se veía como una pantalla de celular angosta en el centro de una pantalla de escritorio. Imágenes+datos van a la izquierda y modalidad+ubicación+tema a la derecha, y el ancho máximo del conjunto crece a 1120px; por debajo del umbral se apila exactamente igual que antes. No se ensanchó la columna única porque un campo de texto de más de 600px de ancho se ve absurdo — el comentario original de `ANCHO_FORMULARIO` sigue siendo cierto, sólo que ahora hay dos.

**Ajustar el logo y el banner antes de subirlos (2026-11-27).** En la web —futfinder.cl, que es como hoy se usa FutFinder, también desde Safari del iPhone— `pickImage` es un `<input type="file">` sin editor: `allowsEditing` sólo recorta en la app nativa. Así, el logo y el banner se subían tal como venían y se mostraban recortados por el centro. Ahora, en Crear y Editar club, la foto elegida pasa por `AjustarFotoSheet` (`src/components/AjustarFotoSheet.js`): arrastrar para mover, − y + o pellizcar para agrandar o achicar (hasta 4×), y un botón para volver a la foto sin ajustar. Al confirmar se recorta con `recortarFoto` (`services/storage.js`; 800 px el logo, 1600 el banner) y la pantalla guarda y sube ese asset igual que antes. La cuenta vive en `src/utils/ajusteFoto.js` (centro + zoom, siempre dentro de la foto) y la prueba exige que lo que se ve en el recuadro sea lo que se sube. En nativo no se usa (`AJUSTE_PROPIO` es sólo web): ahí ya recorta el selector del sistema. La foto y la portada del perfil usan la misma hoja, con la foto en círculo.

**Crear club también pide banner y tema**, los dos campos que hasta ahora sólo se podían fijar editando el club después de creado. El banner reutiliza `uploadClubBanner()` tal cual —sube a `club-logos/<clubId>/banner.<ext>` y escribe `clubs.banner_url`—, así que igual que el logo necesita el `id` del club, y por eso el mismo patrón de "crear primero, subir después": `createClub()` resuelve, y sólo entonces se sube banner y logo si se eligieron; si la subida falla, el club queda creado igual y el banner del error lo dice («Club creado, pero falló el banner»), nunca al revés. El tema usa `ClubThemePicker` sin cambios —es un componente controlado puro, sin llamada a red ni necesidad de un `id` de club— y viaja directo en el `insert` de `createClub()`, con el mismo mecanismo de `escribirTolerandoColumnas()` que ya usaba `updateClub()`: si la migración 53 no está aplicada en un entorno, el club nace igual y sólo pierde el color explícito (queda en el default `'green'` de la columna). El tema elegido en el formulario **no repinta el resto de la pantalla** (el escudo provisional y el botón "Crear club" se quedan verdes) — a diferencia de `EditClubScreen`, que sí previsualiza el color elegido en vivo; ampliar `CreateClubScreen` para hacer lo mismo es una mejora visual aparte, no pedida.

**Cada tarea de «Pendiente para ti» abre SU asunto, no una bandeja.** El destino lo resuelve `destinoDeTarea()` (`src/utils/clubsHomeTasks.js`, puro y probado) con los identificadores que la propia tarea trae desde que nace: `challengeId`, `proposalId`, `matchId`, `changeId`. Antes la pantalla tenía una tabla de parámetros por NOMBRE DE RUTA, así que todas las tareas del mismo destino viajaban con los mismos datos, y eso producía tres errores a la vez: «Responder» y «Revisar» de un desafío o una propuesta abrían `ClubChallenges`, que desde el tablero abierto (migración 112) sólo contiene publicaciones y ya no tiene bandeja de directos; «Responder» un cambio de partido abría `ClubMatchChange`, que es el formulario para PEDIR otro cambio; y la nómina y el cambio se abrían con `nextMatch.id` aunque la solicitud fuera de otro encuentro. Ahora el desafío y el cambio abren el HILO del desafío (`ChatThread`, `challenge:<id>`) —donde están la negociación, `CambioPartidoCard` y sus botones de respuesta—, la propuesta abre `ClubProposal` en modo revisar con su `proposalId`, y la nómina y el próximo partido abren cada uno el partido que les corresponde. Sin el identificador que su destino necesita, la tarea cae al tablero o a la ficha del club en vez de abrir una pantalla vacía.

**Y el hilo no es para todos, así que el destino depende de quién mira.** Abrirlo exige el permiso `chatClubs` (`chat_puede_ver_desafio`, migración 119 línea 844), de modo que mandar ahí a un jugador que no lo tiene cambia un destino vacío por un muro: el hilo le contesta «este chat es solo para quienes negocian el desafío». `normalizarTareas()` recibe `puedeNegociar` —`rol === 'admin' || chatClubs`, que es literalmente lo que evalúa esa función de la base— y sin él la tarea no lleva `threadKey`: el desafío abre la ficha del club que desafió (y su botón dice «Ver club», porque un «Ver» sobre una ficha ajena no describe nada) y el cambio abre el detalle del partido del que se habla, los dos legibles por cualquier integrante. Por omisión `puedeNegociar` vale lo conservador, `rol === 'admin'`. Lo que NO hizo falta cambiar es la propuesta: `club_challenge_proposals_read` (43:212) y `club_challenges_select` (26:52) dejan leer a cualquier integrante de los dos clubes, así que `ClubProposalScreen` ya era una pantalla de solo lectura correcta para un jugador — simplemente no le dibuja los botones de respuesta.

**Responder un desafío recibido se hace en el hilo.** `getChallengeCta` devolvía «Responder desafío» en estado `pendiente` desde la migración 42, pero `ChatThreadScreen` no sabía ejecutarlo: la barra dibujaba un rótulo muerto y la única puerta real era la tarjeta de Avisos. `ChallengeHeader` dibuja ahora ese caso con el MISMO par de botones que ya usaba la prórroga —dos respuestas y ninguna principal—, con «Aceptar» y «Rechazar», y el rechazo se confirma porque cierra el desafío para los dos clubes. Llama a `respondChallenge()`, la misma función que usa `NotificationsScreen`, así que la transición, el evento y los avisos son los de siempre.

**Tocar una fila de «Actividad reciente» abre ese aviso.** `ActivityList` siempre entregó el elemento pulsado, pero la pantalla lo ignoraba y abría la bandeja filtrada por el club — lo mismo que «Ver toda», así que tocar una noticia concreta obligaba a buscarla de nuevo en una lista. Ahora pasa por `navigateToNotification()` (`src/utils/notificationTargets.js`), el mismo punto de verdad que usan la bandeja de Avisos y el toque sobre un push, de modo que un destino nuevo o corregido vale en la portada sin tocarla. Cuando el aviso no trae el dato necesario o el recurso ya no existe, se cae a la bandeja filtrada, que es lo que se hacía siempre.

El badge se cuenta y se ROTULA en un solo sitio. `contarConAccion()` da el número y `etiquetaBadge()` el texto —«9+» por encima de nueve—, y los usan tanto la barra inferior como «Pendiente para ti»; antes cada una escribía el rótulo por su cuenta y con diez o más pendientes decían cosas distintas. El tope es del rótulo, no del conteo: el número exacto sigue viajando en `badgeCount` y es el que oye un lector de pantalla.

La **ficha del club activo es deslizable, siempre** (`ClubSummaryCarousel`, sobre `ClubSummaryCard`) — incluso con un solo club, que es la mayoría: la última página ya no es «no hay a dónde ir», es «sumar otro club» (ver abajo), así que dejó de ser un caso especial sin gesto. Arrastrar la tarjeta a la página de otro club llama a `setActiveClub(id)` —la misma función que ya usaba `ClubSwitcher`— así que el resto de la portada (tema, tareas, próximo partido, accesos rápidos, permisos) se actualiza solo con la recarga que ese cambio ya disparaba; el carrusel no le avisa a nadie más que existe un gesto. Los dos selectores quedan sincronizados en los dos sentidos porque leen y escriben el mismo `activeClubId` del contexto: deslizar mueve el chip activo de `ClubSwitcher`, y tocar un chip mueve la página del carrusel.

**El cambio de club es inmediato en pantalla, aunque los datos tarden.** `setActiveClub()` apunta al club nuevo en el MISMO gesto, antes de guardar nada y antes de la recarga: hasta la corrección sólo movía `activeClubId` al final de las tres rondas y las catorce consultas, así que tocar otro chip no producía nada visible durante uno o dos segundos y el selector parecía muerto. En el mismo paso viaja la IDENTIDAD del club nuevo —nombre, escudo, comuna, rol, tema—, que ya está en `clubs` porque la trae `getMyClubs()` y no cuesta ninguna consulta. Lo DERIVADO, en cambio, se vacía en vez de heredarse: tareas, badge, próximo partido, actividad, rivales y estadísticas son del club anterior y dejarlos bajo el nombre del nuevo es peor que hacer esperar. `cambiandoClub` marca esa ventana y «Pendiente para ti» dice «Cargando lo de este club…» en lugar de «Todo al día», que con las tareas vacías sería mentira. Ni el selector ni el carrusel se esconden mientras tanto: los dos SON la manera de cambiar de club, y un esqueleto encima dejaría sin salida a quien se equivocó —y al carrusel, además, bajo el dedo que lo desliza.

**Desde el 2026-12-07 el selector del club activo vive SOLO en la cabecera de Clubes** (`ClubHeaderButton`). Lo decidió Vicente: en el teléfono se juntaba con el saldo y la campana, y el club se cambia desde Clubes. Lo vigila `clubActivo.test.js`. Lo que sigue describe cuando estaba en cinco pestañas (Inicio, Partidos, Clubes, Reservas y Chat), y vale para el botón que queda en Clubes. Es un botón del tamaño de la campana —`S.iconBtn`, con el escudo del club activo y el borde de SU tema, que es lo único que dice de un vistazo en nombre de qué club estás mirando la pantalla— y abre una hoja con los clubes, el rol en cada uno y «Explorar clubes». No se dibuja con un solo club, la misma regla que el carrusel, y en Perfil NO va: `PlayerProfileTopBar` no es una cabecera de pestaña raíz sino la barra de un detalle, compartida con el perfil de otro jugador. Medido en el navegador a 375 px, sus cinco controles dejan 63 px de título y «Mi perfil» pide 66 —ya estaba a tres píxeles de recortarse—; con un sexto control de 40 px el título quedaba en «M…». Meterlo ahí exige darle dos filas a esa barra, como ya tienen Clubes y Chat. **El tope son tres clubes y la hoja no ofrece pasarse:** ni lista más de tres —una cuarta membresía no puede existir, la corta el trigger `check_user_club_limit` de la migración 24— ni ofrece «Explorar clubes» a quien ya tiene tres, donde dice «Llegaste al tope de 3 clubes». El número vive en `MAX_CLUBES_POR_JUGADOR` (`services/clubs.js`), que también usan los tres cortes del propio servicio. Toca el mismo `setActiveClub()`, así que la cabecera y el carrusel quedan sincronizados sin que ninguno sepa del otro. La fila de chips es la que NO cabe en una cabecera: mide 42 px de alto y compite con la marca, la billetera y la campana.

**Crear un club lo deja activo** (2026-12-28): `CreateClubScreen` está fuera de `ClubsHomeProvider`, así que llama a `guardarClubActivo` antes de volver a la pestaña.

**El club activo vale para toda la app, no sólo para la pestaña Clubes.** Inicio lee el mismo `ClubsHomeContext` —ya montado en `MainTabs`, así que no cuesta consultas—, y cambiar de club se hace desde el botón de la cabecera: la fila de chips que tuvo sobre «Mi club» se sacó, porque era el mismo control repetido a dos alturas de la misma pantalla. Antes el club de Inicio salía de `getMyClub()`, que devuelve la membresía MÁS ANTIGUA: con tres clubes se elegía uno en Clubes y en Inicio seguía apareciendo otro, sin manera de cambiarlo desde ahí. De paso desaparece la consulta de permisos delegados que Inicio hacía por su cuenta: `can.responderDesafios` del contexto ya contempla `pubChallenge`/`answerChallenge` (migración 119).

La parada de página se detecta con `onScroll` + un silencio de ~150 ms, no con `onMomentumScrollEnd`: ese evento no dispara si el usuario suelta sin impulso —un arrastre lento y corto no llega a la física de inercia de React Native— y de esa forma la tarjeta quedaba mostrando el club nuevo mientras el resto de la portada se quedaba en el anterior, sin ningún aviso de que algo no había terminado de cambiar. Con el silencio alcanza cualquier forma de mover el scroll, arrastre o no.

**La última página del carrusel es «sumar otro club».** Con menos de 3 (`TOPE_CLUBES`, el mismo número que exige el trigger `check_user_club_limit` de la migración 24) ofrece «Crear club» y «Unirse a un club» —los mismos dos destinos y el mismo texto que ya usa `SinClub` para quien no tiene ningún club—; con 3 muestra sólo el aviso «Llegaste al tope de 3 clubes», sin botones. No es una comprobación que bloquee nada —el trigger ya lo hace del lado del servidor, y `createClub()` devuelve su mismo mensaje si igual se fuerza la llamada—, es no ofrecer en el carrusel un botón que el servidor va a rechazar seguro. Esa página no le pide nada nuevo al servicio: `TOPE_CLUBES` sólo cuenta cuántas filas trae `getMyClubs()`.

La página que NO es la activa no trae estadísticas: `club_estadisticas()` sólo se pide para el club activo, y pedirla para los hasta tres clubes en cada recarga por un dato que se ve un instante no vale el viaje de red extra. Esa tarjeta dice «Este club todavía no juega partidos» hasta que la recarga trae sus números reales — el mismo estado honesto que ya usa toda la portada, nunca un número inventado ni el de otro club. El resto de los datos por página (nombre, escudo, comuna, rol, cupo de integrantes, rating) ya venían completos en `getMyClubs()` por cada membresía, así que no hizo falta ningún pedido nuevo para mostrarlos.

## Calendario de partidos del club

`ClubMatchCalendarScreen` (ruta `ClubMatchCalendar`) muestra en una grilla mensual los partidos del club, pasados y por venir. Dos entradas: el acceso rápido **«Próximo partido»** de la portada de Clubes (el destino principal — antes saltaba directo a la nómina o, sin partido, a la bandeja de desafíos; esa bandeja se sigue alcanzando por su propio acceso rápido, «Desafíos»), y el icono de calendario dentro de `NextMatchCard`, sólo visible si hay un próximo partido. NO es una consulta nueva: combina `listPartidosDeClub()` (lo programado, ya con los dos clubes resueltos) y `getClubMatchHistory()` (lo jugado con resultado confirmado) en `calendarioDePartidos()` (`src/utils/calendarioClub.js`, puro y probado). Un partido `finalizado` sin resultado confirmado —nadie cargó el marcador, o está en disputa— no aparece en ninguna de las dos listas de origen, y por eso tampoco en el calendario: mostrarlo sería inventar que se jugó o que todavía no pasó.

La fecha de un partido programado se deriva de `hora` (timestamptz) en la hora LOCAL del dispositivo, nunca con `toISOString()`: Chile cambia de huso horario en el año y una conversión a UTC corre el día. La grilla del mes (`diasDelMes()`) tiene el mismo cuidado por un motivo distinto: recorrer los días con aritmética de milisegundos puede perder o duplicar una hora justo el día del cambio de horario, así que el recorrido usa `setDate()` anclado al mediodía (nunca medianoche, que es donde cae el cambio) para no arrastrar el corrimiento. Las 23 pruebas de `calendarioClub.test.js` recorren los doce meses del año exigiendo semanas completas de lunes a domingo, precisamente para que un cambio de horario no vuelva a correr la grilla en silencio.

Todo día del mes se puede tocar, tenga o no partido — no sólo los marcados. Uno con partido muestra rival, hora y lugar (`lugarLabel()`/`formatHora()`, ya con las mismas reglas de privacidad del resto del vertical: la dirección exacta sólo la ven los integrantes) y, si ya se jugó, el resultado. Uno sin partido ofrece «Buscar rival» (real, abre `ExploreClubs` en modo rival) y «Publicar un desafío». Este último **dejó de ser un botón sin función**: cuando no existía el tablero abierto (migración 112) avisaba «muy pronto», porque un desafío sólo podía nacer apuntando a un rival ya elegido. Con el tablero abierto ya construido, el botón navega a `ClubChallenges` con `{ clubId, prefillFecha }` — la fecha del día tocado, en `YYYY-MM-DD` — y `ClubChallengesScreen` abre directo el borrador de publicar con esa fecha ya puesta (convertida a `DD/MM/AAAA`, el formato que usa el borrador). Los días PASADOS del mes se pintan en un tono apagado (no sólo los de relleno de meses vecinos), y no se puede retroceder antes del mes de `clubs.created_at` (`mesDeFundacion()`/`esMesAnteriorAFundacion()`): un club no pudo jugar antes de fundarse.

`supabase/datos-de-prueba-calendario-club.sql` siembra desafíos de prueba (2 jugados y confirmados, 2 programados) contra un club rival ficticio, para probar el calendario contra datos reales sin tocar ningún club existente salvo leer su id. No es una migración ni una prueba automatizada — queda fuera de `migrations/` y `tests/` a propósito, y lo corre la persona a cargo del proyecto, nunca Claude directamente contra la base en producción.

## Tema de color del club

Cada club elige uno de cuatro temas —`green`, `blue`, `red`, `yellow`— y ese color reemplaza los acentos verdes que son su identidad: banner del héroe, escudo provisional, el icono de la fila «Desafíos» de la portada, los enlaces «Ver todos», la celda «Añadir foto» y los botones secundarios atados al club (`ClubDetailScreen` ya no tiene un botón «Crear desafío» propio — ver más abajo). **No cambian** el fondo, los textos, la navegación, el botón flotante global, el dorado (que hoy distingue al capitán; el de Premium se fue con los planes) ni los colores de victoria / empate / derrota, que son semánticos y valen lo mismo para todos: un club rojo no puede hacer que una victoria parezca una derrota. Las tarjetas del carrusel «Buscar rivales» usan el tema **del rival**, no el de quien mira, y por eso `tema` viaja en `RIVAL_CLUB_COLUMNS`.

Lo que se guarda es una CLAVE, nunca un HEX: un color libre no se puede validar en el servidor ni garantiza contraste. La escala de tonos —principal, presionado, fondo suave normal y presionado, borde, resplandor y la tinta de contraste— la construye `src/theme/clubThemes.js`, y los componentes reciben esa escala ya resuelta por prop `tema`; ninguno pregunta por una clave concreta. Sus pruebas miden el contraste WCAG (4,5:1 de la tinta sobre el color y del color sobre el fondo) y exigen distancia de color contra derrota, empate y el dorado.

La migración **53 está aplicada en producción el 2026-08-21**, con `53_tema_del_club_test.sql` en 9/9 contra el esquema ya aplicado: agrega `clubs.tema text not null default 'green'` con CHECK de los cuatro valores y vuelve explícito el `WITH CHECK` de la policy `clubs_update` (equivalente a lo que Postgres ya deducía del `USING`). Quien autoriza el cambio es esa policy —sólo administradores del club—, no la interfaz. Mientras la columna no exista, `updateClub()` guarda el resto del formulario, devuelve `temaOmitido` y la pantalla lo dice; el club se ve verde, que es el valor por defecto para todos los clubes anteriores.

«Editar club» adoptó la estética de «Mi club» (fondo `clubColors.background`, tarjetas oscuras de borde tenue, radios de `clubRadius`) y comprueba el permiso por su cuenta con `getMisClubesAdmin()`: cargando, sin permiso, no se pudo comprobar y formulario son cuatro vistas distintas, porque un formulario abierto sin permiso invita a escribir cambios que el servidor va a rechazar. El tema se PREVISUALIZA —chips, opciones elegidas, escudo y botón de guardar toman el color en el acto— pero el club no cambia hasta que la base de datos confirma: si el guardado falla, no queda ningún color aplicado sólo en el teléfono.

## Capitán y apodo del integrante

La migración **90** agrega el rol `capitan` a `club_members.rol` (antes sólo `admin`/`jugador`) y de paso corrige un bug de RLS real encontrado al escribirla: `club_members_update` (migración 11) tenía la misma auto-referencia sin calificar que ya se había corregido en `club_members_insert` (18) y `club_members_delete` (20), pero nunca se arregló para `update` — dentro del `exists`, el `club_id` sin calificar resolvía contra el alias de la subconsulta y no contra la fila que se actualiza, así que CUALQUIER administrador de CUALQUIER club podía cambiar el rol de un integrante de OTRO club. Se corrige calificando explícitamente `m.club_id = club_members.club_id`, igual que ya hacía la 20. `capitan` no cuenta contra el tope de administradores —`check_club_limits()` sólo mira `rol = 'admin'`— y puede haber más de uno a la vez; nombrarlo o quitarlo es un simple `update` de `rol`, el mismo mecanismo que ya usaba `promoteToAdmin()`, expuesto en el cliente como `setCaptain()`.

La migración **91** agrega el apodo dentro del club: uno por integrante y por club, no por persona, así que el mismo jugador puede tener apodos distintos en dos clubes. Vive en `club_member_apodos`, una tabla aparte y no una columna en `club_members`, porque `club_members_read` es `using (true)` a propósito (la membresía es pública) y el apodo es explícitamente lo contrario —sólo lo ven compañeros del mismo club—, el mismo patrón que ya usa `club_match_locations` (44b). Toda escritura pasa por `set_apodo_club()` (`security definer`): decide si quien llama es la propia persona o un administrador del club, y vaciar el apodo BORRA la fila en vez de guardar una en blanco. Expuesto en el cliente como `setApodo()`.

Ambas migraciones tienen su arnés (`90_el_capitan_del_equipo_test.sql`, `91_el_apodo_dentro_del_club_test.sql`) en verde contra el esquema ya aplicado, y las dos están **aplicadas en producción desde el 2026-09-15** (ver «Pantallas y dependencias»).

`ClubMembersScreen` se rediseñó sobre esta base, y de paso adoptó `clubColors`/`dsColors` en vez de los tokens de `colors.js`, para verse igual que `ClubDetailScreen`: resumen del plantel con el tope real del club, buscador por nombre/apodo/posición, pestaña «Solicitudes» sólo para administradores (las solicitudes reales de `club_join_requests`, no invitaciones inventadas), insignias Admin/Capitán, y un menú ⋮ por integrante con ver perfil, editar apodo, enviar mensaje directo (`dm:<userId>`, el mismo canal que ya usa `ProfileScreen`), nombrar/quitar capitán, hacer administrador y quitar del club. El botón de copiar/compartir enlace de invitación del mockup de referencia se descartó a propósito: no existe ningún mecanismo de invitación por link en el backend, y el único real sigue siendo `ClubInviteScreen` (buscar por nombre dentro de la app). Desde el perfil de otro jugador, «Invitar a mi club» (`ProfileScreen` → `inviteToClub`) invita directo a esa persona sin pasar por el buscador; si administras más de un club, un diálogo pregunta a cuál.

## Alineación del club

La migración **92** agrega `club_lineups`: UNA fila por club, no por partido —
formación, modo (7 u 11) y qué integrante va en cada puesto—, que se
SOBRESCRIBE al guardar (`club_id` es primary key; guardar de nuevo reemplaza,
no archiva). Nace ya con la calificación explícita `club_lineups.club_id` en
sus políticas de RLS, aprendiendo de memoria del bug real que la 90 encontró
y corrigió en `club_members_update`: la misma auto-referencia sin calificar,
pero acá corregida desde el primer día en vez de heredada. Sólo admin o
capitán arman y guardan (`club_lineups_insert`/`_update` exigen
`rol in ('admin','capitan')` y `updated_by = auth.uid()`); cualquier
integrante del club la lee. `asignaciones` es un jsonb `{puesto: member_id}`
sin FK adentro a propósito: un integrante expulsado después de guardar
simplemente deja de resolver a nadie al leer, en vez de romper la pantalla.

Los PUESTOS de la cancha (`src/utils/formacionClub.js`, puro y probado) son
más finos que las 7 posiciones reales de `profiles.posicion_preferida`:
distinguen lado (LI/LD, MI/MD, EI/ED) y profundidad (MC/MCD, DC/MP), que la
posición declarada no tiene. `fitsForMember()` traduce lo real a la lista de
puestos que le calzan —juntando TODAS las posiciones de un jugador cuando
declaró más de una, sin repetir— y usa `profiles.flanco` sólo para anteponer
el lado ya declarado, nunca para descartar el otro. Es una decisión
deliberada: inventar una posición más precisa de la que el jugador nunca
declaró habría sido fabricar un dato, así que el tablero resalta el mejor
calce con lo real en vez de simular una granularidad que no existe.

SÍ SE PUEDE ARRASTRAR un puesto por la cancha para reposicionarlo a mano
(«alineación personalizada»), igual que en el mockup de referencia. Al
soltarlo, `zoneLabel(left, top)` (`formacionClub.js`, puro y probado)
recalcula la etiqueta del puesto según DÓNDE quedó, no de dónde salió: un
mediocampista arrastrado al fondo pasa a ser DFC de verdad, nunca un MC mal
puesto. Ese recálculo alimenta lo mismo que usa `fitsForMember()` para
resaltar puestos, así que un puesto reubicado participa del resaltado con su
posición NUEVA. La formación pasa a mostrarse como «Personalizado · base
X» y el aviso «Alineación personalizada» sale UNA sola vez — al momento en
que una formación establecida deja de serlo, no en cada arrastre
siguiente—, controlado comparando el estado `personalizado` de ANTES de
soltar contra el de después.

**Cambiar de formación ya no vacía el tablero.** Las claves de puesto son
posicionales por línea (`l0p0`, `l1p2`…) y sólo tienen sentido para la
formación con la que se calcularon, así que el traspaso se hace por PUESTO y
no por clave: `conservarAsignaciones()` (`formacionClub.js`, puro y probado)
lleva a cada jugador al puesto del mismo nombre en la formación nueva —un DFC
del 3-2-1 sigue siendo DFC en el 2-3-1, aunque esté en otro sitio de la
cancha— y quien se queda sin puesto equivalente vuelve a la banca, que es
donde de verdad queda, con un aviso que dice cuántos son. Reparte en el orden
del tablero anterior, así que ir y volver entre dos formaciones no baraja el
equipo. Los puestos arrastrados a mano sí se sueltan: son coordenadas de otra
disposición y conservarlas dejaría la formación nueva dibujada con la silueta
de la anterior. Antes tocar un chip para ver cómo quedaría otra formación
borraba las asignaciones enteras sin preguntar.

El resaltado al elegir a alguien de la banca es de UN SOLO nivel: un puesto
calza o no calza con `fitsForMember()`, sin una distinción visual entre
«el mejor» y «un aceptable» — simplifica lo que el mockup de referencia
mostraba en dos tonos de verde. El capitán se diferencia con dorado
(`clubColors.gold`), no verde: anillo del avatar, insignia «C» y etiqueta
del nombre, tanto en la banca como ya puesto en la cancha — el mismo color
que ya usa `ClubMembersScreen` para el chip «Capitán», para no inventar un
segundo código de color para el mismo rol.

La migración **93** agrega `club_lineups.puestos_personalizados` (jsonb
`{puesto: {left, top, label}}`) en vez de tocar la 92, porque la 92 ya pudo
haberse aplicado sin forma de saberlo. Vacío si nadie arrastró nada.

**Nota de implementación (react-native-web):** el `PanResponder` de cada
puesto necesita `onPanResponderTerminationRequest: () => false`. Sin eso, el
navegador entrega el primer `mousemove` y después abandona el gesto a medio
camino —se veía como si el arrastre sólo avanzara unos pocos píxeles y se
detuviera—, porque algo más en el árbol acepta la solicitud de terminación
por defecto. Cualquier otro `PanResponder` de arrastre libre en esta app
debería llevar la misma línea.

**La pantalla dice qué es y cómo se usa.** Es el once base DEL CLUB y no
inscribe a nadie en ninguna nómina —`club_lineups` no tiene `match_id`—, pero
se abría sin nombrar el club ni el alcance, así que se leía como la nómina de
un partido: una línea fija lo dice ahora, y el nombre del club viaja siempre
en el subtítulo (quien administra dos no tenía cómo saber cuál estaba
editando). La única instrucción visible explicaba ARRASTRAR un puesto, que es
el gesto avanzado; cómo ubicar a alguien —tocar la banca y después el puesto,
y tocar un puesto ocupado para devolverlo— no estaba escrito en ninguna
parte, y es lo primero que hay que descubrir. La misma confusión estaba en
«Permisos de club», donde el permiso `lineup` se describía como «Editar la
formación del próximo partido».

**«Autocompletar» dice lo que pasó, no lo que se pretendía.**
`resumenAutocompletar()` (`formacionClub.js`, puro y probado) calcula las tres
cuentas reales: con un integrante y siete puestos el mensaje decía «Alineación
completada» y el contador quedaba en 1/7, y la cancha llena y la banca vacía
—dos situaciones opuestas— compartían el texto «No queda banca disponible».

**«Autocompletar» reparte en tres vueltas a todos los puestos** (2026-12-29):
calce exacto, cualquier calce y recién ahí los que sobran. Antes hacía los tres
intentos puesto por puesto y, sin arquero, el arco se llevaba al delantero.

**Salir con cambios sin guardar pregunta antes.** Autocompletar dejaba el
contador en 1/7, un gesto de volver atrás lo devolvía a 0/7 y nadie
preguntaba nada. El aviso ofrece las tres respuestas —Guardar y salir, Salir
sin guardar, Seguir editando— y se engancha a `beforeRemove` de React
Navigation, que cubre el botón de la pantalla, el gesto del sistema y el
botón físico de Android de una sola vez. Qué cuenta como cambio lo decide
`hayCambiosSinGuardar()`, contra lo guardado ya depurado con
`asignacionesVigentes()`: si no, un integrante expulsado hace meses bastaría
para que el aviso saltara al abrir la pantalla, y una advertencia que salta
siempre se aprende a ignorar. «Guardar y salir» sólo sale si el guardado salió
bien — con un choque de ediciones hay que quedarse a mirar la alineación real.
**«Limpiar» se puede deshacer** mientras el aviso está en pantalla: está al
lado de «Autocompletar» y borra el tablero entero de un toque. La misma
protección de salida se aplicó a `PermisosClubScreen`, que ya distinguía el
borrador de lo escrito (`dirty` y un «Guardar permisos» aparte) pero cuyos
botones de volver salían directo.

Se llega desde el acceso rápido «Alineación» de la portada de Clubes
(`QuickActionGrid`), en el lugar donde antes estaba «Mi club» — ese acceso a
`ClubDetailScreen` no se perdió: sigue disponible desde «Ver club» en
`ClubSummaryCard`, más abajo en la misma portada.

## Estética: siete pantallas más en la paleta nueva

**Nota de 2026-11-05: los nombres de tokens de esta nota son los de entonces.** Desde el 2026-09-16 `src/theme/colors.js` exporta una sola paleta (`paleta`, con `radios`, `medidas`, `fuentes`, y `clubTonos`/`clubSuperficies` para lo propio de Clubes) y las familias `colors`, `dsColors`/`clubColors`, `clubsExplorer`, `chatColors`, `tactical` y `partidos` se borraron; ver [Sistema visual](../diseno/sistema-visual.md). Por la misma razón `docs/Rediseno-Clubes-FutFinder.md` es un inventario previo a la paleta única —describe las cuatro estéticas que coexistían, que ya no existen— y no una fuente vigente de cómo se ve Clubes.

El 2026-09-15 `ClubProposalScreen`, `ClubResultScreen`, `ClubMatchChangeScreen`,
`CreateClubScreen`, `ClubInviteScreen`, `ClubPlansScreen` y `ClubGalleryScreen`
pasaron de `colors`/`radius` (la paleta legada: fondo `#201F1D`, verde oliva
`#71B533`, tipografía del sistema) a `reservas`/`radios`/`medidas`/
`fuentes` y a las primitivas de `src/components/reservas/`. Es la misma
familia que ya usaban «Desafiar club» y la bandeja de desafíos, así que el
recorrido Desafiar → Propuesta → Resultado dejó de mostrar dos verdes y dos
tipografías distintas. **Cambio sólo visual**: ningún servicio, RPC, validación
ni permiso se tocó.

Lo que sí cambió de estructura, y por qué: los selectores de método de
inscripción son ahora `ChoiceCard` (radio + consecuencia de elegirlo) en vez de
filas con tilde; «Invitado» es un `Badge` del kit; y los chips de duración,
modalidad y sí/no son el `Chip` del kit con `minHeight` subido a 44 — el kit lo
dibuja a 33 porque allá son filtros, y acá son la única forma de elegir. Para no
perder el borde rojo de campo inválido al pasar a `TextField`, el componente
compartido de `components/reservas/recintoUi.js` recibió una prop `error`
opcional; sin ella se comporta igual que antes.

`Banner` NO se migró: es el canal de error/éxito de toda la app, no sólo de
Clubes, y repintarlo restilizaría pantallas fuera de este alcance. Sigue en la
paleta legada dentro de estas pantallas, igual que en «Desafiar club».

## El club tiene dueño (migración 111)

Revisando el apartado entero contra producción aparecieron **cinco agujeros de
permisos**, los cinco reproducidos con un arnés antes de tocar nada. La **111**
los cierra y tiene su propio arnés, `111_el_club_tiene_dueno_y_puerta_unica_test.sql`,
con **14 casos: 6 de lo que ya no se puede y 8 de regresión**. Aplicada el
2026-09-15.

**El fundador expulsado volvía solo, y de admin.** `club_members_founder_insert`
sólo miraba `clubs.created_by`, sin comprobar si seguía siendo miembro: ceder la
administración o que te echaran del club que fundaste no servía de nada. Y
**el arreglo estaba escrito y nunca funcionó**: la política hermana
`club_members_insert` llevaba `not exists (select 1 from club_members m where
m.club_id = m.club_id)` — la misma clase de auto-referencia que la 90 corrigió
en `club_members_update`, pero peor, porque comparada consigo misma la
condición es siempre verdadera y la política entera no autorizaba nada. La que
mandaba era la otra, la que no tiene la guarda. Ahora hay UNA sola política y
lleva la comprobación que se quiso hacer: el fundador se inserta cuando el club
todavía no tiene a nadie, o sea al crearlo y nunca más.

**Un admin metía a quien quisiera reescribiendo `user_id`.** `club_members_update`
sólo exige ser admin del club, y nada impedía cambiarle el `user_id` a una fila
de nómina: el socio pasaba a ser alguien que jamás pidió entrar. El trigger no
ayudaba porque es `before insert or update OF rol` y no se dispara cuando el SET
toca otra columna. Se cierra con **grants por columna** —`revoke update … grant
update (rol)`—, la misma técnica que la 102 con `trust_score`, y no con otra
política: el cliente sólo escribe `rol` (promover a admin y el interruptor de
capitán), así que quitarle el resto no le saca nada que use.

**El único admin se salía y dejaba el club huérfano**, con miembros y sin nadie
que pueda editar la ficha, aceptar solicitudes ni responder un desafío. La regla
existía —«nombra otro admin antes de salir»— pero **sólo en el cliente**, en
`leaveClub`. Ahora es el trigger `trg_el_club_no_se_queda_sin_admin`, que cubre
todas las puertas. Tiene dos salidas tempranas que son la mitad del trabajo: si
el club ya no existe deja pasar (es el cascade de borrarlo, y sin eso borrar un
club con nómina se bloquearía a sí mismo), y si no queda nadie más también (ahí
el club se borra solo por `trg_auto_delete_empty_club`).

**Y el club lo borraba quien no debía.** `clubs_delete` tenía tres ramas, y dos
sobraban: `auth.uid() = created_by` dejaba al **fundador expulsado borrar el
club entero con sus miembros dentro** —haber fundado un club no puede ser un
poder que sobreviva a que te vayas—, y «si no hay miembros distintos de mí» es
cierto para todo el mundo cuando el club está vacío. Ahora borra quien
ADMINISTRA hoy, con un solo resto de `created_by`: el creador puede deshacer su
club mientras no tenga ningún miembro, porque `createClub` deshace a mano el
club recién creado si falla la inserción del fundador y sin esa rama ese
rollback dejaría un club vacío para siempre.

**Sexto, y no es de permisos: salirse de un partido de clubes costaba distinto
según el botón.** Por la nómina (`leave_club_match`) era gratis; por la puerta
normal (`leave_match` → `leave_match_penalized`) cobraba 3 puntos — comprobado,
100 → 97. Es el mismo caso que cerró la 106 para los partidos normales, que en
clubes quedó abierto. **Se cierra la puerta, no se cambia el precio**:
`leave_match_penalized` ahora rechaza los partidos entre clubes igual que
`join_match` ya rechazaba la inscripción, y manda a la nómina, que es donde la
interfaz ya mandaba. La economía queda exactamente como estaba en la práctica.

Lo que NO era un agujero, y se comprobó: `swap_match` no deja colar a un ajeno
en un partido de clubes. No por una guarda propia sino por el trigger
`tg_enforce_join_rules` sobre `attendees`, que cubre todas las puertas de
inscripción de una vez.

## Permisos del club (migración 119)

**Corresponde a un pedido explícito del usuario**: en la fila de admin de
Clubes, «Ajustes del club» se reemplaza por «Permisos de club» — pedido
literal, cambiando también la funcionalidad detrás, con el mockup
«FutFinder Permisos» como referencia. Editar los datos del club (nombre,
escudo, comuna, tema) **no desapareció**: sigue disponible sólo para el
administrador, ahora exclusivamente desde el lápiz de `ClubHeaderBar` en
`ClubDetailScreen` — la fila de la lista de admin y el acceso rápido de la
portada, que antes llevaban los dos a `EditClub`, ahora llevan los dos a
`PermisosClubScreen`.

Antes de esto, quince sitios distintos repetían `rol = 'admin'` (o, en
alineación, `rol in ('admin','capitan')`) para decidir quién puede publicar
un desafío, invitar, expulsar, editar apodos ajenos, armar la alineación,
subir un resultado o editar el club. La migración 119 junta esa decisión en
una sola función, `tiene_permiso_de_club(club_id, user_id, permiso)
returns boolean` (`security definer`, `stable`), con la lógica
`coalesce(admin siempre true, excepción propia del integrante, default del
rol, false)`, y **quince políticas RLS y RPC** —`clubs_update`,
`club_members_delete`, `club_join_requests_insert`, `set_apodo_club()`,
`club_lineups_insert`/`_update`, `club_challenges_insert`/`_update`,
`club_open_challenges_insert`/`_update`,
`club_open_challenge_responses_insert`/`_update_mine`/`_update_owner`,
`aceptar_desafio()`, `aceptar_respuesta_desafio_abierto()`,
`chat_puede_ver_desafio()`/`chat_puede_escribir_desafio()`,
`chat_valid_club_challenge_dm()`, `proponer_resultado()` y
`confirmar_resultado()`— se reescribieron para llamarla en vez de repetir
la condición, conservando el resto de cada cuerpo tal cual estaba.

**El mockup trae once permisos; sólo nueve entraron.** El usuario, tras ver
que dos no correspondían a nada real, lo dijo explícito: «lo que no exista
como función en la app, o que haya duda, no lo hagas — sólo lo que esté
disponible por hacer en Clubes». Quedaron afuera:

- `attendance` («Confirmar asistencia de otros») no es una acción propia:
  viaja DENTRO del parámetro `p_asistencia` de `proponer_resultado()`
  (migración 48), así que ya es parte del permiso `results` — separarlo
  habría sido inventar una puerta donde sólo hay un parámetro.
- `seeStats` («Ver estadísticas privadas») no corresponde a ninguna
  pantalla ni dato real: no existe reputación interna ni asistencia
  histórica que mostrar, y `clubMeta.js` ya documentaba que "nivel" y
  "rating" tampoco existen. Agregarle un candado habría sido fabricar una
  puerta para un cuarto que no está construido.

Los **nueve permisos reales**, agrupados igual que el mockup (Desafíos:
`pubChallenge`, `answerChallenge`, `chatClubs`; Plantel: `invite`,
`removeMembers`, `editNicks`; Partidos: `lineup`, `results`; Club:
`editClub`), se guardan en dos tablas nuevas: `club_role_permissions`
(`club_id, rol, permiso, activo` — capitán y jugador, 9 filas cada uno) y
`club_member_permission_overrides` (`club_id, user_id, permiso, activo` —
la excepción de un integrante puntual, que le gana al default de su rol en
cualquiera de los dos sentidos). Las dos son de sólo lectura para el
cliente (`revoke insert, update, delete … from anon, authenticated`);
se escriben únicamente por cuatro RPC (`club_guardar_permisos_rol`,
`club_guardar_permiso_integrante`, `club_quitar_excepciones_integrante`,
`club_restaurar_permisos_default`), todas exigiendo admin.

**El default con el que nace un permiso no es el sugerido del mockup, es
la regla de HOY.** Un `do $$ … $$` de backfill (todos los clubes
existentes) y un trigger `after insert on clubs` (los nuevos) siembran las
18 filas de cada club con capitán en `lineup = true` y todo lo demás
`false` para los dos roles — exactamente el comportamiento que ya tenía la
app antes de esta migración. **Ningún club cambia de comportamiento sin
que un administrador lo pida.** Los valores más generosos del mockup
(capitán con casi todo activo, jugador con `invite`) viven sólo dentro de
la RPC `club_restaurar_permisos_default()`, como un literal `jsonb`
hardcodeado — se aplican únicamente si un admin toca «Restaurar» en la
pantalla, nunca solos.

**Una desviación deliberada del mockup, encontrada en la revisión propia:**
`removeMembers` concedido a un jugador o capitán nunca alcanza para
expulsar al administrador del club. El mockup modela los permisos como
interruptores planos, sin distinguir quién es el OBJETIVO de la acción;
una traducción literal habría dejado a cualquiera con `removeMembers`
deponer al admin. `club_members_delete` quedó con tres ramas: salir uno
mismo (sin cambios), el admin REAL actuando contra cualquiera menos él
mismo (sin cambios, incluso contra otro admin: un club admite hasta tres),
y alguien sin ser admin con el permiso concedido actuando contra
cualquiera **que no sea admin**. La misma guarda no se aplicó a
`editNicks` (cosmético, sin escalamiento de privilegio posible) ni a los
permisos de desafío (apuntan hacia afuera, no hacia el propio admin).

El rol de **capitán en el "sheet" de excepciones sólo alterna hacia
jugador y viceversa**, reutilizando `setCaptain()` tal cual — el mockup
ofrece un tercer botón "Admin" en esa misma hoja, deliberadamente omitido:
ceder la administración ya es un flujo propio y separado
(`transferAdmin()` → RPC `transfer_club_admin`), y mezclarlo con el
interruptor de rol de esta pantalla habría duplicado ese camino.

**Gates del cliente, actualizados en ocho pantallas/servicios** — la
autoridad real sigue siendo el servidor, esto es sólo para no ofrecer un
botón que el servidor rechazaría: `ClubHeaderBar` (editClub, vía
`getMisPermisosEnClub`), `ClubMembersScreen` (invite/removeMembers/
editNicks, con la misma guarda de no apuntar a un admin), `ClubLineupScreen`
(`canEdit`), `ClubDetailScreen` (crear/publicar desafío), `ClubChallengesScreen`
y `permisosDesafio.js` (`clubesAdmin` ahora sale de
`getMisClubesConPermiso(['pubChallenge','answerChallenge'])`, no sólo de
clubes administrados), `ClubResultScreen` (`getMisClubesConPermiso('results')`
alimenta `accionesDeResultado`), y `services/messages.js`
(`getThreadAccess`/`getThreadParticipants` del hilo `challenge:<id>` — ya
no es sólo un grupo de administradores, también entra quien tenga
`chatClubs`; `isClubAdmin` en el resultado sigue significando admin real,
para lo que de verdad es exclusivo de admin dentro del chat, como los
comandos del compositor).

El servicio `src/services/clubPermissions.js` reúne las lecturas
(`getRolePermissions`, `getAllMemberOverrides`, `getMemberOverrides`,
`getMisPermisosEnClub`, `getMisClubesConPermiso`) y las cuatro RPC de
escritura; `resolvePermisos()` es el mismo cálculo de
`tiene_permiso_de_club()`, en JavaScript puro, para que el cliente pueda
resolverlo sin ida y vuelta cuando ya tiene rol+defaults+excepciones a
mano. `PermisosClubScreen` sigue el mockup: pestañas de rol (capitán/
jugador/admin, el tab admin sólo informativo — «tiene todos los permisos y
no se puede limitar»), los cuatro grupos con interruptor "Activar/Quitar
todos", «Excepciones por integrante» con hoja propia por integrante
(cambio de rol inmediato, interruptores de excepción en borrador local),
y «Guardar permisos»/«Todo guardado» abajo con seguimiento de cambios sin
guardar — a diferencia del rol y de «Usar los del rol» (RPC dedicada,
`club_quitar_excepciones_integrante`), que se escriben al toque, igual que
en el resto de Integrantes.

**Aplicada en producción el 2026-09-18**: `119_permisos_del_club.sql`
(arnés `119_permisos_del_club_test.sql`, ~20 casos). Su arnés falló cuatro
veces seguidas al aplicarla —nunca se había ejecutado entero—, y los cuatro
fallos eran del arnés, no de la migración (ver [Pruebas](../operacion/pruebas.md)).
Cuidado con lo que reescribió: `proponer_resultado()` y `confirmar_resultado()`
se rehicieron desde copias anteriores a las migraciones 48b y 50, y las
restauraron las migraciones 159 a 161.

## La revisión del 21 de septiembre (migraciones 129 y 130)

Nueve hallazgos, todos corregidos el mismo día. Los tres P1 eran de autorización y están en [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md): el permiso que sobrevivía a la expulsión, la invitación que servía para entrar a otro club y el `editClub` que alcanzaba para cambiarse de plan. Los tres se reprodujeron **contra producción** antes de tocar nada, porque el informe había mirado sólo el código versionado y advertía que dependían de privilegios que no había podido consultar.

Los tres de concurrencia (topes de integrantes, máximo de tres clubes por jugador y las dos salidas de administrador a la vez) se cierran con un solo trigger, `aa_club_members_serializa`, que toma un bloqueo por club y otro por jugador —siempre en ese orden— antes de que corran las tres funciones que cuentan. Ninguna de ellas cambió: lo que faltaba no era la comprobación sino que nadie más pudiera estar contando lo mismo.

Del lado del cliente quedaron cuatro reglas escritas donde se pueden probar. **Responder un desafío recibido también se resuelve por acción**: `aceptar_desafio()` autoriza por el permiso `answerChallenge` en el club RETADO (119:666) y `club_challenges_update` (119:575) deja rechazar igual, pero `getChallengeCta` preguntaba sólo por el rol y devolvía «Solo lectura» antes de mirar el estado — el servidor decía que sí y la interfaz que no, el mismo defecto que el hallazgo 5 nombró en la nota de los accesos rápidos. Ahora `challengeCtaContext` recibe `misClubIdsResponder` y lo filtra contra el club retado —tenerlo en el club que retó no habilita nada, y ofrecer el botón ahí sería mandar al usuario contra un 42501—, y el permiso abre el estado `pendiente` y nada más: en negociación sigue siendo lectura. Sale de la MISMA consulta de permisos que ya hacía el hilo para `results`, así que no cuesta un viaje más. **El permiso de resultados se resuelve por acción y no por rol**: el hilo del desafío preguntaba «¿soy administrador?» y devolvía «Solo lectura» antes de mirar el estado, así que al delegado de `results` no le aparecía ni registrar ni confirmar, que es justo lo que el servidor sí le autoriza; ahora `challengeCtaContext` recibe los clubes donde tengo ese permiso y `getChallengeCta` lo mira sólo en los estados del resultado. **El tablero de desafíos conserva dos booleanos**, uno por `pubChallenge` y otro por `answerChallenge`, en vez de juntarlos en uno que habilitaba acciones distintas. Y **la alineación cuenta con la nómina de ahora**: `asignacionesVigentes()` depura los `member_id` que ya no están en el club, así que un expulsado deja de contar como puesto ocupado y su lugar vuelve a estar libre para autocompletar.

## Pantallas y dependencias

- Pantallas: `ClubsScreen`, `ClubDetailScreen`, `ExploreClubsScreen`, creación/edición, miembros, alineación, galería, invitación, desafíos, `ClubProposalScreen`, `ClubMatchRosterScreen`, `ClubResultScreen`, `ClubHistoryScreen`, `ClubMatchCalendarScreen`, `PermisosClubScreen` y, para quien está en el padrón de moderación, `ModeracionScreen` (revisiones de sanción y resultados en disputa).
- Código: `src/services/clubs.js`, `clubPermissions.js`, `clubLineup.js`, `clubGallery.js`, `clubChallenges.js`, `clubOpenChallenges.js`, `clubProposals.js`, `clubRoster.js`, `clubMatches.js`, `clubResults.js`, `moderacion.js`, `clubChallengeRules.js`, `clubMatchRules.js`, `src/utils/rivalClubsQuery.js`, `src/utils/clubEdit.js`, `src/utils/clubModalidad.js`, `src/utils/columnasOpcionales.js`, `src/utils/formacionClub.js`, `src/utils/openChallengeBoard.js`, `src/utils/permisosDesafio.js`, `src/theme/clubThemes.js`, `src/utils/nominaQuery.js`, `src/utils/challengeThread.js`, `src/utils/resultadoRpc.js`, `src/utils/historialClub.js`, `src/utils/calendarioClub.js`, `src/components/club/` y `src/components/clubes/`.
- Backend: tablas de clubes, fotos, desafíos, partidos y notificaciones de migraciones 11, 24 a 29 y 41 a 50b; 44e/45/47/47c/48/48b/49/50/50b están aplicadas. La 53 (`clubs.tema`) está **aplicada el 2026-08-21**; los 12 clubes existentes quedaron en `green`. Las 90 (`capitan` + corrección de RLS en `club_members_update`), 91 (`club_member_apodos`), 92 (`club_lineups`) y 93 (`club_lineups.puestos_personalizados`) están **aplicadas el 2026-09-15**. La **111** (permisos de `club_members`/`clubs` y puerta única para salirse de un partido de clubes) está **aplicada el 2026-09-15**, arnés 14/14. La **112** (`club_open_challenges`/`club_open_challenge_responses`, el tablero abierto) está **aplicada en producción** —renumerada desde el borrador original (94), que la 94 real (`armar_la_reserva_dividida`) ya ocupaba al traer esta rama al día—: la 119, aplicada el 2026-09-18, reescribe sus políticas y no habría podido aplicarse sin ella, y [Estado actual](../operacion/estado-actual.md) dice que la única migración del repositorio que producción no tiene es la 149. La **119** (`club_role_permissions`/`club_member_permission_overrides`, `tiene_permiso_de_club()` y los nueve permisos delegables) está **aplicada el 2026-09-18** — ver [Permisos del club](#permisos-del-club-migración-119). Después vinieron la 129 y la 130 (permisos que mueren con la membresía y membresías serializadas), la **151** (la pieza de moderación), la **152** (los clubes sin plan, aplicada el 2026-10-02), la 156 y la 157 (el nivel que fija quien propone), la 159 a 161 (lo que la 119 revirtió en el resultado) y la **164** (cuarta cola de moderación, recintos esperando revisión); todas salvo la 164 entran en lo que [Estado actual](../operacion/estado-actual.md) da por aplicado, y de la 164 —posterior a esa fotografía— no se verificó acá si está aplicada.

## Estados, errores y problemas conocidos

La tab mantiene un loader hasta resolver membresía y refresca al aceptar invitación. Si falta `clubs.modalidad` (migración 29) o `clubs.tema` (migración 53), el servicio reintenta sin esa columna —el mecanismo vive en `src/utils/columnasOpcionales.js`— y la UI muestra modalidad sin definir o el club en verde. Al ESCRIBIR es distinto que al leer: el guardado devuelve qué columna quedó fuera para que la pantalla no dé por guardado un color que nunca viajó. La disponibilidad de topes y RLS reales exige migraciones aplicadas en Supabase.

**Rama `rediseno/portada-clubes`, sin fusionar al 2026-09-02.** Última verificación: 977/977 pruebas en verde, `npm run lint` con 0 errores y 24 avisos preexistentes, y `npm run build:web` con código de salida 0. Los 18 controles que estaban bloqueados se ejecutaron con dos cuentas reales y Playwright: **18 de 18 aprobados**. N3 necesitó una segunda pasada el 2026-09-04, no porque fallara sino porque la base no tenía ni un partido futuro; con un partido normal futuro sembrado, sus dos mitades —mensaje directo y chat de partido— pasaron historial, compositor, enviar y recibir en ambos sentidos, sin errores de página y sin perder la navegación de vuelta. **N1 y N2 ya no dependen sólo de las pruebas**: a las 7 de `clubesDePartidoQuery` —que demuestran que la consulta degrada sin la columna `tema`— se suma la comprobación en pantalla de que Inicio y Partidos pintan nombre y escudo de los dos clubes, hecha con un partido de clubes futuro entre dos clubes con logo real. El contraste del tema rojo, en cambio, ya NO está pendiente: se cerró el 2026-09-02 **por decisión de diseño y sin tocar código**. La distancia perceptual medida entre su acento `#FF4B2E` y el `#FF6E4F` de «D» es **ΔE76 17,8** —seis veces más cerca que cualquier otro tema, aunque por encima del umbral de confusión de un vistazo (ΔE 10)— y ese contraste se acepta tal cual: lo que distingue los dos tiles es la letra, y una excepción por tema («V es verde sólo si el club es rojo») sería una regla sorprendente. No es deuda: revertirlo sería un cambio de diseño nuevo, no la corrección de un defecto. Los datos de prueba quedaron **restaurados**: la comuna de «Club prueba» volvió a vacía el 2026-09-04 conservando su región, que ya estaba puesta de antes, y los partidos, el desafío y la amistad temporales de la segunda pasada se eliminaron.

**«Rivales cercanos» sólo nombra a los cercanos** (2026-11-30). SixSiete, en Arica, mostraba un club de Maipú a 1.673 km. `seccionDeRivales()` (`clubsHomeSources.js`) deja los que están a 60 km o menos; si no hay ninguno, la sección se llama «Otros clubes para desafiar» y muestra todos.

**«Explorar clubes» es para unirse** (2026-12-01). En el catálogo el botón de cada club es «Unirme» (`requestToJoin`, la misma solicitud de la ficha) y, ya enviada, «Solicitud enviada». «Desafiar» queda en el modo rival, al que llevan «Desafiar a un club» del Inicio y del «+».

**«Unirme» probado de punta a punta en el stack local** (2026-12-01, dos cuentas). El aviso le llega al admin con Aceptar/Rechazar y, al aceptar, el jugador entra y recibe «Tu solicitud … fue aceptada». Se corrigieron dos fallas del lado de quien pide: al volver a entrar el club decía otra vez «Unirme» (ahora `ClubExplorer` carga `listMyRequests()` y parte con «Solicitud enviada»), y pedirla de nuevo mostraba «No se pudo enviar» (ahora es un aviso informativo con el estado).

## Invitación por enlace y categoría (2026-12-23, migraciones 232 y 233)

- **Enlace de invitación** (`club_enlaces`, uno vigente por club): quien puede invitar (`invite`) lo ve en «Invitar jugadores» y lo comparte; «Crear uno nuevo» corta el anterior. `futfinder.cl/unirse/<token>` abre `UnirseClubScreen`, que se ve con o sin sesión (`club_por_enlace`, también para `anon`); sin cuenta deja el enlace como destino pendiente y manda a crearla; con el alta a medias manda primero a terminarla (la migración 250, por aplicar en producción, lo exige también en el servidor). `unirse_al_club_por_enlace` entra como jugador; los topes (3 clubes, 15/26 integrantes) los ponen los disparadores de `club_members` y su mensaje sube tal cual; borra la solicitud pendiente de esa persona en ese club.
- **Categoría** (`clubs.categoria`: masculino / mixto / femenino, o NULL = sin definir): obligatoria al crear (el formulario dice «Falta elegir la categoría» si es lo único que falta), editable, y filtro en Explorar clubes. Las opciones de región y comuna del explorador salen ahora del catálogo sin filtros.

## El desafío, de punta a punta (2026-12-25)

- **Sin duplicados en la interfaz**: `desafiosAbiertosDe(clubId)` trae los desafíos vivos en las dos direcciones; donde ya hay uno, la tarjeta del rival dice «Ver desafío» y abre el chat (antes «Desafiar», que el servidor rechazaba al final). La ficha del rival usa `desafioAbiertoCon`. Un resultado en disputa **no** bloquea otro desafío.
- **Quien lo envió puede cancelarlo** desde el hilo mientras siga pendiente. Si el rival respondió antes, se dice.
- **La propuesta oficial parte con la fecha y la modalidad del desafío**, y los cupos siguen a la modalidad mientras nadie los escriba.
- **Tablero abierto**: la hoja de detalle sigue a la lista; si el otro club retira o cierra la publicación, deja de ofrecer «Enviar respuesta».
- **Migración 240 (en producción desde el 2026-12-25)**: el ciclo sigue la hora real del partido y no la de la propuesta; al terminar avisa a los administradores de los dos clubes que falta el marcador; el aviso del reto dice cuándo y dónde; aceptar una respuesta del tablero conserva la modalidad y ya no avisa «desafió a tu club».

## Notas relacionadas

- [El ciclo de desafíos entre clubes, de la invitación al historial](../decisiones/2026-08-17-ciclo-desafios-clubes.md) — **empieza por acá** para entender el ciclo completo
- [Base de datos](../arquitectura/base-de-datos.md)
- [Chat](chat.md)
- [Avisos y push](avisos-y-push.md)

## La nómina y los cambios de un encuentro (migración 280)

- Confirmar, rechazar o salirse de la nómina se puede hasta la hora del partido y con el partido en pie (`nominaAbierta` en `clubMatchRules.js`, igual que las RPC).
- En «Gestionar partido» de un encuentro entre clubes el botón dice «Proponer un cambio» y lleva a `ClubMatchChange`: lo acordado se cambia con el sí de los dos.
- En el tablero, reconsiderar un rechazo le toca a quien publicó; volver después de retirarse, a quien respondió.

## Las nóminas y el historial (migración 289, 2026-12-31; aplicada en producción)

- **Nómina final**: con marcador confirmado, los goles y las asistencias no pueden pasar de los goles a favor (menos sí: hay autogoles). Una nómina guardada antes del marcador no se toca; se pide corregirla al volver a guardarla. Se puede sumar a un integrante que jugó sin inscribirse, y quien pagó o ya estaba en la nómina se conserva aunque haya salido del club.
- **Partido fuera de la app**: el límite de 180 días rige sólo al elegir o cambiar la fecha. Al corregirlo se conserva a quien ya estaba y dejó el club.
- **Listas largas**: `historial_club` acepta `p_despues_de` (el último partido visto) y `partidos_de_estadisticas()` trae los tramos siguientes de Estadísticas. El calendario recorre el historial completo.
- **Invitaciones**: quien puede invitar puede retirar cualquier invitación pendiente del club; su aviso se borra. Rechazar una invitación no depende del tope de tres clubes. Un club completo no ofrece «Solicitar unirme».
- **Buscar**: el texto se compara con el nombre y con el `slug` (sin tildes). «Rivales cercanos» ordena por distancia todos los clubes de la región y recién después completa con el resto.

## Los desafíos terminan (migración 285, 2026-12-31; aplicada en producción)

- **Sin marcador confirmado:** a los 5 días del partido se avisa y a los 7 el encuentro se cierra sin resultado, con al menos 2 días desde el aviso y desde el último marcador propuesto. Reabrir el resultado o resolver una revisión parte el plazo de nuevo. Una incomparecencia confirmada también cierra el encuentro; su hilo queda de lectura.
- **Propuesta oficial:** quien la envió puede verla y retirarla (`retirar_propuesta`, «Retirar la propuesta»), y el desafío vuelve a negociación. Si pasa su fecha sin respuesta, se cierra «sin acuerdo».
- **Tablero:** una publicación con fecha pasada no se acepta y se expira. Cambiarle fecha o modalidad retira las respuestas pendientes y les avisa, para que vuelvan a responder.
- La sanción del club frena sólo lo que todavía no se acuerda, no un partido ya publicado. Los avisos de resultado llegan también a quien tiene el permiso `results`.
