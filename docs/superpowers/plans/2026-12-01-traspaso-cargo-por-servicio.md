# Traspaso — Cargo por servicio (Entrega 1 casi lista, Entrega 2 sin empezar)

Pega todo lo que sigue como primer mensaje en una sesión nueva de Claude Code
abierta en `/Users/vicentebastias/Proyectos/FutFinder`.

---

Hola. Retomas un trabajo a medio hacer en FutFinder (Expo + Supabase). Lee
primero `CLAUDE.md`. Respeta sus reglas: `git pull` antes de tocar nada, texto
visible en español de Chile, `npm run verify` al terminar con cero errores de
lint, commits sólo con los archivos de la tarea y `git push` después.

## Qué se decidió (no lo vuelvas a discutir)

Vicente decidió el 2026-12-01 invertir el modelo de cobro:

- **Antes:** FutFinder cobraba al recinto una comisión. Era el 5% del total (cancha + adicionales), con piso $1.000 y techo $2.500 (migración 62).
- **Ahora:** el recinto recibe su precio completo y el **jugador** paga un **cargo por servicio**:
  - 5% del **precio de la cancha**, sin contar los adicionales.
  - Mínimo $1.000, máximo $3.000.
  - Nunca mayor que la cancha.
  - Queda congelado al reservar.
  - Se devuelve si la reserva se devuelve.
- **Pago dividido:** sigue siendo sólo con Balance, sólo entre usuarios de la app, y la reserva se concreta cuando están todos. La **Entrega 2** cambia el pago dividido a **«cobrar al unirse»**: la parte se descuenta del saldo al unirse y se devuelve si la persona se sale o la sacan, si otro grupo toma la hora, si la hora vence, si la reserva se cancela o si cambia la cuota. En este último caso se devuelve a todos y cada uno vuelve a pagar.

Diseño completo y aprobado:
`docs/superpowers/specs/2026-12-01-cargo-por-servicio-y-cobro-al-unirse-design.md`.
Léelo entero, incluida la sección «Decisiones tomadas en la revisión del diseño».

Plan de la Entrega 1:
`docs/superpowers/plans/2026-12-01-entrega-1-cargo-por-servicio.md`.

Registro de avance, con todas las decisiones tomadas durante la ejecución:
`.superpowers/sdd/2026-12-01-entrega-1-cargo-por-servicio/progress.md`.
Está ignorado por git y existe sólo en esta Mac. Hay informes por tarea en la misma carpeta.

## Estado exacto al 2026-12-01

### Entrega 1: tareas 1 a 6 hechas y revisadas, tarea 7 pendiente

Commits en `main`:

| Tarea | Commits | Qué hizo |
|---|---|---|
| T1 | 8cf7faa, 1450b39 | `cargo_servicio_params()`, `calcular_cargo_servicio(p_base)`, `reservas.cargo_servicio`, columna generada `reservas.total_jugador = precio_total + cargo_servicio` y tabla `reserva_cargos_servicio`, que leen el organizador y los participantes y no el recinto. |
| T2 | 4e2f2ac | `crear_reserva` congela el cargo y deja de escribir `reserva_comisiones`. |
| T3 | 7f02cce, 719a7e6 | Todo lo que cobra al jugador usa `total_jugador`: `cuota_de_reserva`, `autorizar_cobro_reserva`, `confirmar_reserva_interna`, `confirmar_pago`, `recalcular_cuota_reserva`, `detalle_reserva`, `mis_reservas`, `recordar_pago_reserva` y `cancha_del_desafio`. Además `admin_reserva_detalle` dejó de devolver `cuota`, porque el recinto inferiría el cargo. Se arreglaron arneses viejos (55, 63, 94, 100, 202, 203). El 94 fallaba en silencio por falta de recinto publicado en la base local. |
| T4 | 351630f, a07da7a | Pantallas del jugador: fila «Cargo por servicio» en el resumen, pedida al servidor con `cargoServicioDe`. El botón queda apagado hasta que llega el cargo. Mis reservas, Armar reserva, Pago y la referencia del desafío usan `total_jugador`. |
| T5 | cb619ac, f59133f | Pantallas del recinto sin comisión: Tarifas, Cobros, panel con `textoDineroDelDia`, ficha de reserva y la tarjeta de alta de recinto. |
| T6 | **085abcd, SIN PUSH** | Términos: párrafo del cargo, `VERSION_LEGAL` 2026-12-01 y lista de cambios. Al subirlo, todos los usuarios tendrán que aceptar los términos de nuevo. |

Todo lo de la base está en **una sola migración**,
`supabase/migrations/205_cargo_por_servicio.sql`, con su arnés
`supabase/tests/205_cargo_por_servicio_test.sql` (casos 1–26). **La 205 NO está
aplicada en producción.** Sólo está aplicada en la base local.

### ⚠️ Problema abierto en producción: decídelo con Vicente antes que nada

Vercel publica `main` automáticamente. `www.futfinder.cl` ya sirve el
cliente de T4 y T5: el bundle contiene `calcular_cargo_servicio` y
`total_jugador`. Producción todavía no tiene la 205, así que en la web:

- el resumen de reserva no consigue el cargo y deja el botón apagado con un error;
- la pantalla de pago pide la columna `total_jugador`, que no existe.

Impacto real bajo: 1 recinto publicado, 0 reservas en 30 días, 0 activas. Las
apps nativas no cambian, porque no hay OTA.

**Pregunta pendiente a Vicente:**

1. **Ensayar y aplicar la 205 en producción** (recomendado). Es la tarea 7 de abajo.
2. **Revertir en `main` los commits de cliente** 351630f, a07da7a, cb619ac y f59133f con `git revert`, sin push forzado. Después se aplica todo junto.

No subas 085abcd (términos) hasta que la 205 esté en producción. No
apliques nada en producción sin un «sí» explícito de Vicente en el chat.

## Tarea 7 de la Entrega 1 (lo que falta)

1. `git pull`. Comprueba que nadie haya creado otra migración 205: mira el remoto y `select version, name from supabase_migrations.schema_migrations order by version desc limit 3` en producción. Al 2026-12-01 la última era la 204. Si chocan los números, renumera según la memoria «El número de migración choca entre las dos Macs».
2. **Base local**, para probar:
   - Levántala con `colima start`, después `cd ~/.futfinder-local && npx supabase start`.
   - Si la base está vieja: `npx supabase stop --no-backup && npx supabase start`, y luego `node scripts/construir-base.mjs --sin-149` desde el repo.
   - Aplica la 205: `docker exec -i supabase_db_futfinder-local psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/205_cargo_por_servicio.sql`.
   - Corre `node scripts/correr-arneses.mjs`. Lo esperado es que pasen todos menos el **170**, que ya fallaba antes de este trabajo.
   - **Cuidado con el disco:** hoy se llenó y Docker empezó a dar errores de lectura. Mira `df -h /System/Volumes/Data` antes de empezar. Si quedan menos de 8 GiB, pídele a Vicente que libere espacio.
3. `npm run verify`: lint con 0 errores, Node 2291 o más, Deno 96 o más.
4. **Navegador contra la base local** con `npm run web:local` (ver la memoria «Correr la app contra la base local»). Recorre:
   - Una reserva completa: el resumen muestra la fila «Cargo por servicio» y el total. El botón de tarjeta queda en «pasarela sin configurar», y eso es esperable.
   - Una reserva dividida con saldo sembrado a mano y dos sesiones abiertas (memoria «Dos sesiones a la vez en el navegador»). La cuota tiene que ser igual al peso a la que cobra el servidor. Ejemplo: cancha $20.000 + cargo $1.000 entre 3 = $7.000.
   - El panel y la ficha de reserva del recinto: no aparece ninguna comisión y no se ve el cargo.
   - Saca captura del resumen.
5. **Ensayo en producción por el MCP de Supabase** (memoria «Dry-run de migraciones por el MCP de Supabase»), en UNA llamada a `execute_sql`:
   - `begin;`
   - la migración 205 completa;
   - el cuerpo del arnés 205 sin su `begin;` (línea ~68) ni su `rollback;` (línea ~703);
   - `rollback;`
   - un `select` que demuestre que no quedó nada, por ejemplo `to_regclass('public.reserva_cargos_servicio') is null`.

   El controlador ya comparó, sin comentarios ni espacios, el `prosrc` de todas las funciones que la 205 reemplaza contra producción, y son iguales. Igual vuelve a compararlo justo antes de aplicar, por si cambió algo.
6. Con el **sí de Vicente**:
   - aplica la 205 con `apply_migration`, con nombre `205_cargo_por_servicio`;
   - vuelve a correr el arnés contra producción, en el mismo formato con `rollback`;
   - haz `git push`, que sube 085abcd, los términos;
   - comprueba en `www.futfinder.cl`, cuando Vercel termine, que el resumen de reserva muestra el cargo.
7. **Memoria del repo** (en el mismo commit, sólo las notas afectadas):
   - En `docs/memoria/funcionalidades/reservas.md`, reescribe el párrafo de la migración 62 y el apartado «El cargo de servicio al jugador ya no existe»: ahora el cargo existe, lo paga el jugador y el recinto ve el precio completo.
   - Revisa `docs/memoria/producto/reglas-de-negocio.md` y `docs/memoria/arquitectura/base-de-datos.md` si nombran la comisión.
   - Anota que `comisionDe` y `parametrosDeComision` (en `src/services/recinto.js`) quedaron sin uso, pero se conservan por el historial.
8. **Memoria personal de Claude** (`~/.claude/projects/...FutFinder/memory/`):
   - Actualiza «Qué migraciones recientes están en producción» con la 205.
   - Agrega una nota nueva: «Vercel publica main solo». Subir cliente que depende de una migración sin aplicar deja la web rota. Primero se aplica la migración o no se sube el cliente.

## Lo que quedó anotado para después (no bloquea)

- **Arneses que fallan en silencio** porque no tienen un `raise` final: 106, 107, 108, 111, 114 a 117. Son anteriores a este trabajo y no son de reservas.
- **Arnés 170:** falla desde antes de este trabajo.
- **Respaldo a `precio_total`:** el cliente usa `total_jugador ?? precio_total` en `misReservas.js`, `pagoDividido.js`, `PagoReservaScreen.js` y `MisReservasScreen.js`. Cuando la 205 esté en producción, se puede quitar.
- **Prueba frágil:** la de `cargoServicioDe` revisa el texto con una expresión regular. Mejor que ejecute la función.
- **Términos, `legal.js:261`:** mezcla «el jugador paga» con «se te muestra». Unificar a «tú».
- **Riesgo de producto aceptado en el diseño:** como el cargo va sólo sobre la cancha, un recinto puede bajar la cancha y subir los adicionales.

## Después: Entrega 2, «cobrar al unirse»

Empieza sólo cuando la Entrega 1 esté en producción. Usa el flujo
brainstorming → writing-plans → ejecución, o el que Vicente prefiera. El diseño
ya está aprobado: no repitas preguntas que ya están respondidas en el
documento. Escribe el plan a partir de la sección «Entrega 2» del diseño.
Lo que tiene que cubrir:

- **`autorizar_cobro_reserva` cobra en el momento.** Inserta un `cobro_reserva` negativo, con el candado de la reserva. Si se aprieta dos veces, cobra una sola vez. Aplica a las modalidades `jugadores` y `capitanes`. La modalidad `completa` con Balance sigue igual.
- **`confirmar_reserva_interna` deja de cobrar en las divididas.** Sólo verifica y confirma.
- **Si otro grupo confirma la misma hora:** las demás reservas `armando` de ese bloque pasan a `rechazada`, se le devuelve su parte a cada uno y se les avisa.
- **Devolución por persona:** una sola función interna, usada por todos los caminos: salirse, sacar, vencer, cancelar, cambio de cuota y otro grupo. Se necesita un tipo de movimiento nuevo. Hoy `balance_movimientos.tipo` admite `carga`, `cobro_reserva` y `devolucion_cancelacion` (migración 56, con un `check` de signo).
- **«Salirme» es nuevo:** sólo en la modalidad `jugadores` y sólo mientras la reserva está `armando`, con devolución inmediata. Los capitanes de un desafío no tienen «Salirme»; ellos cancelan el desafío.
- **Cambio de cuota:** se devuelve a todos y cada uno vuelve a pagar.
- **Transición:** al aplicar, se anulan las autorizaciones vigentes de las divididas en `armando` y se avisa a esas personas.
- **Cerrar la tarjeta en el pago dividido:** `iniciar_pago_reserva` (migración 89) rechaza las modalidades `capitanes` y `jugadores`.
- **Interfaz:**
  - En `ArmarReservaScreen`, el texto «Nadie paga hasta ese momento» cambia.
  - Antes de cobrar, se pide confirmación: «Vas a pagar $X de tu saldo para esta reserva».
  - El historial del Balance muestra cobros y devoluciones legibles.
- **Pruebas:** arnés con varias cuentas, para que la suma de movimientos de una reserva que no se concreta quede en 0. Navegador con dos sesiones a la vez.
- **Producción:** aplicar el **mismo día** que se sube el cliente, migración primero (ver el problema de Vercel arriba).
- **Advertencia:** hoy no se puede cargar saldo (`cargar_balance` está revocada desde la 73), así que en producción el pago dividido sólo funciona con saldo puesto a mano.

## Cómo trabajar

- Vicente quiere que trabajes de forma autónoma, sin pedir confirmación entre pasos. Las excepciones son producción (aplicar migraciones, desplegar funciones) y borrar cosas: para eso, pide un sí explícito.
- Puede haber otra sesión o la otra Mac haciendo commits a la vez: `git add` sólo de tus archivos, nunca `-A`. Hay un archivo sin seguimiento que no es tuyo: `docs/Boceto-Clubes-Cabecera-v1.jpg`. No lo toques.
- Para mover plata, sigue el patrón de las migraciones vigentes: funciones `security definer`, `set search_path = public`, `revoke` a `public` y `anon`, y arneses que corren como `authenticated` con `request.jwt.claims`, no como `postgres`.
