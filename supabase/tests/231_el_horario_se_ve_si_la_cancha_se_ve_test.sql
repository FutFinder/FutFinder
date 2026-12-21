-- =============================================================
-- FutFinder — pruebas de la migración 231 (el horario y la tarifa se ven si
-- la cancha se ve).
--
--   A  Cancha encendida en recinto publicado: sin cuenta y con cuenta ven
--      su horario y su tarifa, como siempre.
--   B  Cancha apagada: ni sin cuenta ni un jugador ven horario ni tarifa.
--   C  Recinto despublicado: lo mismo, aunque la cancha esté encendida.
--   D  El dueño (personal del recinto) ve las tres, apagadas incluidas: el
--      panel sigue igual.
--   E  Las escrituras siguen cerradas para el cliente.
--
-- Cada lectura corre con el rol de verdad (`anon` o `authenticated`).
-- Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

create temp table r231 (caso text, ok boolean, detalle text);
grant all on r231 to authenticated, anon;

-- Corre `p_sql` (que devuelve un entero) con el rol `p_rol` y la cuenta
-- `p_uid`. Si revienta, devuelve -1000 - el error queda en el detalle.
create or replace function pg_temp.cuantos(p_rol text, p_uid uuid, p_sql text, p_aal text default 'aal1')
returns integer language plpgsql as $$
declare v integer;
begin
  if p_uid is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_rol, 'aal', p_aal)::text, true);
  else
    perform set_config('request.jwt.claims', json_build_object('role', p_rol)::text, true);
  end if;
  execute format('set local role %I', p_rol);
  begin
    execute p_sql into v; execute 'reset role';
  exception when others then
    execute 'reset role';
    v := -1000;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u_dueno uuid := gen_random_uuid();
  u_jug uuid := gen_random_uuid();
  v_comp uuid := gen_random_uuid(); v_comp2 uuid := gen_random_uuid();
  k_on uuid := gen_random_uuid(); k_off uuid := gen_random_uuid(); k_desp uuid := gen_random_uuid();
  v_n int;
  q_h text := 'select count(*)::int from public.cancha_horario_reglas where cancha_id = %L';
  q_t text := 'select count(*)::int from public.cancha_tarifas where cancha_id = %L';
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r231-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_dueno, u_jug]) u;
  insert into public.profiles (id, username)
  select u, 'r231' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_dueno, u_jug]) u
  on conflict (id) do nothing;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_comp, 'r231 recinto', 'Ñuñoa', -33.45, -70.60, true, true),
         (v_comp2, 'r231 recinto 2', 'Ñuñoa', -33.45, -70.60, false, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_comp, u_dueno, 'dueño', true, true, true), (v_comp2, u_dueno, 'dueño', true, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k_on, v_comp, 'r231 encendida', 'futbol_7', 20000, 60, true),
         (k_off, v_comp, 'r231 apagada', 'futbol_7', 20000, 60, false),
         (k_desp, v_comp2, 'r231 recinto despublicado', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '08:00', time '23:00' from unnest(array[k_on, k_off, k_desp]) k, generate_series(0, 6) d;
  insert into public.cancha_tarifas (cancha_id, dia_semana, hora_desde, hora_hasta, precio)
  select k, null, time '19:00', time '23:00', 30000 from unnest(array[k_on, k_off, k_desp]) k;

  -- ════════════════ A. Cancha encendida en recinto publicado ════════════════
  v_n := pg_temp.cuantos('anon', null, format(q_h, k_on));
  insert into r231 values ('A1 sin cuenta ve el horario de la cancha encendida', v_n = 7, 'n=' || v_n);
  v_n := pg_temp.cuantos('anon', null, format(q_t, k_on));
  insert into r231 values ('A2 sin cuenta ve su tarifa', v_n = 1, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_h, k_on));
  insert into r231 values ('A3 un jugador ve el horario', v_n = 7, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_t, k_on));
  insert into r231 values ('A4 un jugador ve la tarifa', v_n = 1, 'n=' || v_n);

  -- ════════════════ B. Cancha apagada ════════════════
  v_n := pg_temp.cuantos('anon', null, format(q_h, k_off));
  insert into r231 values ('B1 sin cuenta no ve el horario de la cancha apagada', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('anon', null, format(q_t, k_off));
  insert into r231 values ('B2 sin cuenta no ve su tarifa', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_h, k_off));
  insert into r231 values ('B3 un jugador no ve el horario', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_t, k_off));
  insert into r231 values ('B4 un jugador no ve la tarifa', v_n = 0, 'n=' || v_n);

  -- ════════════════ C. Recinto despublicado ════════════════
  v_n := pg_temp.cuantos('anon', null, format(q_h, k_desp));
  insert into r231 values ('C1 sin cuenta no ve el horario del recinto despublicado', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('anon', null, format(q_t, k_desp));
  insert into r231 values ('C2 sin cuenta no ve su tarifa', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_h, k_desp));
  insert into r231 values ('C3 un jugador no ve el horario', v_n = 0, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_jug, format(q_t, k_desp));
  insert into r231 values ('C4 un jugador no ve la tarifa', v_n = 0, 'n=' || v_n);

  -- ════════════════ D. El dueño ve las suyas ════════════════
  v_n := pg_temp.cuantos('authenticated', u_dueno,
    format('select count(*)::int from public.cancha_horario_reglas where cancha_id in (%L, %L, %L)', k_on, k_off, k_desp), 'aal2');
  insert into r231 values ('D1 el dueño ve el horario de las tres', v_n = 21, 'n=' || v_n);
  v_n := pg_temp.cuantos('authenticated', u_dueno,
    format('select count(*)::int from public.cancha_tarifas where cancha_id in (%L, %L, %L)', k_on, k_off, k_desp), 'aal2');
  insert into r231 values ('D2 el dueño ve la tarifa de las tres', v_n = 3, 'n=' || v_n);

  -- ════════════════ E. Escrituras ════════════════
  v_n := pg_temp.cuantos('authenticated', u_dueno,
    format($q$with x as (delete from public.cancha_horario_reglas where cancha_id = %L returning 1)
              select count(*)::int from x$q$, k_on), 'aal2');
  insert into r231 values ('E1 ni el dueño borra el horario directo (sólo por RPC)', v_n = 0, 'n=' || v_n);
  select count(*) into v_n from public.cancha_horario_reglas where cancha_id = k_on;
  insert into r231 values ('E2 el horario sigue entero', v_n = 7, 'n=' || v_n);
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r231 where ok is not true;
  select count(*) into v_total from r231;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 231:\n%', v_n, v_total, v_mal;
  end if;
  raise notice '231: %/% casos OK', v_total, v_total;
end $$;

rollback;
