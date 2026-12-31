-- 284: lo que pasa después de inscribirse. Asistencia, lista de espera,
-- reportes de juego, cancelar, avisos y reclamos. Con el rol
-- `authenticated`. Termina en ROLLBACK.
begin;

create temp table r284 (caso text, ok boolean, detalle text) on commit drop;

create function pg_temp.intenta(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v_n int; v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql;
    get diagnostics v_n = row_count;
    v := 'ok:' || v_n;
  exception when others then v := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.llama(p_uid uuid, p_expr text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute 'select (' || p_expr || ')::jsonb' into v;
  exception when others then v := jsonb_build_object('ok', false, 'error', sqlstate || ' ' || sqlerrm);
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.persona() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't284-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r284 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;


-- Un partido con gente; se crea a futuro y se mueve a la hora pedida.
create function pg_temp.partido(p_org uuid, p_hora timestamptz, p_quienes uuid[], p_dur int default 90, p_cupos int default 8, p_apro text default 'inmediata')
returns uuid language plpgsql as $$
declare m uuid; u uuid;
begin
  insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min,
    cupos_totales, cupos_disponibles, precio_cuota, nivel, aprobacion, recordatorio_1h, pedir_asistencia)
  values (p_org, 'Arnés 284', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.6,
    now() + (random() * 1000 + 200) * interval '1 day', p_dur, p_cupos, p_cupos, 0, 'recreativo', p_apro, true, true) returning id into m;
  foreach u in array p_quienes loop
    insert into public.attendees (id_partido, id_jugador, estado) values (m, u, 'inscrito');
  end loop;
  update public.matches set hora = p_hora where id = m;
  return m;
end $$;
create function pg_temp.avisos(p_uid uuid, p_tipo text, p_m uuid) returns int language sql as
$$ select count(*)::int from public.notifications where user_id = p_uid and type = p_tipo and data ->> 'matchId' = p_m::text $$;
create function pg_temp.ts(p_uid uuid) returns int language sql as $$ select trust_score from public.profiles where id = p_uid $$;

do $$
declare
  p uuid[]; m uuid; m2 uuid; r text; j jsonb; n int; antes int; antes2 int; rid bigint; t timestamptz;
begin
  select array_agg(pg_temp.persona()) into p from generate_series(1, 40);
  update public.profiles set edad = 30, onboarding_completed = true where id = any(p);
  -- Encendidas hace tiempo, como en producción: el cierre no cobra plazos
  -- vencidos antes de encenderlas, y una base recién armada las enciende hoy.
  update public.feature_flags set activo = true, activado_at = now() - interval '30 days' where nombre like 'truescore_fase%';

  -- ── 66 y 74 ──
  m := pg_temp.partido(p[1], now() - interval '3 hours', array[p[2], p[3], p[4], p[5]]);
  update public.attendees set origen = 'asiento_asignado' where id_partido = m and id_jugador in (p[2], p[5]);
  update public.attendees set estado = 'confirmado_gps' where id_partido = m and id_jugador = p[5];
  antes := pg_temp.ts(p[2]); antes2 := pg_temp.ts(p[3]);
  j := pg_temp.llama(p[1], format('public.save_match_attendance(%L, %L::jsonb)', m,
         jsonb_build_object(p[2], 'no_fue', p[3], 'no_fue', p[4], 'asistio', p[5], 'no_fue')));
  perform pg_temp.caso('66 se guarda', j ->> 'ok' = 'true', j::text);
  perform pg_temp.caso('66 a quien sentaron no se le cobra', pg_temp.ts(p[2]) = antes, pg_temp.ts(p[2]) || ' de ' || antes);
  perform pg_temp.caso('66 quien se inscribió sí', pg_temp.ts(p[3]) < antes2);
  perform pg_temp.caso('66 y quien confirmó su llegada también', exists (select 1 from public.truescore_eventos where user_id = p[5] and match_id = m and tipo = 'planton'));
  perform pg_temp.caso('66 sin costo no hay reclamo', pg_temp.llama(p[2], format('public.truescore_reclamar(%L)', m)) ->> 'ok' = 'false');
  perform pg_temp.caso('74 quien organiza queda como asistente', exists (select 1 from public.attendees where id_partido = m and id_jugador = p[1] and estado = 'confirmado_gps'));
  r := pg_temp.intenta(p[4], format('insert into public.ratings (match_id, rater_id, rated_id, puntualidad, fairplay, nivel) values (%L, %L, %L, 5, 5, 3)', m, p[4], p[1]));
  perform pg_temp.caso('74 lo pueden calificar', r = 'ok:1', r);
  r := pg_temp.intenta(p[1], format('insert into public.ratings (match_id, rater_id, rated_id, puntualidad, fairplay, nivel) values (%L, %L, %L, 5, 5, 3)', m, p[1], p[4]));
  perform pg_temp.caso('74 y calificar', r = 'ok:1', r);
  perform pg_temp.caso('73 al guardar la asistencia llega el aviso', pg_temp.avisos(p[4], 'match_rate', m) = 1 and pg_temp.avisos(p[1], 'match_rate', m) = 1 and pg_temp.avisos(p[3], 'match_rate', m) = 0);

  -- ── 73: 60 minutos ──
  m := pg_temp.partido(p[6], now() - interval '65 minutes', array[p[7]], 60);
  update public.attendees set estado = 'confirmado_gps' where id_partido = m;
  perform public.send_rating_reminders();
  perform pg_temp.caso('73 a los 65 minutos todavía no', pg_temp.avisos(p[7], 'match_rate', m) = 0);
  update public.matches set hora = now() - interval '91 minutes' where id = m;
  perform public.send_rating_reminders(); perform public.send_rating_reminders();
  perform pg_temp.caso('73 a los 90 sí, una vez', pg_temp.avisos(p[7], 'match_rate', m) = 1);
  m := pg_temp.partido(p[8], now() - interval '92 minutes', array[p[9]]);
  perform public.send_rating_reminders();
  perform pg_temp.caso('73 sin a quién avisar no se marca', (select rating_reminder_sent_at is null from public.matches where id = m));
  j := pg_temp.llama(p[8], format('public.save_match_attendance(%L, %L::jsonb)', m, jsonb_build_object(p[9], 'asistio')));
  perform public.send_rating_reminders();
  perform pg_temp.caso('73 recién terminado: un solo aviso', pg_temp.avisos(p[9], 'match_rate', m) = 1, j::text);

  -- ── 67 y 68 ──
  m := pg_temp.partido(p[10], now() + interval '5 days', '{}', 90, 1, 'manual');
  insert into public.match_waitlist (id_partido, id_jugador, created_at) values (m, p[11], now() - interval '3 hours'), (m, p[12], now() - interval '2 hours'), (m, p[13], now() - interval '1 hour');
  perform public.avanzar_lista_de_espera(m);
  perform pg_temp.caso('67 el turno es del primero', pg_temp.avisos(p[11], 'waitlist_turn', m) = 1 and pg_temp.avisos(p[12], 'waitlist_turn', m) = 0);
  j := pg_temp.llama(p[11], format('public.request_join(%L)', m));
  perform public.barrer_lista_de_espera();
  perform pg_temp.caso('67 mientras el organizador decide, se espera', j ->> 'ok' = 'true' and pg_temp.avisos(p[12], 'waitlist_turn', m) = 0, j::text);
  j := pg_temp.llama(p[10], format('public.reject_join(%L, %L)', m, p[11]));
  perform pg_temp.caso('67 rechazada, le toca al segundo', j ->> 'ok' = 'true' and pg_temp.avisos(p[12], 'waitlist_turn', m) = 1, j::text);
  j := pg_temp.llama(p[12], format('public.request_join(%L)', m));
  j := pg_temp.llama(p[12], format('public.cancel_join_request(%L)', m));
  perform pg_temp.caso('67 retirada, al tercero', j ->> 'ok' = 'true' and pg_temp.avisos(p[13], 'waitlist_turn', m) = 1, j::text);
  m := pg_temp.partido(p[14], now() + interval '6 days', '{}', 90, 1);
  insert into public.match_waitlist (id_partido, id_jugador) values (m, p[15]);
  perform public.barrer_lista_de_espera();
  perform pg_temp.caso('67 la tarea encuentra un cupo que nadie avisó', pg_temp.avisos(p[15], 'waitlist_turn', m) = 1);
  perform public.barrer_lista_de_espera();
  perform pg_temp.caso('67 y no repite', pg_temp.avisos(p[15], 'waitlist_turn', m) = 1);
  m := pg_temp.partido(p[16], now() + interval '7 days', '{}', 90, 1);
  j := pg_temp.llama(p[17], format('public.join_waitlist(%L)', m));
  perform pg_temp.caso('68 con cupo libre, el turno es inmediato', j ->> 'ok' = 'true' and exists (select 1 from public.match_waitlist where id_partido = m and id_jugador = p[17] and confirmar_antes_de > now()), j::text);
  j := pg_temp.llama(p[17], format('public.join_match(%L)', m));
  perform pg_temp.caso('68 y puede tomarlo', j ->> 'ok' = 'true', j::text);
  j := pg_temp.llama(p[18], format('public.join_waitlist(%L)', m));
  perform pg_temp.caso('68 lleno: espera sin turno', j ->> 'ok' = 'true' and pg_temp.avisos(p[18], 'waitlist_turn', m) = 0, j::text);

  -- ── 69 ──
  m := pg_temp.partido(p[19], now() - interval '3 hours', array[p[20], p[21]]);
  insert into public.attendees (id_partido, id_jugador, estado) values (m, p[22], 'pendiente');
  update public.profiles set trust_score = 90 where id in (p[20], p[22]);
  j := pg_temp.llama(p[22], format('public.fairplay_reportar(%L, %L, ''agresion_fisica'')', m, p[21]));
  perform pg_temp.caso('69 una solicitud pendiente no reporta', j ->> 'ok' = 'false', j::text);
  j := pg_temp.llama(p[20], format('public.fairplay_reportar(%L, %L, ''agresion_fisica'')', m, p[22]));
  perform pg_temp.caso('69 ni es reportada', j ->> 'ok' = 'false', j::text);
  j := pg_temp.llama(p[20], format('public.fairplay_reportar(%L, %L, ''agresion_fisica'')', m, p[21]));
  rid := (j ->> 'reporte_id')::bigint;
  perform pg_temp.caso('69 quien estaba inscrito sí reporta', j ->> 'ok' = 'true', j::text);
  j := pg_temp.llama(p[19], format('public.fairplay_confirmar_agresion(%s)', rid));
  perform pg_temp.caso('69 sin asistencia de quien reportó no se confirma', j ->> 'ok' = 'false', j::text);
  j := pg_temp.llama(p[19], format('public.save_match_attendance(%L, %L::jsonb)', m, jsonb_build_object(p[20], 'asistio', p[21], 'asistio')));
  j := pg_temp.llama(p[19], format('public.fairplay_confirmar_agresion(%s)', rid));
  perform pg_temp.caso('69 con asistencia sí', j ->> 'ok' = 'true', j::text);

  -- ── 70, 71 y 72 ──
  m := pg_temp.partido(p[23], now() - interval '3 hours', array[p[24]]);
  r := pg_temp.intenta(p[23], format('update public.matches set pedir_asistencia = false where id = %L', m));
  perform pg_temp.caso('71 después de jugar no se apaga', r like '%ASISTENCIA_YA_EMPEZO%', r);
  r := pg_temp.intenta(p[23], format('update public.matches set pedir_asistencia = true, titulo = ''Otro'' where id = %L', m));
  perform pg_temp.caso('71 editar lo demás sigue', r = 'ok:1', r);
  j := pg_temp.llama(p[23], format('public.cancel_match(%L, ''lluvia'')', m));
  perform pg_temp.caso('70 terminado no se cancela', j ->> 'ok' = 'false' and (select estado <> 'cancelado' from public.matches where id = m), j::text);
  perform public.truescore_avisar_sin_confirmar(); perform public.truescore_avisar_sin_confirmar();
  perform pg_temp.caso('72 un aviso al terminar', pg_temp.avisos(p[23], 'match_attendance', m) = 1);
  update public.matches set hora = now() - interval '23 hours' where id = m;
  perform public.truescore_avisar_sin_confirmar(); perform public.truescore_avisar_sin_confirmar();
  perform pg_temp.caso('72 y otro antes del plazo', pg_temp.avisos(p[23], 'match_attendance', m) = 2);
  update public.matches set hora = now() - interval '26 hours' where id = m;
  antes := pg_temp.ts(p[23]);
  perform public.truescore_cerrar_sin_confirmar();
  perform pg_temp.caso('70 el cierre sigue descontando', pg_temp.ts(p[23]) < antes);
  m := pg_temp.partido(p[25], now() - interval '3 hours', array[p[26]]);
  update public.matches set pedir_asistencia = false where id = m;
  m2 := pg_temp.partido(p[27], now() - interval '3 hours', '{}');
  perform public.truescore_avisar_sin_confirmar();
  perform pg_temp.caso('72 sin asistencia que pedir, ninguno', pg_temp.avisos(p[25], 'match_attendance', m) = 0 and pg_temp.avisos(p[27], 'match_attendance', m2) = 0);
  m := pg_temp.partido(p[28], now() + interval '3 days', array[p[29]]);
  r := pg_temp.intenta(p[28], format('update public.matches set pedir_asistencia = false where id = %L', m));
  perform pg_temp.caso('71 antes sí se puede', r = 'ok:1', r);

  -- ── 77 ──
  delete from public.notifications where user_id = p[29];
  r := pg_temp.intenta(p[28], format('update public.matches set duracion_min = 120 where id = %L', m));
  perform pg_temp.caso('77 cambiar la duración avisa', r = 'ok:1' and (select count(*) = 1 from public.notifications where user_id = p[29] and body like '%la duración%'), r);
  r := pg_temp.intenta(p[28], format('update public.matches set duracion_min = 120 where id = %L', m));
  perform pg_temp.caso('77 guardar igual, no', pg_temp.avisos(p[29], 'match_updated', m) = 1);
  j := pg_temp.llama(p[28], format('public.cancel_match(%L, ''otro'')', m));
  perform pg_temp.caso('70 antes de la hora se cancela', j ->> 'ok' = 'true', j::text);

  -- ── 75 ──
  m := pg_temp.partido(p[30], now() + interval '1 hour', array[p[31]]);
  perform public.send_match_reminders();
  r := pg_temp.intenta(p[30], format('update public.matches set hora = hora + interval ''2 days'' where id = %L', m));
  perform pg_temp.caso('75 moverlo borra la marca', r = 'ok:1' and (select reminder_sent_at is null from public.matches where id = m), r);
  update public.matches set hora = now() + interval '1 hour' where id = m;
  perform public.send_match_reminders(); perform public.send_match_reminders();
  perform pg_temp.caso('75 y hay un segundo recordatorio', pg_temp.avisos(p[31], 'match_reminder', m) = 2);

  -- ── 76 ──
  m := pg_temp.partido(p[32], now() + interval '4 days', array[p[33]]);
  m2 := pg_temp.partido(p[34], now() + interval '4 days', '{}');
  j := pg_temp.llama(p[33], format('public.swap_match(%L, %L)', m, m2));
  perform pg_temp.caso('76 cambiarse avisa a quien lo pierde', j ->> 'ok' = 'true' and pg_temp.avisos(p[32], 'match_left', m) = 1, j::text);

  -- ── 79 ──
  m := pg_temp.partido(p[35], now() - interval '3 hours', array[p[36], p[37], p[38]]);
  j := pg_temp.llama(p[35], format('public.save_match_attendance(%L, %L::jsonb)', m, jsonb_build_object(p[36], 'no_fue', p[37], 'asistio', p[38], 'asistio')));
  update public.matches set id_organizador = null where id = m;
  j := pg_temp.llama(p[36], format('public.truescore_reclamar(%L)', m));
  perform pg_temp.caso('79 sin organizador se puede reclamar', j ->> 'ok' = 'true', j::text);
  j := pg_temp.llama(p[37], format('public.truescore_confirmar_reclamo(%s)', (select id from public.truescore_reclamos where match_id = m)));
  j := pg_temp.llama(p[38], format('public.truescore_confirmar_reclamo(%s)', (select id from public.truescore_reclamos where match_id = m)));
  perform pg_temp.caso('79 y se resuelve', j ->> 'aceptado' = 'true', j::text);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r284 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r284;
  if n > 0 then raise exception '284: % de % casos fallan', n, t; end if;
  raise notice '284: % casos pasan', t;
end $$;

rollback;
