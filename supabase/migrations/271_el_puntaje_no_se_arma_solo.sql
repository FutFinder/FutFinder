-- 271. El puntaje no se arma solo.
--
-- 1. Un partido se mueve sólo a una hora futura, y con gente inscrita se
--    adelanta con al menos 2 horas de aviso.
-- 2. Quien organiza confirma una agresión sólo si la reportó otra persona.
--
-- Regresión: supabase/tests/271_el_puntaje_no_se_arma_solo_test.sql

CREATE OR REPLACE FUNCTION public.tg_partido_terminado_no_se_mueve()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if coalesce(current_setting('role', true), '') <> 'authenticated' then return new; end if;
    if new.hora is not distinct from old.hora
       and new.duracion_min is not distinct from old.duracion_min then
        return new;
    end if;
    if old.hora + make_interval(mins => coalesce(old.duracion_min, 90)) <= now() then
        -- Frase en español para las versiones de la app sin traducción, y
        -- código para las nuevas.
        raise exception
          'Este partido ya terminó: no se puede cambiar su fecha, hora ni duración (PARTIDO_TERMINADO)';
    end if;
    -- 271: la hora nueva tiene que ser futura, y acortar el partido no puede
    -- dejarlo terminado. Antes sólo lo miraba la app: con la hora corrida al
    -- pasado se registraba la asistencia de un partido que no se jugó.
    if (new.hora is distinct from old.hora and new.hora <= now())
       or new.hora + make_interval(mins => coalesce(new.duracion_min, 90)) <= now() then
        raise exception
          'La hora nueva ya pasó: elige una hora futura (HORA_PASADA)';
    end if;
    -- 271: con jugadores inscritos, adelantar deja al menos 2 horas de aviso
    -- (el mismo corte de los cambios entre clubes, que van por su propia RPC y
    -- los acuerdan los dos). Sin esto se citaba a alguien para dentro de un
    -- minuto y después se le marcaba como ausente.
    if new.hora < old.hora
       and new.challenge_proposal_id is null
       and new.hora < now() + interval '2 hours'
       and exists (
           select 1 from public.attendees a
            where a.id_partido = new.id
              and a.id_jugador is distinct from new.id_organizador
              and a.estado in ('inscrito', 'confirmado_gps')
       ) then
        raise exception
          'Ya hay jugadores inscritos: para adelantar el partido, avísales con al menos 2 horas (ADELANTO_SIN_AVISO)';
    end if;
    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.fairplay_confirmar_agresion(p_reporte_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); v_rep record; v_match record; v_fin timestamptz; v_fp jsonb;
  v_plazo interval := make_interval(hours => (public.truescore_cfg('fairplay_plazo_horas'))::int);
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
  if not public.flag_activo('truescore_fase3') then
    return jsonb_build_object('ok', false, 'reason', 'Los reportes de fair play todavía no están disponibles');
  end if;
  select * into v_rep from public.fairplay_reportes where id = p_reporte_id for update;
  if not found or v_rep.motivo <> 'agresion_fisica' then
    return jsonb_build_object('ok', false, 'reason', 'No hay una agresión reportada con ese número');
  end if;
  select * into v_match from public.matches where id = v_rep.match_id;
  if v_match.id_organizador is distinct from v_uid then
    return jsonb_build_object('ok', false, 'reason', 'Solo el organizador confirma una agresión');
  end if;
  -- 271: quien organiza confirma lo que reportó OTRA persona. Antes reportaba y
  -- confirmaba la misma cuenta, y con eso bajaba 40 puntos a cualquiera.
  if not exists (
      select 1 from public.fairplay_reportes r
       where r.match_id = v_rep.match_id and r.reported_id = v_rep.reported_id
         and r.motivo = 'agresion_fisica' and r.reporter_id is distinct from v_uid
  ) then
    return jsonb_build_object('ok', false, 'reason',
      'Para confirmar una agresión tiene que haberla reportado también otro jugador del partido');
  end if;
  v_fin := v_match.hora + make_interval(mins => coalesce(v_match.duracion_min, 90));
  if now() > v_fin + v_plazo then
    return jsonb_build_object('ok', false, 'reason', 'Terminó el plazo para confirmar esta agresión');
  end if;
  update public.fairplay_reportes set agresion_confirmada_at = coalesce(agresion_confirmada_at, now())
   where match_id = v_rep.match_id and reported_id = v_rep.reported_id and motivo = 'agresion_fisica';
  v_fp := public.fairplay_registrar(v_rep.reported_id, v_rep.match_id, 'agresion',
    'agresion:' || v_rep.match_id || ':' || v_rep.reported_id,
    format('Agresión física confirmada por el organizador en «%s»', v_match.titulo),
    jsonb_build_object('reporte_id', v_rep.id));
  if (v_fp->>'duplicado')::boolean then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  update public.profiles set fairplay_revision = true where id = v_rep.reported_id;
  insert into public.fairplay_revisiones (user_id, match_id, reporte_id) values (v_rep.reported_id, v_rep.match_id, v_rep.id);
  insert into public.notifications (user_id, type, title, body, data)
  values (v_rep.reported_id, 'match_attendance', 'Se confirmó una agresión física',
          format('El organizador de «%s» confirmó una agresión física. Tu fair play bajó %s puntos y tu cuenta quedó en revisión.',
                 v_match.titulo, public.truescore_cfg('fairplay_agresion_puntos')),
          jsonb_build_object('matchId', v_rep.match_id));
  return jsonb_build_object('ok', true, 'fairplay', (v_fp->>'puntaje')::int);
end $function$;

CREATE OR REPLACE FUNCTION public.fairplay_agresiones_del_partido(p_match_id uuid)
 RETURNS TABLE(reported_id uuid, usuario text, reportes integer, confirmada boolean, reporte_id bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select r.reported_id, p.username, count(*)::int, bool_or(r.agresion_confirmada_at is not null), min(r.id)
    from public.fairplay_reportes r
    join public.profiles p on p.id = r.reported_id
    join public.matches m on m.id = r.match_id
   where r.match_id = p_match_id and r.motivo = 'agresion_fisica' and m.id_organizador = auth.uid()
   group by r.reported_id, p.username
  -- 271: sin el reporte de otra persona no hay nada que confirmar.
  having bool_or(r.reporter_id is distinct from m.id_organizador)
   order by p.username;
$function$;

revoke all on function public.tg_partido_terminado_no_se_mueve() from public, anon, authenticated;
