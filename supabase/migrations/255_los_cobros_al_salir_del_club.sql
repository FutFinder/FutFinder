-- =============================================================
-- FutFinder migration 255: salir del club no esconde las deudas
-- =============================================================
-- Auditoría profunda #100. `cobros_club` exigía ser integrante, pero los
-- recordatorios seguían llegando y quien pagó perdía sus cobros al salir.
-- Idempotente.
-- =============================================================

CREATE OR REPLACE FUNCTION public.cobros_club(p_club_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_uid uuid := auth.uid();
    v_plan text;
    v_te_deben jsonb;
    v_debes jsonb;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    -- Salir del club no borra las deudas: quien debe o a quien le deben las
    -- sigue viendo. Las consultas de abajo ya son sólo las propias.
    if not exists (select 1 from public.club_members where club_id = p_club_id and user_id = v_uid)
       and not exists (
           select 1
             from public.club_nomina_jugadores j
             join public.club_nominas n on n.match_id = j.match_id and n.club_id = j.club_id
            where j.club_id = p_club_id and j.pago = 'debe'
              and n.pagador_id is not null and n.monto_por_persona is not null
              and (j.user_id = v_uid or n.pagador_id = v_uid)
       ) then
        raise exception 'No eres integrante de este club' using errcode = '42501';
    end if;

    select plan into v_plan from public.clubs where id = p_club_id;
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

    -- Sin Premium no hay herramienta de cobros, pero lo que UNO debe no se
    -- esconde: quien tocaba «te recuerdan una deuda» no veía nada.
    if v_plan is distinct from 'premium' then
        return jsonb_build_object('premium', false)
            || case when v_debes = '[]'::jsonb then '{}'::jsonb
                    else jsonb_build_object('debes', v_debes) end;
    end if;

    return jsonb_build_object('premium', true, 'te_deben', v_te_deben, 'debes', v_debes);
end;
$function$;
