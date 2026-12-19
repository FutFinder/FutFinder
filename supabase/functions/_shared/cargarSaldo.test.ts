// deno test supabase/functions/_shared/cargarSaldo.test.ts
import { assertEquals } from "https://deno.land/std@0.208.0/assert/mod.ts";
import { ASUNTO_DE_CARGA, ASUNTO_DE_PAGO_DE_RESERVA, MONTO_MAXIMO_DE_CORDURA, montoDeLaPeticion, peticionDeCarga } from "./cargarSaldo.ts";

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
