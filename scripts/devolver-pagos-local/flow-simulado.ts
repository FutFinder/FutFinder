// Corre la Edge Function `devolver-pagos` de verdad, con Deno, pero con un Flow
// de mentira que intercepta `fetch` a la API de Flow:
//
//   · `payment/getStatus`: contesta lo que diga el archivo de estado para ese token.
//   · `refund/create`: anota el pedido (para que `probar.mjs` lo revise) y devuelve un token.
//   · `refund/getStatus`: contesta el estado que `probar.mjs` fijó para ese token.
//
// Todo lo demás —la base, la lógica— es lo real. Lo lanza `probar.mjs`.
// Uso: deno run … flow-simulado.ts <ruta de index.ts> <puerto>

const [ruta, puerto] = Deno.args;
const archivo = Deno.env.get("ESTADO_FLOW")!;
const fetchReal = globalThis.fetch;

type Estado = {
  pagos: Record<string, { commerceOrder: string; amount: number; status: number; payer: string }>;
  reembolsos: Record<string, { status: string; pedido: Record<string, string> }>;
  creados: Record<string, string>[];
  falla: string | null;
};
const leer = (): Estado => {
  try { return JSON.parse(Deno.readTextFileSync(archivo)); } catch { return { pagos: {}, reembolsos: {}, creados: [], falla: null }; }
};
const guardar = (e: Estado) => Deno.writeTextFileSync(archivo, JSON.stringify(e));

globalThis.fetch = async (entrada: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
  if (!url.hostname.endsWith("flow.cl")) return fetchReal(entrada as any, init);
  const responder = (cuerpo: unknown, status = 200) =>
    new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

  if (url.pathname.endsWith("/payment/getStatus")) {
    if (!url.searchParams.get("s") || !url.searchParams.get("apiKey")) return responder({ code: 108, message: "sin firma" }, 401);
    const p = leer().pagos[url.searchParams.get("token") || ""];
    return p ? responder(p) : responder({ code: 105, message: "token desconocido" }, 400);
  }
  if (url.pathname.endsWith("/refund/create")) {
    const e = leer();
    if (e.falla === "red") throw new TypeError("sin red (simulado)");
    if (e.falla === "rechaza") return responder({ code: 1620, message: "rechazado (simulado)" }, 400);
    const p = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    if (!p.s || !p.apiKey) return responder({ code: 108, message: "sin firma" }, 401);
    const token = ("RF" + crypto.randomUUID().replaceAll("-", "")).slice(0, 40).toUpperCase();
    e.reembolsos[token] = { status: "created", pedido: p };
    e.creados.push(p);
    guardar(e);
    return responder({ token, flowRefundOrder: String(1000 + e.creados.length), date: "2026-12-19 12:00:00", status: "created", amount: p.amount, fee: "240.00" });
  }
  if (url.pathname.endsWith("/refund/getStatus")) {
    if (!url.searchParams.get("s") || !url.searchParams.get("apiKey")) return responder({ code: 108, message: "sin firma" }, 401);
    const r = leer().reembolsos[url.searchParams.get("token") || ""];
    return r ? responder({ token: url.searchParams.get("token"), status: r.status, amount: r.pedido.amount, fee: "240.00" }) : responder({ code: 105, message: "token desconocido" }, 400);
  }
  return responder({ code: 1, message: "no simulado" }, 404);
};

const serveReal = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (handler: any) =>
  serveReal({ port: Number(puerto), hostname: "127.0.0.1", onListen: () => console.log("LISTO " + puerto) }, handler);

await import(ruta);
