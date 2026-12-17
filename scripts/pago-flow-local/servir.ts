// Sirve una Edge Function real en un puerto: servir.ts <ruta index.ts> <puerto>
// Lo usa probar.mjs; no se usa en producción.
const [ruta, puerto] = Deno.args;
const real = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: any) =>
  real({ port: Number(puerto), hostname: "127.0.0.1", onListen: () => console.log("LISTO " + puerto) }, h);
await import(ruta);
