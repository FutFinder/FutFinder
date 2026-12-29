-- =============================================================
-- FutFinder — pruebas de la migración 212
--
-- Qué cubre (lo de cliente corre COMO `authenticated`, con RLS):
--   1. Privilegios: anon nada; authenticated sin UPDATE y sin poder
--      escribir `id` ni `created_at`.
--   2. Un admin de un club Premium agrega un trofeo; lo ve un integrante y
--      también alguien de otro club.
--   3. No agregan: un jugador, un admin con `created_by` ajeno, un admin
--      de un club gratis.
--   4. Validaciones: foto en la carpeta de OTRO club, título vacío o de
--      más de 60.
--   5. Borrar: un jugador no borra nada; el admin sí.
--   6. Tope de 60 por club.
--   7. Sin Premium nadie ve los trofeos, pero no se borran.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c212' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_adminA uuid := gen_random_uuid(); v_j1 uuid := gen_random_uuid();
  v_adminB uuid := gen_random_uuid(); v_otro uuid := gen_random_uuid();
  v_cA uuid; v_cB uuid; v_t uuid; v_n int; v_err text;
  v_base text := 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/club-gallery/';
begin
  -- ── Caso 1 ────────────────────────────────────────────────────
  if has_table_privilege('anon', 'public.club_trofeos', 'select')
     or has_table_privilege('authenticated', 'public.club_trofeos', 'update')
     or has_column_privilege('authenticated', 'public.club_trofeos', 'id', 'insert')
     or has_column_privilege('authenticated', 'public.club_trofeos', 'created_at', 'insert')
     or not has_column_privilege('authenticated', 'public.club_trofeos', 'titulo', 'insert') then
    raise exception 'CASO 1 FALLA: privilegios de club_trofeos';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c212-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_adminA, v_j1, v_adminB, v_otro]) u;
  insert into public.profiles (id, username)
  select u, v_marca || i from unnest(array[v_adminA, v_j1, v_adminB, v_otro]) with ordinality as t(u, i)
    on conflict (id) do update set username = excluded.username;
  insert into public.clubs (nombre, slug, created_by) values ('A 212', 'a-212-' || v_marca, v_adminA) returning id into v_cA;
  insert into public.clubs (nombre, slug, created_by) values ('B 212', 'b-212-' || v_marca, v_adminB) returning id into v_cB;
  perform public.fijar_plan_club(v_cA, 'premium', now() + interval '30 days');
  insert into public.club_members (club_id, user_id, rol) values
    (v_cA, v_adminA, 'admin'), (v_cA, v_j1, 'jugador'), (v_cB, v_adminB, 'admin');

  -- ── Caso 2: el admin agrega; ven el integrante y alguien de afuera ─
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  insert into public.club_trofeos (club_id, foto_url, titulo, descripcion, fecha)
  values (v_cA, v_base || v_cA || '/trofeos/1.jpg', 'Copa Ñuñoa 2026', 'Campeones invictos', '2026-11-30')
  returning id into v_t;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  select count(*) into v_n from public.club_trofeos where club_id = v_cA;
  if v_n <> 1 then execute 'reset role'; raise exception 'CASO 2 FALLA: el integrante ve % trofeos', v_n; end if;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
  select count(*) into v_n from public.club_trofeos where club_id = v_cA;
  execute 'reset role';
  if v_n <> 1 then raise exception 'CASO 2 FALLA: alguien de afuera ve % trofeos', v_n; end if;
  if (select created_by from public.club_trofeos where id = v_t) is distinct from v_adminA then
    raise exception 'CASO 2 FALLA: created_by no quedó con quien subió';
  end if;

  -- ── Caso 3: quién no agrega ───────────────────────────────────
  v_n := 0;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cA || '/trofeos/2.jpg', 'X');
  exception when insufficient_privilege then v_n := v_n + 1; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  begin insert into public.club_trofeos (club_id, foto_url, titulo, created_by) values (v_cA, v_base || v_cA || '/trofeos/3.jpg', 'X', v_j1);
  exception when insufficient_privilege then v_n := v_n + 1; end;
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminB, 'role', 'authenticated')::text);
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cB, v_base || v_cB || '/trofeos/4.jpg', 'X');
  exception when insufficient_privilege then v_n := v_n + 1; end;
  execute 'reset role';
  if v_n <> 3 then raise exception 'CASO 3 FALLA: sólo % de 3 altas se rechazaron', v_n; end if;

  -- ── Caso 4: validaciones ──────────────────────────────────────
  v_n := 0;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cB || '/trofeos/5.jpg', 'X');
  exception when check_violation then v_n := v_n + 1; end;
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cA || '/trofeos/6.jpg', '   ');
  exception when check_violation then v_n := v_n + 1; end;
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cA || '/trofeos/7.jpg', repeat('a', 61));
  exception when check_violation then v_n := v_n + 1; end;
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cA || '/8.jpg', 'Fuera de trofeos');
  exception when check_violation then v_n := v_n + 1; end;
  execute 'reset role';
  if v_n <> 4 then raise exception 'CASO 4 FALLA: sólo % de 4 validaciones', v_n; end if;

  -- ── Caso 5: borrar ────────────────────────────────────────────
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_j1, 'role', 'authenticated')::text);
  delete from public.club_trofeos where id = v_t;
  execute 'reset role';
  if not exists (select 1 from public.club_trofeos where id = v_t) then
    raise exception 'CASO 5 FALLA: un jugador borró un trofeo';
  end if;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  delete from public.club_trofeos where id = v_t;
  execute 'reset role';
  if exists (select 1 from public.club_trofeos where id = v_t) then
    raise exception 'CASO 5 FALLA: el admin no pudo borrar';
  end if;

  -- ── Caso 6: tope de 60 ────────────────────────────────────────
  insert into public.club_trofeos (club_id, foto_url, titulo, created_by)
  select v_cA, v_base || v_cA || '/trofeos/t' || i || '.jpg', 'Trofeo ' || i, v_adminA from generate_series(1, 60) i;
  v_err := null;
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  begin insert into public.club_trofeos (club_id, foto_url, titulo) values (v_cA, v_base || v_cA || '/trofeos/61.jpg', 'El 61');
  exception when check_violation then v_err := sqlerrm; end;
  execute 'reset role';
  if v_err is distinct from 'La galería llegó al máximo de 60 trofeos' then
    raise exception 'CASO 6 FALLA: (%)', coalesce(v_err, 'entró el 61');
  end if;

  -- ── Caso 7: sin Premium se ocultan, no se borran ──────────────
  perform public.fijar_plan_club(v_cA, 'gratis');
  execute 'set local role authenticated';
  execute format('set local request.jwt.claims to %L', json_build_object('sub', v_adminA, 'role', 'authenticated')::text);
  select count(*) into v_n from public.club_trofeos where club_id = v_cA;
  execute 'reset role';
  if v_n <> 0 then raise exception 'CASO 7 FALLA: un club gratis muestra % trofeos', v_n; end if;
  select count(*) into v_n from public.club_trofeos where club_id = v_cA;
  if v_n <> 60 then raise exception 'CASO 7 FALLA: bajar de plan borró trofeos (quedan %)', v_n; end if;

  raise notice '212: 7/7 casos OK';
end;
$$;

rollback;
