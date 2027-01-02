# Pendientes

Última revisión: 2026-12-02

Los ítems siguientes son trabajo no resuelto. Cada uno se separa de los cambios ya versionados y requiere una comprobación explícita para cerrarse.

## Revisión del 2027-01-01

- **Aplicar la 292 en producción** (falta el sí de Vicente). Arnés 292: 24 casos.
- **Por decidir:** el filtro «¿Cuándo?» de Reservas exige que el bloque empiece justo a la hora elegida (207), así que una cancha con bloques a las 19:30 y 21:00 no sale al buscar 20:00.

## Auditoría profunda (2026-12-25)

**No queda ninguno de 212 por resolver** (al 2026-12-26: el 187 y el 199 se dejan así por decisión de Vicente; lo corregido va marcado «ARREGLADO»). El 52, el 79 y el 80 se corrigieron con la **258, aplicada en producción el 2026-12-26** (huellas, disparador y permisos verificados; sin probar con cuentas reales): el aviso agrupado sube en la bandeja; salirse o que te saquen descuenta la asistencia por GPS (lo sumado de más antes no se corrige); a un partido empezado no se entra ni se pide cupo. El 187 (el borrador de publicar abre con 14 jugadores y 1 cupo) y el 199 («Volante» y «Mediocampista» aparte) quedan como están: no reabrirlos. Lista en [docs/errores-auditoria-profunda.md](../../errores-auditoria-profunda.md). Casi todos salen de leer el código: reproducir antes de arreglar.

**267, aplicada en producción el 2026-12-28 con el sí de Vicente (ensayo 8/8):** una cancelación entre clubes, un solo aviso al administrador inscrito. No depende de ningún cambio de cliente.

**Los últimos 39 bajos (2026-12-26):** clubes, reservas, ajustes y legal. **266, aplicada en producción el 2026-12-26** (#179, quitar el teléfono; huellas y permisos verificados, sin probar con una cuenta real). **Por decidir:** la privacidad ahora nombra a Vercel y Google sin subir `VERSION_LEGAL`; #176 (exportar como archivo en el teléfono) llega con el próximo build y no se probó en un equipo real; un club con reservas en su historial no se puede eliminar (#113).

### Los medios: corregidos; migraciones 250 a 257 aplicadas en producción (2026-12-26)

Aplicadas con el sí de Vicente y comprobadas por huella de cada función, disparadores, política y permisos (anon no ejecuta ninguna). No se probó su comportamiento en producción con cuentas reales.

- 250 (#7): sin terminar el alta no se entra a un club por enlace. 251 (#34): «/todos» del desafío avisa a quien puede leerlo. 252 (#166): cuenta suspendida no cambia foto ni portada. 253 (#67): no se sale de un partido empezado. 254 (#97, #98, va después de la 250): sacar no es «abandonó» y el enlace no readmite. 255 (#100): quien salió ve sus cobros. 256 (#130): contacto sólo en reservas confirmadas. 257 (#104): el aviso del desafío dice el formato.

**Por decidir:** la política de privacidad ahora menciona nombre y apellido pero `VERSION_LEGAL` no subió; #187 (el borrador de 14 jugadores con 1 cupo) se dejó como estaba por ser decisión previa.

**259, aplicada en producción el 2026-12-26** (huella verificada): `delete_club_as_admin` fallaba a veces con «El club se quedaría sin administrador» si había integrantes (según el orden de las filas; puso rojo el arnés 254 en CI). Ninguna pantalla lo llama.

**Visto al arreglar, sin corregir:** una cuenta suspendida aún cambia la bio, la portada de un partido y el escudo.

### Los 21 altos: corregidos y en producción (2026-12-26)

Las migraciones **241 a 249 están aplicadas en producción**: la huella de sus 13 funciones coincide con la de los archivos, los disparadores y las 4 políticas de `club-logos` están activos y `anon` no ejecuta ninguna. **No se probó su comportamiento en producción con cuentas reales** (sí en una base nueva, en los arneses del CI).

**Decisiones que tomé y conviene confirmar:** regla de «solo el creador» (#89; Integrantes todavía deja a cualquier admin expulsar a otro, incluido el creador); equivalencia Recreativo…Élite ↔ Nivel A–D en `src/utils/equivalenciaNivel.js` (#182); botón «dejar cupos libres» en vez de cambiar el borrador de 14 jugadores (#181); `VERSION_LEGAL` no subió aunque cambiaron los topes en los Términos (#2).

**Visto al arreglar:** `fijarNuevaPassword` (`src/services/recuperacionPolicy.js`) no nota si falla el cierre de las otras sesiones, porque `signOut` devuelve el error sin lanzarlo.

## Los 100 errores del jugador casual (2026-12-25)

**Los 100 están arreglados** (25 altas, 58 medias y 17 bajas). La lista se retiró; está en el historial de git (`docs/errores-jugador-casual.md`, commit `3e020c7`). Lo que falta abrir en la app está en [por-probar](por-probar.md).

- **Migración 240 aplicada en producción el 2026-12-25** con el sí de Vicente: el desafío sigue la hora del partido, avisa al terminar y el tablero abierto conserva la modalidad (ver [Clubes](../funcionalidades/clubes.md)). Los cinco cuerpos desplegados coinciden con el archivo; no necesitó desplegar Edge Functions.
- **Migración 239 aplicada en producción el 2026-12-25** con el sí de Vicente, tras ensayarla en una transacción que se deshizo (7/7): el aviso de un reclamo distingue atraso («dice que llegó a tiempo») de ausencia («dice que sí estuvo»). Sólo cambia textos de `truescore_reclamar`.

- **Migración 238 aplicada en producción el 2026-12-25** con el sí de Vicente, tras ensayarla en una transacción que se deshizo (29/29): se guarda la fecha de nacimiento (privada, `perfil_nacimientos`) y el cron `futfinder-edades` pone la edad al día cada madrugada. Con la app publicada, todas las cuentas ven «Actualizamos los términos» una vez. Al aplicarla, 7 de 35 cuentas tenían edad y ninguna fecha: la agregan en Editar perfil. La única que declaraba menos de 14 se eliminó ese mismo día con el sí de Vicente, por `delete_my_account()`; con ella se fue su club (era su único integrante) y 9 desafíos. **Falta:** sus archivos de Storage, anotados en `cuentas_por_limpiar`; los borra `eliminar-cuenta` en su próxima pasada.

- **Migración 237 aplicada en producción el 2026-12-25** con el sí de Vicente, tras ensayarla en `begin … rollback` (9/9): cambiarse desde un asiento asignado no cuesta, «no pedir asistencia» deja de cobrarle al organizador, y el recordatorio de 1 hora respeta su interruptor. «Gestionar partido» ya lo dice así cuando `pedir_asistencia = false`.

## Hecho el 2026-12-28: migración 236

- **236, arreglos del primer día**: (1) quien entra con Google recibe un @usuario sacado de su nombre y no de su correo; (2) un partido con la solicitud pendiente ya no sale en la bandeja de Chat; (3) al entrar a un partido, los mensajes anteriores no cuentan como no leídos; (4) el recordatorio de calificar llega cuando el partido termina (inicio + duración), no a los 90 minutos fijos. Arnés `236_arreglos_del_primer_dia_test.sql`: 20/20 en seco contra producción y en local; sin la migración fallan 12. **Aplicada en producción el 2026-12-28** con el sí de Vicente.

## Hecho el 2026-12-23

- **Migraciones 232 (categoría), 233 (invitación al club por enlace) y 234 (partido visible sin cuenta)**: ensayadas juntas en seco contra producción (arnés `233_invitacion_categoria_y_partido_publico_test.sql`, 23/23) y **aplicadas en producción el 2026-12-23** con el sí de Vicente. Falta recorrerlas en la app con una cuenta (publicar con categoría, compartir y usar el enlace de un club). La **235** (índice de `club_enlaces.creado_por`, que pidió el arnés de la 170 en el CI) se aplicó en producción el mismo día.
- **Entrar con Google (sólo web)**: el código está; falta que Vicente cree el cliente OAuth en Google Cloud y active el proveedor en Supabase (Authentication → Sign In / Providers → Google; URL Configuration con `https://www.futfinder.cl/**`). Hasta entonces el botón no aparece: la web pregunta una vez si el proveedor está encendido (`googleActivo` en `services/auth.js`) y sólo entonces lo dibuja. En la app nativa no se ofrece: obligaría a ofrecer también Apple (guía 4.8).

## Lo que dejó abierto la auditoría de flujos (2026-12-20)

Los ~130 hallazgos de la auditoría de flujos (diez jugadores simulados) se corrigieron el 2026-12-20 y el informe se borró. Se probaron con lint y pruebas, **no con la app abierta**. Queda:

- **Probar con la app abierta** lo que la lectura no confirma: el atrás del navegador y el gesto de iOS con el «¿Salir sin guardar?» (`useConfirmarSalida`, con `beforeRemove`); que `irAPestana` (ahora con `popTo('Main')`) vuelve a la `Main` de abajo y no apila otra; el popup de Flow bloqueado en Safari iOS (ahora `abrirPago` muestra «Abrir la ventana de pago»).
- **`cargar-saldo` y `flow-retorno` desplegadas el 2026-12-20**: el rebote de Flow vuelve a la pantalla de ESE cobro (`/saldo/cargar?pagoId=…&reservaId=…`). Falta comprobar en el sandbox que Flow conserva `?pago=&reserva=` en `urlReturn`.
- **La 223, 225, 226 y 227 se aplicaron en producción el 2026-12-20** con el sí de Vicente, tras ensayarlas juntas en `begin … rollback` (223: mismas filas en las 35 cuentas; 225 3/3, 226 4/4, 227 3/3). Mientras no se redespliegue `cargar-saldo`, pedir otro monto reutiliza el enlace anterior (no importa sin claves de Flow).
- **Confirmar no mira si la cancha se apagó o el recinto se despublicó**: lo cierra la **228** (`confirmar_reserva_interna` y `confirmar_pago` contestan `cancha_no_disponible`; en una dividida se devuelven las partes, una carga para reservar queda en el saldo y un cobro directo queda en `reversar`). Ensayada en seco contra producción el 2026-12-21: 25/25 con ella, 8/25 sin ella. **Aplicada en producción el 2026-12-21** con el sí de Vicente; el arnés pasó 25/25 contra producción después de aplicarla, sin dejar restos. La **229** (escrita el 2026-12-21, ensayo en seco 19/19 y 8/19 sin ella, **aplicada en producción el 2026-12-21** con el sí de Vicente; arnés 19/19 contra producción después, sin restos) hace que tampoco se cobre: `autorizar_cobro_reserva` en una dividida no cobra, cierra el grupo y devuelve lo pagado; `iniciar_carga_saldo` con reserva no crea la orden (`codigo: cancha_no_disponible`). La **230** (aplicada el 2026-12-21 con el sí de Vicente; ensayo 14/14 y 4/14 sin ella, arnés 14/14 contra producción después, sin restos) hace que `crear_reserva` tampoco cree reservas en un recinto despublicado («Cancha no disponible»); es el único `insert into reservas`, y `reservar_cancha_del_partido` pasa por ella. La **231** (aplicada el 2026-12-21 con el sí de Vicente; ensayo 16/16 y 8/14 sin ella, arnés 16/16 contra producción después, sin restos) cierra lo último: el horario (`cancha_horario_reglas`) y la tarifa (`cancha_tarifas`) se ven sólo si quien pregunta ve la cancha (RLS de `canchas_reservables`: encendida en recinto publicado, o personal del recinto).
- **B9, probado en el navegador contra la base local el 2026-12-21** (propuesta → recinto → hora → «Usar», atrás y desde el chat: bien). Recargar `/desafio/:id/cancha` perdía el modo propuesta; `ReservasScreen` ahora reconstruye la intención desde `route.params.challengeId` y, desde el 2026-12-23, también `modalidad` (viaja en la dirección); el título no. Recarga comprobada en el navegador local. **Atrás del navegador (web), arreglado el 2026-12-22 y comprobado en el navegador local:** desde la tarjeta del chat, `irALaPropuesta` vuelve al hilo con `popTo` y apila la propuesta (el `reset` no recortaba el historial); el atrás ya no pasa por Horario/Recinto/Búsqueda/Resumen. **Residuo menor sin arreglar:** quedan entradas «hacia adelante» viejas (`history.length` 6); un segundo «adelante» pasa un instante por `/recintos/<id>` y la app rebota a la propuesta. Antes de esto: El 2026-12-21 se arreglaron, hallados en el mismo recorrido: los `reason` de `{ok:false}` llegaban crudos a la pantalla (`ArmarReserva`, `InvitarJugadores`, `ResumenReserva`; `comoResultadoRecinto` los mueve a `error.message`), «El grupo» de una reserva cerrada sin salida, y `FechaHora` en blanco con un recinto despublicado (`ResumenReserva` abierto por URL en esas condiciones avisa desde el 2026-12-23: recinto o cancha no disponible, o «Reintentar» si fue la red). Lo anterior: «Elegir de FutFinder» (propuesta) y la tarjeta de la cancha del chat ya no cierran nada: abren `BuscarRecinto` (la misma `ReservasScreen`, apilada, `/desafio/:challengeId/cancha`) encima, y al elegir, `irALaPropuesta` (`utils/navigation.js`) hace `popTo('ClubProposal', …, { merge: true })` o deja hilo + propuesta. Se quitó `borradorPropuesta.js` (era memoria, no sobrevivía a recargar). Falta recorrerlo en la app con una cuenta.
- **Correo y edad del alta en `sessionStorage`** (web, sólo mientras dura el alta, en `datosParaVerificar.js`): sin eso, recargar la verificación perdía el correo. Decidir si se acepta.

## Lo que sigue abierto (2026-12-02)

- **El CI «Arneses SQL» (medido el 2026-12-19, base desde cero, 180 arneses): el 217 impedía que corriera ninguno y se arregló; los otros 6 que fallaban (130, 44, 47, 90, 152 y 170) se arreglaron el mismo día.** Cuatro eran de los límites de clubes de antes de Premium (sus clubes ahora son Premium dentro del arnés), el 152 se retiró (lo reemplazó el de la 208) y el 170 señalaba algo real, que corrige la migración 220 (dos índices de llaves foráneas de `club_partidos_externos`, de la 218). **La 220 está aplicada en producción desde el 2026-12-19** y el CI de arneses quedó verde (179/179).

Resumen de todo lo vivo de esta nota; el detalle y la evidencia están en la sección que se cita. Medido el 2026-12-02 contra producción con consultas de sólo lectura: tiene todas las migraciones hasta la **216** salvo la **149** y la **190** (la **217**, cinco niveles de partido, y la **218**, partidos fuera de la app, se aplicaron el 2026-12-08); `mfa_obligatoria_staff` y `pagos_en_pausa` apagadas; ningún cron llama a `conciliar-pagos`; 0 pagos `pendiente` de más de 24 horas.

**Espera un build nuevo.** Las apps instaladas no traen `expo-updates` (está en el repositorio desde la auditoría de lanzamiento, pero nunca se probó en un build), así que todo lo que cambia lo que el servidor exige tiene que esperar a que la gente actualice:

- La **149**, que cierra las nueve columnas de preferencias de `profiles` (hoy `authenticated` todavía lee `search_radius_km` de otro perfil). Ver «P2 — La 149 espera un build».
- Los **tipos de carácter de la contraseña** en el panel, en el mismo build que la 149. Ver «P2 — Los tipos de carácter de la contraseña…».
- Encender **`mfa_obligatoria_staff`** (167), cuando el personal haya activado su código.
- Íconos, imagen de inicio, permisos sobrantes y el color de la notificación de Android, que ya están en el repositorio.
- **Probar `expo-updates`** en ese build: si funciona, lo que venga después ya no espera a las tiendas.
- **Push de punta a punta en teléfonos reales**. Ver «P1 — Validar el envío push…». No se puede desde una Mac sin Xcode ni SDK de Android.

**Espera a la empresa y a Flow** (decisión de Vicente: las credenciales van a nombre de FutFinder SpA):

- La **190** y la Edge Function `conciliar-pagos`, construidas y probadas, sin aplicar ni desplegar. Ver «Diseño propuesto: conciliar los pagos…».
- **La 279 (datos de pago y acuerdo del recinto), aplicada en producción el 2026-12-29 con el control apagado.** Vicente está en `tesoreros` desde el 2026-12-30 (le falta activar los dos pasos en su cuenta). Falta encender `mandato_recinto_obligatorio` antes del primer cobro real (después de confirmar la cuenta de cada recinto publicado, o desaparecen del buscador). Las cuatro dudas de impuestos del anexo del diseño siguen sin respuesta. Las liquidaciones, «Ingresos» y el resumen mensual están en la **291**, aplicada en producción el 2027-01-01; no arma nada hasta que se encienda. Encender el control también fija desde qué reservas se paga a los recintos.
- Las claves de Flow. Hasta entonces no hay cómo cargar saldo, y la devolución a tarjeta sigue siendo manual.

**Cuentas o pagos que tiene que hacer Vicente** (ver «Operación» en la auditoría de lanzamiento):

1. Supabase al plan Pro: respaldos, que no se pause y la protección de contraseñas filtradas.
2. Sentry: organización, proyecto y DSN en EAS y Vercel.
3. Expo: seguridad reforzada de push, con el token en `send-push` y en Vault.
4. Panel de Supabase → Authentication: TOTP, duración del OTP, del JWT y rotación del refresh token.
5. Enlaces universales: el Team ID de Apple y la huella SHA-256 de Android.

**Decisiones de producto abiertas:**

- **¿Hay superficie pública sin cuenta?** `anon` no ejecuta ninguna de las funciones que se le habían dado a propósito (historial del club, disponibilidad, precios, estadísticas). Ver «P2 — La migración 114…» y «P4 — `historial_publico_club()`…».
- **Partidos entre clubes y «partidos jugados» del perfil:** hoy no suman. Ver «Decisiones de producto pendientes».
- **Los dos textos del aviso de desafío:** producción manda la versión corta. Ver «Dos textos del aviso de desafío».
- **`ratings.rater_id`:** cualquiera con sesión ve quién calificó a quién (comprobado el 2026-12-02).
- **`matches` se lee sin cuenta con `id_organizador`:** va con la decisión de la superficie pública.

**Justo antes del lanzamiento:** la limpieza de clubes y usuarios de prueba, preparada y ensayada; se corre con respaldo y con el sí de Vicente.

**Sin mirar todavía:** en la app, un resultado rechazado que deja el desafío en disputa (el paso 7 de la comprobación visual del historial, 2026-10-01); hoy no hay ningún desafío en `resultado_en_disputa`.

**Conocido y aceptado por ahora:** «Ver todo» del Perfil trae sólo las últimas 20 participaciones; un aviso en `failed` no se reenvía (a propósito).

Las secciones ya resueltas se borraron de esta nota el 2026-12-02; su texto sigue en el historial de git. La moderación, que vivía acá, pasó a [Moderación](moderacion.md).

Lo que dejó la revisión como jugador (2026-11-30 y 2026-12-01) se cerró entero en `main`: registro más corto, nombre de pila, Fútbol 5 en el perfil (206), «¿Cuándo?» en Reservas (207), «Unirme» y la limpieza de lo que quedó sin uso.

Los dos informes del 2026-09-23 (`PENDIENTES_CALIDAD_2026-09-23.md`, la lista de calidad de Inicio, Chat, Perfil, Avisos y Ajustes, y `ERRORES_CHATS_NOTIFICACIONES_2026-09-23.txt`, la auditoría de chats y avisos que la alimentaba) **se cerraron enteros y se borraron el 2026-11-13**: cada ítem quedó con su commit en `main`, listado abajo en «Cerrados de los informes del 2026-09-23». El texto completo sigue en el historial de git.

## Diseño propuesto: conciliar los pagos que quedaron `pendiente` (2026-11-14)

**Construido el 2026-11-18, sin aplicar ni desplegar** (migración 190, Edge Function `conciliar-pagos`, lógica en `_shared/conciliarPagos.ts`). Probado: 14 pruebas de Deno, arnés `190_…_test.sql` 11/11 en local y contra producción con rollback, y de punta a punta en local con Flow simulado (`node scripts/conciliar-pagos-local/probar.mjs`: ocho casos, segunda pasada idempotente). Para encenderlo, ver el encabezado de la 190 (un secreto en la función y el mismo en Vault). Las tres decisiones de abajo se tomaron con lo propuesto: 20 minutos, sólo la revisión diaria, y ningún cierre a la fuerza.

**El hueco, comprobado.** Un pago pasa de `pendiente` a otro estado sólo si llega el aviso de Flow (`flow-confirmacion`) o si la misma persona vuelve a tocar «pagar» (`pagar-reserva` pregunta por el token anterior). Ninguna de las 13 tareas de `pg_cron` mira `pagos`: `vencer_reservas_pasadas` vence la reserva y manda a devolver los pagos `pagado`, pero deja los `pendiente` como están. Si alguien paga y el aviso se pierde —Flow reintenta, pero no para siempre— y no vuelve a la app, queda **plata cobrada con el pago en `pendiente` y sin ninguna marca**: no aparece en la revisión diaria, que sólo lista `reversar`. Hoy no hay pagos reales, así que no hay plata afectada.

**La propuesta.**

1. **Una Edge Function nueva, `conciliar-pagos`**, sin JWT de usuario y protegida por un secreto propio en la cabecera (el mismo patrón de `send-push`, con el secreto en Vault). Tiene que ser Edge Function y no SQL porque hay que firmar la consulta a Flow con la Secret Key, que no vive en la base.
2. **La llama `pg_cron` cada 10 minutos** con `net.http_post` (ya se usa para el push).
3. **Qué revisa en cada pasada:** los pagos `pendiente` con `referencia_externa` (token) cuya creación tenga más de N minutos (N = la vida del enlace, 15, más un margen), de a un lote chico (20) y los más viejos primero. Los `pendiente` **sin** token no se le preguntan a Flow —nunca llegó a existir un cobro que la persona pudiera pagar— y se cierran como `expirado` pasado el mismo plazo.
4. **Qué hace con cada uno,** preguntando `payment/getStatus` por el token y reusando lo que ya existe, sin lógica nueva de dinero:
   - Flow dice **pagado** → `registrarCobro` (`_shared/flowPagos.ts`), el mismo camino del aviso: confirma, o deja en `reversar` si la hora ya se la llevó otro o la reserva venció, o marca la diferencia de monto.
   - Flow dice **rechazado o anulado** → `rechazar_pago` con `fallido`/`expirado` (`accionSegunEstado`).
   - Flow dice **pendiente** → no se toca. **Un enlace puede seguir pagable**: marcarlo vencido de nuestro lado sin que Flow lo haya cerrado es justo como se pierde un cobro. Sólo se cuenta para la alerta.
   - Flow **no contesta** → no se toca; se reintenta en la pasada siguiente.
5. **Idempotente por construcción:** `confirmar_pago`, `pago_cobrado_sin_reserva` y `rechazar_pago` ya reconocen un pago resuelto, así que conciliar y recibir el aviso a la vez no duplica nada (lo ejercita `scripts/carrera-dos-pagos.mjs` para `confirmar_pago`).
6. **No mira la pausa** (`pagos_en_pausa`): conciliar no crea cobros, y es justamente lo que tiene que seguir andando durante una pausa.
7. **Qué deja a la vista:** una fila por pasada en una tabla chica (`conciliaciones`: cuándo, cuántos revisó, confirmados, cerrados, sin respuesta) y, en la [revisión diaria](revision-diaria.md), una consulta nueva: pagos `pendiente` con más de 24 horas, que con esto debería venir siempre vacía.

**Cómo se prueba antes de aplicar:** la decisión por estado es lógica pura y va con pruebas de Deno; el recorrido completo, contra la base local con un Flow simulado (un servidor de mentira que contesta `getStatus`), más un arnés SQL para la selección del lote.

**Decisiones (tomadas el 2026-11-18 con lo propuesto; se pueden revisar):**

- **¿Cuánto se espera antes de mirar un pendiente?** Propongo 20 minutos (15 del enlace + 5).
- **¿Quién se entera, y cómo, cuando la conciliación encuentra plata cobrada sin reserva?** Hoy esos casos sólo aparecen en la consulta de la revisión diaria. ¿Basta eso, o quieres un correo al de contacto por cada uno?
- **¿Un `pendiente` que Flow sigue informando como pendiente después de días se cierra a la fuerza?** Yo no lo cerraría sin que Flow lo dé por vencido; si quieres un tope (por ejemplo 48 horas), hay que confirmar antes con Flow que un cobro de esa edad ya no se puede pagar.

## Auditoría de lanzamiento (2026-11-13)

> Lo que se cambió en esta tanda y **falta probar** está junto en [Por probar](por-probar.md): se prueba todo al final.

Revisión de qué falta para publicar en las tiendas: base de datos, Edge Functions, cliente, tiendas y operación. Lo comprobable se contrastó contra producción con consultas de sólo lectura.

### Lo que sigue abierto de esa auditoría

- **Seguridad, con cuenta normal: cerrada el 2026-11-13 con la migración 177** (ver [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md), «Tercera pasada»). Queda de esa lista: `ratings` muestra a cualquiera con sesión quién calificó a quién (`rater_id`); `profiles.edad` lo ve cualquiera con sesión sobre perfiles descubribles (se cierra con la 149, que espera build). La migración 167 (dos pasos obligatorios para el personal) **se aplicó el 2026-11-13 con la bandera apagada**; encenderla espera el build con las pantallas y que el personal active su código (ver [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md), «Qué falta aplicar o desplegar», punto 4).
- **Flow, antes de las claves de producción: resuelto en código el 2026-11-13; la migración 178 está aplicada, y `pagar-reserva` y `flow-confirmacion` se desplegaron como v4 el mismo día** (desde el contenido del repositorio; probadas desde fuera: `flow-confirmacion` contesta 405 a un GET y 503 «sin configurar» porque no hay claves de Flow; `pagar-reserva` contesta `configurada: false` y 401 sin cabecera). Lo que de verdad cobra se prueba recién con claves de sandbox. Qué cambia:
  - Reintentar ya no pide otra transacción a Flow con la misma orden. Se le pregunta por el token anterior (`queHacerConPendiente`): si ya se cobró, se registra; si sigue pendiente por el mismo monto, se devuelve el mismo enlace (`pagos.datos.url` y `montoFlow`, que se guardan desde ahora); si no, se cierra (`rechazar_pago`) y se arma una orden nueva. Si no se le puede preguntar a Flow, no se arma otra: 502 con el motivo.
  - Un cobro que Flow confirmó y no confirma una reserva (monto distinto, o pago ya cerrado porque alguien pagó un enlace viejo) queda `reversar` con `reversa_nota` y aviso a la persona (`pago_cobrado_sin_reserva`, `_shared/flowPagos.ts`). Entra en la cola de «plata por devolver» de la [revisión diaria](revision-diaria.md).
  - `FLOW_AMBIENTE` es obligatorio (`sandbox` o `produccion`); sin él la pasarela queda «no conectada». La pantalla de pago avisa «modo de prueba» en sandbox.
  - `flow-confirmacion`: 400 a un token sin forma o que Flow no reconoce, 405 a lo que no es POST, tope de 120 avisos por minuto e IP (`limite_aviso_de_pago`), y logs sin la respuesta entera de Flow (traía el correo de quien paga).
  - Saldo (latente): candado por pagador en `confirmar_reserva_interna` y `for update` en `admin_cancelar_reserva`.
  - Lo que sigue sin resolver de pagos: ningún cron vence los pagos `pendiente` viejos (se cierran al reintentar o con el aviso de Flow); la devolución a tarjeta es manual; y que nadie deje `FLOW_AMBIENTE=sandbox` con recintos reales: una reserva confirmada con tarjeta de prueba ocupa la cancha de verdad.
- **Tiendas y producto:** `expo-updates` configurado (`runtimeVersion` por `fingerprint`, un canal por perfil en `eas.json`) pero sin probar en un build, enlaces universales preparados pero sin los dos datos que faltan (Team ID de Apple y huella SHA-256 de Android; ver [Navegación](../arquitectura/navegacion.md)). **Cerrado:** los reportes se resuelven desde la app (migración 194, 2026-11-18), menores fuera de búsquedas (177), edad mínima 14 (186), y desde el 2026-11-18 los términos y la política nombran a FutFinder SpA, RUT 78.524.079-0, Av. Papa San Pedro 9477, Pudahuel (`EMPRESA` en `src/data/legal.js`), y «Exportar mis datos» trae todo lo propio (migración 192).
- **Operación (revisado el 2026-11-18).** Ya resuelto: hay CI (`.github/workflows/ci.yml` corre `npm run verify` con Deno obligatorio y el build web; `arneses.yml` arma la base desde cero y corre los arneses SQL; los dos en verde), Deno está en las dos Macs, y el cron de comprobantes de push funciona (migración 193). **Lo que espera una cuenta o un pago (no lo puede hacer una sesión):**
  1. **Supabase al plan Pro** (organización `FutFinder`, hoy `free`): respaldos diarios restaurables, que el proyecto no se pause por inactividad, y poder encender la protección de contraseñas filtradas (Authentication → Policies). Con pagos reales andando, no es opcional.
  2. **Sentry:** crear la organización y un proyecto React Native; poner el DSN en `EXPO_PUBLIC_SENTRY_DSN` (EAS, entornos `preview` y `production`, y Vercel para la web) y un `SENTRY_AUTH_TOKEN` en EAS para subir los mapas de origen. Sin DSN la app no manda nada (está hecho así a propósito).
  3. **Expo, seguridad reforzada de push:** activarla en expo.dev (proyecto → Credentials → Push), y guardar el token de acceso en dos lugares: el secreto `EXPO_ACCESS_TOKEN` de la Edge Function `send-push` y Vault con el nombre `expo_access_token` (lo lee `check_push_receipts`, 193). Sin eso, quien consiga un token de push puede mandarle avisos a ese teléfono directo por Expo.
  4. **Panel de Supabase → Authentication:** confirmar que *MFA → TOTP* está habilitado (enroll y verify), la duración del OTP (900 s), la del JWT y la rotación del refresh token.

## Decisiones de producto pendientes

- **Pregunta de producto abierta: un partido entre clubes no suma a `profiles.partidos_jugados`.** Quien jugó y quedó `confirmado_gps` sigue viendo «0 partidos jugados». Puede ser correcto —la migración 50 cerró a propósito la puerta genérica que tocaba la reputación—, pero hay que decidirlo; ver [Pruebas](pruebas.md), recorrido del 2026-10-21. Desde I03 (`c44bbe8`) Inicio cuenta `asistencias_confirmadas`, como Perfil, y ya no `profiles.partidos_jugados`; la pregunta de si un partido entre clubes debe sumar sigue abierta.
- **`matches` se lee sin cuenta, con `id_organizador` incluido** (también `clubs`, `club_photos` y lo de recintos). No se cerró a propósito: es la decisión de «superficie pública sin cuenta» de más abajo, y el arnés de la 44d exige que `anon` vea los partidos normales. Si la respuesta es «no hay vitrina», se cierran igual que las tres que cerró la 171; si es «sí», que sea por una función que devuelva sólo lo que se muestra.

### Dos textos del aviso de desafío

`notify_club_challenge_responded` manda en producción «Coordinen los detalles por el chat.» y «Puedes desafiar a otros equipos.». Las migraciones **26 y 28** dicen «…los detalles **del partido** por el chat.» y «…a otros equipos **desde tu club**.». El cuerpo desplegado llega con saltos de línea de Windows, así que en algún momento se pegó desde otra parte; no hay forma de saber cuál es la intención vigente.

- **Qué se hizo:** conservar lo que la gente recibe hoy, y que el repositorio deje de decir otra cosa. Cambiar copia de producción por mi cuenta no corresponde.
- **Acción (de Vicente):** si prefiere los textos largos, es una línea en una migración nueva — nunca editando la 26, la 28 ni la 162.

## P2 — La migración 114 cerró a `anon` las CATORCE funciones que el producto le había abierto

> Descubierto el 2026-10-15 al correr los 120 arneses juntos. **No urge** —hoy ninguna pantalla llama nada sin sesión— pero es una decisión de producto revertida en silencio, y se arregla mejor ahora que cuando haya una página pública esperándola.

- **Qué pasó.** A lo largo del historial, varias migraciones concedieron `execute` a `anon` **a propósito**, cada una con su motivo y varias con un caso de arnés dedicado a comprobarlo. La migración **114** («anon no ejecuta nada») barrió TODAS las funciones de `public` para quitarle a `anon` el `execute` que `alter default privileges` le concedía a su nombre — un problema real, bien diagnosticado: 56 funciones `security definer` ejecutables por `anon` sin que nadie lo pidiera. **Pero el barrido no llevaba lista de excepciones**, así que se llevó por delante las concesiones deliberadas.
- **Medido: de las 14 funciones que alguna migración concede explícitamente a `anon`, hoy `anon` no puede ejecutar NINGUNA.**

  | Función | Quién se la concedió, y para qué |
  |---|---|
  | `historial_club(uuid,integer)` | **49** — el historial público de un club. Su caso 11 se llama «anon ve lo público, escudos incluidos» |
  | `historial_publico_club(uuid,integer)` | **44d** — la proyección estrictamente pública de un encuentro |
  | `get_disponibilidad_cancha(uuid,date)` | **54, 60, 64, 65, 84** — cinco veces en treinta migraciones |
  | `buscar_complejos(numeric,numeric,text,integer)` | buscar recintos sin cuenta |
  | `precio_de_bloque(uuid,date,time)` | el precio de una hora, sin cuenta |
  | `club_estadisticas(uuid)`, `club_record(uuid)` | las estadísticas públicas de un club |
  | `inicio_de_reserva`, `fin_de_reserva`, `desafio_reglas`, `distancia_km`, `normaliza_telefono_cl`, `sin_tildes` | ayudantes puros que acompañaban a las anteriores |
  | `expire_old_challenges()` | (conviene mirar ésta aparte: no es obvio que deba ser de `anon`) |

- **Por qué nadie se enteró:** los arneses que lo habrían cazado el mismo día —**44b, 49, 58, 60, 64, 65 y 69**— se pusieron rojos a la vez y no se volvieron a correr hasta ahora. Los siete están actualizados para medir lo que de verdad pasa, con el conflicto escrito dentro de cada uno y la indicación de cómo revertirlos: corren como `authenticated` y vuelven a `set local role anon` el día que se decida reabrir. Las funciones en juego en los tres últimos son `precio_de_bloque`, `get_disponibilidad_cancha` y `search_canchas`.
- **Esto explica el P4.** La nota de `historial_publico_club()` decía que `historial_club()` «ya funciona para `anon`» y el 2026-10-14 se corrigió como si fuera un error de la nota. **No lo era: era cierto cuando se escribió.** Lo reversó la 114.
- **La decisión que hace falta** no es función por función, es una sola: **si FutFinder tiene superficie pública sin cuenta**. Si la respuesta es sí, se reabren con una lista explícita —y el barrido de la 114 debería llevar esa lista para que no vuelva a pasar—. Si es no, hay que retirar las concesiones de catorce migraciones y los casos de arnés que las comprueban, para que el repositorio deje de decir dos cosas distintas.
- **Verificación necesaria:** con `set local role anon`, cada función de la lista que se decida reabrir responde; las que no, dan 42501; y ningún arnés queda afirmando lo contrario de lo que la base hace.

## P1 — Validar el envío push de extremo a extremo en dispositivo físico

- **Dominio afectado:** avisos y push.
- **Evidencia:** `send-push` tiene pruebas de lógica y SQL, mientras que el registro de push nativo se omite en web y simuladores; la entrega final depende de permisos, Expo, tokens, webhook y cron remotos.
- **Acción:** configurar el archivo de servicios Android/secretos EAS y los servicios remotos autorizados; probar registro, preferencias, recepción y tratamiento de token inválido en hardware físico.
- **Verificación necesaria:** una matriz Android/iOS en dispositivos físicos confirma permisos, token, una categoría permitida, una bloqueada por preferencia y la recuperación ante token inválido. Las pruebas web no cierran este pendiente.
- **No se puede avanzar desde la Mac en la que se trabaja hoy:** no tiene Xcode ni el SDK de Android, así que ni siquiera se llega a un build para instalar.

## P4 — `historial_publico_club()` quedó sin consumidor

- **Dominio afectado:** base de datos y la futura página pública de un club.
- **Evidencia:** la creó la migración 44d como la proyección estrictamente pública de un partido de clubes terminado (clubes, día, marcador y V/E/D) y la 48 le rellenó el marcador. Desde la 49, la aplicación lee el historial con `historial_club()`, que devuelve más —escudos y nivel— y reserva la hora exacta y la cancha para los integrantes de los dos clubes. Ninguna pantalla, servicio ni Edge Function llama ya a `historial_publico_club()`; sólo la usan `44d_partido_privado_test.sql` (caso 15) y `49_historial_test.sql` (caso 5), que la comparan a propósito.
- **Por qué NO se elimina:** sigue siendo el contrato que fija qué es público de un encuentro terminado, y `clubs.slug` existe desde la migración 11 «para la futura página pública `futfinder.com/club/<slug>`», donde el visitante es `anon` — el caso exacto que esta función atiende. Retirar una función aplicada porque hoy no tiene quien la llame es perder la referencia sin ganar nada; su coste es una función `stable security definer` de sólo lectura.
- **El detalle que hay que recordar si se usa:** su `join` contra `club_match_results` es `left`, así que publica cualquier partido `finalizado` **aunque nadie haya confirmado el marcador**, con los goles en `null`. `historial_club()` hace ese join interno justamente para no publicar un partido como jugado sin resultado. Quien construya la página pública tiene que elegir una de las dos a conciencia.
- **CORRECCIÓN del 2026-10-14, matizada el 2026-10-15: «ya funciona para `anon`» era falso HOY, pero era cierto cuando se escribió** — lo reversó la migración 114 (ver el P2 de arriba, que cubre las catorce funciones afectadas). Medido con `set local role anon` contra producción: `historial_club()` y `historial_publico_club()` dan **42501** las dos. Ninguna la puede ejecutar `anon` —el `execute` es de `postgres`, `authenticated` y `service_role`— así que la recomendación que estaba escrita acá habría mandado a quien construya la página pública directo contra un muro. Elegir cuál se usa **no basta**: hace falta además un `grant execute … to anon`, y eso es una decisión de seguridad, no un trámite.
- **Lo que un visitante anónimo YA ve hoy, sin que exista ninguna página pública** (medido el 2026-10-14):

  | | `anon` |
  |---|---|
  | `profiles` | **0 filas** — cerrado por las migraciones 142, 143 y 148 |
  | `clubs` | 13 filas (`clubs_read` es `true` para todos) |
  | `club_members` | 15 filas… |
  | …pero esos `user_id` | **no resuelven a nadie**: 0 de 15 llegan a un perfil |
  | `club_photos` | 4 filas |
  | `matches` | 18 de 27 |
  | `historial_club()` / `historial_publico_club()` | **42501** |

  O sea: el padrón de quién pertenece a qué club es legible, pero **anonimizado** —son uuid que no llevan a ninguna persona, porque `profiles` se cerró—. Esa mitigación no es deliberada, es un efecto de las migraciones de privacidad del perfil; si alguien reabriera `profiles` a `anon`, el grafo de membresías quedaría con nombre y apellido sin que nadie tocara `club_members`.
- **Acción:** al construir la página pública del club, decidir si se usa `historial_club()` para todo y, si es así, retirar `historial_publico_club()` con una migración nueva que también actualice el caso 15 de la prueba de la 44d. Nunca editando la 44d. **Y, antes que eso, decidir qué se abre a `anon`:** hoy no hay ninguna función de historial que pueda llamar.
- **Verificación necesaria:** la página pública no muestra ningún partido sin marcador confirmado, y ninguna prueba versionada queda apuntando a una función que ya no existe.

## P2 — Los tipos de carácter de la contraseña esperan a un build nuevo

- **Dominio afectado:** registro y cambio de contraseña.
- **Evidencia (2026-09-18, contra el servidor):** el panel exige **mínimo 8**, activo y verificado (`Ab3!xyz` → `422 weak_password {reasons:["length"]}`). Los **tipos de carácter** se activaron ese día y se volvieron a apagar el mismo día: con ellos puestos, `contrasenalarga` daba `422 {reasons:["characters"]}`.
- **Por qué se apagaron:** la app que está en los teléfonos sólo valida el largo. Con los tipos puestos, alguien escribe `contrasena123`, la app la acepta, se crea la cuenta, se manda el código, la persona verifica su correo y **recién ahí** `updateUser` falla. La contraseña pendiente es de un solo uso: no hay reintento y queda una cuenta confirmada sin contraseña usable. **No hay actualizaciones por aire** (las apps instaladas no traen `expo-updates`; está en el repositorio, pero llega recién con el próximo build), así que el arreglo del cliente no llega hasta que se distribuye un build.
- **Estado del cliente:** ya listo. `validarPassword()` espeja las reglas y corre antes de crear nada; `describeAuthError` traduce el motivo real (`length` / `characters`) en vez de uno fijo.
- **Acción:** distribuir un build con ese cambio y **después** volver a activar «Letters, digits and symbols» en Authentication → Sign In / Providers → Email.
- **Verificación necesaria:** contra el servidor, que `contrasenalarga` vuelva a dar 422 por `characters` y que una válida siga dando 200; y que la app muestre qué falta, no un mensaje genérico.
- **Relacionado:** la protección de contraseñas filtradas (HaveIBeenPwned) del advisor **no se puede activar**: es de plan Pro o superior y la organización está en `free`. Cuando se suba de plan no necesita ningún cambio en la app.

## P2 — La 149 espera un build, igual que las reglas de contraseña

> **Escrita, probada y a medio aplicar (2026-10-01).** La migración **148** ya está en producción y no cambia nada visible. La **149**, que es la que de verdad cierra las preferencias, **no se puede aplicar hasta distribuir un build**.

- **Qué cierra:** nueve columnas de `profiles` que hoy puede leer cualquier cuenta con sesión sobre cualquier perfil descubrible — los cuatro `notif_*`, `pref_region`, `pref_comuna`, `search_radius_km` y los dos `privacy_*`. Dicen dónde busca partidos cada persona, en qué radio, si acepta solicitudes y si eligió ocultarse. El control del arnés lo deja por escrito: una cuenta cualquiera lee el radio de otra.
- **El problema se encogió antes de arreglarlo, y conviene saberlo:** cuando se anotó, `profiles` se leía con `using (true)` y hasta `anon` veía las filas enteras. La 143 cerró eso. Lo que queda es que una cuenta con sesión vea las preferencias de quien se dejó descubrible.
- **Por qué privilegios por columna y no una tabla aparte,** al revés que la 138 y la 139: se probó primero, contra producción y revertido. La política de lectura de la 143 lee `privacy_visible_in_search` y **sigue funcionando** con la columna revocada —una política sobre su propia tabla no exige privilegio de columna—, `buscar_jugadores` es `security definer` y `send-push` usa `service_role`, así que a ninguno le afecta. Mover los datos habría exigido además un trigger, un CHECK, migrar filas y tocar la Edge Function.
- **La trampa, medida antes de escribir nada:** la política `friendships_insert` comprobaba `privacy_friend_requests <> 'nobody'` leyendo la columna directo. Con el revoke falla con `42501 permission denied for table profiles`, y falla **cerrada**: nadie podría mandar una solicitud de amistad y ninguna pantalla lo diría. La 148 la rehizo sobre `perfil_acepta_solicitudes()`.
- **Y el dueño también perdía lo suyo:** los privilegios por columna no son por fila, así que sin `mis_ajustes()` una persona no podría leer ni su propio radio de búsqueda. También medido.
- **POR QUÉ LA 149 ESPERA.** Quitar el `select` de tabla hace que `select('*')` falle entero. Las apps instaladas lo usan en cuatro lugares y **no hay OTA** (las apps instaladas no traen `expo-updates`; está en el repositorio, pero llega recién con el próximo build), así que aplicarla antes del build las deja sin perfil, sin Ajustes y sin Inicio. Es el mismo bloqueo que los tipos de carácter de la contraseña, y **van juntas en el mismo build**.
- **Lo que ya está hecho y es seguro hoy:** la 148 (aplicada) y el cliente, que ya no pide `select('*')` en ninguno de los cuatro sitios y trae las nueve por la RPC. Comprobado contra el esquema aplicado que una app instalada sigue funcionando: `select('*')` todavía pasa.
- **Verificación:** arnés `149_..._test.sql`, que aplica la 149 **dentro de la transacción** y la revierte: control + **8/8**. Y seis pruebas de `npm test` que impiden que vuelva un `select('*')` y que la lista de columnas del cliente se separe de la de la migración.
- **Para cerrarlo:** distribuir el build, aplicar la 149, y recién entonces activar también los tipos de carácter de la contraseña.

## Notas relacionadas

- [Estado actual](estado-actual.md)
- [Pruebas](pruebas.md)
- [Base de datos](../arquitectura/base-de-datos.md)
- [Avisos y push](../funcionalidades/avisos-y-push.md)
