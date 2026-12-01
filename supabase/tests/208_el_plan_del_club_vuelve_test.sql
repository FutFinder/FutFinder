-- =============================================================
-- FutFinder — pruebas de la migración 208
--
-- Qué cubre:
--   1. `clubs.plan` existe, nace 'gratis' y rechaza un valor desconocido;
--      `premium_hasta` nace vacío y `verificado` nace apagado.
--   2. Club gratis: 2 administradores sí, el 3.º no (por INSERT y por
--      ascenso); 2 capitanes sí, el 3.º no; 15 integrantes sí, el 16.º no.
--      Los mensajes dicen el tope y cuánto da Premium.
--   3. `fijar_plan_club` a premium: `verificado` se enciende y
--      `premium_hasta` queda guardado; caben 26 integrantes (el 27.º no),
--      5 administradores (el 6.º no) y 5 capitanes (el 6.º no).
--   4. De vuelta a gratis: `verificado` se apaga, `premium_hasta` se
--      borra, NADIE sale del club (siguen los 26) pero no entra nadie más
--      ni se asciende a nadie; bajar a un administrador sí se puede.
--   5. `verificado` no se puede encender a mano ni siquiera como
--      `postgres`: lo manda el plan.
--   6. `fijar_plan_club` valida: plan desconocido, Premium sin fecha y
--      club inexistente.
--   7. COMO `authenticated` (administrador del club): lee `plan`, pero no
--      puede escribir `plan`, `premium_hasta` ni `verificado`, ni crear un
--      club Premium, ni ejecutar `fijar_plan_club`. `anon` tampoco la
--      ejecuta.
--
-- Cómo correr: por el MCP de Supabase o en SQL Editor, completo. Termina
-- en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  v_marca text := 'c208' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_u uuid[];
  v_club uuid;
  v_n int; v_err text; v_bool boolean; v_ts timestamptz;
  v_hasta timestamptz := now() + interval '30 days';
begin
  -- ── Caso 1: columnas y valores de nacimiento ──────────────────
  select array_agg(gen_random_uuid()) into v_u from generate_series(1, 27);

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'c208-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(v_u) u;
  insert into public.profiles (id, username)
  select u, v_marca || i from unnest(v_u) with ordinality as t(u, i)
    on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by)
  values ('Club 208', 'club-208-' || v_marca, v_u[1]) returning id into v_club;

  select count(*) into v_n from public.clubs
   where id = v_club and plan = 'gratis' and premium_hasta is null and verificado = false;
  if v_n <> 1 then
    raise exception 'CASO 1 FALLA: el club no nace gratis, sin fecha y sin sello';
  end if;

  v_err := null;
  begin
    update public.clubs set plan = 'oro' where id = v_club;
  exception when check_violation then v_err := sqlerrm;
  end;
  if v_err is null then
    raise exception 'CASO 1 FALLA: plan acepta un valor desconocido';
  end if;

  -- ── Caso 2: topes del plan gratis ─────────────────────────────
  insert into public.club_members (club_id, user_id, rol) values
    (v_club, v_u[1], 'admin'), (v_club, v_u[2], 'admin');
  v_err := null;
  begin
    insert into public.club_members (club_id, user_id, rol) values (v_club, v_u[3], 'admin');
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 2 administradores (con Premium, hasta 5)' then
    raise exception 'CASO 2 FALLA: el 3.er administrador gratis (%)', coalesce(v_err, 'entró');
  end if;

  insert into public.club_members (club_id, user_id, rol) values
    (v_club, v_u[3], 'capitan'), (v_club, v_u[4], 'capitan');
  v_err := null;
  begin
    insert into public.club_members (club_id, user_id, rol) values (v_club, v_u[5], 'capitan');
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 2 capitanes (con Premium, hasta 5)' then
    raise exception 'CASO 2 FALLA: el 3.er capitán gratis (%)', coalesce(v_err, 'entró');
  end if;

  -- Del 5 al 15 entran como jugadores: 15 en total.
  insert into public.club_members (club_id, user_id, rol)
  select v_club, v_u[i], 'jugador' from generate_series(5, 15) i;

  v_err := null;
  begin
    update public.club_members set rol = 'admin' where club_id = v_club and user_id = v_u[5];
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err not like '%límite de 2 administradores%' or v_err is null then
    raise exception 'CASO 2 FALLA: ascender al 3.er administrador gratis (%)', coalesce(v_err, 'pasó');
  end if;
  v_err := null;
  begin
    update public.club_members set rol = 'capitan' where club_id = v_club and user_id = v_u[5];
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err not like '%límite de 2 capitanes%' or v_err is null then
    raise exception 'CASO 2 FALLA: ascender al 3.er capitán gratis (%)', coalesce(v_err, 'pasó');
  end if;

  v_err := null;
  begin
    insert into public.club_members (club_id, user_id, rol) values (v_club, v_u[16], 'jugador');
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 15 integrantes (con Premium, hasta 26)' then
    raise exception 'CASO 2 FALLA: el integrante 16 gratis (%)', coalesce(v_err, 'entró');
  end if;

  -- ── Caso 3: Premium ───────────────────────────────────────────
  perform public.fijar_plan_club(v_club, 'premium', v_hasta);
  select verificado, premium_hasta into v_bool, v_ts from public.clubs where id = v_club;
  if v_bool is distinct from true or v_ts is distinct from v_hasta then
    raise exception 'CASO 3 FALLA: Premium no encendió el sello o no guardó la fecha (%, %)', v_bool, v_ts;
  end if;

  insert into public.club_members (club_id, user_id, rol)
  select v_club, v_u[i], 'jugador' from generate_series(16, 26) i;
  v_err := null;
  begin
    insert into public.club_members (club_id, user_id, rol) values (v_club, v_u[27], 'jugador');
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 26 integrantes' then
    raise exception 'CASO 3 FALLA: el integrante 27 Premium (%)', coalesce(v_err, 'entró');
  end if;

  update public.club_members set rol = 'admin'
   where club_id = v_club and user_id = any (array[v_u[5], v_u[6], v_u[7]]);
  v_err := null;
  begin
    update public.club_members set rol = 'admin' where club_id = v_club and user_id = v_u[8];
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 5 administradores' then
    raise exception 'CASO 3 FALLA: el 6.º administrador Premium (%)', coalesce(v_err, 'pasó');
  end if;

  update public.club_members set rol = 'capitan'
   where club_id = v_club and user_id = any (array[v_u[9], v_u[10], v_u[11]]);
  v_err := null;
  begin
    update public.club_members set rol = 'capitan' where club_id = v_club and user_id = v_u[12];
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err is distinct from 'El club alcanzó el límite de 5 capitanes' then
    raise exception 'CASO 3 FALLA: el 6.º capitán Premium (%)', coalesce(v_err, 'pasó');
  end if;

  select count(*) into v_n from public.club_members where club_id = v_club;
  if v_n <> 26 then
    raise exception 'CASO 3 FALLA: el club Premium tiene % integrantes, se esperaban 26', v_n;
  end if;

  -- ── Caso 4: vuelta a gratis ───────────────────────────────────
  perform public.fijar_plan_club(v_club, 'gratis');
  select verificado, premium_hasta into v_bool, v_ts from public.clubs where id = v_club;
  if v_bool is distinct from false or v_ts is not null then
    raise exception 'CASO 4 FALLA: gratis no apagó el sello o no borró la fecha (%, %)', v_bool, v_ts;
  end if;
  select count(*) into v_n from public.club_members where club_id = v_club;
  if v_n <> 26 then
    raise exception 'CASO 4 FALLA: bajar de plan sacó gente (quedan %)', v_n;
  end if;
  v_err := null;
  begin
    insert into public.club_members (club_id, user_id, rol) values (v_club, v_u[27], 'jugador');
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err not like '%límite de 15 integrantes%' or v_err is null then
    raise exception 'CASO 4 FALLA: entró alguien a un club gratis sobre el tope (%)', coalesce(v_err, 'entró');
  end if;
  v_err := null;
  begin
    update public.club_members set rol = 'capitan' where club_id = v_club and user_id = v_u[13];
  exception when raise_exception then v_err := sqlerrm;
  end;
  if v_err not like '%límite de 2 capitanes%' or v_err is null then
    raise exception 'CASO 4 FALLA: se ascendió a capitán sobre el tope gratis (%)', coalesce(v_err, 'pasó');
  end if;
  -- Bajar a un administrador a jugador sí se puede.
  update public.club_members set rol = 'jugador' where club_id = v_club and user_id = v_u[7];
  select count(*) into v_n from public.club_members where club_id = v_club and rol = 'admin';
  if v_n <> 4 then
    raise exception 'CASO 4 FALLA: no se pudo bajar a un administrador (quedan %)', v_n;
  end if;

  -- ── Caso 5: el sello no se pone a mano ────────────────────────
  update public.clubs set verificado = true where id = v_club;
  select verificado into v_bool from public.clubs where id = v_club;
  if v_bool then
    raise exception 'CASO 5 FALLA: se encendió verificado en un club gratis';
  end if;

  -- ── Caso 6: validaciones de fijar_plan_club ───────────────────
  v_err := null;
  begin perform public.fijar_plan_club(v_club, 'oro');
  exception when check_violation then v_err := sqlerrm; end;
  if v_err is null then raise exception 'CASO 6 FALLA: aceptó un plan desconocido'; end if;
  v_err := null;
  begin perform public.fijar_plan_club(v_club, 'premium', null);
  exception when check_violation then v_err := sqlerrm; end;
  if v_err is null then raise exception 'CASO 6 FALLA: aceptó un Premium sin fecha'; end if;
  v_err := null;
  begin perform public.fijar_plan_club(gen_random_uuid(), 'gratis');
  exception when raise_exception then v_err := sqlerrm; end;
  if v_err is distinct from 'Club no encontrado' then
    raise exception 'CASO 6 FALLA: club inexistente (%)', coalesce(v_err, 'pasó');
  end if;

  -- ── Caso 7: lo que puede y no puede el cliente ────────────────
  if has_function_privilege('authenticated', 'public.fijar_plan_club(uuid, text, timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.fijar_plan_club(uuid, text, timestamptz)', 'execute') then
    raise exception 'CASO 7 FALLA: el cliente puede ejecutar fijar_plan_club';
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_u[1], 'role', 'authenticated')::text, true);
  set local role authenticated;

  select plan into v_err from public.clubs where id = v_club;
  if v_err is distinct from 'gratis' then
    reset role;
    raise exception 'CASO 7 FALLA: el administrador no lee el plan (%)', v_err;
  end if;

  v_err := null;
  begin update public.clubs set plan = 'premium' where id = v_club;
  exception when insufficient_privilege then v_err := 'denegado'; end;
  if v_err is null then reset role; raise exception 'CASO 7 FALLA: el administrador se subió a Premium'; end if;

  v_err := null;
  begin update public.clubs set premium_hasta = now() + interval '1 year' where id = v_club;
  exception when insufficient_privilege then v_err := 'denegado'; end;
  if v_err is null then reset role; raise exception 'CASO 7 FALLA: el administrador se alargó el Premium'; end if;

  v_err := null;
  begin update public.clubs set verificado = true where id = v_club;
  exception when insufficient_privilege then v_err := 'denegado'; end;
  if v_err is null then reset role; raise exception 'CASO 7 FALLA: el administrador escribió verificado'; end if;

  v_err := null;
  begin
    insert into public.clubs (nombre, slug, created_by, plan)
    values ('Club 208 b', 'club-208-b-' || v_marca, v_u[27], 'premium');
  exception when insufficient_privilege then v_err := 'denegado'; end;
  if v_err is null then reset role; raise exception 'CASO 7 FALLA: se creó un club ya Premium'; end if;

  v_err := null;
  begin perform public.fijar_plan_club(v_club, 'premium', now() + interval '1 year');
  exception when insufficient_privilege then v_err := 'denegado'; end;
  if v_err is null then reset role; raise exception 'CASO 7 FALLA: el administrador ejecutó fijar_plan_club'; end if;

  reset role;

  select plan into v_err from public.clubs where id = v_club;
  if v_err is distinct from 'gratis' then
    raise exception 'CASO 7 FALLA: el plan cambió desde el cliente (%)', v_err;
  end if;

  raise notice '208: 7/7 casos OK';
end;
$$;

rollback;
