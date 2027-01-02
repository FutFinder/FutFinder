-- =============================================================
-- FutFinder — pruebas de la migración 292.
--
--   A  Cancha del desafío con el partido lleno; quién ve la reserva.
--   B  Elegir cancha en la negociación: sólo el administrador.
--   C  El único administrador postula y queda inscrito; con otro, pendiente.
--   D  El administrador ve a quien pidió entrar, y no al revés.
--   E  La conversación con un perfil oculto sigue en la bandeja.
--   F  El acuerdo de pagos es del titular que lo aceptó.
--
-- Llama como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r292 (caso text, ok boolean, detalle text);

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into v;
  exception when others then v := 'err:' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  a uuid := gen_random_uuid(); cap uuid := gen_random_uuid(); j uuid := gen_random_uuid();
  b uuid := gen_random_uuid(); oculto uuid := gen_random_uuid(); a2 uuid := gen_random_uuid();
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); d uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); m uuid := gen_random_uuid();
  co uuid := gen_random_uuid(); k uuid := gen_random_uuid(); r uuid := gen_random_uuid();
  ver text; v text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r292-' || x || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[a, cap, j, b, oculto, a2]) x;
  insert into public.profiles (id, username) select x, 'r292' || substr(replace(x::text, '-', ''), 1, 10) from unnest(array[a, cap, j, b, oculto, a2]) x
  on conflict (id) do nothing;
  update public.profiles set privacy_visible_in_search = false where id = oculto;

  insert into public.clubs (id, nombre, slug, created_by) values (c1, 'Local 292', 'l292-' || left(c1::text, 8), a), (c2, 'Visita 292', 'v292-' || left(c2::text, 8), b);
  insert into public.club_members (club_id, user_id, rol) values (c1, a, 'admin'), (c1, cap, 'capitan'), (c1, j, 'jugador'), (c2, b, 'admin')
  on conflict (club_id, user_id) do update set rol = excluded.rol;
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder) values (co, 'Recinto 292', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa) values (k, co, 'Cancha 292', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre) select k, x, time '08:00', time '23:00' from generate_series(0, 6) x;

  -- ── B. Negociación ──
  insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por, estado, modalidad) values (d, c1, c2, a, 'negociacion', 'futbol7');
  v := pg_temp.como(a, format('select public.cancha_del_desafio(%L)->>''puedo_elegir''', d));
  insert into r292 values ('B1 el administrador local elige cancha', v = 'true', v);
  v := pg_temp.como(cap, format('select public.cancha_del_desafio(%L)->>''puedo_elegir''', d));
  insert into r292 values ('B2 al capitán no se le ofrece: no podría enviar la propuesta', v = 'false', v);

  -- El partido publicado, con selección de administradores.
  insert into public.club_challenge_proposals (id, challenge_id, club_proponente_id, creada_por, fecha, duracion_min, direccion,
      cancha_nombre, comuna, region, modalidad, cupos_por_club, metodo_inscripcion, cuota_por_persona, estado)
  values (p, d, c1, a, now() + interval '6 days', 60, 'Av. 292', 'Cancha', 'Ñuñoa', 'Región Metropolitana', 'futbol7', 7, 'seleccion_admin', 0, 'aprobada');
  insert into public.matches (id, id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles,
      precio_cuota, estado, duracion_min, aprobacion, min_trust_score, club_local_id, club_visitante_id, challenge_id, challenge_proposal_id,
      metodo_inscripcion, cupos_por_club)
  values (m, a, 'prueba 292', 'Ñuñoa', 'Cancha', -33.45, -70.60, now() + interval '6 days', 14, 14, 0, 'abierto', 60, 'inmediata', 0, c1, c2, d, p,
      'seleccion_admin', 7);
  update public.club_challenges set estado = 'publicado', match_id = m where id = d;

  -- ── C. El único administrador ──
  v := pg_temp.como(j, format('select public.join_club_match(%L)->>''estado''', m));
  insert into r292 values ('C1 un jugador postula y queda pendiente', v = 'pendiente', v);
  insert into public.club_members (club_id, user_id, rol) values (c1, a2, 'admin') on conflict (club_id, user_id) do update set rol = 'admin';
  v := pg_temp.como(a, format('select public.join_club_match(%L)->>''estado''', m));
  insert into r292 values ('C2 con otro administrador, también pendiente', v = 'pendiente', v);
  delete from public.attendees where id_partido = m and id_jugador = a;
  delete from public.club_members where club_id = c1 and user_id = a2;
  v := pg_temp.como(a, format('select public.join_club_match(%L)->>''estado''', m));
  insert into r292 values ('C3 el único administrador queda inscrito', v = 'inscrito', v);
  insert into r292 values ('C4 y ocupa un cupo', (select cupos_disponibles from public.matches where id = m) = 13,
    (select cupos_disponibles::text from public.matches where id = m));
  delete from public.attendees where id_partido = m and id_jugador = a;
  update public.matches set cupos_por_club = 4, cupos_totales = 8 where id = m;
  insert into public.attendees (id_partido, id_jugador, estado, club_id, origen)
  select m, x, 'inscrito', c1, 'postulacion_aprobada' from unnest(array[cap, a2, b, oculto]) x;
  v := pg_temp.como(a, format('select public.join_club_match(%L)->>''ok''', m));
  insert into r292 values ('C5 sin cupos no entra', v = 'false', v);
  delete from public.attendees where id_partido = m and id_jugador in (cap, a2, b, oculto);

  -- ── A. Partido lleno ──
  update public.matches set estado = 'lleno', cupos_disponibles = 0 where id = m;
  v := pg_temp.como(a, format('select (public.cancha_del_desafio(%L)->>''puedo_reservar'') || (public.cancha_del_partido(%L)->>''puedo_reservar'')', d, m));
  insert into r292 values ('A1 con la nómina completa se ofrece reservar', v = 'truetrue', v);
  v := pg_temp.como(a, format('select public.reservar_cancha_del_partido(%L, %L, %L, ''20:00'', ''Prueba'', ''912345678'')::text', m, k,
    (now() at time zone 'America/Santiago')::date + 6));
  insert into r292 values ('A2 y se puede', v like '%"ok" : true%' or v like '%"ok": true%', v);
  v := pg_temp.como(a, format('select (public.cancha_del_partido(%L)->>''puedo_ver_reserva'') || (public.cancha_del_desafio(%L)->>''puedo_ver_reserva'')', m, d));
  insert into r292 values ('A3 quien reservó la ve', v = 'truetrue', v);
  v := pg_temp.como(b, format('select (public.cancha_del_partido(%L)->>''puedo_ver_reserva'') || (public.cancha_del_desafio(%L)->>''puedo_ver_reserva'')', m, d));
  insert into r292 values ('A4 el capitán rival también', v = 'truetrue', v);
  v := pg_temp.como(j, format('select (public.cancha_del_partido(%L)->>''puedo_ver_reserva'') || (public.cancha_del_desafio(%L)->>''puedo_ver_reserva'')', m, d));
  insert into r292 values ('A5 un jugador del club no', v = 'falsefalse', v);
  update public.matches set estado = 'cancelado' where id = m;
  v := pg_temp.como(a, format('select public.cancha_del_partido(%L)->>''puedo_reservar''', m));
  insert into r292 values ('A6 en uno cancelado no se reserva', v = 'false', v);

  -- ── D. La solicitud de alguien oculto ──
  v := pg_temp.como(a, format('select count(*)::text from public.profiles where id = %L', oculto));
  insert into r292 values ('D1 sin solicitud no lo ve', v = '0', v);
  insert into public.club_join_requests (club_id, user_id, tipo, status) values (c1, oculto, 'solicitud', 'pending');
  v := pg_temp.como(a, format('select count(*)::text from public.profiles where id = %L', oculto));
  insert into r292 values ('D2 el administrador ve quién le pidió entrar', v = '1', v);
  v := pg_temp.como(cap, format('select count(*)::text from public.profiles where id = %L', oculto));
  insert into r292 values ('D3 quien no administra, no', v = '0', v);
  update public.club_join_requests set tipo = 'invitacion' where user_id = oculto;
  v := pg_temp.como(a, format('select count(*)::text from public.profiles where id = %L', oculto));
  insert into r292 values ('D4 invitar a alguien no abre su perfil', v = '0', v);

  -- ── E. La bandeja ──
  insert into public.friendships (requester_id, addressee_id, status) values (j, oculto, 'accepted');
  insert into public.messages (sender_id, receiver_id, content) values (oculto, j, 'hola 292');
  delete from public.friendships where requester_id = j and addressee_id = oculto;
  v := pg_temp.como(j, format('select count(*)::text from public.get_my_threads() where thread_key = ''dm:%s''', oculto));
  insert into r292 values ('E1 la conversación sigue', v = '1', v);
  v := pg_temp.como(j, format('select coalesce(payload->>''other_username'', ''nadie'') from public.get_my_threads() where thread_key = ''dm:%s''', oculto));
  insert into r292 values ('E2 sin revelar su nombre', v = 'nadie', v);

  -- ── F. El acuerdo ──
  insert into public.complejo_admins (complejo_id, user_id, rol) values (co, a, 'dueño');
  select version into ver from public.mandato_versiones order by exigible_desde desc limit 1;
  v := pg_temp.como(a, format('select public.admin_guardar_datos_pago(%L, ''11.111.111-1'', ''Persona Uno'', ''uno@futfinder.test'', ''Banco Estado'', ''vista'', ''123456789'')::text', co));
  v := v || pg_temp.como(a, format('select public.admin_aceptar_mandato(%L, %L)::text', co, ver));
  insert into r292 values ('F1 aceptado por su titular', public.recinto_con_mandato(co), v);
  v := pg_temp.como(a, format('select public.admin_guardar_datos_pago(%L, ''22.222.222-2'', ''Empresa Dos'', ''uno@futfinder.test'', ''Banco Estado'', ''vista'', ''123456789'')::text', co));
  insert into r292 values ('F2 con otro RUT ya no vale', not public.recinto_con_mandato(co), v);
  v := pg_temp.como(a, format('select coalesce(public.admin_datos_pago(%L)->''mandato''->>''aceptado_at'', ''falta'')', co));
  insert into r292 values ('F3 y la pantalla vuelve a pedirlo', v = 'falta', v);
  v := pg_temp.como(a, format('select public.admin_aceptar_mandato(%L, %L)::text', co, ver));
  insert into r292 values ('F4 se acepta de nuevo', public.recinto_con_mandato(co), v);
  insert into r292 values ('F5 y quedan los dos registros', (select count(*) from public.recinto_mandatos where complejo_id = co) = 2, null);

end $$;

select case when ok then '✅' else '❌' end || ' ' || caso || case when ok then '' else coalesce(' — ' || detalle, '') end from r292 order by caso;

do $$ begin
  if exists (select 1 from r292 where ok is not true) then
    raise exception 'FALLÓ la 292: %', (select string_agg(caso, '; ') from r292 where ok is not true);
  end if;
end $$;

rollback;
