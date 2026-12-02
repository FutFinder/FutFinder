-- =============================================================
-- FutFinder — pruebas de la migración 215
--
--   1. `guardar_nomina_final` ya no tiene «plata» en su cuerpo.
--   2. Un pagador que no es del club da el mensaje nuevo, COMO el
--      administrador (authenticated).
--   3. Lo demás sigue igual: guardar con un pagador válido funciona.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c215' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_admin uuid := gen_random_uuid(); v_j uuid := gen_random_uuid(); v_ajeno uuid := gen_random_uuid();
  v_rival uuid := gen_random_uuid();
  v_c uuid; v_cb uuid; v_m uuid := gen_random_uuid(); v_err text; v_r jsonb;
begin
  -- ── Caso 1 ────────────────────────────────────────────────────
  if exists (select 1 from pg_proc where proname = 'guardar_nomina_final'
              and pronamespace = 'public'::regnamespace and prosrc ~* 'plata') then
    raise exception 'CASO 1 FALLA: guardar_nomina_final todavía dice «plata»';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c215-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_admin, v_j, v_ajeno, v_rival]) u;
  insert into public.profiles (id, username)
  select u, v_marca || i from unnest(array[v_admin, v_j, v_ajeno, v_rival]) with ordinality as t(u, i)
    on conflict (id) do update set username = excluded.username;
  insert into public.clubs (nombre, slug, created_by) values ('A 215', 'a-215-' || v_marca, v_admin) returning id into v_c;
  insert into public.clubs (nombre, slug, created_by) values ('B 215', 'b-215-' || v_marca, v_rival) returning id into v_cb;
  perform public.fijar_plan_club(v_c, 'premium', now() + interval '30 days');
  insert into public.club_members (club_id, user_id, rol) values (v_c, v_admin, 'admin'), (v_c, v_j, 'jugador'), (v_cb, v_rival, 'admin');
  insert into public.matches (id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
      hora, duracion_min, cupos_totales, cupos_disponibles, estado, club_local_id, club_visitante_id,
      cupos_por_club, metodo_inscripcion, ubicacion_aproximada)
  values (v_m, v_admin, 'A vs B 215', 'Providencia', 'Región Metropolitana de Santiago', 'Cancha', -33.42, -70.61,
      now() + interval '2 days', 90, 14, 14, 'abierto', v_c, v_cb, 7, 'orden_llegada', true);
  update public.matches set hora = now() - interval '3 hours' where id = v_m;

  -- ── Caso 2: el mensaje nuevo ──────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_admin, 'role', 'authenticated')::text);
  v_err := null;
  begin
    perform public.guardar_nomina_final(v_m, v_c, jsonb_build_array(jsonb_build_object('user_id', v_j)), false,
      jsonb_build_object('pagador_id', v_ajeno, 'monto_por_persona', 4000));
  exception when check_violation then v_err := sqlerrm; end;

  -- ── Caso 3: lo demás sigue igual ──────────────────────────────
  v_r := public.guardar_nomina_final(v_m, v_c, jsonb_build_array(
    jsonb_build_object('user_id', v_j, 'asistio', true, 'goles', 2, 'pago', 'debe')), false,
    jsonb_build_object('pagador_id', v_admin, 'monto_por_persona', 4000));
  execute 'reset role';

  if v_err is distinct from 'Quien pagó por todos tiene que ser del club' then
    raise exception 'CASO 2 FALLA: (%)', coalesce(v_err, 'no rechazó');
  end if;
  if (v_r ->> 'ok')::boolean is not true
     or (select pago from public.club_nomina_jugadores where match_id = v_m and user_id = v_j) is distinct from 'debe' then
    raise exception 'CASO 3 FALLA: guardar con pagador válido (%)', v_r;
  end if;

  raise notice '215: 3/3 casos OK';
end;
$$;

rollback;
