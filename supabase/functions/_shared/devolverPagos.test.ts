// deno test supabase/functions/_shared/devolverPagos.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.208.0/assert/mod.ts";
import {
  type BaseDeDevoluciones,
  type CrearReembolso,
  correoDeQuienPago,
  esCorreo,
  LOTE_DE_DEVOLUCIONES,
  parametrosDeReembolso,
  pedirLote,
  pedirUno,
  type PagoPorDevolver,
  resultadoDelReembolso,
  seguirLote,
  seguirUno,
  urlDeAvisoDeReembolso,
} from "./devolverPagos.ts";

const pago = (extra: Partial<PagoPorDevolver> = {}): PagoPorDevolver => ({
  pago_id: "p1",
  orden_comercio: "FF-ORDEN-1",
  monto: 31500,
  referencia_externa: "TOKENPAGOORIGINAL1234567890",
  datos: { payer: "ana@correo.cl", amount: 31500, status: 2 },
  ...extra,
});

/** Una base falsa que anota cada llamada. */
function baseFalsa(respuestas: Record<string, unknown> = {}) {
  const llamadas: { fn: string; args: Record<string, unknown> }[] = [];
  const base: BaseDeDevoluciones = {
    rpc: (fn, args) => {
      llamadas.push({ fn, args });
      const r = respuestas[fn];
      if (r instanceof Error) return Promise.resolve({ data: null, error: r });
      return Promise.resolve({ data: r ?? { ok: true }, error: null });
    },
  };
  return { base, llamadas };
}

const iniOk = { ok: true, orden_reembolso: "RF-ABC", monto: 31500, orden_comercio: "FF-ORDEN-1" };
const cobrado = (extra = {}) => Promise.resolve({ status: 2, amount: 31500, commerceOrder: "FF-ORDEN-1", ...extra });

function deps(over: { preguntarPago?: any; crear?: CrearReembolso } = {}) {
  const creados: Record<string, string | number>[] = [];
  return {
    creados,
    deps: {
      preguntarPago: over.preguntarPago ?? (() => cobrado()),
      crearReembolso: over.crear ?? ((p) => {
        creados.push(p);
        return Promise.resolve({ ok: true as const, token: "TOKENREEMBOLSO1234567890", datos: { status: "created" } });
      }),
      urlCallBack: "https://x.test/functions/v1/devolver-pagos",
    },
  };
}

// ── El estado que informa Flow ──────────────────────────────────
Deno.test("aceptado y rechazado se reconocen; lo desconocido ESPERA", () => {
  for (const s of ["accepted", "Aceptado", "refunded", "approved"]) assertEquals(resultadoDelReembolso(s), "aceptado", s);
  for (const s of ["rejected", "canceled", "cancelled", "expired", "RECHAZADO"]) assertEquals(resultadoDelReembolso(s), "rechazado", s);
  for (const s of ["created", "pending", "", null, undefined, 7, "algo_nuevo", {}]) {
    assertEquals(resultadoDelReembolso(s), "esperar", String(s));
  }
});

Deno.test("el correo del reembolso es el de quien pagó, y debe parecer un correo", () => {
  assertEquals(correoDeQuienPago({ payer: " ana@correo.cl " }), "ana@correo.cl");
  for (const datos of [null, undefined, {}, { payer: "" }, { payer: "no-es-correo" }, { payer: 5 }, { payer: "a b@c.cl" }, { email: "ana@correo.cl" }]) {
    assertEquals(correoDeQuienPago(datos), null, JSON.stringify(datos));
  }
  assertEquals(esCorreo("a@b.cl"), true);
  assertEquals(esCorreo("x".repeat(300) + "@b.cl"), false);
});

Deno.test("los parámetros de Flow llevan la orden, el monto de la base y la transacción original", () => {
  const p = parametrosDeReembolso({
    ordenReembolso: "RF-1", ordenComercio: "FF-1", monto: 5000, correo: "a@b.cl", urlCallBack: "https://x/y",
  });
  assertEquals(p, {
    refundCommerceOrder: "RF-1", receiverEmail: "a@b.cl", amount: 5000, urlCallBack: "https://x/y", commerceTrxId: "FF-1",
  });
  assertEquals(urlDeAvisoDeReembolso("https://x.test/functions/v1/"), "https://x.test/functions/v1/devolver-pagos");
});

// ── Pedir uno ───────────────────────────────────────────────────
Deno.test("el camino feliz: se pregunta por el pago, se inicia, se pide y se anota el token", async () => {
  const { base, llamadas } = baseFalsa({ iniciar_reembolso: iniOk });
  const { deps: d, creados } = deps();
  assertEquals(await pedirUno(base, d, pago()), "pedido");
  assertEquals(llamadas.map((l) => l.fn), ["iniciar_reembolso", "anotar_token_reembolso"]);
  assertEquals(creados.length, 1);
  assertEquals(creados[0].amount, 31500);
  assertEquals(creados[0].receiverEmail, "ana@correo.cl");
  assertEquals(creados[0].commerceTrxId, "FF-ORDEN-1");
  assertEquals(llamadas[1].args.p_referencia, "TOKENREEMBOLSO1234567890");
});

Deno.test("sin el correo de quien pagó no se pide nada: queda a mano", async () => {
  const { base, llamadas } = baseFalsa();
  const { deps: d, creados } = deps();
  assertEquals(await pedirUno(base, d, pago({ datos: {} })), "sin_correo");
  assertEquals(llamadas.length, 0);
  assertEquals(creados.length, 0);
});

Deno.test("si Flow no contesta por el pago original, se espera a la pasada siguiente", async () => {
  const { base, llamadas } = baseFalsa();
  const { deps: d, creados } = deps({ preguntarPago: () => Promise.resolve(null) });
  assertEquals(await pedirUno(base, d, pago()), "sin_respuesta");
  assertEquals(llamadas.length, 0);
  assertEquals(creados.length, 0);
});

Deno.test("NO se reembolsa un pago que Flow no da por pagado", async () => {
  for (const status of [1, 3, 4, undefined]) {
    const { base, llamadas } = baseFalsa();
    const { deps: d, creados } = deps({ preguntarPago: () => cobrado({ status }) });
    assertEquals(await pedirUno(base, d, pago()), "no_cobrado", String(status));
    assertEquals(llamadas.length, 0);
    assertEquals(creados.length, 0);
  }
});

Deno.test("NO se reembolsa si Flow cobró otro monto que el anotado (ni más ni menos)", async () => {
  for (const amount of [4000, 99999, "abc", undefined]) {
    const { base, llamadas } = baseFalsa();
    const { deps: d, creados } = deps({ preguntarPago: () => cobrado({ amount }) });
    assertEquals(await pedirUno(base, d, pago()), "monto_distinto", String(amount));
    assertEquals(llamadas.length, 0);
    assertEquals(creados.length, 0);
  }
});

Deno.test("el monto de Flow puede llegar como texto: se normaliza", async () => {
  const { base } = baseFalsa({ iniciar_reembolso: iniOk });
  const { deps: d } = deps({ preguntarPago: () => cobrado({ amount: "31500.00" }) });
  assertEquals(await pedirUno(base, d, pago()), "pedido");
});

Deno.test("si la base no deja iniciar (bandera apagada, ya hay uno, tope) no se le pide nada a Flow", async () => {
  for (const ini of [{ ok: false, reason: "apagadas" }, new Error("boom")]) {
    const { base } = baseFalsa({ iniciar_reembolso: ini });
    const { deps: d, creados } = deps();
    assertEquals(await pedirUno(base, d, pago()), "no_iniciado");
    assertEquals(creados.length, 0);
  }
});

Deno.test("un «no» claro de Flow marca el reembolso fallido, y se puede reintentar", async () => {
  const { base, llamadas } = baseFalsa({ iniciar_reembolso: iniOk });
  const { deps: d } = deps({ crear: () => Promise.resolve({ ok: false as const, definitivo: true }) });
  assertEquals(await pedirUno(base, d, pago()), "fallo");
  assertEquals(llamadas.map((l) => l.fn), ["iniciar_reembolso", "fallar_reembolso"]);
  assertEquals(llamadas[1].args.p_orden_reembolso, "RF-ABC");
});

Deno.test("si no se sabe si Flow lo creó, NO se marca fallido ni se reintenta (podría devolver dos veces)", async () => {
  const { base, llamadas } = baseFalsa({ iniciar_reembolso: iniOk });
  const { deps: d } = deps({ crear: () => Promise.resolve({ ok: false as const, definitivo: false }) });
  assertEquals(await pedirUno(base, d, pago()), "dudoso");
  assertEquals(llamadas.map((l) => l.fn), ["iniciar_reembolso"]);
});

Deno.test("si Flow lo creó y la base no lo pudo anotar, también queda como dudoso", async () => {
  const { base } = baseFalsa({ iniciar_reembolso: iniOk, anotar_token_reembolso: new Error("db") });
  const { deps: d } = deps();
  assertEquals(await pedirUno(base, d, pago()), "dudoso");
});

Deno.test("el monto que se le manda a Flow es el de la base, no el que traía el pago de la cola", async () => {
  const { base } = baseFalsa({ iniciar_reembolso: { ...iniOk, monto: 31500 } });
  const { deps: d, creados } = deps();
  await pedirUno(base, d, pago({ monto: 31500 }));
  assertEquals(creados[0].amount, 31500);
});

// ── El lote ─────────────────────────────────────────────────────
Deno.test("el lote cuenta cada desenlace y nunca pasa del tope", async () => {
  const { base } = baseFalsa({ iniciar_reembolso: iniOk });
  const { deps: d } = deps();
  const pagos = [pago(), pago({ datos: {} }), pago({ pago_id: "p3" })];
  const r = await pedirLote(base, d, pagos);
  assertEquals(r.revisados, 3);
  assertEquals(r.pedidos, 2);
  assertEquals(r.a_mano, 1);

  const muchos = Array.from({ length: 50 }, (_, i) => pago({ pago_id: `p${i}` }));
  const r2 = await pedirLote(base, d, muchos);
  assertEquals(r2.revisados, LOTE_DE_DEVOLUCIONES);
});

Deno.test("un error inesperado en un pago no tira el lote: queda como dudoso", async () => {
  const { base } = baseFalsa({ iniciar_reembolso: iniOk });
  let n = 0;
  const { deps: d } = deps({
    preguntarPago: () => {
      n++;
      if (n === 1) throw new Error("boom");
      return cobrado();
    },
  });
  const r = await pedirLote(base, d, [pago(), pago({ pago_id: "p2" })]);
  assertEquals(r.dudosos, 1);
  assertEquals(r.pedidos, 1);
});

// ── El seguimiento ──────────────────────────────────────────────
Deno.test("aceptado se resuelve como aceptado; rechazado como rechazado; created espera", async () => {
  for (const [status, esperado] of [["accepted", "aceptado"], ["rejected", "rechazado"], ["created", "esperar"], ["???", "esperar"]]) {
    const { base, llamadas } = baseFalsa({ resolver_reembolso: { ok: true } });
    const r = await seguirUno(base, () => Promise.resolve({ status }), "TOKENREEMBOLSO1234567890");
    assertEquals(r, esperado as any, String(status));
    assertEquals(llamadas[0].args.p_resultado, esperado);
  }
});

Deno.test("un token que no tiene forma de token ni siquiera se le pregunta a Flow", async () => {
  const { base, llamadas } = baseFalsa();
  let preguntas = 0;
  for (const t of ["", "x", "abc 123", "<script>", "a".repeat(200)]) {
    assertEquals(await seguirUno(base, () => { preguntas++; return Promise.resolve({ status: "accepted" }); }, t), "desconocido");
  }
  assertEquals(preguntas, 0);
  assertEquals(llamadas.length, 0);
});

Deno.test("si Flow dice que no conoce el token, es desconocido (no se reintenta)", async () => {
  const { base, llamadas } = baseFalsa();
  assertEquals(await seguirUno(base, () => Promise.resolve("desconocido" as const), "TOKENREEMBOLSO1234567890"), "desconocido");
  assertEquals(llamadas.length, 0);
});

Deno.test("si Flow no contesta, no se resuelve nada", async () => {
  const { base, llamadas } = baseFalsa();
  assertEquals(await seguirUno(base, () => Promise.resolve(null), "TOKENREEMBOLSO1234567890"), "sin_respuesta");
  assertEquals(llamadas.length, 0);
});

Deno.test("un reembolso que la base no conoce se dice desconocido (no es de nosotros)", async () => {
  const { base } = baseFalsa({ resolver_reembolso: { ok: false, reason: "Reembolso desconocido" } });
  assertEquals(await seguirUno(base, () => Promise.resolve({ status: "accepted" }), "TOKENREEMBOLSO1234567890"), "desconocido");
});

Deno.test("un error de la base se informa para que Flow reintente", async () => {
  const { base } = baseFalsa({ resolver_reembolso: new Error("db") });
  assertEquals(await seguirUno(base, () => Promise.resolve({ status: "accepted" }), "TOKENREEMBOLSO1234567890"), "error");
});

Deno.test("el seguimiento por lote cuenta y no se cae con un error", async () => {
  const { base } = baseFalsa({ resolver_reembolso: { ok: true } });
  let n = 0;
  const r = await seguirLote(
    base,
    () => { n++; if (n === 2) throw new Error("x"); return Promise.resolve({ status: "accepted" }); },
    ["TOKENREEMBOLSO1234567890", "TOKENREEMBOLSO1234567891", "TOKENREEMBOLSO1234567892"],
  );
  assertEquals(r.revisados, 3);
  assertEquals(r.aceptado, 2);
  assertEquals(r.error, 1);
});

Deno.test("ningún log trae el correo de quien pagó", async () => {
  const original = console.error;
  const lineas: string[] = [];
  console.error = (...a: unknown[]) => { lineas.push(a.join(" ")); };
  try {
    const { base } = baseFalsa({ iniciar_reembolso: iniOk });
    await pedirUno(base, deps({ preguntarPago: () => cobrado({ status: 3 }) }).deps, pago());
    await pedirUno(base, deps({ preguntarPago: () => cobrado({ amount: 1 }) }).deps, pago());
    await pedirUno(base, deps({ crear: () => Promise.resolve({ ok: false as const, definitivo: false }) }).deps, pago());
  } finally {
    console.error = original;
  }
  assert(lineas.length >= 3);
  assert(!lineas.some((l) => l.includes("@")), lineas.join(" | "));
});
