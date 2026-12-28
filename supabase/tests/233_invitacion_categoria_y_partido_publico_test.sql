-- =============================================================
-- FutFinder — pruebas de las migraciones 232, 233 y 234.
--
--   A  232 · Categoría: `matches.categoria` y `clubs.categoria` aceptan
--      masculino/mixto/femenino o NULL y rechazan otra cosa;
--      `publicar_partido_con_asientos` la guarda; `authenticated` puede
--      escribirla (privilegios por columna) al editar su club.
--   B  233 · Enlace del club: sólo quien puede invitar lo obtiene; es el
--      mismo hasta regenerarlo; regenerar corta el anterior; un jugador sin
--      permiso no lo obtiene.
--   C  233 · `club_por_enlace`: anon y authenticated ven lo público del club
--      con un token válido, NULL con uno inválido.
--   D  233 · Unirse: entra como 'jugador'; repetir no duplica; borra su
--      solicitud pendiente; el tope de 3 clubes lo hace cumplir el
--      disparador; un token viejo no sirve; anon no puede.
--   E  234 · `partido_publico`: anon ve el partido normal con el @usuario
--      del organizador; un partido de clubes devuelve NULL.
--   F  Permisos y forma de las funciones.
--
-- Corre como `authenticated`/`anon` con `pg_temp.como`. Termina con
-- `rollback`: un ensayo que llega al final dice '233: N/N casos OK'.
-- =============================================================

begin;

create temp table r233 (caso text, ok boolean, detalle text);
grant all on r233 to authenticated, anon;

create or replace function pg_temp.como(p_uid uuid, p_sql text, p_rol text default 'authenticated')
returns json language plpgsql as $$
declare v json;
begin
  if p_uid is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_rol, 'aal', 'aal1')::text, true);
  else
    perform set_config('request.jwt.claims', json_build_object('role', p_rol)::text, true);
  end if;
  execute format('set local role %I', p_rol);
  begin
    execute p_sql into v; execute 'reset role';
  exception when others then
    execute 'reset role';
    v := json_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u_admin uuid := gen_random_uuid(); u_jug uuid := gen_random_uuid();
  u_nuevo uuid := gen_random_uuid(); u_lleno uuid := gen_random_uuid();
  v_club uuid; v_c1 uuid; v_c2 uuid; v_c3 uuid; v_otro uuid;
  v_tok text; v_tok2 text; v_j json; v_n int; v_match uuid; v_mclub uuid;
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r233-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}',
         -- Con su usuario, como el registro por correo: desde la 236 ya no sale del correo.
         jsonb_build_object('username', 'r233' || substr(replace(u::text, '-', ''), 1, 10)), '', '', '', ''
    from unnest(array[u_admin, u_jug, u_nuevo, u_lleno]) u;
  insert into public.profiles (id, username)
  select u, 'r233' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_admin, u_jug, u_nuevo, u_lleno]) u
  on conflict (id) do nothing;
  -- Desde la 250, unirse pide el alta terminada.
  update public.profiles set onboarding_completed = true where id in (u_nuevo, u_lleno);

  insert into public.clubs (nombre, slug, created_by)
  values ('r233 club ' || left(u_admin::text, 8), 'r233-club-' || left(u_admin::text, 8), u_admin)
  returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_admin, 'admin')
  on conflict do nothing;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_jug, 'jugador');

  -- ════════════════ A. Categoría (232) ════════════════
  begin
    update public.clubs set categoria = 'otra' where id = v_club;
    insert into r233 values ('A1 una categoría inválida se rechaza', false, 'pasó');
  exception when check_violation then
    insert into r233 values ('A1 una categoría inválida se rechaza', true, '');
  end;
  v_j := pg_temp.como(u_admin, format($q$with x as (
           update public.clubs set categoria = 'femenino' where id = %L returning 1)
         select json_build_object('n', count(*)) from x$q$, v_club));
  insert into r233 values ('A2 el admin escribe la categoría de su club',
    (v_j->>'n')::int = 1 and (select categoria from public.clubs where id = v_club) = 'femenino', v_j::text);

  v_j := pg_temp.como(u_admin, $q$select public.publicar_partido_con_asientos(jsonb_build_object(
           'titulo', 'r233 partido', 'region', 'Metropolitana', 'comuna', 'Ñuñoa', 'cancha_nombre', 'Cancha r233',
           'latitud', -33.45, 'longitud', -70.60, 'hora', (now() + interval '3 days')::text,
           'jugadores_total', 10, 'modalidad', 'futbol5', 'categoria', 'mixto'), '[]'::jsonb)::json$q$);
  v_match := (v_j->'match'->>'id')::uuid;
  insert into r233 values ('A3 publicar guarda la categoría',
    (select categoria from public.matches where id = v_match) = 'mixto', v_j::text);
  v_j := pg_temp.como(u_admin, $q$select public.publicar_partido_con_asientos(jsonb_build_object(
           'titulo', 'r233 sin cat', 'region', 'Metropolitana', 'comuna', 'Ñuñoa', 'cancha_nombre', 'Cancha r233',
           'latitud', -33.45, 'longitud', -70.60, 'hora', (now() + interval '4 days')::text,
           'jugadores_total', 10, 'modalidad', 'futbol5'), '[]'::jsonb)::json$q$);
  insert into r233 values ('A4 sin categoría se publica igual (NULL = sin definir)',
    v_j->'match'->>'id' is not null and v_j->'match'->>'categoria' is null, v_j::text);

  -- ════════════════ B. Enlace (233) ════════════════
  v_j := pg_temp.como(u_admin, format('select to_json(public.enlace_de_invitacion_club(%L))', v_club));
  v_tok := v_j #>> '{}';
  insert into r233 values ('B1 el admin obtiene un enlace de 32 caracteres', length(v_tok) = 32, v_j::text);
  v_j := pg_temp.como(u_admin, format('select to_json(public.enlace_de_invitacion_club(%L))', v_club));
  insert into r233 values ('B2 pedirlo de nuevo devuelve el mismo', v_j #>> '{}' = v_tok, v_j::text);
  v_j := pg_temp.como(u_jug, format('select to_json(public.enlace_de_invitacion_club(%L))', v_club));
  insert into r233 values ('B3 un jugador sin permiso no lo obtiene', v_j->>'error' = '42501', v_j::text);
  v_j := pg_temp.como(u_admin, format('select to_json(public.enlace_de_invitacion_club(%L, true))', v_club));
  v_tok2 := v_j #>> '{}';
  insert into r233 values ('B4 regenerar da otro', length(v_tok2) = 32 and v_tok2 <> v_tok, v_j::text);

  -- ════════════════ C. Lo público del club (233) ════════════════
  v_j := pg_temp.como(null, format('select public.club_por_enlace(%L)::json', v_tok2), 'anon');
  insert into r233 values ('C1 anon ve el club con un token válido',
    v_j->>'id' = v_club::text and v_j->>'categoria' = 'femenino' and (v_j->>'integrantes')::int = 2, v_j::text);
  v_j := pg_temp.como(null, format('select public.club_por_enlace(%L)::json', v_tok), 'anon');
  insert into r233 values ('C2 el token regenerado ya no muestra nada', v_j is null or v_j::text = 'null', coalesce(v_j::text, 'null'));
  v_j := pg_temp.como(u_jug, format('select public.club_por_enlace(%L)::json', v_tok2));
  insert into r233 values ('C3 un integrante ve ya_soy_integrante', (v_j->>'ya_soy_integrante')::boolean, v_j::text);

  -- ════════════════ D. Unirse (233) ════════════════
  insert into public.club_join_requests (club_id, user_id, status, tipo) values (v_club, u_nuevo, 'pending', 'solicitud');
  v_j := pg_temp.como(u_nuevo, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok));
  insert into r233 values ('D1 con el token viejo no entra',
    (v_j->>'ok')::boolean is false and not exists (select 1 from public.club_members where club_id = v_club and user_id = u_nuevo), v_j::text);
  v_j := pg_temp.como(u_nuevo, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok2));
  insert into r233 values ('D2 con el vigente entra como jugador',
    (v_j->>'ok')::boolean and (select rol from public.club_members where club_id = v_club and user_id = u_nuevo) = 'jugador', v_j::text);
  insert into r233 values ('D3 su solicitud pendiente se borró',
    not exists (select 1 from public.club_join_requests where club_id = v_club and user_id = u_nuevo and status = 'pending'), '');
  v_j := pg_temp.como(u_nuevo, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok2));
  select count(*) into v_n from public.club_members where club_id = v_club and user_id = u_nuevo;
  insert into r233 values ('D4 repetir no duplica', (v_j->>'ya_era')::boolean and v_n = 1, v_j::text);

  -- Tope de 3 clubes: u_lleno ya está en tres.
  insert into public.clubs (nombre, slug, created_by) values ('r233 a ' || left(u_lleno::text, 8), 'r233-a-' || left(u_lleno::text, 8), u_lleno) returning id into v_c1;
  insert into public.clubs (nombre, slug, created_by) values ('r233 b ' || left(u_lleno::text, 8), 'r233-b-' || left(u_lleno::text, 8), u_lleno) returning id into v_c2;
  insert into public.clubs (nombre, slug, created_by) values ('r233 c ' || left(u_lleno::text, 8), 'r233-c-' || left(u_lleno::text, 8), u_lleno) returning id into v_c3;
  insert into public.club_members (club_id, user_id, rol)
  select c, u_lleno, 'admin' from unnest(array[v_c1, v_c2, v_c3]) c on conflict do nothing;
  v_j := pg_temp.como(u_lleno, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok2));
  insert into r233 values ('D5 el tope de 3 clubes lo frena (mensaje del disparador)',
    v_j->>'error' is not null and v_j->>'msg' ilike '%máximo%'
      and not exists (select 1 from public.club_members where club_id = v_club and user_id = u_lleno), v_j::text);
  v_j := pg_temp.como(null, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok2), 'anon');
  insert into r233 values ('D6 anon no puede unirse', v_j->>'error' = '42501', v_j::text);

  -- ════════════════ E. Partido público (234) ════════════════
  v_j := pg_temp.como(null, format('select public.partido_publico(%L)::json', v_match), 'anon');
  insert into r233 values ('E1 anon ve el partido normal con su organizador',
    v_j->>'id' = v_match::text and v_j->>'organizador' like 'r233%' and v_j->>'categoria' = 'mixto', v_j::text);
  insert into public.clubs (nombre, slug, created_by) values ('r233 rival ' || left(u_jug::text, 8), 'r233-rival-' || left(u_jug::text, 8), u_jug) returning id into v_otro;
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud,
      hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion, club_local_id, club_visitante_id)
  values (u_admin, 'r233 de clubes', 'Santiago', 'Cancha', -33.45, -70.66,
      now() + interval '2 days', 14, 14, 'abierto', 60, 'inmediata', v_club, v_otro)
  returning id into v_mclub;
  v_j := pg_temp.como(null, format('select public.partido_publico(%L)::json', v_mclub), 'anon');
  insert into r233 values ('E2 un partido de clubes no se muestra sin cuenta', v_j is null or v_j::text = 'null', coalesce(v_j::text, 'null'));

  -- ════════════════ F. Permisos ════════════════
  insert into r233 values ('F1 enlace_de_invitacion_club: authenticated sí, anon no',
    has_function_privilege('authenticated', 'public.enlace_de_invitacion_club(uuid, boolean)', 'execute')
      and not has_function_privilege('anon', 'public.enlace_de_invitacion_club(uuid, boolean)', 'execute'), '');
  insert into r233 values ('F2 club_por_enlace y partido_publico: anon sí',
    has_function_privilege('anon', 'public.club_por_enlace(text)', 'execute')
      and has_function_privilege('anon', 'public.partido_publico(uuid)', 'execute'), '');
  insert into r233 values ('F3 el ayudante del token no es una puerta',
    not has_function_privilege('authenticated', 'public._club_token_nuevo()', 'execute')
      and not has_function_privilege('anon', 'public._club_token_nuevo()', 'execute'), '');
  insert into r233 values ('F4 la tabla de enlaces no se lee directo',
    not has_table_privilege('authenticated', 'public.club_enlaces', 'select')
      and not has_table_privilege('anon', 'public.club_enlaces', 'select'), '');
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r233 where ok is not true;
  select count(*) into v_total from r233;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 233:\n%', v_n, v_total, v_mal;
  end if;
  raise notice '233: %/% casos OK', v_total, v_total;
end $$;

rollback;
