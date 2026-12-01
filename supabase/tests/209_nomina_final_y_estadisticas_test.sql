-- =============================================================
-- FutFinder — pruebas de la migración 209
--
-- Qué cubre (todo lo de cliente corre COMO `authenticated`):
--   1. Las tablas no se leen ni se escriben directo desde el cliente, y
--      `guardar_nomina_final` es VOLATILE (una `stable` que escribe da 405).
--   2. Un jugador del club lee la nómina: inscritos de su club, el que no
--      se presentó parte como «no asistió», y no puede editar.
--   3. Un jugador no guarda; alguien sin club no lee.
--   4. Un capitán guarda: quien no asistió queda en cero aunque venga con
--      goles, y un integrante que no estaba inscrito se puede sumar.
--   5. Validaciones: dos MVP, MVP que no asistió, jugador ajeno, jugador
--      repetido, partido que todavía no se juega, tarjetas fuera de rango.
--   6. Las estadísticas sólo cuentan nóminas cerradas.
--   7. Un club gratis no guarda y lee `premium: false`; un capitán de A no
--      escribe la nómina de B.
--   8. Si A deja de ser Premium, las estadísticas se ocultan pero NO se
--      borran, y vuelven al reactivar.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c209' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_adminA uuid := gen_random_uuid(); v_capA uuid := gen_random_uuid();
  v_j1 uuid := gen_random_uuid(); v_j2 uuid := gen_random_uuid();
  v_ext uuid := gen_random_uuid(); v_ajeno uuid := gen_random_uuid();
  v_adminB uuid := gen_random_uuid(); v_j3 uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid; v_m1 uuid := gen_random_uuid(); v_m2 uuid := gen_random_uuid();
  v_j jsonb; v_err text; v_n int; v_fila jsonb;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c209-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_ext, v_ajeno, v_adminB, v_j3]) u;
  insert into public.profiles (id, username)
  select u, v_marca || i
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_ext, v_ajeno, v_adminB, v_j3]) with ordinality as t(u, i)
    on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by) values ('A 209', 'a-209-' || v_marca, v_adminA)
    returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 209', 'b-209-' || v_marca, v_adminB)
    returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');

  insert into public.club_members (club_id, user_id, rol) values
    (v_cA, v_adminA, 'admin'), (v_cA, v_capA, 'capitan'), (v_cA, v_j1, 'jugador'),
    (v_cA, v_j2, 'jugador'), (v_cA, v_ext, 'jugador'),
    (v_cB, v_adminB, 'admin'), (v_cB, v_j3, 'jugador');

  -- m1: jugado. m2: en el futuro. Se insertan en el futuro por
  -- `trg_match_future_only` y m1 se mueve al pasado después (como la 48).
  insert into public.matches (
      id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
      hora, duracion_min, cupos_totales, cupos_disponibles, estado,
      club_local_id, club_visitante_id, cupos_por_club, metodo_inscripcion, ubicacion_aproximada)
  values
    (v_m1, v_adminA, 'A vs B 209', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '2 days', 90, 14, 14, 'abierto',
     v_cA, v_cB, 7, 'orden_llegada', true),
    (v_m2, v_adminA, 'A vs B 209 (futuro)', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '3 days', 90, 14, 14, 'abierto',
     v_cA, v_cB, 7, 'orden_llegada', true);
  update public.matches set hora = now() - interval '3 hours' where id = v_m1;

  insert into public.attendees (id_partido, id_jugador, estado, club_id, origen) values
    (v_m1, v_j1, 'confirmado_gps', v_cA, 'orden_llegada'),
    (v_m1, v_j2, 'no_asistio', v_cA, 'orden_llegada'),
    (v_m1, v_j3, 'inscrito', v_cB, 'orden_llegada');

  -- ── Caso 1 ────────────────────────────────────────────────────
  if has_table_privilege('authenticated', 'public.club_nominas', 'select')
     or has_table_privilege('authenticated', 'public.club_nomina_jugadores', 'select')
     or has_table_privilege('authenticated', 'public.club_nomina_jugadores', 'insert')
     or has_table_privilege('anon', 'public.club_nomina_jugadores', 'select') then
    raise exception 'CASO 1 FALLA: el cliente tiene privilegios directos sobre las tablas';
  end if;
  select count(*) into v_n from pg_proc
   where proname = 'guardar_nomina_final' and pronamespace = 'public'::regnamespace and provolatile = 'v';
  if v_n <> 1 then raise exception 'CASO 1 FALLA: guardar_nomina_final no es volatile'; end if;
  if has_function_privilege('anon', 'public.nomina_final_club(uuid, uuid)', 'execute')
     -- Desde la 210 la firma lleva un quinto argumento (`p_cobro`).
     or has_function_privilege('anon', 'public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.estadisticas_club_premium(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.partido_jugado_del_club(uuid, uuid)', 'execute') then
    raise exception 'CASO 1 FALLA: anon ejecuta una RPC o authenticated el ayudante';
  end if;

  -- ── Caso 2: un jugador lee ────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.nomina_final_club(v_m1, v_cA);
  execute 'reset role';
  if (v_j ->> 'premium')::boolean is not true or (v_j ->> 'puede_editar')::boolean is not false
     or jsonb_array_length(v_j -> 'filas') <> 2 then
    raise exception 'CASO 2 FALLA: lectura del jugador (%)', v_j;
  end if;
  select f into v_fila from jsonb_array_elements(v_j -> 'filas') f where f ->> 'user_id' = v_j2::text;
  if (v_fila ->> 'asistio')::boolean is not false then
    raise exception 'CASO 2 FALLA: el que no se presentó no parte como no asistió (%)', v_fila;
  end if;

  -- ── Caso 3: jugador no guarda; ajeno no lee ───────────────────
  v_err := null;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  begin
    perform public.guardar_nomina_final(v_m1, v_cA, '[]'::jsonb, false);
  exception when insufficient_privilege then v_err := sqlerrm; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_ajeno, 'role', 'authenticated')::text);
  begin
    perform public.nomina_final_club(v_m1, v_cA);
    v_err := coalesce(v_err, '') || '|ajeno leyó';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  if v_err is distinct from 'Sólo administradores y capitanes completan la nómina' then
    raise exception 'CASO 3 FALLA: (%)', coalesce(v_err, 'el jugador guardó');
  end if;

  -- ── Caso 4: el capitán guarda ─────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_j := public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 2, 'asistencias', 1, 'amarillas', 1, 'mvp', true),
    jsonb_build_object('user_id', v_j2, 'asistio', false, 'goles', 3),
    jsonb_build_object('user_id', v_ext, 'asistio', true, 'goles', 1)
  ), false);
  if (v_j ->> 'cerrada')::boolean is not false then
    execute 'reset role'; raise exception 'CASO 4 FALLA: quedó cerrada sin pedirlo (%)', v_j;
  end if;
  v_j := public.nomina_final_club(v_m1, v_cA);
  execute 'reset role';
  if jsonb_array_length(v_j -> 'filas') <> 3 or (v_j ->> 'puede_editar')::boolean is not true then
    raise exception 'CASO 4 FALLA: lectura después de guardar (%)', v_j;
  end if;
  select f into v_fila from jsonb_array_elements(v_j -> 'filas') f where f ->> 'user_id' = v_j2::text;
  if (v_fila ->> 'goles')::int <> 0 then
    raise exception 'CASO 4 FALLA: quien no asistió sumó goles (%)', v_fila;
  end if;

  -- ── Caso 5: validaciones ──────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_n := 0;
  begin perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j1, 'mvp', true), jsonb_build_object('user_id', v_ext, 'mvp', true)), false);
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j2, 'asistio', false, 'mvp', true)), false);
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_ajeno)), false);
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j1), jsonb_build_object('user_id', v_j1)), false);
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m2, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j1)), false);
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j1, 'amarillas', 3)), false);
  exception when check_violation then v_n := v_n + 1; end;
  execute 'reset role';
  if v_n <> 6 then raise exception 'CASO 5 FALLA: sólo % de 6 validaciones rechazaron', v_n; end if;
  select count(*) into v_n from public.club_nomina_jugadores where match_id = v_m1 and club_id = v_cA;
  if v_n <> 3 then raise exception 'CASO 5 FALLA: un rechazo dejó la nómina con % filas', v_n; end if;

  -- ── Caso 6: sólo cuentan las cerradas ─────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  select f into v_fila from jsonb_array_elements(v_j -> 'jugadores') f where f ->> 'user_id' = v_j1::text;
  if (v_fila ->> 'goles')::int <> 0 or (v_j -> 'partidos' -> 0 ->> 'nomina') is distinct from 'borrador' then
    raise exception 'CASO 6 FALLA: un borrador ya cuenta (%)', v_j;
  end if;
  if jsonb_array_length(v_j -> 'partidos') <> 1 then
    raise exception 'CASO 6 FALLA: el partido futuro aparece como jugado (%)', v_j -> 'partidos';
  end if;

  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  v_j := public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 2, 'asistencias', 1, 'amarillas', 1, 'mvp', true),
    jsonb_build_object('user_id', v_j2, 'asistio', false),
    jsonb_build_object('user_id', v_ext, 'asistio', true, 'goles', 1)
  ), true);
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  select f into v_fila from jsonb_array_elements(v_j -> 'jugadores') f where f ->> 'user_id' = v_j1::text;
  if (v_fila ->> 'goles')::int <> 2 or (v_fila ->> 'asistencias')::int <> 1 or (v_fila ->> 'mvps')::int <> 1
     or (v_fila ->> 'partidos')::int <> 1 or (v_fila ->> 'amarillas')::int <> 1 then
    raise exception 'CASO 6 FALLA: totales de j1 (%)', v_fila;
  end if;
  select f into v_fila from jsonb_array_elements(v_j -> 'jugadores') f where f ->> 'user_id' = v_j2::text;
  if (v_fila ->> 'partidos')::int <> 0 or (v_fila ->> 'convocados')::int <> 1 then
    raise exception 'CASO 6 FALLA: totales de j2 (%)', v_fila;
  end if;
  if (v_j -> 'partidos' -> 0 ->> 'nomina') is distinct from 'cerrada'
     or (v_j -> 'jugadores' -> 0 ->> 'user_id') is distinct from v_j1::text then
    raise exception 'CASO 6 FALLA: estado del partido u orden del ranking (%)', v_j;
  end if;

  -- ── Caso 7: club gratis y club ajeno ──────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
  v_err := null;
  begin perform public.guardar_nomina_final(v_m1, v_cB, jsonb_build_array(jsonb_build_object('user_id', v_j3)), true);
  exception when insufficient_privilege then v_err := sqlerrm; end;
  v_j := public.nomina_final_club(v_m1, v_cB);
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  begin perform public.guardar_nomina_final(v_m1, v_cB, jsonb_build_array(jsonb_build_object('user_id', v_j3)), true);
    v_err := v_err || '|capitán de A escribió en B';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  if v_err is distinct from 'La nómina final es parte de Premium' or v_j <> '{"premium": false}'::jsonb then
    raise exception 'CASO 7 FALLA: (%, %)', v_err, v_j;
  end if;

  -- ── Caso 8: dejar de pagar oculta, no borra ───────────────────
  perform public.fijar_plan_club(v_cA, 'gratis');
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  if (v_j ->> 'premium')::boolean is not false or v_j ? 'jugadores' then
    raise exception 'CASO 8 FALLA: un club gratis sigue mostrando estadísticas (%)', v_j;
  end if;
  select count(*) into v_n from public.club_nomina_jugadores where club_id = v_cA;
  if v_n <> 3 then raise exception 'CASO 8 FALLA: bajar de plan borró filas (quedan %)', v_n; end if;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  if (v_j -> 'jugadores' -> 0 ->> 'goles')::int <> 2 then
    raise exception 'CASO 8 FALLA: al reactivar no volvieron los datos (%)', v_j;
  end if;

  raise notice '209: 8/8 casos OK';
end;
$$;

rollback;
