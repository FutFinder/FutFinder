// Corre una Edge Function de verdad (`cargar-saldo` o `flow-confirmacion`) con
// Deno, pero con un Flow de mentira: intercepta `fetch` a la API de Flow.
//
//   · `payment/create`: anota la orden en el archivo de estado y devuelve
//     `{ url, token, flowOrder }`.
//   · `payment/getStatus`: contesta lo que diga el archivo para ese token
//     (`status` 1 pendiente, 2 pagada…), que `probar.mjs` va cambiando.
//
// Dos procesos (la función que cobra y la que recibe el aviso) comparten el
// mismo archivo. Todo lo demás —la base, la lógica— es lo real. Lo lanza
// `probar.mjs`; no se usa en producción.
//
// Uso: deno run … flow-simulado.ts <ruta de index.ts> <puerto>

const [ruta, puerto] = Deno.args;
const archivo = Deno.env.get("ESTADO_FLOW")!;
const fetchReal = globalThis.fetch;

type Estado = Record<string, { commerceOrder: string; amount: number; status: number; flowOrder: number }>;
const leer = (): Estado => {
  try { return JSON.parse(Deno.readTextFileSync(archivo)); } catch { return {}; }
};
const guardar = (e: Estado) => Deno.writeTextFileSync(archivo, JSON.stringify(e));

globalThis.fetch = async (entrada: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
  if (!url.hostname.endsWith("flow.cl")) return fetchReal(entrada as any, init);

  const responder = (cuerpo: unknown, status = 200) =>
    new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

  if (url.pathname.endsWith("/payment/create")) {
    const p = new URLSearchParams(String(init?.body ?? ""));
    if (!p.get("s") || !p.get("apiKey")) return responder({ code: 108, message: "sin firma" }, 401);
    const estado = leer();
    const flowOrder = 1000 + Object.keys(estado).length;
    const token = ("TK" + crypto.randomUUID().replaceAll("-", "")).slice(0, 40).toUpperCase();
    estado[token] = { commerceOrder: p.get("commerceOrder")!, amount: Number(p.get("amount")), status: 1, flowOrder };
    guardar(estado);
    return responder({ url: "https://sandbox.flow.cl/app/web/pay.php", token, flowOrder });
  }

  if (url.pathname.endsWith("/payment/getStatus")) {
    if (!url.searchParams.get("s") || !url.searchParams.get("apiKey")) return responder({ code: 108, message: "sin firma" }, 401);
    const r = leer()[url.searchParams.get("token") || ""];
    if (!r) return responder({ code: 105, message: "token desconocido" }, 400);
    return responder(r);
  }
  return responder({ code: 1, message: "no simulado" }, 404);
};

const serveReal = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: any) =>
  serveReal({ port: Number(puerto), hostname: "127.0.0.1", onListen: () => console.log("LISTO " + puerto) }, handler);

await import(ruta);
