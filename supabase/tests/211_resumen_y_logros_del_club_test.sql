-- =============================================================
-- FutFinder — pruebas de la migración 211
--
-- Qué cubre:
--   1. La tarjeta no la falsifica el cliente: un INSERT de `authenticated`
--      la deja en null y un UPDATE no la cambia. Las tablas y ayudantes
--      nuevos no se tocan desde el cliente.
--   2. Confirmar un resultado (lo confirma el admin del club RIVAL) da el
--      logro «primera victoria», anunciado en el chat del club firmado por
--      su admin —no por el rival—, y el `auth.uid()` de la transacción
--      vuelve a ser el de quien confirmó.
--   3. Cerrar la nómina por primera vez publica el resumen (firmado por
--      quien cerró, con marcador, goleadores y MVP) y suma el hat-trick;
--      guardarla de nuevo no vuelve a publicar.
--   4. Con más partidos: valla invicta, racha de 3 y goleada, una sola
--      vez cada uno; `estadisticas_club_premium` trae la racha y los
--      logros.
--   5. Sin marcador confirmado, el resumen dice «Marcador por confirmar».
--   6. Un club gratis no gana logros ni recibe tarjetas.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c211' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_adminA uuid := gen_random_uuid(); v_capA uuid := gen_random_uuid(); v_j1 uuid := gen_random_uuid();
  v_adminB uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid;
  v_m uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_ch uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_goles int[] := array[5, 1, 4];
  v_contra int[] := array[3, 0, 0];
  v_j jsonb; v_n int; v_txt text; v_msg uuid; v_i int;
begin
  -- ── Caso 1a: privilegios ──────────────────────────────────────
  if has_table_privilege('authenticated', 'public.club_logros', 'select')
     or has_function_privilege('authenticated', 'public.evaluar_logros_club(uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.insertar_tarjeta_club(uuid, uuid, text, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.publicar_resumen_partido(uuid, uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.estadisticas_club_premium(uuid)', 'execute') then
    raise exception 'CASO 1 FALLA: el cliente alcanza tablas o ayudantes de la 211';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c211-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_adminA, v_capA, v_j1, v_adminB]) u;
  insert into public.profiles (id, username)
  select u, v_marca || '_' || n
    from unnest(array[v_adminA, v_capA, v_j1, v_adminB], array['admina', 'capa', 'j1', 'adminb']) as t(u, n)
    on conflict (id) do update set username = excluded.username;
  insert into public.clubs (nombre, slug, created_by) values ('A 211', 'a-211-' || v_marca, v_adminA) returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 211', 'b-211-' || v_marca, v_adminB) returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  insert into public.club_members (club_id, user_id, rol) values
    (v_cA, v_adminA, 'admin'), (v_cA, v_capA, 'capitan'), (v_cA, v_j1, 'jugador'), (v_cB, v_adminB, 'admin');

  -- ── Caso 1b: la tarjeta no se falsifica ───────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  insert into public.messages (sender_id, club_id, content, tarjeta)
  values (v_j1, v_cA, 'hola', '{"tipo":"logro","codigo":"racha_5"}') returning id into v_msg;
  update public.messages set tarjeta = '{"tipo":"logro","codigo":"racha_5"}' where id = v_msg;
  execute 'reset role';
  if (select tarjeta from public.messages where id = v_msg) is not null then
    raise exception 'CASO 1 FALLA: el cliente escribió una tarjeta';
  end if;

  -- Cuatro partidos A (local) vs B, todos jugados. m4 queda sin resultado.
  for v_i in 1..4 loop
    insert into public.club_challenges (id, club_retador_id, club_retado_id, creado_por, estado)
    values (v_ch[v_i], v_cA, v_cB, v_adminA, 'finalizado');
    insert into public.matches (
        id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
        hora, duracion_min, cupos_totales, cupos_disponibles, estado, challenge_id,
        club_local_id, club_visitante_id, cupos_por_club, metodo_inscripcion, ubicacion_aproximada)
    values (v_m[v_i], v_adminA, 'A vs B 211 #' || v_i, 'Providencia', 'Región Metropolitana de Santiago',
       'Cancha', -33.42, -70.61, now() + interval '2 days', 90, 14, 14, 'abierto', v_ch[v_i],
       v_cA, v_cB, 7, 'orden_llegada', true);
    update public.matches set hora = now() - ((5 - v_i) || ' days')::interval where id = v_m[v_i];
  end loop;

  -- ── Caso 2: confirma el rival → primera victoria ──────────────
  insert into public.club_match_results (challenge_id, match_id, club_local_id, club_visitante_id,
      goles_local, goles_visitante, club_proponente_id, propuesto_por, estado)
  values (v_ch[1], v_m[1], v_cA, v_cB, 5, 3, v_cA, v_adminA, 'propuesto');
  perform set_config('request.jwt.claims', json_build_object('sub', v_adminB, 'role', 'authenticated')::text, true);
  update public.club_match_results set estado = 'confirmado', confirmado_por = v_adminB, confirmado_at = now()
   where match_id = v_m[1];
  if auth.uid() is distinct from v_adminB then
    raise exception 'CASO 2 FALLA: no se repuso el sub del JWT (%)', auth.uid();
  end if;
  select count(*) into v_n from public.club_logros where club_id = v_cA;
  if v_n <> 1 or not exists (select 1 from public.club_logros where club_id = v_cA and codigo = 'primera_victoria') then
    raise exception 'CASO 2 FALLA: logros tras la primera victoria (%)', v_n;
  end if;
  select count(*) into v_n from public.messages
   where club_id = v_cA and tarjeta ->> 'codigo' = 'primera_victoria' and sender_id = v_adminA
     and content = '🏆 Logro del club: 🥇 Primera victoria';
  if v_n <> 1 then raise exception 'CASO 2 FALLA: el anuncio no llegó firmado por el club (%)', v_n; end if;

  -- ── Caso 3: cerrar la nómina publica el resumen una vez ───────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m[1], v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 3, 'mvp', true),
    jsonb_build_object('user_id', v_capA, 'asistio', true, 'goles', 2, 'asistencias', 2)
  ), true);
  perform public.guardar_nomina_final(v_m[1], v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 3, 'mvp', true),
    jsonb_build_object('user_id', v_capA, 'asistio', true, 'goles', 2, 'asistencias', 2)
  ), true);
  execute 'reset role';
  select count(*), max(content) into v_n, v_txt from public.messages
   where club_id = v_cA and tarjeta ->> 'tipo' = 'resumen_partido' and sender_id = v_capA;
  if v_n <> 1 then raise exception 'CASO 3 FALLA: % resúmenes publicados', v_n; end if;
  if v_txt <> format(E'📋 Resumen del partido vs B 211\nGanamos 5-3\n⚽ Goles: %1$s_j1 3, %1$s_capa 2\n🅰️ Asistencias: %1$s_capa 2\n⭐ MVP: %1$s_j1', v_marca) then
    raise exception 'CASO 3 FALLA: texto del resumen (%)', v_txt;
  end if;
  select tarjeta into v_j from public.messages where club_id = v_cA and tarjeta ->> 'tipo' = 'resumen_partido';
  if (v_j ->> 'goles_a_favor')::int <> 5 or (v_j ->> 'mvp') is distinct from v_marca || '_j1'
     or jsonb_array_length(v_j -> 'goleadores') <> 2 or (v_j ->> 'asistieron')::int <> 2 then
    raise exception 'CASO 3 FALLA: tarjeta del resumen (%)', v_j;
  end if;
  if not exists (select 1 from public.club_logros where club_id = v_cA and codigo = 'hat_trick') then
    raise exception 'CASO 3 FALLA: no se ganó el hat-trick';
  end if;

  -- ── Caso 4: más partidos ──────────────────────────────────────
  for v_i in 2..3 loop
    insert into public.club_match_results (challenge_id, match_id, club_local_id, club_visitante_id,
        goles_local, goles_visitante, club_proponente_id, propuesto_por, estado)
    values (v_ch[v_i], v_m[v_i], v_cA, v_cB, v_goles[v_i], v_contra[v_i], v_cA, v_adminA, 'propuesto');
    update public.club_match_results set estado = 'confirmado', confirmado_por = v_adminB, confirmado_at = now()
     where match_id = v_m[v_i];
  end loop;
  select string_agg(codigo, ',' order by codigo) into v_txt from public.club_logros where club_id = v_cA;
  if v_txt is distinct from 'goleada,hat_trick,primera_victoria,racha_3,valla_invicta' then
    raise exception 'CASO 4 FALLA: logros (%)', v_txt;
  end if;
  if (select match_id from public.club_logros where club_id = v_cA and codigo = 'valla_invicta') <> v_m[2] then
    raise exception 'CASO 4 FALLA: la valla invicta no es la del primer partido en cero';
  end if;
  select count(*) into v_n from public.messages where club_id = v_cA and tarjeta ->> 'tipo' = 'logro';
  if v_n <> 5 then raise exception 'CASO 4 FALLA: % anuncios de logro, se esperaban 5', v_n; end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_j := public.estadisticas_club_premium(v_cA);
  execute 'reset role';
  if (v_j ->> 'racha')::int <> 3 or jsonb_array_length(v_j -> 'logros') <> 5 then
    raise exception 'CASO 4 FALLA: estadísticas (%)', v_j - 'jugadores' - 'partidos';
  end if;

  -- ── Caso 5: sin marcador ──────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m[4], v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_j1, 'asistio', true)), true);
  execute 'reset role';
  select content into v_txt from public.messages
   where club_id = v_cA and tarjeta ->> 'tipo' = 'resumen_partido' and tarjeta ->> 'match_id' = v_m[4]::text;
  if v_txt is null or v_txt not like '%Marcador por confirmar%' or v_txt not like '%🔥 3 victorias seguidas%' then
    raise exception 'CASO 5 FALLA: (%)', v_txt;
  end if;

  -- ── Caso 6: el club gratis no gana nada ───────────────────────
  select count(*) into v_n from public.club_logros where club_id = v_cB;
  if v_n <> 0 then raise exception 'CASO 6 FALLA: el club gratis ganó % logros', v_n; end if;
  select count(*) into v_n from public.messages where club_id = v_cB and tarjeta is not null;
  if v_n <> 0 then raise exception 'CASO 6 FALLA: el club gratis recibió % tarjetas', v_n; end if;

  raise notice '211: 6/6 casos OK';
end;
$$;

rollback;
