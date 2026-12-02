-- =============================================================
-- 215. SIN «PLATA» EN EL ERROR DE LA NÓMINA FINAL
--
-- `guardar_nomina_final` respondía «Quien puso la plata tiene que ser del
-- club». Vicente pidió no usar «plata» en ningún texto que llegue a la
-- app (suena vulgar): pasa a «Quien pagó por todos tiene que ser del
-- club». Es el único texto visible con esa palabra en las funciones de
-- producción (las demás apariciones son comentarios).
--
-- El cuerpo es el de la 211 tal cual, salvo esa línea. Mismo nombre,
-- mismos argumentos y mismos privilegios.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/215_sin_plata_en_la_nomina_test.sql
-- =============================================================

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
