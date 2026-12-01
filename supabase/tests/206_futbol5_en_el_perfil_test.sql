-- =============================================================
-- FutFinder — pruebas de la migración 206 (el perfil admite Fútbol 5).
--
--   1. El jugador guarda 'futbol5' en su perfil, con el mismo update de la
--      app (`updateMyProfile`), como `authenticated`.
--   2. También combinaciones: 'futbol5_7' y 'futbol5_7_11'.
--   3. Los valores de antes siguen valiendo: 'futbol7', 'futbol11', 'ambos'
--      y nulo.
--   4. Lo que no es modalidad se rechaza ('futbol9', 'futbol7_5').
--   5. El `check` del perfil acepta exactamente los mismos valores que el
--      del club (`clubs_modalidad_check`, migración 201).
--
-- Sin la 206 falla en el caso 1. Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_yo uuid := gen_random_uuid();
  v_valor text;
  v_rechazado boolean;
  v_perfil text;
  v_club text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_yo, 'authenticated', 'authenticated',
    'r206-' || v_yo || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_yo, 'role', 'authenticated')::text, true);

  -- ── Casos 1-3: lo que la app puede guardar ──
  foreach v_valor in array array['futbol5', 'futbol5_7', 'futbol5_7_11', 'futbol5_11',
                                  'futbol7', 'futbol11', 'ambos'] loop
    update public.profiles set modalidad = v_valor where id = v_yo;
    if (select modalidad from public.profiles where id = v_yo) is distinct from v_valor then
      raise exception 'FALLÓ (casos 1-3): el perfil no quedó con %', v_valor;
    end if;
  end loop;
  update public.profiles set modalidad = null where id = v_yo;
  raise notice 'OK (casos 1-3): Fútbol 5, combinaciones, valores de antes y nulo';

  -- ── Caso 4: lo que no es modalidad ──
  foreach v_valor in array array['futbol9', 'futbol7_5', ''] loop
    begin
      update public.profiles set modalidad = v_valor where id = v_yo;
      v_rechazado := false;
    exception when check_violation then v_rechazado := true;
    end;
    if not v_rechazado then
      raise exception 'FALLÓ (caso 4): el perfil aceptó «%»', v_valor;
    end if;
  end loop;
  raise notice 'OK (caso 4): se rechaza lo que no es modalidad';

  reset role;

  -- ── Caso 5: mismo vocabulario que el club ──
  select pg_get_constraintdef(oid) into v_perfil from pg_constraint where conname = 'profiles_modalidad_check';
  select pg_get_constraintdef(oid) into v_club from pg_constraint where conname = 'clubs_modalidad_check';
  if (select array_agg(m order by m) from regexp_matches(v_perfil, '''([a-z0-9_]+)''', 'g') as r(m))
     is distinct from
     (select array_agg(m order by m) from regexp_matches(v_club, '''([a-z0-9_]+)''', 'g') as r(m)) then
    raise exception 'FALLÓ (caso 5): perfil % / club %', v_perfil, v_club;
  end if;
  raise notice 'OK (caso 5): el perfil y el club aceptan los mismos valores';

  raise notice '=== TODOS LOS CASOS DE LA MIGRACIÓN 206 PASARON ===';
end $$;

rollback;
