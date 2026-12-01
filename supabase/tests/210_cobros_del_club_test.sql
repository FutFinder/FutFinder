-- =============================================================
-- FutFinder — pruebas de la migración 210
--
-- Qué cubre (todo lo de cliente corre COMO `authenticated`):
--   1. Privilegios: la tabla de recordatorios no se toca desde el cliente;
--      el tipo de aviso nuevo entra; la versión de 4 argumentos de
--      `guardar_nomina_final` ya no existe y anon no ejecuta las RPC nuevas.
--   2. Guardar con cobro: el pagador y quien no asistió quedan sin `pago`
--      aunque vengan con «debe».
--   3. Una app vieja que guarda SIN cobro y sin `pago` no borra nada.
--   4. «Te deben» y «Debes»: cada uno ve sólo lo suyo, sumado y ordenado;
--      un integrante sin deudas ve listas vacías.
--   5. Marcar pagado: sólo quien puso la plata.
--   6. Recordar: llega el aviso con el monto, el segundo seguido se
--      rechaza, y nadie le recuerda a quien no le debe.
--   7. Validaciones del cobro y quitar el cobro.
--   8. Sin Premium: se oculta, no se puede recordar y no se borra nada.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c210' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_adminA uuid := gen_random_uuid(); v_capA uuid := gen_random_uuid();
  v_j1 uuid := gen_random_uuid(); v_j2 uuid := gen_random_uuid(); v_j3 uuid := gen_random_uuid();
  v_ajeno uuid := gen_random_uuid(); v_adminB uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid; v_m1 uuid := gen_random_uuid(); v_m2 uuid := gen_random_uuid();
  v_j jsonb; v_err text; v_n int; v_fila jsonb;
begin
  -- ── Caso 1: privilegios y forma ───────────────────────────────
  if has_table_privilege('authenticated', 'public.club_recordatorios_cobro', 'select')
     or has_table_privilege('authenticated', 'public.club_recordatorios_cobro', 'insert') then
    raise exception 'CASO 1 FALLA: el cliente toca club_recordatorios_cobro';
  end if;
  if to_regprocedure('public.guardar_nomina_final(uuid, uuid, jsonb, boolean)') is not null
     or to_regprocedure('public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb)') is null then
    raise exception 'CASO 1 FALLA: las firmas de guardar_nomina_final no son las esperadas';
  end if;
  if has_function_privilege('anon', 'public.cobros_club(uuid)', 'execute')
     or has_function_privilege('anon', 'public.recordar_deuda(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.marcar_deuda_pagada(uuid, uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.guardar_nomina_final(uuid, uuid, jsonb, boolean, jsonb)', 'execute') then
    raise exception 'CASO 1 FALLA: anon ejecuta una RPC de cobros';
  end if;
  select count(*) into v_n from pg_proc
   where pronamespace = 'public'::regnamespace and provolatile = 'v'
     and proname in ('guardar_nomina_final', 'marcar_deuda_pagada', 'recordar_deuda');
  if v_n <> 3 then raise exception 'CASO 1 FALLA: una RPC que escribe no es volatile (%)', v_n; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c210-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_j3, v_ajeno, v_adminB]) u;
  insert into public.profiles (id, username)
  select u, v_marca || '_' || n
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_j3, v_ajeno, v_adminB],
                array['admina', 'capa', 'j1', 'j2', 'j3', 'ajeno', 'adminb']) as t(u, n)
    on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by) values ('A 210', 'a-210-' || v_marca, v_adminA)
    returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 210', 'b-210-' || v_marca, v_adminB)
    returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  insert into public.club_members (club_id, user_id, rol) values
    (v_cA, v_adminA, 'admin'), (v_cA, v_capA, 'capitan'), (v_cA, v_j1, 'jugador'),
    (v_cA, v_j2, 'jugador'), (v_cA, v_j3, 'jugador'), (v_cB, v_adminB, 'admin');

  insert into public.matches (
      id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
      hora, duracion_min, cupos_totales, cupos_disponibles, estado, precio_cuota,
      club_local_id, club_visitante_id, cupos_por_club, metodo_inscripcion, ubicacion_aproximada)
  values
    (v_m1, v_adminA, 'A vs B 210', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '2 days', 90, 14, 14, 'abierto', 4000,
     v_cA, v_cB, 7, 'orden_llegada', true),
    (v_m2, v_adminA, 'A vs B 210 (2)', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '3 days', 90, 14, 14, 'abierto', 5000,
     v_cA, v_cB, 7, 'orden_llegada', true);
  update public.matches set hora = now() - interval '3 hours' where id = v_m1;
  update public.matches set hora = now() - interval '8 days' where id = v_m2;

  -- ── Caso 2: guardar con cobro ─────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_capA, 'asistio', true, 'pago', 'debe'),
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 1, 'pago', 'pagado'),
    jsonb_build_object('user_id', v_j2, 'asistio', true, 'pago', 'debe'),
    jsonb_build_object('user_id', v_j3, 'asistio', false, 'pago', 'debe')
  ), false, jsonb_build_object('pagador_id', v_capA, 'monto_por_persona', 4000));
  v_j := public.nomina_final_club(v_m1, v_cA);
  execute 'reset role';
  if (v_j ->> 'pagador_id') is distinct from v_capA::text or (v_j ->> 'monto_por_persona')::int <> 4000
     or (v_j ->> 'precio_cuota')::int <> 4000 or jsonb_array_length(v_j -> 'integrantes') <> 5 then
    raise exception 'CASO 2 FALLA: cobro o integrantes (%)', v_j - 'filas';
  end if;
  select string_agg(f ->> 'username' || '=' || coalesce(f ->> 'pago', '-'), ',' order by f ->> 'username')
    into v_err from jsonb_array_elements(v_j -> 'filas') f;
  if v_err is distinct from format('%s_capa=-,%s_j1=pagado,%s_j2=debe,%s_j3=-', v_marca, v_marca, v_marca, v_marca) then
    raise exception 'CASO 2 FALLA: pagos por fila (%)', v_err;
  end if;

  -- ── Caso 3: una app vieja no borra el cobro ───────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_capA, 'asistio', true),
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'goles', 2, 'mvp', true),
    jsonb_build_object('user_id', v_j2, 'asistio', true),
    jsonb_build_object('user_id', v_j3, 'asistio', false)
  ), true);
  v_j := public.nomina_final_club(v_m1, v_cA);
  execute 'reset role';
  select f into v_fila from jsonb_array_elements(v_j -> 'filas') f where f ->> 'user_id' = v_j2::text;
  if (v_fila ->> 'pago') is distinct from 'debe' or (v_j ->> 'pagador_id') is distinct from v_capA::text then
    raise exception 'CASO 3 FALLA: guardar sin cobro borró el cobro (%, %)', v_fila, v_j ->> 'pagador_id';
  end if;
  select f into v_fila from jsonb_array_elements(v_j -> 'filas') f where f ->> 'user_id' = v_j1::text;
  if (v_fila ->> 'goles')::int <> 2 or (v_fila ->> 'mvp')::boolean is not true then
    raise exception 'CASO 3 FALLA: no se actualizaron las estadísticas (%)', v_fila;
  end if;

  -- m2: paga el admin; deben j1 y j2.
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m2, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_adminA, 'asistio', true),
    jsonb_build_object('user_id', v_j1, 'asistio', true, 'pago', 'debe'),
    jsonb_build_object('user_id', v_j2, 'asistio', true, 'pago', 'debe')
  ), true, jsonb_build_object('pagador_id', v_adminA, 'monto_por_persona', 5000));
  execute 'reset role';

  -- ── Caso 4: «Te deben» y «Debes» ──────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  if jsonb_array_length(v_j -> 'te_deben') <> 1 or (v_j -> 'te_deben' -> 0 ->> 'user_id') is distinct from v_j2::text
     or (v_j -> 'te_deben' -> 0 ->> 'total')::int <> 4000 or jsonb_array_length(v_j -> 'debes') <> 0 then
    execute 'reset role'; raise exception 'CASO 4 FALLA: capitán (%)', v_j;
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  if jsonb_array_length(v_j -> 'te_deben') <> 2 or (v_j -> 'te_deben' -> 0 ->> 'total')::int <> 5000 then
    execute 'reset role'; raise exception 'CASO 4 FALLA: admin (%)', v_j;
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j2, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  if jsonb_array_length(v_j -> 'debes') <> 2 or (v_j -> 'debes' -> 0 ->> 'total')::int <> 5000
     or (v_j -> 'debes' -> 1 ->> 'total')::int <> 4000 or jsonb_array_length(v_j -> 'te_deben') <> 0 then
    execute 'reset role'; raise exception 'CASO 4 FALLA: deudor (%)', v_j;
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j3, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  if jsonb_array_length(v_j -> 'debes') <> 0 or jsonb_array_length(v_j -> 'te_deben') <> 0 then
    execute 'reset role'; raise exception 'CASO 4 FALLA: un tercero ve deudas ajenas (%)', v_j;
  end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_ajeno, 'role', 'authenticated')::text);
  v_err := null;
  begin perform public.cobros_club(v_cA);
  exception when insufficient_privilege then v_err := 'denegado'; end;
  execute 'reset role';
  if v_err is null then raise exception 'CASO 4 FALLA: alguien de afuera leyó los cobros'; end if;

  -- ── Caso 5: marcar pagado ─────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  v_err := null;
  begin perform public.marcar_deuda_pagada(v_cA, v_j2, null);
  exception when no_data_found then v_err := sqlerrm; end;
  if v_err is null then execute 'reset role'; raise exception 'CASO 5 FALLA: j1 marcó una deuda que no es suya'; end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_j := public.marcar_deuda_pagada(v_cA, v_j2, v_m1);
  v_fila := public.cobros_club(v_cA);
  execute 'reset role';
  if (v_j ->> 'partidos')::int <> 1 or jsonb_array_length(v_fila -> 'te_deben') <> 0 then
    raise exception 'CASO 5 FALLA: (%, %)', v_j, v_fila;
  end if;
  select count(*) into v_n from public.club_nomina_jugadores
   where match_id = v_m2 and user_id = v_j2 and pago = 'debe';
  if v_n <> 1 then raise exception 'CASO 5 FALLA: marcar con capA tocó la deuda con adminA'; end if;

  -- ── Caso 6: recordar ──────────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  v_j := public.recordar_deuda(v_cA, v_j2);
  v_err := null;
  begin perform public.recordar_deuda(v_cA, v_j2);
  exception when check_violation then v_err := sqlerrm; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  begin perform public.recordar_deuda(v_cA, v_j2);
    v_err := v_err || '|capA recordó sin deuda';
  exception when no_data_found then null; end;
  execute 'reset role';
  if (v_j ->> 'monto')::int <> 5000 or coalesce(v_err, '') not like 'Ya le recordaste%' then
    raise exception 'CASO 6 FALLA: (%, %)', v_j, v_err;
  end if;
  select count(*) into v_n from public.notifications
   where user_id = v_j2 and type = 'club_cobro_recordatorio'
     and body = 'Le debes $5.000 de 1 partido de A 210.'
     and title like '%@' || v_marca || '_admina te recuerda una deuda'
     and data ->> 'clubId' = v_cA::text;
  if v_n <> 1 then
    raise exception 'CASO 6 FALLA: el aviso no llegó como se esperaba (%)',
      (select jsonb_agg(jsonb_build_object('t', title, 'b', body)) from public.notifications
        where user_id = v_j2 and type = 'club_cobro_recordatorio');
  end if;

  -- ── Caso 7: validaciones y quitar el cobro ────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  v_n := 0;
  begin perform public.guardar_nomina_final(v_m2, v_cA, '[]'::jsonb, false,
      jsonb_build_object('pagador_id', v_ajeno, 'monto_por_persona', 5000));
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m2, v_cA, '[]'::jsonb, false,
      jsonb_build_object('pagador_id', v_adminA, 'monto_por_persona', 0));
  exception when check_violation then v_n := v_n + 1; end;
  begin perform public.guardar_nomina_final(v_m2, v_cA, jsonb_build_array(
      jsonb_build_object('user_id', v_j1, 'pago', 'quizas')), false, null);
  exception when check_violation then v_n := v_n + 1; end;
  if v_n <> 3 then execute 'reset role'; raise exception 'CASO 7 FALLA: % de 3 validaciones', v_n; end if;
  perform public.guardar_nomina_final(v_m2, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_adminA, 'asistio', true),
    jsonb_build_object('user_id', v_j1, 'asistio', true),
    jsonb_build_object('user_id', v_j2, 'asistio', true)
  ), true, jsonb_build_object('pagador_id', null));
  execute 'reset role';
  select count(*) into v_n from public.club_nomina_jugadores where match_id = v_m2 and pago is not null;
  if v_n <> 0 or (select pagador_id from public.club_nominas where match_id = v_m2) is not null then
    raise exception 'CASO 7 FALLA: quitar el cobro dejó pagos (%)', v_n;
  end if;

  -- ── Caso 8: sin Premium ───────────────────────────────────────
  update public.club_nomina_jugadores set pago = 'debe' where match_id = v_m1 and user_id = v_j2;
  perform public.fijar_plan_club(v_cA, 'gratis');
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  v_err := null;
  begin perform public.recordar_deuda(v_cA, v_j2);
  exception when insufficient_privilege then v_err := 'denegado'; end;
  execute 'reset role';
  if v_j <> '{"premium": false}'::jsonb or v_err is null then
    raise exception 'CASO 8 FALLA: sin Premium (%, %)', v_j, v_err;
  end if;
  select count(*) into v_n from public.club_nomina_jugadores where club_id = v_cA and pago = 'debe';
  if v_n <> 1 then raise exception 'CASO 8 FALLA: bajar de plan tocó las deudas (%)', v_n; end if;

  raise notice '210: 8/8 casos OK';
end;
$$;

rollback;
