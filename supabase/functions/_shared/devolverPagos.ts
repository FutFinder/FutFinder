// supabase/functions/_shared/devolverPagos.ts
//
// QUÉ HACER PARA DEVOLVER A LA TARJETA UN PAGO QUE QUEDÓ `reversar` (migración
// 221). Lo usa `devolver-pagos`. Sin red: todo lo que habla con el mundo se
// inyecta, así se prueba con `deno test`.
//
// LO QUE ES UN REEMBOLSO DE FLOW. `refund/create` no devuelve el dinero: crea
// una orden y Flow le manda un correo a la persona, que tiene que aceptarla
// (10 días corridos). Cada uno cuesta $240 y se descuenta de la próxima
// liquidación. Por eso esto sólo PIDE y SIGUE; nunca da por devuelto lo que no
// está aceptado.
//
// LAS REGLAS, porque es dinero:
//   · Antes de pedir, se le pregunta a Flow por el pago original y se exige que
//     figure PAGADO y por el MISMO monto que anotamos. Si Flow cobró otra cosa
//     (un monto distinto, o no lo da por pagado), no se reembolsa solo: la
//     cifra que importa es la de Flow, y reembolsar más de lo cobrado sería
//     regalar dinero. Queda para revisión manual.
//   · El reembolso va al correo con el que Flow dice que PAGÓ la persona, no
//     al de su perfil ni a uno que llegue de afuera.
//   · Si no se sabe si Flow llegó a crear el reembolso (la red se cortó), NO se
//     reintenta solo: la fila queda en `creado` y la revisión diaria la
//     muestra. Reintentar podría devolver dos veces.
//   · Un estado de Flow que no se reconoce NO se da por aceptado ni por
//     rechazado: se espera.

import { FLOW_PAGADA, montoCoincide, tokenConForma } from "./flowLogic.ts";

/** Cuántos pagos se piden por pasada. */
export const LOTE_DE_DEVOLUCIONES = 10;

export type ResultadoDeFlow = "aceptado" | "rechazado" | "esperar";

/**
 * Qué significa el `status` que Flow informa de un reembolso.
 *
 * LOS NOMBRES NO SE PUDIERON COMPROBAR EN VIVO (el sandbox de Flow estaba
 * caído el 2026-12-19; su documentación sólo muestra `created`). Se reconocen
 * los que su API usa en otros servicios y todo lo demás significa ESPERAR, que
 * es el error barato: un reembolso que quedó esperando se ve en la revisión
 * diaria, uno dado por aceptado sin estarlo deja a una persona sin su dinero.
 * Cuando exista el sandbox, comprobar estos nombres y ajustarlos acá.
 */
export function resultadoDelReembolso(status: unknown): ResultadoDeFlow {
  const s = String(status ?? "").trim().toLowerCase();
  if (["accepted", "aceptado", "aceptada", "refunded", "reembolsado", "completed", "approved"].includes(s)) {
    return "aceptado";
  }
  if (["rejected", "rechazado", "rechazada", "canceled", "cancelled", "cancelado", "expired", "expirado", "failed"].includes(s)) {
    return "rechazado";
  }
  return "esperar";
}

/** Un correo con forma de correo (no valida que exista: eso es de Flow). */
export function esCorreo(valor: unknown): valor is string {
  return typeof valor === "string" && valor.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor);
}

/**
 * El correo con el que pagó la persona, según lo que Flow contestó cuando
 * confirmó el cobro (`pagos.datos`, el `getStatus` tal cual). Flow lo llama
 * `payer`. `null` si no está o no parece un correo.
 */
export function correoDeQuienPago(datos: unknown): string | null {
  const payer = (datos as { payer?: unknown } | null)?.payer;
  const limpio = typeof payer === "string" ? payer.trim() : payer;
  return esCorreo(limpio) ? limpio : null;
}

/** Los parámetros de `refund/create`, sin la firma. */
export function parametrosDeReembolso(a: {
  ordenReembolso: string;
  ordenComercio: string;
  monto: number;
  correo: string;
  urlCallBack: string;
}): Record<string, string | number> {
  return {
    refundCommerceOrder: a.ordenReembolso,
    receiverEmail: a.correo,
    amount: a.monto,
    urlCallBack: a.urlCallBack,
    commerceTrxId: a.ordenComercio,
  };
}

/** A dónde avisa Flow el desenlace de un reembolso. */
export function urlDeAvisoDeReembolso(functionsBase: string): string {
  return `${functionsBase.replace(/\/+$/, "")}/devolver-pagos`;
}

export type Desenlace =
  | "pedido"          // Flow lo creó; espera que la persona lo acepte
  | "sin_correo"      // no se sabe con qué correo pagó: queda a mano
  | "sin_respuesta"   // Flow no contestó (se reintenta en la pasada siguiente)
  | "no_cobrado"      // Flow no da el pago por pagado: queda a mano
  | "monto_distinto"  // Flow cobró otro monto: queda a mano
  | "no_iniciado"     // la base no dejó (bandera apagada, ya tiene uno, tope…)
  | "fallo"           // Flow rechazó el pedido
  | "dudoso";         // no se sabe si Flow lo creó: NO se reintenta

export interface PagoPorDevolver {
  pago_id: string;
  orden_comercio: string;
  monto: number;
  referencia_externa: string;
  datos: unknown;
}

export interface BaseDeDevoluciones {
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: any; error: unknown }>;
}

export type CrearReembolso = (params: Record<string, string | number>) => Promise<
  | { ok: true; token: string; datos: Record<string, unknown> }
  | { ok: false; definitivo: boolean }
>;

/** Pide el reembolso de UN pago, con todas las comprobaciones. */
export async function pedirUno(
  base: BaseDeDevoluciones,
  deps: {
    preguntarPago: (token: string) => Promise<Record<string, unknown> | null>;
    crearReembolso: CrearReembolso;
    urlCallBack: string;
  },
  pago: PagoPorDevolver,
): Promise<Desenlace> {
  const correo = correoDeQuienPago(pago.datos);
  if (!correo) {
    console.error("[devolver][ALERTA] sin correo de quien pagó; se devuelve a mano. orden:", pago.orden_comercio);
    return "sin_correo";
  }

  // El pago original, tal como Flow lo ve AHORA.
  const original = await deps.preguntarPago(pago.referencia_externa);
  if (!original) return "sin_respuesta";
  if (Number(original.status) !== FLOW_PAGADA) {
    console.error("[devolver][ALERTA] Flow no da por pagado el pago a devolver; a mano. orden:", pago.orden_comercio);
    return "no_cobrado";
  }
  if (!montoCoincide(pago.monto, original.amount)) {
    console.error("[devolver][ALERTA] Flow cobró otro monto que el anotado; a mano. orden:", pago.orden_comercio);
    return "monto_distinto";
  }

  const { data: ini, error: errIni } = await base.rpc("iniciar_reembolso", { p_pago_id: pago.pago_id });
  if (errIni || !ini?.ok) return "no_iniciado";

  const respuesta = await deps.crearReembolso(parametrosDeReembolso({
    ordenReembolso: ini.orden_reembolso,
    ordenComercio: pago.orden_comercio,
    monto: ini.monto,
    correo,
    urlCallBack: deps.urlCallBack,
  }));

  if (respuesta.ok === false) {
    if (!respuesta.definitivo) {
      // No se sabe si Flow lo creó. Se deja `creado` y NO se reintenta.
      console.error("[devolver][ALERTA] no se sabe si Flow creó el reembolso; revisar a mano. orden:", ini.orden_reembolso);
      return "dudoso";
    }
    await base.rpc("fallar_reembolso", { p_orden_reembolso: ini.orden_reembolso, p_motivo: "Flow rechazó el pedido" });
    return "fallo";
  }

  const { error: errAnotar } = await base.rpc("anotar_token_reembolso", {
    p_orden_reembolso: ini.orden_reembolso,
    p_referencia: respuesta.token,
    p_datos: respuesta.datos,
  });
  if (errAnotar) {
    // Flow lo creó y la base no lo anotó: igual que lo dudoso, no se reintenta.
    console.error("[devolver][ALERTA] Flow creó el reembolso y no se pudo anotar. orden:", ini.orden_reembolso);
    return "dudoso";
  }
  return "pedido";
}

export interface ResumenDePedidos {
  revisados: number;
  pedidos: number;
  a_mano: number;
  sin_respuesta: number;
  fallos: number;
  dudosos: number;
}

/** Pide el lote de pagos que la base dijo que se pueden pedir. */
export async function pedirLote(
  base: BaseDeDevoluciones,
  deps: Parameters<typeof pedirUno>[1],
  pagos: PagoPorDevolver[],
): Promise<ResumenDePedidos> {
  const r: ResumenDePedidos = { revisados: 0, pedidos: 0, a_mano: 0, sin_respuesta: 0, fallos: 0, dudosos: 0 };
  for (const pago of pagos.slice(0, LOTE_DE_DEVOLUCIONES)) {
    r.revisados++;
    let d: Desenlace;
    try {
      d = await pedirUno(base, deps, pago);
    } catch (_e) {
      d = "dudoso";
      console.error("[devolver][ALERTA] error inesperado al pedir un reembolso. orden:", pago.orden_comercio);
    }
    if (d === "pedido") r.pedidos++;
    else if (d === "sin_correo" || d === "no_cobrado" || d === "monto_distinto" || d === "no_iniciado") r.a_mano++;
    else if (d === "sin_respuesta") r.sin_respuesta++;
    else if (d === "fallo") r.fallos++;
    else r.dudosos++;
  }
  return r;
}

/** Lo que dice Flow de un reembolso: sus datos, `null` si no contestó, o `"desconocido"` si no lo conoce. */
export type PreguntarReembolso = (token: string) => Promise<Record<string, unknown> | null | "desconocido">;

/**
 * Sigue UN reembolso ya pedido: le pregunta a Flow cómo va y lo resuelve en la
 * base. Lo usan el aviso de Flow y la pasada de seguimiento.
 */
export async function seguirUno(
  base: BaseDeDevoluciones,
  preguntarReembolso: PreguntarReembolso,
  token: string,
): Promise<"aceptado" | "rechazado" | "esperar" | "sin_respuesta" | "desconocido" | "error"> {
  if (!tokenConForma(token)) return "desconocido";
  const estado = await preguntarReembolso(token);
  // Flow contestó «no conozco ese token»: no es un aviso suyo. Distinto de «no
  // contestó», que se reintenta.
  if (estado === "desconocido") return "desconocido";
  if (!estado) return "sin_respuesta";
  const resultado = resultadoDelReembolso(estado.status);
  const { data, error } = await base.rpc("resolver_reembolso", {
    p_referencia: token,
    p_resultado: resultado,
    p_datos: estado,
  });
  if (error) return "error";
  if (data?.ok === false) return "desconocido";
  return resultado;
}

/** Sigue un lote de reembolsos pedidos. */
export async function seguirLote(
  base: BaseDeDevoluciones,
  preguntarReembolso: PreguntarReembolso,
  tokens: string[],
): Promise<Record<string, number>> {
  const cuenta: Record<string, number> = { revisados: 0 };
  for (const t of tokens) {
    cuenta.revisados++;
    let r: string;
    try {
      r = await seguirUno(base, preguntarReembolso, t);
    } catch (_e) {
      r = "error";
    }
    cuenta[r] = (cuenta[r] ?? 0) + 1;
  }
  return cuenta;
}
