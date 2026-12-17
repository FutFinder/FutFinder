// deno test supabase/functions/_shared/cargarSaldo.test.ts
import { assertEquals } from "https://deno.land/std@0.208.0/assert/mod.ts";
import { ASUNTO_DE_CARGA, MONTO_MAXIMO_DE_CORDURA, montoDeLaPeticion } from "./cargarSaldo.ts";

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
