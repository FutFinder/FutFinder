# Plan — Entrega 2: cobrar al unirse

Diseño: `docs/superpowers/specs/2026-12-01-cargo-por-servicio-y-cobro-al-unirse-design.md`
(sección «Entrega 2» y «Decisiones tomadas en la revisión del diseño»).

## Punto de partida (producción, 2026-12-01, después de la 207)

- `autorizar_cobro_reserva` sólo **autoriza**; `confirmar_reserva_interna`
  cobra a todos al final. Cuerpos = los de la 205 (`md5(prosrc)` comprobado).
- `cancelar_reserva_interna` sólo devuelve si la reserva estaba `confirmada`,
  y suma **sólo los `cobro_reserva`**. `admin_cancelar_reserva` suma lo mismo.
  Con cobro al unirse eso devolvería de más a quien pagó, recibió una
  devolución y volvió a pagar: **toda devolución pasa a ser el NETO**
  (suma de todos los movimientos de esa persona en esa reserva).
- `quitar_participante_reserva` y `recalcular_cuota_reserva` sólo invalidan
  autorizaciones; `vencer_reservas_pasadas` sólo mira pagos con tarjeta.
- `iniciar_pago_reserva` no rechaza las divididas.
- «Salirme» en la app usa `rechazar_invitacion_reserva`, que sólo sirve con
  la invitación pendiente: quien ya puso su parte no tiene cómo salirse.
- `balance_movimientos`: tipos `carga`, `cobro_reserva`,
  `devolucion_cancelacion` (con `check` de signo). Avisos con `check` de tipo.

## Migración 214 `cobrar_al_unirse` (una sola, idempotente)

1. Tipo de movimiento `devolucion_reserva` (> 0) y dos tipos de aviso:
   `reserva_parte_devuelta` y `reserva_participante_salio`.
2. `devolver_parte_reserva(reserva, usuario, titulo, cuerpo)` — interna, la
   única que devuelve una parte: neto > 0 → `devolucion_reserva` + aviso;
   invalida la autorización vigente y limpia `monto_autorizado`.
3. `autorizar_cobro_reserva` (base: 205): en `jugadores`/`capitanes` toma el
   candado de la reserva y el de saldo del pagador, rechaza si el bloque ya
   es de otro, si ya pagó la cuota vigente responde `ya_pagado` sin cobrar,
   si no alcanza responde `saldo_insuficiente`, y si no cobra en el momento.
   `completa` igual que hoy.
4. `confirmar_reserva_interna` (base: 205): en las divididas no cobra, sólo
   comprueba que cada uno tiene pagada la cuota vigente; si el bloque ya es
   de otro, cierra el grupo devolviendo. `completa` igual que hoy.
5. Trigger al confirmar una reserva: las demás `armando`/`procesando`
   divididas del mismo bloque pasan a `rechazada`, con la devolución de cada
   parte y su aviso.
6. `recalcular_cuota_reserva` (base: 205): devuelve a todos y cada uno vuelve
   a pagar la cuota nueva.
7. `quitar_participante_reserva` (base: producción): devuelve antes de sacar.
8. `salir_de_reserva` (nueva): sólo `jugadores`, sólo `armando`, no el
   organizador; devuelve y avisa al organizador.
9. `vencer_reservas_pasadas` (base: producción): devuelve las partes de las
   divididas que vencen.
10. `cancelar_reserva_interna` y `admin_cancelar_reserva` (base: producción):
    devuelven el neto por persona en cualquier estado activo.
11. `iniciar_pago_reserva` (base: producción): rechaza `jugadores` y
    `capitanes`.
12. Transición: anula las autorizaciones vigentes de las divididas en
    `armando` (nadie había pagado) y avisa que vuelvan a poner su parte.

Arnés `supabase/tests/214_cobrar_al_unirse_test.sql`, como `authenticated`
con varias cuentas: cobro al unirse, doble toque, saldo insuficiente, salirse,
sacar, cambio de cuota, otro grupo toma la hora, vence, cancelación (jugador y
recinto), devolución neta sin duplicar, tarjeta cerrada en divididas, y la
suma de movimientos de una reserva que no se concreta = 0.

## Cliente

- `ArmarReservaScreen`: texto nuevo («pagas tu parte al unirte…»),
  confirmación «Vas a pagar $X de tu saldo para esta reserva», «Salirme» con
  devolución para quien ya pagó (`salirDeReserva`), mensajes nuevos.
- `pagoDividido.js` (`MOTIVOS`): `saldo_insuficiente` pasa a ser de quien
  paga; `ya_pagado`; los textos que decían «no se cobró nada».
- `saldo.js`: etiqueta de `devolucion_reserva`.
- Avisos: destino de los dos tipos nuevos.

## Orden en producción

Ensayo con `rollback` → sí de Vicente → aplicar → push del cliente (Vercel
publica `main` solo). Hasta entonces, rama `cobrar-al-unirse`.
