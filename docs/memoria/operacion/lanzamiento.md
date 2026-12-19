# Lanzamiento: el orden

Escrita el 2026-11-18, después de cerrar los bloqueos, la seguridad, Flow, tiendas y legal, infraestructura y moderación del informe de lanzamiento. Lo que queda **no es código**: son cuentas, paneles, fichas de tienda y pruebas con teléfonos reales. Va en este orden porque cada paso necesita el anterior.

## 1. Cuentas y paneles (sólo las puede hacer una persona)

El detalle de los cuatro primeros está en [Pendientes](pendientes.md), «Operación».

1. **Supabase Pro**: respaldos restaurables, que el proyecto no se pause y la protección de contraseñas filtradas. Sin esto no hay respaldo para el paso 5.
2. **Sentry**: el DSN en `EXPO_PUBLIC_SENTRY_DSN` (EAS y Vercel) y `SENTRY_AUTH_TOKEN` en EAS.
3. **Expo, seguridad reforzada de push**: `EXPO_ACCESS_TOKEN` en `send-push` y `expo_access_token` en Vault.
4. **Supabase → Authentication**: TOTP habilitado, duración del OTP, JWT y rotación.
5. **Enlaces universales**: el Team ID de Apple y la huella SHA-256 de la firma de Android ([Navegación](../arquitectura/navegacion.md)).
6. **Correo con dominio propio en Resend** y `SOLICITUDES_EMAIL_FROM`: con el remitente de prueba los correos sólo le llegan al dueño de la cuenta de Resend ([Despliegue](../arquitectura/despliegue-y-entornos.md)).
7. **Conciliar pagos**: aplicar la migración 190 y desplegar `conciliar-pagos` con su secreto ([Pendientes](pendientes.md)). Está construida y probada, pero al 2026-11-18 no está en producción.
8. **Flow, cuenta de comercio** (decisión de Vicente, 2026-12-12): el cobro sigue siendo Flow, sin cambiar código, y **el abono va a la cuenta Mercado Pago de FutFinder SpA**. Se comparó con Mercado Pago Checkout Pro: la comisión es la misma (2,89 % o 3,19 % + IVA), Flow abona antes con la tasa baja (3.er día hábil contra 10 días) y le ofrece al jugador Webpay/Redcompra. La cuenta Flow va a nombre de la empresa, porque abona a una cuenta del mismo RUT. Flow **sí acepta Mercado Pago** como banco de abono (aparece en su lista de bancos, comprobado al registrar la cuenta el 2026-12-12); el RUT de la cuenta tiene que ser el mismo del comercio. El email público del comercio es `contacto@futfinder.cl`, un grupo gratis de Workspace que le llega a `vtomasbastias@`. Se pide además una cuenta de sandbox en sandbox.flow.cl, que es aparte.
9. **Flow en sandbox**: `FLOW_API_KEY` y `FLOW_SECRET_KEY` de sandbox en los secretos de las Edge Functions, y `FLOW_AMBIENTE=sandbox` escrito a propósito (sin él la pasarela queda «no conectada»; no hay valor por omisión). Las llaves de sandbox NO van en los secretos del proyecto de producción: con ellas cualquiera confirmaría reservas reales con las tarjetas de prueba públicas de Flow; se usan sólo en la base local (`supabase/functions/.env`, ignorado por git). Con eso `pagar-reserva` deja de contestar `configurada: false` y el botón se enciende.
   **Prueba real de pago con sandbox, ya escrita:** `node scripts/pago-flow-local/probar.mjs` (base local arriba y llaves de sandbox en `supabase/functions/.env`). Crea una reserva de prueba, imprime el enlace de pago de Flow sandbox y, mientras pagas con la tarjeta de prueba, consulta el aviso y comprueba que pago y reserva queden confirmados; borra lo que creó. El enlace dura 15 minutos. **Al 2026-12-17 no se ha podido correr:** `sandbox.flow.cl` redirige a `web.flow.cl` desde el ~13 de diciembre (se avisó a soporte@flow.cl el 17); con ese Flow caído lo que sí está comprobado es la firma (`payment/create` aceptó las llaves el 12 de diciembre) y la conciliación con Flow simulado.
   **Todo pago pasa por el saldo (2026-12-19):** migración 222, `cargar-saldo` con `reservaId` y `pagar-reserva` sin el cobro directo, **la 222 está aplicada en producción y `cargar-saldo` y `pagar-reserva` desplegadas (2026-12-19)**. Falta sólo: llaves de Flow (las carga Vicente) → prueba real en sandbox cuando vuelva → una carga real de $1.000. Con la 222 el cliente nuevo ya no crea reservas por tarjeta; (ya aplicada) publicar el cliente antes de aplicarla dejaba el botón «Pagar con tarjeta» apuntando a una función que todavía no acepta `reservaId` (la pasarela no está conectada, así que el botón ya está apagado). Ver [la decisión](../decisiones/2026-12-19-todo-pago-pasa-por-el-saldo.md).
   **Cargar saldo (2026-12-17):** la migración 219 y la función `cargar-saldo` están hechas y probadas. **La 219 está aplicada en producción desde el 2026-12-17; `cargar-saldo` sigue sin desplegar.** Orden: ~~aplicar la 219~~ (hecho) → desplegar `cargar-saldo` con `verify_jwt` true (y registrar el despliegue en `despliegues.json`) → recién entonces cargar las llaves de Flow. Cuando se carguen las llaves, el botón «Cargar saldo» se enciende solo. Probar antes con sandbox: `node scripts/pago-flow-local/probar.mjs` (reserva) y una carga real desde la pantalla.
   **Devoluciones automáticas a la tarjeta (2026-12-19):** la migración 221 y la función `devolver-pagos` están hechas y probadas en local, SIN aplicar ni desplegar, y la bandera nace apagada. Antes de encenderla: aplicar la 221 (con el sí de Vicente), desplegar la función con `verify_jwt` false, cargar `DEVOLVER_PAGOS_SECRETO` y `devolver_pagos_secreto`, **probar un reembolso real en el sandbox de Flow y comprobar los nombres de estado que informa** (están en `_shared/devolverPagos.ts`), y recién ahí `update public.feature_flags set activo = true where nombre = 'devoluciones_automaticas'`. Mientras tanto, la devolución sigue siendo a mano.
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
