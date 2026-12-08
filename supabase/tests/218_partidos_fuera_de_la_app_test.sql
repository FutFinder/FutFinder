-- =============================================================
-- FutFinder — pruebas de la migración 218 (partidos fuera de la app)
--
-- Qué cubre (todo lo de cliente corre COMO `authenticated`):
--   1. Las tablas no se tocan directo desde el cliente, anon no ejecuta las
--      RPC y las que escriben son VOLATILE.
--   2. Un jugador lee el formulario pero no puede editar; alguien sin club
--      no lee.
--   3. Un jugador no guarda.
--   4. Un capitán registra un partido: suma en `ext_*` y en `externos`,
--      los campos de la app siguen en cero y el registro público
--      (`resultados_del_club`, racha) NO cambia.
--   5. Validaciones: fecha futura, fecha de hace más de 180 días, goles de
--      jugadores sobre los goles a favor, asistencias sobre los goles a
--      favor, jugador ajeno, jugador en pausa, repetido, dos MVP, rival
--      vacío y nómina vacía.
--   6. Tope de 3 partidos nuevos por semana.
--   7. Editar reemplaza la nómina; el admin de otro club no edita ni borra.
--   8. Un club gratis no registra y lee `premium: false`.
--   9. Un jugador no borra; el admin sí, y se va la nómina con el partido.
--
-- Cómo correr: completo, por el MCP de Supabase o en SQL Editor, después de
-- la migración. Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c218' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_admin uuid := gen_random_uuid(); v_cap uuid := gen_random_uuid();
  v_j1 uuid := gen_random_uuid(); v_j2 uuid := gen_random_uuid();
  v_pausa uuid := gen_random_uuid(); v_ajeno uuid := gen_random_uuid();
  v_adminB uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid;
  v_hoy date := (now() at time zone 'America/Santiago')::date;
  v_j jsonb; v_err text; v_n int; v_id uuid; v_id2 uuid;
  v_datos jsonb; v_filas jsonb;
  v_ok int := 0;
  v_resultados_antes int;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c218-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_admin, v_cap, v_j1, v_j2, v_pausa, v_ajeno, v_adminB]) u;
  insert into public.profiles (id, username)
  select u, v_marca || i
    from unnest(array[v_admin, v_cap, v_j1, v_j2, v_pausa, v_ajeno, v_adminB]) with ordinality as t(u, i)
    on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by) values ('A 218', 'a-218-' || v_marca, v_admin)
    returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 218', 'b-218-' || v_marca, v_adminB)
    returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');

  insert into public.club_members (club_id, user_id, rol) values
    (v_cA, v_admin, 'admin'), (v_cA, v_cap, 'capitan'), (v_cA, v_j1, 'jugador'),
    (v_cA, v_j2, 'jugador'), (v_cA, v_pausa, 'jugador'),
    (v_cB, v_adminB, 'admin');
  -- La pausa la escribe sólo el servidor (213); como `postgres` el
  -- disparador `club_members_pausa_solo_servidor` no la toca.
  update public.club_members set congelado = true, congelado_at = now()
   where club_id = v_cA and user_id = v_pausa;

  select count(*) into v_resultados_antes from public.resultados_del_club(v_cA);

  v_datos := jsonb_build_object('rival_nombre', 'Los del Barrio', 'jugado_el', v_hoy - 2,
                                'goles_a_favor', 3, 'goles_en_contra', 1, 'lugar', 'Cancha del colegio');
  v_filas := jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'goles', 2, 'asistencias', 1, 'mvp', true),
    jsonb_build_object('user_id', v_j2, 'goles', 1, 'asistencias', 1, 'amarillas', 1));

  -- ── Caso 1: privilegios ───────────────────────────────────────
  if has_table_privilege('authenticated', 'public.club_partidos_externos', 'select')
     or has_table_privilege('authenticated', 'public.club_partidos_externos', 'insert')
     or has_table_privilege('authenticated', 'public.club_partido_externo_jugadores', 'select')
     or has_table_privilege('anon', 'public.club_partidos_externos', 'select') then
    raise exception 'CASO 1 FALLA: el cliente tiene privilegios directos sobre las tablas';
  end if;
  if has_function_privilege('anon', 'public.partido_externo_club(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.guardar_partido_externo(uuid, uuid, jsonb, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.borrar_partido_externo(uuid)', 'execute')
     or has_function_privilege('anon', 'public.estadisticas_club_premium(uuid)', 'execute') then
    raise exception 'CASO 1 FALLA: anon ejecuta una RPC';
  end if;
  if not has_function_privilege('authenticated', 'public.guardar_partido_externo(uuid, uuid, jsonb, jsonb)', 'execute') then
    raise exception 'CASO 1 FALLA: authenticated no puede guardar';
  end if;
  select count(*) into v_n from pg_proc
   where proname in ('guardar_partido_externo', 'borrar_partido_externo')
     and pronamespace = 'public'::regnamespace and provolatile = 'v';
  if v_n <> 2 then raise exception 'CASO 1 FALLA: guardar/borrar no son volatile'; end if;
  v_ok := v_ok + 1;

  -- ── Caso 2: jugador lee; ajeno no ─────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.partido_externo_club(v_cA, null);
  execute 'reset role';
  if (v_j ->> 'premium')::boolean is not true or (v_j ->> 'puede_editar')::boolean is not false
     or jsonb_array_length(v_j -> 'integrantes') <> 5 then
    raise exception 'CASO 2 FALLA: lectura del jugador (%)', v_j;
  end if;
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_ajeno, 'role', 'authenticated')::text);
    perform public.partido_externo_club(v_cA, null);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null then raise exception 'CASO 2 FALLA: alguien sin club leyó el formulario'; end if;
  v_ok := v_ok + 1;

  -- ── Caso 3: jugador no guarda ─────────────────────────────────
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
    perform public.guardar_partido_externo(v_cA, null, v_datos, v_filas);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null or v_err not like 'Sólo administradores y capitanes%' then
    raise exception 'CASO 3 FALLA: un jugador registró un partido (%)', v_err;
  end if;
  v_ok := v_ok + 1;

  -- ── Caso 4: capitán registra; el registro público no cambia ───
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_cap, 'role', 'authenticated')::text);
  v_j := public.guardar_partido_externo(v_cA, null, v_datos, v_filas);
  v_id := (v_j ->> 'id')::uuid;
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  if v_id is null then raise exception 'CASO 4 FALLA: no devolvió el id'; end if;
  if jsonb_array_length(v_j -> 'externos') <> 1 or (v_j ->> 'externos_total')::int <> 1 then
    raise exception 'CASO 4 FALLA: el partido no aparece en externos (%)', v_j -> 'externos';
  end if;
  select count(*) into v_n from jsonb_array_elements(v_j -> 'jugadores') x
   where x ->> 'user_id' = v_j1::text
     and (x ->> 'ext_goles')::int = 2 and (x ->> 'ext_asistencias')::int = 1
     and (x ->> 'ext_mvps')::int = 1 and (x ->> 'ext_partidos')::int = 1
     and (x ->> 'goles')::int = 0 and (x ->> 'partidos')::int = 0;
  if v_n <> 1 then
    raise exception 'CASO 4 FALLA: lo de afuera no quedó aparte (%)', v_j -> 'jugadores';
  end if;
  if (select count(*) from public.resultados_del_club(v_cA)) <> v_resultados_antes
     or public.racha_actual_club(v_cA) <> 0 then
    raise exception 'CASO 4 FALLA: el partido externo tocó el registro público';
  end if;
  if (v_j -> 'jugadores' -> 0 ->> 'user_id') <> v_j1::text then
    raise exception 'CASO 4 FALLA: el ranking no cuenta lo de afuera (%)', v_j -> 'jugadores' -> 0;
  end if;
  v_ok := v_ok + 1;

  -- ── Caso 5: validaciones ──────────────────────────────────────
  declare
    v_casos jsonb := jsonb_build_array(
      jsonb_build_object('d', v_datos || jsonb_build_object('jugado_el', v_hoy + 1), 'f', v_filas, 'msg', 'El partido tiene que haberse jugado ya'),
      jsonb_build_object('d', v_datos || jsonb_build_object('jugado_el', v_hoy - 181), 'f', v_filas, 'msg', 'Sólo se registran partidos de los últimos 180 días'),
      jsonb_build_object('d', v_datos || jsonb_build_object('goles_a_favor', 2), 'f', v_filas, 'msg', 'Los goles de los jugadores suman más%'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(
          jsonb_build_object('user_id', v_j1, 'goles', 1, 'asistencias', 3),
          jsonb_build_object('user_id', v_j2, 'asistencias', 1)), 'msg', 'Hay más asistencias que goles a favor'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(jsonb_build_object('user_id', v_ajeno)), 'msg', 'En la nómina sólo van integrantes%'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(jsonb_build_object('user_id', v_pausa)), 'msg', 'En la nómina sólo van integrantes%'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(jsonb_build_object('user_id', v_j1), jsonb_build_object('user_id', v_j1)), 'msg', 'Un jugador aparece dos veces%'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(
          jsonb_build_object('user_id', v_j1, 'mvp', true), jsonb_build_object('user_id', v_j2, 'mvp', true)), 'msg', 'Sólo puede haber un MVP%'),
      jsonb_build_object('d', v_datos || jsonb_build_object('rival_nombre', ' x '), 'f', v_filas, 'msg', 'Escribe contra quién jugaron%'),
      jsonb_build_object('d', v_datos, 'f', '[]'::jsonb, 'msg', 'Marca al menos a un jugador%'),
      jsonb_build_object('d', v_datos, 'f', jsonb_build_array(jsonb_build_object('user_id', v_j1, 'rojas', 2)), 'msg', 'Hay un número fuera de rango%')
    );
    v_c jsonb;
  begin
    for v_c in select * from jsonb_array_elements(v_casos) loop
      v_err := null;
      begin
        execute 'set local role authenticated';
        execute format('set local request.jwt.claims to %L', json_build_object('sub', v_cap, 'role', 'authenticated')::text);
        perform public.guardar_partido_externo(v_cA, null, v_c -> 'd', v_c -> 'f');
      exception when others then v_err := sqlerrm;
      end;
      execute 'reset role';
      if v_err is null or v_err not like (v_c ->> 'msg') then
        raise exception 'CASO 5 FALLA: esperaba «%», llegó «%»', v_c ->> 'msg', v_err;
      end if;
    end loop;
  end;
  v_ok := v_ok + 1;

  -- ── Caso 6: tope de 3 por semana ──────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_admin, 'role', 'authenticated')::text);
  perform public.guardar_partido_externo(v_cA, null, v_datos, v_filas);
  v_id2 := (public.guardar_partido_externo(v_cA, null, v_datos, v_filas) ->> 'id')::uuid;
  execute 'reset role';
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_admin, 'role', 'authenticated')::text);
    perform public.guardar_partido_externo(v_cA, null, v_datos, v_filas);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null or v_err not like 'El club ya registró 3 partidos%' then
    raise exception 'CASO 6 FALLA: el cuarto de la semana pasó (%)', v_err;
  end if;
  v_ok := v_ok + 1;

  -- ── Caso 7: editar reemplaza; el admin de B no edita ni borra ─
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_cap, 'role', 'authenticated')::text);
  perform public.guardar_partido_externo(v_cA, v_id,
    v_datos || jsonb_build_object('rival_nombre', 'Los del Barrio FC'),
    jsonb_build_array(jsonb_build_object('user_id', v_j2, 'goles', 3)));
  v_j := public.partido_externo_club(v_cA, v_id);
  execute 'reset role';
  if v_j -> 'partido' ->> 'rival_nombre' <> 'Los del Barrio FC'
     or jsonb_array_length(v_j -> 'partido' -> 'filas') <> 1
     or v_j -> 'partido' -> 'filas' -> 0 ->> 'user_id' <> v_j2::text then
    raise exception 'CASO 7 FALLA: la edición no reemplazó (%)', v_j -> 'partido';
  end if;
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
    perform public.guardar_partido_externo(v_cB, v_id, v_datos, v_filas);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null then raise exception 'CASO 7 FALLA: el admin de B editó un partido de A'; end if;
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
    perform public.borrar_partido_externo(v_id);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null then raise exception 'CASO 7 FALLA: el admin de B borró un partido de A'; end if;
  v_ok := v_ok + 1;

  -- ── Caso 8: club gratis ───────────────────────────────────────
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
    perform public.guardar_partido_externo(v_cB, null, v_datos,
      jsonb_build_array(jsonb_build_object('user_id', v_adminB)));
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null or v_err not like '%parte de Premium' then
    raise exception 'CASO 8 FALLA: un club gratis registró (%)', v_err;
  end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
  v_j := public.partido_externo_club(v_cB, null);
  execute 'reset role';
  if (v_j ->> 'premium')::boolean is not false then
    raise exception 'CASO 8 FALLA: el club gratis no lee premium false (%)', v_j;
  end if;
  v_ok := v_ok + 1;

  -- ── Caso 9: borrar ────────────────────────────────────────────
  v_err := null;
  begin
    execute 'set local role authenticated';
    execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
    perform public.borrar_partido_externo(v_id2);
  exception when others then v_err := sqlerrm;
  end;
  execute 'reset role';
  if v_err is null then raise exception 'CASO 9 FALLA: un jugador borró un partido'; end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_admin, 'role', 'authenticated')::text);
  perform public.borrar_partido_externo(v_id2);
  execute 'reset role';
  if exists (select 1 from public.club_partidos_externos where id = v_id2)
     or exists (select 1 from public.club_partido_externo_jugadores where partido_id = v_id2) then
    raise exception 'CASO 9 FALLA: el partido o su nómina siguen ahí';
  end if;
  v_ok := v_ok + 1;

  if v_ok <> 9 then raise exception 'FALLA: % de 9 casos', v_ok; end if;
  raise notice '218: 9 de 9 casos';
end $$;

rollback;
