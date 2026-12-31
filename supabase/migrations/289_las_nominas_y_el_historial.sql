-- =============================================================
-- 289. LAS NÓMINAS Y EL HISTORIAL DEL CLUB
--
--   · Nómina final: con el marcador confirmado, los goles y las asistencias
--     anotados no pasan de los goles a favor (pueden ser menos: autogoles).
--   · Quien ya estaba en una nómina guardada, o ya figuraba como quien pagó,
--     se conserva al corregirla aunque haya dejado el club.
--   · Un partido fuera de la app se corrige siempre; los 180 días valen para
--     elegir la fecha.
--   · Una invitación sin responder la retira también quien puede invitar, y
--     su aviso se va con ella.
--   · El historial y las listas de estadísticas se pueden recorrer enteras.
--
-- Pruebas: supabase/tests/289_las_nominas_y_el_historial_test.sql
-- =============================================================

CREATE OR REPLACE FUNCTION public.guardar_nomina_final(p_match_id uuid, p_club_id uuid, p_filas jsonb, p_cerrar boolean DEFAULT false, p_cobro jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    v_a_favor integer;
    v_suma_goles integer;
    v_suma_asist integer;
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
            -- 289: quien ya figuraba como el que pagó sigue valiendo aunque
            -- haya salido del club: lo que le deben no cambió.
            if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = v_pagador)
               and not exists (select 1 from public.club_nominas
                                where match_id = p_match_id and club_id = p_club_id and pagador_id = v_pagador) then
                raise exception 'Quien pagó por todos tiene que ser del club' using errcode = 'check_violation';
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
                            where id_partido = p_match_id and club_id = p_club_id and id_jugador = v_user)
           -- 289: ni a quien ya estaba en esta nómina.
           and not exists (select 1 from public.club_nomina_jugadores
                            where match_id = p_match_id and club_id = p_club_id and user_id = v_user) then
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

    -- 289: con el marcador confirmado no se anotan más goles que los que hubo.
    -- Menos sí: puede haber autogoles o goles sin dueño.
    select case when r.club_local_id = p_club_id then r.goles_local else r.goles_visitante end into v_a_favor
      from public.club_match_results r
     where r.match_id = p_match_id and r.estado = 'confirmado'
     limit 1;
    if v_a_favor is not null then
        select coalesce(sum((e ->> 'goles')::integer), 0), coalesce(sum((e ->> 'asistencias')::integer), 0)
          into v_suma_goles, v_suma_asist
          from jsonb_array_elements(p_filas) e
         where coalesce((e ->> 'asistio')::boolean, true);
        if v_suma_goles > v_a_favor then
            raise exception 'Los goles de los jugadores suman más que los goles a favor' using errcode = 'check_violation';
        end if;
        if v_suma_asist > v_a_favor then
            raise exception 'Hay más asistencias que goles a favor' using errcode = 'check_violation';
        end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.guardar_partido_externo(p_club_id uuid, p_partido_id uuid, p_datos jsonb, p_filas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- 289: al corregir otra cosa la fecha guardada se respeta.
    if v_fecha < v_hoy - 180 and v_fecha is distinct from (
        select jugado_el from public.club_partidos_externos where id = p_partido_id
    ) then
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
                        where club_id = p_club_id and user_id = v_user and not coalesce(congelado, false))
           -- 289: quien ya estaba en este partido se conserva.
           and not exists (select 1 from public.club_partido_externo_jugadores
                            where partido_id = p_partido_id and user_id = v_user) then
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
$function$;

-- De a tramos: los de la app de 20 en 20 y los de afuera de 30 en 30.
create or replace function public.partidos_de_estadisticas(p_club_id uuid, p_fuera boolean, p_saltar integer default 0)
returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
    v_saltar integer := greatest(coalesce(p_saltar, 0), 0);
    v_lista jsonb;
begin
    if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = auth.uid()) then
        raise exception 'No eres integrante de este club' using errcode = '42501';
    end if;
    if not exists (select 1 from public.clubs where id = p_club_id and plan = 'premium') then
        return '[]'::jsonb;
    end if;

    if p_fuera then
        select coalesce(jsonb_agg(z order by z.jugado_el desc, z.creado_at desc, z.id), '[]'::jsonb)
          into v_lista
          from (
            select pe.id, pe.jugado_el, pe.rival_nombre, pe.goles_a_favor, pe.goles_en_contra, pe.lugar,
                   pe.creado_at, pc.username as creado_por_username,
                   (select count(*) from public.club_partido_externo_jugadores j where j.partido_id = pe.id)::int
                       as jugadores
              from public.club_partidos_externos pe
              left join public.profiles pc on pc.id = pe.creado_por
             where pe.club_id = p_club_id
             order by pe.jugado_el desc, pe.creado_at desc, pe.id
             offset v_saltar limit 30
          ) z;
    else
        select coalesce(jsonb_agg(y order by y.hora desc, y.match_id), '[]'::jsonb)
          into v_lista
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
             order by m.hora desc, m.id
             offset v_saltar limit 20
          ) y;
    end if;
    return v_lista;
end;
$function$;
revoke all on function public.partidos_de_estadisticas(uuid, boolean, integer) from public, anon;
grant execute on function public.partidos_de_estadisticas(uuid, boolean, integer) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.estadisticas_club_premium(p_club_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

    v_partidos := public.partidos_de_estadisticas(p_club_id, false, 0);

    select coalesce(jsonb_agg(jsonb_build_object('codigo', l.codigo, 'obtenido_at', l.obtenido_at)
                              order by l.obtenido_at, l.codigo), '[]'::jsonb)
      into v_logros
      from public.club_logros l
     where l.club_id = p_club_id;

    v_externos := public.partidos_de_estadisticas(p_club_id, true, 0);

    return jsonb_build_object(
        'premium', true,
        'puede_editar', v_rol in ('admin', 'capitan'),
        'jugadores', v_jugadores,
        'partidos', v_partidos,
        'partidos_total', (select count(*) from public.matches m
                            where p_club_id in (m.club_local_id, m.club_visitante_id)
                              and m.estado <> 'cancelado' and m.hora <= now()),
        'racha', public.racha_actual_club(p_club_id),
        'logros', v_logros,
        'externos', v_externos,
        'externos_total', (select count(*) from public.club_partidos_externos where club_id = p_club_id)
    );
end;
$function$;

-- Con un argumento más no se puede reemplazar: se crea de nuevo. Las apps
-- instaladas la llaman por nombre con los dos de siempre y siguen igual.
drop function if exists public.historial_club(uuid, integer);
CREATE OR REPLACE FUNCTION public.historial_club(p_club_id uuid, p_limit integer DEFAULT 20, p_despues_de uuid DEFAULT NULL::uuid)
 RETURNS TABLE(match_id uuid, fecha date, hora timestamp with time zone, club_local_id uuid, club_local_nombre text, club_local_foto_url text, club_visitante_id uuid, club_visitante_nombre text, club_visitante_foto_url text, goles_local integer, goles_visitante integer, resultado text, cancha_nombre text, nivel text, soy_integrante boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select
        m.id,
        -- El día siempre, en la zona del país: es lo que la 44d ya
        -- publicaba y lo que se lee en la tarjeta.
        (m.hora at time zone 'America/Santiago')::date,
        -- La hora exacta y la cancha, sólo para los dos clubes.
        case when yo.integrante then m.hora else null end,
        m.club_local_id,
        cl.nombre,
        cl.foto_url,
        m.club_visitante_id,
        cv.nombre,
        cv.foto_url,
        r.goles_local,
        r.goles_visitante,
        case
            when r.goles_local = r.goles_visitante then 'E'
            when p_club_id = m.club_local_id and r.goles_local > r.goles_visitante then 'V'
            when p_club_id = m.club_visitante_id and r.goles_visitante > r.goles_local then 'V'
            else 'D'
        end,
        case when yo.integrante then m.cancha_nombre else null end,
        (select pr.nivel from public.club_challenge_proposals pr
          where pr.id = m.challenge_proposal_id),
        yo.integrante
      from public.matches m
      join public.clubs cl on cl.id = m.club_local_id
      join public.clubs cv on cv.id = m.club_visitante_id
      -- INTERNO a propósito: ver el punto 1 de la cabecera.
      join public.club_match_results r
        on r.match_id = m.id and r.estado = 'confirmado'
      cross join lateral (
        select exists (
            select 1
              from public.club_members cm
             where cm.user_id = auth.uid()
               and cm.club_id in (m.club_local_id, m.club_visitante_id)
        ) as integrante
      ) yo
     where m.challenge_proposal_id is not null
       and m.estado = 'finalizado'
       and p_club_id in (m.club_local_id, m.club_visitante_id)
       -- 289: el tramo que sigue al último partido que ya se vio.
       and (p_despues_de is null or (m.hora, m.id) < (select u.hora, u.id from public.matches u where u.id = p_despues_de))
     order by m.hora desc, m.id desc
     limit greatest(1, least(coalesce(p_limit, 20), 50));
$function$;
revoke all on function public.historial_club(uuid, integer, uuid) from public, anon;
grant execute on function public.historial_club(uuid, integer, uuid) to authenticated, service_role;

drop policy if exists club_join_requests_delete on public.club_join_requests;
create policy club_join_requests_delete on public.club_join_requests for delete to public using (
    ((select auth.uid()) = user_id and status = 'pending')
    or exists (select 1 from public.club_members m
                where m.club_id = club_join_requests.club_id and m.user_id = (select auth.uid()) and m.rol = 'admin')
    or (tipo = 'invitacion' and status = 'pending'
        and public.tiene_permiso_de_club(club_id, (select auth.uid()), 'invite'))
);

create or replace function public.tg_invitacion_retirada() returns trigger
language plpgsql security definer set search_path to 'public'
as $function$
begin
    delete from public.notifications
     where user_id = old.user_id and type = 'club_invite' and data ->> 'requestId' = old.id::text;
    return old;
end;
$function$;
revoke all on function public.tg_invitacion_retirada() from public, anon, authenticated;

drop trigger if exists trg_invitacion_retirada on public.club_join_requests;
create trigger trg_invitacion_retirada after delete on public.club_join_requests
    for each row when (old.tipo = 'invitacion' and old.status = 'pending')
    execute function public.tg_invitacion_retirada();
