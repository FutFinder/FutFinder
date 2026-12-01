-- =============================================================
-- 209. NÓMINA FINAL Y ESTADÍSTICAS DEL CLUB (PREMIUM)
--
-- Segunda etapa del Premium de clubes
-- (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
--
-- Terminado un partido del club, un administrador o un capitán completa la
-- NÓMINA FINAL de SU club: quién asistió, goles, asistencias, amarillas,
-- rojas y el MVP. Lo guardado alimenta las estadísticas del club
-- (goleador, asistidor, MVP, asistencia, tarjetas).
--
-- QUÉ NO ES: no es el resultado de la 48. `proponer_resultado()` marca la
-- asistencia sobre `attendees` y eso SÍ toca la reputación (TrueScore).
-- Esta nómina vive en tablas propias y no alimenta ninguna reputación:
-- pagar Premium no puede dar poder sobre la reputación de otros. Tampoco
-- toca el marcador: el marcador es el de `club_match_results`.
--
-- QUÉ HACE
--
-- 1. `club_nominas` (una por partido y club: quién la cerró y cuándo) y
--    `club_nomina_jugadores` (una fila por jugador). Sin privilegios para
--    `anon` ni `authenticated`: todo pasa por las tres RPC de abajo, que
--    son las que saben de clubes, roles y planes.
--
-- 2. `nomina_final_club(partido, club)`: lo que la pantalla necesita para
--    dibujar la nómina. Las filas son la unión de lo ya guardado y de los
--    inscritos del club en `attendees` (los que no se presentaron según el
--    resultado parten como «no asistió»). La lee cualquier integrante.
--
-- 3. `guardar_nomina_final(partido, club, filas, cerrar)`: reemplaza las
--    filas de ese partido y club. Sólo administradores y capitanes del
--    club, sólo con el club en Premium, sólo partidos del club que ya
--    empezaron y no se cancelaron, y sólo jugadores que son del club o
--    estaban inscritos por él. Un MVP como máximo. `cerrar` marca la
--    nómina como cerrada; se puede seguir corrigiendo después.
--
-- 4. `estadisticas_club_premium(club)`: totales por jugador (sólo de
--    nóminas cerradas) y los últimos partidos jugados con el estado de su
--    nómina. La lee cualquier integrante.
--
-- SI EL CLUB NO ES PREMIUM: las RPC de lectura devuelven `premium: false`
-- y nada más; los datos NO se borran y vuelven al reactivar. Guardar se
-- rechaza.
--
-- `guardar_nomina_final` es VOLATILE a propósito: escribe, y una función
-- `stable` que escribe responde 405 por PostgREST (lección de la 184).
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/209_nomina_final_y_estadisticas_test.sql
-- =============================================================

-- ── 1. Tablas ─────────────────────────────────────────────────
create table if not exists public.club_nominas (
    match_id     uuid not null references public.matches(id) on delete cascade,
    club_id      uuid not null references public.clubs(id) on delete cascade,
    cerrada_at   timestamptz,
    cerrada_por  uuid references auth.users(id) on delete set null,
    editada_at   timestamptz not null default now(),
    editada_por  uuid references auth.users(id) on delete set null,
    primary key (match_id, club_id)
);

create table if not exists public.club_nomina_jugadores (
    match_id     uuid not null,
    club_id      uuid not null,
    user_id      uuid not null references auth.users(id) on delete cascade,
    asistio      boolean not null default true,
    goles        smallint not null default 0 check (goles between 0 and 30),
    asistencias  smallint not null default 0 check (asistencias between 0 and 30),
    amarillas    smallint not null default 0 check (amarillas between 0 and 2),
    rojas        smallint not null default 0 check (rojas between 0 and 1),
    mvp          boolean not null default false,
    primary key (match_id, club_id, user_id),
    foreign key (match_id, club_id)
        references public.club_nominas(match_id, club_id) on delete cascade
);

create unique index if not exists club_nomina_un_mvp
    on public.club_nomina_jugadores (match_id, club_id) where mvp;
create index if not exists club_nomina_jugadores_club
    on public.club_nomina_jugadores (club_id, user_id);
create index if not exists club_nominas_club
    on public.club_nominas (club_id);

alter table public.club_nominas enable row level security;
alter table public.club_nomina_jugadores enable row level security;
revoke all on public.club_nominas from public, anon, authenticated;
revoke all on public.club_nomina_jugadores from public, anon, authenticated;

comment on table public.club_nominas is
    'Nómina final de un partido por club (Premium, 209). Sólo por RPC. No toca TrueScore.';
comment on table public.club_nomina_jugadores is
    'Estadística por jugador de una nómina final (Premium, 209). Sólo por RPC. No toca TrueScore.';

-- ── 2. Ayudante: el partido es del club, ya empezó y no se canceló ─
create or replace function public.partido_jugado_del_club(p_match_id uuid, p_club_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.matches m
         where m.id = p_match_id
           and p_club_id in (m.club_local_id, m.club_visitante_id)
           and m.estado <> 'cancelado'
           and m.hora <= now()
    );
$$;

revoke all on function public.partido_jugado_del_club(uuid, uuid) from public, anon, authenticated;

-- ── 3. Leer una nómina final ──────────────────────────────────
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

    select m.id, m.hora, m.estado, m.club_local_id, m.club_visitante_id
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

    select cerrada_at, editada_at into v_nomina
      from public.club_nominas
     where match_id = p_match_id and club_id = p_club_id;

    -- Unión de lo guardado y de los inscritos del club. Lo guardado manda;
    -- un inscrito sin fila guardada parte como asistió, salvo que el
    -- resultado lo haya marcado `no_asistio`.
    with inscritos as (
        select a.id_jugador as user_id, (a.estado <> 'no_asistio') as asistio
          from public.attendees a
         where a.id_partido = p_match_id
           and a.club_id = p_club_id
           and a.estado in ('inscrito', 'confirmado_gps', 'no_asistio')
    ),
    filas as (
        select j.user_id, j.asistio, j.goles, j.asistencias, j.amarillas, j.rojas, j.mvp
          from public.club_nomina_jugadores j
         where j.match_id = p_match_id and j.club_id = p_club_id
        union all
        select i.user_id, i.asistio, 0, 0, 0, 0, false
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
               'mvp', f.mvp
           ) order by lower(p.username)), '[]'::jsonb)
      into v_filas
      from filas f
      join public.profiles p on p.id = f.user_id;

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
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
        'filas', v_filas
    );
end;
$$;

revoke all on function public.nomina_final_club(uuid, uuid) from public, anon;
grant execute on function public.nomina_final_club(uuid, uuid) to authenticated;

-- ── 4. Guardar una nómina final ───────────────────────────────
create or replace function public.guardar_nomina_final(
    p_match_id uuid,
    p_club_id uuid,
    p_filas jsonb,
    p_cerrar boolean default false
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

    -- Validar antes de escribir nada.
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
    end loop;

    if v_mvps > 1 then
        raise exception 'Sólo puede haber un MVP por partido' using errcode = 'check_violation';
    end if;

    select count(*) - count(distinct (e ->> 'user_id')) into v_n from jsonb_array_elements(p_filas) e;
    if v_n > 0 then
        raise exception 'Un jugador aparece dos veces en la nómina' using errcode = 'check_violation';
    end if;

    insert into public.club_nominas (match_id, club_id, editada_at, editada_por, cerrada_at, cerrada_por)
    values (p_match_id, p_club_id, now(), v_uid,
            case when p_cerrar then now() end, case when p_cerrar then v_uid end)
    on conflict (match_id, club_id) do update
        set editada_at = now(),
            editada_por = v_uid,
            cerrada_at = case when p_cerrar then coalesce(public.club_nominas.cerrada_at, now())
                              else public.club_nominas.cerrada_at end,
            cerrada_por = case when p_cerrar then coalesce(public.club_nominas.cerrada_por, v_uid)
                               else public.club_nominas.cerrada_por end;

    delete from public.club_nomina_jugadores where match_id = p_match_id and club_id = p_club_id;

    -- Quien no asistió no suma nada: se guarda en cero aunque venga otra cosa.
    insert into public.club_nomina_jugadores
        (match_id, club_id, user_id, asistio, goles, asistencias, amarillas, rojas, mvp)
    select p_match_id, p_club_id, (e ->> 'user_id')::uuid, a.asistio,
           case when a.asistio then coalesce((e ->> 'goles')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'asistencias')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'amarillas')::smallint, 0) else 0 end,
           case when a.asistio then coalesce((e ->> 'rojas')::smallint, 0) else 0 end,
           a.asistio and coalesce((e ->> 'mvp')::boolean, false)
      from jsonb_array_elements(p_filas) e
      cross join lateral (select coalesce((e ->> 'asistio')::boolean, true) as asistio) a;

    return jsonb_build_object(
        'ok', true,
        'cerrada', (select cerrada_at is not null from public.club_nominas
                     where match_id = p_match_id and club_id = p_club_id)
    );
end;
$$;

revoke all on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean) from public, anon;
grant execute on function public.guardar_nomina_final(uuid, uuid, jsonb, boolean) to authenticated;

-- ── 5. Estadísticas del club ──────────────────────────────────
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

    -- Sólo nóminas cerradas cuentan. Sólo jugadores que siguen en el club:
    -- quien se fue no aparece en el ranking (sus filas no se borran).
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

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'jugadores', v_jugadores,
        'partidos', v_partidos
    );
end;
$$;

revoke all on function public.estadisticas_club_premium(uuid) from public, anon;
grant execute on function public.estadisticas_club_premium(uuid) to authenticated;
