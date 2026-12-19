-- =============================================================
-- 222. TODO PAGO PASA POR EL SALDO
--
-- Decisión de Vicente (2026-12-19): el saldo FutFinder es el único riel de
-- dinero. Pagar una reserva "con tarjeta" ya no es un cobro directo de la
-- reserva: la tarjeta CARGA lo que falta al saldo y la reserva se paga desde
-- el saldo, en el mismo paso. Para la persona sigue siendo «pagar con
-- tarjeta»; por dentro hay un solo camino.
--
-- Qué se gana:
--   · Desaparece la carrera «pagó y otro grupo tomó la hora mientras
--     tanto»: si la hora ya no está, el dinero se queda en el saldo y no hay
--     nada que devolver a mano.
--   · Las devoluciones (cancelaciones) van al saldo: instantáneas y sin el
--     costo de un reembolso de Flow ($240 + la comisión que no se devuelve).
--
-- Qué hace esta migración:
--   1. `pagos.para_reserva_id`: una carga puede nacer PARA pagar una reserva.
--   2. `iniciar_carga_saldo(monto, para_reserva)`: con reserva, el monto lo
--      calcula la base (lo que falta, con el mínimo de carga); el cliente no lo
--      decide.
--   3. `pagar_reserva_con_saldo_interno`: paga una reserva «completa» desde el
--      saldo, sin sesión (la usa `confirmar_pago`).
--   4. `confirmar_pago`: al acreditar una carga hecha para una reserva, la
--      paga en la misma transacción. Si no se puede, la carga queda y se avisa.
--   5. Límites nuevos: el saldo ya no es una carga ocasional sino el medio de
--      pago. Por carga hasta $150.000, saldo hasta $200.000, $200.000 por día
--      ($100.000 los tres primeros días de una cuenta).
--
-- NO se toca el cobro directo con tarjeta de una reserva en la base: queda
-- dormido (la Edge Function `pagar-reserva` ya no lo ofrece) y se retira en una
-- limpieza aparte, para no romper los arneses que lo usan.
--
-- NO hay retiro de saldo (ver la 219).
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. Una carga para una reserva ────────────────────────────────
alter table public.pagos
  add column if not exists para_reserva_id uuid references public.reservas(id);

alter table public.pagos drop constraint if exists pagos_para_reserva_solo_en_cargas;
alter table public.pagos add constraint pagos_para_reserva_solo_en_cargas
  check (para_reserva_id is null or reserva_id is null);

create index if not exists pagos_para_reserva_idx
  on public.pagos(para_reserva_id) where para_reserva_id is not null;

-- ── 2. Los límites nuevos ────────────────────────────────────────
create or replace function public.limites_de_carga()
returns json
language sql
immutable
set search_path = public
as $$
  select json_build_object(
    'minimo', 1000,
    'maximo', 150000,
    'saldo_maximo', 200000,
    'por_dia', 200000,
    'por_dia_cuenta_nueva', 100000,
    'dias_cuenta_nueva', 3,
    'fallidos_por_dia', 5
  );
$$;

revoke all on function public.limites_de_carga() from public, anon;
grant execute on function public.limites_de_carga() to authenticated;

-- ── 3. Pagar una reserva desde el saldo, sin sesión ──────────────
-- Hace lo que hace el cliente con `autorizar_cobro_reserva` + `confirmar_reserva`
-- (una autorización vigente por el total y la confirmación), pero para un
-- usuario que se le pasa, porque la llama `confirmar_pago` con `service_role`.
-- Sólo reservas «completas» pagadas con saldo; las divididas se pagan al
-- unirse (214).
create or replace function public.pagar_reserva_con_saldo_interno(p_reserva_id uuid, p_user uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserva public.reservas;
  v_aut uuid;
  v_res json;
begin
  select * into v_reserva from public.reservas where id = p_reserva_id for update;
  if v_reserva.id is null then
    return json_build_object('ok', false, 'reason', 'Reserva no existe');
  end if;
  if v_reserva.organizador_id is distinct from p_user then
    return json_build_object('ok', false, 'reason', 'Solo quien organiza paga esta reserva');
  end if;
  if v_reserva.estado = 'confirmada' then
    return json_build_object('ok', true, 'already', true);
  end if;
  if v_reserva.estado not in ('armando', 'procesando') then
    return json_build_object('ok', false, 'reason', 'estado');
  end if;
  if v_reserva.modalidad <> 'completa' or v_reserva.medio_pago <> 'balance' then
    return json_build_object('ok', false, 'reason', 'Esta reserva no se paga completa con saldo');
  end if;
  if v_reserva.total_jugador is null then
    return json_build_object('ok', false, 'reason', 'La reserva no tiene total');
  end if;
  if public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) <= now() then
    return json_build_object('ok', false, 'reason', 'La hora ya pasó');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || p_user::text, 0));

  insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
  values (p_reserva_id, p_user, v_reserva.total_jugador, true)
  returning id into v_aut;

  v_res := public.confirmar_reserva_interna(p_reserva_id);

  -- Si no se pudo confirmar, la autorización no queda vigente.
  if not coalesce((v_res->>'ok')::boolean, false) then
    update public.autorizaciones_cobro set vigente = false where id = v_aut;
  end if;
  return v_res;
end;
$$;

revoke all on function public.pagar_reserva_con_saldo_interno(uuid, uuid) from public, anon, authenticated;

-- ── 4. Empezar una carga, con o sin reserva ──────────────────────
drop function if exists public.iniciar_carga_saldo(integer);

create or replace function public.iniciar_carga_saldo(
  p_monto integer default null,
  p_para_reserva uuid default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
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
    if v_pago.monto <> v_monto or v_pago.para_reserva_id is distinct from p_para_reserva then
      update public.pagos
         set monto = v_monto, para_reserva_id = p_para_reserva, actualizado_at = now()
       where id = v_pago.id returning * into v_pago;
    end if;
    return json_build_object('ok', true, 'pago_id', v_pago.id,
                             'orden_comercio', v_pago.orden_comercio,
                             'monto', v_pago.monto, 'reusado', true,
                             'para_reserva_id', v_pago.para_reserva_id);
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
$$;

revoke all on function public.iniciar_carga_saldo(integer, uuid) from public, anon;
grant execute on function public.iniciar_carga_saldo(integer, uuid) to authenticated;

-- ── 5. Flow confirmó: se acredita y, si era para una reserva, se paga ──
create or replace function public.confirmar_pago(
    p_orden_comercio text,
    p_referencia text default null,
    p_datos jsonb default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_pago public.pagos;
    v_reserva public.reservas;
    v_lock_key bigint;
    v_ocupado boolean;
    v_pagado integer;
    v_falta integer;
    v_otros integer;
    v_saldo integer;
    v_pagada json;
begin
    select * into v_pago from public.pagos
     where orden_comercio = p_orden_comercio
     for update;

    if v_pago.id is null then
        return json_build_object('ok', false, 'reason', 'Orden desconocida');
    end if;

    -- Idempotencia: el aviso llegó dos veces.
    if v_pago.estado = 'pagado' then
        return json_build_object('ok', true, 'ya_estaba', true, 'pago_id', v_pago.id);
    end if;
    if v_pago.estado in ('reversar', 'reversado') then
        return json_build_object('ok', true, 'ya_estaba', true, 'pago_id', v_pago.id,
                                 'estado', v_pago.estado);
    end if;
    if v_pago.estado <> 'pendiente' then
        return json_build_object('ok', false, 'reason',
                                 'El pago está en estado ' || v_pago.estado);
    end if;

    -- ── Una carga de saldo: no tiene reserva ni bloque que disputar ──
    if v_pago.reserva_id is null then
        -- Una carga hecha PARA pagar una reserva toma primero el candado de la
        -- reserva y después el del saldo, el mismo orden que el pago con saldo
        -- (`autorizar_cobro_reserva`): así dos caminos al mismo tiempo no se
        -- esperan el uno al otro.
        if v_pago.para_reserva_id is not null then
            perform 1 from public.reservas where id = v_pago.para_reserva_id for update;
        end if;
        -- El mismo candado con el que se gasta: la persona no puede ver un
        -- saldo a medias.
        perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_pago.user_id::text, 0));

        update public.pagos
           set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(p_datos, datos)
         where id = v_pago.id;

        -- El pago ya está `pagado` en esta transacción, que es lo que el
        -- disparador del libro exige. El índice único por `pago_id` es la
        -- barrera contra acreditar dos veces.
        insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id)
        values (v_pago.user_id, 'carga', v_pago.monto, 'tarjeta', v_pago.id)
        on conflict (pago_id) where tipo = 'carga' do nothing;

        if v_pago.para_reserva_id is null then
            select coalesce(sum(monto), 0)::integer into v_saldo
              from public.balance_movimientos where user_id = v_pago.user_id;

            insert into public.notifications (user_id, type, title, body, data)
            values (v_pago.user_id, 'balance_cargado', 'Saldo cargado',
                    'Se agregaron ' || public.monto_clp_texto(v_pago.monto) || ' a tu saldo FutFinder.',
                    jsonb_build_object('monto', v_pago.monto, 'pagoId', v_pago.id));

            return json_build_object('ok', true, 'pago_id', v_pago.id, 'tipo', 'carga',
                                     'resultado', 'cargada', 'saldo', v_saldo);
        end if;

        -- ── Cargó PARA pagar una reserva (migración 222) ──
        -- Se intenta pagarla ahora mismo, en la misma transacción. En un
        -- sub-bloque: si no se puede (otro grupo tomó la hora, la reserva se
        -- venció, el saldo ya no alcanza) NO se deshace la carga: el dinero
        -- queda en el saldo, que es justo lo que se quiere, y no hay nada que
        -- devolver a mano.
        begin
            v_pagada := public.pagar_reserva_con_saldo_interno(v_pago.para_reserva_id, v_pago.user_id);
        exception when others then
            v_pagada := json_build_object('ok', false, 'reason', 'error');
        end;

        select coalesce(sum(monto), 0)::integer into v_saldo
          from public.balance_movimientos where user_id = v_pago.user_id;

        if coalesce((v_pagada->>'ok')::boolean, false) then
            return json_build_object('ok', true, 'pago_id', v_pago.id, 'tipo', 'carga',
                                     'resultado', 'cargada_y_pagada', 'saldo', v_saldo,
                                     'reserva_id', v_pago.para_reserva_id);
        end if;

        insert into public.notifications (user_id, type, title, body, data)
        values (v_pago.user_id, 'reserva_cancelada',
                case when v_pagada->>'reason' = 'ocupado' then 'No pudimos tomar esa hora'
                     else 'No pudimos confirmar tu reserva' end,
                case when v_pagada->>'reason' = 'ocupado'
                       then 'Otro grupo confirmó ese horario justo antes. '
                       else 'La reserva ya no se podía confirmar. ' end
                || 'Tu dinero ya está en tu saldo FutFinder (' || public.monto_clp_texto(v_pago.monto)
                || ') y lo puedes usar en otra reserva.',
                jsonb_build_object('reservaId', v_pago.para_reserva_id, 'pagoId', v_pago.id));

        return json_build_object('ok', true, 'pago_id', v_pago.id, 'tipo', 'carga',
                                 'resultado', 'cargada', 'saldo', v_saldo,
                                 'reserva', coalesce(v_pagada->>'reason', 'no_confirmada'));
    end if;

    select * into v_reserva from public.reservas where id = v_pago.reserva_id for update;

    -- Mismo candado que `confirmar_reserva`: sin esto, dos pagos del
    -- mismo bloque podrían confirmarse los dos.
    v_lock_key := hashtextextended(
        v_reserva.cancha_id::text || '|' || v_reserva.fecha::text || '|' || v_reserva.hora_inicio::text, 0
    );
    perform pg_advisory_xact_lock(v_lock_key);

    select exists (
        select 1 from public.reservas r
         where r.cancha_id = v_reserva.cancha_id
           and r.fecha = v_reserva.fecha
           and r.hora_inicio = v_reserva.hora_inicio
           and r.estado = 'confirmada'
           and r.id <> v_reserva.id
    ) into v_ocupado;

    if v_ocupado or v_reserva.estado not in ('armando', 'procesando') then
        -- Pagó y no hay cancha. Este pago queda para devolver…
        update public.pagos
           set estado = 'reversar', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(p_datos, datos)
         where id = v_pago.id;

        update public.reservas
           set estado = 'rechazada'
         where id = v_reserva.id and estado in ('armando', 'procesando');

        insert into public.notifications (user_id, type, title, body, data)
        values (v_pago.user_id, 'reserva_cancelada', 'No pudimos tomar esa hora',
                'Otro grupo confirmó ese horario justo antes. Te devolvemos el total del pago.',
                jsonb_build_object('reservaId', v_reserva.id, 'pagoId', v_pago.id));

        -- …y los de todos los demás que ya habían puesto su parte. Es el
        -- caso que no existía con un solo pagador.
        v_otros := public.reversar_pagos_de_reserva(
            v_reserva.id,
            'No pudimos tomar esa hora',
            'Otro grupo confirmó ese horario justo antes. Te devolvemos tu parte del pago.');

        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'reversar',
                                 'otros_reversados', v_otros,
                                 'reason', 'Otro grupo tomó ese horario');
    end if;

    update public.pagos
       set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
           referencia_externa = coalesce(p_referencia, referencia_externa),
           datos = coalesce(p_datos, datos)
     where id = v_pago.id;

    -- ¿Ya está toda la plata? La regla es el dinero y no la gente: contar
    -- personas obligaría a decidir qué pasa si el grupo cambia de tamaño.
    select coalesce(sum(monto), 0) into v_pagado
      from public.pagos
     where reserva_id = v_reserva.id and estado = 'pagado';

    -- Lo que paga el jugador: la cancha más el cargo por servicio.
    v_falta := v_reserva.total_jugador - v_pagado;

    if v_falta > 0 then
        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'parcial',
                                 'pagado', v_pagado, 'falta', v_falta,
                                 'reserva_id', v_reserva.id);
    end if;

    update public.reservas
       set estado = 'confirmada', confirmada_at = now()
     where id = v_reserva.id;

    return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'confirmada',
                             'reserva_id', v_reserva.id);
end;
$$;

revoke all on function public.confirmar_pago(text, text, jsonb) from public, anon, authenticated;
