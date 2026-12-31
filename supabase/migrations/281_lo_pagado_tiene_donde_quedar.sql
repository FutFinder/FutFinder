-- =============================================================
-- 281. LO PAGADO SIEMPRE TIENE DÓNDE QUEDAR
--
--   · Si el recinto cierra una hora, los grupos que se armaban ahí se cierran
--     y lo pagado vuelve. Antes de cobrar se mira que la hora siga libre.
--   · Un pago que llega cuando la cuenta ya no existe queda «por devolver».
--   · Cancelar la cancha de un desafío se le pide al otro club, una vez, y
--     quien pide siempre tiene un club.
--   · En un desafío los dos capitanes son de los dos clubes.
--   · Un pago guarda en qué ambiente de la pasarela se hizo.
--
-- Cada función parte de su cuerpo vigente (base al 2026-12-31).
-- Pruebas: supabase/tests/281_lo_pagado_tiene_donde_quedar_test.sql
-- =============================================================

-- ── Pagos: ambiente y última consulta ────────────────────────

alter table public.pagos
  add column if not exists ambiente text,
  add column if not exists conciliado_at timestamptz;
alter table public.pagos drop constraint if exists pagos_ambiente_check;
alter table public.pagos add constraint pagos_ambiente_check
  check (ambiente is null or ambiente in ('sandbox', 'produccion'));
comment on column public.pagos.ambiente is
  'Ambiente de la pasarela en que se creó el cobro. Un pago de sandbox no es dinero.';
comment on column public.pagos.conciliado_at is
  'Última vez que se le preguntó a la pasarela por este pendiente.';
create index if not exists pagos_por_conciliar_idx
  on public.pagos (conciliado_at nulls first, created_at) where estado = 'pendiente';

-- ── ¿La hora de esta reserva sigue libre? ────────────────────

create or replace function public._hora_perdida(p_reserva public.reservas)
returns text language sql stable security definer set search_path = public as $function$
  select case
    when exists (
      select 1 from public.reservas r
       where r.cancha_id = p_reserva.cancha_id
         and r.fecha = p_reserva.fecha
         and r.estado = 'confirmada'
         and r.id <> p_reserva.id
         and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, p_reserva.hora_inicio, p_reserva.hora_fin)
    ) then 'ocupado'
    -- El mismo motivo que una cancha apagada: las apps instaladas lo conocen.
    when public.slot_bloqueado(p_reserva.cancha_id, p_reserva.fecha, p_reserva.hora_inicio, p_reserva.hora_fin)
      then 'cancha_no_disponible'
  end;
$function$;
revoke all on function public._hora_perdida(public.reservas) from public, anon, authenticated;

-- Cierra una reserva que ya no se puede confirmar: devuelve lo pagado y avisa.
create or replace function public._cerrar_reserva_sin_hora(p_reserva_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $function$
declare
  v_titulo text := case when p_motivo = 'ocupado' then 'Otro grupo tomó la hora'
                        else 'La cancha ya no está disponible' end;
  v_cuerpo text := case when p_motivo = 'ocupado' then 'Otro grupo confirmó ese horario antes que el tuyo.'
                        else 'El recinto dejó de ofrecer esa hora.' end;
  v_uid uuid;
  v_avisados uuid[] := '{}';
begin
  perform 1 from public.reservas
    where id = p_reserva_id and estado in ('armando', 'procesando') for update;
  if not found then return; end if;

  for v_uid in
    select distinct user_id from public.balance_movimientos
     where reserva_id = p_reserva_id and user_id is not null
  loop
    if public.devolver_parte_reserva(p_reserva_id, v_uid, v_titulo, v_cuerpo) > 0 then
      v_avisados := v_avisados || v_uid;
    end if;
  end loop;
  select v_avisados || coalesce(array_agg(user_id), '{}') into v_avisados
    from public.pagos where reserva_id = p_reserva_id and estado = 'pagado' and user_id is not null;
  perform public.reversar_pagos_de_reserva(p_reserva_id, v_titulo,
    v_cuerpo || ' Te devolvemos tu pago a la misma tarjeta.');

  update public.reservas set estado = 'rechazada' where id = p_reserva_id;

  -- A quien no había pagado también: seguía esperando a los demás.
  insert into public.notifications (user_id, type, title, body, data)
  select u.uid, 'reserva_cancelada', v_titulo, v_cuerpo || ' No se te cobró nada.',
         jsonb_build_object('reservaId', p_reserva_id)
    from (select organizador_id as uid from public.reservas where id = p_reserva_id
          union
          select user_id from public.reserva_participantes
           where reserva_id = p_reserva_id and estado <> 'rechazado') u
   where u.uid is not null
     and u.uid is distinct from auth.uid()
     and not (u.uid = any (v_avisados));
end;
$function$;
revoke all on function public._cerrar_reserva_sin_hora(uuid, text) from public, anon, authenticated;

-- ── El recinto cierra una hora ───────────────────────────────

create or replace function public.tg_bloqueo_cierra_grupos()
returns trigger language plpgsql security definer set search_path = public as $function$
declare
  v_id uuid;
  v_ids uuid[];
begin
  -- Primero las filas y después el candado del día, el mismo orden que al
  -- confirmar: así los dos caminos no se esperan el uno al otro.
  select array_agg(t.id) into v_ids from (
    select r.id from public.reservas r
     where r.cancha_id = new.cancha_id and r.fecha = new.fecha
       and r.estado in ('armando', 'procesando')
       and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, new.hora_inicio, new.hora_fin)
     order by r.id for update) t;
  perform pg_advisory_xact_lock(hashtextextended('cancha_dia:' || new.cancha_id::text || '|' || new.fecha::text, 0));

  -- Pudo confirmarse una mientras se esperaba.
  if exists (
    select 1 from public.reservas r
     where r.id = any (coalesce(v_ids, '{}')) and r.estado = 'confirmada'
  ) then
    raise exception 'Ese horario tiene una reserva confirmada: cancélala antes de bloquearlo';
  end if;

  foreach v_id in array coalesce(v_ids, '{}') loop
    perform public._cerrar_reserva_sin_hora(v_id, 'cancha_no_disponible');
  end loop;
  return null;
end;
$function$;
revoke all on function public.tg_bloqueo_cierra_grupos() from public, anon, authenticated;
drop trigger if exists trg_bloqueo_cierra_grupos on public.cancha_bloqueos;
create trigger trg_bloqueo_cierra_grupos
  after insert or update of cancha_id, fecha, hora_inicio, hora_fin on public.cancha_bloqueos
  for each row execute function public.tg_bloqueo_cierra_grupos();

-- ── Pagar una parte ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.autorizar_cobro_reserva(p_reserva_id uuid, p_monto integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    v_uid uuid;
    v_perdida text;
    v_ya_pago boolean := false;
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
        if v_participante.estado = 'rechazado' then
            return json_build_object('ok', false, 'reason', 'invitacion_rechazada');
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
        -- 270: quien rechazó no paga. Su cupo pudo pasar a otra persona, y con
        -- una parte de más el grupo no se confirmaba nunca.
        if v_participante.estado = 'rechazado' then
            return json_build_object('ok', false, 'reason', 'invitacion_rechazada');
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
            -- 281: y si ya están todos, este toque reintenta confirmar.
            v_ya_pago := true;
        end if;
        -- Un resto de un pago anterior (no debería quedar) se devuelve antes
        -- de cobrar de nuevo: nunca dos partes de la misma persona.
        if v_pagado > 0 and not v_ya_pago then
            perform public.devolver_parte_reserva(p_reserva_id, v_me, null, null);
        end if;

        -- 281: si la hora ya es de otro grupo o el recinto la cerró, no se
        -- cobra, y lo que los demás pusieron vuelve ahora.
        v_perdida := public._hora_perdida(v_reserva);
        if v_perdida is not null then
            perform public._cerrar_reserva_sin_hora(p_reserva_id, v_perdida);
            return json_build_object('ok', false, 'reason', v_perdida);
        end if;

        -- ── 229: ¿la cancha se sigue ofreciendo? Antes de cobrar ──
        -- Si el recinto apagó la cancha (`activa`) o se despublicó
        -- (`publicado`), el grupo ya no se puede confirmar (228). No se cobra
        -- esta parte, y el grupo se cierra ahora devolviendo lo que los demás
        -- ya pusieron, igual que la 228: dejarlo abierto sólo retiene ese
        -- dinero hasta que venza la hora. Mismo `for share` que la 228.
        perform 1
           from public.canchas_reservables k
           join public.complejos c on c.id = k.complejo_id
          where k.id = v_reserva.cancha_id and k.activa and c.publicado and public.recinto_recibe_reservas(c.id)
            for share of k, c;
        if not found then
            for v_uid in
                select distinct user_id from public.balance_movimientos where reserva_id = p_reserva_id
            loop
                perform public.devolver_parte_reserva(
                    p_reserva_id, v_uid,
                    'La cancha ya no está disponible',
                    'El recinto dejó de ofrecer esa cancha antes de que se completara la reserva.');
            end loop;
            update public.reservas set estado = 'rechazada' where id = p_reserva_id;
            return json_build_object('ok', false, 'reason', 'cancha_no_disponible');
        end if;

        -- El saldo se mira con el candado del pagador (178): dos reservas del
        -- mismo jugador no gastan el mismo saldo a la vez.
        if not v_ya_pago then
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
            -- 281: si no se confirmó porque la hora se perdió en este mismo
            -- momento, el grupo se cierra y todo vuelve.
            if not coalesce((v_confirmacion->>'ok')::boolean, false) then
                v_perdida := public._hora_perdida(v_reserva);
                if v_perdida is not null then
                    perform public._cerrar_reserva_sin_hora(p_reserva_id, v_perdida);
                    return json_build_object('ok', false, 'reason', v_perdida);
                end if;
            end if;
        end if;
    end if;

    return json_build_object(
        'ok', true,
        'monto', p_monto,
        'ya_pagado', v_ya_pago,
        'confirmacion', v_confirmacion,
        'confirmada', coalesce((v_confirmacion->>'ok')::boolean, false)
    );
end;
$function$;

-- ── Confirmar ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.confirmar_reserva_interna(p_reserva_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    v_perdida text;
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
      where k.id = v_reserva.cancha_id and k.activa and c.publicado and public.recinto_recibe_reservas(c.id)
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

    -- 281: la hora la cerró el recinto, o se cruza con otra ya confirmada.
    v_perdida := public._hora_perdida(v_reserva);
    if v_perdida is not null then
        if v_reserva.modalidad <> 'completa' then
            perform public._cerrar_reserva_sin_hora(p_reserva_id, v_perdida);
        end if;
        return json_build_object('ok', false, 'reason', v_perdida);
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
$function$;

CREATE OR REPLACE FUNCTION public.tg_cerrar_grupos_del_bloque()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_otra record;
    v_uid uuid;
begin
    for v_otra in
        select r.id
          from public.reservas r
         where r.cancha_id = new.cancha_id
           and r.fecha = new.fecha
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, new.hora_inicio, new.hora_fin)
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
$function$;

-- ── Los avisos de la pasarela ────────────────────────────────

CREATE OR REPLACE FUNCTION public.confirmar_pago(p_orden_comercio text, p_referencia text DEFAULT NULL::text, p_datos jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

    -- 281: la cuenta se eliminó antes de que llegara el pago. No hay saldo al
    -- que acreditarlo ni a quién avisarle: queda por devolver a la tarjeta.
    if v_pago.user_id is null then
        update public.pagos
           set estado = 'reversar', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb),
               reversa_nota = 'El pago llegó después de que la cuenta se eliminó'
         where id = v_pago.id;
        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'reversar',
                                 'reason', 'cuenta_eliminada');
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
               datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb)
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

        -- 281: sin hora que tomar, la reserva se cierra: dejarla «por pagar»
        -- ofrecía pagar algo que ya no se puede confirmar.
        if v_pagada->>'reason' in ('ocupado', 'cancha_no_disponible') then
            update public.reservas set estado = 'rechazada'
             where id = v_pago.para_reserva_id and estado in ('armando', 'procesando');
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

    v_ocupado := public._hora_perdida(v_reserva) is not distinct from 'ocupado';

    -- 228: la cancha se apagó o el recinto se despublicó después de crear
    -- la reserva. Con `for share`, igual que en `confirmar_reserva_interna`.
    perform 1
       from public.canchas_reservables k
       join public.complejos c on c.id = k.complejo_id
      where k.id = v_reserva.cancha_id and k.activa and c.publicado and public.recinto_recibe_reservas(c.id)
        for share of k, c;
    v_no_disponible := not found
        or public._hora_perdida(v_reserva) is not distinct from 'cancha_no_disponible';

    if v_ocupado or v_no_disponible or v_reserva.estado not in ('armando', 'procesando') then
        -- Pagó y no hay cancha. Este pago queda para devolver…
        update public.pagos
           set estado = 'reversar', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb)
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
           datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb)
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
$function$;

CREATE OR REPLACE FUNCTION public.pago_cobrado_sin_reserva(p_orden_comercio text, p_referencia text, p_datos jsonb, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pago public.pagos;
begin
  select * into v_pago from public.pagos where orden_comercio = p_orden_comercio for update;
  if v_pago.id is null then
    return json_build_object('ok', false, 'reason', 'Orden desconocida');
  end if;
  -- Idempotente: Flow reintenta el aviso.
  if v_pago.estado in ('pagado', 'reversar', 'reversado') then
    return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_pago.estado);
  end if;

  update public.pagos
     set estado = 'reversar',
         pagado_at = coalesce(pagado_at, now()),
         actualizado_at = now(),
         referencia_externa = coalesce(p_referencia, referencia_externa),
         datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb),
         reversa_nota = left(coalesce(p_motivo, 'Cobro sin reserva que confirmar'), 500)
   where id = v_pago.id;

  if v_pago.user_id is not null then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_pago.user_id, 'reserva_cancelada', 'Te devolveremos un pago',
            case when v_pago.reserva_id is null
              then 'Recibimos un pago con tarjeta para cargar saldo que no pudimos acreditar. '
                   || 'Quedó registrado para devolverte el dinero a la misma tarjeta con la que pagaste.'
              else 'Recibimos un pago con tarjeta que no pudimos asociar a tu reserva. '
                   || 'Quedó registrado para devolución a la misma tarjeta con la que pagaste.'
            end,
            jsonb_build_object('reservaId', v_pago.reserva_id, 'pagoId', v_pago.id));
  end if;

  return json_build_object('ok', true, 'resultado', 'reversar', 'pago_id', v_pago.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechazar_pago(p_orden_comercio text, p_estado text DEFAULT 'fallido'::text, p_datos jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_pago public.pagos;
begin
    if p_estado not in ('fallido', 'expirado') then
        raise exception 'Estado inválido para un pago rechazado: %', p_estado;
    end if;

    select * into v_pago from public.pagos
     where orden_comercio = p_orden_comercio for update;
    if v_pago.id is null then
        return json_build_object('ok', false, 'reason', 'Orden desconocida');
    end if;
    -- Un pago ya cobrado NO se marca como fallido por un aviso tardío.
    if v_pago.estado <> 'pendiente' then
        return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_pago.estado);
    end if;

    update public.pagos
       set estado = p_estado, actualizado_at = now(),
           datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb)
     where id = v_pago.id;

    return json_build_object('ok', true, 'estado', p_estado);
end;
$function$;

CREATE OR REPLACE FUNCTION public.anotar_referencia_pago(p_orden_comercio text, p_referencia text, p_datos jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    update public.pagos
       set referencia_externa = p_referencia,
           datos = coalesce(datos, '{}'::jsonb) || coalesce(p_datos, '{}'::jsonb),
           ambiente = coalesce(p_datos->>'ambiente', ambiente),
           actualizado_at = now()
     where orden_comercio = p_orden_comercio
       and estado = 'pendiente';
    if not found then
        return json_build_object('ok', false, 'reason', 'No hay un pago pendiente con esa orden');
    end if;
    return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reversar_pagos_de_reserva(p_reserva_id uuid, p_titulo text, p_cuerpo text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_pago record;
    v_n integer := 0;
begin
    for v_pago in
        select id, user_id from public.pagos
         where reserva_id = p_reserva_id and estado = 'pagado'
         for update
    loop
        update public.pagos
           set estado = 'reversar', actualizado_at = now()
         where id = v_pago.id;

        insert into public.notifications (user_id, type, title, body, data)
        select v_pago.user_id, 'reserva_cancelada', p_titulo, p_cuerpo,
               jsonb_build_object('reservaId', p_reserva_id, 'pagoId', v_pago.id)
         where v_pago.user_id is not null;

        v_n := v_n + 1;
    end loop;
    return v_n;
end;
$function$;

-- ── Cargar para pagar una reserva: cada rechazo con su código ─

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
  v_perdida text;
begin
  if v_me is null then
    return json_build_object('ok', false, 'reason', 'No autenticado');
  end if;

  if p_para_reserva is not null then
    -- La carga es para pagar ESTA reserva: el monto lo calcula la base.
    select * into v_reserva from public.reservas where id = p_para_reserva;
    if v_reserva.id is null then
      return json_build_object('ok', false, 'reason', 'Esa reserva no existe', 'codigo', 'reserva_cerrada');
    end if;
    if v_reserva.organizador_id <> v_me then
      return json_build_object('ok', false, 'reason', 'Solo quien organiza paga esta reserva', 'codigo', 'reserva_cerrada');
    end if;
    if v_reserva.estado = 'confirmada' then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya está pagada', 'codigo', 'ya_pagada');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
      return json_build_object('ok', false, 'reason', 'Esta reserva ya no se puede pagar', 'codigo', 'reserva_cerrada');
    end if;
    if v_reserva.modalidad <> 'completa' or v_reserva.medio_pago <> 'balance' or v_reserva.total_jugador is null then
      return json_build_object('ok', false, 'reason', 'Esta reserva no se paga completa con saldo', 'codigo', 'reserva_cerrada');
    end if;
    if public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) <= now() then
      return json_build_object('ok', false, 'reason', 'Esa hora ya pasó', 'codigo', 'hora_pasada');
    end if;
    v_perdida := public._hora_perdida(v_reserva);
    if v_perdida is not null then
      return json_build_object('ok', false,
        'reason', case when v_perdida = 'ocupado' then 'Otro grupo tomó ese horario'
                       else 'El recinto dejó de ofrecer esa hora. No se te cobró nada.' end,
        'codigo', v_perdida);
    end if;
    -- 229: no se arma un cobro en Flow para una cancha que el recinto apagó
    -- o un recinto despublicado: al acreditar no se podría pagar (228) y el
    -- dinero quedaría en el saldo sin que la persona lo quisiera ahí.
    -- `reason` es el texto que `cargar-saldo` muestra tal cual; el motivo
    -- va en `codigo`, como `saldo_alcanza`.
    if not exists (
      select 1 from public.canchas_reservables k
        join public.complejos c on c.id = k.complejo_id
       where k.id = v_reserva.cancha_id and k.activa and c.publicado and public.recinto_recibe_reservas(c.id)
    ) then
      return json_build_object('ok', false,
                               'reason', 'El recinto dejó de ofrecer esa cancha. No se te cobró nada.',
                               'codigo', 'cancha_no_disponible');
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
    return json_build_object('ok', false, 'codigo', 'tope', 'reason',
      case when p_para_reserva is not null and v_reserva.total_jugador > (v_lim->>'saldo_maximo')::int
        then 'Con tarjeta o saldo se pueden pagar reservas de hasta '
             || public.monto_clp_texto((v_lim->>'saldo_maximo')::int) || ' por persona. Divide esta cancha con otros.'
        when p_para_reserva is not null
        then 'Para esta reserva hay que cargar ' || public.monto_clp_texto(v_monto)
             || ' y el máximo por carga es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
             || '. Carga una parte primero desde tu saldo.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_lim->>'maximo')::int)
      end);
  end if;

  v_cupo := public.cupo_de_carga(v_me);
  if v_monto > (v_cupo->>'puede_cargar_hasta')::int then
    return json_build_object('ok', false, 'codigo', 'tope', 'reason',
      case when p_para_reserva is not null and v_reserva.total_jugador > (v_lim->>'saldo_maximo')::int
        then 'Con tarjeta o saldo se pueden pagar reservas de hasta '
             || public.monto_clp_texto((v_lim->>'saldo_maximo')::int) || ' por persona. Divide esta cancha con otros.'
      when p_para_reserva is not null and v_cupo->>'limita' = 'dia'
        then 'Para esta reserva faltan ' || public.monto_clp_texto(v_monto) || ' y hoy puedes cargar hasta '
             || public.monto_clp_texto((v_cupo->>'puede_cargar_hasta')::int)
             || '. Divídela con otros o inténtalo mañana.'
      else case v_cupo->>'limita'
        when 'saldo' then 'Tu saldo no puede pasar de ' || public.monto_clp_texto((v_cupo->>'saldo_maximo')::int)
                          || '. Puedes cargar hasta ' || public.monto_clp_texto((v_cupo->>'puede_cargar_hasta')::int) || ' ahora.'
        when 'intentos' then 'Hubo varios pagos rechazados hoy. Por seguridad, no se pueden hacer más cargas hasta mañana.'
        when 'dia' then 'Llegaste al límite de carga de hoy (' || public.monto_clp_texto((v_cupo->>'tope_diario')::int)
                        || '). Inténtalo mañana o con un monto menor.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_cupo->>'maximo')::int)
      end end,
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

-- ── Borrar la cuenta ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_saldo     bigint;
  v_r         record;
  v_heredero  uuid;
  v_correo    constant text := 'futfindercl@gmail.com';
begin
  if v_uid is null then
    raise exception 'Inicia sesión para borrar tu cuenta.';
  end if;

  -- Dos borrados a la vez de la misma cuenta (doble toque) no se pisan.
  perform pg_advisory_xact_lock(hashtext('delete_my_account:' || v_uid::text));
  if not exists (select 1 from auth.users where id = v_uid) then
    return;
  end if;

  -- ── Lo que no deja borrar ──
  select coalesce(sum(monto), 0) into v_saldo
    from public.balance_movimientos where user_id = v_uid;
  if v_saldo > 0 then
    raise exception 'Tienes $% de saldo a favor. Escríbenos a % para devolvértelo antes de borrar tu cuenta.',
      replace(to_char(v_saldo, 'FM999,999,999'), ',', '.'), v_correo;
  end if;

  if exists (
    select 1
      from public.reservas r
     where r.estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(r.fecha, r.hora_inicio) > now()
       and (exists (select 1 from public.balance_movimientos b
                     where b.reserva_id = r.id and b.user_id = v_uid and b.tipo = 'cobro_reserva')
            or exists (select 1 from public.pagos p
                        where p.reserva_id = r.id and p.user_id = v_uid and p.estado = 'pagado'))
  ) then
    raise exception 'Tienes reservas por jugar que ya pagaste. Cancélalas desde «Mis reservas» para que te devolvamos tu parte, o espera a jugarlas, y después borra tu cuenta.';
  end if;

  for v_r in
    select c.nombre
      from public.complejo_admins a
      join public.complejos c on c.id = a.complejo_id
     where a.user_id = v_uid
       and not exists (select 1 from public.complejo_admins o
                        where o.complejo_id = a.complejo_id and o.user_id <> v_uid and (a.rol <> 'dueño' or o.rol = 'dueño'))
     limit 1
  loop
    raise exception 'Eres la única persona a cargo del recinto «%». Escríbenos a % para traspasarlo antes de borrar tu cuenta.',
      v_r.nombre, v_correo;
  end loop;

  -- 281: un cobro abierto en la pasarela puede pagarse en cualquier momento.
  -- El enlace dura 15 minutos; pasado ese rato ya no frena el borrado (y si
  -- aun así llegara, `confirmar_pago` lo deja por devolver).
  if exists (
    select 1 from public.pagos
     where user_id = v_uid and estado = 'pendiente' and referencia_externa is not null
       and actualizado_at > now() - interval '20 minutes'
  ) then
    raise exception 'Tienes un pago con tarjeta en curso. Espera unos minutos a que termine y vuelve a intentarlo.';
  end if;
  update public.pagos set estado = 'expirado', actualizado_at = now()
   where user_id = v_uid and estado = 'pendiente' and referencia_externa is null;

  -- ── Lo que está por venir se cierra con aviso ──

  -- Sus partidos abiertos (no los de clubes: ésos son de los dos clubes y
  -- siguen, sin organizador). `cancel_match` avisa a inscritos y a la lista
  -- de espera, y libera la cancha si había reserva.
  for v_r in
    select id from public.matches
     where id_organizador = v_uid
       and challenge_proposal_id is null
       and estado in ('abierto', 'lleno')
       and hora > now()
  loop
    update public.matches set motivo_cancelacion = 'El organizador eliminó su cuenta.' where id = v_r.id;
    perform public.cancel_match(v_r.id, 'otro');
  end loop;

  -- Sale de los partidos ajenos que vienen, devolviendo el cupo (la cascada
  -- borraría la fila sin devolverlo). Un rechazo no frena el borrado.
  for v_r in
    select m.id, m.challenge_proposal_id is not null as de_club
      from public.attendees a
      join public.matches m on m.id = a.id_partido
     where a.id_jugador = v_uid
       and m.id_organizador is distinct from v_uid
       and m.estado in ('abierto', 'lleno')
       and m.hora > now()
  loop
    begin
      if v_r.de_club then
        perform public.leave_club_match(v_r.id);
      else
        perform public.leave_match(v_r.id);
      end if;
    exception when others then
      null;
    end;
  end loop;

  -- Sus reservas futuras: se cancelan, con devolución a quienes pagaron.
  for v_r in
    select id from public.reservas
     where organizador_id = v_uid
       and estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(fecha, hora_inicio) > now()
  loop
    perform public.cancelar_reserva_interna(v_r.id,
      'La persona que organizaba la reserva eliminó su cuenta, así que la reserva se canceló. Si pagaste tu parte, te la devolvemos.');
  end loop;

  -- Sale de las reservas ajenas que se están armando (igual que
  -- `quitar_participante_reserva`: la autorización se invalida, no se borra).
  update public.autorizaciones_cobro ac
     set vigente = false
    from public.reservas r
   where ac.reserva_id = r.id and ac.user_id = v_uid and ac.vigente
     and r.estado = 'armando';
  delete from public.reserva_participantes rp
   using public.reservas r
   where rp.reserva_id = r.id and rp.user_id = v_uid
     and r.estado = 'armando' and r.organizador_id is distinct from v_uid;

  -- ── Ningún club se queda sin admin ──
  for v_r in
    select m.club_id, c.nombre
      from public.club_members m
      join public.clubs c on c.id = m.club_id
     where m.user_id = v_uid and m.rol = 'admin'
       and not exists (select 1 from public.club_members o
                        where o.club_id = m.club_id and o.user_id <> v_uid and o.rol = 'admin')
       and exists (select 1 from public.club_members o
                    where o.club_id = m.club_id and o.user_id <> v_uid)
  loop
    select o.user_id into v_heredero
      from public.club_members o
     where o.club_id = v_r.club_id and o.user_id <> v_uid
     order by (o.rol = 'capitan') desc, o.joined_at, o.id
     limit 1;
    update public.club_members set rol = 'admin'
     where club_id = v_r.club_id and user_id = v_heredero;
    insert into public.notifications (user_id, type, title, body, data)
    values (v_heredero, 'club_member_left', format('Ahora administras «%s»', v_r.nombre),
            format('Quien administraba «%s» eliminó su cuenta y te dejamos a cargo del club.', v_r.nombre),
            jsonb_build_object('clubId', v_r.club_id));
  end loop;

  -- ── Y la cuenta ──
  insert into public.cuentas_por_limpiar (user_id) values (v_uid)
  on conflict (user_id) do nothing;

  -- El resto lo resuelven las llaves: cascada para lo personal, nulo para lo
  -- contable y lo compartido (sección 1).
  delete from auth.users where id = v_uid;
end;
$function$;

-- ── Cancelar la cancha de un desafío ─────────────────────────

CREATE OR REPLACE FUNCTION public.cancelar_reserva(p_reserva_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_inicio timestamptz;
    v_mi_club_id uuid;
    v_otro_club_id uuid;
    v_puede_desafio boolean;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado not in ('armando', 'procesando', 'confirmada') then
        return json_build_object('ok', false, 'reason', 'Esta reserva ya no se puede cancelar');
    end if;

    select exists (
        select 1 from public.club_members m
         where m.user_id = v_me and m.rol = 'admin'
           and m.club_id in (v_reserva.club_organizador_id, v_reserva.club_rival_id)
    ) into v_puede_desafio;

    if v_reserva.organizador_id is distinct from v_me and not (v_reserva.es_desafio_club and v_puede_desafio) then
        return json_build_object('ok', false, 'reason', 'No puedes cancelar esta reserva');
    end if;

    v_inicio := public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio);
    if v_reserva.estado = 'confirmada' and now() > v_inicio - interval '12 hours' then
        return json_build_object('ok', false, 'reason', 'Ya no se puede cancelar: quedan menos de 12 horas');
    end if;

    -- En un desafío no se cancela de frentón: se le PIDE al otro club.
    -- Cancelarle la cancha al rival por tu cuenta no corresponde.
    if v_reserva.es_desafio_club then
        -- 281: quien reservó pide por el club local, aunque sea capitán y no
        -- administrador. Nunca queda sin club.
        if v_reserva.organizador_id = v_me then
            v_mi_club_id := v_reserva.club_organizador_id;
        else
            select m.club_id into v_mi_club_id
              from public.club_members m
             where m.user_id = v_me and m.rol = 'admin'
               and m.club_id in (v_reserva.club_organizador_id, v_reserva.club_rival_id)
             limit 1;
        end if;

        if v_reserva.cancelacion_estado = 'solicitada' then
            if coalesce(v_reserva.cancelacion_solicitada_por_club_id, v_reserva.club_organizador_id) = v_mi_club_id then
                return json_build_object('ok', false, 'codigo', 'ya_solicitada', 'reason',
                    'Tu club ya pidió cancelar. Falta que responda el otro club.');
            end if;
            -- Los dos clubes quieren cancelar: es un acuerdo.
            return public.cancelar_reserva_interna(p_reserva_id,
                'Los dos clubes pidieron cancelar la reserva del desafío.');
        end if;
        v_otro_club_id := case when v_mi_club_id = v_reserva.club_organizador_id
                                then v_reserva.club_rival_id else v_reserva.club_organizador_id end;

        update public.reservas
           set cancelacion_estado = 'solicitada',
               cancelacion_solicitada_por_club_id = v_mi_club_id
         where id = p_reserva_id;

        insert into public.notifications (user_id, type, title, body, data)
        select m.user_id, 'reserva_cancelacion_solicitada', 'Solicitud de cancelación',
               'El club rival pidió cancelar la reserva de cancha del desafío.',
               jsonb_build_object('reservaId', p_reserva_id)
          from public.club_members m
         where m.rol = 'admin' and m.club_id = v_otro_club_id;

        return json_build_object('ok', true, 'cancelacion_estado', 'solicitada');
    end if;

    return public.cancelar_reserva_interna(p_reserva_id, p_motivo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.responder_cancelacion_desafio(p_reserva_id uuid, p_acepta boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_mi_club_id uuid;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if not v_reserva.es_desafio_club or v_reserva.cancelacion_estado <> 'solicitada' then
        return json_build_object('ok', false, 'reason', 'No hay una solicitud de cancelación pendiente');
    end if;

    -- Responde el club que NO la pidió: el que pidió ya dijo lo suyo.
    select m.club_id into v_mi_club_id
      from public.club_members m
     where m.user_id = v_me and m.rol = 'admin'
       and m.club_id in (v_reserva.club_organizador_id, v_reserva.club_rival_id)
       and m.club_id <> coalesce(v_reserva.cancelacion_solicitada_por_club_id, v_reserva.club_organizador_id)
     limit 1;

    if v_mi_club_id is null then
        return json_build_object('ok', false, 'reason', 'Solo el club que no pidió la cancelación puede responder');
    end if;

    -- 246: la solicitud vence 12 horas antes del partido, el mismo plazo que
    -- para pedirla. Sin esto se aceptaba con el partido ya jugado: se les
    -- devolvía a los dos capitanes y el recinto perdía el cobro.
    if v_reserva.estado = 'confirmada'
       and now() > public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) - interval '12 hours' then
        return json_build_object('ok', false, 'reason',
            'La solicitud venció: quedaban menos de 12 horas para el partido y la cancha sigue reservada');
    end if;

    if not p_acepta then
        update public.reservas set cancelacion_estado = 'rechazada' where id = p_reserva_id;

        -- NUEVO EN LA 101: avisar. Antes el club que pidió cancelar se
        -- quedaba esperando una respuesta que ya había llegado.
        insert into public.notifications (user_id, type, title, body, data)
        select u.uid, 'reserva_cancelacion_rechazada', 'El otro club no quiere cancelar',
               'La cancha del desafío sigue reservada. Hablen y vuelvan a intentarlo si hace falta.',
               jsonb_build_object('reservaId', p_reserva_id)
          from (select m.user_id as uid from public.club_members m
                 where m.rol = 'admin'
                   and m.club_id = coalesce(v_reserva.cancelacion_solicitada_por_club_id, v_reserva.club_organizador_id)
                union
                -- 281: y a quien reservó, si la pidió su club.
                select v_reserva.organizador_id
                 where coalesce(v_reserva.cancelacion_solicitada_por_club_id, v_reserva.club_organizador_id)
                       = v_reserva.club_organizador_id) u
         where u.uid is not null;

        return json_build_object('ok', true, 'cancelacion_estado', 'rechazada');
    end if;

    -- Aceptar es cancelar de verdad: se reusa la misma cola que el resto
    -- —devolver, marcar cancelada, avisar— en vez de repetirla acá.
    return public.cancelar_reserva_interna(
        p_reserva_id,
        'El otro club aceptó cancelar la reserva del desafío.'
    );
end;
$function$;

-- Las que se pidieron sin club las pidió quien reservó.
update public.reservas set cancelacion_solicitada_por_club_id = club_organizador_id
 where es_desafio_club and cancelacion_estado = 'solicitada'
   and cancelacion_solicitada_por_club_id is null;

CREATE OR REPLACE FUNCTION public.cancelar_reserva_interna(p_reserva_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
          -- 281: a quien dijo que no iba no se le avisa.
          select user_id from public.reserva_participantes
           where reserva_id = p_reserva_id and estado <> 'rechazado'
      ) u
     where uid is not null;

    return json_build_object('ok', true, 'reserva_id', p_reserva_id,
                             'tarjeta_por_devolver', v_tarjeta);
end;
$function$;

-- 281: `puedo_cancelar` dice si puede quien pregunta; `puede_cancelar` sigue
-- diciendo si la reserva está a tiempo. Cambia el tipo de retorno: se recrea.
drop function if exists public.mis_reservas(integer);

CREATE OR REPLACE FUNCTION public.mis_reservas(p_limite integer DEFAULT 60)
 RETURNS TABLE(id uuid, fecha date, hora_inicio time without time zone, hora_fin time without time zone, inicio timestamp with time zone, estado text, modalidad text, medio_pago text, precio_total integer, cuota integer, soy_organizador boolean, cancha_id uuid, cancha_nombre text, cancha_tipo text, complejo_id uuid, complejo_nombre text, complejo_direccion text, complejo_comuna text, complejo_foto_url text, complejo_latitud numeric, complejo_longitud numeric, pago_estado text, cobros json, puede_cancelar boolean, cancelacion_hasta timestamp with time zone, n_jugadores integer, cupos integer, listos integer, mi_estado text, es_desafio_club boolean, cancelacion_estado text, puedo_responder_cancelacion boolean, cargo_servicio integer, total_jugador integer, puedo_cancelar boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
begin
    if v_me is null then
        return;
    end if;

    return query
    select r.id,
           r.fecha,
           r.hora_inicio,
           r.hora_fin,
           public.inicio_de_reserva(r.fecha, r.hora_inicio) as inicio,
           r.estado,
           r.modalidad,
           r.medio_pago,
           r.precio_total,
           -- Lo que paga cada uno, con la misma regla que `detalle_reserva`:
           -- la completa entera, capitanes la mitad, jugadores la cuota
           -- congelada. Todo sobre lo que paga el jugador (cancha más cargo).
           case when r.modalidad = 'completa' then r.total_jugador
                when r.modalidad = 'capitanes'
                then ceil(r.total_jugador::numeric / 2)::integer
                else r.cuota end as cuota,
           (r.organizador_id = v_me) as soy_organizador,
           k.id,
           k.nombre,
           k.tipo,
           c.id,
           c.nombre,
           c.direccion,
           c.comuna,
           c.foto_url,
           c.latitud,
           c.longitud,
           (select p.estado from public.pagos p
             where p.reserva_id = r.id
             order by p.created_at desc limit 1) as pago_estado,
           (select coalesce(json_agg(json_build_object('nombre', rc.nombre, 'precio', rc.precio)
                            order by rc.precio), '[]'::json)
              from public.reserva_cobros rc where rc.reserva_id = r.id) as cobros,
           ((r.estado in ('armando', 'procesando')
             or (r.estado = 'confirmada'
                 and now() <= public.inicio_de_reserva(r.fecha, r.hora_inicio) - interval '12 hours'))
            and not (r.es_desafio_club and r.cancelacion_estado = 'solicitada')
           ) as puede_cancelar,
           case when r.estado = 'confirmada'
                then public.inicio_de_reserva(r.fecha, r.hora_inicio) - interval '12 hours'
                else null end as cancelacion_hasta,
           r.n_jugadores,
           case when r.modalidad = 'completa' then 1
                when r.modalidad = 'capitanes' then 2
                else r.n_jugadores end as cupos,
           (select count(*)::integer
              from public.reserva_participantes rp
             where rp.reserva_id = r.id
               and rp.estado = 'aceptado'
               and exists (
                   select 1 from public.autorizaciones_cobro ac
                    where ac.reserva_id = r.id and ac.user_id = rp.user_id
                      and ac.vigente = true
                      and ac.monto = case when r.modalidad = 'capitanes'
                                          then ceil(r.total_jugador::numeric / 2)::integer
                                          else r.cuota end
               )) as listos,
           (select rp.estado from public.reserva_participantes rp
             where rp.reserva_id = r.id and rp.user_id = v_me) as mi_estado,
           r.es_desafio_club,
           r.cancelacion_estado,
           -- Lo calcula el servidor porque el cliente NO puede leer
           -- `club_members` del club ajeno para saber si le toca a él.
           -- Y es el club que NO pidió: el que pidió ya dijo lo suyo.
           (r.es_desafio_club
            and r.cancelacion_estado = 'solicitada'
            and exists (
                select 1 from public.club_members m
                 where m.user_id = v_me and m.rol = 'admin'
                   and m.club_id in (r.club_organizador_id, r.club_rival_id)
                   and m.club_id is distinct from r.cancelacion_solicitada_por_club_id
            )) as puedo_responder_cancelacion,
           r.cargo_servicio,
           r.total_jugador,
           -- Quien reservó y, en un desafío, los admins de los dos clubes.
           ((r.estado in ('armando', 'procesando')
             or (r.estado = 'confirmada'
                 and now() <= public.inicio_de_reserva(r.fecha, r.hora_inicio) - interval '12 hours'))
            and not (r.es_desafio_club and r.cancelacion_estado = 'solicitada')
            and (r.organizador_id is not distinct from v_me
                 or (r.es_desafio_club and exists (
                       select 1 from public.club_members m
                        where m.user_id = v_me and m.rol = 'admin'
                          and m.club_id in (r.club_organizador_id, r.club_rival_id))))
           ) as puedo_cancelar
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
      join public.complejos c on c.id = k.complejo_id
     where r.organizador_id = v_me
        or public.es_participante_de_reserva(r.id, v_me)
        -- UN ADMIN DE CLUB VE LA CANCHA DEL DESAFÍO DE SU CLUB aunque no
        -- juegue. Sin esto, el hueco quedaba a medio tapar: quien tiene que
        -- RESPONDER la cancelación es un `admin`, y quien está DENTRO de la
        -- reserva es el `capitan` — pueden ser dos personas distintas, así
        -- que el admin nunca veía la reserva ni el botón. De paso resuelve
        -- que hoy, si reserva el capitán, el admin del club no ve nada.
        or (r.es_desafio_club and exists (
                select 1 from public.club_members m
                 where m.user_id = v_me and m.rol = 'admin'
                   and m.club_id in (r.club_organizador_id, r.club_rival_id)
            ))
     order by public.inicio_de_reserva(r.fecha, r.hora_inicio) desc
     limit greatest(1, least(coalesce(p_limite, 60), 200));
end;
$function$;

revoke all on function public.mis_reservas(integer) from public, anon;
grant execute on function public.mis_reservas(integer) to authenticated;

CREATE OR REPLACE FUNCTION public.detalle_reserva(p_reserva_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_cuota integer;
    v_necesarios integer;
    v_participantes json;
    v_listos integer;
    v_en_reserva integer;
    v_mi_estado text;
    v_mio_listo boolean;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    -- Security definer: la RLS del que llama no filtra nada acá, así que
    -- el permiso se comprueba a mano o cualquiera lee la nómina de
    -- cualquier reserva con solo tener el id.
    if v_reserva.organizador_id is distinct from v_me
       and not public.es_participante_de_reserva(p_reserva_id, v_me) then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es tuya');
    end if;

    v_cuota := case
        when v_reserva.modalidad = 'completa' then v_reserva.total_jugador
        when v_reserva.modalidad = 'capitanes' then ceil(v_reserva.total_jugador::numeric / 2)::integer
        else v_reserva.cuota end;
    v_necesarios := case
        when v_reserva.modalidad = 'completa' then 1
        when v_reserva.modalidad = 'capitanes' then 2
        else v_reserva.n_jugadores end;

    -- `listo` = aceptó Y su autorización vigente es por la cuota VIGENTE.
    -- Nunca se devuelve el saldo de nadie: la privacidad del Balance es
    -- la regla de la migración 55 y no se relaja para pintar una lista.
    select coalesce(json_agg(json_build_object(
               'user_id', t.user_id,
               'username', t.username,
               'foto_url', t.foto_url,
               'rol', t.rol,
               'estado', t.estado,
               'monto_autorizado', t.monto_autorizado,
               'listo', t.listo,
               'soy_yo', t.user_id = v_me
           ) order by t.rol <> 'organizador', t.username), '[]'::json),
           count(*) filter (where t.listo),
           count(*) filter (where t.estado <> 'rechazado')
      into v_participantes, v_listos, v_en_reserva
      from (
        select rp.user_id, p.username, p.foto_url, rp.rol, rp.estado, rp.monto_autorizado,
               (rp.estado = 'aceptado' and exists (
                   select 1 from public.autorizaciones_cobro ac
                    where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
                      and ac.vigente = true and ac.monto = v_cuota
               )) as listo
          from public.reserva_participantes rp
          join public.profiles p on p.id = rp.user_id
         where rp.reserva_id = p_reserva_id
      ) t;

    select rp.estado,
           (rp.estado = 'aceptado' and exists (
               select 1 from public.autorizaciones_cobro ac
                where ac.reserva_id = p_reserva_id and ac.user_id = v_me
                  and ac.vigente = true and ac.monto = v_cuota))
      into v_mi_estado, v_mio_listo
      from public.reserva_participantes rp
     where rp.reserva_id = p_reserva_id and rp.user_id = v_me;

    return json_build_object(
        'ok', true,
        'reserva', json_build_object(
            'id', v_reserva.id,
            'fecha', v_reserva.fecha,
            'hora_inicio', v_reserva.hora_inicio,
            'hora_fin', v_reserva.hora_fin,
            'inicio', public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio),
            'estado', v_reserva.estado,
            'modalidad', v_reserva.modalidad,
            'medio_pago', v_reserva.medio_pago,
            'precio_total', v_reserva.precio_total,
            'cargo_servicio', v_reserva.cargo_servicio,
            'total_jugador', v_reserva.total_jugador,
            'n_jugadores', v_reserva.n_jugadores,
            'cuota', v_cuota,
            'organizador_id', v_reserva.organizador_id,
            'es_desafio_club', v_reserva.es_desafio_club
        ),
        'cancha', (select json_build_object('id', k.id, 'nombre', k.nombre, 'tipo', k.tipo,
                                            'complejo_id', c.id, 'complejo_nombre', c.nombre,
                                            'complejo_direccion', c.direccion, 'complejo_comuna', c.comuna,
                                            'complejo_foto_url', c.foto_url)
                     from public.canchas_reservables k
                     join public.complejos c on c.id = k.complejo_id
                    where k.id = v_reserva.cancha_id),
        'soy_organizador', v_reserva.organizador_id = v_me,
        'mi_estado', v_mi_estado,
        'mi_listo', coalesce(v_mio_listo, false),
        'participantes', v_participantes,
        'cupos', v_necesarios,
        'listos', coalesce(v_listos, 0),
        'en_reserva', coalesce(v_en_reserva, 0),
        'faltan_invitar', greatest(0, v_necesarios - coalesce(v_en_reserva, 0)),
        'faltan_autorizar', greatest(0, v_necesarios - coalesce(v_listos, 0))
    );
end;
$function$;

-- ── Los capitanes de un desafío ──────────────────────────────

CREATE OR REPLACE FUNCTION public.quitar_participante_reserva(p_reserva_id uuid, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    if v_reserva.es_desafio_club then
        return json_build_object('ok', false, 'reason',
            'En un desafío la otra mitad es del club rival: no se puede sacar a su capitán.');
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
$function$;

CREATE OR REPLACE FUNCTION public.invitar_participante_reserva(p_reserva_id uuid, p_user_id uuid, p_rol text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_nombre text;
    v_ocupados integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_rol not in ('capitan', 'jugador') then
        return json_build_object('ok', false, 'reason', 'Rol inválido');
    end if;
    if p_user_id = v_me then
        return json_build_object('ok', false, 'reason', 'No puedes invitarte a ti mismo');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador invita participantes');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite cambios');
    end if;
    if p_rol = 'capitan' and v_reserva.modalidad <> 'capitanes' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es de modalidad capitanes');
    end if;
    if p_rol = 'jugador' and v_reserva.modalidad <> 'jugadores' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es de modalidad jugadores');
    end if;
    if v_reserva.es_desafio_club and not exists (
        select 1 from public.club_members m
         where m.club_id = v_reserva.club_rival_id and m.user_id = p_user_id
           and m.rol in ('admin', 'capitan')
    ) then
        return json_build_object('ok', false, 'reason',
            'Tiene que ser un capitán o administrador del club rival.');
    end if;
    -- `estado <> 'rechazado'`: la fila del que ya rechazó no puede seguir
    -- ocupando el cupo, o nunca se puede invitar a un reemplazo.
    if p_rol = 'capitan' and exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and rol = 'capitan' and estado <> 'rechazado'
    ) then
        return json_build_object('ok', false, 'reason', 'Ya hay un segundo capitán invitado');
    end if;

    -- El cupo de 'jugadores' (nuevo en la 94). `confirmar_reserva` exige
    -- EXACTAMENTE `n_jugadores` aceptados: si se invita de más y aceptan
    -- de más, la reserva no se puede confirmar nunca y nada lo explica.
    -- Cortar acá deja el error donde la persona lo entiende.
    if p_rol = 'jugador' then
        select count(*) into v_ocupados
          from public.reserva_participantes
         where reserva_id = p_reserva_id and estado <> 'rechazado'
           and user_id <> p_user_id;
        if v_ocupados >= v_reserva.n_jugadores then
            return json_build_object(
                'ok', false, 'reason', 'cupos_llenos',
                'n_jugadores', v_reserva.n_jugadores
            );
        end if;
    end if;

    -- 273: si alguno bloqueó al otro no hay invitación, y volver a invitar a
    -- quien rechaza tiene tope. Reintentar sobre alguien que ya está adentro
    -- no gasta cupo.
    if public.is_blocked_pair(v_me, p_user_id) then
        return json_build_object('ok', false, 'reason', 'No puedes invitar a esta persona');
    end if;
    if not exists (
        select 1 from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = p_user_id and estado <> 'rechazado'
    ) and not (public._limite_de_uso(v_me::text, 'inv_reserva', 60, 3600)
               and public._limite_de_uso(v_me::text, 'inv_reserva:' || p_user_id, 5, 86400)) then
        return json_build_object('ok', false, 'reason',
            'Ya enviaste muchas invitaciones. Prueba de nuevo más tarde.');
    end if;

    insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
    values (p_reserva_id, p_user_id, p_rol, 'pendiente')
    on conflict (reserva_id, user_id) do update
       set estado = 'pendiente', rol = excluded.rol
     where reserva_participantes.estado = 'rechazado';

    -- 270: ya estaba invitado o adentro: no se le avisa otra vez. Volver a
    -- invitar a quien rechazó sí lo deja pendiente (antes no hacía nada).
    if not found then
        return json_build_object('ok', true, 'already', true);
    end if;

    select username into v_nombre from public.profiles where id = v_me;

    insert into public.notifications (user_id, type, title, body, data)
    values (
        p_user_id,
        case when p_rol = 'capitan' then 'reserva_invitacion_capitan' else 'reserva_invitacion_jugador' end,
        case when p_rol = 'capitan' then 'Te invitaron como capitán' else 'Te invitaron a jugar' end,
        coalesce(v_nombre, 'Un jugador') || ' te invitó a una reserva de cancha.',
        jsonb_build_object('reservaId', p_reserva_id)
    );

    return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.soltar_reservas_de_desafio_vencidas()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_id uuid;
    v_soltadas integer := 0;
begin
    -- El disparador de los eventos lee este motivo para decir POR QUÉ se
    -- soltó. Es local a la transacción.
    perform set_config('futfinder.motivo_soltar', 'plazo', true);

    for v_id in
        select r.id
          from public.reservas r
          join public.matches m on m.reserva_id = r.id
         where r.es_desafio_club
           and r.estado in ('armando', 'procesando')
           and public.plazo_de_la_reserva_del_desafio(r.id) < now()
    loop
        -- Este texto le llega a LOS DOS capitanes: no puede decir «el rival».
        perform public.cancelar_reserva_interna(
            v_id,
            'Pasaron los 15 minutos sin las dos mitades pagadas y se soltó la cancha. Si pagaste tu mitad, ya volvió a tu saldo.');
        v_soltadas := v_soltadas + 1;
    end loop;

    return json_build_object('ok', true, 'soltadas', v_soltadas);
end;
$function$;
