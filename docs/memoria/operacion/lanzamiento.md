# Lanzamiento: el orden

Escrita el 2026-11-18, después de cerrar los bloqueos, la seguridad, Flow, tiendas y legal, infraestructura y moderación del informe de lanzamiento. Lo que queda **no es código**: son cuentas, paneles, fichas de tienda y pruebas con teléfonos reales. Va en este orden porque cada paso necesita el anterior.

## 1. Cuentas y paneles (sólo las puede hacer una persona)

El detalle de los cuatro primeros está en [Pendientes](pendientes.md), «Operación».

1. **Supabase Pro**: respaldos restaurables, que el proyecto no se pause y la protección de contraseñas filtradas. Sin esto no hay respaldo para el paso 5.
2. **Sentry**: el DSN en `EXPO_PUBLIC_SENTRY_DSN` (EAS y Vercel) y `SENTRY_AUTH_TOKEN` en EAS.
3. **Expo, seguridad reforzada de push**: `EXPO_ACCESS_TOKEN` en `send-push` y `expo_access_token` en Vault.
4. **Supabase → Authentication**: TOTP habilitado, duración del OTP, JWT y rotación.
   **Captcha y contraseña actual (la app está lista desde el 2026-12-29).** El orden importa: con el captcha encendido antes de tiempo nadie entra.
   1. Cloudflare → Turnstile: crear un widget **Managed** con el dominio `futfinder.cl`. Entrega una clave de sitio (pública) y una secreta.
   2. `EXPO_PUBLIC_TURNSTILE_SITE_KEY` en Vercel (Production) y en EAS (`preview` y `production`), y volver a publicar la web.
   3. Comprobar en futfinder.cl que se puede entrar. Con el captcha todavía apagado en Supabase, el comprobante se manda y no se exige.
   4. Que los teléfonos de prueba tengan un build con la clave: los anteriores dejan de poder entrar.
   5. Supabase → Authentication → Bot and Abuse Protection: elegir Turnstile, pegar la **secreta** y encenderlo.
   6. Supabase → Authentication → Email: «Require current password when changing password». No depende del captcha. La que pide reautenticación («Secure password change») **no**: exige un código que la app no pide.
   Si algo falla, apagar el interruptor de Supabase lo deja como antes.
5. **Enlaces universales**: el Team ID de Apple y la huella SHA-256 de la firma de Android ([Navegación](../arquitectura/navegacion.md)).
6. **Correo con dominio propio en Resend** y `SOLICITUDES_EMAIL_FROM`: con el remitente de prueba los correos sólo le llegan al dueño de la cuenta de Resend ([Despliegue](../arquitectura/despliegue-y-entornos.md)).
7. **Conciliar pagos**: aplicar la migración 190 y desplegar `conciliar-pagos` con su secreto ([Pendientes](pendientes.md)). Está construida y probada, pero al 2026-11-18 no está en producción.
8. **Flow, cuenta de comercio** (decisión de Vicente, 2026-12-12): el cobro sigue siendo Flow, sin cambiar código, y **el abono va a la cuenta Mercado Pago de FutFinder SpA**. Se comparó con Mercado Pago Checkout Pro: la comisión es la misma (2,89 % o 3,19 % + IVA), Flow abona antes con la tasa baja (3.er día hábil contra 10 días) y le ofrece al jugador Webpay/Redcompra. La cuenta Flow va a nombre de la empresa, porque abona a una cuenta del mismo RUT. Flow **sí acepta Mercado Pago** como banco de abono (aparece en su lista de bancos, comprobado al registrar la cuenta el 2026-12-12); el RUT de la cuenta tiene que ser el mismo del comercio. El email público del comercio es `contacto@futfinder.cl`, un grupo gratis de Workspace que le llega a `vtomasbastias@`. Se pide además una cuenta de sandbox en sandbox.flow.cl, que es aparte.
9. **Flow en sandbox**: `FLOW_API_KEY` y `FLOW_SECRET_KEY` de sandbox en los secretos de las Edge Functions, y `FLOW_AMBIENTE=sandbox` escrito a propósito (sin él la pasarela queda «no conectada»; no hay valor por omisión). Las llaves de sandbox NO van en los secretos del proyecto de producción: con ellas cualquiera confirmaría reservas reales con las tarjetas de prueba públicas de Flow; se usan sólo en la base local (`supabase/functions/.env`, ignorado por git). Con eso `pagar-reserva` deja de contestar `configurada: false` y el botón se enciende.
   **Prueba real de pago con sandbox, ya escrita:** `node scripts/pago-flow-local/probar.mjs` (base local arriba y llaves de sandbox en `supabase/functions/.env`). Crea una reserva de prueba, imprime el enlace de pago de Flow sandbox y, mientras pagas con la tarjeta de prueba, consulta el aviso y comprueba que pago y reserva queden confirmados; borra lo que creó. El enlace dura 15 minutos. **Al 2026-12-21 sigue sin poder correrse** (comprobado ese día: `sandbox.flow.cl` y su `/api` siguen redirigiendo a `web.flow.cl`; la API de producción `www.flow.cl/api` sí responde, código 101 «faltan parámetros» sin claves; los documentos de Flow siguen apuntando a `sandbox.flow.cl/api`). **Al 2026-12-17 no se había podido correr:** `sandbox.flow.cl` redirige a `web.flow.cl` desde el ~13 de diciembre (se avisó a soporte@flow.cl el 17); con ese Flow caído lo que sí está comprobado es la firma (`payment/create` aceptó las llaves el 12 de diciembre) y la conciliación con Flow simulado.
   **SANDBOX PROBADO EL 2026-12-28, pagando Vicente con la tarjeta de prueba:** (1) reserva de $31.500: pago `pagado`, reserva `confirmada`, saldo en 0; (2) carga simple de $1.000: acreditada; (3) Flow devuelve a `flow-retorno` con `pago=` y `reserva=` intactos; (4) pedir $2.000 con una carga de $1.000 a medias da un enlace nuevo, y repetir el mismo monto lo reutiliza (`probar.mjs --cambio`, no hay que pagar); (5) `refund/create` funciona sobre un pago real: contesta `status: created` y cobra comisión ($202 por $1.000). **Falta ver el estado final de un reembolso aceptado** (la persona lo acepta por correo) antes de encender las devoluciones automáticas. Flow revisa que el correo exista: una casilla inventada da el código 1620; `cargar-saldo` se lo explica a la persona (desplegada el mismo día). Queda: llaves de producción → una carga real de $1.000.
   **El día que vuelva el sandbox (lista preparada el 2026-12-20):** (1) `node scripts/pago-flow-local/probar.mjs` — desde el 2026-12-20 prueba el camino de la 222: reserva por saldo sin saldo → `cargar-saldo` con `reservaId` → pago en Flow → pago `pagado`, reserva `confirmada` y saldo de vuelta en 0; antes llamaba a `pagar-reserva`, que desde la 222 ya no cobra. (2) `node scripts/pago-flow-local/probar.mjs --carga` — una carga simple de $1.000 que tiene que quedar en el saldo. (3) Mirar que Flow devuelva la persona a `flow-retorno?pago=…&reserva=…` con esos dos parámetros (la `urlReturn` los lleva desde el 2026-12-20; sin ellos rebota a `/saldo`, que igual funciona). (4) La **227**, `cargar-saldo` y `flow-retorno` ya están en producción desde el 2026-12-20. (5) En el mismo sandbox, probar la 227: iniciar una carga de $1.000, volver sin pagar y pedir $2.000 — tiene que salir un enlace NUEVO por $2.000. Después, y hacer la carga real de $1.000 desde www.futfinder.cl.
   **Antes de poner las llaves de producción:** revisar que no quede saldo cargado con sandbox en esa base (`select id, user_id, monto from pagos where ambiente = 'sandbox' and estado = 'pagado'`, columna de la 281) y anularlo con un ajuste.
   **Todo pago pasa por el saldo (2026-12-19):** migración 222, `cargar-saldo` con `reservaId` y `pagar-reserva` sin el cobro directo, **la 222 está aplicada en producción y `cargar-saldo` y `pagar-reserva` desplegadas (2026-12-19)**. Falta sólo: llaves de Flow (las carga Vicente) → prueba real en sandbox cuando vuelva → una carga real de $1.000. Con la 222 el cliente nuevo ya no crea reservas por tarjeta; (ya aplicada) publicar el cliente antes de aplicarla dejaba el botón «Pagar con tarjeta» apuntando a una función que todavía no acepta `reservaId` (la pasarela no está conectada, así que el botón ya está apagado). Ver [la decisión](../decisiones/2026-12-19-todo-pago-pasa-por-el-saldo.md).
   **Cargar saldo (2026-12-17):** la migración 219 y la función `cargar-saldo` están hechas y probadas. **La 219 está aplicada en producción desde el 2026-12-17; `cargar-saldo` sigue sin desplegar.** Orden: ~~aplicar la 219~~ (hecho) → desplegar `cargar-saldo` con `verify_jwt` true (y registrar el despliegue en `despliegues.json`) → recién entonces cargar las llaves de Flow. Cuando se carguen las llaves, el botón «Cargar saldo» se enciende solo. Probar antes con sandbox: `node scripts/pago-flow-local/probar.mjs` (reserva) y una carga real desde la pantalla.
   **Devoluciones automáticas a la tarjeta (2026-12-19):** la migración 221 está aplicada en producción desde el 2026-12-20 (bandera apagada; el cron corre cada 15 minutos y no hace nada mientras esté apagada) y la función `devolver-pagos` sigue sin desplegar. Antes de encender la bandera: desplegar la función con `verify_jwt` false, cargar `DEVOLVER_PAGOS_SECRETO` y `devolver_pagos_secreto`, **probar un reembolso real en el sandbox de Flow y comprobar los nombres de estado que informa** (están en `_shared/devolverPagos.ts`), y recién ahí `update public.feature_flags set activo = true where nombre = 'devoluciones_automaticas'`. Mientras tanto, la devolución sigue siendo a mano.
10. **Flow en producción**, al final y sólo después de probar el sandbox (paso 2): las claves de producción y `FLOW_AMBIENTE=produccion` en las funciones de pago.

## 2. Probar todo

Todo lo de [Por probar](por-probar.md), con un build `preview` en un iPhone y un Android reales y en www.futfinder.cl. Es lo que no se pudo probar desde una sesión: push, pagos en sandbox, borrar la cuenta, recuperar la contraseña, moderación con la sesión real, actualizaciones por aire.

## 3. Fichas de tienda

Los textos para pegar (descripción, palabras clave, notas para quien revisa, privacidad y seguridad de los datos) están en [Fichas de tienda](fichas-de-tienda.md). La cuenta de revisión con contenido se arma con `scripts/cuenta-revision/` **después** de la limpieza del paso 4.2 y antes del envío (4.4).

**Las dos tiendas:**
- Política de privacidad: `https://www.futfinder.cl/privacidad`. Términos: `https://www.futfinder.cl/terminos`.
- **Una cuenta de prueba para quien revisa**, con contenido (un partido, un club, un chat) y sin dos pasos. FutFinder no se puede usar sin iniciar sesión, y sin esta cuenta Apple rechaza por la guía 2.1. El correo y la contraseña van en el formulario de la tienda, nunca en el repositorio.
- No hace falta «Iniciar sesión con Apple»: la app no ofrece ningún inicio con terceros (sólo correo). Los botones «Continuar con Google / Apple» del registro, que sólo decían «Muy pronto», se quitaron el 2026-11-18 (Apple rechaza funciones de relleno, guía 2.1); una prueba en `sesionCableado.test.js` impide que vuelvan. El mismo día se quitó la fila «Ñuñoa, Santiago · cambiar» de Reservas, que además mostraba esa ubicación a todo el mundo, y «Cómo llegar» en la ficha de un recinto pasó a funcionar (Apple Maps o Google Maps). Otra prueba del mismo archivo los vigila.

**App Store Connect:**
- Etiquetas de privacidad: correo, teléfono, ubicación precisa (ver [Fichas de tienda](fichas-de-tienda.md)), fotos y mensajes (contenido del usuario), identificador de usuario y de dispositivo (token de push), compras (reservas) y diagnóstico (Sentry). Nada se usa para rastrear ni para publicidad.
- Clasificación por edad con contenido generado por usuarios. En las notas para la revisión, decir dónde se reporta (perfil, club, foto, partido), dónde se bloquea y que los reportes se resuelven en 24 horas (guía 1.2, migración 194).

**Google Play Console:**
- Seguridad de los datos: lo mismo que arriba, y el enlace para **eliminar la cuenta**: `https://www.futfinder.cl/eliminar-cuenta` (pantalla pública desde el 2026-11-18, explica cómo borrarla desde la app y cómo pedirlo por correo sin la app).
- Público objetivo: 14 años o más, no pensada para niños. Cuestionario de contenido: interacción entre usuarios y contenido que ellos publican.
- Acceso a la app: la misma cuenta de prueba.

## Capacidad: 100–200 personas a la vez y la ola de registros (medido el 2026-12-20)

**La base aguanta; los cuellos de botella están en los paneles.** Producción: instancia con 60 conexiones y ~280 MB de `shared_buffers`, 92 MB de datos, 35 cuentas, 18 tareas de cron (10–40 ms cada una). Las consultas de la app son de menos de 2 ms salvo el chat: el contador de no leídos (43 ms de promedio) y la bandeja (171 ms), que crecían con TODO el historial. La **223** las hace leer sólo lo nuevo (ensayada: mismo resultado en las 35 cuentas; con 28 mil mensajes simulados, no leídos 102 → 38 ms y bandeja 372 → 218 ms). La barra de pestañas ya no pide el contador en cada pantalla (sólo al llegar un mensaje, al leer, al volver a primer plano o al cambiar de pestaña), los sondeos de respaldo sólo corren con la pantalla abierta (15 s) y el chat llega por Broadcast (175). Los límites por persona (166: 60 mensajes por minuto, 15 partidos por hora, etc.) no frenan a gente legítima.

**Prueba de carga local (2026-12-20, `scripts/carga-local.mjs 200 60`, 200 usuarios virtuales y 40.000 mensajes):** 133 peticiones por segundo, 0 errores, 0,28 núcleos de Postgres; con la 223 la bandeja baja de 16,9 a 10,5 ms de promedio (p95 89 → 72) y los no leídos de 7,4 a 5,2 ms. No mide Realtime ni Storage, y la Mac tiene más CPU que el cómputo de producción.

Lo que hay que cambiar ANTES de abrir, en este orden (todo es de panel o de pago, ninguno se versiona):

1. **Correo del alta** (bloqueante para la ola de registros): sin código no hay cuenta. Hoy Supabase deja **30 correos por hora** (Authentication → Rate Limits → *Rate limit for sending emails*) y el plan gratis de Resend **100 al día y 3.000 al mes**, compartidos con los avisos. El primer día con 300 registros se corta a la hora. Subir el tope de Supabase a lo que permita Resend (con SMTP propio se puede subir) y pasar Resend a Pro (50.000 al mes).
2. **Supabase Pro**: además de respaldos, el plan gratis tiene **200 conexiones simultáneas de Realtime** (cada teléfono con la app abierta es una) y 2 millones de mensajes de Realtime al mes. 200 personas a la vez es justo el borde. Pro sube a 10.000 conexiones y 2.500 mensajes por segundo (documentación de Supabase, revisada el 2026-12-20). Costos y lista de chequeo en el documento «FutFinder: preparar la app para aguantar el lanzamiento» (Claude Docs).
3. **Límites por IP de Auth** (Authentication → Rate Limits): 30 inicios de sesión/registros y 30 verificaciones por IP cada 5 minutos. En Chile las redes móviles comparten IP (CGNAT) y en una cancha o un evento con wifi muchos entran desde la misma: subir *sign-ins and sign-ups* y *token verifications* a ~150, y *token refresh* no bajarlo de 150.
4. ~~Aplicar la 223~~: aplicada en producción el 2026-12-20.
5. ~~Sacar `messages` de la publicación `supabase_realtime`~~: la 224 se aplicó en producción el 2026-12-21 con el sí de Vicente, antes del lanzamiento. Quien tenga un build anterior a la 175 deja de ver los mensajes en vivo y tiene que volver a entrar al hilo; la web y el build de lanzamiento usan Broadcast.

## 4. El día antes

1. **Respaldo** (Supabase Pro, o `pg_dump`).
2. **Limpieza de producción** con el sí de Vicente: `scripts/limpieza-prelanzamiento/` (su README dice cómo; primero el ensayo).
   Después, la **cuenta de revisión**: registrarla en www.futfinder.cl y correr `scripts/cuenta-revision/semilla.sql` (su README dice cómo). Si se registró antes, su correo va en la lista de cuentas que la limpieza salva.
3. Si el personal ya registró su segundo factor, encender `mfa_obligatoria_staff` (sección 4 de [Por probar](por-probar.md)).
4. Build `production` con EAS y envío a las dos tiendas.

## 5. La primera semana

[Revisión diaria](revision-diaria.md) todos los días, sobre todo los reportes (24 horas) y la plata por devolver, y mirar Sentry.

## Notas relacionadas

- [Pendientes](pendientes.md)
- [Por probar](por-probar.md)
- [Revisión diaria](revision-diaria.md)
