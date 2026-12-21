-- =============================================================
-- FutFinder — pruebas de la migración 230 (no se reserva en un recinto
-- despublicado).
--
--   A  Recinto despublicado por el dueño: `crear_reserva` rechaza con
--      'Cancha no disponible' (completa y dividida) y no crea ninguna fila.
--   B  Cancha apagada: sigue rechazando igual.
--   C  Lo normal sigue: en un recinto publicado con la cancha encendida se
--      crea la reserva; y si el dueño vuelve a publicar, se puede de nuevo.
--   D  Permisos sin cambio: authenticated ejecuta, anon no; sigue siendo
--      `security definer` con `search_path = public`.
--
-- `reservar_cancha_del_partido` no se prueba aparte: no inserta, llama a
-- `crear_reserva` y devuelve su respuesta tal cual.
--
-- Las llamadas de la app corren como `authenticated` con la cuenta de cada
-- uno; apagar la cancha y despublicar lo hace el DUEÑO con dos pasos (aal2).
-- Termina con `raise exception` para que todo se revierta: un ensayo que
-- llega al final dice '230: N/N casos OK' en el mensaje del error.
-- =============================================================

begin;

create temp table r230 (caso text, ok boolean, detalle text);
grant all on r230 to authenticated, anon;

create or replace function pg_temp.como(p_uid uuid, p_sql text, p_aal text default 'aal1')
returns json language plpgsql as $$
declare v json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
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
  u_dueno uuid := gen_random_uuid();
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
  v_comp uuid := gen_random_uuid(); v_comp2 uuid := gen_random_uuid();
  k_on uuid := gen_random_uuid(); k_off uuid := gen_random_uuid(); k_desp uuid := gen_random_uuid();
  v_f date := (now() at time zone 'America/Santiago')::date + 40;
  v_j json; v_n int;
  c_tel constant text := '+56911111111';
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r230-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_dueno, u1, u2]) u;
  insert into public.profiles (id, username)
  select u, 'r230' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_dueno, u1, u2]) u
  on conflict (id) do nothing;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_comp, 'r230 recinto', 'Ñuñoa', -33.45, -70.60, true, true),
         (v_comp2, 'r230 recinto 2', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_comp, u_dueno, 'dueño', true, true, true), (v_comp2, u_dueno, 'dueño', true, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k_on, v_comp, 'r230 sigue', 'futbol_7', 20000, 60, true),
         (k_off, v_comp, 'r230 se apaga', 'futbol_7', 20000, 60, true),
         (k_desp, v_comp2, 'r230 del recinto 2', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '08:00', time '23:00' from unnest(array[k_on, k_off, k_desp]) k, generate_series(0, 6) d;

  -- ── El dueño apaga una cancha y despublica el otro recinto ───
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_actualizar_cancha(%L, p_activa := false)::text)', k_off), 'aal2');
  insert into r230 values ('0 montaje: el dueño apagó la cancha',
    (select not activa from public.canchas_reservables where id = k_off), v_j::text);
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_publicar_complejo(%L, false)::text)', v_comp2), 'aal2');
  insert into r230 values ('0 montaje: el dueño despublicó el recinto 2',
    (select not publicado from public.complejos where id = v_comp2), v_j::text);
  insert into r230 values ('0 montaje: la cancha del recinto 2 sigue encendida',
    (select activa from public.canchas_reservables where id = k_desp), '');

  -- ════════════════ A. Recinto despublicado ════════════════
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '12:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_desp, v_f, c_tel));
  insert into r230 values ('A1 completa en recinto despublicado: rechaza con Cancha no disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'Cancha no disponible', v_j::text);
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '13:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_desp, v_f, c_tel));
  insert into r230 values ('A2 dividida en recinto despublicado: también rechaza',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'Cancha no disponible', v_j::text);
  select count(*) into v_n from public.reservas where cancha_id = k_desp;
  insert into r230 values ('A3 no se creó ninguna reserva en el recinto despublicado', v_n = 0, 'n=' || v_n);
  select count(*) into v_n from public.reserva_participantes where user_id = u1;
  insert into r230 values ('A4 ni participantes sueltos', v_n = 0, 'n=' || v_n);

  -- ════════════════ B. Cancha apagada ════════════════
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '12:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  insert into r230 values ('B1 cancha apagada: sigue rechazando con Cancha no disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'Cancha no disponible', v_j::text);
  insert into r230 values ('B2 y no crea fila',
    not exists (select 1 from public.reservas where cancha_id = k_off), '');

  -- ════════════════ C. Lo normal sigue ════════════════
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '12:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  insert into r230 values ('C1 recinto publicado y cancha encendida: crea la reserva',
    (v_j->>'ok')::boolean is true
      and exists (select 1 from public.reservas where id = (v_j->>'reserva_id')::uuid
                   and cancha_id = k_on and organizador_id = u1 and estado = 'procesando'), v_j::text);
  v_j := pg_temp.como(u2, format($q$select public.crear_reserva(%L, %L, time '15:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  insert into r230 values ('C2 la dividida también se crea, con su organizador',
    (v_j->>'ok')::boolean is true
      and exists (select 1 from public.reserva_participantes
                   where reserva_id = (v_j->>'reserva_id')::uuid and user_id = u2 and rol = 'organizador'),
    v_j::text);

  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_publicar_complejo(%L, true)::text)', v_comp2), 'aal2');
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '12:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 230', p_contacto_telefono := %L)$q$, k_desp, v_f, c_tel));
  insert into r230 values ('C3 el dueño vuelve a publicar: se puede reservar de nuevo',
    (v_j->>'ok')::boolean is true
      and exists (select 1 from public.reservas where id = (v_j->>'reserva_id')::uuid and cancha_id = k_desp),
    v_j::text);

  -- ════════════════ D. Permisos ════════════════
  insert into r230 values ('D1 authenticated ejecuta crear_reserva, anon no',
    has_function_privilege('authenticated',
      'public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])', 'execute')
      and not has_function_privilege('anon',
      'public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])', 'execute'), '');
  insert into r230 values ('D2 sigue security definer con search_path=public',
    (select prosecdef and proconfig = array['search_path=public']
       from pg_proc where oid = 'public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])'::regprocedure),
    '');
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r230 where ok is not true;
  select count(*) into v_total from r230;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 230:\n%', v_n, v_total, v_mal;
  end if;
  -- Llegó al final: se revienta a propósito para que no quede nada.
  raise exception '230: %/% casos OK', v_total, v_total;
end $$;

rollback;
