-- =============================================================
-- FutFinder migration 256: el contacto se entrega sólo en confirmadas
-- =============================================================
-- Auditoría profunda #130. Una reserva «armando», sin un peso pagado, ya le
-- daba nombre y teléfono al recinto, y las pantallas prometían lo contrario.
-- Lo usan la agenda, el calendario, el detalle y la RLS de `reserva_contacto`.
-- Quien reservó sigue viendo el suyo. Idempotente.
-- =============================================================

CREATE OR REPLACE FUNCTION public.contacto_visible(p_reserva_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select exists (
        select 1
          from public.reservas r
         where r.id = p_reserva_id
           and r.estado = 'confirmada'
           and now() < public.fin_de_reserva(r.fecha, r.hora_inicio, r.hora_fin)
                       + interval '12 hours'
    );
$function$;
