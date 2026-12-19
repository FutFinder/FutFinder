// supabase/functions/_shared/cargarSaldo.ts
//
// Las decisiones de `cargar-saldo` que no dependen de la red, sacadas de
// `index.ts` para probarlas con `deno test`. Sólo las importa `cargar-saldo`
// (por eso no viven en `flowLogic.ts`, que viaja dentro de `flow-confirmacion`).

/** Tope de cordura sobre el monto que llega de la app. Los límites de verdad
 *  (mínimo, máximo, saldo, día) los decide la base en `iniciar_carga_saldo`;
 *  esto sólo corta lo que no es un monto antes de molestar a nadie. */
export const MONTO_MAXIMO_DE_CORDURA = 10_000_000;

/**
 * El monto que pide la app, o `null` si no es un entero positivo razonable.
 *
 * SÓLO UN NÚMERO ENTERO. Un texto («5000»), un decimal, `NaN`, un objeto o un
 * negativo no son un monto: se rechazan acá y la base los vuelve a rechazar.
 * Nunca se «arregla» lo que llegó (nada de `parseInt`): cobrar un monto
 * distinto del que la persona vio es peor que decirle que no.
 */
export function montoDeLaPeticion(cuerpo: unknown): number | null {
  const monto = (cuerpo as { monto?: unknown } | null)?.monto;
  if (typeof monto !== "number" || !Number.isInteger(monto)) return null;
  if (monto < 1 || monto > MONTO_MAXIMO_DE_CORDURA) return null;
  return monto;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lo que pide la app: un monto, o una reserva a pagar (migración 222).
 *
 * CON RESERVA, EL MONTO NO LO DICE EL CLIENTE: la base calcula lo que falta
 * (`iniciar_carga_saldo`) y cualquier `monto` que llegue se ignora. Por eso con
 * reserva el monto puede faltar. Sin reserva sigue siendo obligatorio.
 * Devuelve `null` si el cuerpo no es una petición válida.
 */
export function peticionDeCarga(cuerpo: unknown): { monto: number | null; reservaId: string | null } | null {
  const c = cuerpo as { monto?: unknown; reservaId?: unknown } | null;
  if (c === null || typeof c !== "object") return null;
  const reservaId = c.reservaId;
  if (reservaId !== undefined && reservaId !== null) {
    if (typeof reservaId !== "string" || !UUID.test(reservaId)) return null;
    return { monto: null, reservaId };
  }
  const monto = montoDeLaPeticion(cuerpo);
  return monto === null ? null : { monto, reservaId: null };
}

/** Lo que ve la persona en el comprobante de su tarjeta. */
export const ASUNTO_DE_CARGA = "Carga de saldo · FutFinder";

/** Lo mismo cuando la carga es para pagar una reserva. */
export const ASUNTO_DE_PAGO_DE_RESERVA = "Pago de reserva · FutFinder";

/** Lo que se dice cuando los cobros están cortados. */
export const MOTIVO_PAUSA_DE_CARGA =
  "Las cargas con tarjeta están en pausa por un momento. No se te cobró nada: inténtalo de nuevo más tarde.";
