# Entrega 1 — Cargo por servicio al jugador · Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** El jugador paga cancha + adicionales + un cargo por servicio (5% de la cancha, mín. $1.000, máx. $3.000); el recinto recibe cancha + adicionales completos.

**Architecture:** Una migración nueva agrega el cálculo del cargo en el servidor, lo congela en cada reserva (`reservas.cargo_servicio` + `reserva_cargos_servicio`) y una columna generada `reservas.total_jugador = precio_total + cargo_servicio`. Toda función que cobra al jugador pasa de `precio_total` a `total_jugador`; `precio_total` sigue siendo lo del recinto. `crear_reserva` deja de escribir `reserva_comisiones`, así que las RPC del recinto (que ya hacen `left join` y `coalesce`) muestran comisión 0 y neto = precio completo sin tocarlas. El cliente pide el cargo al servidor y nunca lo calcula.

**Tech Stack:** Supabase (Postgres, plpgsql, RLS), React Native/Expo, `node --test`, arneses SQL en `supabase/tests/` (terminan en `ROLLBACK`).

**Spec:** `docs/superpowers/specs/2026-12-01-cargo-por-servicio-y-cobro-al-unirse-design.md` (sólo la Entrega 1).

## Global Constraints

- Cargo: `tasa 0.05`, `piso 1000`, `techo 3000`, `iva_tasa 0.19`; base = **precio de la cancha** (`precio_cancha`), sin adicionales; nunca mayor que la base; base ≤ 0 → 0.
- `precio_total` no cambia de significado: cancha + adicionales = lo del recinto.
- El cargo queda congelado al reservar; las reservas anteriores quedan con cargo 0 y conservan su comisión.
- El recinto no ve el cargo; el jugador no ve la comisión.
- Funciones nuevas: ejecutables por `authenticated`, revocadas a `public` y `anon`, `set search_path = public`.
- Texto visible en español de Chile. Etiqueta exacta de la fila: **«Cargo por servicio»**.
- Antes de numerar la migración: `git pull`, mirar `supabase/migrations/` del remoto y `list_migrations` de producción (dos Macs). Número tentativo: **205**.
- Antes de copiar el cuerpo de una función, comparar con su `prosrc` en producción (el desplegado viene sin comentarios; ver la memoria «El cuerpo desplegado no es el del archivo»). Si difiere en lógica, detenerse y avisar.
- Aplicar en producción sólo con el sí explícito de Vicente. Antes, dry-run completo por el MCP de Supabase.
- Al terminar: `npm run verify` con cero errores de lint.

## Review Focus

1. **Cuota de una dividida con el cargo**: `ceil(total_jugador / n)` en el servidor y en la pantalla tienen que dar el mismo número (p. ej. cancha $20.000 + cargo $1.000 entre 3 = $7.000). → arnés T3 caso «cuota» y prueba Node T4.
2. **Capitanes**: la mitad es `ceil(total_jugador / 2)` en `cuota_de_reserva`, `autorizar_cobro_reserva`, `confirmar_reserva_interna`, `detalle_reserva` y `mis_reservas`; si una sola de las cinco queda con `precio_total`, el servidor rechaza el monto. → arnés T3 caso «capitanes».
3. **Reserva vieja** (sin cargo) sigue cobrándose y mostrándose igual. → arnés T1 caso «filas previas» y T3 caso «reserva sin cargo».
4. **Cancelar devuelve el cargo**: la devolución al saldo suma los `cobro_reserva`, que ya incluyen el cargo. → arnés T3 caso «cancelar devuelve todo».
5. **Recinto con comisión 0**: el panel no dice «menos $0 de comisión» ni la ficha muestra una fila de comisión en $0. → prueba Node T5.

---

### Task 1: Cálculo y almacenamiento del cargo

**Files:**
- Create: `supabase/migrations/205_cargo_por_servicio.sql` (encabezado con el porqué: cambio de modelo del 2026-12-01, referencia al diseño)
- Test: `supabase/tests/205_cargo_por_servicio_test.sql`

**Interfaces:**
- Produces:
  - `public.cargo_servicio_params() returns json` (immutable) → `{tasa, piso, techo, iva_tasa}`
  - `public.calcular_cargo_servicio(p_base integer) returns integer` (immutable), misma forma que `calcular_comision` (62) con los parámetros nuevos.
  - `reservas.cargo_servicio integer not null default 0 check (>= 0)`
  - `reservas.total_jugador integer generated always as (precio_total + cargo_servicio) stored`
  - Tabla `public.reserva_cargos_servicio (reserva_id uuid pk → reservas on delete cascade, base, tasa numeric(5,4), piso, techo, iva_tasa numeric(5,4), monto, created_at)` con `check (monto <= base)`; RLS activa; lectura sólo para participantes de la reserva (`es_participante_de_reserva`) — los administradores del complejo no leen.

- [ ] **Step 1: Arnés, tramos.** `calcular_cargo_servicio`: 12000→1000, 20000→1000, 28000→1400, 40000→2000, 60000→3000, 80000→3000, 0→0, 500→500, null→0. Filas previas: toda reserva existente tiene `cargo_servicio = 0` y `total_jugador = precio_total`. `anon` no ejecuta ninguna de las dos funciones.
- [ ] **Step 2: Correr el arnés contra la base local** (`node scripts/construir-base.mjs` si hace falta; `node scripts/correr-arneses.mjs 205`). Esperado: FALLA, la función no existe.
- [ ] **Step 3: Escribir la sección 1 de la migración** con lo de Interfaces.
- [ ] **Step 4: Correr el arnés.** Esperado: todos los casos de T1 en verde.
- [ ] **Step 5: Commit** `Reservas: cálculo del cargo por servicio (migración 205, sin aplicar)`.

### Task 2: `crear_reserva` congela el cargo y deja de escribir la comisión

**Files:**
- Modify: `supabase/migrations/205_cargo_por_servicio.sql` (sección 2: `create or replace` de `crear_reserva`, copiado del cuerpo vigente de la 84 tras comparar con producción)
- Test: `supabase/tests/205_cargo_por_servicio_test.sql`

**Interfaces:**
- Consumes: T1.
- Produces: `crear_reserva` con la misma firma y respuesta, más `cargo_servicio` y `total_jugador` en el JSON de respuesta. Cuota de `jugadores` = `ceil(total_jugador / n)`.

- [ ] **Step 1: Arnés.** Reserva de cancha $28.000 con un adicional de $5.000: `precio_total = 33000`, `cargo_servicio = 1400` (no 1650), `total_jugador = 34400`; la fila de `reserva_cargos_servicio` tiene base 28000, tasa 0.05, piso 1000, techo 3000, iva 0.19, monto 1400; **no** hay fila en `reserva_comisiones`. Dividida entre 4: `cuota = 8600`.
- [ ] **Step 2: Correr; esperado FALLA** (cargo 0, comisión escrita).
- [ ] **Step 3: Implementar.** Calcular `v_cargo := calcular_cargo_servicio(v_precio_cancha)`, insertar `cargo_servicio` en la reserva, la cuota con `v_precio_total + v_cargo`, insertar en `reserva_cargos_servicio`, quitar el insert en `reserva_comisiones`.
- [ ] **Step 4: Correr; esperado verde**, y `node scripts/correr-arneses.mjs 62` sigue verde salvo los casos que esperan la fila de comisión (10, 11): actualizar esos dos para usar una reserva insertada a mano, sin tocar los demás.
- [ ] **Step 5: Commit.**

### Task 3: Todo lo que cobra al jugador usa `total_jugador`

**Files:**
- Modify: `supabase/migrations/205_cargo_por_servicio.sql` (sección 3)
- Test: `supabase/tests/205_cargo_por_servicio_test.sql`

**Interfaces:**
- Consumes: T1, T2.
- Produces: estas funciones, copiadas de su versión vigente y con `precio_total` → `total_jugador` **sólo donde es plata del jugador**:
  - `cuota_de_reserva` (89)
  - `autorizar_cobro_reserva` (94)
  - `confirmar_reserva_interna` (94; incluido el control de sobrecobro de la línea ~282)
  - `confirmar_pago` (89, `v_falta`)
  - `recalcular_cuota_reserva` (55; conservar los permisos de la 58)
  - `detalle_reserva` (94): agrega `cargo_servicio` y `total_jugador`; `precio_total` se mantiene.
  - `mis_reservas` (101): agrega las columnas `cargo_servicio integer, total_jugador integer` al `returns table` (requiere `drop function` antes del `create`; volver a conceder `execute` a `authenticated`).
- No se tocan: `admin_agenda_complejo`, `admin_reserva_detalle`, `cancelar_reserva_interna`, `admin_cancelar_reserva`, `vencer_reservas_pasadas`.

- [ ] **Step 1: Arnés** (con dos o tres cuentas, cambiando de rol a `authenticated` con `request.jwt.claims`):
  - «completa con Balance»: cancha $20.000 → se cobran $21.000 al confirmar.
  - «cuota»: cancha $20.000 entre 3 → `cuota_de_reserva` = 7000, `autorizar_cobro_reserva(…, 7000)` ok, con 6667 rechaza.
  - «capitanes»: cancha $28.000 → mitad 14700 en `cuota_de_reserva`, `detalle_reserva.cuota` y `mis_reservas.cuota`.
  - «sobrecobro»: la suma cobrada en una dividida nunca supera `total_jugador` por más de n−1.
  - «tarjeta»: `confirmar_pago` deja la reserva confirmada sólo cuando lo pagado ≥ `total_jugador`.
  - «reserva sin cargo»: una reserva con `cargo_servicio = 0` cobra exactamente `precio_total`.
  - «cancelar devuelve todo»: tras confirmar y cancelar una completa con Balance, el saldo vuelve al valor inicial (incluye el cargo).
  - «recinto»: `admin_reserva_detalle` de una reserva nueva → `comision = 0`, `neto = precio_total`, y no trae `cargo_servicio`.
- [ ] **Step 2: Correr; esperado FALLA** en los casos que dependen del cargo.
- [ ] **Step 3: Implementar** las siete funciones.
- [ ] **Step 4: Correr `node scripts/correr-arneses.mjs`** (todos). Esperado: 205 verde y ningún arnés anterior roto; si uno viejo afirma un monto basado en `precio_total`, ajustarlo para que siembre la reserva con `cargo_servicio = 0` (no cambiar lo que prueba).
- [ ] **Step 5: Commit.**

### Task 4: Pantallas del jugador

**Files:**
- Modify: `src/services/reservas.js` (agregar `cargoServicioDe(base: number) → Promise<{data: number|null, error}>`, mismo patrón que `comisionDe` en `src/services/recinto.js:195`)
- Modify: `src/utils/reservasJugador.js:140` — `totalDeReserva({ precioBloque, cobros, cargo })` → `{ cancha, extras, cargo, total }` con `total = cancha + extras + (cargo || 0)`
- Modify: `src/screens/ResumenReservaScreen.js` — pide el cargo con `cargoServicioDe(dinero.cancha)` (debounce no hace falta: el precio no se escribe), fila «Cargo por servicio» entre los adicionales y «Total a pagar»; CTA y cuota usan el total con cargo. Mientras el cargo no llega, el CTA queda apagado (no se muestra un total sin cargo).
- Modify: `src/screens/ArmarReservaScreen.js:213` — «Total de la reserva {total_jugador}, dividido entre n».
- Modify: `src/utils/misReservas.js` (`lineaDePrecio` y el total de contexto) para leer `total_jugador`, con su prueba en `src/utils/__tests__/misReservas.test.js`.
- Modify: `src/services/__tests__/reservasRules.test.js:95-100` y `src/utils/__tests__/reservasJugador.test.js:107` — la regresión pasa a exigir que el cliente no tenga constantes del cargo (`/0\.05|3000/` no aparece en `reservasJugador.js` ni en `ResumenReservaScreen.js`) y que `totalDeReserva` sume el `cargo` recibido.

**Interfaces:**
- Consumes: RPC `calcular_cargo_servicio(p_base)`; campos `cargo_servicio`, `total_jugador` de `mis_reservas` y `detalle_reserva` (T3).

- [ ] **Step 1: Pruebas Node.** `totalDeReserva({precioBloque: 20000, cobros: [{precio: 3000}], cargo: 1000})` → `{cancha: 20000, extras: 3000, cargo: 1000, total: 24000}`; sin `cargo` → total 23000. `repartoDeCuotas(21000, 3).cuota === 7000` (`src/utils/pagoDividido.js:57`). Regresión de constantes descrita arriba.
- [ ] **Step 2: `npm test`; esperado FALLA.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: `npm test` en verde** y revisar que el conteo de pruebas no bajó (memoria «npm test puede perder pruebas en silencio»).
- [ ] **Step 5: Commit.**

### Task 5: Pantallas del recinto

**Files:**
- Modify: `src/screens/TarifasScreen.js:541-556` y la vista previa de `src/screens/CobrosScreen.js:346` — dejan de llamar `comisionDe`; muestran «Cobras por la hora $X» y «Recibes $X» con la nota «FutFinder no te descuenta nada: el cargo por servicio lo paga el jugador.»
- Modify: `src/screens/PanelRecintoScreen.js:440-442` — si `resumen.comision === 0`, sólo «{bruto} en reservas confirmadas», sin «menos $0 de comisión».
- `ReservaRecintoScreen` ya oculta la comisión cuando `!dinero.cobrada`: comprobarlo, no cambiarlo.
- Test: `src/utils/__tests__/recintoAgenda.test.js` — `desgloseComision({precio_total: 30000, comision: 0})` → `{bruto: 30000, comision: 0, neto: 30000, cobrada: false}`; y la función pura que arme el texto del panel (extraerla a `src/utils/recintoPantallas.js` como `textoDineroDelDia(resumen) → string`) no contiene «comisión» cuando `comision` es 0 y sí cuando es > 0.

- [ ] **Step 1–5:** prueba que falla → implementar → `npm test` verde → commit.

### Task 6: Términos y condiciones

**Files:**
- Modify: `src/data/legal.js` — en Términos, junto a la línea 239, un párrafo: las reservas de cancha pagadas en FutFinder llevan un cargo por servicio que se muestra antes de pagar, forma parte del total y se devuelve si la reserva se cancela. Subir `VERSION_LEGAL` y `ACTUALIZADO` a `2026-12-01` (o la fecha del día de aplicar).
- Test: `src/utils/__tests__/aceptacionLegal.test.js` sigue verde.

- [ ] **Step 1–3:** editar → `npm test` → commit.

### Task 7: Verificar, ensayar en producción y documentar

- [ ] **Step 1:** `npm run verify` → lint 0 errores, Node y Deno en verde.
- [ ] **Step 2:** Navegador contra la base local (`npm run web:local`): reserva completa (resumen muestra la fila y el total; el CTA de tarjeta queda en `configurada: false`) y dividida con saldo sembrado y dos sesiones; panel y ficha del recinto sin comisión. Captura del resumen.
- [ ] **Step 3:** Dry-run de la 205 completa contra producción por el MCP (`execute_sql` dentro de `begin … rollback`, con el arnés al final llegando a su último caso). Comparar antes los `prosrc` de las ocho funciones.
- [ ] **Step 4:** Actualizar `docs/memoria/funcionalidades/reservas.md` (párrafo de la 62 y «El cargo de servicio al jugador ya no existe» pasan a describir el modelo nuevo) y `docs/memoria/producto/reglas-de-negocio.md` si nombra la comisión. Commit con el código; `git push`.
- [ ] **Step 5:** Pedir a Vicente el sí para aplicar la 205 en producción. Sólo con el sí: `apply_migration`, volver a correr el arnés contra producción, anotar en la memoria «Qué migraciones recientes están en producción».
