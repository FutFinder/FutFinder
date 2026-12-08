-- =============================================================
-- 218. PARTIDOS FUERA DE LA APP (PREMIUM)
--
-- Pedido de Vicente (2026-12-08): un club que juega un partido por fuera
-- de FutFinder tiene que poder anotar contra quién jugó, cómo quedó y la
-- estadística de cada jugador, y que eso sume a las estadísticas del club.
-- Pero esos partidos NO suman al registro público (ganados, empatados,
-- perdidos) del club.
--
-- CÓMO SE CUMPLE ESO: los partidos externos viven en tablas PROPIAS. Nada
-- de lo que arma el registro público, la racha, los logros, la actividad
-- de la 213 ni el TrueScore lee de ellas: `resultados_del_club`,
-- `racha_actual_club`, `logros_cumplidos_club`, `historial_club`,
-- `actividad_en_club` y las de reputación siguen leyendo `matches` y
-- `club_match_results`. Lo único que cambia de lo existente es
-- `estadisticas_club_premium`, que devuelve además lo de afuera POR
-- SEPARADO (campos `ext_*` y la lista `externos`): los campos de siempre
-- siguen siendo sólo lo jugado en la app, y el cliente decide si muestra
-- «Todo», «En la app» o «Fuera de la app».
--
-- CONTRA LAS ESTADÍSTICAS INFLADAS. Nadie verifica a un rival escrito a
-- mano, así que el servidor pone las vallas que sí puede:
--   · sólo administradores y capitanes, sólo con el club en Premium;
--   · fecha pasada y de los últimos 180 días (hora de Chile);
--   · como mucho 3 partidos externos nuevos por club cada 7 días;
--   · en la nómina sólo integrantes actuales del club que no estén en
--     pausa (213), sin repetidos y con un MVP como máximo;
--   · los goles de los jugadores no pueden sumar más que los goles a
--     favor, y las asistencias tampoco;
--   · los mismos topes por jugador que la nómina de la 209.
-- Y lo hace visible: cada partido externo guarda quién lo cargó y quién
-- lo editó, y cualquier integrante lo ve.
--
-- QUÉ HACE
--   1. `club_partidos_externos` y `club_partido_externo_jugadores`, sin
--      privilegios para el cliente: todo pasa por las RPC.
--   2. `partido_externo_club(club, partido)`: lo que necesita el
--      formulario (integrantes, cupo de la semana y, si se edita, el
--      partido con su nómina). La lee cualquier integrante.
--   3. `guardar_partido_externo(club, partido, datos, filas)`: crea o
--      edita, con todas las vallas de arriba.
--   4. `borrar_partido_externo(partido)`: administradores y capitanes.
--   5. `estadisticas_club_premium(club)`: el cuerpo de la 211 más lo de
--      afuera, por separado.
--
-- `guardar_*` y `borrar_*` son VOLATILE: escriben, y una función `stable`
-- que escribe responde 405 por PostgREST (lección de la 184).
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/218_partidos_fuera_de_la_app_test.sql
-- =============================================================

-- ── 1. Tablas ─────────────────────────────────────────────────
create table if not exists public.club_partidos_externos (
    id               uuid primary key default gen_random_uuid(),
    club_id          uuid not null references public.clubs(id) on delete cascade,
    rival_nombre     text not null check (char_length(btrim(rival_nombre)) between 2 and 60),
    jugado_el        date not null,
    goles_a_favor    smallint not null check (goles_a_favor between 0 and 30),
    goles_en_contra  smallint not null check (goles_en_contra between 0 and 30),
    lugar            text check (lugar is null or char_length(lugar) <= 80),
    creado_por       uuid references auth.users(id) on delete set null,
    creado_at        timestamptz not null default now(),
    editado_por      uuid references auth.users(id) on delete set null,
    editado_at       timestamptz not null default now()
);

create table if not exists public.club_partido_externo_jugadores (
    partido_id   uuid not null references public.club_partidos_externos(id) on delete cascade,
    user_id      uuid not null references auth.users(id) on delete cascade,
    goles        smallint not null default 0 check (goles between 0 and 30),
    asistencias  smallint not null default 0 check (asistencias between 0 and 30),
    amarillas    smallint not null default 0 check (amarillas between 0 and 2),
    rojas        smallint not null default 0 check (rojas between 0 and 1),
    mvp          boolean not null default false,
    primary key (partido_id, user_id)
);

create unique index if not exists club_partido_externo_un_mvp
    on public.club_partido_externo_jugadores (partido_id) where mvp;
create index if not exists club_partido_externo_jugadores_user
    on public.club_partido_externo_jugadores (user_id);
create index if not exists club_partidos_externos_club
    on public.club_partidos_externos (club_id, jugado_el desc);

alter table public.club_partidos_externos enable row level security;
alter table public.club_partido_externo_jugadores enable row level security;
revoke all on public.club_partidos_externos from public, anon, authenticated;
revoke all on public.club_partido_externo_jugadores from public, anon, authenticated;

comment on table public.club_partidos_externos is
    'Partido jugado fuera de FutFinder (Premium, 218). Sólo por RPC. No suma al registro público ni al TrueScore.';
comment on table public.club_partido_externo_jugadores is
    'Estadística por jugador de un partido externo (Premium, 218). Sólo por RPC.';

-- ── 2. Leer: lo que necesita el formulario ────────────────────
create or replace function public.partido_externo_club(p_club_id uuid, p_partido_id uuid default null)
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
    v_hoy date := (now() at time zone 'America/Santiago')::date;
    v_p record;
    v_partido jsonb;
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
        return jsonb_build_object('premium', false, 'puede_editar', v_rol in ('admin', 'capitan'));
    end if;

    if p_partido_id is not null then
        select e.*, pc.username as creado_por_username, pe.username as editado_por_username
          into v_p
          from public.club_partidos_externos e
          left join public.profiles pc on pc.id = e.creado_por
          left join public.profiles pe on pe.id = e.editado_por
         where e.id = p_partido_id and e.club_id = p_club_id;
        if not found then
            raise exception 'Ese partido no es de tu club' using errcode = 'P0002';
        end if;

        v_partido := jsonb_build_object(
            'id', v_p.id,
            'rival_nombre', v_p.rival_nombre,
            'jugado_el', v_p.jugado_el,
            'goles_a_favor', v_p.goles_a_favor,
            'goles_en_contra', v_p.goles_en_contra,
            'lugar', v_p.lugar,
            'creado_por_username', v_p.creado_por_username,
            'creado_at', v_p.creado_at,
            'editado_por_username', v_p.editado_por_username,
            'editado_at', v_p.editado_at,
            'filas', (
                select coalesce(jsonb_agg(jsonb_build_object(
                           'user_id', j.user_id,
                           'username', p.username,
                           'foto_url', p.foto_url,
                           'goles', j.goles,
                           'asistencias', j.asistencias,
                           'amarillas', j.amarillas,
                           'rojas', j.rojas,
                           'mvp', j.mvp
                       ) order by lower(p.username)), '[]'::jsonb)
                  from public.club_partido_externo_jugadores j
                  join public.profiles p on p.id = j.user_id
                 where j.partido_id = v_p.id
            )
        );
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
               'user_id', cm.user_id,
               'username', p.username,
               'foto_url', p.foto_url,
               'rol', cm.rol,
               'en_pausa', coalesce(cm.congelado, false)
           ) order by lower(p.username)), '[]'::jsonb)
      into v_integrantes
      from public.club_members cm
      join public.profiles p on p.id = cm.user_id
     where cm.club_id = p_club_id;

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'hoy', v_hoy,
        'dias_atras', 180,
        'tope_semanal', 3,
        'creados_semana', (select count(*) from public.club_partidos_externos
                            where club_id = p_club_id and creado_at > now() - interval '7 days'),
        'integrantes', v_integrantes,
        'partido', v_partido
    );
end;
$$;

revoke all on function public.partido_externo_club(uuid, uuid) from public, anon;
grant execute on function public.partido_externo_club(uuid, uuid) to authenticated;

-- ── 3. Guardar (crear o editar) ───────────────────────────────
create or replace function public.guardar_partido_externo(
    p_club_id uuid,
    p_partido_id uuid,
    p_datos jsonb,
    p_filas jsonb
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
    v_hoy date := (now() at time zone 'America/Santiago')::date;
    v_rival text;
    v_fecha date;
    v_gf integer;
    v_gc integer;
    v_lugar text;
    v_f jsonb;
    v_user uuid;
    v_n integer;
    v_mvps integer := 0;
    v_suma_goles integer := 0;
    v_suma_asist integer := 0;
    v_id uuid;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select rol into v_rol from public.club_members
     where club_id = p_club_id and user_id = v_uid;
    if v_rol is null or v_rol not in ('admin', 'capitan') then
        raise exception 'Sólo administradores y capitanes registran partidos' using errcode = '42501';
    end if;

    select plan into v_plan from public.clubs where id = p_club_id;
    if v_plan is distinct from 'premium' then
        raise exception 'Registrar partidos fuera de la app es parte de Premium' using errcode = '42501';
    end if;

    if p_partido_id is not null and not exists (
        select 1 from public.club_partidos_externos where id = p_partido_id and club_id = p_club_id
    ) then
        raise exception 'Ese partido no es de tu club' using errcode = 'P0002';
    end if;

    -- ── Datos del partido ──
    if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
        raise exception 'Faltan los datos del partido' using errcode = 'check_violation';
    end if;

    v_rival := btrim(coalesce(p_datos ->> 'rival_nombre', ''));
    if char_length(v_rival) < 2 or char_length(v_rival) > 60 then
        raise exception 'Escribe contra quién jugaron (entre 2 y 60 letras)' using errcode = 'check_violation';
    end if;

    begin
        v_fecha := (p_datos ->> 'jugado_el')::date;
        v_gf := (p_datos ->> 'goles_a_favor')::integer;
        v_gc := (p_datos ->> 'goles_en_contra')::integer;
    exception when others then
        raise exception 'La fecha o el marcador vienen mal escritos' using errcode = 'check_violation';
    end;
    if v_fecha is null or v_fecha > v_hoy then
        raise exception 'El partido tiene que haberse jugado ya' using errcode = 'check_violation';
    end if;
    if v_fecha < v_hoy - 180 then
        raise exception 'Sólo se registran partidos de los últimos 180 días' using errcode = 'check_violation';
    end if;
    if v_gf is null or v_gc is null or v_gf not between 0 and 30 or v_gc not between 0 and 30 then
        raise exception 'El marcador tiene que estar entre 0 y 30 goles' using errcode = 'check_violation';
    end if;

    v_lugar := nullif(btrim(coalesce(p_datos ->> 'lugar', '')), '');
    if v_lugar is not null and char_length(v_lugar) > 80 then
        raise exception 'El lugar puede tener hasta 80 letras' using errcode = 'check_violation';
    end if;

    -- ── Nómina ──
    if p_filas is null or jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
        raise exception 'Marca al menos a un jugador que haya jugado' using errcode = 'check_violation';
    end if;
    if jsonb_array_length(p_filas) > 30 then
        raise exception 'La nómina puede tener hasta 30 jugadores' using errcode = 'check_violation';
    end if;

    for v_f in select * from jsonb_array_elements(p_filas) loop
        begin
            v_user := (v_f ->> 'user_id')::uuid;
        exception when others then
            v_user := null;
        end;
        if v_user is null then
            raise exception 'Hay un jugador sin identificar en la nómina' using errcode = 'check_violation';
        end if;
        if not exists (select 1 from public.club_members
                        where club_id = p_club_id and user_id = v_user and not coalesce(congelado, false)) then
            raise exception 'En la nómina sólo van integrantes del club que no estén en pausa' using errcode = 'check_violation';
        end if;
        begin
            if coalesce((v_f ->> 'goles')::integer, 0) not between 0 and 30
               or coalesce((v_f ->> 'asistencias')::integer, 0) not between 0 and 30
               or coalesce((v_f ->> 'amarillas')::integer, 0) not between 0 and 2
               or coalesce((v_f ->> 'rojas')::integer, 0) not between 0 and 1 then
                raise exception using errcode = 'P0001';
            end if;
            v_suma_goles := v_suma_goles + coalesce((v_f ->> 'goles')::integer, 0);
            v_suma_asist := v_suma_asist + coalesce((v_f ->> 'asistencias')::integer, 0);
            if coalesce((v_f ->> 'mvp')::boolean, false) then
                v_mvps := v_mvps + 1;
            end if;
        exception when others then
            raise exception 'Hay un número fuera de rango en la nómina' using errcode = 'check_violation';
        end;
    end loop;

    if v_mvps > 1 then
        raise exception 'Sólo puede haber un MVP por partido' using errcode = 'check_violation';
    end if;

    select count(*) - count(distinct (e ->> 'user_id')) into v_n from jsonb_array_elements(p_filas) e;
    if v_n > 0 then
        raise exception 'Un jugador aparece dos veces en la nómina' using errcode = 'check_violation';
    end if;

    if v_suma_goles > v_gf then
        raise exception 'Los goles de los jugadores suman más que los goles a favor' using errcode = 'check_violation';
    end if;
    if v_suma_asist > v_gf then
        raise exception 'Hay más asistencias que goles a favor' using errcode = 'check_violation';
    end if;

    -- ── Escribir ──
    if p_partido_id is null then
        -- Tope semanal: se cuenta con el club bloqueado para que dos
        -- capitanes guardando a la vez no pasen los dos por el último cupo.
        perform 1 from public.clubs where id = p_club_id for update;
        if (select count(*) from public.club_partidos_externos
             where club_id = p_club_id and creado_at > now() - interval '7 days') >= 3 then
            raise exception 'El club ya registró 3 partidos fuera de la app esta semana' using errcode = 'check_violation';
        end if;

        insert into public.club_partidos_externos
            (club_id, rival_nombre, jugado_el, goles_a_favor, goles_en_contra, lugar,
             creado_por, editado_por)
        values (p_club_id, v_rival, v_fecha, v_gf, v_gc, v_lugar, v_uid, v_uid)
        returning id into v_id;
    else
        v_id := p_partido_id;
        update public.club_partidos_externos
           set rival_nombre = v_rival,
               jugado_el = v_fecha,
               goles_a_favor = v_gf,
               goles_en_contra = v_gc,
               lugar = v_lugar,
               editado_por = v_uid,
               editado_at = now()
         where id = v_id;
        delete from public.club_partido_externo_jugadores where partido_id = v_id;
    end if;

    insert into public.club_partido_externo_jugadores
        (partido_id, user_id, goles, asistencias, amarillas, rojas, mvp)
    select v_id, (e ->> 'user_id')::uuid,
           coalesce((e ->> 'goles')::smallint, 0),
           coalesce((e ->> 'asistencias')::smallint, 0),
           coalesce((e ->> 'amarillas')::smallint, 0),
           coalesce((e ->> 'rojas')::smallint, 0),
           coalesce((e ->> 'mvp')::boolean, false)
      from jsonb_array_elements(p_filas) e;

    return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.guardar_partido_externo(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.guardar_partido_externo(uuid, uuid, jsonb, jsonb) to authenticated;

-- ── 4. Borrar ─────────────────────────────────────────────────
create or replace function public.borrar_partido_externo(p_partido_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_club uuid;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select club_id into v_club from public.club_partidos_externos where id = p_partido_id;
    if v_club is null then
        raise exception 'Ese partido ya no existe' using errcode = 'P0002';
    end if;

    if not exists (select 1 from public.club_members
                    where club_id = v_club and user_id = v_uid and rol in ('admin', 'capitan')) then
        raise exception 'Sólo administradores y capitanes borran partidos' using errcode = '42501';
    end if;

    delete from public.club_partidos_externos where id = p_partido_id;
    return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.borrar_partido_externo(uuid) from public, anon;
grant execute on function public.borrar_partido_externo(uuid) to authenticated;

-- ── 5. Estadísticas: el cuerpo de la 211 más lo de afuera ─────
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
    v_externos jsonb;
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

    -- Los campos de siempre son SÓLO lo jugado en la app (nóminas cerradas).
    -- Lo de afuera va aparte, en `ext_*`.
    select coalesce(jsonb_agg(x order by x.goles + x.ext_goles desc, x.asistencias + x.ext_asistencias desc,
                              lower(x.username)), '[]'::jsonb)
      into v_jugadores
      from (
        select a.*,
               coalesce(e.partidos, 0)::int as ext_partidos,
               coalesce(e.goles, 0)::int as ext_goles,
               coalesce(e.asistencias, 0)::int as ext_asistencias,
               coalesce(e.amarillas, 0)::int as ext_amarillas,
               coalesce(e.rojas, 0)::int as ext_rojas,
               coalesce(e.mvps, 0)::int as ext_mvps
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
          ) a
          left join (
            select ej.user_id,
                   count(*) as partidos,
                   sum(ej.goles) as goles,
                   sum(ej.asistencias) as asistencias,
                   sum(ej.amarillas) as amarillas,
                   sum(ej.rojas) as rojas,
                   count(*) filter (where ej.mvp) as mvps
              from public.club_partido_externo_jugadores ej
              join public.club_partidos_externos pe on pe.id = ej.partido_id
             where pe.club_id = p_club_id
             group by ej.user_id
          ) e on e.user_id = a.user_id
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

    select coalesce(jsonb_agg(z order by z.jugado_el desc, z.creado_at desc), '[]'::jsonb)
      into v_externos
      from (
        select pe.id, pe.jugado_el, pe.rival_nombre, pe.goles_a_favor, pe.goles_en_contra, pe.lugar,
               pe.creado_at, pc.username as creado_por_username,
               (select count(*) from public.club_partido_externo_jugadores j where j.partido_id = pe.id)::int
                   as jugadores
          from public.club_partidos_externos pe
          left join public.profiles pc on pc.id = pe.creado_por
         where pe.club_id = p_club_id
         order by pe.jugado_el desc, pe.creado_at desc
         limit 30
      ) z;

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'jugadores', v_jugadores,
        'partidos', v_partidos,
        'racha', public.racha_actual_club(p_club_id),
        'logros', v_logros,
        'externos', v_externos,
        'externos_total', (select count(*) from public.club_partidos_externos where club_id = p_club_id)
    );
end;
$$;

revoke all on function public.estadisticas_club_premium(uuid) from public, anon;
grant execute on function public.estadisticas_club_premium(uuid) to authenticated;
