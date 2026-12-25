-- =============================================================
-- 237. LOS INTERRUPTORES DEL PARTIDO MANDAN
--
-- Hallados el 2026-12-24 revisando lo que ve un jugador casual. Tres cosas
-- que la pantalla promete y el servidor no cumplía:
--
-- 1. `swap_match` (134): a quien sentó el organizador (`asiento_asignado`)
--    la app le decía «No afecta tu TrueScore» —es lo que responde
--    `truescore_costo_salida` desde la 182— y al cambiarse de partido se le
--    cobraba igual. Ahora vale lo mismo que en `leave_match_penalized`.
--
-- 2. `truescore_cerrar_sin_confirmar` (134): con «Pedir confirmación de
--    asistencia» apagado, a las 24 h el organizador perdía puntos por no
--    confirmarla y le llegaba un aviso diciéndolo. Ahora el partido queda
--    neutro para todos, sin cobro ni aviso.
--
-- 3. `send_match_reminders` (128): el recordatorio de 1 hora salía aunque
--    «Notificar jugadores 1 h antes» estuviera apagado.
--
-- Son los cuerpos DESPLEGADOS (comparados contra producción el 2026-12-25)
-- con esos cambios y nada más. El de la asistencia es el de la 134 con el
-- `is distinct from` que le puso la 176 al borrar cuentas. Las firmas
-- no cambian, así que los permisos se conservan; se repiten por las dudas.
--
-- Regresión: supabase/tests/237_los_interruptores_del_partido_mandan_test.sql
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. Cambiarse desde un asiento asignado no cuesta ─────────────
create or replace function public.swap_match(p_old uuid, p_new uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.swap_match(uuid, uuid) from public, anon;
grant execute on function public.swap_match(uuid, uuid) to authenticated;

-- ── 2. Sin pedir asistencia no hay nada que cobrar ───────────────
create or replace function public.truescore_cerrar_sin_confirmar()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_desde timestamptz;
  v_plazo interval := make_interval(hours => (public.truescore_cfg('confirmacion_plazo_horas'))::int);
  m record; r record; v_n int := 0; v_nomina int;
begin
  if not public.flag_activo('truescore_fase1') then return 0; end if;
  select activado_at into v_desde from public.feature_flags where nombre = 'truescore_fase1';

  for m in
    select * from public.matches
     where challenge_proposal_id is null
       and estado <> 'cancelado'
       and asistencia_confirmada_at is null
       and asistencia_vencida_at is null
       and hora + make_interval(mins => coalesce(duracion_min, 90)) + v_plazo <= now()
       -- Un plazo que venció antes de activar TrueScore no se cobra.
       and hora + make_interval(mins => coalesce(duracion_min, 90)) + v_plazo > v_desde
     order by id
     for update skip locked
  loop
    v_nomina := 0;
    for r in
      select a.id, a.id_jugador from public.attendees a
       where a.id_partido = m.id
         and a.estado in ('inscrito', 'confirmado_gps')
         and a.id_jugador is distinct from m.id_organizador
       order by a.id_jugador
    loop
      perform public.truescore_registrar(r.id_jugador, m.id, 'neutro', 'neutro:' || r.id,
        case when coalesce(m.pedir_asistencia, true)
             then 'El organizador no confirmó la asistencia a tiempo'
             else 'Este partido no pedía confirmar la asistencia' end);
      v_nomina := v_nomina + 1;
    end loop;

    -- Sin nadie a quien marcar no había nada que confirmar. 237: y si el
    -- organizador publicó sin pedir asistencia, tampoco se le cobra.
    if v_nomina > 0 and coalesce(m.pedir_asistencia, true) then
      perform public.truescore_registrar(m.id_organizador, m.id, 'sin_confirmar_organizador',
        'sin_confirmar:' || m.id, format('No confirmaste la asistencia de «%s» a tiempo', m.titulo));
      insert into public.notifications (user_id, type, title, body, data)
      values (m.id_organizador, 'match_attendance', 'No confirmaste la asistencia',
              format('Pasaron %s h desde «%s» sin confirmar la asistencia: el partido quedó neutro para los jugadores y tu TrueScore bajó %s puntos.',
                     public.truescore_cfg('confirmacion_plazo_horas'), m.titulo,
                     public.truescore_cfg('sin_confirmar_puntos')),
              jsonb_build_object('matchId', m.id));
    end if;

    update public.matches set asistencia_vencida_at = now() where id = m.id;
    v_n := v_n + 1;
  end loop;

  return v_n;
end $$;

revoke all on function public.truescore_cerrar_sin_confirmar() from public, anon, authenticated;

-- ── 3. El recordatorio respeta su interruptor ────────────────────
create or replace function public.send_match_reminders()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  a record;
  v_when_str text;
begin
  for m in
    select id, titulo, hora, comuna, cancha_nombre
    from public.matches
    where estado = any (public.estados_que_ocupan_horario())
      and reminder_sent_at is null
      -- 237: el organizador puede publicar sin este aviso.
      and coalesce(recordatorio_1h, true)
      and hora between now() + interval '55 minutes'
                   and now() + interval '65 minutes'
  loop
    v_when_str := to_char(m.hora at time zone 'America/Santiago', 'HH24:MI');

    for a in
      select distinct id_jugador
      from public.attendees
      where id_partido = m.id
        and estado in ('inscrito', 'confirmado_gps')
        and id_jugador is not null
    loop
      perform public.create_notification(
        a.id_jugador,
        'match_reminder',
        'Tu partido empieza en 1 hora',
        coalesce(m.titulo, 'Partido')
          || ' · ' || coalesce(m.cancha_nombre, 'Cancha')
          || ' · ' || v_when_str,
        jsonb_build_object(
          'matchId', m.id,
          'when',    m.hora
        )
      );
    end loop;

    update public.matches
       set reminder_sent_at = now()
     where id = m.id;
  end loop;
end;
$$;

revoke all on function public.send_match_reminders() from public, anon, authenticated;
