-- =============================================================
-- FutFinder — pruebas de la migración 213
--
-- Un club Premium de 20: 4 administradores (a1..a4), 3 capitanes (c1..c3)
-- y 13 jugadores (j1..j13), entrados en ese orden. Activos en un partido
-- reciente: a1, a2, c1, j1..j8. j13 (inactivo) lo marca un admin para
-- quedarse.
--
-- Lo esperado al volver a gratis (15, 2 admins, 2 capitanes):
--   · quedan admins a1, a2; capitanes c1 y c2 (c2 por antigüedad);
--   · de los demás quedan 11: j13 (marcado), j1..j8 (activos), a3 y a4
--     (bajan a jugador, por antigüedad);
--   · en pausa: c3, j9, j10, j11, j12.
--
-- Qué cubre:
--   1. Privilegios: el cliente no escribe `congelado` ni `protegido` ni
--      ejecuta los ayudantes; sí `estado_premium_club` y
--      `proteger_integrante`.
--   2. Un jugador no puede marcar a quién mantener; un admin sí.
--   3. Al vencer: aviso a los 4 admins, una sola vez, con cuántos quedarían
--      en pausa; el plan lo ve el admin y no el jugador.
--   4. Gracia cumplida: el club pasa a gratis y queda exactamente lo
--      esperado; los pausados reciben su aviso.
--   5. Un pausado no escribe en el chat del club ni se inscribe; uno activo
--      sí escribe.
--   6. Los pausados no ocupan cupo: con 15 activos no entra nadie más.
--   7. Si alguien se va, vuelve el pausado que corresponde y se le avisa.
--   8. Renovar devuelve a todos.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c213' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_nombres text[] := array['a1','a2','a3','a4','c1','c2','c3','j1','j2','j3','j4','j5','j6','j7','j8','j9','j10','j11','j12','j13'];
  v_roles text[] := array['admin','admin','admin','admin','capitan','capitan','capitan',
                          'jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador','jugador'];
  v_u uuid[]; v_nuevo uuid := gen_random_uuid(); v_rival uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid; v_cC uuid := gen_random_uuid(); v_m uuid := gen_random_uuid();
  v_n int; v_txt text; v_j jsonb; v_err text;
begin
  -- ── Caso 1: privilegios ───────────────────────────────────────
  if has_column_privilege('authenticated', 'public.club_members', 'congelado', 'update')
     or has_column_privilege('authenticated', 'public.club_members', 'protegido', 'update')
     or not exists (select 1 from pg_trigger t join pg_proc f on f.oid = t.tgfoid
                     where t.tgname = 'trg_club_members_pausa_solo_servidor' and not f.prosecdef)
     or has_function_privilege('authenticated', 'public.aplicar_pausa_club(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.procesar_vencimientos_premium()', 'execute')
     or has_function_privilege('authenticated', 'public.plan_de_pausa_club(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.quitar_pausa(uuid, uuid, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.estado_premium_club(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.proteger_integrante(uuid, uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'public.estado_premium_club(uuid)', 'execute') then
    raise exception 'CASO 1 FALLA: privilegios de la 213';
  end if;
  if not exists (select 1 from cron.job where jobname = 'futfinder-vencer-premium') then
    raise exception 'CASO 1 FALLA: falta el cron futfinder-vencer-premium';
  end if;

  select array_agg(gen_random_uuid()) into v_u from generate_series(1, 20);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c213-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(v_u || array[v_nuevo, v_rival]) u;
  insert into public.profiles (id, username)
  select v_u[i], v_marca || '_' || v_nombres[i] from generate_series(1, 20) i
  on conflict (id) do update set username = excluded.username;
  insert into public.profiles (id, username) values (v_nuevo, v_marca || '_nuevo'), (v_rival, v_marca || '_rival')
  on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by) values ('A 213', 'a-213-' || v_marca, v_u[1]) returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 213', 'b-213-' || v_marca, v_rival) returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  insert into public.club_members (club_id, user_id, rol, joined_at)
  select v_cA, v_u[i], v_roles[i], now() - interval '100 days' + (i || ' hours')::interval from generate_series(1, 20) i;
  insert into public.club_members (club_id, user_id, rol) values (v_cB, v_rival, 'admin');

  -- Caso 1b: el fundador que estrena su club (la única alta directa que
  -- deja la RLS) no puede nacer en pausa ni marcado para quedarse.
  insert into public.clubs (id, nombre, slug, created_by)
  values (v_cC, 'C 213', 'c-213-' || v_marca, v_nuevo);
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_nuevo, 'role', 'authenticated')::text);
  insert into public.club_members (club_id, user_id, rol, congelado, protegido)
  values (v_cC, v_nuevo, 'admin', true, true);
  execute 'reset role';
  if (select congelado or protegido from public.club_members where club_id = v_cC and user_id = v_nuevo) then
    raise exception 'CASO 1 FALLA: el cliente creó una fila en pausa o marcada';
  end if;
  delete from public.club_members where club_id = v_cC;

  -- Un partido de hace 3 días: asistieron a1, a2, c1 y j1..j8.
  insert into public.matches (id, id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
      hora, duracion_min, cupos_totales, cupos_disponibles, estado,
      club_local_id, club_visitante_id, cupos_por_club, metodo_inscripcion, ubicacion_aproximada)
  values (v_m, v_u[1], 'A vs B 213', 'Providencia', 'Región Metropolitana de Santiago', 'Cancha', -33.42, -70.61,
      now() + interval '2 days', 90, 30, 30, 'abierto', v_cA, v_cB, 15, 'orden_llegada', true);
  update public.matches set hora = now() - interval '3 days' where id = v_m;
  insert into public.attendees (id_partido, id_jugador, estado, club_id, origen)
  select v_m, v_u[i], 'confirmado_gps', v_cA, 'orden_llegada' from unnest(array[1, 2, 5, 8, 9, 10, 11, 12, 13, 14, 15]) i
  on conflict (id_partido, id_jugador) do update set estado = excluded.estado, club_id = excluded.club_id;

  -- ── Caso 2: quién marca a quién mantener ──────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[8], 'role', 'authenticated')::text);
  v_err := null;
  begin perform public.proteger_integrante(v_cA, v_u[20], true);
  exception when insufficient_privilege then v_err := 'denegado'; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[1], 'role', 'authenticated')::text);
  perform public.proteger_integrante(v_cA, v_u[20], true);
  execute 'reset role';
  if v_err is null or not (select protegido from public.club_members where club_id = v_cA and user_id = v_u[20]) then
    raise exception 'CASO 2 FALLA: marcar a quién mantener (%)', v_err;
  end if;

  -- ── Caso 3: vence → aviso a los admins, una vez ───────────────
  perform public.fijar_plan_club(v_cA, 'premium', now() - interval '1 hour');
  perform public.procesar_vencimientos_premium();
  perform public.procesar_vencimientos_premium();
  select count(*), max(body) into v_n, v_txt from public.notifications
   where type = 'club_premium_vencido' and data ->> 'clubId' = v_cA::text;
  if v_n <> 4 or v_txt not like '%5 integrantes quedan en pausa%' then
    raise exception 'CASO 3 FALLA: avisos de vencimiento (% / %)', v_n, v_txt;
  end if;
  if (select plan from public.clubs where id = v_cA) <> 'premium' then
    raise exception 'CASO 3 FALLA: en gracia el club dejó de ser Premium';
  end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[1], 'role', 'authenticated')::text);
  v_j := public.estado_premium_club(v_cA);
  select string_agg(split_part(e ->> 'username', '_', 2), ',' order by e ->> 'username')
    into v_txt from jsonb_array_elements(v_j -> 'plan_de_pausa') e where e ->> 'accion' = 'pausa';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[9], 'role', 'authenticated')::text);
  v_j := public.estado_premium_club(v_cA);
  execute 'reset role';
  if v_txt is distinct from 'c3,j10,j11,j12,j9' then
    raise exception 'CASO 3 FALLA: el plan de pausa no es el esperado (%)', v_txt;
  end if;
  if (v_j ->> 'en_gracia')::boolean is not true or v_j -> 'plan_de_pausa' <> 'null'::jsonb then
    raise exception 'CASO 3 FALLA: el jugador ve el plan o no ve la gracia (%)', v_j;
  end if;

  -- ── Caso 4: gracia cumplida ───────────────────────────────────
  update public.clubs set premium_hasta = now() - interval '8 days' where id = v_cA;
  perform public.procesar_vencimientos_premium();
  if (select plan from public.clubs where id = v_cA) <> 'gratis' or (select verificado from public.clubs where id = v_cA) then
    raise exception 'CASO 4 FALLA: el club no volvió a gratis';
  end if;
  select string_agg(split_part(p.username, '_', 2), ',' order by p.username) into v_txt
    from public.club_members cm join public.profiles p on p.id = cm.user_id
   where cm.club_id = v_cA and cm.congelado;
  if v_txt is distinct from 'c3,j10,j11,j12,j9' then raise exception 'CASO 4 FALLA: pausados (%)', v_txt; end if;
  select string_agg(split_part(p.username, '_', 2) || ':' || cm.rol, ',' order by p.username) into v_txt
    from public.club_members cm join public.profiles p on p.id = cm.user_id
   where cm.club_id = v_cA and cm.rol <> 'jugador';
  if v_txt is distinct from 'a1:admin,a2:admin,c1:capitan,c2:capitan' then raise exception 'CASO 4 FALLA: roles (%)', v_txt; end if;
  select count(*) into v_n from public.club_members where club_id = v_cA and not congelado;
  if v_n <> 15 then raise exception 'CASO 4 FALLA: quedaron % activos', v_n; end if;
  select count(*) into v_n from public.club_members where club_id = v_cA and protegido;
  if v_n <> 0 then raise exception 'CASO 4 FALLA: quedaron marcas de mantener'; end if;
  select count(*) into v_n from public.notifications where type = 'club_pausa' and data ->> 'estado' = 'pausa' and data ->> 'clubId' = v_cA::text;
  if v_n <> 5 then raise exception 'CASO 4 FALLA: % avisos de pausa', v_n; end if;

  -- ── Caso 5: pausado no escribe ni se inscribe ─────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[16], 'role', 'authenticated')::text);
  v_err := null;
  begin insert into public.messages (sender_id, club_id, content) values (v_u[16], v_cA, 'hola');
  exception when check_violation then v_err := sqlerrm; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_u[8], 'role', 'authenticated')::text);
  insert into public.messages (sender_id, club_id, content) values (v_u[8], v_cA, 'hola, sigo activo');
  execute 'reset role';
  if v_err is null or v_err not like 'Estás en pausa en este club%' then raise exception 'CASO 5 FALLA: chat (%)', v_err; end if;
  v_err := null;
  begin
    update public.matches set hora = now() + interval '1 day' where id = v_m;
    insert into public.attendees (id_partido, id_jugador, estado, club_id, origen) values (v_m, v_u[17], 'inscrito', v_cA, 'orden_llegada');
  exception when check_violation then v_err := sqlerrm; end;
  if v_err is null or v_err not like 'Estás en pausa en este club%' then raise exception 'CASO 5 FALLA: inscripción (%)', v_err; end if;

  -- ── Caso 6: los pausados no ocupan cupo, pero 15 es 15 ────────
  v_err := null;
  begin insert into public.club_members (club_id, user_id, rol) values (v_cA, v_nuevo, 'jugador');
  exception when raise_exception then v_err := sqlerrm; end;
  if v_err is null or v_err not like '%límite de 15 integrantes%' then raise exception 'CASO 6 FALLA: (%)', coalesce(v_err, 'entró'); end if;

  -- ── Caso 7: alguien se va → vuelve el pausado más antiguo ─────
  delete from public.club_members where club_id = v_cA and user_id = v_u[8];
  if (select congelado from public.club_members where club_id = v_cA and user_id = v_u[7]) then
    raise exception 'CASO 7 FALLA: no volvió c3';
  end if;
  select count(*) into v_n from public.notifications where user_id = v_u[7] and type = 'club_pausa' and data ->> 'estado' = 'activo';
  if v_n <> 1 then raise exception 'CASO 7 FALLA: c3 no recibió el aviso de vuelta'; end if;
  select count(*) into v_n from public.club_members where club_id = v_cA and not congelado;
  if v_n <> 15 then raise exception 'CASO 7 FALLA: quedaron % activos', v_n; end if;

  -- ── Caso 8: renovar devuelve a todos ──────────────────────────
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  select count(*) into v_n from public.club_members where club_id = v_cA and congelado;
  if v_n <> 0 then raise exception 'CASO 8 FALLA: siguen % en pausa', v_n; end if;
  select count(*) into v_n from public.notifications where type = 'club_pausa' and data ->> 'estado' = 'activo' and data ->> 'clubId' = v_cA::text;
  if v_n <> 5 then raise exception 'CASO 8 FALLA: % avisos de vuelta (esperados 5: c3 + 4)', v_n; end if;
  if (select aviso_vencimiento_at from public.clubs where id = v_cA) is not null then
    raise exception 'CASO 8 FALLA: renovar no limpió el aviso de vencimiento';
  end if;

  raise notice '213: 8/8 casos OK';
end;
$$;

rollback;
