-- =============================================================
-- FutFinder — pruebas de la migración 225
--   1. `para_reserva_id` se puede leer; `datos` sigue cerrado.
--   2. Sin Premium, quien debe ve su deuda y nada más.
--   3. Con permiso de invitar (sin ser admin) se leen las invitaciones del
--      club y no las solicitudes; sin permiso, ninguna.
-- Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c225' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_adminA uuid := gen_random_uuid(); v_capA uuid := gen_random_uuid();
  v_j1 uuid := gen_random_uuid(); v_j2 uuid := gen_random_uuid(); v_j3 uuid := gen_random_uuid();
  v_ajeno uuid := gen_random_uuid(); v_adminB uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid; v_m1 uuid := gen_random_uuid(); v_m2 uuid := gen_random_uuid();
  v_j jsonb; v_n int;
begin
  -- ── Caso 1: columnas de pagos ─────────────────────────────────
  if not has_column_privilege('authenticated', 'public.pagos', 'para_reserva_id', 'select')
     or has_column_privilege('authenticated', 'public.pagos', 'datos', 'select') then
    raise exception 'CASO 1 FALLA: grant de pagos';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c225-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_j3, v_ajeno, v_adminB]) u;
  insert into public.profiles (id, username)
  select u, v_marca || '_' || n
    from unnest(array[v_adminA, v_capA, v_j1, v_j2, v_j3, v_ajeno, v_adminB],
                array['admina', 'capa', 'j1', 'j2', 'j3', 'ajeno', 'adminb']) as t(u, n)
    on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by) values ('A 225', 'a-225-' || v_marca, v_adminA)
    returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 225', 'b-225-' || v_marca, v_adminB)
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
    (v_m1, v_adminA, 'A vs B 225', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '2 days', 90, 14, 14, 'abierto', 4000,
     v_cA, v_cB, 7, 'orden_llegada', true),
    (v_m2, v_adminA, 'A vs B 225 (2)', 'Providencia', 'Región Metropolitana de Santiago',
     'Cancha', -33.42, -70.61, now() + interval '3 days', 90, 14, 14, 'abierto', 5000,
     v_cA, v_cB, 7, 'orden_llegada', true);
  update public.matches set hora = now() - interval '3 hours' where id = v_m1;
  update public.matches set hora = now() - interval '8 days' where id = v_m2;

  -- ── Caso 2: deuda sin Premium ─────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  perform public.guardar_nomina_final(v_m1, v_cA, jsonb_build_array(
    jsonb_build_object('user_id', v_capA, 'asistio', true),
    jsonb_build_object('user_id', v_j2, 'asistio', true, 'pago', 'debe')
  ), false, jsonb_build_object('pagador_id', v_capA, 'monto_por_persona', 4000));
  execute 'reset role';
  perform public.fijar_plan_club(v_cA, 'gratis');
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j2, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  execute 'reset role';
  if (v_j ->> 'premium')::boolean or v_j ? 'te_deben'
     or coalesce((v_j -> 'debes' -> 0 ->> 'total')::int, 0) <> 4000 then
    raise exception 'CASO 2 FALLA: deudor sin Premium (%)', v_j;
  end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_capA, 'role', 'authenticated')::text);
  v_j := public.cobros_club(v_cA);
  execute 'reset role';
  if v_j <> '{"premium": false}'::jsonb then
    raise exception 'CASO 2 FALLA: sin deudas no debe llegar nada más (%)', v_j;
  end if;

  -- ── Caso 3: invitaciones con permiso delegado ─────────────────
  insert into public.club_join_requests (club_id, user_id, tipo, status)
  values (v_cA, v_ajeno, 'invitacion', 'pending'), (v_cA, v_adminB, 'solicitud', 'pending');
  perform set_config('request.jwt.claims', json_build_object('sub', v_capA, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v_n from public.club_join_requests
   where club_id = v_cA and tipo = 'solicitud';
  if v_n <> 0 then execute 'reset role'; raise exception 'CASO 3 FALLA: el capitán lee solicitudes'; end if;
  select count(*) into v_n from public.club_join_requests where club_id = v_cA and tipo = 'invitacion';
  execute 'reset role';
  if v_n <> (case when public.tiene_permiso_de_club(v_cA, v_capA, 'invite') then 1 else 0 end) then
    raise exception 'CASO 3 FALLA: invitaciones visibles (%)', v_n;
  end if;
  if not public.tiene_permiso_de_club(v_cA, v_capA, 'invite') then
    raise notice '225: el capitán no trae el permiso por defecto';
  end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  select count(*) into v_n from public.club_join_requests where club_id = v_cA;
  execute 'reset role';
  if v_n <> (case when public.tiene_permiso_de_club(v_cA, v_j1, 'invite') then 1 else 0 end) then
    raise exception 'CASO 3 FALLA: un jugador ve de más (%)', v_n;
  end if;

  raise notice '225: 3/3 casos OK';
end;
$$;

rollback;
