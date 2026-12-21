-- =============================================================
-- 228. NO SE CONFIRMA UNA CANCHA APAGADA
--
-- Hallazgo abierto de la auditoría: crear una reserva mira que la cancha esté
-- `activa` y el recinto `publicado`, pero confirmarla no lo volvía a mirar.
-- Si el recinto apagaba la cancha o se despublicaba entre medio, la reserva
-- se confirmaba igual sobre una cancha que ya no se ofrece.
--
-- Los únicos dos caminos que pasan una reserva a 'confirmada' (comprobado en
-- producción buscando `set estado = 'confirmada'` en `pg_proc`):
--   1. `confirmar_reserva_interna` (última versión: 214). Por acá pasan
--      `confirmar_reserva`, `autorizar_cobro_reserva` (divididas) y
--      `pagar_reserva_con_saldo_interno` (cargas de Flow para una reserva).
--   2. `confirmar_pago` (última versión: 222), en el cobro directo con
--      tarjeta (dormido desde la 222, pero sigue en la base).
--
-- Qué pasa con el dinero, igual que en el caso 'ocupado':
--   · Dividida (214): las partes ya están pagadas → `devolver_parte_reserva`
--     a cada uno (con aviso) y la reserva queda 'rechazada'.
--   · Completa con saldo: todavía no se cobró nada; se contesta el motivo.
--     Si venía de una carga de Flow, la carga queda en el saldo (222) y el
--     aviso dice por qué no se pagó la reserva.
--   · Cobro directo con tarjeta: el pago queda en 'reversar' y los demás
--     pagos de la reserva se reversan (`reversar_pagos_de_reserva`).
-- El motivo nuevo es 'cancha_no_disponible'.
--
-- Los cuerpos parten de lo desplegado (comparado normalizado contra
-- producción el 2026-12-21: idénticos a la 214 y la 222) y sólo suman la
-- comprobación. Mismos `security definer`, `search_path` y `revoke`.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. confirmar_reserva_interna ─────────────────────────────────
create or replace function public.confirmar_reserva_interna(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_reserva public.reservas;
    v_lock_key bigint;
    v_ya_confirmada boolean;
    v_pagadores uuid[];
    v_montos integer[];
    v_faltan_autorizar uuid[] := array[]::uuid[];
    v_faltan_saldo uuid[] := array[]::uuid[];
    v_uid uuid;
    v_monto integer;
    v_saldo integer;
    v_ok_autorizacion boolean;
    v_pagado integer;
    i integer;
begin
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado = 'confirmada' then
        return json_build_object('ok', true, 'already', true);
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'La reserva no está disponible para confirmar');
    end if;
    -- Una reserva con tarjeta NO se confirma por acá: la confirma
    -- `confirmar_pago` cuando el proveedor avisa (migración 78).
    if v_reserva.medio_pago <> 'balance' then
        return json_build_object('ok', false, 'reason',
            'Esta reserva se paga con tarjeta: se confirma sola al completar el pago');
    end if;

    -- Serializa a cualquiera que intente confirmar ESTE slot al mismo tiempo.
    v_lock_key := hashtextextended(
        v_reserva.cancha_id::text || '|' || v_reserva.fecha::text || '|' || v_reserva.hora_inicio::text, 0
    );
    perform pg_advisory_xact_lock(v_lock_key);

    select exists (
        select 1 from public.reservas
         where cancha_id = v_reserva.cancha_id
           and fecha = v_reserva.fecha
           and hora_inicio = v_reserva.hora_inicio
           and estado = 'confirmada'
           and id <> v_reserva.id
    ) into v_ya_confirmada;
    if v_ya_confirmada then
        -- 214: en una dividida ya hay partes pagadas. Si la hora es de otro,
        -- el grupo se cierra y se devuelve todo (normalmente lo hizo ya el
        -- trigger al confirmarse la otra; esto cubre lo que haya quedado).
        if v_reserva.modalidad <> 'completa' then
            for v_uid in
                select distinct user_id from public.balance_movimientos where reserva_id = p_reserva_id
            loop
                perform public.devolver_parte_reserva(
                    p_reserva_id, v_uid,
                    'Otro grupo tomó la hora',
                    'Otro grupo confirmó ese horario antes que el tuyo.');
            end loop;
            update public.reservas set estado = 'rechazada' where id = p_reserva_id;
        end if;
        return json_build_object('ok', false, 'reason', 'ocupado');
    end if;

    -- ── 228: ¿la cancha se sigue ofreciendo? ──
    -- El recinto pudo apagar la cancha (`activa`) o despublicarse
    -- (`publicado`) después de crear la reserva. `for share` deja esperando a
    -- quien la apague mientras esta confirmación termina: o se apaga antes y
    -- no se confirma, o se confirma antes y el recinto ve la reserva.
    perform 1
       from public.canchas_reservables k
       join public.complejos c on c.id = k.complejo_id
      where k.id = v_reserva.cancha_id and k.activa and c.publicado
        for share of k, c;
    if not found then
        -- Mismo trato que 'ocupado': en una dividida ya hay partes pagadas
        -- (214), se devuelven todas y el grupo se cierra. En una completa
        -- todavía no se cobró nada.
        if v_reserva.modalidad <> 'completa' then
            for v_uid in
                select distinct user_id from public.balance_movimientos where reserva_id = p_reserva_id
            loop
                perform public.devolver_parte_reserva(
                    p_reserva_id, v_uid,
                    'La cancha ya no está disponible',
                    'El recinto dejó de ofrecer esa cancha antes de que se completara la reserva.');
            end loop;
            update public.reservas set estado = 'rechazada' where id = p_reserva_id;
        end if;
        return json_build_object('ok', false, 'reason', 'cancha_no_disponible');
    end if;

    -- ── Pagadores y monto exacto de cada uno ──
    if v_reserva.modalidad = 'completa' then
        v_pagadores := array[v_reserva.organizador_id];
        v_montos := array[v_reserva.total_jugador];
    else
        select array_agg(user_id order by user_id), array_agg(
                   case when v_reserva.modalidad = 'capitanes'
                        then ceil(v_reserva.total_jugador::numeric / 2)::integer
                        else v_reserva.cuota
                   end order by user_id)
          into v_pagadores, v_montos
          from public.reserva_participantes
         where reserva_id = p_reserva_id and estado = 'aceptado';
    end if;

    if v_pagadores is null or array_length(v_pagadores, 1) is null then
        return json_build_object('ok', false, 'reason', 'No hay participantes para cobrar');
    end if;

    -- ── El grupo tiene que estar COMPLETO ──
    if v_reserva.modalidad = 'capitanes' and array_length(v_pagadores, 1) <> 2 then
        return json_build_object('ok', false, 'reason', 'falta_capitan');
    end if;
    if v_reserva.modalidad = 'jugadores' and array_length(v_pagadores, 1) <> v_reserva.n_jugadores then
        return json_build_object('ok', false, 'reason', 'faltan_jugadores');
    end if;

    -- ── Parte vigente de CADA pagador ──
    -- En las divididas (214) la parte ya está PAGADA: además de la
    -- autorización vigente se mira que el neto pagado cubra la cuota.
    for i in 1 .. array_length(v_pagadores, 1) loop
        v_uid := v_pagadores[i];
        v_monto := v_montos[i];

        if v_reserva.modalidad <> 'completa' and not exists (
            select 1 from public.reserva_participantes
             where reserva_id = p_reserva_id and user_id = v_uid and estado = 'aceptado'
        ) then
            v_faltan_autorizar := array_append(v_faltan_autorizar, v_uid);
            continue;
        end if;

        select exists (
            select 1 from public.autorizaciones_cobro
             where reserva_id = p_reserva_id and user_id = v_uid
               and vigente = true and monto = v_monto
        ) into v_ok_autorizacion;
        if v_ok_autorizacion and v_reserva.modalidad <> 'completa' then
            select -coalesce(sum(monto), 0)::integer into v_pagado
              from public.balance_movimientos
             where reserva_id = p_reserva_id and user_id = v_uid;
            v_ok_autorizacion := v_pagado >= v_monto;
        end if;
        if not v_ok_autorizacion then
            v_faltan_autorizar := array_append(v_faltan_autorizar, v_uid);
        end if;
    end loop;

    if array_length(v_faltan_autorizar, 1) > 0 then
        return json_build_object(
            'ok', false, 'reason', 'autorizacion_pendiente',
            'usuarios_afectados', to_json(v_faltan_autorizar)
        );
    end if;

    -- ── Sólo la completa se cobra acá ──
    if v_reserva.modalidad = 'completa' then
        -- 178: un candado por pagador (saldo_del_pagador) para que dos reservas
        -- del mismo jugador no gasten el mismo saldo a la vez.
        perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || u::text, 0))
           from unnest(v_pagadores) as u order by u;

        for i in 1 .. array_length(v_pagadores, 1) loop
            v_uid := v_pagadores[i];
            v_monto := v_montos[i];
            select coalesce(sum(monto), 0) into v_saldo
              from public.balance_movimientos where user_id = v_uid;
            if v_saldo < v_monto then
                v_faltan_saldo := array_append(v_faltan_saldo, v_uid);
            end if;
        end loop;

        if array_length(v_faltan_saldo, 1) > 0 then
            insert into public.notifications (user_id, type, title, body, data)
            select v_afectado_id, 'reserva_saldo_insuficiente', 'Necesitas cargar saldo',
                   'Tu Balance no alcanza para confirmar esta reserva.',
                   jsonb_build_object('reservaId', p_reserva_id)
              from unnest(v_faltan_saldo) as v_afectado_id;

            return json_build_object(
                'ok', false, 'reason', 'saldo_insuficiente',
                'usuarios_afectados', to_json(v_faltan_saldo)
            );
        end if;

        for i in 1 .. array_length(v_pagadores, 1) loop
            insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
            values (v_pagadores[i], 'cobro_reserva', -v_montos[i], p_reserva_id);
        end loop;
    end if;

    -- TODO (heredado de la 55): sum(v_montos) puede quedar unos pesos
    -- por encima de total_jugador por el ceil() de las cuotas.
    if (select coalesce(sum(m), 0) from unnest(v_montos) as m) > v_reserva.total_jugador then
        raise notice 'confirmar_reserva %: excedente de redondeo de % pesos sin registrar',
            p_reserva_id, (select sum(m) from unnest(v_montos) as m) - v_reserva.total_jugador;
    end if;

    update public.reservas
       set estado = 'confirmada', confirmada_at = now()
     where id = p_reserva_id;

    insert into public.notifications (user_id, type, title, body, data)
    select v_pagadores[gs], 'reserva_confirmada', '¡Cancha reservada!',
           'Tu reserva quedó confirmada.',
           jsonb_build_object('reservaId', p_reserva_id)
      from generate_subscripts(v_pagadores, 1) as gs;

    return json_build_object('ok', true, 'reserva_id', p_reserva_id);
end;
$$;

revoke all on function public.confirmar_reserva_interna(uuid) from public, anon, authenticated;

-- ── 2. confirmar_pago ────────────────────────────────────────────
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
    v_no_disponible boolean;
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
                     when v_pagada->>'reason' = 'cancha_no_disponible' then 'La cancha ya no está disponible'
                     else 'No pudimos confirmar tu reserva' end,
                case when v_pagada->>'reason' = 'ocupado'
                       then 'Otro grupo confirmó ese horario justo antes. '
                     when v_pagada->>'reason' = 'cancha_no_disponible'
                       then 'El recinto dejó de ofrecer esa cancha. '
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

    -- 228: la cancha se apagó o el recinto se despublicó después de crear
    -- la reserva. Con `for share`, igual que en `confirmar_reserva_interna`.
    perform 1
       from public.canchas_reservables k
       join public.complejos c on c.id = k.complejo_id
      where k.id = v_reserva.cancha_id and k.activa and c.publicado
        for share of k, c;
    v_no_disponible := not found;

    if v_ocupado or v_no_disponible or v_reserva.estado not in ('armando', 'procesando') then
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
        values (v_pago.user_id, 'reserva_cancelada',
                case when v_no_disponible and not v_ocupado
                     then 'La cancha ya no está disponible' else 'No pudimos tomar esa hora' end,
                case when v_no_disponible and not v_ocupado
                     then 'El recinto dejó de ofrecer esa cancha. Te devolvemos el total del pago.'
                     else 'Otro grupo confirmó ese horario justo antes. Te devolvemos el total del pago.' end,
                jsonb_build_object('reservaId', v_reserva.id, 'pagoId', v_pago.id));

        -- …y los de todos los demás que ya habían puesto su parte. Es el
        -- caso que no existía con un solo pagador.
        v_otros := public.reversar_pagos_de_reserva(
            v_reserva.id,
            case when v_no_disponible and not v_ocupado
                 then 'La cancha ya no está disponible' else 'No pudimos tomar esa hora' end,
            case when v_no_disponible and not v_ocupado
                 then 'El recinto dejó de ofrecer esa cancha. Te devolvemos tu parte del pago.'
                 else 'Otro grupo confirmó ese horario justo antes. Te devolvemos tu parte del pago.' end);

        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'reversar',
                                 'otros_reversados', v_otros,
                                 'reason', case when v_no_disponible and not v_ocupado
                                                then 'cancha_no_disponible'
                                                else 'Otro grupo tomó ese horario' end);
    end if;

    update public.pagos
       set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
           referencia_externa = coalesce(p_referencia, referencia_externa),
           datos = coalesce(p_datos, datos)
     where id = v_pago.id;

    -- ¿Ya está todo el dinero? La regla es el dinero y no la gente: contar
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
