# 2026-12-19 — Todo pago pasa por el saldo

Estado: **aplicada en producción el 2026-12-19, y desplegadas `cargar-saldo` y `pagar-reserva` (ésta reducida a contestar el estado de la pasarela). Falta cargar las llaves de Flow (las pone Vicente) y probar con el sandbox cuando vuelva.** (migración 222, funciones `cargar-saldo` y `pagar-reserva`).

## Contexto

- Hasta hoy había dos caminos para pagar una reserva «completa»: con saldo, o directo con tarjeta por Flow. La tarjeta directa trajo los problemas más difíciles: el estado `reversar` (dinero de alguien que pagó y no recibió nada), la carrera «pagó y otro grupo tomó la hora mientras tanto» y la devolución a mano.
- Devolver a la tarjeta por Flow no es inmediato ni gratis: `refund/create` crea una orden y la persona tiene que aceptarla por correo (10 días), cada reembolso cuesta $240 y la comisión del cobro original no se devuelve (ver la migración 221).
- Dividir entre varios ya era sólo con saldo (214).
- Vicente propuso (2026-12-19) que todo pago sea por saldo y que las devoluciones vayan al saldo. La opinión que se le dio y que aceptó: un solo riel de dinero por dentro, pero **sin obligar a «cargar primero»**, porque una app nueva pidiendo dejar dinero adentro antes de usarla genera desconfianza.

## Decisión

1. **El saldo FutFinder es el único riel de dinero.** Toda reserva se crea con `medio_pago = 'balance'`.
2. **Para la persona sigue siendo «Pagar con tarjeta».** Si su saldo alcanza, se paga con él. Si no, la tarjeta CARGA lo que falta (el monto lo calcula la base, con el mínimo de carga de $1.000; el cliente no lo decide) y, al acreditar la carga, **la base paga la reserva en la misma transacción** (`confirmar_pago` → `pagar_reserva_con_saldo_interno`).
3. **Si la reserva ya no se puede pagar** (otro grupo tomó la hora, venció, se canceló, el saldo se gastó en el medio) la carga NO se deshace: el dinero queda en el saldo, se avisa, y no hay nada «por devolver».
4. **Las devoluciones van al saldo** (las cancelaciones ya lo hacían para las reservas por saldo). A la tarjeta sólo por una razón especial y a mano.
5. **Límites de carga nuevos** (ahora el saldo es el medio de pago, no una carga ocasional): por carga hasta $150.000, saldo hasta $200.000, $200.000 por día ($100.000 los tres primeros días de una cuenta), un solo cobro pendiente por persona, corte tras 5 cobros rechazados en 24 horas. Se leen de `limites_de_carga()` y se cambian con una migración.
6. **Sin retiro de saldo desde la app.** Retirar dinero convierte tarjetas robadas en efectivo (cargar, pagar, cancelar, retirar). Si algún día hace falta: manual, caso a caso, a una cuenta con el mismo RUT y con una espera.
7. El cobro directo con tarjeta de una reserva **queda dormido, no borrado**: la Edge Function `pagar-reserva` ya no lo ofrece y sólo contesta el estado de la pasarela; el código y las funciones de la base que lo soportan se retiran en una limpieza aparte, para no romper los arneses que los usan.

## Consecuencias

- **Desaparece la carrera del bloque** y casi todo `reversar`: sólo quedan las cargas que Flow cobró y no se pudieron acreditar, y lo anterior a este cambio.
- **`devolver-pagos` (migración 221) pierde casi todo su sentido.** Se conserva, apagada, para esos pocos casos; no se despliega mientras no haga falta.
- **Hay que revisar con el contador y con alguien que sepa de regulación** (preguntas abiertas, no resueltas): la boleta e IVA de una carga (el comprobante de Flow está configurado como boleta, y al cargar todavía no se vendió nada), si guardar dinero de clientes y devolverlo al saldo toca la normativa de medios de pago con provisión de fondos (CMF) y la Ley del Consumidor (sobre todo cuando falla el recinto o FutFinder, donde obligar a quedarse con saldo es discutible; la salida propuesta es ofrecer «a mi tarjeta» en esos casos), y el vencimiento del saldo.
- **La exposición real a una tarjeta robada** es lo que ya se pagó a un recinto antes del contracargo; por eso conviene pagar a los recintos después del partido (la pantalla de Ingresos todavía no existe). `revertir_carga` sólo actúa si ese dinero sigue en el saldo.
- **Dividir sigue siendo sólo con saldo y la carga previa es manual** (el pago de una parte lo hace la persona al unirse con su sesión; no se automatizó «cargar y pagar» para las divididas).
- Una carga para una reserva que pasa de $150.000 no se puede hacer en un solo paso: se dice y hay que cargar una parte antes.

## Documentos relacionados

- [Reservas](../funcionalidades/reservas.md)
- [Base de datos](../arquitectura/base-de-datos.md)
- [Despliegue y entornos](../arquitectura/despliegue-y-entornos.md)
- [Lanzamiento](../operacion/lanzamiento.md)
