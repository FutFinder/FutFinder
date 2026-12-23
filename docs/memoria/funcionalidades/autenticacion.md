# Autenticación

Última revisión: 2026-11-14

## Propósito

Crear o iniciar una sesión por correo, confirmar cuentas y encaminar al usuario a onboarding o a su destino protegido.

## Flujos actuales

Iniciar sesión y registrarse son pantallas separadas (`LoginScreen` y `RegisterScreen`, handoff `Bienvenida.dc.html`), no un mismo formulario con modo. El login solo llama a `signInWithPassword`: nunca cae a registro.

El registro **no usa `signUp`**: usa `signInWithOtp` con `shouldCreateUser: true`, así que crea la cuenta sin contraseña usable y manda un código de 6 dígitos. La contraseña escrita queda en memoria (`pendingSignUp.js`, de un solo uso, nunca en disco ni en parámetros de navegación) y se fija con `updateUser` recién después de verificar el código (`completeSignUpPassword`). Sin acceso al buzón no hay código, no hay sesión y no hay contraseña: la cuenta no sirve ni para registrarse ni para iniciar sesión después.

**El alta se puede terminar aunque algo falle a mitad (2026-11-14).** Verificar el código, fijar la contraseña y guardar la edad son tres pasos, y `VerificationScreen` sólo miraba el resultado del primero. Ahora la decisión de qué falta es lógica pura (`src/utils/altaPorCorreo.js`, `siguientePasoDelAlta`) y la pantalla ejecuta de a un paso: si uno falla lo dice y el botón pasa a «Reintentar», que retoma desde ese paso sin volver a pedir el código (ya está gastado). Tres reglas que no son obvias:

- **La contraseña sale de memoria recién cuando el servidor la aceptó** (`verPasswordPendiente` mira sin borrar; `completeSignUpPassword` la olvida al tener éxito). Antes se consumía antes de llamar a `updateUser`, y un fallo de red dejaba una cuenta verificada y sin contraseña.
- **Si la contraseña ya no está** —el servidor la rechazó por débil, o la pantalla se quedó sin ella— no hay nada que reintentar: se abre `RecuperarContrasena` con `crearPassword`, que entra directo a elegir una contraseña con la sesión que acaba de abrir el código. Sólo pasa en un registro (`registro: true` desde `RegisterScreen`); quien llega desde Iniciar sesión ya tiene contraseña.
- **Recargar la página en web a mitad del alta lleva a Portada**, no de vuelta a la verificación (`Verification` no tiene ruta propia). La cuenta queda creada sin contraseña y se termina por cualquiera de dos caminos que ya existían: registrarse de nuevo con el mismo correo (manda otro código y fija la contraseña nueva) o «¿La olvidaste?» en Iniciar sesión. Desde el 2026-12-23 el destino de un enlace compartido (el partido o club que se abrió sin sesión) se guarda también en `sessionStorage` (`utils/destinoPendiente.js`), así que tras la recarga y el alta se llega igual a él; Login saluda a quien llega por un enlace sin cuenta guardada con «Te compartieron algo» y «Crear cuenta». Si alguien con cuenta usa «Crear cuenta», el código lo hace entrar con ella (el 42501 de la edad ya registrada se toma como hecho) y su contraseña queda la nueva.

El reenvío espera **60 s** (`ESPERA_REENVIO`), igual que el `max_frequency` de Auth; una prueba lee `supabase/config.toml` y falla si se separan. Eran 42 s, así que el botón se encendía antes de que el servidor aceptara y el rechazo se perdía. Si Auth igual rechaza por frecuencia, la pantalla lo dice y ajusta el reloj a los segundos que el servidor informa. Las seis casillas aceptan el código pegado o autocompletado (`repartirCodigo`); con `maxLength={1}` sólo quedaba el primer dígito.

Una sesión con onboarding completo abre `Main`; una incompleta continúa en ubicación. `AuthProvider` resuelve la sesión antes de montar la navegación y escucha cambios. Una ruta guardada por `withAuthGuard` se consume después del login terminado.

El héroe de Portada (`WelcomeScreen`) arranca ocupando toda la pantalla (logo, titular, subtítulo y un hint «DESLIZA») y se contrae a medida que se scrollea, revelando debajo el resto (avatares, ticker, features y el botón «Siguiente») — animado con `Animated.ScrollView` sobre un `scrollY` compartido, sin `expo-reanimated`. La distancia de scroll para terminar de contraerse es fija (`SCROLL_RANGE`, 296px); como el contenido revelado no siempre alcanza esa distancia por sí solo (depende de fuente cargada, ancho de pantalla), un `onLayout` mide su alto real y un relleno al final del scroll (`bottomPad`) garantiza que siempre haya scroll suficiente — si no, el héroe se queda pegado a mitad de camino, tapando el contenido en vez de revelarlo.

Entre Portada y Crear cuenta/Iniciar sesión hay un carrusel de 5 pasos (`TutorialScreen`, handoff `FutFinder Inicio.dc.html`) que solo se ve una vez por visita: no guarda estado de "ya lo vi", así que quien vuelve a Portada sin sesión lo recorre de nuevo. Se navega con botones y puntos, sin gesto de arrastre (el propio handoff lo deja para después). El botón «Saltar» lleva a Login desde cualquier paso. En el último paso conviven los tres: «Comenzar ahora» (Registro), «Ya tengo cuenta» (Login) y «Atrás» (retrocede un paso) — a diferencia del handoff original, donde «Atrás» desaparecía y «Ya tengo cuenta» lo reemplazaba; se dejaron los tres a pedido explícito, para no perder la vuelta al tutorial.

`authPolicy.js` concentra la decisión de acceso y es lógica pura, sin dependencias de React Native, para poder probarla con `node:test`: el cliente de auth se inyecta.

## Reglas y permisos

La sesión de Supabase identifica al usuario. «Autenticado» exige una sesión usable —token, usuario y correo verificado (`isSessionUsable`)—; sin configuración no hay sesión y las rutas privadas mandan a Login.

La creación del perfil depende del trigger `handle_new_user`. La migración 59 lo hizo tolerante al choque de username: `profiles_username_ci_idx` es único sobre `lower(username)` y el trigger solo tenía `on conflict (id)`, así que un username derivado repetido hacía fallar el insert en `auth.users` y el registro moría con un 500 opaco («Database error saving new user»). Ahora busca un sufijo libre (`juan`, `juan1`, `juan2`).

## Pantallas y dependencias

- Pantallas: `SplashScreen`, `WelcomeScreen`, `TutorialScreen`, `LoginScreen`, `RegisterScreen`, `VerificationScreen`, `RecuperarContrasenaScreen`, `LocationPermissionScreen`, `TermsScreen` y `SuccessScreen`, más `LegalScreen`, que sirve las tres rutas públicas `Terminos`, `Privacidad` y `Cookies` (con URL propia `/terminos`, `/privacidad` y `/cookies`; el texto vive en `src/data/legal.js`). `Terms` es el paso del registro donde se acepta; `Terminos` sólo se lee.
- Código: `src/services/authPolicy.js` (política pura), `src/services/auth.js`, `src/services/profile.js`, `src/contexts/AuthContext.js`, `src/navigation/withAuthGuard.js` y `src/utils/routing.js`.
- Backend: Supabase Auth, `profiles` y el trigger del esquema.

## Estados, errores y problemas conocidos

Login valida correo/contraseña, traduce los errores de Auth a mensajes propios y ofrece reenvío de OTP. Un correo inexistente y una contraseña incorrecta reciben el mismo mensaje, para no permitir averiguar qué correos están registrados. La guarda cubre `Main` y las pantallas operativas del stack; `LocationPermission`, `Terms` y `Success` quedan públicas a propósito (son el onboarding posterior al registro, no exponen datos y no están en la config de deep links), igual que la galería de QA `ReservasUiGallery` y las tres rutas legales `Terminos`, `Privacidad` y `Cookies` (éstas sí tienen deep link: se leen antes de crear la cuenta). «¿La olvidaste?» (Iniciar sesión) y «¿Olvidaste tu contraseña?» (Ajustes) abren `RecuperarContrasenaScreen` desde el 2026-11-13: código de 6 dígitos por `signInWithOtp` (la misma plantilla Magic Link con `{{ .Token }}` que ya usa «Reenviar código», así que no se tocó el panel), `verifyOtp({ type: 'email' })`, el código de la app de autenticación si la cuenta lo tiene (Supabase exige `aal2` para cambiar la contraseña) y `updateUser({ password })`, que además cierra las demás sesiones (`signOut({ scope: 'others' })`). La lógica pura y probada está en `src/services/recuperacionPolicy.js`. Antes se llamaba `resetPasswordForEmail` sin `redirectTo` y nada escuchaba `PASSWORD_RECOVERY`: el enlace abría la web con sesión y el único cambio de contraseña pedía la actual, así que quien la olvidaba quedaba fuera. Un correo sin cuenta contesta igual que uno con cuenta. El correo no viaja como parámetro de navegación (en web iría a la URL): va en memoria, `src/utils/correoParaRecuperar.js`. Una prueba impide que vuelva `resetPasswordForEmail`. Las opciones visuales de Google y Apple, en `RegisterScreen`, muestran un aviso «muy pronto» y no tienen acción implementada.

**Sin inicio con terceros (desde el 2026-11-18).** El registro mostraba «Continuar con Google» y «Continuar con Apple», que sólo respondían «Muy pronto»; se quitaron porque Apple rechaza funciones de relleno (guía 2.1). La única forma de entrar es el correo. Si se agrega Google algún día, Apple exige ofrecer también «Iniciar sesión con Apple» (guía 4.8). Lo vigila una prueba en `src/contexts/__tests__/sesionCableado.test.js`.

## Aceptación de términos con versión (desde el 2026-11-14)

Hasta ahora el servidor sólo sabía que alguien terminó el onboarding, no qué texto aceptó ni cuándo. `TermsScreen` llama a `registrarAceptacionLegal()` (`src/services/aceptacionLegal.js`) antes de `completeOnboarding()`: guarda `VERSION_LEGAL` por la RPC `aceptar_terminos` de la migración 181. Si esa llamada falla de verdad, la persona se queda en la pantalla y reintenta; si la función no existiera en el servidor (la 181 se aplicó en producción el 2026-11-14; esto cubre una base sin ella), no hay error y todo sigue como antes (`src/utils/aceptacionLegal.js`). «Exportar mis datos» las incluye (`misAceptacionesLegales`, en `terminos_aceptados`). Subir `ACTUALIZADO` obliga a subir `VERSION_LEGAL`: una prueba falla si se separan.

**Volver a aceptar cuando cambian (2026-11-19).** `Main` va envuelto en `withTerminosVigentes` (`src/navigation/withTerminosVigentes.js`): si la persona no tiene en `aceptaciones_legales` una versión igual o posterior a `VERSION_LEGAL`, en vez de las pestañas ve `TerminosActualizadosScreen` («Actualizamos los términos», con los cambios de `CAMBIOS_DE_ESTA_VERSION` en `src/data/legal.js` y enlaces a los textos). Sólo hay dos salidas: «Aceptar y continuar» (misma RPC; si falla, se queda con el mensaje) o «Ahora no, cerrar sesión». Mientras se pregunta, la app se muestra; si no se puede leer la tabla, no se bloquea a nadie y se pregunta en el próximo arranque (`estadoDeAceptacion` → `sin-saber`). Al subir `VERSION_LEGAL` hay que reescribir `CAMBIOS_DE_ESTA_VERSION`: una prueba falla si sus versiones se separan. El día que se hizo, 28 de las 29 cuentas con onboarding de producción no tenían ninguna aceptación guardada (se registraron antes de la 181): todas verán la pantalla una vez. Un enlace profundo a otra pantalla no pasa por la comprobación; el siguiente arranque sí.

## Pendiente de decisión: edad mínima y menores de 14

El registro sólo valida que la edad calculada desde la fecha de nacimiento esté entre **12 y 99** (`src/utils/fechaNacimiento.js`, el mismo rango de `profiles.edad`). La política de privacidad y los términos (`src/data/legal.js`, actualizados el 2026-10-26) dicen además que quien tiene **menos de 14** necesita la autorización de su madre, padre o tutor. En el código no hay ningún paso que la pida ni la registre: hoy esa frase es una promesa del texto, no una regla de la app. Falta decidir si se pide la autorización al registrarse o si se ajusta el texto.

Relacionado y también sin resolver: el texto corto de `TermsScreen` (`TERMS_TEXT`) afirma que los datos de ubicación «no se compartirán con terceros sin tu consentimiento» y habla de «Términos de Servicios», mientras que la política completa lista encargados de tratamiento (Supabase, Mapbox y Nominatim, Expo, Resend, Sentry, Flow) y describe la ubicación como una posición aproximada que sólo se usa con permiso. No se comprobó que sean contradictorios en la práctica; conviene alinear ambos textos cuando se decida lo anterior.

## Un solo mínimo de contraseña: 8

`MIN_PASSWORD` vive en `src/utils/passwordStrength.js` y lo leen los tres sitios que lo necesitan: el registro, el cambio de contraseña en Ajustes y el medidor de fuerza. Está en `utils/` y no en `services/authPolicy` porque acá los servicios importan utilidades, no al revés — y `authPolicy` lo importa **con extensión** (`'../utils/passwordStrength.js'`), porque en `npm test` lo carga Node como ESM y ahí la ruta sin extensión no resuelve.

Hasta el 2026-09-18 el número estaba escrito dos veces y en desacuerdo: el registro exigía 8 y Ajustes exigía 6, así que alguien se registraba con ocho caracteres y se la bajaba a seis por la otra puerta. `src/utils/__tests__/unSoloMinimoDeContrasena.test.js` falla si el número vuelve a aparecer escrito a mano en cualquier pantalla.

El servidor exige lo mismo desde el 2026-09-18: **mínimo 8 y los cuatro tipos de carácter** (minúscula, mayúscula, número y símbolo), configurado en el panel. `validarPassword()` espeja esas reglas **a mano** —la app no puede leer la configuración del panel—, así que **si se cambian allá hay que cambiarlas acá**. Lo que cubre el desajuste es `describeAuthError`, que traduce el motivo REAL que devuelve el servidor (`length` o `characters`) en vez de uno fijo.

Por qué la validación tiene que pasar ANTES de crear nada: la contraseña se fija con `updateUser` **después** de verificar el código, así que un rechazo del servidor llega cuando la cuenta ya existe y está confirmada, la contraseña pendiente ya se consumió y no hay reintento. Queda una cuenta sin contraseña usable. Pasó de verdad al activar los tipos de carácter en el panel antes de que la app los validara.

Y el login **no** valida largo, a propósito: quien ya tenga una contraseña corta creada por la puerta vieja sigue pudiendo entrar; lo que no puede es volver a ponerse una corta.

**No hay actualizaciones por aire**: `expo-updates` no está instalado. Cualquier cambio de estas reglas en el panel sólo queda cubierto por la app cuando se distribuye un build nuevo — endurecer el panel antes de eso rompe el registro de quien tenga la versión anterior.

La protección de contraseñas filtradas (HaveIBeenPwned) que recomienda el advisor de Supabase **no se puede activar**: es de plan Pro o superior y la organización está en `free`. Comprobado el 2026-09-18.

La confirmación de correo está **desactivada** en el proyecto de Supabase: `signUp` autoconfirma y emite sesión al instante, y una cuenta creada así queda confirmada para siempre, así que después sirve para iniciar sesión con su contraseña. Por eso el registro dejó de usar `signUp`: ninguna validación en el cliente puede tapar eso. El camino OTP no depende de ese ajuste.

Dependencia real de configuración: el **envío de correos**. **Resuelto el 2026-11-13** con SMTP propio; antes de eso el servicio incorporado de Supabase dejaba **2 correos por hora para todo el proyecto**, así que la tercera persona que se registraba en una hora no recibía código. Estado actual, todo en el panel (no se puede versionar):

- **SMTP**: Resend, remitente `FutFinder <no-responder@envios.futfinder.cl>`, `smtp.resend.com:465`, usuario `resend`, contraseña = clave de Resend `supabase-auth` (sólo envío, sólo ese dominio). El dominio `futfinder.cl` es de Vicente (NIC Chile), con DNS en Vercel; `envios.futfinder.cl` está verificado en Resend (DKIM, dos CNAME de envío y `_dmarc` con `p=none`). Ver [Despliegue y entornos](../arquitectura/despliegue-y-entornos.md).
- **Plantillas**: «Confirm sign up» **y** «Magic Link» llevan la misma, la de `supabase/plantillas-correo/confirmacion.html` (asunto «Tu código de FutFinder», logo desde `www.futfinder.cl/correo/logo.png`). Las dos importan: con la confirmación de correo apagada, el registro por OTP y el «Reenviar código» salen con «Magic Link», que hasta el 2026-11-13 era la de fábrica de Supabase —un enlace en inglés, sin código— y «Confirm sign up» escondía el `{{ .Token }}` dentro de un `href`.
- **Vigencia del código**: 900 s (15 minutos) desde el 2026-11-13, igual que el stack local; las dos plantillas lo dicen («Vence en 15 minutos»). Si se cambia una, cambiar la otra.
- **Largo del código**: la app espera **6** dígitos (`CODE_LENGTH` en `VerificationScreen.js`); producción llegó a tener *Email OTP length* en 8. Si un registro falla con «código incorrecto», mirar eso primero.
- **Topes**: Supabase subió solo a 30 correos por hora al activar el SMTP propio; el plan gratis de Resend corta en **100 al día y 3.000 al mes**, compartidos con los avisos de las Edge Functions. Crecer más allá pide Resend Pro.
- **Círculo del remitente**: Gmail no muestra logo sin BIMI (DMARC en `quarantine` o `reject` y un certificado VMC/CMC pagado). Postergado a propósito.

Probado de punta a punta el 2026-11-13: registro en `www.futfinder.cl` con un Gmail distinto del de FutFinder, el código de 6 dígitos llegó y la app lo aceptó.

Comprobado el 2026-08-27: `signInWithOtp` crea la cuenta **antes** de enviar el correo, y si el destino no existe falla en el envío (`email_address_invalid`) dejando la fila creada. Esas cuentas quedan sin contraseña usable, así que no permiten entrar, pero sí acumulan filas basura.

Regresión que originó `authPolicy.js`: el login usaba `signInOrUp`, que convertía un inicio de sesión fallido en un registro. Con la autoconfirmación activa, cualquier correo inventado con una contraseña de 6+ caracteres creaba una cuenta real y entraba a `Main`. Las pruebas de `src/services/__tests__/authPolicy.test.js`, `src/navigation/__tests__/rutasPrivadas.test.js` y `src/contexts/__tests__/sesionCableado.test.js` fijan que no vuelva.

## Registro más corto (2026-12-01)

Revisión como jugador nuevo en el stack local. Ahora es bienvenida → «Crear cuenta» → código → «¿Dónde juegas?» → Inicio. La portada tiene «Crear cuenta» y «Ya tengo cuenta» fijos abajo (antes sólo decía «Desliza»), y el tutorial es opcional («Ver cómo funciona»); su «Saltar» lleva a crear la cuenta, no a «Qué bueno verte de vuelta». El código se verifica solo con el sexto dígito, y se quitó el selector «Correo / SMS», que no hacía nada. La ruta `LocationPermission` es ahora «¿Dónde juegas?»: pide región y comuna (las guarda en el perfil, que es de donde parte Partidos), ofrece la ubicación como opcional y «sólo mientras usas la app» (antes decía «de forma permanente», y la app nunca pidió eso), registra la aceptación de los términos y cierra el alta. Se borraron `TermsScreen` (los términos se aceptaban dos veces y su casilla de avisos no guardaba nada) y `SuccessScreen` («¡Todo listo!»). Si guardar falla, no se entra: el error queda a la vista. Desde el 2026-12-20 el correo y la edad ya no viajan en la URL de la verificación: van en `utils/datosParaVerificar.js` (en web, con copia en `sessionStorage` mientras dura el alta, para que recargar no pierda el correo). Ese mismo día: cerrar sesión o borrar la cuenta ya no deja «destino pendiente» (`utils/salidaVoluntaria.js`: la guarda manda a Welcome y el próximo inicio de sesión cae en Inicio); el atrás del sistema en la verificación abandona el alta igual que la flecha, y en la recuperación de contraseña cierra la sesión de recuperación si no se fijó la clave; borrar la cuenta pide escribir ELIMINAR.

## El nombre de pila es privado (2026-12-01)

«Crear cuenta» pide «Nombre y apellido»; antes sólo servía para armar el @usuario y se descartaba, así que el Inicio decía «¡Hola, diego_soto!». Decisión de Vicente: el nombre lo ve **sólo su dueño**. Se guarda en los **metadatos de la cuenta** (`user_metadata.nombre`, junto al `username` que el registro ya mandaba en `signInWithOtp`), no en `profiles`: mientras la 149 no esté aplicada, cualquier cuenta con sesión lee todas las columnas de `profiles` (el `select` de tabla anula los privilegios por columna). Sin migración. El Inicio saluda con el primer nombre (`utils/saludo.js`, `nombreParaSaludo`); sin nombre, con el @usuario. Se cambia en «Editar perfil» («Tu nombre · Sólo lo ves tú»), con `guardarMiNombre()` (`auth.updateUser`). Se borra con la cuenta. No entra en «Exportar mis datos» (que lee de la base, no de Auth).

## Notas relacionadas

- [Navegación](../arquitectura/navegacion.md)
- [Seguridad y privacidad](../arquitectura/seguridad-y-privacidad.md)
- [Configuración](configuracion.md)
