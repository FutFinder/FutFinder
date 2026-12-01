-- =============================================================
-- FutFinder migration 214: cobrar al unirse (Entrega 2 del cargo por servicio)
-- =============================================================
-- Diseño: docs/superpowers/specs/2026-12-01-cargo-por-servicio-y-cobro-al-unirse-design.md
-- Plan:   docs/superpowers/plans/2026-12-01-entrega-2-cobrar-al-unirse.md
--
-- En el pago dividido (`jugadores` y `capitanes`, sólo con saldo) cada
-- persona PAGA SU PARTE AL UNIRSE, no al final. Toda parte de una reserva que
-- no se concreta vuelve al saldo: al salirse, si el organizador te saca, si
-- cambia la cuota (se devuelve a todos y cada uno vuelve a pagar), si otro
-- grupo confirma esa hora, si la hora vence y si la reserva se cancela.
-- La modalidad `completa` sigue igual: se cobra al confirmar.
--
-- TODA DEVOLUCIÓN ES EL NETO de esa persona en esa reserva (la suma de todos
-- sus movimientos), no la suma de sus cobros. Antes las cancelaciones sumaban
-- sólo los `cobro_reserva`: con cobro al unirse, alguien que pagó, recibió
-- una devolución por un cambio de cuota y volvió a pagar habría recibido dos
-- veces al cancelar.
--
-- BASES. `autorizar_cobro_reserva`, `confirmar_reserva_interna` y
-- `recalcular_cuota_reserva` parten de la 205 (su `md5(prosrc)` se comparó
-- con producción el 2026-12-01). `quitar_participante_reserva`,
-- `vencer_reservas_pasadas`, `cancelar_reserva_interna`,
-- `admin_cancelar_reserva` e `iniciar_pago_reserva` parten del cuerpo
-- desplegado en producción ese mismo día (`pg_get_functiondef`), no de las
-- migraciones viejas: la 176 y la 178 parcharon cuerpos desplegados.
-- Se conservan el `is distinct from` de la 176 y el candado
-- `saldo_del_pagador` de la 178.
--
-- Idempotente.
-- =============================================================

-- ── 1. Un tipo de movimiento y dos avisos nuevos ─────────────────

alter table public.balance_movimientos drop constraint if exists balance_movimientos_tipo_check;
alter table public.balance_movimientos
    add constraint balance_movimientos_tipo_check
    check (tipo in ('carga', 'cobro_reserva', 'devolucion_cancelacion', 'devolucion_reserva'));

alter table public.balance_movimientos drop constraint if exists balance_movimientos_signo;
alter table public.balance_movimientos
    add constraint balance_movimientos_signo
    check ((tipo = 'carga' and monto > 0)
        or (tipo = 'cobro_reserva' and monto < 0)
        or (tipo in ('devolucion_cancelacion', 'devolucion_reserva') and monto > 0));

-- La lista es la de producción del 2026-12-01 después de la 212 (leída del
-- `check` vigente, con `club_cobro_recordatorio` de la 210). ANTES DE APLICAR
-- se vuelve a comparar con el `check` de producción: esta lista lo reemplaza
-- entero, y una migración de otra sesión (p. ej. la 213, `club_pausa` y
-- `club_premium_vencido`) puede haber sumado tipos entretanto.
-- más los dos tipos nuevos. Escrita entera, como en las migraciones
-- anteriores: `avisosCompletos.test.js` la lee de acá.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications
    add constraint notifications_type_check
    check (type = any (array[
        'match_join', 'friend_request', 'moderacion',
        'friend_accept', 'message_new', 'match_reminder',
        'match_rate', 'join_request', 'join_approved',
        'join_rejected', 'match_cancelled', 'match_updated',
        'match_slot_free', 'waitlist_turn', 'match_left',
        'match_attendance', 'club_request', 'club_request_accepted',
        'club_request_rejected', 'club_member_joined', 'club_member_left',
        'club_invite_accepted', 'club_challenge', 'club_challenge_accepted',
        'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension',
        'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected',
        'club_match_published', 'club_match_reserva_omitida', 'club_match_change',
        'club_match_change_responded', 'club_match_cancelled', 'club_sancionado',
        'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado',
        'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada',
        'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada',
        'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada',
        'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago',
        'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido',
        'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio',
        'reserva_parte_devuelta',
        'reserva_participante_salio'
    ]));

-- ── 2. La única que devuelve una parte ───────────────────────────
-- Devuelve el neto de esa persona en esa reserva (si es positivo), deja su
-- parte sin vigencia y, si viene título, le avisa. Interna: la llaman las
-- demás funciones, nunca la app.
create or replace function public.devolver_parte_reserva(
    p_reserva_id uuid,
    p_user_id uuid,
    p_titulo text,
    p_cuerpo text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_neto integer;
begin
    select -coalesce(sum(monto), 0)::integer into v_neto
      from public.balance_movimientos
     where reserva_id = p_reserva_id and user_id = p_user_id;

    update public.autorizaciones_cobro
       set vigente = false
     where reserva_id = p_reserva_id and user_id = p_user_id and vigente = true;

    update public.reserva_participantes
       set monto_autorizado = null, autorizado_at = null
     where reserva_id = p_reserva_id and user_id = p_user_id;

    if v_neto > 0 then
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (p_user_id, 'devolucion_reserva', v_neto, p_reserva_id);

        if p_titulo is not null then
            insert into public.notifications (user_id, type, title, body, data)
            values (p_user_id, 'reserva_parte_devuelta', p_titulo,
                    coalesce(p_cuerpo || ' ', '') || 'Volvieron $'
                      || replace(to_char(v_neto, 'FM999,999,999'), ',', '.') || ' a tu saldo.',
                    jsonb_build_object('reservaId', p_reserva_id, 'monto', v_neto));
        end if;
    end if;

    return greatest(v_neto, 0);
end;
$$;

revoke all on function public.devolver_parte_reserva(uuid, uuid, text, text) from public, anon, authenticated;

-- ── 3. Otro grupo confirma la hora: los que se armaban se cierran ──
create or replace function public.tg_cerrar_grupos_del_bloque()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_otra record;
    v_uid uuid;
begin
    for v_otra in
        select r.id
          from public.reservas r
         where r.cancha_id = new.cancha_id
           and r.fecha = new.fecha
           and r.hora_inicio = new.hora_inicio
           and r.id <> new.id
           and r.estado in ('armando', 'procesando')
           and r.modalidad in ('jugadores', 'capitanes')
         for update
    loop
        for v_uid in
            select distinct user_id from public.balance_movimientos where reserva_id = v_otra.id
        loop
            perform public.devolver_parte_reserva(
                v_otra.id, v_uid,
                'Otro grupo tomó la hora',
                'Otro grupo confirmó ese horario antes que el tuyo.');
        end loop;

        update public.reservas set estado = 'rechazada' where id = v_otra.id;
    end loop;
    return null;
end;
$$;

revoke all on function public.tg_cerrar_grupos_del_bloque() from public, anon, authenticated;

drop trigger if exists trg_cerrar_grupos_del_bloque on public.reservas;
create trigger trg_cerrar_grupos_del_bloque
    after update of estado on public.reservas
    for each row
    when (new.estado = 'confirmada' and old.estado is distinct from 'confirmada')
    execute function public.tg_cerrar_grupos_del_bloque();

-- ── 4. Poner mi parte: en las divididas, se cobra en el momento ──
create or replace function public.autorizar_cobro_reserva(
    p_reserva_id uuid,
    p_monto integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_monto_esperado integer;
    v_participante public.reserva_participantes;
    v_listos integer;
    v_necesarios integer;
    v_confirmacion json := null;
    v_pagado integer;
    v_saldo integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_monto is null or p_monto < 0 then
        return json_build_object('ok', false, 'reason', 'Monto inválido');
    end if;

    -- Con candado (214): dos toques seguidos, o dos personas a la vez, no
    -- pueden cobrar sobre la misma lectura.
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite autorizaciones');
    end if;

    -- Lo que paga el jugador es `total_jugador` (cancha más cargo).
    if v_reserva.modalidad = 'completa' then
        if v_me is distinct from v_reserva.organizador_id then
            return json_build_object('ok', false, 'reason', 'Solo el organizador paga en esta modalidad');
        end if;
        v_monto_esperado := v_reserva.total_jugador;
    elsif v_reserva.modalidad = 'capitanes' then
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me and rol in ('organizador', 'capitan');
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No eres capitán de esta reserva');
        end if;
        v_monto_esperado := ceil(v_reserva.total_jugador::numeric / 2);
        v_necesarios := 2;
    else -- jugadores
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me;
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No formas parte de esta reserva');
        end if;
        v_monto_esperado := v_reserva.cuota;
        v_necesarios := v_reserva.n_jugadores;
    end if;

    if p_monto <> v_monto_esperado then
        return json_build_object(
            'ok', false, 'reason', 'El monto no coincide con la cuota vigente',
            'monto_esperado', v_monto_esperado
        );
    end if;

    if v_reserva.modalidad = 'completa' then
        -- Igual que siempre: se autoriza y se cobra al confirmar.
        insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
        values (p_reserva_id, v_me, p_monto, true);
    else
        -- ── Cobrar al unirse (214) ──
        select -coalesce(sum(monto), 0)::integer into v_pagado
          from public.balance_movimientos
         where reserva_id = p_reserva_id and user_id = v_me;

        -- Ya pagó la cuota vigente: un segundo toque no cobra otra vez.
        if v_pagado >= v_monto_esperado and exists (
            select 1 from public.autorizaciones_cobro
             where reserva_id = p_reserva_id and user_id = v_me
               and vigente = true and monto = v_monto_esperado
        ) then
            return json_build_object('ok', true, 'ya_pagado', true, 'monto', p_monto,
                                     'confirmacion', null,
                                     'confirmada', v_reserva.estado = 'confirmada');
        end if;
        -- Un resto de un pago anterior (no debería quedar) se devuelve antes
        -- de cobrar de nuevo: nunca dos partes de la misma persona.
        if v_pagado > 0 then
            perform public.devolver_parte_reserva(p_reserva_id, v_me, null, null);
        end if;

        -- Si la hora ya es de otro grupo, no se cobra nada.
        if exists (
            select 1 from public.reservas r
             where r.cancha_id = v_reserva.cancha_id
               and r.fecha = v_reserva.fecha
               and r.hora_inicio = v_reserva.hora_inicio
               and r.estado = 'confirmada'
               and r.id <> v_reserva.id
        ) then
            return json_build_object('ok', false, 'reason', 'ocupado');
        end if;

        -- El saldo se mira con el candado del pagador (178): dos reservas del
        -- mismo jugador no gastan el mismo saldo a la vez.
        perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));
        select coalesce(sum(monto), 0)::integer into v_saldo
          from public.balance_movimientos where user_id = v_me;
        if v_saldo < p_monto then
            return json_build_object('ok', false, 'reason', 'saldo_insuficiente',
                                     'monto_esperado', v_monto_esperado);
        end if;

        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_me, 'cobro_reserva', -p_monto, p_reserva_id);

        update public.reserva_participantes
           set estado = 'aceptado', monto_autorizado = p_monto, autorizado_at = now()
         where reserva_id = p_reserva_id and user_id = v_me;

        insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
        values (p_reserva_id, v_me, p_monto, true);
    end if;

    -- ── ¿Entró el último? ──
    -- Se cuenta lo mismo que cuenta `confirmar_reserva_interna`: quién
    -- está 'aceptado' Y tiene su parte vigente por la cuota vigente.
    if v_reserva.modalidad <> 'completa' and v_necesarios is not null then
        select count(*) into v_listos
          from public.reserva_participantes rp
         where rp.reserva_id = p_reserva_id
           and rp.estado = 'aceptado'
           and exists (
               select 1 from public.autorizaciones_cobro ac
                where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
                  and ac.vigente = true and ac.monto = v_monto_esperado
           );

        if v_listos >= v_necesarios then
            -- Savepoint: si confirmar falla, se deshace confirmar, pero la
            -- parte ya pagada queda (y se devuelve si el grupo no se cierra).
            begin
                v_confirmacion := public.confirmar_reserva_interna(p_reserva_id);
            exception when others then
                v_confirmacion := json_build_object('ok', false, 'reason', 'error_al_confirmar');
            end;
        end if;
    end if;

    return json_build_object(
        'ok', true,
        'monto', p_monto,
        'confirmacion', v_confirmacion,
        'confirmada', coalesce((v_confirmacion->>'ok')::boolean, false)
    );
end;
$$;

revoke all on function public.autorizar_cobro_reserva(uuid, integer) from public, anon;
grant execute on function public.autorizar_cobro_reserva(uuid, integer) to authenticated;

-- ── 5. Confirmar: en las divididas ya no se cobra, sólo se comprueba ──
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

-- ── 6. Cambiar la cuota: se devuelve a todos y cada uno vuelve a pagar ──
create or replace function public.recalcular_cuota_reserva(
    p_reserva_id uuid,
    p_n_jugadores integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_cuota integer;
    v_uid uuid;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_n_jugadores is null or p_n_jugadores < 2 then
        return json_build_object('ok', false, 'reason', 'Mínimo 2 jugadores');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador cambia la convocatoria');
    end if;
    if v_reserva.modalidad <> 'jugadores' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no se paga por cuota entre jugadores');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite cambios');
    end if;

    -- Se reparte lo que paga el jugador: cancha más cargo por servicio.
    v_cuota := ceil(v_reserva.total_jugador::numeric / p_n_jugadores);

    update public.reservas
       set n_jugadores = p_n_jugadores, cuota = v_cuota
     where id = p_reserva_id;

    -- 214: nadie queda pagando una cuota que ya no es la vigente. Se le
    -- devuelve a cada uno lo que puso y vuelve a pagar la nueva.
    for v_uid in
        select distinct user_id from public.balance_movimientos where reserva_id = p_reserva_id
    loop
        perform public.devolver_parte_reserva(p_reserva_id, v_uid, null, null);
    end loop;

    update public.autorizaciones_cobro
       set vigente = false
     where reserva_id = p_reserva_id and vigente = true;

    -- El organizador no vuelve a "pendiente" (nunca tuvo una invitación
    -- que aceptar), pero sí paga la cuota nueva como todos.
    update public.reserva_participantes
       set monto_autorizado = null,
           autorizado_at = null,
           estado = case when rol = 'organizador' then estado else 'pendiente' end
     where reserva_id = p_reserva_id;

    insert into public.notifications (user_id, type, title, body, data)
    select user_id, 'reserva_cuota_recalculada', 'La cuota de tu partido cambió',
           'Ahora es $' || replace(to_char(v_cuota, 'FM999,999,999'), ',', '.')
             || ' por jugador. Te devolvimos lo que habías puesto: vuelve a poner tu parte para seguir en el grupo.',
           jsonb_build_object('reservaId', p_reserva_id, 'cuota', v_cuota)
      from public.reserva_participantes
     where reserva_id = p_reserva_id and rol <> 'organizador';

    return json_build_object('ok', true, 'cuota', v_cuota);
end;
$$;

revoke all on function public.recalcular_cuota_reserva(uuid, integer) from public, anon;
grant execute on function public.recalcular_cuota_reserva(uuid, integer) to authenticated;

-- ── 7. Sacar a alguien: se le devuelve antes ─────────────────────
create or replace function public.quitar_participante_reserva(p_reserva_id uuid, p_user_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_devuelto integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador saca participantes');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite cambios');
    end if;
    if p_user_id = v_reserva.organizador_id then
        return json_build_object('ok', false, 'reason',
            'El organizador no se puede sacar a sí mismo. Cancela la reserva.');
    end if;
    if not exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = p_user_id
    ) then
        return json_build_object('ok', false, 'reason', 'Esa persona no está en la reserva');
    end if;

    -- 214: lo que pagó vuelve a su saldo (y su parte deja de estar vigente:
    -- sacado y vuelto a invitar, no entra con una parte vieja).
    v_devuelto := public.devolver_parte_reserva(
        p_reserva_id, p_user_id,
        'Te sacaron de una reserva',
        'El organizador te quitó de una reserva que se estaba armando.');

    delete from public.reserva_participantes
     where reserva_id = p_reserva_id and user_id = p_user_id;

    -- Sin plata de por medio, el aviso de siempre.
    if v_devuelto = 0 then
        insert into public.notifications (user_id, type, title, body, data)
        values (
            p_user_id, 'reserva_participante_quitado', 'Te sacaron de una reserva',
            'El organizador te quitó de una reserva que se estaba armando.',
            jsonb_build_object('reservaId', p_reserva_id)
        );
    end if;

    return json_build_object('ok', true, 'devuelto', v_devuelto);
end;
$$;

revoke all on function public.quitar_participante_reserva(uuid, uuid) from public, anon;
grant execute on function public.quitar_participante_reserva(uuid, uuid) to authenticated;

-- ── 8. Salirme (nuevo) ───────────────────────────────────────────
-- Sólo en la modalidad `jugadores` y sólo mientras se arma. Los capitanes de
-- un desafío no tienen «Salirme»: su salida es cancelar el desafío.
create or replace function public.salir_de_reserva(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_devuelto integer;
    v_nombre text;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id = v_me then
        return json_build_object('ok', false, 'reason',
            'Organizas esta reserva: si no se va a jugar, cancélala.');
    end if;
    if v_reserva.modalidad <> 'jugadores' then
        return json_build_object('ok', false, 'reason',
            'En un desafío entre clubes no se sale de la reserva: el capitán cancela el desafío.');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason',
            'La reserva ya no se está armando. Si no puedes ir, habla con quien organiza.');
    end if;
    if not exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me and estado <> 'rechazado'
    ) then
        return json_build_object('ok', false, 'reason', 'No estás en esta reserva');
    end if;

    v_devuelto := public.devolver_parte_reserva(p_reserva_id, v_me, null, null);

    delete from public.reserva_participantes
     where reserva_id = p_reserva_id and user_id = v_me;

    select username into v_nombre from public.profiles where id = v_me;
    insert into public.notifications (user_id, type, title, body, data)
    values (
        v_reserva.organizador_id, 'reserva_participante_salio', 'Alguien se salió de tu reserva',
        coalesce(v_nombre, 'Alguien') || ' se salió de la reserva. Puedes invitar a otra persona en su lugar.',
        jsonb_build_object('reservaId', p_reserva_id)
    );

    return json_build_object('ok', true, 'devuelto', v_devuelto);
end;
$$;

revoke all on function public.salir_de_reserva(uuid) from public, anon;
grant execute on function public.salir_de_reserva(uuid) to authenticated;

-- ── 9. La hora pasó sin completarse: se devuelve ─────────────────
create or replace function public.vencer_reservas_pasadas()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_vencidas integer;
    v_reserva record;
    v_uid uuid;
    v_devueltos integer := 0;
begin
    -- Primero se anota la plata: si se vencieran antes, la consulta de
    -- abajo ya no encontraría cuáles acaban de vencerse.
    for v_reserva in
        select r.id from public.reservas r
         where r.estado in ('armando', 'procesando')
           and public.inicio_de_reserva(r.fecha, r.hora_inicio) < now()
           and exists (select 1 from public.pagos p
                        where p.reserva_id = r.id and p.estado = 'pagado')
    loop
        v_devueltos := v_devueltos + public.reversar_pagos_de_reserva(
            v_reserva.id,
            'Tu reserva no se completó',
            'No se juntó el pago de todos a tiempo y la hora se liberó. Te devolvemos tu parte.');
    end loop;

    -- 214: las partes pagadas con saldo de las divididas vuelven al saldo.
    for v_reserva in
        select r.id from public.reservas r
         where r.estado in ('armando', 'procesando')
           and r.modalidad in ('jugadores', 'capitanes')
           and public.inicio_de_reserva(r.fecha, r.hora_inicio) < now()
    loop
        for v_uid in
            select distinct user_id from public.balance_movimientos where reserva_id = v_reserva.id
        loop
            perform public.devolver_parte_reserva(
                v_reserva.id, v_uid,
                'Tu reserva no se completó',
                'La hora pasó sin que el grupo se completara.');
        end loop;
    end loop;

    update public.reservas
       set estado = 'vencida'
     where estado in ('armando', 'procesando')
       and public.inicio_de_reserva(fecha, hora_inicio) < now();
    get diagnostics v_vencidas = row_count;

    return json_build_object('ok', true, 'vencidas', v_vencidas, 'pagos_por_devolver', v_devueltos);
end;
$$;

-- ── 10. Cancelar devuelve el neto, en cualquier estado activo ────
create or replace function public.cancelar_reserva_interna(p_reserva_id uuid, p_motivo text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_reserva public.reservas;
    v_pago record;
    v_tarjeta integer := 0;
begin
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    -- Ya muerta: no es un error. La llama un trigger, y reventar ahí
    -- impediría cancelar el partido por algo que ya estaba resuelto.
    if v_reserva.estado not in ('armando', 'procesando', 'confirmada') then
        return json_build_object('ok', true, 'already', true, 'estado', v_reserva.estado);
    end if;

    -- 214: con cobro al unirse también una reserva que se armaba tiene plata.
    -- Se devuelve el NETO de cada persona (cobros menos lo ya devuelto), en
    -- cualquier estado activo: sumar sólo los cobros devolvería dos veces a
    -- quien pagó, recibió una devolución y volvió a pagar.
    for v_pago in
        select user_id, -sum(monto)::integer as monto
          from public.balance_movimientos
         where reserva_id = p_reserva_id
         group by user_id
        having -sum(monto) > 0
    loop
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_pago.user_id, 'devolucion_cancelacion', v_pago.monto, p_reserva_id);
    end loop;

    -- 168: lo pagado con tarjeta no está en el saldo. Queda para devolver
    -- a la tarjeta, en cualquier estado activo.
    v_tarjeta := public.reversar_pagos_de_reserva(
        p_reserva_id,
        'Te devolveremos tu pago con tarjeta',
        'La reserva se canceló y tu pago con tarjeta quedó registrado para devolución. '
        || 'La devolución se hace a la misma tarjeta con la que pagaste.');

    update public.reservas
       set estado = 'cancelada', cancelada_at = now(), cancelacion_estado = 'aceptada'
     where id = p_reserva_id;

    insert into public.notifications (user_id, type, title, body, data)
    select distinct uid, 'reserva_cancelada', 'Reserva cancelada',
           coalesce(p_motivo, 'La reserva fue cancelada.'),
           jsonb_build_object('reservaId', p_reserva_id)
      from (
          select v_reserva.organizador_id as uid
          union
          select user_id from public.reserva_participantes where reserva_id = p_reserva_id
      ) u;

    return json_build_object('ok', true, 'reserva_id', p_reserva_id,
                             'tarjeta_por_devolver', v_tarjeta);
end;
$$;

create or replace function public.admin_cancelar_reserva(p_reserva_id uuid, p_motivo text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_reserva public.reservas;
    v_complejo_nombre text;
    v_devuelto integer := 0;
    v_tarjeta integer := 0;
    v_pago record;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null or not public.es_admin_cancha(v_reserva.cancha_id) then
        raise exception 'Esa reserva no es de un recinto que administres';
    end if;

    if v_reserva.estado not in ('confirmada', 'armando', 'procesando') then
        raise exception 'Esta reserva ya no está activa';
    end if;

    if now() >= public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) then
        raise exception 'El partido ya empezó: no se puede cancelar una reserva en curso';
    end if;

    if p_motivo is null or length(trim(p_motivo)) < 10 then
        raise exception 'Escribe el motivo: es lo único que el jugador va a saber';
    end if;

    -- Devolución a cada persona que puso plata: su NETO (214, ver arriba).
    for v_pago in
        select user_id, -sum(monto)::integer as monto
          from public.balance_movimientos
         where reserva_id = p_reserva_id
         group by user_id
        having -sum(monto) > 0
    loop
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_pago.user_id, 'devolucion_cancelacion', v_pago.monto, p_reserva_id);
        v_devuelto := v_devuelto + v_pago.monto;
    end loop;

    -- 168: y lo pagado con tarjeta queda para devolver a la tarjeta.
    v_tarjeta := public.reversar_pagos_de_reserva(
        p_reserva_id,
        'Te devolveremos tu pago con tarjeta',
        'El recinto canceló la reserva y tu pago con tarjeta quedó registrado para devolución. '
        || 'La devolución se hace a la misma tarjeta con la que pagaste.');

    update public.reservas
       set estado = 'cancelada',
           cancelada_at = now(),
           cancelacion_estado = 'aceptada'
     where id = p_reserva_id;

    select c.nombre into v_complejo_nombre
      from public.complejos c
      join public.canchas_reservables k on k.complejo_id = c.id
     where k.id = v_reserva.cancha_id;

    -- Al organizador y a cada participante que había aceptado: todos
    -- perdieron la hora, no solo quien reservó.
    insert into public.notifications (user_id, type, title, body, data)
    select u, 'reserva_cancelada',
           'El recinto canceló tu reserva',
           coalesce(v_complejo_nombre, 'El recinto') || ' canceló la reserva del '
             || to_char(v_reserva.fecha, 'DD/MM') || ' a las '
             || to_char(v_reserva.hora_inicio, 'HH24:MI') || '. Motivo: ' || trim(p_motivo),
           jsonb_build_object('reservaId', p_reserva_id, 'motivo', trim(p_motivo),
                              'canceladaPorRecinto', true)
      from (
          select v_reserva.organizador_id as u
          union
          select rp.user_id from public.reserva_participantes rp
           where rp.reserva_id = p_reserva_id and rp.estado = 'aceptado'
      ) destinatarios;

    return json_build_object('ok', true, 'devuelto', v_devuelto,
                             'tarjeta_por_devolver', v_tarjeta);
end;
$$;

-- ── 11. Sin tarjeta en las divididas ─────────────────────────────
create or replace function public.iniciar_pago_reserva(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_pago public.pagos;
    v_orden text;
    v_monto integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado = 'confirmada' then
        return json_build_object('ok', false, 'reason', 'Esta reserva ya está pagada');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'Esta reserva ya no se puede pagar');
    end if;
    -- 214: dividir es sólo con saldo FutFinder, aunque la reserva diga
    -- tarjeta (no hay forma de devolver a cada tarjeta una parte suelta).
    if v_reserva.modalidad in ('capitanes', 'jugadores') then
        return json_build_object('ok', false, 'reason',
            'Las reservas divididas se pagan con tu saldo FutFinder');
    end if;
    if v_reserva.medio_pago <> 'tarjeta' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es de pago con tarjeta');
    end if;

    -- Cuánto le toca a QUIEN LLAMA. `null` es «esta reserva no es tuya».
    v_monto := public.cuota_de_reserva(p_reserva_id, v_me);
    if v_monto is null then
        return json_build_object('ok', false, 'reason',
            case when v_reserva.modalidad = 'completa'
                 then 'Solo quien organiza paga esta reserva'
                 else 'No estás en esta reserva' end);
    end if;

    -- Si ya pagó su parte, no se le cobra dos veces.
    if exists (
        select 1 from public.pagos p
         where p.reserva_id = p_reserva_id and p.user_id = v_me and p.estado = 'pagado'
    ) then
        return json_build_object('ok', false, 'reason', 'Ya pagaste tu parte');
    end if;

    -- Si el bloque ya se lo llevó otro, mejor enterarse ANTES de mandar a
    -- nadie a pagar (`confirmar_pago` lo vuelve a mirar).
    if exists (
        select 1 from public.reservas r
         where r.cancha_id = v_reserva.cancha_id
           and r.fecha = v_reserva.fecha
           and r.hora_inicio = v_reserva.hora_inicio
           and r.estado = 'confirmada'
           and r.id <> v_reserva.id
    ) then
        return json_build_object('ok', false, 'reason', 'Otro grupo tomó ese horario');
    end if;

    -- Reusar el pendiente propio en vez de crear otro.
    select * into v_pago from public.pagos
     where reserva_id = p_reserva_id and user_id = v_me and estado = 'pendiente'
     limit 1;

    if v_pago.id is not null then
        if v_pago.monto <> v_monto then
            update public.pagos
               set monto = v_monto, actualizado_at = now()
             where id = v_pago.id
             returning * into v_pago;
        end if;
        return json_build_object('ok', true, 'pago_id', v_pago.id,
                                 'orden_comercio', v_pago.orden_comercio,
                                 'monto', v_pago.monto, 'reusado', true);
    end if;

    v_orden := 'FF-' || replace(p_reserva_id::text, '-', '') || '-'
               || upper(substr(md5(gen_random_uuid()::text), 1, 6));

    insert into public.pagos (user_id, reserva_id, monto, proveedor, orden_comercio)
    values (v_me, p_reserva_id, v_monto, 'flow', v_orden)
    returning * into v_pago;

    return json_build_object('ok', true, 'pago_id', v_pago.id,
                             'orden_comercio', v_pago.orden_comercio,
                             'monto', v_pago.monto, 'reusado', false);
end;
$$;

-- ── 12. Transición ───────────────────────────────────────────────
-- Antes de la 214 nadie pagaba al unirse: una parte «puesta» en una dividida
-- que se arma no tiene plata detrás. Se anula y se avisa que la vuelvan a
-- poner (ahora se paga en el momento). Sólo las que no tienen movimientos:
-- así re-ejecutar esto después no anula partes ya pagadas.
with sin_pagar as (
    select a.id, a.reserva_id, a.user_id
      from public.autorizaciones_cobro a
      join public.reservas r on r.id = a.reserva_id
     where a.vigente = true
       and r.estado = 'armando'
       and r.modalidad in ('jugadores', 'capitanes')
       and not exists (
           select 1 from public.balance_movimientos m
            where m.reserva_id = a.reserva_id and m.user_id = a.user_id)
),
anuladas as (
    update public.autorizaciones_cobro a
       set vigente = false
      from sin_pagar s
     where a.id = s.id
    returning s.reserva_id, s.user_id
),
reabiertas as (
    update public.reserva_participantes rp
       set monto_autorizado = null,
           autorizado_at = null,
           estado = case when rp.rol = 'organizador' then rp.estado else 'pendiente' end
      from (select distinct reserva_id, user_id from anuladas) x
     where rp.reserva_id = x.reserva_id and rp.user_id = x.user_id
    returning rp.reserva_id, rp.user_id
)
insert into public.notifications (user_id, type, title, body, data)
select distinct user_id, 'reserva_recordatorio_pago', 'Vuelve a poner tu parte',
       'Cambió cómo se paga una reserva entre varios: ahora tu parte se paga al unirte, desde tu saldo. '
       || 'Vuelve a ponerla para seguir en el grupo.',
       jsonb_build_object('reservaId', reserva_id)
  from reabiertas;
