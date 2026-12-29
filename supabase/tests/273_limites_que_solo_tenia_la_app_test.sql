-- =============================================================
-- FutFinder — pruebas de la migración 273, llamando como `authenticated`.
-- Termina en ROLLBACK.
-- =============================================================
begin;

create temp table r273 (caso text, ok boolean, detalle text);

create function pg_temp.como(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    if p_sql ~* '^insert' then execute p_sql; else execute p_sql into v; end if;
    v := coalesce(v, 'ok');
  exception when others then v := sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u uuid[]; v text; n int; x record; m uuid; r uuid; r2 uuid;
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); cpl uuid := gen_random_uuid(); k uuid := gen_random_uuid();
  bien text := 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/avatars/x/a.jpg?t=1';
begin
  select array_agg(gen_random_uuid()) into u from generate_series(1, 6);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', z, 'authenticated', 'authenticated',
         'r273-' || z || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(u) z;

  -- ── A. Largos ──
  for x in select * from (values
    ('A1 biografía de 1 MB', 'bio', repeat('x', 1000000), false),
    ('A2 biografía normal', 'bio', repeat('x', 400), true),
    ('A3 comuna de 1 MB', 'comuna', repeat('x', 1000000), false)
  ) t(caso, col, valor, pasa) loop
    v := pg_temp.como(u[1], format('update public.profiles set %I = %L where id = %L returning ''ok''', x.col, x.valor, u[1]));
    insert into r273 values (x.caso, case when x.pasa then v = 'ok' else v like '23514%' end, left(v, 90));
  end loop;
  v := pg_temp.como(u[1], format('insert into public.support_tickets (user_id, category, title, description) values (%L, ''sugerencia'', ''t'', repeat(''x'', 1000000))', u[1]));
  insert into r273 values ('A4 reporte de 1 MB', v like '%support_tickets_largos%', left(v, 90));

  -- ── B. Fotos ──
  for x in select * from (values
    ('B1 foto de otro sitio', 'https://malo.example/pixel.png', false),
    ('B2 otro proyecto de Supabase', 'https://otro.supabase.co/storage/v1/object/public/avatars/a.jpg', false),
    ('B3 nuestro dominio como prefijo', 'https://jvfoendzblkoxvwvommz.supabase.co.malo.example/storage/v1/object/public/a.jpg', false),
    ('B4 una función nuestra no es una foto', 'https://jvfoendzblkoxvwvommz.supabase.co/functions/v1/x', false),
    ('B5 foto subida desde la app', bien, true),
    ('B6 quitar la foto', null, true)
  ) t(caso, valor, pasa) loop
    v := pg_temp.como(u[1], format('update public.profiles set foto_url = %L where id = %L returning ''ok''', x.valor, u[1]));
    insert into r273 values (x.caso, case when x.pasa then v = 'ok' else v like '%subirse desde la app%' end, left(v, 90));
  end loop;
  update public.profiles set foto_url = 'https://viejo.example/a.jpg' where id = u[1];
  v := pg_temp.como(u[1], format('update public.profiles set bio = ''hola'' where id = %L returning ''ok''', u[1]));
  insert into r273 values ('B7 una foto vieja no traba editar lo demás', v = 'ok', v);

  -- ── C. Nombres ──
  for x in select * from (values
    ('C1 futfinder', 'FutFinder_Soporte', '%reservado%'), ('C2 con números', 'futf1nd3r', '%reservado%'),
    ('C3 soporte', 's0porte', '%reservado%'), ('C4 admin', 'admin_1', '%reservado%'),
    ('C5 letras de otro alfabeto', 'sоporte', '%entre 3 y 20%'),
    ('C6 uno que sólo se parece', 'administra_goles', 'ok'), ('C7 uno normal', 'r273.jugador', 'ok')
  ) t(caso, valor, espera) loop
    v := pg_temp.como(u[1], format('update public.profiles set username = %L where id = %L returning ''ok''', x.valor, u[1]));
    insert into r273 values (x.caso, v like x.espera, left(v, 90));
  end loop;
  m := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', m, 'authenticated', 'authenticated', 'r273-m@futfinder.test', 'x', now(), now(), '{}',
    jsonb_build_object('username', 'Soporte FutFinder'), '', '', '', '');
  select username into v from public.profiles where id = m;
  insert into r273 values ('C8 el alta no deja un nombre reservado', v ~ '^jugador\d*$', v);
  m := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', m, 'authenticated', 'authenticated', 'r273-n@futfinder.test', 'x', now(), now(), '{}',
    jsonb_build_object('username', 'r273_' || repeat('ñ', 100000)), '', '', '', '');
  select username into v from public.profiles where id = m;
  insert into r273 values ('C9 un alta con un nombre gigante igual crea el perfil', length(v) between 3 and 24, left(v, 40));

  -- ── D. Clubes y desafíos ──
  v := pg_temp.como(u[1], format('insert into public.clubs (nombre, slug, created_by) values (''FutFinder Oficial'', ''r273-x'', %L)', u[1]));
  insert into r273 values ('D1 un club no se llama FutFinder', v like '%reservado%', left(v, 90));
  insert into public.clubs (id, nombre, slug, created_by) values (c1, 'Club r273 uno', 'r273-1', u[1]), (c2, 'Club r273 dos', 'r273-2', u[2]);
  insert into public.club_members (club_id, user_id, rol) values (c1, u[1], 'admin'), (c2, u[2], 'admin') on conflict do nothing;
  n := 0;
  for i in 1..7 loop
    v := pg_temp.como(u[1], format('insert into public.club_challenges (club_retador_id, club_retado_id, creado_por) values (%L, %L, %L)', c1, c2, u[1]));
    if v = 'ok' then n := n + 1; end if;
    delete from public.club_challenges where club_retador_id = c1;
  end loop;
  insert into r273 values ('D2 desafiar una y otra vez al mismo club', n = 5 and v like '%varias veces hoy%', n || ' ' || left(v, 60));

  -- ── E. Solicitudes e invitaciones a la misma persona ──
  n := 0;
  for i in 1..7 loop
    v := pg_temp.como(u[3], format('insert into public.friendships (requester_id, addressee_id, status) values (%L, %L, ''pending'')', u[3], u[4]));
    if v = 'ok' then n := n + 1; end if;
    delete from public.friendships where requester_id = u[3];
  end loop;
  insert into r273 values ('E1 amistad: 5 al día a la misma persona', n = 5, n || ' ' || left(v, 60));
  v := pg_temp.como(u[3], format('insert into public.friendships (requester_id, addressee_id, status) values (%L, %L, ''pending'')', u[3], u[5]));
  insert into r273 values ('E2 y a otra persona sí', v = 'ok', v);
  n := 0;
  for i in 1..7 loop
    v := pg_temp.como(u[1], format('insert into public.club_join_requests (club_id, user_id, tipo) values (%L, %L, ''invitacion'')', c1, u[4]));
    if v = 'ok' then n := n + 1; end if;
    delete from public.club_join_requests where club_id = c1;
  end loop;
  insert into r273 values ('E3 invitar al club: 5 al día a la misma persona', n = 5, n || ' ' || left(v, 60));
  insert into public.blocked_users (blocker_id, blocked_id) values (u[5], u[1]);

  -- ── F. Reservas ──
  insert into public.complejos (id, nombre, comuna, region, latitud, longitud, publicado, aprobado_futfinder)
  values (cpl, 'Recinto r273', 'Santiago', 'Metropolitana', -33.45, -70.66, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min) values (k, cpl, 'C1', 'futbol_5', 10000, 60);
  insert into public.reservas (cancha_id, fecha, hora_inicio, hora_fin, precio_total, precio_cancha, modalidad, medio_pago, organizador_id, estado, n_jugadores, cuota)
  values (k, current_date + 5, '10:00', '11:00', 10000, 10000, 'jugadores', 'balance', u[1], 'armando', 10, 1000) returning id into r;
  v := pg_temp.como(u[1], format('select public.invitar_participante_reserva(%L, %L, ''jugador'')::text', r, u[5]));
  insert into r273 values ('F1 no se invita a la reserva a quien te bloqueó', v like '%No puedes invitar%', left(v, 90));
  n := 0;
  for i in 1..7 loop
    v := pg_temp.como(u[1], format('select public.invitar_participante_reserva(%L, %L, ''jugador'')::text', r, u[4]));
    if (v::jsonb ->> 'ok')::boolean then n := n + 1; end if;
    perform pg_temp.como(u[4], format('select public.rechazar_invitacion_reserva(%L)::text', r));
  end loop;
  insert into r273 values ('F2 reinvitar a quien rechaza: 5 al día', n = 5, n || ' ' || left(v, 90));
  v := pg_temp.como(u[1], format('select public.invitar_participante_reserva(%L, %L, ''jugador'')::text', r, u[3]));
  for i in 1..8 loop v := pg_temp.como(u[1], format('select public.invitar_participante_reserva(%L, %L, ''jugador'')::text', r, u[3])); end loop;
  insert into r273 values ('F3 tocar de nuevo sobre un invitado no gasta cupo', v like '%already%', left(v, 90));

  -- ── G. Calificar ──
  update public.reservas set estado = 'confirmada' where id = r;
  v := pg_temp.como(u[1], format('insert into public.complejo_calificaciones (complejo_id, reserva_id, user_id, estrellas) values (%L, %L, %L, 5)', cpl, r, u[1]));
  insert into r273 values ('G1 antes de jugar no se califica', v like '42501%', left(v, 90));
  insert into public.reservas (cancha_id, fecha, hora_inicio, hora_fin, precio_total, precio_cancha, modalidad, medio_pago, organizador_id, estado, n_jugadores, cuota)
  values (k, current_date - 5, '10:00', '11:00', 10000, 10000, 'jugadores', 'balance', u[1], 'confirmada', 10, 1000) returning id into r2;
  insert into public.reserva_participantes (reserva_id, user_id, rol, estado) values (r2, u[4], 'jugador', 'rechazado'), (r2, u[3], 'jugador', 'aceptado'), (r2, u[6], 'jugador', 'aceptado');
  insert into public.complejo_admins (complejo_id, user_id, rol) values (cpl, u[6], 'dueño');
  for x in select * from (values ('G2 quien rechazó no califica', 4, false), ('G3 quien jugó sí', 3, true), ('G4 el organizador sí', 1, true), ('G5 el dueño no se califica solo', 6, false)) t(caso, i, pasa) loop
    v := pg_temp.como(u[x.i], format('insert into public.complejo_calificaciones (complejo_id, reserva_id, user_id, estrellas) values (%L, %L, %L, 5)', cpl, r2, u[x.i]));
    insert into r273 values (x.caso, case when x.pasa then v = 'ok' else v like '42501%' end, left(v, 90));
  end loop;

  -- ── H. Avisos por editar un partido ──
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (u[2], 'r273', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '9 days', 8, 8, 'abierto', 60, 'inmediata') returning id into m;
  n := 0;
  for i in 1..35 loop
    v := pg_temp.como(u[2], format('update public.matches set precio_cuota = %s where id = %L returning ''ok''', 1000 + i, m));
    if v = 'ok' then n := n + 1; end if;
  end loop;
  insert into r273 values ('H1 30 cambios con aviso por hora', n = 30, n || ' ' || left(v, 60));
  v := pg_temp.como(u[2], format('update public.matches set descripcion = ''hola'' where id = %L returning ''ok''', m));
  insert into r273 values ('H2 editar lo que no avisa no gasta', v = 'ok', left(v, 60));

  v := pg_temp.como(u[6], format('select public.admin_agregar_admin(%L, %L)::text', cpl, u[4]));
  insert into r273 values ('I1 nombrar un administrador sigue andando', v in ('ok', ''), left(v, 90));
  insert into public.blocked_users (blocker_id, blocked_id) values (u[5], u[6]);
  v := pg_temp.como(u[6], format('select public.admin_agregar_admin(%L, %L)::text', cpl, u[5]));
  insert into r273 values ('I2 pero no a quien te bloqueó', v like '%No puedes agregar%', left(v, 90));
end $$;

select case when ok then 'ok   ' else 'FALLA' end || ' ' || caso || ' [' || coalesce(detalle, '∅') || ']' from r273;

do $$
declare n int; f int;
begin
  select count(*), count(*) filter (where ok is not true) into n, f from r273;
  if f > 0 or n <> 37 then raise exception '273: % fallas de % casos (se esperaban 37)', f, n; end if;
  raise notice '273: % casos OK', n;
end $$;

rollback;
