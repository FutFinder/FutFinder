-- =============================================================
-- 239. EL RECLAMO DICE QUÉ SE RECLAMA
--
-- Hallado el 2026-12-25 probando los reclamos en la app. Se puede reclamar
-- una ausencia o un atraso, pero `truescore_reclamar` (135) avisaba siempre
-- «@x dice que sí estuvo»: a quien marcaron atrasado lo presentaba como si
-- lo hubieran marcado ausente. Ahora el aviso a los compañeros y al
-- organizador depende de la marca reclamada.
--
-- Es el cuerpo DESPLEGADO (igual al de la 135, comparado contra producción
-- el 2026-12-25) con esos textos y nada más: reglas, plazos y puntos no
-- cambian. La firma es la misma, así que los permisos se conservan; se
-- repiten por las dudas.
--
-- Regresión: supabase/tests/239_el_reclamo_dice_que_se_reclama_test.sql
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create or replace function public.truescore_reclamar(p_match_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_ev record; v_match record; v_id bigint; v_companeros int; r record; v_username text;
  v_plazo interval := make_interval(hours => (public.truescore_cfg('reclamo_plazo_horas'))::int);
  v_min int := (public.truescore_cfg('reclamo_confirmaciones'))::int;
  v_atraso boolean;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
  if not (public.flag_activo('truescore_fase1') and public.flag_activo('truescore_fase2')) then
    return jsonb_build_object('ok', false, 'reason', 'Los reclamos todavía no están disponibles');
  end if;
  select * into v_match from public.matches where id = p_match_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'El partido no existe'); end if;
  select * into v_ev from public.truescore_eventos
   where user_id = v_uid and match_id = p_match_id and tipo in ('tarde', 'planton') and clave like 'asistencia:%'
   order by id desc limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'No tienes una tardanza ni una ausencia marcada en este partido');
  end if;
  if exists (select 1 from public.truescore_eventos where revierte_evento_id = v_ev.id) then
    return jsonb_build_object('ok', false, 'reason', 'Esa marca ya se corrigió');
  end if;
  if exists (select 1 from public.truescore_reclamos where evento_id = v_ev.id) then
    return jsonb_build_object('ok', false, 'reason', 'Ya reclamaste esta marca');
  end if;
  if now() > v_ev.created_at + v_plazo then
    return jsonb_build_object('ok', false, 'reason',
      format('Pasaron las %s h para reclamar esta marca', public.truescore_cfg('reclamo_plazo_horas')));
  end if;
  select count(*) into v_companeros from public.attendees a
   where a.id_partido = p_match_id and a.asistencia in ('asistio', 'tarde')
     and a.id_jugador not in (v_uid, v_match.id_organizador);
  if v_companeros < v_min then
    return jsonb_build_object('ok', false, 'reason',
      format('Para reclamar se necesitan %s compañeros que hayan asistido, y en este partido no los hay', v_min));
  end if;

  insert into public.truescore_reclamos (evento_id, user_id, match_id, organizador_id, vence_at)
  values (v_ev.id, v_uid, p_match_id, v_match.id_organizador, v_ev.created_at + v_plazo)
  returning id into v_id;

  v_atraso := v_ev.tipo = 'tarde';
  select username into v_username from public.profiles where id = v_uid;
  for r in select a.id_jugador from public.attendees a
     where a.id_partido = p_match_id and a.asistencia in ('asistio', 'tarde')
       and a.id_jugador not in (v_uid, v_match.id_organizador)
  loop
    insert into public.notifications (user_id, type, title, body, data)
    values (r.id_jugador, 'match_attendance', format(case when v_atraso then '@%s dice que llegó a tiempo' else '@%s dice que sí estuvo' end,
                   coalesce(v_username, 'Un jugador')),
            format(case when v_atraso
                        then 'Reclama su atraso en «%s». Si llegó a tiempo, confírmalo desde el partido.'
                        else 'Reclama su ausencia en «%s». Si estuvo a tiempo, confírmalo desde el partido.' end,
                   v_match.titulo),
            jsonb_build_object('matchId', p_match_id, 'reclamoId', v_id));
  end loop;
  insert into public.notifications (user_id, type, title, body, data)
  values (v_match.id_organizador, 'match_attendance', 'Reclamaron una marca de asistencia',
          format(case when v_atraso
                      then '@%s dice que llegó a tiempo a «%s». Si %s compañeros lo confirman, se corrige.'
                      else '@%s dice que sí estuvo en «%s». Si %s compañeros lo confirman, se corrige.' end,
                 coalesce(v_username, 'Un jugador'), v_match.titulo, v_min),
          jsonb_build_object('matchId', p_match_id));
  return jsonb_build_object('ok', true, 'reclamo_id', v_id, 'companeros', v_companeros, 'vence_at', v_ev.created_at + v_plazo);
end $$;
revoke all on function public.truescore_reclamar(uuid) from public, anon;
grant execute on function public.truescore_reclamar(uuid) to authenticated;
