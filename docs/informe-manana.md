# Informe de la mañana (2026-12-20)

## Qué quedó hecho

- **Auditoría original (~130 hallazgos):** corregida, y releída contra el código. Lo que estaba a medias se cerró.
- **Segunda inspección: 44 errores nuevos, todos corregidos** (13 de reservas y saldo, 11 de cuenta y social, 20 de partidos y clubes).
- **Verificación:** lint sin errores, 2500/2500 pruebas de Node, 130/130 de Deno, la web empaqueta. Con la base local abrí once pantallas con una cuenta de prueba sin errores de render (el único error fue la pasarela, sin Edge Functions en local).
- **Subido a `main` (2026-12-20, mañana):** los tres commits de la noche más uno con lo que quedaba de la primera vuelta (Inicio, Partidos, recintos, avisos, invitar, ubicación, desafíos). Vercel publica la web solo. Antes de subir: lint 0 errores, 2500/2500 Node, 130/130 Deno y `build:web` sin errores.

Los más graves que aparecieron en la segunda vuelta:

| Qué pasaba | Dónde queda el arreglo |
|---|---|
| Dos grupos podían terminar con la misma cancha (el recinto bloqueaba la hora o cambiaba la duración del bloque) | migración 226 |
| Pedir otro monto con una carga pendiente podía dejar un pago real sin acreditar | migración 227 + `cargar-saldo` |
| Recuperar la contraseña con verificación en dos pasos dejaba fuera de la cuenta, o no dejaba cambiarla | app |
| Cambiarse de partido descontaba TrueScore sin avisar | app |
| Con un corte de red se decía «no se te cobró nada» sin saberlo | app |

## Qué no quedó

- **No probé en teléfono ni recorrí los flujos nuevos a mano.** La lista está al final de `docs/memoria/operacion/por-probar.md`. Lo más delicado: recuperar la contraseña con verificación en dos pasos.
- Buscar cancha desde una propuesta de desafío sigue cerrando la propuesta y el chat (no se pierde nada, pero habría que mover la búsqueda de recintos al stack raíz).
- Confirmar una reserva todavía no mira si la cancha se apagó o el recinto se despublicó después de crearla.
- El sandbox de Flow no se pudo probar (no estaba disponible al 17; no lo volví a comprobar).
- En la base local fallan 5 de 184 arneses SQL (45b, 83, 134, 205, 216) por datos acumulados y la falta del cron. Fallaban antes de la 226; el CI en base limpia es el que manda.

## Lo que necesita tu intervención

### 1. Revisar lo subido

Ya está en `main` y publicado. La app no depende de ninguna migración ni Edge Function sin desplegar. Lo que conviene recorrer a mano está al final de `docs/memoria/operacion/por-probar.md`.

### 2. Autorizar en producción (en este orden)

No toqué producción. Para que lo haga, basta con que me digas cuáles.

1. **223** (chat más rápido). Sin cambios visibles.
2. **225** (seguir una carga hecha para reservar, deuda visible sin Premium, invitaciones con permiso delegado).
3. **226** (doble reserva). Antes hay que correr la consulta que está en la cabecera del archivo: tiene que devolver cero cruces.
4. **227 junto con desplegar `cargar-saldo` y `flow-retorno`** (mismo momento). La 227 también impide canchas a $0. `flow-confirmacion` y `pagar-reserva` sólo cambian un archivo compartido y pueden ir en la misma tanda.
5. ~~**224**~~: aplicada el 2026-12-21 con tu sí. La 223, 225, 226, 227 y la 221 ya estaban aplicadas, y `cargar-saldo` y `flow-retorno` desplegadas, desde el 2026-12-20.

### 3. Paneles, antes de abrir (no se hace desde el código)

1. **Correo del alta**: hoy son 30 por hora en Supabase y 100 al día en Resend gratis. El primer día se corta. Subir el tope y pasar Resend a Pro.
2. **Supabase Pro**: respaldos, y Realtime pasa de 200 a 500 conexiones simultáneas.
3. **Límites por IP de Auth**: subir registros e inicios de sesión y verificaciones a unos 150 cada 5 minutos (redes móviles y wifi de cancha comparten IP).

El detalle y las mediciones están en `docs/memoria/operacion/lanzamiento.md`, «Capacidad». Carga local con 200 usuarios y 40.000 mensajes: 133 peticiones por segundo, 0 errores, 0,28 núcleos de base. No mide Realtime ni Storage.

### 4. La prueba final del saldo, cuando vuelva el sandbox

1. Llaves de **sandbox** en `supabase/functions/.env` y base local arriba.
2. `node scripts/pago-flow-local/probar.mjs` (reserva pagada con una carga).
3. `node scripts/pago-flow-local/probar.mjs --carga` (carga de $1.000).
4. Comprobar que Flow devuelve a `flow-retorno?pago=…&reserva=…`.
5. Probar la 227: iniciar $1.000, volver sin pagar, pedir $2.000. Debe salir un enlace nuevo por $2.000.
6. Aplicar 227, desplegar, cargar las llaves de producción y hacer una carga real de $1.000 desde www.futfinder.cl.

### 5. Decisiones de producto

- ¿Se acepta guardar correo y edad en `sessionStorage` mientras dura el alta (web)?
- ¿Vale la pena mover la búsqueda de recintos al stack raíz (punto de «Qué no quedó»)?
