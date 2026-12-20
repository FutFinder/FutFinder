-- =============================================================
-- 225. LO QUE DEJÓ ABIERTO LA AUDITORÍA DE FLUJOS (2026-12-20)
--
-- Tres cosas que sólo se arreglan en el servidor. El cliente funciona igual
-- con o sin esta migración aplicada.
--
--   1. `pagos.para_reserva_id` (222) no estaba en el grant por columna de la
--      180: desde «Mi saldo», una carga hecha para pagar una reserva se seguía
--      como carga simple y decía «Saldo cargado» en vez de «La cancha es tuya».
--   2. `cobros_club` (210) devolvía sólo `{premium:false}` si el club dejaba
--      de ser Premium: quien debía no veía su deuda. Ahora entrega `debes`
--      (lo propio). «Te deben», marcar pagado y recordar siguen siendo Premium.
--   3. Quien puede invitar por permiso delegado (119) sin ser admin no leía
--      las invitaciones pendientes: la pantalla de invitar le ofrecía invitar
--      de nuevo a quien ya estaba invitado. Lee sólo las invitaciones, no las
--      solicitudes.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

grant select (para_reserva_id) on public.pagos to authenticated;

drop policy if exists "club_join_requests_read_invitaciones" on public.club_join_requests;
create policy "club_join_requests_read_invitaciones"
    on public.club_join_requests for select
    using (
        tipo = 'invitacion'
        and public.tiene_permiso_de_club(club_join_requests.club_id, (select auth.uid()), 'invite')
    );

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
$$;

revoke all on function public.cobros_club(uuid) from public, anon;
grant execute on function public.cobros_club(uuid) to authenticated;
