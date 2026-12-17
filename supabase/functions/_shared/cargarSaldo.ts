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

/** Lo que ve la persona en el comprobante de su tarjeta. */
export const ASUNTO_DE_CARGA = "Carga de saldo · FutFinder";

/** Lo que se dice cuando los cobros están cortados. */
export const MOTIVO_PAUSA_DE_CARGA =
  "Las cargas con tarjeta están en pausa por un momento. No se te cobró nada: inténtalo de nuevo más tarde.";
