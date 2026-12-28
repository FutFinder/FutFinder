// supabase/functions/cargar-saldo/index.ts
//
// La llama la app cuando alguien toca «cargar saldo». Devuelve la URL de Flow
// a la que hay que mandarlo. Es hermana de `pagar-reserva` y sigue sus
// mismas reglas; lo que cambia es que acá no hay reserva: el cobro se
// acredita al saldo, y eso lo hace `confirmar_pago` (migración 219) cuando
// Flow avisa. Esta función NUNCA acredita nada.
//
// LO QUE ESTA FUNCIÓN NO DECIDE. El monto lo valida la base
// (`iniciar_carga_saldo`): mínimo, máximo, tope de saldo y tope del día. Acá
// sólo se rechaza lo que ni siquiera es un monto (`montoDeLaPeticion`). El
// cobro se crea en Flow con el monto que devuelve la base, no con el que
// llegó, y la sesión que se usa es la de la persona: la base sabe quién es.
//
// EL AVISO Y LA CONFIRMACIÓN SON LOS DE SIEMPRE. `flow-confirmacion` y
// `conciliar-pagos` ya resuelven cualquier pago de la tabla `pagos`; cuando
// el pago no tiene reserva, `confirmar_pago` acredita el saldo. No hay una
// segunda ruta que pueda equivocarse.
//
// SECRETS: los mismos de `pagar-reserva` (FLOW_API_KEY, FLOW_SECRET_KEY,
// FLOW_AMBIENTE obligatorio, FUNCTIONS_BASE_URL opcional).

// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";
import {
  accionSegunEstado,
  firmados,
  type FlowConfig,
  leerConfig,
  queHacerConPendiente,
  urlDePago,
} from "../_shared/flowLogic.ts";
import { registrarCobro } from "../_shared/flowPagos.ts";
import { estaEnPausa, referenciaAnotada } from "../_shared/pagarReserva.ts";
import {
  ASUNTO_DE_CARGA, ASUNTO_DE_PAGO_DE_RESERVA, MOTIVO_PAUSA_DE_CARGA, peticionDeCarga, urlDeRetornoDeCarga,
  motivoDeCobroRechazado,
} from "../_shared/cargarSaldo.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Igual que en `pagar-reserva`: el tiempo que tarda alguien en buscar la tarjeta.
const MINUTOS_DE_PAGO = 15;

/** Lo que Flow dice hoy de un token, o `null` si no se le pudo preguntar. */
async function estadoEnFlow(token: string, config: FlowConfig): Promise<any | null> {
  try {
    const params = await firmados({ token }, config);
    const resp = await fetch(`${config.apiBase}/payment/getStatus?${params.toString()}`);
    const estado = await resp.json().catch(() => null);
    if (!resp.ok || !estado?.commerceOrder) {
      console.error("[flow] getStatus", resp.status, estado?.code ?? "", estado?.message ?? "");
      return null;
    }
    return estado;
  } catch (_e) {
    console.error("[flow] getStatus no respondió");
    return null;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, reason: "Método no permitido" }, 405);

  const config = leerConfig((k) => Deno.env.get(k));
  if (!config) {
    return json({ ok: false, configurada: false, reason: "La pasarela de pago todavía no está conectada." });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const comoServicio = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  if (estaEnPausa(await comoServicio.rpc("pagos_en_pausa"))) {
    return json({ ok: false, configurada: true, pausada: true, reason: MOTIVO_PAUSA_DE_CARGA });
  }
  if (!config.functionsBase) {
    console.error("[flow] sin SUPABASE_URL ni FUNCTIONS_BASE_URL: Flow no sabría a dónde avisar");
    return json({ ok: false, reason: "Falta configurar la URL de retorno." }, 500);
  }

  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ ok: false, reason: "No autenticado" }, 401);

  let cuerpo: unknown = null;
  try {
    cuerpo = await req.json();
  } catch {
    return json({ ok: false, reason: "Cuerpo inválido" }, 400);
  }
  const peticion = peticionDeCarga(cuerpo);
  if (peticion === null) return json({ ok: false, reason: "El monto no es válido." }, 400);

  // Con la sesión de la persona: la base sabe quién es y aplica sus límites.
  const comoJugador = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: usuario } = await comoJugador.auth.getUser();
  const email = usuario?.user?.email;
  if (!email) return json({ ok: false, reason: "No autenticado" }, 401);

  // Con reserva, el monto lo calcula la base (lo que falta): el cliente no lo decide.
  const iniciar = () => comoJugador.rpc("iniciar_carga_saldo", { p_monto: peticion.monto, p_para_reserva: peticion.reservaId });

  // ── 1. La base valida los límites y crea (o reusa) el pago pendiente ──
  let { data: inicio, error: errInicio } = await iniciar();
  if (errInicio) {
    if (errInicio.code === "55000") {
      return json({ ok: false, configurada: true, pausada: true, reason: MOTIVO_PAUSA_DE_CARGA });
    }
    console.error("[flow] iniciar_carga_saldo:", errInicio.code);
    return json({ ok: false, reason: "No se pudo iniciar la carga." }, 500);
  }
  if (!inicio?.ok) {
    return json({
      ok: false,
      reason: inicio?.reason || "No se pudo iniciar la carga.",
      codigo: inicio?.codigo ?? null,
      puedeCargarHasta: inicio?.puede_cargar_hasta ?? null,
    });
  }

  // ── 1b. Si reusa un pendiente, ¿qué pasó con él en Flow? ───────
  if (inicio.reusado) {
    const { data: previo } = await comoServicio
      .from("pagos")
      .select("orden_comercio, referencia_externa, datos")
      .eq("id", inicio.pago_id)
      .maybeSingle();
    const tokenPrevio: string | null = previo?.referencia_externa ?? null;

    let estadoPrevio: any = null;
    if (tokenPrevio) {
      estadoPrevio = await estadoEnFlow(tokenPrevio, config);
      // Sin saber qué pasó con el cobro anterior NO se arma otro: podría
      // estar pagado.
      if (!estadoPrevio) {
        return json({ ok: false, reason: "No pudimos revisar tu intento anterior. Inténtalo de nuevo en un momento." }, 502);
      }
    }

    const decision = queHacerConPendiente({
      status: estadoPrevio ? Number(estadoPrevio.status) : null,
      montoEnFlow: (previo?.datos as any)?.montoFlow,
      montoAhora: inicio.monto,
      url: (previo?.datos as any)?.url,
      cambio: inicio.cambio === true,
    });

    if (decision === "confirmar") {
      const r = await registrarCobro({
        leerPago: (o) => comoServicio.from("pagos").select("id, monto, estado").eq("orden_comercio", o).maybeSingle() as any,
        rpc: (fn, args) => comoServicio.rpc(fn, args) as any,
      }, { orden: inicio.orden_comercio, token: tokenPrevio!, estado: estadoPrevio });
      if (r.http !== 200) return json({ ok: false, reason: "No se pudo registrar tu pago. Inténtalo de nuevo." }, 500);
      return json({ ok: true, yaPagado: true, pagoId: inicio.pago_id, ambiente: config.ambiente });
    }

    if (decision === "mismo_enlace") {
      return json({
        ok: true,
        pagoId: inicio.pago_id,
        ordenComercio: inicio.orden_comercio,
        monto: inicio.monto,
        ambiente: config.ambiente,
        url: urlDePago((previo!.datos as any).url, tokenPrevio!),
      });
    }

    // cerrar_y_crear: el pendiente se cierra y se pide uno nuevo.
    const accion = estadoPrevio ? accionSegunEstado(Number(estadoPrevio.status)) : "expirar";
    const { error: errCerrar } = await comoServicio.rpc("rechazar_pago", {
      p_orden_comercio: inicio.orden_comercio,
      p_estado: accion === "rechazar" ? "fallido" : "expirado",
      p_datos: estadoPrevio ?? previo?.datos ?? null,
    });
    if (errCerrar) {
      console.error("[flow] rechazar_pago del pendiente:", errCerrar.code);
      return json({ ok: false, reason: "No se pudo iniciar la carga." }, 500);
    }
    ({ data: inicio, error: errInicio } = await iniciar());
    if (errInicio || !inicio?.ok || inicio.reusado) {
      console.error("[flow] iniciar_carga_saldo tras cerrar el pendiente:", errInicio?.code ?? inicio?.reason);
      return json({ ok: false, reason: inicio?.reason || "No se pudo iniciar la carga." }, errInicio ? 500 : 200);
    }
  }

  const { orden_comercio: orden, monto, pago_id: pagoId } = inicio;

  // ── 2. Crear la transacción en Flow, con el monto de la BASE ───
  const cuerpoFlow = await firmados({
    commerceOrder: orden,
    subject: peticion.reservaId ? ASUNTO_DE_PAGO_DE_RESERVA : ASUNTO_DE_CARGA,
    currency: "CLP",
    amount: monto,
    email,
    urlConfirmation: `${config.functionsBase}/flow-confirmacion`,
    // Con el pago (y la reserva) para que `flow-retorno` devuelva a este
    // cobro y no a «Mi saldo» a secas (auditoría 2026-12-20, D8).
    urlReturn: urlDeRetornoDeCarga(config.functionsBase, pagoId, peticion.reservaId),
    timeout: MINUTOS_DE_PAGO * 60,
  }, config);

  let creado: any;
  try {
    const resp = await fetch(`${config.apiBase}/payment/create`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: cuerpoFlow,
    });
    creado = await resp.json();
    if (!resp.ok || !creado?.url || !creado?.token) {
      // El mensaje de Flow va al log, no a la persona: puede traer detalles
      // de la cuenta de comercio.
      console.error("[flow] payment/create", resp.status, creado?.code ?? "", creado?.message ?? "");
      return json({ ok: false, reason: motivoDeCobroRechazado(creado?.code) }, 502);
    }
  } catch (e) {
    console.error("[flow] payment/create no respondió:", e instanceof Error ? e.name : "error");
    return json({ ok: false, reason: "No pudimos contactar al proveedor de pago." }, 502);
  }

  // ── 3. Anotar el token para poder cruzar el aviso ──────────────
  // DESPUÉS de crear y antes de devolver: si esto falla, la persona no se va
  // a Flow, porque un pago que no vamos a poder reconocer es peor que uno que
  // no empezó.
  const anotada = referenciaAnotada(await comoServicio.rpc("anotar_referencia_pago", {
    p_orden_comercio: orden,
    p_referencia: creado.token,
    p_datos: { flowOrder: creado.flowOrder ?? null, ambiente: config.ambiente, url: creado.url, montoFlow: monto },
  }));
  if (!anotada.ok) {
    console.error("[flow] anotar_referencia_pago:", anotada.motivo, "orden:", orden);
    return json({ ok: false, reason: "No se pudo registrar la carga. No se te cobró nada." }, 500);
  }

  return json({
    ok: true,
    pagoId,
    ordenComercio: orden,
    monto,
    ambiente: config.ambiente,
    url: urlDePago(creado.url, creado.token),
  });
});
