-- =============================================================
-- 211. RESUMEN DEL PARTIDO Y LOGROS DEL CLUB (PREMIUM)
--
-- Cuarta etapa del Premium de clubes
-- (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
--
-- 1. RESUMEN: al CERRAR por primera vez la nómina final de un partido,
--    llega al chat del club una tarjeta: «Ganamos 5-3 vs X · Goles: Pedro
--    2, Juan 2 · MVP: Pedro». Sólo la primera vez: corregir una nómina ya
--    cerrada no vuelve a publicar.
--
-- 2. LOGROS: insignias del club (primera victoria, racha de 3 y de 5
--    victorias, 5 invicto, 10/25/50 partidos, valla invicta, goleada,
--    hat-trick). Se calculan con la historia del club y se guardan la
--    primera vez que se cumplen; cada logro nuevo se anuncia en el chat
--    del club con su tarjeta. Se evalúan al cerrar una nómina y al
--    confirmarse un resultado.
--
-- 3. RACHA: `estadisticas_club_premium` devuelve la racha actual de
--    victorias (el fueguito sale desde 3) y los logros obtenidos.
--
-- CÓMO VA LA TARJETA EN EL CHAT: `messages.tarjeta jsonb`. El `content`
-- lleva el mismo resumen en texto, así que una versión vieja de la app lo
-- muestra como un mensaje normal y nadie pierde la información. La
-- tarjeta SÓLO la escribe el servidor: `authenticated` tiene INSERT y
-- UPDATE sobre toda la tabla, así que un disparador SIN `security
-- definer` (corre con el rol de quien escribe, como el de la 115) la
-- borra en un INSERT y la conserva en un UPDATE cuando quien escribe es
-- el cliente. Las funciones de abajo son `security definer` y escriben
-- como `postgres`, que el disparador deja pasar.
--
-- QUIÉN FIRMA EL MENSAJE: `messages.sender_id` es NOT NULL. El resumen lo
-- firma quien cerró la nómina (es su acción). Un logro que nace de
-- confirmar un resultado lo firma el administrador más antiguo del club:
-- la app lo dibuja como tarjeta del club, no como burbuja de una persona.
--
-- PREMIUM: sin Premium no se publica nada ni se evalúan logros; lo ya
-- obtenido no se borra. `estadisticas_club_premium` sigue ocultándolo.
--
-- NADA DE ESTO PUEDE ROMPER LO QUE LO DISPARA: confirmar un resultado o
-- cerrar una nómina. La publicación va en su propio bloque con
-- `exception when others`: si falla, el resultado y la nómina quedan
-- igual y sólo se pierde el anuncio.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/211_resumen_y_logros_del_club_test.sql
-- =============================================================

-- ── 1. La tarjeta del mensaje ─────────────────────────────────
alter table public.messages add column if not exists tarjeta jsonb;

comment on column public.messages.tarjeta is
    'Tarjeta del club (resumen de partido, logro). Sólo la escribe el servidor (211); el content lleva el mismo texto para versiones viejas.';

-- SIN security definer, a propósito: current_user tiene que ser el rol
-- de quien escribe.
create or replace function public.messages_tarjeta_solo_servidor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if current_user in ('authenticated', 'anon') then
        if tg_op = 'INSERT' then
            new.tarjeta := null;
        else
            new.tarjeta := old.tarjeta;
        end if;
    end if;
    return new;
end;
$$;

revoke all on function public.messages_tarjeta_solo_servidor() from public, anon, authenticated;

drop trigger if exists trg_messages_tarjeta_solo_servidor on public.messages;
create trigger trg_messages_tarjeta_solo_servidor
    before insert or update on public.messages
    for each row execute function public.messages_tarjeta_solo_servidor();

-- ── 2. Logros ─────────────────────────────────────────────────
create table if not exists public.club_logros (
    club_id      uuid not null references public.clubs(id) on delete cascade,
    codigo       text not null,
    obtenido_at  timestamptz not null default now(),
    match_id     uuid references public.matches(id) on delete set null,
    primary key (club_id, codigo)
);

alter table public.club_logros enable row level security;
revoke all on public.club_logros from public, anon, authenticated;

comment on table public.club_logros is
    'Logros del club (Premium, 211). Los calcula y guarda evaluar_logros_club(); el texto lo pone la app según el código.';

-- El título que va en el `content` del anuncio (la app dibuja el suyo
-- desde `codigo`, así que corregir la redacción no exige migrar filas).
create or replace function public.titulo_logro(p_codigo text)
returns text
language sql
immutable
set search_path = public
as $$
    select case p_codigo
        when 'primera_victoria' then '🥇 Primera victoria'
        when 'racha_3'          then '🔥 Racha de 3 victorias'
        when 'racha_5'          then '🔥 Racha de 5 victorias'
        when 'invicto_5'        then '🛡️ 5 partidos invicto'
        when 'partidos_10'      then '⚽ 10 partidos jugados'
        when 'partidos_25'      then '⚽ 25 partidos jugados'
        when 'partidos_50'      then '⚽ 50 partidos jugados'
        when 'valla_invicta'    then '🧤 Valla invicta'
        when 'goleada'          then '💥 Goleada'
        when 'hat_trick'        then '🎩 Hat-trick'
        else p_codigo
    end;
$$;

revoke all on function public.titulo_logro(text) from public, anon, authenticated;

-- Los partidos con resultado confirmado del club, en orden, con su
-- desenlace desde el punto de vista del club.
create or replace function public.resultados_del_club(p_club_id uuid)
returns table (match_id uuid, hora timestamptz, gf integer, gc integer, desenlace text)
language sql
stable
security definer
set search_path = public
as $$
    select m.id, m.hora,
           case when m.club_local_id = p_club_id then r.goles_local else r.goles_visitante end,
           case when m.club_local_id = p_club_id then r.goles_visitante else r.goles_local end,
           case
               when r.goles_local = r.goles_visitante then 'E'
               when (m.club_local_id = p_club_id) = (r.goles_local > r.goles_visitante) then 'V'
               else 'D'
           end
      from public.matches m
      join public.club_match_results r on r.match_id = m.id and r.estado = 'confirmado'
     where p_club_id in (m.club_local_id, m.club_visitante_id)
       and m.estado <> 'cancelado'
     order by m.hora, m.id;
$$;

revoke all on function public.resultados_del_club(uuid) from public, anon, authenticated;

-- Racha actual de victorias (las últimas, seguidas).
create or replace function public.racha_actual_club(p_club_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_r record;
    v_n integer := 0;
begin
    for v_r in select * from public.resultados_del_club(p_club_id) order by hora desc, match_id desc loop
        exit when v_r.desenlace <> 'V';
        v_n := v_n + 1;
    end loop;
    return v_n;
end;
$$;

revoke all on function public.racha_actual_club(uuid) from public, anon, authenticated;

-- Calcula los logros que el club YA cumple, con el partido en que se
-- cumplieron. No escribe nada.
create or replace function public.logros_cumplidos_club(p_club_id uuid)
returns table (codigo text, match_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_r record;
    v_jugados integer := 0;
    v_racha integer := 0;
    v_invicto integer := 0;
    v_hat uuid;
    v_ya_gano boolean := false;
    v_ya_valla boolean := false;
    v_ya_goleada boolean := false;
begin
    for v_r in select * from public.resultados_del_club(p_club_id) loop
        v_jugados := v_jugados + 1;
        if v_r.desenlace = 'V' then v_racha := v_racha + 1; else v_racha := 0; end if;
        if v_r.desenlace <> 'D' then v_invicto := v_invicto + 1; else v_invicto := 0; end if;

        if v_r.desenlace = 'V' and not v_ya_gano then
            v_ya_gano := true;
            codigo := 'primera_victoria'; match_id := v_r.match_id; return next;
        end if;
        if v_racha = 3 then codigo := 'racha_3'; match_id := v_r.match_id; return next; end if;
        if v_racha = 5 then codigo := 'racha_5'; match_id := v_r.match_id; return next; end if;
        if v_invicto = 5 then codigo := 'invicto_5'; match_id := v_r.match_id; return next; end if;
        if v_jugados = 10 then codigo := 'partidos_10'; match_id := v_r.match_id; return next; end if;
        if v_jugados = 25 then codigo := 'partidos_25'; match_id := v_r.match_id; return next; end if;
        if v_jugados = 50 then codigo := 'partidos_50'; match_id := v_r.match_id; return next; end if;
        if v_r.gc = 0 and v_r.desenlace <> 'D' and not v_ya_valla then
            v_ya_valla := true;
            codigo := 'valla_invicta'; match_id := v_r.match_id; return next;
        end if;
        if v_r.gf - v_r.gc >= 4 and not v_ya_goleada then
            v_ya_goleada := true;
            codigo := 'goleada'; match_id := v_r.match_id; return next;
        end if;
    end loop;

    -- Hat-trick: alguien del club metió 3 o más en una nómina cerrada.
    select j.match_id into v_hat
      from public.club_nomina_jugadores j
      join public.club_nominas n on n.match_id = j.match_id and n.club_id = j.club_id
      join public.matches m on m.id = j.match_id
     where j.club_id = p_club_id and j.goles >= 3 and n.cerrada_at is not null
     order by m.hora
     limit 1;
    if v_hat is not null then
        codigo := 'hat_trick'; match_id := v_hat; return next;
    end if;
end;
$$;

revoke all on function public.logros_cumplidos_club(uuid) from public, anon, authenticated;

-- Escribe una tarjeta en el chat del club firmada por `p_firma`.
-- `messages_force_server_fields` pone `sender_id := auth.uid()`, y quien
-- dispara (por ejemplo, el admin del club RIVAL que confirma un resultado)
-- puede no ser del club. Por eso, durante el INSERT, el `sub` del JWT de
-- la transacción pasa a ser `p_firma` y después se repone tal cual.
create or replace function public.insertar_tarjeta_club(p_club_id uuid, p_firma uuid, p_content text, p_tarjeta jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_claims text := current_setting('request.jwt.claims', true);
    v_sub text := current_setting('request.jwt.claim.sub', true);
    v_nuevos jsonb;
begin
    v_nuevos := coalesce(nullif(v_claims, '')::jsonb, '{}'::jsonb)
                || jsonb_build_object('sub', p_firma::text, 'role', 'authenticated');
    perform set_config('request.jwt.claims', v_nuevos::text, true);
    perform set_config('request.jwt.claim.sub', p_firma::text, true);
    begin
        insert into public.messages (sender_id, club_id, content, tarjeta)
        values (p_firma, p_club_id, left(p_content, 1000), p_tarjeta);
    exception when others then
        perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
        perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
        raise;
    end;
    perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
end;
$$;

revoke all on function public.insertar_tarjeta_club(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- Guarda los logros nuevos y los anuncia en el chat del club. Devuelve
-- cuántos logros nuevos hubo. Sin Premium no hace nada.
create or replace function public.evaluar_logros_club(p_club_id uuid, p_firma uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_plan text;
    v_firma uuid;
    v_nuevo record;
    v_n integer := 0;
begin
    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        return 0;
    end if;

    -- Quien firma: el que actuó si es del club; si no, el admin más antiguo.
    select user_id into v_firma from public.club_members
     where club_id = p_club_id and user_id = p_firma;
    if v_firma is null then
        select user_id into v_firma from public.club_members
         where club_id = p_club_id and rol = 'admin'
         order by joined_at, user_id
         limit 1;
    end if;

    for v_nuevo in
        insert into public.club_logros (club_id, codigo, match_id)
        select distinct on (c.codigo) p_club_id, c.codigo, c.match_id
          from public.logros_cumplidos_club(p_club_id) c
        on conflict (club_id, codigo) do nothing
        returning codigo, match_id
    loop
        v_n := v_n + 1;
        if v_firma is not null then
            perform public.insertar_tarjeta_club(
                p_club_id,
                v_firma,
                '🏆 Logro del club: ' || public.titulo_logro(v_nuevo.codigo),
                jsonb_build_object('tipo', 'logro', 'codigo', v_nuevo.codigo, 'match_id', v_nuevo.match_id)
            );
        end if;
    end loop;

    return v_n;
end;
$$;

revoke all on function public.evaluar_logros_club(uuid, uuid) from public, anon, authenticated;

-- ── 3. El resumen del partido ─────────────────────────────────
create or replace function public.publicar_resumen_partido(p_match_id uuid, p_club_id uuid, p_firma uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_m record;
    v_res record;
    v_rival text;
    v_gf integer;
    v_gc integer;
    v_goleadores jsonb;
    v_asistidores jsonb;
    v_mvp text;
    v_asistieron integer;
    v_racha integer;
    v_texto text;
begin
    select m.club_local_id, m.club_visitante_id into v_m from public.matches m where m.id = p_match_id;
    select nombre into v_rival from public.clubs
     where id = case when v_m.club_local_id = p_club_id then v_m.club_visitante_id else v_m.club_local_id end;

    select goles_local, goles_visitante into v_res from public.club_match_results
     where match_id = p_match_id and estado = 'confirmado' limit 1;
    if found then
        v_gf := case when v_m.club_local_id = p_club_id then v_res.goles_local else v_res.goles_visitante end;
        v_gc := case when v_m.club_local_id = p_club_id then v_res.goles_visitante else v_res.goles_local end;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('username', p.username, 'n', j.goles)
                              order by j.goles desc, lower(p.username)), '[]'::jsonb)
      into v_goleadores
      from public.club_nomina_jugadores j join public.profiles p on p.id = j.user_id
     where j.match_id = p_match_id and j.club_id = p_club_id and j.goles > 0;

    select coalesce(jsonb_agg(jsonb_build_object('username', p.username, 'n', j.asistencias)
                              order by j.asistencias desc, lower(p.username)), '[]'::jsonb)
      into v_asistidores
      from public.club_nomina_jugadores j join public.profiles p on p.id = j.user_id
     where j.match_id = p_match_id and j.club_id = p_club_id and j.asistencias > 0;

    select p.username into v_mvp
      from public.club_nomina_jugadores j join public.profiles p on p.id = j.user_id
     where j.match_id = p_match_id and j.club_id = p_club_id and j.mvp
     limit 1;

    select count(*) into v_asistieron from public.club_nomina_jugadores
     where match_id = p_match_id and club_id = p_club_id and asistio;

    v_racha := public.racha_actual_club(p_club_id);

    v_texto := '📋 Resumen del partido vs ' || coalesce(v_rival, 'el rival') || E'\n'
        || case
               when v_gf is null then 'Marcador por confirmar'
               when v_gf > v_gc then 'Ganamos ' || v_gf || '-' || v_gc
               when v_gf < v_gc then 'Perdimos ' || v_gf || '-' || v_gc
               else 'Empatamos ' || v_gf || '-' || v_gc
           end
        || case when jsonb_array_length(v_goleadores) > 0 then E'\n⚽ Goles: '
               || (select string_agg(g ->> 'username' || ' ' || (g ->> 'n'), ', ') from jsonb_array_elements(v_goleadores) g)
               else '' end
        || case when jsonb_array_length(v_asistidores) > 0 then E'\n🅰️ Asistencias: '
               || (select string_agg(a ->> 'username' || ' ' || (a ->> 'n'), ', ') from jsonb_array_elements(v_asistidores) a)
               else '' end
        || case when v_mvp is not null then E'\n⭐ MVP: ' || v_mvp else '' end
        || case when v_racha >= 3 then E'\n🔥 ' || v_racha || ' victorias seguidas' else '' end;

    perform public.insertar_tarjeta_club(
        p_club_id,
        p_firma,
        v_texto,
        jsonb_build_object(
            'tipo', 'resumen_partido',
            'match_id', p_match_id,
            'rival_nombre', v_rival,
            'goles_a_favor', v_gf,
            'goles_en_contra', v_gc,
            'goleadores', v_goleadores,
            'asistidores', v_asistidores,
            'mvp', v_mvp,
            'asistieron', v_asistieron,
            'racha', v_racha
        )
    );
end;
$$;

revoke all on function public.publicar_resumen_partido(uuid, uuid, uuid) from public, anon, authenticated;

-- ── 4. Guardar la nómina publica el resumen al cerrarla ───────
-- Mismo cuerpo que la 210 más el bloque final: si esta llamada CIERRA la
-- nómina por primera vez, publica el resumen y evalúa los logros.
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
    v_estaba_cerrada boolean;
    v_cerrada boolean;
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

    select cerrada_at is not null into v_estaba_cerrada from public.club_nominas
     where match_id = p_match_id and club_id = p_club_id;
    v_estaba_cerrada := coalesce(v_estaba_cerrada, false);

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

    select pagador_id into v_pagador from public.club_nominas
     where match_id = p_match_id and club_id = p_club_id;

    delete from public.club_nomina_jugadores j
     where j.match_id = p_match_id and j.club_id = p_club_id
       and not exists (select 1 from jsonb_array_elements(p_filas) e
                        where (e ->> 'user_id')::uuid = j.user_id);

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

    update public.club_nomina_jugadores
       set pago = null
     where match_id = p_match_id and club_id = p_club_id
       and pago is not null
       and (v_pagador is null or not asistio or user_id = v_pagador);

    select cerrada_at is not null into v_cerrada from public.club_nominas
     where match_id = p_match_id and club_id = p_club_id;

    -- 211: la primera vez que se cierra, el resumen al chat y los logros.
    -- Un fallo acá no deshace la nómina: sólo se pierde el anuncio.
    if v_cerrada and not v_estaba_cerrada then
        begin
            perform public.publicar_resumen_partido(p_match_id, p_club_id, v_uid);
            perform public.evaluar_logros_club(p_club_id, v_uid);
        exception when others then
            raise warning 'guardar_nomina_final: no se pudo publicar el resumen (%)', sqlerrm;
        end;
    end if;

    return jsonb_build_object('ok', true, 'cerrada', v_cerrada);
end;
$$;

revoke all on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb) from public, anon;
grant execute on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb) to authenticated;

-- ── 5. Confirmar un resultado evalúa los logros de los dos clubes ─
create or replace function public.logros_al_confirmar_resultado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.estado = 'confirmado' and old.estado is distinct from 'confirmado' then
        begin
            perform public.evaluar_logros_club(new.club_local_id, new.confirmado_por);
            perform public.evaluar_logros_club(new.club_visitante_id, new.confirmado_por);
        exception when others then
            raise warning 'logros_al_confirmar_resultado: %', sqlerrm;
        end;
    end if;
    return new;
end;
$$;

revoke all on function public.logros_al_confirmar_resultado() from public, anon, authenticated;

drop trigger if exists trg_logros_al_confirmar_resultado on public.club_match_results;
create trigger trg_logros_al_confirmar_resultado
    after update of estado on public.club_match_results
    for each row execute function public.logros_al_confirmar_resultado();

-- ── 6. Estadísticas: racha y logros ───────────────────────────
-- Mismo cuerpo que la 209 más `racha` y `logros`.
create or replace function public.estadisticas_club_premium(p_club_id uuid)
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
    v_jugadores jsonb;
    v_partidos jsonb;
    v_logros jsonb;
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
        return jsonb_build_object('premium', false, 'puede_editar', v_rol in ('admin', 'capitan'));
    end if;

    select coalesce(jsonb_agg(x order by x.goles desc, x.asistencias desc, lower(x.username)), '[]'::jsonb)
      into v_jugadores
      from (
        select cm.user_id, p.username, p.foto_url,
               count(*) filter (where n.match_id is not null and j.asistio)::int as partidos,
               count(n.match_id)::int as convocados,
               coalesce(sum(j.goles) filter (where n.match_id is not null), 0)::int as goles,
               coalesce(sum(j.asistencias) filter (where n.match_id is not null), 0)::int as asistencias,
               coalesce(sum(j.amarillas) filter (where n.match_id is not null), 0)::int as amarillas,
               coalesce(sum(j.rojas) filter (where n.match_id is not null), 0)::int as rojas,
               count(*) filter (where n.match_id is not null and j.mvp)::int as mvps
          from public.club_members cm
          join public.profiles p on p.id = cm.user_id
          left join public.club_nomina_jugadores j
                 on j.club_id = cm.club_id and j.user_id = cm.user_id
          left join public.club_nominas n
                 on n.match_id = j.match_id and n.club_id = j.club_id and n.cerrada_at is not null
         where cm.club_id = p_club_id
         group by cm.user_id, p.username, p.foto_url
      ) x;

    select coalesce(jsonb_agg(y order by y.hora desc), '[]'::jsonb)
      into v_partidos
      from (
        select m.id as match_id, m.hora,
               (select nombre from public.clubs
                 where id = case when m.club_local_id = p_club_id
                                 then m.club_visitante_id else m.club_local_id end) as rival_nombre,
               case when m.club_local_id = p_club_id then r.goles_local else r.goles_visitante end as goles_a_favor,
               case when m.club_local_id = p_club_id then r.goles_visitante else r.goles_local end as goles_en_contra,
               case when n.cerrada_at is not null then 'cerrada'
                    when n.match_id is not null then 'borrador'
                    else 'pendiente' end as nomina
          from public.matches m
          left join public.club_match_results r on r.match_id = m.id and r.estado = 'confirmado'
          left join public.club_nominas n on n.match_id = m.id and n.club_id = p_club_id
         where p_club_id in (m.club_local_id, m.club_visitante_id)
           and m.estado <> 'cancelado'
           and m.hora <= now()
         order by m.hora desc
         limit 20
      ) y;

    select coalesce(jsonb_agg(jsonb_build_object('codigo', l.codigo, 'obtenido_at', l.obtenido_at)
                              order by l.obtenido_at, l.codigo), '[]'::jsonb)
      into v_logros
      from public.club_logros l
     where l.club_id = p_club_id;

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'jugadores', v_jugadores,
        'partidos', v_partidos,
        'racha', public.racha_actual_club(p_club_id),
        'logros', v_logros
    );
end;
$$;

revoke all on function public.estadisticas_club_premium(uuid) from public, anon;
grant execute on function public.estadisticas_club_premium(uuid) to authenticated;
