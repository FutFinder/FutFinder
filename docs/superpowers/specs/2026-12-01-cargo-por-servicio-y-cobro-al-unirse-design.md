# Cargo por servicio al jugador y cobro al unirse en el pago dividido

Fecha: 2026-12-01 · Decisiones de Vicente en la conversación del mismo día.

## Intención

Hasta hoy FutFinder cobra una **comisión al recinto** (migración 62: 5% del
total —cancha + adicionales—, piso $1.000, techo $2.500, con IVA incluido),
descontada de lo que recibe. Vicente decide invertir el modelo: **el recinto
recibe el precio completo** y FutFinder cobra al **jugador** un **cargo por
servicio** por gestionar la reserva, traer gente y facilitar el pago. El
motivo es comercial: que a los recintos les convenga trabajar con FutFinder
sin perjudicarlos.

Al mismo tiempo, el pago dividido cambia de «autorizar y cobrar al final» a
**«cobrar al unirse»**: quien entra a una reserva dividida deja su parte
pagada desde su saldo en ese momento.

Se construye en **dos entregas separadas, en este orden**, cada una con su
migración, su arnés y su prueba en el navegador, y cada una aplicada en
producción solo con el sí explícito de Vicente.

## Metas

- El jugador paga cancha + adicionales + cargo por servicio; el recinto
  recibe cancha + adicionales, sin descuento.
- El cargo se ve antes de pagar, como fila propia, dentro del total.
- En el pago dividido, cada persona paga su parte al unirse, desde su saldo.
- Toda plata cobrada por una reserva que no se concreta vuelve al saldo, con
  el cargo incluido.

## No metas

- Cargar saldo con Flow (sigue bloqueado por la cuenta de comercio).
- Devolver en Flow los pagos con tarjeta (sigue a mano, `marcar_pago_reversado`).
- La pantalla de Ingresos del recinto.
- Reescribir la contabilidad de reservas ya hechas.

## Antimetas (sería un fracaso aunque funcione)

- Que el recinto reciba de más o de menos: `precio_total` tiene que seguir
  siendo exactamente lo del recinto.
- Que una reserva vieja cambie lo que dice haber cobrado (la comisión
  congelada de la 62 se conserva).
- Que a alguien se le cobre más de lo que aceptó sin que lo vuelva a confirmar.
- Que exista algún camino para dividir con tarjeta.
- Que la cuota que muestra la pantalla y la que exige el servidor difieran
  (ya pasó una vez: ver «La cuota se redondea hacia arriba AL PESO»).

## Restricciones

- Todo texto visible en español de Chile.
- Una sola copia de cada regla de plata: el cálculo del cargo vive en el
  servidor; el cliente lo pide (como hoy `calcular_comision`), no lo replica.
- Montos finales con IVA incluido (19%), como la comisión actual.
- Numeración de migraciones: mirar el remoto y el registro de producción
  antes de numerar (dos Macs). La última versionada al escribir esto es la 204.
- Una migración no está probada hasta que el arnés llega al final, corriendo
  con el rol de un usuario (`authenticated`), no como `postgres`.

## Enfoques considerados

1. **Dos entregas, cargo primero y cobro al unirse después (elegido).** Cada
   una se prueba y se aplica sola; si algo falla en producción se sabe cuál
   fue. Las dos tocan las mismas funciones de plata, por eso no van juntas.
2. **Todo en una entrega.** Un despliegue menos, pero un fallo sería difícil
   de atribuir. Descartado.
3. **Para el cobro al unirse, apartar saldo sin cobrar** (congelado hasta
   completar). Historial más limpio, pero obliga a un «saldo disponible»
   distinto del saldo total. Vicente eligió cobrar al unirse.

---

## Entrega 1 — Cargo por servicio

### Regla (decidida por Vicente)

- **5% del precio de la cancha**, sin contar los adicionales.
- **Mínimo $1.000, máximo $3.000.**
- Nunca mayor que el precio de la cancha (cancha a $0 → cargo $0), mismo borde
  que `calcular_comision`.
- Una por reserva. Lo paga quien paga la reserva; en el pago dividido se
  reparte entre todos junto con el resto.
- Se devuelve siempre que se devuelve la reserva.

Riesgo aceptado: al ir sólo sobre la cancha, un recinto podría bajar la
cancha y subir los adicionales. Hoy el riesgo es bajo (el cargo lo paga el
jugador, no el recinto, así que el recinto no gana nada con eso).

### Diseño

- `cargo_servicio_params()` (inmutable): `tasa 0.05`, `piso 1000`,
  `techo 3000`, `iva_tasa 0.19`. `calcular_cargo_servicio(p_base)` con la
  misma forma que `calcular_comision`. Ejecutables por `authenticated`, no
  por `anon`.
- **Congelado en la reserva**, como la comisión: tabla
  `reserva_cargos_servicio` (reserva_id, base, tasa, piso, techo, iva_tasa,
  monto) o columnas en `reservas` —el jugador sí puede ver este número, así
  que no aplica la razón de la 62 para separarlo; decisión del constructor—.
  Además `reservas.total_jugador` = `precio_total + cargo`, congelado y con
  `check` de que cuadra.
- `precio_total` **no cambia de significado**: cancha + adicionales = lo del
  recinto.
- `crear_reserva` (versión vigente: la de la 84 con lo que le sumaron la 165
  y posteriores; confirmarlo leyendo el cuerpo en producción) calcula y
  congela el cargo, y **deja de insertar en `reserva_comisiones`**.
- Todo lo que hoy cobra `precio_total` al jugador pasa a cobrar
  `total_jugador`: la cuota (`ceil(total_jugador / n)` en `crear_reserva`,
  `cuota_de_reserva`, `recalcular_cuota_reserva`), `iniciar_pago_reserva` /
  Flow, `confirmar_pago` (la suma pagada contra el total), y la comparación de
  montos de `flow-confirmacion`. Las devoluciones ya devuelven lo cobrado
  (`cobro_reserva`, `pagos.monto`), así que incluyen el cargo sin cambios;
  verificarlo en el arnés.
- Lado del recinto: `admin_agenda_complejo`, `admin_reserva_detalle` y el
  resumen del panel. Reservas nuevas: comisión 0, neto = `precio_total`.
  Reservas viejas: siguen mostrando su comisión congelada. El recinto **no**
  ve el cargo por servicio (es entre FutFinder y el jugador).
- `calcular_comision` / `comision_params` y `reserva_comisiones` se conservan
  para el historial; la pantalla de Tarifas deja de mostrar «comisión» en la
  vista previa (o muestra «recibes el precio completo»).
- Lado del jugador: `ResumenReservaScreen` agrega la fila «Cargo por
  servicio» entre los adicionales y «Total a pagar», con el monto pedido al
  servidor (`calcular_cargo_servicio`, debounce como Tarifas). `mis_reservas`
  / `detalle_reserva` devuelven el cargo y el total del jugador; la tarjeta de
  Mis reservas y `ArmarReservaScreen` usan ese total («Total de la reserva …,
  dividido entre n»). `reservasRules.js` tiene una prueba de regresión que
  prohíbe `SERVICE_FEE_CLP`/`computeTotal`: reemplazarla por una que exija
  que el cliente no calcule el cargo por su cuenta.
- Textos legales: los términos dicen hoy que FutFinder no cobra las cuotas de
  partidos; agregar que las reservas de cancha llevan un cargo por servicio
  que se informa antes de pagar y se devuelve si la reserva se cancela.
  `VERSION_LEGAL` sube si cambia el texto de los términos.

### Pruebas

- Arnés SQL: piso, techo, borde de $60.000, cancha $0, adicionales no suman al
  cargo, `total_jugador` cuadra, cuota con el total nuevo, reservas viejas
  intactas, recinto no ve el cargo, jugador no ve la comisión.
- Pruebas de Node para los textos y la fila del resumen.
- Navegador: reserva completa con tarjeta (hasta el `configurada: false` de
  la pasarela) y dividida con saldo sembrado, mirando montos.

---

## Entrega 2 — Cobrar al unirse

### Regla (decidida por Vicente)

- El pago dividido es **solo con Balance**, solo entre usuarios de la app
  invitados (amigos o por nombre de usuario), y solo se concreta cuando están
  **todos**.
- **Al unirse, cada persona paga su parte en el momento** desde su saldo
  («Poner mi parte» descuenta la cuota). Si no le alcanza, no puede unirse
  (como hoy).
- Al completarse el grupo, la reserva se confirma sin cobrar nada más.

### Cuándo se devuelve la parte al Balance (propuesta aprobada en la conversación)

- La persona se sale (ver «Salirse» más abajo) o el organizador la saca.
- Otro grupo confirma esa hora primero.
- La hora pasa sin que el grupo se complete (`vencer_reservas_pasadas`).
- La reserva se cancela (cualquier camino de `cancelar_reserva_interna` /
  `admin_cancelar_reserva`).
- **Cambia la cuota** (el organizador cambia la cantidad de jugadores): se
  devuelve a todos y cada uno vuelve a pagar la cuota nueva. Nadie recibe un
  cobro extra que no aprobó.

### Diseño

- `autorizar_cobro_reserva` pasa a **cobrar**: inserta el `cobro_reserva`
  negativo al poner la parte, con el candado de la reserva y el chequeo de
  saldo en la misma transacción. Llamarlo dos veces no cobra dos veces.
- `confirmar_reserva_interna` deja de cobrar en las reservas divididas: sólo
  comprueba que todos pagaron la cuota vigente y confirma. Si la hora ya no
  está, devuelve a todos (hoy no hay nada que devolver en ese caso; ahora sí).
- Nuevo tipo de movimiento para la devolución que no es cancelación (p. ej.
  `devolucion_reserva`), con su `check` de signo, o reutilizar
  `devolucion_cancelacion` —decisión del constructor—, pero el historial del
  Balance tiene que decir algo legible en cada caso («Te devolvimos tu parte:
  el grupo no se completó»).
- Una sola función interna de devolución por persona y reserva, usada por
  todos los caminos de arriba; no copias.
- **Se cierra la puerta de tarjeta en el dividido**: `iniciar_pago_reserva`
  (89) rechaza reservas con modalidad `capitanes` o `jugadores`, además del
  rechazo que ya hace `crear_reserva`.
- Los capitanes de un desafío (modalidad `capitanes`) quedan bajo la misma
  regla: pagan su mitad al unirse.
- Interfaz: `ArmarReservaScreen` cambia «Nadie paga hasta ese momento» por lo
  que pasa ahora (pagas tu parte al unirte; si el grupo no se completa o otro
  grupo toma la hora, vuelve a tu saldo). El botón pide confirmación explícita
  antes de cobrar («Vas a pagar $X de tu saldo para esta reserva»). El
  historial del Balance muestra el cobro y, si corresponde, la devolución.
- Avisos: devolución por cada causa, con su destino en la app.

### Pruebas

- Arnés SQL con dos o más cuentas: cobrar al unirse, doble toque no cobra dos
  veces, saldo insuficiente, salirse, sacar, cambio de cuota, otro grupo toma
  la hora, vence la hora, cancelación, y la suma de movimientos por reserva
  queda en cero cuando no se concreta.
- Navegador con dos sesiones abiertas a la vez (pago dividido).

## Decisiones tomadas en la revisión del diseño

Marcadas como decisión de Claude salvo que se indique; Vicente puede corregirlas.

- **Transición, Entrega 1 (Claude).** Las reservas creadas antes del
  despliegue quedan con cargo $0 (`total_jugador = precio_total`) y conservan
  su comisión congelada. No hay órdenes de Flow emitidas (no hay credenciales
  de comercio), así que no hay montos de Flow que migrar; el arnés lo comprueba
  contando `pagos` vivos antes de aplicar.
- **Transición, Entrega 2 (Claude).** Una sola regla, sin dos caminos de plata:
  la migración anula las autorizaciones vigentes de toda reserva dividida en
  `armando` (como hace hoy `recalcular_cuota_reserva`) y avisa a esas personas
  que vuelvan a poner su parte. Ninguna reserva se confirma sin cobro.
- **Otro grupo toma la hora (Claude).** Al confirmar una reserva, las demás
  reservas `armando` del mismo bloque se cierran como `rechazada`, con la
  devolución de cada parte pagada y un aviso. Es lo que ya hace
  `confirmar_pago` cuando el bloque se perdió. Nadie puede volver a pagar por
  una hora que ya no existe.
- **Modalidad `completa` con Balance (Claude).** Sigue igual que hoy: se cobra
  al confirmar, que en esa modalidad es inmediato. «Cobrar al unirse» aplica
  sólo a `jugadores` y `capitanes`.
- **Salirse (propuesta de Claude, confirmada por Vicente el 2026-12-01).** Hoy no
  existe: un participante aceptado no tiene cómo salirse. Se crea
  «Salirme» para la modalidad `jugadores`, sólo mientras el grupo está
  `armando`, con devolución inmediata. Una vez confirmada, rige la
  cancelación normal (la hace el organizador, hasta 12 h antes). Los capitanes
  de un desafío no tienen «Salirme»: su salida es cancelar el desafío por el
  flujo que ya existe.

## Lo que queda al constructor

- Tabla aparte o columnas para el cargo congelado.
- Nombre del nuevo tipo de movimiento.
- Redacción exacta de textos y avisos, en español de Chile.
- Numeración de las dos migraciones.
