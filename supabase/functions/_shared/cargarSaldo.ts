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

/**
 * La `urlReturn` que se le da a Flow para una carga: la de `flow-retorno`, con
 * el pago (y la reserva, si la carga era para pagar una) en la consulta.
 *
 * Así `flow-retorno` puede devolver a la persona a SU cobro y no a «Mi saldo»
 * a secas: quien pagaba una reserva quiere ver si quedó confirmada
 * (auditoría de flujos 2026-12-20, D8). Sólo ids con forma de UUID; si algo no
 * la tiene se omite y el retorno cae en el destino de siempre.
 */
export function urlDeRetornoDeCarga(
  functionsBase: string,
  pagoId: unknown,
  reservaId: unknown = null,
): string {
  const base = `${functionsBase}/flow-retorno`;
  if (typeof pagoId !== "string" || !UUID.test(pagoId)) return base;
  const q = new URLSearchParams({ pago: pagoId });
  if (typeof reservaId === "string" && UUID.test(reservaId)) q.set("reserva", reservaId);
  return `${base}?${q.toString()}`;
}

/**
 * Adónde rebota `flow-retorno` (la página de la app, nunca otro sitio).
 *
 * Con un `pago` válido en la consulta, a «Cargar saldo» en modo seguimiento
 * (`/saldo/cargar?pagoId=…`): esa pantalla sólo consulta cómo quedó ese cobro
 * y NUNCA arma otro, así que llegar ahí dos veces no cobra dos veces. Sin él
 * (un cobro armado antes de este cambio, o Flow que no conservó la consulta),
 * al destino de siempre. Los ids se validan: no hay redirección abierta, el
 * dominio es siempre el de `porOmision`.
 */
export function destinoDeRetorno(urlPedida: string, porOmision: string): string {
  let pedida: URL;
  let app: URL;
  try {
    pedida = new URL(urlPedida);
    app = new URL(porOmision);
  } catch {
    return porOmision;
  }
  const pago = pedida.searchParams.get("pago");
  if (!pago || !UUID.test(pago)) return porOmision;
  // Un `APP_RETORNO_URL` con esquema propio (futfinder://) no tiene origen web.
  if (app.protocol !== "https:" && app.protocol !== "http:") return porOmision;
  const q = new URLSearchParams({ pagoId: pago });
  const reserva = pedida.searchParams.get("reserva");
  if (reserva && UUID.test(reserva)) q.set("reservaId", reserva);
  return `${app.origin}/saldo/cargar?${q.toString()}`;
}

/**
 * Por qué Flow no aceptó crear el cobro, dicho a la persona. El mensaje de
 * Flow no se muestra (puede traer detalles del comercio); el código 1620 sí
 * se traduce: es SU correo, y sin decirlo reintentaba para siempre. Flow
 * revisa que la casilla exista (visto en el sandbox el 2026-12-28).
 */
export function motivoDeCobroRechazado(codigo: unknown): string {
  if (Number(codigo) === 1620) {
    return "Flow no reconoce el correo de tu cuenta. Cámbialo en Ajustes por uno que uses y vuelve a intentarlo.";
  }
  return "El proveedor de pago rechazó la operación.";
}
