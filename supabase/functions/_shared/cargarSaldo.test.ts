// deno test supabase/functions/_shared/cargarSaldo.test.ts
import { assertEquals } from "https://deno.land/std@0.208.0/assert/mod.ts";
import { ASUNTO_DE_CARGA, ASUNTO_DE_PAGO_DE_RESERVA, MONTO_MAXIMO_DE_CORDURA, montoDeLaPeticion, peticionDeCarga,
  motivoDeCobroRechazado,
} from "./cargarSaldo.ts";

Deno.test("el monto: un entero positivo razonable pasa tal cual", () => {
  assertEquals(montoDeLaPeticion({ monto: 5000 }), 5000);
  assertEquals(montoDeLaPeticion({ monto: 1 }), 1);
  assertEquals(montoDeLaPeticion({ monto: MONTO_MAXIMO_DE_CORDURA }), MONTO_MAXIMO_DE_CORDURA);
});

Deno.test("el monto: lo que no es un entero positivo no se arregla, se rechaza", () => {
  for (const monto of ["5000", 5000.5, NaN, Infinity, -Infinity, -5000, 0, null, undefined, {}, [], true, 1e21, MONTO_MAXIMO_DE_CORDURA + 1]) {
    assertEquals(montoDeLaPeticion({ monto }), null, String(monto));
  }
});

Deno.test("el monto: un cuerpo raro no es un monto", () => {
  for (const cuerpo of [null, undefined, "5000", 5000, [], {}, { cantidad: 5000 }]) {
    assertEquals(montoDeLaPeticion(cuerpo), null, JSON.stringify(cuerpo));
  }
});

Deno.test("el asunto del comprobante cabe en lo que Flow acepta", () => {
  assertEquals(ASUNTO_DE_CARGA.length <= 80, true);
});

Deno.test("una carga común pide un monto; con reserva el monto lo calcula la base y el del cliente se ignora", () => {
  assertEquals(peticionDeCarga({ monto: 5000 }), { monto: 5000, reservaId: null });
  const id = "6acf6c28-d931-470d-bf8e-989aa79f74d3";
  assertEquals(peticionDeCarga({ reservaId: id }), { monto: null, reservaId: id });
  assertEquals(peticionDeCarga({ reservaId: id, monto: 99999 }), { monto: null, reservaId: id });
});

Deno.test("una petición rara se rechaza: reserva que no es un uuid, sin monto ni reserva, cuerpo vacío", () => {
  for (const c of [null, undefined, "x", 5, [], {}, { monto: "5000" }, { reservaId: "no-es-uuid" }, { reservaId: 5 }, { reservaId: "6acf6c28-d931-470d-bf8e-989aa79f74d3'; drop table x;--" }]) {
    assertEquals(peticionDeCarga(c), null, JSON.stringify(c));
  }
  assertEquals(peticionDeCarga({ reservaId: null, monto: 5000 }), { monto: 5000, reservaId: null });
});

Deno.test("el asunto para pagar una reserva también cabe en lo que Flow acepta", () => {
  assertEquals(ASUNTO_DE_PAGO_DE_RESERVA.length <= 80, true);
});

Deno.test("la urlReturn de una carga lleva el pago, y la reserva si la había", async () => {
  const { urlDeRetornoDeCarga } = await import("./cargarSaldo.ts");
  const base = "https://x.supabase.co/functions/v1";
  const pago = "6acf6c28-d931-470d-bf8e-989aa79f74d3";
  const reserva = "0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";
  assertEquals(urlDeRetornoDeCarga(base, pago), `${base}/flow-retorno?pago=${pago}`);
  assertEquals(urlDeRetornoDeCarga(base, pago, reserva), `${base}/flow-retorno?pago=${pago}&reserva=${reserva}`);
  // Lo que no es un UUID no viaja: se vuelve al retorno de siempre.
  assertEquals(urlDeRetornoDeCarga(base, "1; drop"), `${base}/flow-retorno`);
  assertEquals(urlDeRetornoDeCarga(base, null, reserva), `${base}/flow-retorno`);
  assertEquals(urlDeRetornoDeCarga(base, pago, "nada"), `${base}/flow-retorno?pago=${pago}`);
});

Deno.test("flow-retorno devuelve al cobro, siempre dentro del dominio de la app", async () => {
  const { destinoDeRetorno } = await import("./cargarSaldo.ts");
  const app = "https://www.futfinder.cl/saldo";
  const fn = "https://x.supabase.co/functions/v1/flow-retorno";
  const pago = "6acf6c28-d931-470d-bf8e-989aa79f74d3";
  const reserva = "0b5c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";
  assertEquals(destinoDeRetorno(`${fn}?pago=${pago}`, app), `https://www.futfinder.cl/saldo/cargar?pagoId=${pago}`);
  assertEquals(
    destinoDeRetorno(`${fn}?pago=${pago}&reserva=${reserva}`, app),
    `https://www.futfinder.cl/saldo/cargar?pagoId=${pago}&reservaId=${reserva}`,
  );
  // Sin pago, o con basura, al destino de siempre.
  assertEquals(destinoDeRetorno(fn, app), app);
  assertEquals(destinoDeRetorno(`${fn}?pago=https://malo.example`, app), app);
  assertEquals(destinoDeRetorno(`${fn}?pago=${pago}&reserva=https://malo.example`, app), `https://www.futfinder.cl/saldo/cargar?pagoId=${pago}`);
  // Con un retorno de esquema propio no se inventa un dominio web.
  assertEquals(destinoDeRetorno(`${fn}?pago=${pago}`, "futfinder://saldo"), "futfinder://saldo");
  assertEquals(destinoDeRetorno("no es url", app), app);
});

Deno.test("si Flow no reconoce el correo (1620), se le dice a la persona qué cambiar", () => {
  assertEquals(motivoDeCobroRechazado(1620).includes("correo de tu cuenta"), true);
  assertEquals(motivoDeCobroRechazado("1620"), motivoDeCobroRechazado(1620));
  // Cualquier otro código va con el texto general, sin detalles del comercio.
  assertEquals(motivoDeCobroRechazado(108), "El proveedor de pago rechazó la operación.");
  assertEquals(motivoDeCobroRechazado(undefined), "El proveedor de pago rechazó la operación.");
});
