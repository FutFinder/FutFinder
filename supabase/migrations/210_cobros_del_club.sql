-- =============================================================
-- 210. COBROS DEL CLUB: QUIÉN PAGÓ, QUIÉN DEBE Y EL RECORDATORIO
--
-- Tercera etapa del Premium de clubes
-- (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
--
-- Cuando uno puso la plata de la cancha por todos, en la nómina final se
-- marca QUIÉN pagó, CUÁNTO le debe cada uno y, por jugador, «pagó» o
-- «debe». Los «debe» se acumulan a favor de quien puso la plata:
--
--     Te deben
--     Diego — $8.000 (2 partidos)
--
-- y esa persona —y nadie más— puede mandarle un recordatorio que llega
-- como push. FutFinder no mueve esa plata: sólo lleva la cuenta.
--
-- QUÉ HACE
--
-- 1. `club_nominas.pagador_id` y `monto_por_persona`;
--    `club_nomina_jugadores.pago` ('pagado' | 'debe' | null). Null = no
--    aplica: no hubo pagador, no asistió, o es el propio pagador.
--
-- 2. `guardar_nomina_final` gana `p_cobro jsonb`:
--      null                         → no toca el cobro (una versión vieja
--                                     de la app que no lo manda no lo borra)
--      {"pagador_id": null}         → quita el cobro
--      {"pagador_id": X, "monto_por_persona": N} → lo fija
--    y por fila acepta `pago`; si la fila no trae la llave, conserva la que
--    había. Por eso ya no borra y reinserta: hace upsert y borra sólo a
--    quien salió de la nómina. Se reemplaza la de 4 argumentos por la de 5
--    (con valor por omisión): PostgREST la sigue resolviendo con 4.
--
-- 3. `nomina_final_club` devuelve además el cobro, el `pago` de cada fila,
--    la cuota del partido (`precio_cuota`, para proponer el monto) y la
--    lista de integrantes que pueden ser el pagador.
--
-- 4. `cobros_club(club)`: «Te deben» (lo que le deben a quien pregunta) y
--    «Debes» (lo que quien pregunta le debe a otros), con el detalle por
--    partido y cuándo se mandó el último recordatorio. Cada uno ve SÓLO lo
--    suyo: la deuda entre dos personas no la ve el resto del club.
--
-- 5. `marcar_deuda_pagada(club, deudor, partido)`: quien puso la plata
--    marca que le pagaron (un partido, o todo si el partido va null).
--
-- 6. `recordar_deuda(club, deudor)`: quien puso la plata le manda un
--    aviso `club_cobro_recordatorio` al deudor. Es manual, nunca
--    automático. Uno cada 12 horas por pareja: es un tope contra el
--    hostigamiento, no un recordatorio programado.
--
-- PREMIUM: todo esto vive dentro de la nómina final, así que sin Premium
-- se oculta igual que las estadísticas (los datos no se borran) y no se
-- puede ni marcar ni recordar.
--
-- La deuda cuenta en nóminas guardadas, cerradas o no: es un hecho, no
-- una estadística.
--
-- Un tipo de aviso nuevo va también en `notificationPreferences.js`,
-- `pushLogic.ts` (send-push), `NotificationCard.js` y
-- `notificationTargets.js`.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/210_cobros_del_club_test.sql
-- =============================================================

-- ── 1. Columnas y tabla de recordatorios ──────────────────────
alter table public.club_nominas
    add column if not exists pagador_id uuid references auth.users(id) on delete set null,
    add column if not exists monto_por_persona integer;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'club_nominas_monto_check') then
        alter table public.club_nominas add constraint club_nominas_monto_check
            check (monto_por_persona is null or monto_por_persona between 1 and 200000);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'club_nominas_cobro_completo') then
        alter table public.club_nominas add constraint club_nominas_cobro_completo
            check ((pagador_id is null) = (monto_por_persona is null));
    end if;
end;
$$;

alter table public.club_nomina_jugadores
    add column if not exists pago text;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'club_nomina_jugadores_pago_check') then
        alter table public.club_nomina_jugadores add constraint club_nomina_jugadores_pago_check
            check (pago is null or pago in ('pagado', 'debe'));
    end if;
end;
$$;

create index if not exists club_nominas_pagador on public.club_nominas (pagador_id) where pagador_id is not null;
create index if not exists club_nomina_jugadores_debe on public.club_nomina_jugadores (user_id) where pago = 'debe';

create table if not exists public.club_recordatorios_cobro (
    id          uuid primary key default gen_random_uuid(),
    club_id     uuid not null references public.clubs(id) on delete cascade,
    pagador_id  uuid not null references auth.users(id) on delete cascade,
    deudor_id   uuid not null references auth.users(id) on delete cascade,
    monto       integer not null,
    created_at  timestamptz not null default now()
);
create index if not exists club_recordatorios_cobro_pareja
    on public.club_recordatorios_cobro (club_id, pagador_id, deudor_id, created_at desc);

alter table public.club_recordatorios_cobro enable row level security;
revoke all on public.club_recordatorios_cobro from public, anon, authenticated;

-- ── 2. El tipo de aviso ───────────────────────────────────────
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array[
    'match_join', 'friend_request', 'moderacion', 'friend_accept', 'message_new', 'match_reminder',
    'match_rate', 'join_request', 'join_approved', 'join_rejected', 'match_cancelled',
    'match_updated', 'match_slot_free', 'waitlist_turn', 'match_left', 'match_attendance',
    'club_request', 'club_request_accepted', 'club_request_rejected', 'club_member_joined',
    'club_member_left', 'club_invite_accepted', 'club_challenge', 'club_challenge_accepted',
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
    'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio']::text[]));

-- ── 3. Leer la nómina, ahora con el cobro ─────────────────────
create or replace function public.nomina_final_club(p_match_id uuid, p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_rol text;
    v_plan text;
    v_m record;
    v_res record;
    v_nomina record;
    v_filas jsonb;
    v_integrantes jsonb;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select rol into v_rol from public.club_members
     where club_id = p_club_id and user_id = v_uid;
    if v_rol is null then
        raise exception 'No eres integrante de este club' using errcode = '42501';
    end if;

    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        return jsonb_build_object('premium', false);
    end if;

    select m.id, m.hora, m.estado, m.club_local_id, m.club_visitante_id, m.precio_cuota
      into v_m
      from public.matches m
     where m.id = p_match_id and p_club_id in (m.club_local_id, m.club_visitante_id);
    if not found then
        raise exception 'Ese partido no es de tu club' using errcode = 'P0002';
    end if;

    select goles_local, goles_visitante into v_res
      from public.club_match_results
     where match_id = p_match_id and estado = 'confirmado'
     limit 1;

    select n.cerrada_at, n.editada_at, n.pagador_id, n.monto_por_persona, p.username as pagador_username
      into v_nomina
      from public.club_nominas n
      left join public.profiles p on p.id = n.pagador_id
     where n.match_id = p_match_id and n.club_id = p_club_id;

    with inscritos as (
        select a.id_jugador as user_id, (a.estado <> 'no_asistio') as asistio
          from public.attendees a
         where a.id_partido = p_match_id
           and a.club_id = p_club_id
           and a.estado in ('inscrito', 'confirmado_gps', 'no_asistio')
    ),
    filas as (
        select j.user_id, j.asistio, j.goles, j.asistencias, j.amarillas, j.rojas, j.mvp, j.pago
          from public.club_nomina_jugadores j
         where j.match_id = p_match_id and j.club_id = p_club_id
        union all
        select i.user_id, i.asistio, 0, 0, 0, 0, false, null::text
          from inscritos i
         where not exists (
             select 1 from public.club_nomina_jugadores j
              where j.match_id = p_match_id and j.club_id = p_club_id and j.user_id = i.user_id
         )
    )
    select coalesce(jsonb_agg(jsonb_build_object(
               'user_id', f.user_id,
               'username', p.username,
               'foto_url', p.foto_url,
               'asistio', f.asistio,
               'goles', f.goles,
               'asistencias', f.asistencias,
               'amarillas', f.amarillas,
               'rojas', f.rojas,
               'mvp', f.mvp,
               'pago', f.pago
           ) order by lower(p.username)), '[]'::jsonb)
      into v_filas
      from filas f
      join public.profiles p on p.id = f.user_id;

    -- Quién puede figurar como el que puso la plata: cualquier integrante.
    select coalesce(jsonb_agg(jsonb_build_object('user_id', cm.user_id, 'username', p.username, 'rol', cm.rol)
               order by (cm.rol = 'admin') desc, (cm.rol = 'capitan') desc, lower(p.username)), '[]'::jsonb)
      into v_integrantes
      from public.club_members cm
      join public.profiles p on p.id = cm.user_id
     where cm.club_id = p_club_id;

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'yo', v_uid,
        'jugado', v_m.estado <> 'cancelado' and v_m.hora <= now(),
        'hora', v_m.hora,
        'es_local', v_m.club_local_id = p_club_id,
        'rival_id', case when v_m.club_local_id = p_club_id then v_m.club_visitante_id else v_m.club_local_id end,
        'rival_nombre', (select nombre from public.clubs
                          where id = case when v_m.club_local_id = p_club_id
                                          then v_m.club_visitante_id else v_m.club_local_id end),
        'goles_a_favor', case when v_res is null then null
                              when v_m.club_local_id = p_club_id then v_res.goles_local
                              else v_res.goles_visitante end,
        'goles_en_contra', case when v_res is null then null
                                when v_m.club_local_id = p_club_id then v_res.goles_visitante
                                else v_res.goles_local end,
        'cerrada_at', v_nomina.cerrada_at,
        'editada_at', v_nomina.editada_at,
        'precio_cuota', v_m.precio_cuota,
        'pagador_id', v_nomina.pagador_id,
        'pagador_username', v_nomina.pagador_username,
        'monto_por_persona', v_nomina.monto_por_persona,
        'integrantes', v_integrantes,
        'filas', v_filas
    );
end;
$$;

revoke all on function public.nomina_final_club(uuid, uuid) from public, anon;
grant execute on function public.nomina_final_club(uuid, uuid) to authenticated;

-- ── 4. Guardar la nómina, ahora con el cobro ──────────────────
drop function if exists public.guardar_nomina_final(uuid, uuid, jsonb, boolean);

create or replace function public.guardar_nomina_final(
    p_match_id uuid,
    p_club_id uuid,
    p_filas jsonb,
    p_cerrar boolean default false,
    p_cobro jsonb default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_rol text;
    v_plan text;
    v_f jsonb;
    v_user uuid;
    v_mvps integer := 0;
    v_n integer;
    v_pagador uuid;
    v_monto integer;
    v_tocar_cobro boolean := p_cobro is not null;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select rol into v_rol from public.club_members
     where club_id = p_club_id and user_id = v_uid;
    if v_rol is null or v_rol not in ('admin', 'capitan') then
        raise exception 'Sólo administradores y capitanes completan la nómina' using errcode = '42501';
    end if;

    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        raise exception 'La nómina final es parte de Premium' using errcode = '42501';
    end if;

    if not public.partido_jugado_del_club(p_match_id, p_club_id) then
        raise exception 'Ese partido no es de tu club o todavía no se juega' using errcode = 'check_violation';
    end if;

    if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
        raise exception 'La nómina viene vacía o mal armada' using errcode = 'check_violation';
    end if;

    -- El cobro, si viene.
    if v_tocar_cobro then
        if jsonb_typeof(p_cobro) <> 'object' then
            raise exception 'El cobro viene mal armado' using errcode = 'check_violation';
        end if;
        begin
            v_pagador := nullif(p_cobro ->> 'pagador_id', '')::uuid;
            v_monto := (p_cobro ->> 'monto_por_persona')::integer;
        exception when others then
            raise exception 'El cobro viene mal armado' using errcode = 'check_violation';
        end;
        if v_pagador is null then
            v_monto := null;
        else
            if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = v_pagador) then
                raise exception 'Quien puso la plata tiene que ser del club' using errcode = 'check_violation';
            end if;
            if v_monto is null or v_monto < 1 or v_monto > 200000 then
                raise exception 'El monto por persona tiene que ser entre $1 y $200.000' using errcode = 'check_violation';
            end if;
        end if;
    end if;

    -- Validar las filas antes de escribir nada.
    for v_f in select * from jsonb_array_elements(p_filas) loop
        begin
            v_user := (v_f ->> 'user_id')::uuid;
        exception when others then
            raise exception 'Hay un jugador sin identificar en la nómina' using errcode = 'check_violation';
        end;
        if v_user is null then
            raise exception 'Hay un jugador sin identificar en la nómina' using errcode = 'check_violation';
        end if;
        if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = v_user)
           and not exists (select 1 from public.attendees
                            where id_partido = p_match_id and club_id = p_club_id and id_jugador = v_user) then
            raise exception 'Hay un jugador que no es del club ni estaba inscrito' using errcode = 'check_violation';
        end if;
        if coalesce((v_f ->> 'mvp')::boolean, false) then
            v_mvps := v_mvps + 1;
            if not coalesce((v_f ->> 'asistio')::boolean, true) then
                raise exception 'El MVP tiene que haber asistido' using errcode = 'check_violation';
            end if;
        end if;
        if v_f ? 'pago' and v_f ->> 'pago' is not null and v_f ->> 'pago' not in ('pagado', 'debe') then
            raise exception 'El pago de un jugador viene mal armado' using errcode = 'check_violation';
        end if;
    end loop;

    if v_mvps > 1 then
        raise exception 'Sólo puede haber un MVP por partido' using errcode = 'check_violation';
    end if;

    select count(*) - count(distinct (e ->> 'user_id')) into v_n from jsonb_array_elements(p_filas) e;
    if v_n > 0 then
        raise exception 'Un jugador aparece dos veces en la nómina' using errcode = 'check_violation';
    end if;

    insert into public.club_nominas (match_id, club_id, editada_at, editada_por, cerrada_at, cerrada_por,
                                     pagador_id, monto_por_persona)
    values (p_match_id, p_club_id, now(), v_uid,
            case when p_cerrar then now() end, case when p_cerrar then v_uid end,
            case when v_tocar_cobro then v_pagador end, case when v_tocar_cobro then v_monto end)
    on conflict (match_id, club_id) do update
        set editada_at = now(),
            editada_por = v_uid,
            cerrada_at = case when p_cerrar then coalesce(public.club_nominas.cerrada_at, now())
                              else public.club_nominas.cerrada_at end,
            cerrada_por = case when p_cerrar then coalesce(public.club_nominas.cerrada_por, v_uid)
                               else public.club_nominas.cerrada_por end,
            pagador_id = case when v_tocar_cobro then v_pagador else public.club_nominas.pagador_id end,
            monto_por_persona = case when v_tocar_cobro then v_monto else public.club_nominas.monto_por_persona end;

    -- El pagador vigente, haya venido o no en esta llamada.
    select pagador_id into v_pagador from public.club_nominas
     where match_id = p_match_id and club_id = p_club_id;

    -- Quien salió de la nómina se va; el resto se actualiza en su lugar,
    -- para conservar el `pago` de quien no lo trae.
    delete from public.club_nomina_jugadores j
     where j.match_id = p_match_id and j.club_id = p_club_id
       and not exists (select 1 from jsonb_array_elements(p_filas) e
                        where (e ->> 'user_id')::uuid = j.user_id);

    -- El MVP anterior se suelta primero: el índice único no espera al final
    -- de la sentencia, y pasar el MVP de uno a otro chocaría a mitad.
    update public.club_nomina_jugadores set mvp = false
     where match_id = p_match_id and club_id = p_club_id and mvp;

    insert into public.club_nomina_jugadores
        (match_id, club_id, user_id, asistio, goles, asistencias, amarillas, rojas, mvp, pago)
    select p_match_id, p_club_id, (e ->> 'user_id')::uuid, a.asistio,
           case when a.asistio then coalesce((e ->> 'goles')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'asistencias')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'amarillas')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'rojas')::smallint, 0) else 0 end,
           a.asistio and coalesce((e ->> 'mvp')::boolean, false),
           case when e ? 'pago' then e ->> 'pago' end
      from jsonb_array_elements(p_filas) e
      cross join lateral (select coalesce((e ->> 'asistio')::boolean, true) as asistio) a
    on conflict (match_id, club_id, user_id) do update
        set asistio = excluded.asistio,
            goles = excluded.goles,
            asistencias = excluded.asistencias,
            amarillas = excluded.amarillas,
            rojas = excluded.rojas,
            mvp = excluded.mvp,
            pago = case
                when exists (select 1 from jsonb_array_elements(p_filas) e2
                              where (e2 ->> 'user_id')::uuid = excluded.user_id and e2 ? 'pago')
                then excluded.pago
                else public.club_nomina_jugadores.pago
            end;

    -- El pago sólo tiene sentido con pagador, para quien asistió y no es
    -- el propio pagador. Lo demás queda en null, venga lo que venga.
    update public.club_nomina_jugadores
       set pago = null
     where match_id = p_match_id and club_id = p_club_id
       and pago is not null
       and (v_pagador is null or not asistio or user_id = v_pagador);

    return jsonb_build_object(
        'ok', true,
        'cerrada', (select cerrada_at is not null from public.club_nominas
                     where match_id = p_match_id and club_id = p_club_id)
    );
end;
$$;

revoke all on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb) from public, anon;
grant execute on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb) to authenticated;

-- ── 5. «Te deben» y «Debes» ───────────────────────────────────
create or replace function public.cobros_club(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_plan text;
    v_te_deben jsonb;
    v_debes jsonb;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = v_uid) then
        raise exception 'No eres integrante de este club' using errcode = '42501';
    end if;

    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        return jsonb_build_object('premium', false);
    end if;

    with deudas as (
        select n.pagador_id, j.user_id as deudor_id, n.monto_por_persona as monto,
               m.id as match_id, m.hora,
               (select nombre from public.clubs
                 where id = case when m.club_local_id = p_club_id
                                 then m.club_visitante_id else m.club_local_id end) as rival_nombre
          from public.club_nomina_jugadores j
          join public.club_nominas n on n.match_id = j.match_id and n.club_id = j.club_id
          join public.matches m on m.id = j.match_id
         where j.club_id = p_club_id
           and j.pago = 'debe'
           and n.pagador_id is not null
           and n.monto_por_persona is not null
    )
    select coalesce(jsonb_agg(x order by x.total desc, lower(x.username)), '[]'::jsonb)
      into v_te_deben
      from (
        select d.deudor_id as user_id, p.username,
               sum(d.monto)::int as total,
               count(*)::int as partidos,
               (select max(r.created_at) from public.club_recordatorios_cobro r
                 where r.club_id = p_club_id and r.pagador_id = v_uid and r.deudor_id = d.deudor_id) as ultimo_recordatorio_at,
               jsonb_agg(jsonb_build_object('match_id', d.match_id, 'hora', d.hora,
                                            'rival_nombre', d.rival_nombre, 'monto', d.monto)
                         order by d.hora desc) as detalle
          from deudas d
          join public.profiles p on p.id = d.deudor_id
         where d.pagador_id = v_uid
         group by d.deudor_id, p.username
      ) x;

    with deudas as (
        select n.pagador_id, n.monto_por_persona as monto, m.id as match_id, m.hora,
               (select nombre from public.clubs
                 where id = case when m.club_local_id = p_club_id
                                 then m.club_visitante_id else m.club_local_id end) as rival_nombre
          from public.club_nomina_jugadores j
          join public.club_nominas n on n.match_id = j.match_id and n.club_id = j.club_id
          join public.matches m on m.id = j.match_id
         where j.club_id = p_club_id
           and j.user_id = v_uid
           and j.pago = 'debe'
           and n.pagador_id is not null
           and n.monto_por_persona is not null
    )
    select coalesce(jsonb_agg(x order by x.total desc, lower(x.username)), '[]'::jsonb)
      into v_debes
      from (
        select d.pagador_id as user_id, p.username,
               sum(d.monto)::int as total,
               count(*)::int as partidos,
               jsonb_agg(jsonb_build_object('match_id', d.match_id, 'hora', d.hora,
                                            'rival_nombre', d.rival_nombre, 'monto', d.monto)
                         order by d.hora desc) as detalle
          from deudas d
          join public.profiles p on p.id = d.pagador_id
         group by d.pagador_id, p.username
      ) x;

    return jsonb_build_object('premium', true, 'te_deben', v_te_deben, 'debes', v_debes);
end;
$$;

revoke all on function public.cobros_club(uuid) from public, anon;
grant execute on function public.cobros_club(uuid) to authenticated;

-- ── 6. Marcar que te pagaron ──────────────────────────────────
create or replace function public.marcar_deuda_pagada(
    p_club_id uuid,
    p_deudor_id uuid,
    p_match_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_plan text;
    v_n integer;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        raise exception 'Los cobros son parte de Premium' using errcode = '42501';
    end if;

    -- Sólo lo que le deben a quien llama: la condición sobre el pagador
    -- ES el permiso.
    update public.club_nomina_jugadores j
       set pago = 'pagado'
      from public.club_nominas n
     where n.match_id = j.match_id and n.club_id = j.club_id
       and j.club_id = p_club_id
       and j.user_id = p_deudor_id
       and j.pago = 'debe'
       and n.pagador_id = v_uid
       and (p_match_id is null or j.match_id = p_match_id);
    get diagnostics v_n = row_count;

    if v_n = 0 then
        raise exception 'No hay una deuda contigo que marcar' using errcode = 'P0002';
    end if;

    return jsonb_build_object('ok', true, 'partidos', v_n);
end;
$$;

revoke all on function public.marcar_deuda_pagada(uuid, uuid, uuid) from public, anon;
grant execute on function public.marcar_deuda_pagada(uuid, uuid, uuid) to authenticated;

-- ── 7. El recordatorio ────────────────────────────────────────
create or replace function public.recordar_deuda(p_club_id uuid, p_deudor_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_plan text;
    v_club_nombre text;
    v_yo text;
    v_total integer;
    v_partidos integer;
    v_ultimo timestamptz;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    select plan, nombre into v_plan, v_club_nombre from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        raise exception 'Los cobros son parte de Premium' using errcode = '42501';
    end if;

    select coalesce(sum(n.monto_por_persona), 0)::int, count(*)::int
      into v_total, v_partidos
      from public.club_nomina_jugadores j
      join public.club_nominas n on n.match_id = j.match_id and n.club_id = j.club_id
     where j.club_id = p_club_id
       and j.user_id = p_deudor_id
       and j.pago = 'debe'
       and n.pagador_id = v_uid;

    if v_partidos = 0 then
        raise exception 'Esa persona no te debe nada en este club' using errcode = 'P0002';
    end if;

    -- Un tope contra el hostigamiento, no un recordatorio programado.
    select max(created_at) into v_ultimo
      from public.club_recordatorios_cobro
     where club_id = p_club_id and pagador_id = v_uid and deudor_id = p_deudor_id;
    if v_ultimo is not null and v_ultimo > now() - interval '12 hours' then
        raise exception 'Ya le recordaste hace poco. Puedes volver a hacerlo en unas horas.'
            using errcode = 'check_violation';
    end if;

    insert into public.club_recordatorios_cobro (club_id, pagador_id, deudor_id, monto)
    values (p_club_id, v_uid, p_deudor_id, v_total);

    select username into v_yo from public.profiles where id = v_uid;

    insert into public.notifications (user_id, type, title, body, data)
    values (
        p_deudor_id,
        'club_cobro_recordatorio',
        '💸 ' || coalesce('@' || v_yo, 'Un compañero') || ' te recuerda una deuda',
        'Le debes $' || replace(to_char(v_total, 'FM999G999G999'), ',', '.') || ' de '
            || v_partidos || case when v_partidos = 1 then ' partido' else ' partidos' end
            || ' de ' || coalesce(v_club_nombre, 'tu club') || '.',
        jsonb_build_object('clubId', p_club_id, 'pagadorId', v_uid, 'monto', v_total, 'partidos', v_partidos)
    );

    return jsonb_build_object('ok', true, 'monto', v_total, 'partidos', v_partidos);
end;
$$;

revoke all on function public.recordar_deuda(uuid, uuid) from public, anon;
grant execute on function public.recordar_deuda(uuid, uuid) to authenticated;
