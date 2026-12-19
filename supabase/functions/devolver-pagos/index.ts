// supabase/functions/devolver-pagos/index.ts
//
// DEVUELVE A LA TARJETA LOS PAGOS QUE QUEDARON `reversar` (migración 221). Tiene
// DOS entradas, y las dos son de servidor a servidor:
//
//   1. LA PASADA. La llama `pg_cron` cada 15 minutos (`llamar_devolver_pagos()`)
//      con el secreto `x-devolver-secreto`. Pide a Flow el reembolso de los
//      pagos que la base dice que se pueden (`devoluciones_por_solicitar`, que
//      devuelve vacío con la bandera `devoluciones_automaticas` apagada) y
//      sigue los que ya están pedidos (`reembolsos_por_revisar`).
//   2. EL AVISO DE FLOW. Cuando la persona acepta o rechaza el reembolso, Flow
//      hace un POST con el `token` (`urlCallBack`). Acá no se le cree: se le
//      pregunta a Flow con `refund/getStatus`, firmado con la Secret Key, y
//      sólo eso decide. Es el mismo patrón de `flow-confirmacion`.
//
// Se despliega SIN verificación de JWT (ninguna de las dos entradas tiene sesión
// de usuario). La pasada la protege el secreto; el aviso, que cualquiera puede
// falsificar, no necesita protección de entrada: sin la Secret Key nadie puede
// hacer que Flow conteste «aceptado». Lleva además el tope por IP de
// `limite_aviso_de_pago`.
//
// LO QUE NUNCA HACE: dar por devuelto algo que Flow no dice aceptado, ni
// reembolsar un pago que Flow no da por pagado por el mismo monto. Ver
// `_shared/devolverPagos.ts`.
//
// SIN CREDENCIALES DE FLOW contesta 200 sin hacer nada.

// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";
import { firmados, leerConfig, tokenConForma } from "../_shared/flowLogic.ts";
import { secretoValido } from "../_shared/conciliarPagos.ts";
import {
  type CrearReembolso,
  LOTE_DE_DEVOLUCIONES,
  pedirLote,
  seguirLote,
  seguirUno,
  urlDeAvisoDeReembolso,
} from "../_shared/devolverPagos.ts";

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "solo POST" }, 405);

  const config = leerConfig((k) => Deno.env.get(k));
  if (!config) return json({ configurada: false });

  const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Sólo código y mensaje en los logs: la respuesta completa trae el correo de quien paga.
  const preguntarPago = async (token: string) => {
    try {
      const params = await firmados({ token }, config);
      const resp = await fetch(`${config.apiBase}/payment/getStatus?${params.toString()}`);
      const estado = await resp.json().catch(() => null);
      if (!resp.ok || !estado?.commerceOrder) {
        console.error("[devolver] payment/getStatus", resp.status, estado?.code ?? "", estado?.message ?? "");
        return null;
      }
      return estado as Record<string, unknown>;
    } catch (_e) {
      console.error("[devolver] payment/getStatus no respondió");
      return null;
    }
  };

  const preguntarReembolso = async (token: string) => {
    try {
      const params = await firmados({ token }, config);
      const resp = await fetch(`${config.apiBase}/refund/getStatus?${params.toString()}`);
      const estado = await resp.json().catch(() => null);
      // Flow no conoce ese token: no es un aviso suyo (igual que en flow-confirmacion).
      if (resp.status === 400) return "desconocido" as const;
      if (!resp.ok || !estado?.status) {
        console.error("[devolver] refund/getStatus", resp.status, estado?.code ?? "", estado?.message ?? "");
        return null;
      }
      return estado as Record<string, unknown>;
    } catch (_e) {
      console.error("[devolver] refund/getStatus no respondió");
      return null;
    }
  };

  const crearReembolso: CrearReembolso = async (params) => {
    try {
      const cuerpo = await firmados(params, config);
      const resp = await fetch(`${config.apiBase}/refund/create`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: cuerpo,
      });
      const creado = await resp.json().catch(() => null);
      if (resp.ok && typeof creado?.token === "string" && tokenConForma(creado.token)) {
        return { ok: true, token: creado.token, datos: creado };
      }
      console.error("[devolver] refund/create", resp.status, creado?.code ?? "", creado?.message ?? "");
      // Un 4xx con cuerpo de Flow es un «no» claro; lo demás (5xx, cuerpo roto)
      // no dice si lo creó.
      return { ok: false, definitivo: resp.status >= 400 && resp.status < 500 && creado?.code !== undefined };
    } catch (_e) {
      console.error("[devolver] refund/create no respondió");
      return { ok: false, definitivo: false };
    }
  };

  // ── Entrada 1: la pasada del cron ──────────────────────────────
  const secreto = req.headers.get("x-devolver-secreto");
  if (secreto !== null) {
    if (!secretoValido(secreto, Deno.env.get("DEVOLVER_PAGOS_SECRETO"))) return json({ error: "no autorizado" }, 401);

    if (!config.functionsBase) {
      console.error("[devolver] sin SUPABASE_URL ni FUNCTIONS_BASE_URL: Flow no sabría a dónde avisar");
      return json({ error: "falta la URL de aviso" }, 500);
    }

    const base = { rpc: (fn: string, args: Record<string, unknown>) => supa.rpc(fn, args) as any };

    const { data: porPedir, error: errPedir } = await supa.rpc("devoluciones_por_solicitar", { p_limite: LOTE_DE_DEVOLUCIONES });
    if (errPedir) {
      console.error("[devolver] no se pudo leer la cola:", (errPedir as any).code);
      return json({ error: "no se pudo leer la cola" }, 500);
    }
    const pedidos = await pedirLote(
      base,
      { preguntarPago, crearReembolso, urlCallBack: urlDeAvisoDeReembolso(config.functionsBase) },
      Array.isArray(porPedir) ? porPedir : [],
    );

    const { data: porRevisar } = await supa.rpc("reembolsos_por_revisar", { p_limite: 20 });
    const seguimiento = await seguirLote(
      base,
      preguntarReembolso,
      (Array.isArray(porRevisar) ? porRevisar : []).map((r: any) => String(r.referencia_externa)),
    );

    return json({ pedidos, seguimiento });
  }

  // ── Entrada 2: el aviso de Flow ────────────────────────────────
  let token = "";
  try {
    const tipo = req.headers.get("content-type") || "";
    if (tipo.includes("json")) token = String((await req.json())?.token || "");
    else token = String((await req.formData()).get("token") || "");
  } catch {
    token = "";
  }
  if (!tokenConForma(token)) return json({ error: "token inválido" }, 400);

  // Tope por IP, antes de gastar una llamada firmada a Flow.
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sin-ip";
  const { data: permitido, error: errLimite } = await supa.rpc("limite_aviso_de_pago", { p_ip: ip });
  if (errLimite) console.error("[devolver] limite_aviso_de_pago no respondió");
  else if (permitido === false) return json({ error: "demasiados avisos" }, 429);

  const base = { rpc: (fn: string, args: Record<string, unknown>) => supa.rpc(fn, args) as any };
  const r = await seguirUno(base, preguntarReembolso, token);
  if (r === "desconocido") return json({ error: "token desconocido" }, 400);
  // Flow reintenta si recibe un error: 500 sólo si vale la pena que insista.
  if (r === "sin_respuesta" || r === "error") return json({ error: "no se pudo resolver" }, 500);
  return json({ ok: true, resultado: r });
});
