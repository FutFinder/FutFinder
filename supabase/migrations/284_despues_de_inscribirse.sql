-- =============================================================
-- 284. LO QUE PASA DESPUÉS DE INSCRIBIRSE
--
--   · A quien sentaron sin preguntarle y no marcó su llegada no se le cobra
--     una ausencia ni un atraso.
--   · La lista de espera avanza también cuando se rechaza o se retira una
--     solicitud, y cuando alguien se anota con un cupo ya libre.
--   · Un reporte de juego lo hace quien estuvo, y una agresión se confirma
--     sobre el reporte de alguien que jugó.
--   · Un partido terminado no se cancela, y «Pedir asistencia» se decide
--     antes de que empiece.
--   · Avisos: confirmar la asistencia antes del plazo, calificar cuando de
--     verdad se puede, recordatorio de la fecha nueva, cambio de duración, y
--     quien se cambia de partido.
--
-- Pruebas: supabase/tests/284_despues_de_inscribirse_test.sql
-- =============================================================

create or replace function public._avisar_calificar(p_match_id uuid, p_quienes uuid[])
returns void language sql security definer set search_path to 'public'
as $function$
    select public.create_notification(q, 'match_rate', '¿Cómo estuvo el partido?',
               'Califica a tus compañeros de ' || coalesce(m.cancha_nombre, m.titulo, 'tu partido'),
               jsonb_build_object('matchId', m.id))
      from public.matches m, unnest(p_quienes) q
     where m.id = p_match_id;
$function$;
revoke all on function public._avisar_calificar(uuid, uuid[]) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.truescore_guardar_asistencia(p_match_id uuid, p_marks jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_match record; v_fin timestamptz; r record; v_mark text;
  v_faltan int := 0; v_asis int := 0; v_tarde int := 0; v_no int := 0; v_bono jsonb;
  v_plazo int := (public.truescore_cfg('confirmacion_plazo_horas'))::int;
  v_sin_costo boolean;
  v_nuevos uuid[] := '{}';
  v_abre timestamptz;
begin
  select * into v_match from public.matches where id = p_match_id;
  if v_match.asistencia_confirmada_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'reason', 'Ya confirmaste la asistencia de este partido');
  end if;
  if v_match.asistencia_vencida_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'Se venció el plazo para confirmar: el partido quedó neutro');
  end if;
  v_fin := v_match.hora + make_interval(mins => coalesce(v_match.duracion_min, 90));
  if now() < v_fin then return jsonb_build_object('ok', false, 'reason', 'El partido todavía no ha terminado'); end if;
  if now() > v_fin + make_interval(hours => v_plazo) then
    return jsonb_build_object('ok', false, 'reason', format('El plazo para confirmar la asistencia era de %s h después del partido', v_plazo));
  end if;
  for r in select a.id_jugador from public.attendees a
     where a.id_partido = p_match_id and a.estado in ('inscrito', 'confirmado_gps') and a.id_jugador is distinct from v_match.id_organizador
  loop
    if public.truescore_normalizar_marca(p_marks->>(r.id_jugador::text)) is null then v_faltan := v_faltan + 1; end if;
  end loop;
  if v_faltan > 0 then
    return jsonb_build_object('ok', false, 'faltan', v_faltan, 'reason', format('Marca a todos los jugadores antes de confirmar (faltan %s)', v_faltan));
  end if;
  for r in select a.id, a.id_jugador, a.estado, a.origen from public.attendees a
     where a.id_partido = p_match_id and a.estado in ('inscrito', 'confirmado_gps') and a.id_jugador is distinct from v_match.id_organizador
     order by a.id_jugador for update
  loop
    v_mark := public.truescore_normalizar_marca(p_marks->>(r.id_jugador::text));
    -- 284: lo sentó el organizador y nunca confirmó que iba.
    v_sin_costo := r.origen = 'asiento_asignado' and r.estado <> 'confirmado_gps';
    if v_mark in ('asistio', 'tarde') and r.estado <> 'confirmado_gps' then
      v_nuevos := v_nuevos || r.id_jugador;
    end if;
    if v_mark in ('asistio', 'tarde') then
      update public.attendees set estado = 'confirmado_gps', asistencia = v_mark, confirmado_at = coalesce(confirmado_at, now()) where id = r.id;
      if r.estado <> 'confirmado_gps' then
        update public.profiles set asistencias_confirmadas = asistencias_confirmadas + 1 where id = r.id_jugador;
      end if;
    else
      update public.attendees set estado = 'no_asistio', asistencia = v_mark where id = r.id;
      if r.estado = 'confirmado_gps' then
        update public.profiles set asistencias_confirmadas = greatest(0, asistencias_confirmadas - 1) where id = r.id_jugador;
      end if;
    end if;
    if v_mark = 'asistio' then
      perform public.truescore_registrar(r.id_jugador, p_match_id, 'asistio', 'asistencia:' || r.id, format('Asististe a «%s»', v_match.titulo));
      v_asis := v_asis + 1;
    elsif v_sin_costo then
      perform public.truescore_registrar(r.id_jugador, p_match_id, 'neutro', 'asistencia:' || r.id,
        format('Te sumaron a «%s» sin preguntarte: no afecta tu puntaje', v_match.titulo));
      if v_mark = 'tarde' then v_tarde := v_tarde + 1; else v_no := v_no + 1; end if;
    elsif v_mark = 'tarde' then
      perform public.truescore_registrar(r.id_jugador, p_match_id, 'tarde', 'asistencia:' || r.id, format('Llegaste tarde a «%s»', v_match.titulo));
      insert into public.notifications (user_id, type, title, body, data)
      values (r.id_jugador, 'match_attendance', 'Quedaste con llegada tarde', format('El organizador marcó que llegaste tarde a «%s».', v_match.titulo), jsonb_build_object('matchId', p_match_id));
      v_tarde := v_tarde + 1;
    else
      perform public.truescore_registrar(r.id_jugador, p_match_id, 'planton', 'asistencia:' || r.id, format('No fuiste a «%s» y no avisaste', v_match.titulo));
      insert into public.notifications (user_id, type, title, body, data)
      values (r.id_jugador, 'match_attendance', 'Quedaste como ausente', format('El organizador marcó que no asististe a «%s».', v_match.titulo), jsonb_build_object('matchId', p_match_id));
      v_no := v_no + 1;
    end if;
  end loop;
  -- 284: si se jugó, quien organiza y estaba inscrito también asistió. Sin
  -- esto no podía calificar ni ser calificado.
  if v_asis + v_tarde > 0 then
    update public.attendees set estado = 'confirmado_gps', confirmado_at = coalesce(confirmado_at, now())
     where id_partido = p_match_id and id_jugador = v_match.id_organizador and estado = 'inscrito';
    if found then
      update public.profiles set asistencias_confirmadas = asistencias_confirmadas + 1 where id = v_match.id_organizador;
      v_nuevos := v_nuevos || v_match.id_organizador;
    end if;
  end if;
  -- El aviso para calificar a quienes recién quedaron habilitados. Si todavía
  -- no se abre, o se acaba de abrir, los toma `send_rating_reminders`.
  v_abre := greatest(v_fin, v_match.hora + interval '90 minutes');
  if cardinality(v_nuevos) > 0
     and (now() > v_abre + interval '10 minutes' or (v_match.rating_reminder_sent_at is not null and now() >= v_abre)) then
    perform public._avisar_calificar(p_match_id, v_nuevos);
    update public.matches set rating_reminder_sent_at = coalesce(rating_reminder_sent_at, now()) where id = p_match_id;
  end if;
  update public.matches set asistencia_confirmada_at = now(), estado = case when estado in ('cancelado', 'finalizado') then estado else 'finalizado' end where id = p_match_id;
  -- 135: «partido realizado» = alguien asistió.
  if public.flag_activo('truescore_fase2') and v_asis + v_tarde > 0 then
    v_bono := public.truescore_registrar(v_match.id_organizador, p_match_id, 'bono_organizador', 'bono:' || p_match_id,
      format('Confirmaste a tiempo la asistencia de «%s»', v_match.titulo),
      extract(epoch from (now() - v_fin)) / 3600.0);
  end if;
  return jsonb_build_object('ok', true, 'presentes', v_asis, 'tarde', v_tarde, 'ausentes', v_no,
    'bono', coalesce((v_bono->>'nominal')::int, 0));
end $function$;

create or replace function public.send_rating_reminders()
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare
  m record;
  v_quienes uuid[];
begin
  -- 284: desde que de verdad se puede calificar (terminó y pasaron 90 minutos
  -- del inicio), y se marca sólo si alguien recibió el aviso. Un partido
  -- cancelado no se califica (124).
  for m in
    select id from public.matches
     where rating_reminder_sent_at is null
       and estado <> 'cancelado'
       and greatest(hora + make_interval(mins => coalesce(duracion_min, 90)), hora + interval '90 minutes')
           between now() - interval '15 minutes' and now()
  loop
    select array_agg(distinct a.id_jugador) into v_quienes
      from public.attendees a
     where a.id_partido = m.id and a.estado = 'confirmado_gps' and a.id_jugador is not null;
    if v_quienes is not null then
      perform public._avisar_calificar(m.id, v_quienes);
      update public.matches set rating_reminder_sent_at = now() where id = m.id;
    end if;
  end loop;
end;
$function$;

-- Con la hora cambiada, los avisos de la fecha anterior ya no cuentan.
create or replace function public.tg_hora_nueva_avisos_nuevos()
returns trigger language plpgsql set search_path to 'public'
as $function$
begin
    new.reminder_sent_at := null;
    new.rating_reminder_sent_at := null;
    return new;
end;
$function$;
revoke all on function public.tg_hora_nueva_avisos_nuevos() from public, anon, authenticated;
drop trigger if exists trg_hora_nueva_avisos_nuevos on public.matches;
create trigger trg_hora_nueva_avisos_nuevos before update of hora on public.matches
  for each row when (new.hora is distinct from old.hora)
  execute function public.tg_hora_nueva_avisos_nuevos();

-- «Pedir confirmación de asistencia» se decide antes del partido.
create or replace function public.tg_pedir_asistencia_antes_de_jugar()
returns trigger language plpgsql set search_path to 'public'
as $function$
begin
    if current_user = 'authenticated' and old.hora <= now() then
        raise exception
          'El partido ya empezó: no se puede cambiar si pide confirmar la asistencia (ASISTENCIA_YA_EMPEZO)';
    end if;
    return new;
end;
$function$;
revoke all on function public.tg_pedir_asistencia_antes_de_jugar() from public, anon, authenticated;
drop trigger if exists trg_pedir_asistencia_antes_de_jugar on public.matches;
create trigger trg_pedir_asistencia_antes_de_jugar before update of pedir_asistencia on public.matches
  for each row when (new.pedir_asistencia is distinct from old.pedir_asistencia)
  execute function public.tg_pedir_asistencia_antes_de_jugar();

CREATE OR REPLACE FUNCTION public.notify_match_updated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_cambios text[] := array[]::text[];
    v_row     record;
    v_body    text;
    v_club    boolean := new.challenge_proposal_id is not null;
    v_local   timestamp := new.hora at time zone 'America/Santiago';
begin
    if new.estado = 'cancelado' then
        return new; -- la cancelación tiene su propio aviso
    end if;

    -- `array_append` y no `||`: con un literal sin tipo, `||` resuelve
    -- `anyarray || anyarray` e intenta leer el texto como arreglo (44c).
    if new.hora is distinct from old.hora then
        v_cambios := array_append(v_cambios, 'la fecha y hora');
    end if;
    if new.cancha_nombre is distinct from old.cancha_nombre then
        v_cambios := array_append(v_cambios, 'la cancha');
    end if;
    if new.comuna is distinct from old.comuna then
        v_cambios := array_append(v_cambios, 'la comuna');
    end if;
    if new.direccion is distinct from old.direccion
       or new.latitud is distinct from old.latitud
       or new.longitud is distinct from old.longitud then
        v_cambios := array_append(v_cambios, 'la dirección');
    end if;
    if new.duracion_min is distinct from old.duracion_min then
        v_cambios := array_append(v_cambios, 'la duración');
    end if;
    if new.precio_cuota is distinct from old.precio_cuota then
        v_cambios := array_append(v_cambios, 'la cuota');
    end if;

    if array_length(v_cambios, 1) is null then
        return new;
    end if;

    if v_club then
        v_body := format('Los dos clubes acordaron cambiar %s de «%s».',
                         array_to_string(v_cambios, ', '), new.titulo);
    else
        v_body := format('El organizador cambió %s de «%s».',
                         array_to_string(v_cambios, ', '), new.titulo);
    end if;

    -- El aviso decía QUE cambió la hora y no A CUÁL: había que abrir el partido.
    if new.hora is distinct from old.hora and v_local is not null then
        v_body := v_body || format(' Ahora es el %s %s de %s a las %s.',
            (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from v_local)::int],
            extract(day from v_local)::int,
            (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from v_local)::int],
            to_char(v_local, 'HH24:MI'));
    end if;

    for v_row in
        select id_jugador from public.attendees
        where id_partido = new.id
          and estado in ('pendiente', 'inscrito', 'confirmado_gps')
          and (v_club or id_jugador is distinct from new.id_organizador)
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_row.id_jugador, 'match_updated', 'Cambió tu partido', v_body,
                jsonb_build_object('matchId', new.id));
    end loop;

    return new;
end;
$function$;

-- ── Lista de espera ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.reject_join(p_match_id uuid, p_player_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user  uuid := auth.uid();
  v_match record;
  v_borrada uuid;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'No autenticado');
  end if;

  -- Mismo orden de bloqueos que el resto: primero el partido. Sin esto,
  -- rechazar podía cruzarse con aprobar al mismo jugador.
  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Partido no encontrado');
  end if;

  if v_match.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false,
      'reason', 'En un partido entre clubes la nómina la confirma un administrador de cada club');
  end if;

  if v_match.id_organizador is distinct from v_user then
    return jsonb_build_object('ok', false, 'reason', 'Solo el organizador puede rechazar');
  end if;

  -- La reclamación es el propio borrado, y exige que siga PENDIENTE: un
  -- jugador ya aceptado no sale por acá, sale del plantel.
  delete from public.attendees
   where id_partido = p_match_id
     and id_jugador = p_player_id
     and estado = 'pendiente'
  returning id into v_borrada;

  if v_borrada is null then
    return jsonb_build_object('ok', false, 'reason', 'No hay solicitud pendiente');
  end if;

  perform public.create_notification(
    p_player_id, 'join_rejected', 'Tu solicitud no fue aceptada',
    'El organizador de ' || coalesce(v_match.titulo, 'el partido')
      || ' no aprobó tu solicitud esta vez',
    jsonb_build_object('matchId', p_match_id)
  );

  -- 284: el cupo que esperaba esta solicitud pasa al siguiente de la lista.
  perform public.avanzar_lista_de_espera(p_match_id);

  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_join_request(p_match_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_user_id uuid := auth.uid();
    v_borradas integer;
begin
    if v_user_id is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    -- Mismo orden de bloqueos que el resto: primero el partido.
    perform 1 from public.matches where id = p_match_id for update;

    delete from public.attendees
     where id_partido = p_match_id
       and id_jugador = v_user_id
       and estado = 'pendiente';

    get diagnostics v_borradas = row_count;

    -- Volver a pulsar no es un error: el resultado es el mismo.
    if v_borradas = 0 then
        return json_build_object('ok', true, 'sinSolicitud', true);
    end if;
    perform public.avanzar_lista_de_espera(p_match_id);
    return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.join_waitlist(p_match_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_uid uuid := auth.uid(); v_match record; v_pos integer; v_trust integer; v_edad integer;
begin
    if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
    select * into v_match from public.matches where id = p_match_id;
    if not found then return jsonb_build_object('ok', false, 'reason', 'El partido no existe'); end if;
    if v_match.estado <> 'abierto' and v_match.estado <> 'lleno' then
        return jsonb_build_object('ok', false, 'reason', 'Este partido ya no acepta jugadores');
    end if;
    if v_match.hora <= now() then return jsonb_build_object('ok', false, 'reason', 'Este partido ya comenzó'); end if;
    if v_match.id_organizador = v_uid then return jsonb_build_object('ok', false, 'reason', 'Organizas este partido'); end if;
    if exists (select 1 from public.attendees where id_partido = p_match_id and id_jugador = v_uid and estado <> 'cancelado') then
        return jsonb_build_object('ok', false, 'reason', 'Ya tienes cupo o una solicitud en este partido');
    end if;
    select trust_score, edad into v_trust, v_edad from public.profiles where id = v_uid;
    if coalesce(v_match.min_trust_score, 0) > 0 and coalesce(v_trust, 0) < v_match.min_trust_score then
        return jsonb_build_object('ok', false, 'reason',
            format('Este partido pide Trust Score %s o más y tú tienes %s', v_match.min_trust_score, coalesce(v_trust, 0)));
    end if;
    if v_edad is not null and ((v_match.edad_min is not null and v_edad < v_match.edad_min)
        or (v_match.edad_max is not null and v_edad > v_match.edad_max)) then
        return jsonb_build_object('ok', false, 'reason', 'Tu edad está fuera del rango del partido');
    end if;
    insert into public.match_waitlist (id_partido, id_jugador) values (p_match_id, v_uid)
    on conflict (id_partido, id_jugador) do nothing;
    -- 284: si ya hay un cupo libre, el turno se reparte ahora.
    if coalesce(v_match.cupos_disponibles, 0) > 0 then
        perform public.avanzar_lista_de_espera(p_match_id);
    end if;
    select l.posicion into v_pos from public.lista_de_espera(p_match_id) l where l.id_jugador = v_uid;
    return jsonb_build_object('ok', true, 'posicion', v_pos,
      'prioridad', public.truescore_prioridad_espera(v_trust));
end;
$function$;

CREATE OR REPLACE FUNCTION public.barrer_lista_de_espera()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    r record;
    v_avisados integer := 0;
begin
    for r in
        select distinct w.id_partido
          from public.match_waitlist w
          join public.matches m on m.id = w.id_partido
         where m.estado in ('abierto', 'lleno')
           and m.hora > now()
           and ((w.confirmar_antes_de is not null and w.confirmar_antes_de <= now())
             -- 284: hay cupo libre y a quien espera nadie le avisó. Con una
             -- solicitud por responder se espera a que el organizador decida.
             or (w.avisado_at is null
                 and m.cupos_disponibles > (select count(*) from public.match_waitlist t
                                             where t.id_partido = m.id and t.confirmar_antes_de > now())
                 and not (m.aprobacion = 'manual' and exists (
                       select 1 from public.attendees a where a.id_partido = m.id and a.estado = 'pendiente'))))
    loop
        v_avisados := v_avisados + public.avanzar_lista_de_espera(r.id_partido);
    end loop;
    return v_avisados;
end;
$function$;

-- ── Reportes de juego ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fairplay_reportar(p_match_id uuid, p_reportado uuid, p_motivo text, p_comentario text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid(); v_match record; v_fin timestamptz; v_ts int; v_id bigint;
  v_plazo interval := make_interval(hours => (public.truescore_cfg('fairplay_plazo_horas'))::int);
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;
  if not (public.flag_activo('truescore_fase1') and public.flag_activo('truescore_fase3')) then
    return jsonb_build_object('ok', false, 'reason', 'Los reportes de fair play todavía no están disponibles');
  end if;
  if p_motivo not in ('juego_brusco', 'antideportivo', 'agresion_fisica') then
    return jsonb_build_object('ok', false, 'reason', 'Motivo no válido');
  end if;
  if p_reportado = v_uid then return jsonb_build_object('ok', false, 'reason', 'No puedes reportarte a ti mismo'); end if;
  select * into v_match from public.matches where id = p_match_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'El partido no existe'); end if;
  if v_match.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false, 'reason', 'Los encuentros entre clubes no tienen reportes de fair play');
  end if;
  if v_match.estado = 'cancelado' then return jsonb_build_object('ok', false, 'reason', 'Este partido no se jugó'); end if;
  v_fin := v_match.hora + make_interval(mins => coalesce(v_match.duracion_min, 90));
  if now() < v_fin then return jsonb_build_object('ok', false, 'reason', 'Podrás reportar cuando termine el partido'); end if;
  if now() > v_fin + v_plazo then
    return jsonb_build_object('ok', false, 'reason',
      format('Pasaron las %s h para reportar este partido', public.truescore_cfg('fairplay_plazo_horas')));
  end if;
  if not exists (select 1 from public.attendees where id_partido = p_match_id and id_jugador = v_uid
                    and estado in ('inscrito', 'confirmado_gps'))
     and v_match.id_organizador is distinct from v_uid then
    return jsonb_build_object('ok', false, 'reason', 'Solo pueden reportar quienes estaban en el partido');
  end if;
  if not exists (select 1 from public.attendees where id_partido = p_match_id and id_jugador = p_reportado
                    and estado in ('inscrito', 'confirmado_gps'))
     and v_match.id_organizador is distinct from p_reportado then
    return jsonb_build_object('ok', false, 'reason', 'Esa persona no estaba en el partido');
  end if;
  select trust_score into v_ts from public.profiles where id = v_uid;
  insert into public.fairplay_reportes (match_id, reporter_id, reported_id, motivo, comentario, reporter_truescore)
  values (p_match_id, v_uid, p_reportado, p_motivo, nullif(btrim(coalesce(p_comentario, '')), ''), coalesce(v_ts, 0))
  on conflict (match_id, reporter_id, reported_id) do nothing
  returning id into v_id;
  if v_id is null then return jsonb_build_object('ok', false, 'reason', 'Ya reportaste a esta persona en este partido'); end if;
  if p_motivo = 'agresion_fisica' and v_match.id_organizador is distinct from v_uid then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_match.id_organizador, 'match_attendance', 'Reportaron una agresión física',
            format('Un jugador reportó una agresión física en «%s». Revísalo en Gestionar partido: si la viste, confírmala.', v_match.titulo),
            jsonb_build_object('matchId', p_match_id));
  end if;
  return jsonb_build_object('ok', true, 'reporte_id', v_id);
end $function$;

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
         and public.fairplay_reporte_valido(r.id)
  ) then
    return jsonb_build_object('ok', false, 'reason',
      'Para confirmar una agresión tiene que haberla reportado también otro jugador que haya asistido');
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

-- ── Cancelar, cambiarse y reclamar ───────────────────────────

CREATE OR REPLACE FUNCTION public.cancel_match(p_match_id uuid, p_tipo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_uid     uuid := auth.uid();
    v_match   record;
    v_reglas  jsonb := public.partido_reglas();
    v_penalty integer;
    v_row     record;
    v_tipo    text := coalesce(nullif(p_tipo, ''), 'otro');
begin
    if v_uid is null then
        return jsonb_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if v_tipo not in ('lluvia', 'cierre_cancha', 'otro') then
        return jsonb_build_object('ok', false, 'reason', 'Tipo de cancelación no válido');
    end if;

    select * into v_match from public.matches where id = p_match_id for update;
    if not found then
        return jsonb_build_object('ok', false, 'reason', 'El partido no existe');
    end if;
    if v_match.id_organizador is distinct from v_uid then
        return jsonb_build_object('ok', false, 'reason', 'Solo el organizador puede cancelar el partido');
    end if;
    if v_match.estado = 'cancelado' then
        return jsonb_build_object('ok', true, 'penalty', 0, 'already', true);
    end if;

    -- GUARDA 50: un partido entre clubes no se cancela por acá.
    if v_match.challenge_proposal_id is not null then
        return jsonb_build_object('ok', false, 'reason',
            'Un encuentro entre clubes se cancela desde el hilo del desafío, no desde el partido');
    end if;

    -- 284: lo que ya se jugó no se cancela.
    if v_match.estado = 'finalizado'
       or v_match.hora + make_interval(mins => coalesce(v_match.duracion_min, 90)) <= now() then
        return jsonb_build_object('ok', false, 'reason', 'Este partido ya terminó: no se puede cancelar');
    end if;

    update public.matches
       set estado = 'cancelado', tipo_cancelacion = v_tipo
     where id = p_match_id;

    if public.flag_activo('truescore_fase1') then
        v_penalty := public.truescore_registrar_cancelacion(p_match_id, v_tipo);
    else
        v_penalty := case
            when v_match.hora - now() > make_interval(
                    hours => (v_reglas->>'ventana_sin_penalizacion_horas')::int)
            then (v_reglas->>'penalizacion_cancelar_temprano')::int
            else (v_reglas->>'penalizacion_cancelar_tarde')::int
        end;
        update public.profiles
           set trust_score = greatest(0, trust_score - v_penalty)
         where id = v_uid;
    end if;

    for v_row in
        select id_jugador from public.attendees
        where id_partido = p_match_id
          and estado in ('pendiente', 'inscrito', 'confirmado_gps')
          and id_jugador <> v_uid
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_row.id_jugador, 'match_cancelled', 'Se canceló el partido',
                case
                    when coalesce(v_match.motivo_cancelacion, '') = ''
                    then format('«%s» fue cancelado por el organizador.', v_match.titulo)
                    else format('«%s» fue cancelado. Motivo: %s',
                                v_match.titulo, v_match.motivo_cancelacion)
                end,
                jsonb_build_object('matchId', p_match_id));
    end loop;

    for v_row in
        select id_jugador from public.match_waitlist where id_partido = p_match_id
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_row.id_jugador, 'match_cancelled', 'Se canceló el partido',
                format('«%s» fue cancelado, así que la lista de espera se cerró.', v_match.titulo),
                jsonb_build_object('matchId', p_match_id));
    end loop;

    delete from public.match_waitlist where id_partido = p_match_id;

    return jsonb_build_object('ok', true, 'penalty', v_penalty, 'tipo', v_tipo);
end;
$function$;

CREATE OR REPLACE FUNCTION public.swap_match(p_old uuid, p_new uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_old record; v_new record; v_estado text; v_att uuid; v_prof record; v_username text;
  v_solto boolean := false; v_pen int := 0; v_ts jsonb; v_horas numeric; v_origen text;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;

  select * into v_old from public.matches where id = p_old for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido original no existe'); end if;

  if v_old.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false,
      'reason', 'Este es un partido entre clubes: las bajas se gestionan por club');
  end if;

  if v_old.id_organizador = v_user then
    return jsonb_build_object('ok', false, 'reason', 'Eres el anfitrión: debes cancelar tu partido');
  end if;

  if v_old.estado = 'cancelado' then
    return jsonb_build_object('ok', false, 'reason',
      'Tu partido original fue cancelado: puedes inscribirte en el otro directamente, sin costo');
  end if;
  if v_old.estado = 'finalizado' then
    return jsonb_build_object('ok', false, 'reason', 'Tu partido original ya terminó');
  end if;

  if v_old.hora <= now() + interval '2 hours' then
    return jsonb_build_object('ok', false, 'reason', 'Faltan menos de 2 horas para tu partido original');
  end if;

  select * into v_new from public.matches where id = p_new;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido no encontrado'); end if;
  if v_new.estado <> 'abierto' then return jsonb_build_object('ok', false, 'reason', 'El partido no está abierto'); end if;
  if v_new.hora <= now() then return jsonb_build_object('ok', false, 'reason', 'Este partido ya comenzó'); end if;
  if v_new.cupos_disponibles <= 0 then return jsonb_build_object('ok', false, 'reason', 'No quedan cupos'); end if;

  select trust_score, estado, suspended_until into v_prof from public.profiles where id = v_user;
  if v_prof.estado = 'suspendido' and (v_prof.suspended_until is null or v_prof.suspended_until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'Tu cuenta está suspendida temporalmente');
  end if;
  if coalesce(v_prof.trust_score,0) < coalesce(v_new.min_trust_score,0) then
    return jsonb_build_object('ok', false, 'reason',
      'Trust Score insuficiente: necesitas ' || v_new.min_trust_score || ' y tienes ' || coalesce(v_prof.trust_score,0));
  end if;

  delete from public.attendees
   where id_partido = p_old
     and id_jugador = v_user
     and estado in ('inscrito','confirmado_gps','pendiente')
  returning estado, id, origen into v_estado, v_att, v_origen;

  if found and v_estado in ('inscrito','confirmado_gps') then
    v_solto := true;
    update public.matches
       set cupos_disponibles = cupos_disponibles + 1,
           estado = case when estado = 'lleno' then 'abierto' else estado end
     where id = p_old;
    insert into public.messages (sender_id, match_id, content)
    values (v_user, p_old, 'Un jugador se ha salido, ¡vuelve a haber un cupo disponible!');
    -- 284: el mismo aviso que al salirse (276).
    select username into v_username from public.profiles where id = v_user;
    perform public.create_notification(
      v_old.id_organizador, 'match_left',
      coalesce(v_username, 'Un jugador') || ' salió de tu partido',
      'Se liberó un cupo en «' || coalesce(v_old.titulo, 'Partido') || '».',
      jsonb_build_object('matchId', p_old, 'playerId', v_user));
  end if;

  -- 237: a quien sentó el organizador nadie le preguntó; salirse no le cuesta
  -- (182) y cambiarse tampoco. `truescore_costo_salida` ya le decía 0.
  if v_solto and v_origen is distinct from 'asiento_asignado' then
    if public.flag_activo('truescore_fase1') then
      v_horas := greatest(extract(epoch from (v_old.hora - now())) / 3600.0, 0);
      v_ts := public.truescore_registrar(v_user, p_old, 'salida', 'salida:' || v_att,
        format('Te cambiaste de partido con %s h de aviso', round(v_horas, 1)), v_horas);
      v_pen := abs(coalesce((v_ts->>'nominal')::int, 0));
    else
      v_pen := 3;
      update public.profiles set trust_score = greatest(trust_score - 3, 0) where id = v_user;
    end if;
  end if;

  if v_new.aprobacion = 'manual' then
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'pendiente');
    select username into v_username from public.profiles where id = v_user;
    perform public.create_notification(
      v_new.id_organizador, 'join_request',
      coalesce(v_username,'Alguien') || ' quiere unirse a tu partido',
      coalesce(v_new.titulo,'Partido'),
      jsonb_build_object('matchId', p_new, 'playerId', v_user)
    );
    return jsonb_build_object('ok', true, 'pending', true, 'penalty', v_pen);
  else
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'inscrito');
    update public.matches set cupos_disponibles = cupos_disponibles - 1 where id = p_new;
    return jsonb_build_object('ok', true, 'pending', false, 'penalty', v_pen);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.truescore_reclamar(p_match_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    return jsonb_build_object('ok', false, 'reason', 'No tienes una marca que te haya quitado puntos en este partido');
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
     and a.id_jugador <> v_uid and a.id_jugador is distinct from v_match.id_organizador;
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
       and a.id_jugador <> v_uid and a.id_jugador is distinct from v_match.id_organizador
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
  -- 284: quien organizó puede haber borrado su cuenta.
  perform public.create_notification(v_match.id_organizador, 'match_attendance', 'Reclamaron una marca de asistencia',
          format(case when v_atraso
                      then '@%s dice que llegó a tiempo a «%s». Si %s compañeros lo confirman, se corrige.'
                      else '@%s dice que sí estuvo en «%s». Si %s compañeros lo confirman, se corrige.' end,
                 coalesce(v_username, 'Un jugador'), v_match.titulo, v_min),
          jsonb_build_object('matchId', p_match_id));
  return jsonb_build_object('ok', true, 'reclamo_id', v_id, 'companeros', v_companeros, 'vence_at', v_ev.created_at + v_plazo);
end $function$;

-- ── Aviso antes del plazo para confirmar la asistencia ───────

create table if not exists public.avisos_de_asistencia (
  match_id uuid not null references public.matches(id) on delete cascade,
  momento  text not null check (momento in ('termino', 'ultimo')),
  created_at timestamptz not null default now(),
  primary key (match_id, momento)
);
alter table public.avisos_de_asistencia enable row level security;
revoke all on public.avisos_de_asistencia from public, anon, authenticated;
comment on table public.avisos_de_asistencia is
  'Qué recordatorios de confirmar asistencia ya salieron (284). Sólo la usa la tarea programada.';

create or replace function public.truescore_avisar_sin_confirmar()
returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_horas int := (public.truescore_cfg('confirmacion_plazo_horas'))::int;
  m record; v_ultimo boolean; v_n int := 0;
begin
  if not public.flag_activo('truescore_fase1') then return 0; end if;
  for m in
    select x.id, x.titulo, x.id_organizador, x.vence from (
      select p.*, p.hora + make_interval(mins => coalesce(p.duracion_min, 90), hours => v_horas) as vence
        from public.matches p
       where p.hora > now() - make_interval(hours => v_horas + 24) and p.hora < now()) x
     where x.challenge_proposal_id is null and x.id_organizador is not null
       and x.estado <> 'cancelado' and coalesce(x.pedir_asistencia, true)
       and x.asistencia_confirmada_at is null and x.asistencia_vencida_at is null
       and x.vence > now() and x.vence - make_interval(hours => v_horas) <= now()
       and exists (select 1 from public.attendees a
                    where a.id_partido = x.id and a.estado in ('inscrito', 'confirmado_gps')
                      and a.id_jugador is distinct from x.id_organizador)
  loop
    v_ultimo := m.vence - now() <= interval '4 hours';
    insert into public.avisos_de_asistencia (match_id, momento)
    values (m.id, case when v_ultimo then 'ultimo' else 'termino' end) on conflict do nothing;
    continue when not found;
    perform public.create_notification(m.id_organizador, 'match_attendance',
      case when v_ultimo then 'Te quedan pocas horas para confirmar quién fue' else '¿Quién fue al partido?' end,
      format('Confirma la asistencia de «%s» antes del %s a las %s. Si no, tu TrueScore baja %s puntos.',
             m.titulo, to_char(m.vence at time zone 'America/Santiago', 'DD/MM'),
             to_char(m.vence at time zone 'America/Santiago', 'HH24:MI'),
             public.truescore_cfg('sin_confirmar_puntos')),
      jsonb_build_object('matchId', m.id));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;
revoke all on function public.truescore_avisar_sin_confirmar() from public, anon, authenticated;
select cron.schedule('futfinder-avisar-asistencia', '*/15 * * * *', 'select public.truescore_avisar_sin_confirmar();');
