-- 253: de un partido que ya empezó no se sale (auditoría profunda, error 67).
--
-- `leave_match_penalized` sólo rechazaba los partidos terminados. Parte de la
-- definición vigente (237); lo único nuevo es la guarda antes del DELETE.
-- `leave_match` delega en ésta, y `swap_match` ya pide 2 horas de anticipación.
-- `create or replace` conserva los permisos.

CREATE OR REPLACE FUNCTION public.leave_match_penalized(p_match_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_match record; v_estado text; v_att uuid; v_pen int := 0; v_freed boolean := false;
  v_ts jsonb; v_horas numeric; v_origen text;
begin
  if v_user is null then return jsonb_build_object('ok',false,'reason','No autenticado'); end if;
  select * into v_match from public.matches where id = p_match_id for update;
  if not found then return jsonb_build_object('ok',false,'reason','Partido no existe'); end if;
  if v_match.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false, 'reason', 'Este es un partido entre clubes: las bajas se gestionan por club');
  end if;
  if v_match.id_organizador = v_user then
    return jsonb_build_object('ok',false,'reason','Eres el anfitrión: debes cancelar el partido');
  end if;
  if v_match.estado = 'cancelado' then
    return jsonb_build_object('ok', false, 'reason', 'Este partido fue cancelado por el organizador: no tienes que salirte');
  end if;
  if v_match.estado = 'finalizado' or v_match.hora + make_interval(mins => coalesce(v_match.duracion_min, 90)) <= now() then
    return jsonb_build_object('ok', false, 'reason', 'Este partido ya terminó');
  end if;
  -- 253 (auditoría 67): desde el inicio no se suelta un cupo confirmado. Nadie
  -- podía tomarlo, costaba puntos y la asistencia la resuelve el organizador.
  -- Una solicitud pendiente sí se puede retirar.
  if (v_match.estado = 'en_curso' or v_match.hora <= now())
     and exists (select 1 from public.attendees
                  where id_partido = p_match_id and id_jugador = v_user and estado in ('inscrito','confirmado_gps')) then
    return jsonb_build_object('ok', false, 'reason', 'El partido ya empezó: ya no puedes salirte');
  end if;
  delete from public.attendees where id_partido = p_match_id and id_jugador = v_user and estado in ('inscrito','confirmado_gps','pendiente')
  returning estado, id, origen into v_estado, v_att, v_origen;
  if not found then return jsonb_build_object('ok',false,'reason','No estás en este partido'); end if;
  if v_estado in ('inscrito','confirmado_gps') then
    v_freed := true;
    update public.matches set cupos_disponibles = cupos_disponibles + 1, estado = case when estado = 'lleno' then 'abierto' else estado end where id = p_match_id;
    insert into public.messages (sender_id, match_id, content) values (v_user, p_match_id, 'Un jugador se ha salido, ¡vuelve a haber un cupo disponible!');
    if v_origen = 'asiento_asignado' then
      return jsonb_build_object('ok', true, 'penalty', 0, 'freed', v_freed, 'sin_costo', true);
    end if;
    if public.flag_activo('truescore_fase1') then
      v_horas := greatest(extract(epoch from (v_match.hora - now())) / 3600.0, 0);
      v_ts := public.truescore_registrar(v_user, p_match_id, 'salida', 'salida:' || v_att, format('Te saliste con %s h de aviso', round(v_horas, 1)), v_horas);
      v_pen := abs(coalesce((v_ts->>'nominal')::int, 0));
      return jsonb_build_object('ok', true, 'penalty', v_pen, 'freed', v_freed, 'truescore', v_ts);
    end if;
    v_pen := case when v_match.hora > now() + interval '2 hours' then 3 else 20 end;
    update public.profiles set trust_score = greatest(trust_score - v_pen, 0) where id = v_user;
  end if;
  return jsonb_build_object('ok', true, 'penalty', v_pen, 'freed', v_freed);
end $function$;
