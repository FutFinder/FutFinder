-- =============================================================
-- 227. NO SE PISA UN COBRO QUE FLOW YA CONOCE, Y NO HAY CANCHAS GRATIS
--      (segunda inspección, 2026-12-20: R1 y R9)
--
-- R1. `iniciar_carga_saldo` (222) cambiaba `pagos.monto` del pendiente ANTES
--     de preguntar a Flow. Pagar $10.000, que el aviso se atrase y volver a
--     pedir $20.000 dejaba un pago real en «reversar»: saldo sin acreditar y
--     devolución a mano.
--     SE APLICA JUNTO con el despliegue de `cargar-saldo` (lee `cambio`). Sin
--     ese despliegue, pedir otro monto reutiliza el enlace anterior.
-- R9. El precio base de una cancha aceptaba $0: cargo y total quedaban en 0 y
--     la reserva se confirmaba gratis. `not valid`: no revisa lo ya guardado.
--
-- Idempotente.
-- =============================================================

CREATE OR REPLACE FUNCTION public.iniciar_carga_saldo(p_monto integer DEFAULT NULL::integer, p_para_reserva uuid DEFAULT NULL::uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := auth.uid();
  v_lim json := public.limites_de_carga();
  v_cupo json;
  v_pago public.pagos;
  v_orden text;
  v_reserva public.reservas;
  v_saldo integer;
  v_monto integer;
begin
  if v_me is null then
    return json_build_object('ok', false, 'reason', 'No autenticado');
  end if;

  if p_para_reserva is not null then
    -- La carga es para pagar ESTA reserva: el monto lo calcula la base.
    select * into v_reserva from public.reservas where id = p_para_reserva;
    if v_reserva.id is null then
      return json_build_object('ok', false, 'reason', 'Esa reserva no existe');
    end if;
    if v_reserva.organizador_id <> v_me then
      return json_build_object('ok', false, 'reason', 'Solo quien organiza paga esta reserva');
    end if;
    if v_reserva.estado = 'confirmada' then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya está pagada');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya no se puede pagar');
    end if;
    if v_reserva.modalidad <> 'completa' or v_reserva.medio_pago <> 'balance' or v_reserva.total_jugador is null then
      return json_build_object('ok', false, 'reason', 'Esta reserva no se paga completa con saldo');
    end if;
    if public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) <= now() then
      return json_build_object('ok', false, 'reason', 'Esa hora ya pasó');
    end if;
    if exists (
      select 1 from public.reservas r
       where r.cancha_id = v_reserva.cancha_id and r.fecha = v_reserva.fecha
         and r.hora_inicio = v_reserva.hora_inicio and r.estado = 'confirmada' and r.id <> v_reserva.id
    ) then
      return json_build_object('ok', false, 'reason', 'Otro grupo tomó ese horario');
    end if;

    perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
    select coalesce(sum(monto), 0)::integer into v_saldo
      from public.balance_movimientos where user_id = v_me;
    if v_saldo >= v_reserva.total_jugador then
      return json_build_object('ok', false, 'reason', 'Tu saldo ya alcanza para esta reserva: págala con tu saldo',
                               'codigo', 'saldo_alcanza');
    end if;
    v_monto := greatest(v_reserva.total_jugador - v_saldo, (v_lim->>'minimo')::int);
  else
    if p_monto is null or p_monto < 1 then
      return json_build_object('ok', false, 'reason', 'Monto inválido');
    end if;
    v_monto := p_monto;
    perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
  end if;

  if v_monto < (v_lim->>'minimo')::int then
    return json_build_object('ok', false, 'reason',
      'La carga mínima es ' || public.monto_clp_texto((v_lim->>'minimo')::int));
  end if;
  if v_monto > (v_lim->>'maximo')::int then
    return json_build_object('ok', false, 'reason',
      case when p_para_reserva is not null
        then 'Para esta reserva hay que cargar ' || public.monto_clp_texto(v_monto)
             || ' y el máximo por carga es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
             || '. Carga una parte primero desde tu saldo.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
      end);
  end if;

  v_cupo := public.cupo_de_carga(v_me);
  if v_monto > (v_cupo->>'puede_cargar_hasta')::int then
    return json_build_object('ok', false, 'reason',
      case v_cupo->>'limita'
        when 'saldo' then 'Tu saldo no puede pasar de ' || public.monto_clp_texto((v_cupo->>'saldo_maximo')::int)
                          || '. Puedes cargar hasta ' || public.monto_clp_texto((v_cupo->>'puede_cargar_hasta')::int) || ' ahora.'
        when 'intentos' then 'Hubo varios pagos rechazados hoy. Por seguridad, no se pueden hacer más cargas hasta mañana.'
        when 'dia' then 'Llegaste al límite de carga de hoy (' || public.monto_clp_texto((v_cupo->>'tope_diario')::int)
                        || '). Inténtalo mañana o con un monto menor.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_cupo->>'maximo')::int)
      end,
      'puede_cargar_hasta', (v_cupo->>'puede_cargar_hasta')::int);
  end if;

  -- Reusar el pendiente en vez de crear otro. Si el monto o la reserva
  -- cambiaron, se ajusta; la Edge Function, al ver que el monto que Flow conoce
  -- ya no coincide, lo cierra y pide uno nuevo.
  select * into v_pago from public.pagos
   where user_id = v_me and reserva_id is null and estado = 'pendiente'
   limit 1;
  if v_pago.id is not null then
    -- 227: un cobro que ya se mandó a Flow (tiene token) NO se toca: puede
    -- estar pagado, y cambiarle el monto hacía que un pago real no coincidiera
    -- y terminara «por devolver». La Edge Function le pregunta a Flow primero
    -- y, si no está pagado, lo cierra y pide uno nuevo.
    if v_pago.referencia_externa is null
       and (v_pago.monto <> v_monto or v_pago.para_reserva_id is distinct from p_para_reserva) then
      update public.pagos
         set monto = v_monto, para_reserva_id = p_para_reserva, actualizado_at = now()
       where id = v_pago.id returning * into v_pago;
    end if;
    return json_build_object('ok', true, 'pago_id', v_pago.id,
                             'orden_comercio', v_pago.orden_comercio,
                             'monto', v_pago.monto, 'reusado', true,
                             'para_reserva_id', v_pago.para_reserva_id,
                             'monto_pedido', v_monto,
                             'cambio', v_pago.monto <> v_monto
                                       or v_pago.para_reserva_id is distinct from p_para_reserva);
  end if;

  v_orden := 'FF-C-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.pagos (user_id, reserva_id, para_reserva_id, monto, proveedor, orden_comercio)
  values (v_me, null, p_para_reserva, v_monto, 'flow', v_orden)
  returning * into v_pago;

  return json_build_object('ok', true, 'pago_id', v_pago.id,
                           'orden_comercio', v_pago.orden_comercio,
                           'monto', v_pago.monto, 'reusado', false,
                           'para_reserva_id', v_pago.para_reserva_id);
end;
$function$;

revoke all on function public.iniciar_carga_saldo(integer, uuid) from public, anon;
grant execute on function public.iniciar_carga_saldo(integer, uuid) to authenticated;

alter table public.canchas_reservables drop constraint if exists canchas_precio_mayor_que_cero;
alter table public.canchas_reservables
  add constraint canchas_precio_mayor_que_cero check (precio_hora > 0) not valid;
