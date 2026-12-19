// supabase/functions/pagar-reserva/index.ts
//
// DESDE LA MIGRACIÓN 222 ESTA FUNCIÓN YA NO COBRA. Sólo contesta el estado de la
// pasarela, que la app consulta antes de dejar apretar «Pagar con tarjeta».
//
// Todo pago pasa por el saldo: la tarjeta carga lo que falta y la reserva se
// paga desde el saldo, en un solo paso. Eso lo hace `cargar-saldo` (con
// `reservaId`) y lo acredita `confirmar_pago` cuando Flow avisa. El cobro directo
// de una reserva que había acá (crear la transacción, reusar el pendiente,
// anotar el token) se retiró; sigue en el historial de git.
//
// SECRETS: FLOW_API_KEY, FLOW_SECRET_KEY y FLOW_AMBIENTE (obligatorio) deciden
// si la pasarela está «conectada» (ver `leerConfig` en `_shared/flowLogic.ts`).
// La pausa de cobros (migración 179) se lee con `pagos_en_pausa`.

// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.0";
import { leerConfig } from "../_shared/flowLogic.ts";
import { estaEnPausa } from "../_shared/pagarReserva.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const config = leerConfig((k) => Deno.env.get(k));

  const comoServicio = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  // Sin pasarela conectada no hay nada que pausar: ni se pregunta.
  const pausada = config ? estaEnPausa(await comoServicio.rpc("pagos_en_pausa")) : false;

  const url = new URL(req.url);
  if (req.method === "GET" || url.searchParams.get("accion") === "estado") {
    return json({
      ok: true,
      configurada: !!config,
      ambiente: config?.ambiente ?? null,
      pausada,
    });
  }

  return json({
    ok: false,
    configurada: !!config,
    reason: "El pago directo con tarjeta ya no está disponible: las reservas se pagan con tu saldo FutFinder.",
  });
});
