-- 280: las reglas de partidos, desafíos, nóminas, mensajes, calificaciones y
-- topes se cumplen también en el servidor, y el uso normal sigue igual.
-- Cada escritura va con el rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r280 (caso text, ok boolean, detalle text) on commit drop;

-- Ejecuta una sentencia como esa persona: 'ok:<filas>' o 'err:<código>:<texto>'.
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

-- Llama una función como esa persona y devuelve su respuesta.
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

-- Igual que `intenta`, pero lo que haya pasado se deshace: es para lo que no
-- debe poder hacerse, así un caso malo no arrastra a los siguientes.
create function pg_temp.no_debe(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    v := pg_temp.intenta(p_uid, p_sql);
    raise exception using errcode = 'ZZ001', message = v;
  exception when sqlstate 'ZZ001' then v := sqlerrm;
  end;
  return v;
end $$;

create function pg_temp.llama_y_deshace(p_uid uuid, p_expr text) returns jsonb language plpgsql as $$
declare v text;
begin
  begin
    v := pg_temp.llama(p_uid, p_expr)::text;
    raise exception using errcode = 'ZZ001', message = v;
  exception when sqlstate 'ZZ001' then v := sqlerrm;
  end;
  return v::jsonb;
end $$;

create function pg_temp.partido(p_org uuid, p_hora timestamptz) returns uuid language plpgsql as $$
declare m uuid := gen_random_uuid();
begin
  insert into public.matches (id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel, aprobacion, recordatorio_1h, pedir_asistencia)
  values (m, p_org, 'Arnés 280', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia ' || m, -33.45, -70.6,
    p_hora, 60, 6, 6, 0, 'recreativo', 'inmediata', false, false);
  return m;
end $$;

-- Un encuentro entre clubes ya publicado, con su propuesta aprobada.
create function pg_temp.encuentro(p_a uuid, p_b uuid, p_admin uuid, p_hora timestamptz, p_estado text, p_metodo text,
  out d uuid, out m uuid) language plpgsql as $$
declare pr uuid := gen_random_uuid();
begin
  d := gen_random_uuid(); m := gen_random_uuid();
  insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por, estado) values (d, p_a, p_b, p_admin, p_estado);
  insert into public.club_challenge_proposals (id, challenge_id, club_proponente_id, creada_por, fecha, duracion_min,
      direccion, cancha_nombre, comuna, region, latitud, longitud, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado)
    values (pr, d, p_a, p_admin, now() + interval '9 days', 90, 'Calle Uno 1', 'Cancha Uno', 'Ñuñoa',
      'Región Metropolitana de Santiago', -33.45, -70.6, 'futbol7', 7, p_metodo, 0, 'aprobada');
  insert into public.matches (id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud, hora, duracion_min,
      cupos_totales, cupos_disponibles, estado, challenge_proposal_id, challenge_id, club_local_id, club_visitante_id,
      cupos_por_club, metodo_inscripcion, ubicacion_aproximada, modalidad)
    values (m, p_admin, 'Encuentro 280', 'Ñuñoa', 'Región Metropolitana de Santiago', 'Cancha Uno', -33.45, -70.6,
      now() + interval '9 days', 90, 14, 14, 'abierto', pr, d, p_a, p_b, 7, p_metodo, true, 'futbol7');
  update public.club_challenges set match_id = m where id = d;
  update public.matches set hora = p_hora where id = m;
end $$;

do $$
declare
  U uuid[]; i int; r text; j jsonb; n int; v text;
  A uuid := gen_random_uuid(); B uuid := gen_random_uuid(); C uuid := gen_random_uuid(); E uuid := gen_random_uuid();
  aj uuid; d1 uuid; m1 uuid; d2 uuid; m2 uuid; d3 uuid; m3 uuid; d4 uuid; m4 uuid; falso uuid := gen_random_uuid();
  nuevo uuid; vivo uuid; otro uuid; oc uuid; resp uuid; msg uuid; rat uuid; pasado uuid;
begin
  -- U1 admin A · U2 admin B · U3 organizador ajeno · U4 jugador de A · U5 suelto · U6 admin C · U7 admin E · U8 suelto
  U := array(select gen_random_uuid() from generate_series(1, 8));
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 't280-' || x || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '' from unnest(U) x;
  insert into public.clubs (id, nombre, slug, created_by) values
    (A, 'Club A 280', 'a280-' || left(A::text, 8), U[1]), (B, 'Club B 280', 'b280-' || left(B::text, 8), U[2]),
    (C, 'Club C 280', 'c280-' || left(C::text, 8), U[6]), (E, 'Club E 280', 'e280-' || left(E::text, 8), U[7]);
  insert into public.club_members (club_id, user_id, rol) values
    (A, U[1], 'admin'), (B, U[2], 'admin'), (A, U[4], 'jugador'), (C, U[6], 'admin'), (E, U[7], 'admin');

  -- ── Desafíos: nacen pendientes y sin partido ──
  aj := pg_temp.partido(U[3], now() + interval '6 days');
  r := pg_temp.no_debe(U[1], format('insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado) values (%L,%L,%L,''publicado'')', A, C, U[1]));
  insert into r280 values ('01 no nace con otro estado', r like 'err:42501%', r);
  r := pg_temp.no_debe(U[1], format('insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, match_id) values (%L,%L,%L,%L)', A, C, U[1], aj));
  insert into r280 values ('01 ni con un partido', r like 'err:42501%', r);
  r := pg_temp.intenta(U[1], format('insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, fecha_propuesta, zona, mensaje, modalidad) values (%L,%L,%L, now() + interval ''5 days'', ''Ñuñoa'', ''¿Jugamos?'', ''futbol7'')', A, C, U[1]));
  insert into r280 values ('01 el desafío normal funciona', r = 'ok:1', r);

  -- Una fila que no corresponde, puesta como postgres: ni cancela ni sanciona.
  insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por, estado, match_id) values (falso, A, E, U[1], 'publicado', aj);
  j := pg_temp.llama_y_deshace(U[1], format('public.cancelar_encuentro_club(%L, ''porque sí'')', falso));
  insert into r280 values ('01 no se cancela un partido de otro', j->>'ok' = 'false', j::text);
  update public.matches set hora = now() - interval '2 hours' where id = aj;
  j := pg_temp.llama_y_deshace(U[1], format('public.reportar_incomparecencia(%L, ''no vino'')', falso));
  insert into r280 values ('02 ni se informa una ausencia', j->>'ok' = 'false', j::text);
  update public.club_challenges set estado = 'esperando_resultado' where id = falso;
  j := pg_temp.llama_y_deshace(U[1], format('public.proponer_resultado(%L, 3, 0)', falso));
  insert into r280 values ('02 ni se propone un resultado', j->>'ok' = 'false', j::text);

  -- ── Encuentro real entre A y B ──
  select * into d1, m1 from pg_temp.encuentro(A, B, U[1], now() + interval '9 days', 'publicado', 'seleccion_admin');
  r := pg_temp.no_debe(U[1], format('delete from public.club_challenges where id = %L', d1));
  insert into r280 values ('03 un desafío no se borra', r like 'err:42501%', r);
  r := pg_temp.no_debe(U[1], format('delete from public.matches where id = %L', m1));
  insert into r280 values ('04 el partido tampoco', r like 'err:42501%', r);
  foreach v in array array['hora = hora + interval ''1 day''', 'precio_cuota = 20000', 'latitud = -33.1', 'cancha_nombre = ''Otra''', 'duracion_min = 60', 'cupos_disponibles = 3'] loop
    r := pg_temp.no_debe(U[1], format('update public.matches set %s where id = %L', v, m1));
    insert into r280 values ('05 lo acordado no se cambia a solas: ' || v, r like 'err:P0001:Los cambios de un partido entre clubes%', r);
  end loop;
  r := pg_temp.intenta(U[1], format('update public.matches set descripcion = ''Traer petos'', hora = hora where id = %L', m1));
  insert into r280 values ('05 la descripción sí', r = 'ok:1', r);

  -- Por acuerdo sí cambia.
  j := pg_temp.llama(U[1], format('public.proponer_cambio_partido(%L, %L::jsonb)', m1, jsonb_build_object('cuota', 2500)));
  select id into nuevo from public.club_match_changes where match_id = m1;
  j := j || pg_temp.llama(U[2], format('public.responder_cambio_partido(%L, true)', nuevo));
  select precio_cuota into n from public.matches where id = m1;
  insert into r280 values ('05 con acuerdo sí cambia', j->>'ok' = 'true' and n = 2500, j::text || ' cuota=' || n);

  -- ── Nómina ──
  insert into public.attendees (id_partido, id_jugador, estado, club_id) values (m1, U[4], 'pendiente', A);
  update public.matches set hora = now() - interval '1 hour' where id = m1;
  j := pg_temp.llama(U[1], format('public.confirmar_nomina_club(%L, %L, true)', m1, U[4]));
  insert into r280 values ('07 empezado no se confirma', j->>'ok' = 'false', j::text);
  update public.matches set hora = now() + interval '9 days' where id = m1;
  j := pg_temp.llama(U[1], format('public.confirmar_nomina_club(%L, %L, true)', m1, U[4]));
  insert into r280 values ('07 a tiempo sí', j->>'ok' = 'true', j::text);
  update public.attendees set estado = 'pendiente' where id_partido = m1 and id_jugador = U[4];
  update public.matches set cupos_disponibles = 1 where id = m1;

  j := pg_temp.llama(U[1], format('public.cancelar_encuentro_club(%L, ''Se inundó la cancha'')', d1));
  insert into r280 values ('01 el encuentro propio sí se cancela', j->>'ok' = 'true' and j->>'sanciona' = 'false', j::text);
  delete from public.notifications where user_id = U[4];
  j := pg_temp.llama(U[1], format('public.confirmar_nomina_club(%L, %L, true)', m1, U[4]));
  select estado into v from public.matches where id = m1;
  select count(*) into n from public.notifications where user_id = U[4];
  insert into r280 values ('07 cancelado queda cancelado', j->>'ok' = 'false' and v = 'cancelado' and n = 0, j::text || ' ' || v || ' avisos=' || n);

  -- Dejar la nómina: antes sí, empezado no.
  select * into d2, m2 from pg_temp.encuentro(A, B, U[1], now() - interval '3 hours', 'esperando_resultado', 'orden_llegada');
  insert into public.attendees (id_partido, id_jugador, estado, club_id) values (m2, U[4], 'inscrito', A);
  j := pg_temp.llama(U[4], format('public.leave_club_match(%L)', m2));
  insert into r280 values ('10 empezado no se sale', j->>'ok' = 'false' and exists (select 1 from public.attendees where id_partido = m2 and id_jugador = U[4]), j::text);
  j := pg_temp.llama(U[2], format('public.reportar_incomparecencia(%L, ''No llegaron'')', d2));
  select count(*) into n from public.club_sanctions where club_id = A;
  insert into r280 values ('02 el informe legítimo sigue sancionando', j->>'ok' = 'true' and n = 1, j::text || ' sanciones=' || n);
  delete from public.club_sanctions where club_id = A;

  select * into d3, m3 from pg_temp.encuentro(B, C, U[2], now() + interval '3 days', 'publicado', 'orden_llegada');
  insert into public.club_members (club_id, user_id, rol) values (C, U[5], 'jugador');
  insert into public.attendees (id_partido, id_jugador, estado, club_id) values (m3, U[5], 'inscrito', C);
  j := pg_temp.llama(U[5], format('public.leave_club_match(%L)', m3));
  insert into r280 values ('10 antes sí se sale', j->>'ok' = 'true' and j->>'liberoCupo' = 'true', j::text);

  select * into d4, m4 from pg_temp.encuentro(E, C, U[7], now() + interval '40 minutes', 'publicado', 'orden_llegada');
  j := pg_temp.llama(U[7], format('public.cancelar_encuentro_club(%L, ''No alcanzamos'')', d4));
  insert into r280 values ('04 cancelar tarde sigue sancionando', j->>'ok' = 'true' and j->>'sanciona' = 'true', j::text);

  -- ── Partido normal ──
  vivo := pg_temp.partido(U[3], now() + interval '4 days');
  foreach v in array array['cancelado', 'finalizado', 'abierto'] loop
    r := pg_temp.no_debe(U[3], format('update public.matches set estado = %L where id = %L', v, vivo));
    insert into r280 values ('06 el estado no se escribe a mano: ' || v, r like 'err:42501%', r);
  end loop;
  r := pg_temp.intenta(U[3], format('update public.matches set titulo = ''Editado'', hora = hora + interval ''1 hour'', cupos_totales = 8 where id = %L', vivo));
  insert into r280 values ('06 editar sigue funcionando', r = 'ok:1', r);
  j := pg_temp.llama(U[3], format('public.cancel_match(%L, ''lluvia'')', vivo));
  select estado into v from public.matches where id = vivo;
  insert into r280 values ('06 cancelar sigue funcionando', v = 'cancelado', j::text || ' ' || v);

  -- ── Cambiarse de partido ──
  pasado := pg_temp.partido(U[3], now() + interval '11 days');
  update public.matches set hora = now() - interval '20 hours' where id = pasado;
  vivo := pg_temp.partido(U[2], now() + interval '12 days');
  insert into public.attendees (id_partido, id_jugador, estado) values (vivo, U[5], 'inscrito');
  j := pg_temp.llama(U[5], format('public.swap_match(%L, %L)', vivo, pasado));
  insert into r280 values ('12 no se cambia a uno empezado', j->>'reason' = 'Este partido ya comenzó' and exists (select 1 from public.attendees where id_partido = vivo and id_jugador = U[5]), j::text);
  otro := pg_temp.partido(U[8], now() + interval '13 days');
  j := pg_temp.llama(U[8], format('public.cancel_match_and_join(%L, %L)', otro, pasado));
  select estado into v from public.matches where id = otro;
  insert into r280 values ('12 ni cancela el suyo para eso', j->>'reason' = 'Este partido ya comenzó' and v = 'abierto', j::text || ' ' || v);
  otro := pg_temp.partido(U[7], now() + interval '15 days');
  j := pg_temp.llama(U[5], format('public.swap_match(%L, %L)', vivo, otro));
  insert into r280 values ('12 a uno por jugar sí', j->>'ok' = 'true', j::text);

  -- ── Tablero ──
  insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta) values (B, U[2], 'futbol7', now() + interval '20 days') returning id into oc;
  insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por) values (oc, A, U[1]) returning id into resp;
  r := pg_temp.intenta(U[2], format('update public.club_open_challenge_responses set estado = ''rechazada'' where id = %L', resp));
  insert into r280 values ('11 quien publicó rechaza', r = 'ok:1', r);
  r := pg_temp.no_debe(U[1], format('update public.club_open_challenge_responses set estado = ''pendiente'' where id = %L', resp));
  insert into r280 values ('11 el rechazado no se repone', r like 'err:42501%', r);
  r := pg_temp.intenta(U[2], format('update public.club_open_challenge_responses set estado = ''pendiente'' where id = %L', resp));
  insert into r280 values ('11 quien publicó reconsidera', r = 'ok:1', r);
  r := pg_temp.intenta(U[1], format('update public.club_open_challenge_responses set estado = ''retirada'' where id = %L', resp));
  r := r || pg_temp.intenta(U[1], format('update public.club_open_challenge_responses set estado = ''pendiente'' where id = %L', resp));
  insert into r280 values ('11 retirarse y volver', r = 'ok:1ok:1', r);

  -- ── Mensajes y calificaciones ──
  insert into public.messages (sender_id, club_id, content) values (U[4], A, 'hola') returning id into msg;
  r := pg_temp.no_debe(U[4], format('delete from public.messages where id = %L', msg));
  insert into r280 values ('09 un mensaje enviado queda', r like 'err:42501%', r);
  insert into public.ratings (match_id, rater_id, rated_id, puntualidad, fairplay, nivel) values (pasado, U[5], U[3], 5, 5, 5) returning id into rat;
  r := pg_temp.no_debe(U[5], format('delete from public.ratings where id = %L', rat));
  insert into r280 values ('13 una calificación queda', r like 'err:42501%', r);
  r := pg_temp.intenta(U[5], format('update public.ratings set comentario = ''Buen partido'' where id = %L', rat));
  insert into r280 values ('13 el comentario se edita', r = 'ok:1', r);

  -- ── Topes ──
  r := pg_temp.no_debe(U[5], format('update public.profiles set posicion_preferida = array_fill(''medio''::text, array[8]) where id = %L', U[5]));
  insert into r280 values ('08 ocho puestos no', r like 'err:23514%', r);
  r := pg_temp.intenta(U[5], format('update public.profiles set posicion_preferida = array[''arquero'',''defensa'',''medio'',''delantero'',''lateral'',''volante''] where id = %L', U[5]));
  insert into r280 values ('08 seis puestos sí', r = 'ok:1', r);

  for i in 1..12 loop
    insert into public.profile_photos (user_id, photo_url) values (U[5], 'x' || i);
    insert into public.club_photos (club_id, uploaded_by, photo_url) values (A, U[1], 'x' || i);
  end loop;
  r := pg_temp.no_debe(U[5], format('insert into public.profile_photos (user_id, photo_url) values (%L, null)', U[5]));
  insert into r280 values ('15 la foto 13 del perfil no entra', r like 'err:P0001:Tu galería ya tiene 12 fotos%', r);
  r := pg_temp.no_debe(U[1], format('insert into public.club_photos (club_id, uploaded_by, photo_url) values (%L, %L, null)', A, U[1]));
  insert into r280 values ('15 ni la 13 del club', r like 'err:P0001:La galería del club%', r);

  r := pg_temp.intenta(U[5], format('insert into public.push_tokens (user_id, token, platform, updated_at) select %L, ''t'' || g, ''ios'', now() + g * interval ''1 second'' from generate_series(1, 15) g', U[5]));
  select count(*), string_agg(token, ',' order by updated_at) into n, v from public.push_tokens where user_id = U[5];
  insert into r280 values ('15 diez teléfonos, los últimos', n = 10 and v like 't6,%,t15', r || ' ' || n || ' ' || coalesce(v, ''));
  r := pg_temp.intenta(U[5], format('insert into public.push_tokens (user_id, token, platform) values (%L, ''t9'', ''ios'') on conflict (user_id, token) do update set updated_at = now()', U[5]));
  select count(*) into n from public.push_tokens where user_id = U[5];
  insert into r280 values ('15 repetir el mismo no saca a otro', r = 'ok:1' and n = 10, r || ' ' || n);

  insert into public.chat_reads (user_id, thread_key) select U[5], 'dm:x' || g from generate_series(1, 2000 - (select count(*)::int from public.chat_reads where user_id = U[5])) g;
  r := pg_temp.no_debe(U[5], format('insert into public.chat_reads (user_id, thread_key) values (%L, ''dm:nuevo'')', U[5]));
  insert into r280 values ('15 las lecturas tienen tope', r like 'err:P0001%', r);
  r := pg_temp.intenta(U[5], 'select public.mark_chat_read(''club:' || C || ''')');
  r := pg_temp.intenta(U[5], format('insert into public.chat_reads (user_id, thread_key) values (%L, ''dm:x1'') on conflict (user_id, thread_key) do update set last_read_at = now()', U[5]));
  insert into r280 values ('15 releer un chat sí', r = 'ok:1', r);
  delete from public.chat_reads where user_id = U[5];
  r := pg_temp.intenta(U[5], format('select public.mark_chat_read(%L)', 'club:' || C));
  insert into r280 values ('15 leer un chat normal', r = 'ok:1', r);

  -- ── Clubes ──
  for i in 1..4 loop
    r := pg_temp.intenta(U[8], format('insert into public.clubs (nombre, slug, created_by) values (%L, %L, %L)', 'Vacío 280 ' || i, 'vacio280-' || i || left(U[8]::text, 8), U[8]));
  end loop;
  select count(*) into n from public.clubs where created_by = U[8];
  insert into r280 values ('14 los clubes sin nadie no se acumulan', r = 'ok:1' and n = 1, r || ' ' || n);
  select id into nuevo from public.clubs where created_by = U[8];
  r := pg_temp.intenta(U[8], format('insert into public.club_members (club_id, user_id, rol) values (%L, %L, ''admin'')', nuevo, U[8]));
  insert into r280 values ('14 fundar un club funciona', r = 'ok:1', r);
  insert into public.club_members (club_id, user_id, rol) values (A, U[8], 'jugador'), (B, U[8], 'jugador');
  r := pg_temp.intenta(U[8], format('insert into public.clubs (nombre, slug, created_by) values (''Cuarto 280'', %L, %L)', 'cuarto280-' || left(U[8]::text, 8), U[8]));
  insert into r280 values ('14 con tres clubes no se crea otro', r like 'err:P0001:Ya perteneces al máximo de 3%', r);
  insert into r280 values ('14 y los que tienen gente siguen', exists (select 1 from public.clubs where id = nuevo), '');
end $$;

do $$
declare malos text; n int;
begin
  select count(*), string_agg(caso || ' -> ' || coalesce(detalle, 'nulo'), E'\n') filter (where not coalesce(ok, false)) into n, malos from r280;
  if malos is not null then raise exception E'280 FALLA:\n%', malos; end if;
  if n <> 52 then raise exception '280: corrieron % casos', n; end if;
end $$;
rollback;
