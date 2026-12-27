-- =============================================================
-- FutFinder — pruebas de las migraciones 254 a 257.
--   A 254 · sacar ≠ abandonar: avisos, enlace bloqueado y readmisión;
--           borrar el club no avisa expulsiones.
--   B 255 · quien salió sigue viendo sus deudas; un extraño no.
--   C 256 · el contacto de la reserva sólo en confirmadas.
--   D 257 · el aviso del desafío directo dice el formato.
-- Las llamadas de usuario van como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns json language plpgsql as $$
declare v json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute p_sql into v;
  exception when others then
    v := json_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u_admin uuid := gen_random_uuid(); u_admin2 uuid := gen_random_uuid();
  u_jug uuid := gen_random_uuid(); u_otro uuid := gen_random_uuid();
  u_ext uuid := gen_random_uuid();
  v_club uuid; v_rival uuid; v_match uuid; v_tok text; v_j json; v_n int;
  v_complejo uuid := gen_random_uuid(); v_cancha uuid := gen_random_uuid();
  v_r uuid;
  v_fecha date := (now() at time zone 'America/Santiago')::date + 20;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r254-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_admin, u_admin2, u_jug, u_otro, u_ext]) u;
  insert into public.profiles (id, username)
  select u, 'r254' || substr(replace(u::text, '-', ''), 1, 10)
    from unnest(array[u_admin, u_admin2, u_jug, u_otro, u_ext]) u
  on conflict (id) do nothing;
  update public.profiles set onboarding_completed = true where id in (u_admin, u_admin2, u_jug, u_otro, u_ext);

  insert into public.clubs (nombre, slug, created_by)
  values ('r254 club', 'r254-' || left(u_admin::text, 8), u_admin) returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_admin, 'admin') on conflict do nothing;
  insert into public.club_members (club_id, user_id, rol)
  values (v_club, u_admin2, 'admin'), (v_club, u_jug, 'jugador'), (v_club, u_otro, 'jugador');

  v_j := pg_temp.como(u_admin, format('select to_json(public.enlace_de_invitacion_club(%L))', v_club));
  v_tok := v_j #>> '{}';

  -- ── A. Sacar ────────────────────────────────────────────────
  delete from public.notifications where user_id in (u_admin, u_admin2, u_jug);
  v_j := pg_temp.como(u_admin, format(
    'with d as (delete from public.club_members where club_id = %L and user_id = %L returning 1) select to_json(count(*)) from d',
    v_club, u_jug));
  if (v_j #>> '{}') <> '1' then raise exception 'FALLÓ montaje: no se pudo sacar (%)', v_j; end if;
  if not exists (select 1 from public.notifications where user_id = u_jug and title like 'Ya no eres parte de%') then
    raise exception 'FALLÓ #97: al expulsado no le llegó nada';
  end if;
  if exists (select 1 from public.notifications where user_id in (u_admin, u_admin2) and title like '%abandonó%') then
    raise exception 'FALLÓ #97: a los administradores les dice «abandonó»';
  end if;
  if exists (select 1 from public.notifications where user_id = u_admin and type = 'club_member_left') then
    raise exception 'FALLÓ #97: avisó a quien lo sacó';
  end if;

  v_j := pg_temp.como(u_jug, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok));
  if coalesce((v_j->>'ok')::boolean, true) then raise exception 'FALLÓ #98: volvió con el enlace (%)', v_j; end if;

  -- Readmitido por un admin, se olvida la expulsión.
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_jug, 'jugador');
  -- Salida voluntaria: «abandonó» y el enlace le sigue sirviendo.
  delete from public.notifications where user_id in (u_admin, u_admin2, u_jug);
  v_j := pg_temp.como(u_jug, format(
    'with d as (delete from public.club_members where club_id = %L and user_id = %L returning 1) select to_json(count(*)) from d',
    v_club, u_jug));
  if not exists (select 1 from public.notifications where user_id = u_admin and title like '%abandonó%') then
    raise exception 'FALLÓ #97: la salida voluntaria dejó de avisar';
  end if;
  if exists (select 1 from public.notifications where user_id = u_jug and title like 'Ya no eres%') then
    raise exception 'FALLÓ #97: quien salió solo no fue expulsado';
  end if;
  v_j := pg_temp.como(u_jug, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok));
  if not coalesce((v_j->>'ok')::boolean, false) then raise exception 'FALLÓ #98: quien salió solo no pudo volver (%)', v_j; end if;
  raise notice 'OK A: sacar y salir';

  -- ── B. Cobros al salir ──────────────────────────────────────
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles)
  values (u_admin, 'r254', 'Ñuñoa', 'x', -33.4, -70.6, now() + interval '2 days', 14, 14) returning id into v_match;
  insert into public.club_nominas (match_id, club_id, pagador_id, monto_por_persona)
  values (v_match, v_club, u_otro, 5000);
  insert into public.club_nomina_jugadores (match_id, club_id, user_id, pago)
  values (v_match, v_club, u_jug, 'debe');
  delete from public.club_members where club_id = v_club and user_id in (u_jug, u_otro);

  v_j := pg_temp.como(u_jug, format('select public.cobros_club(%L)::json', v_club));
  if json_array_length(coalesce(v_j->'debes', '[]')) <> 1 then
    raise exception 'FALLÓ #100: el deudor que salió no ve su deuda (%)', v_j;
  end if;
  v_j := pg_temp.como(u_otro, format('select public.cobros_club(%L)::json', v_club));
  if v_j->>'error' is not null then
    raise exception 'FALLÓ #100: quien pagó y salió perdió sus cobros (%)', v_j;
  end if;
  v_j := pg_temp.como(u_ext, format('select public.cobros_club(%L)::json', v_club));
  if v_j->>'error' is distinct from '42501' then raise exception 'FALLÓ #100: un extraño entró (%)', v_j; end if;
  raise notice 'OK B: cobros';

  -- ── C. Contacto ─────────────────────────────────────────────
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 254', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 254', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '00:00', time '24:00' from generate_series(0, 6) d;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga) values (u_ext, 'carga', 100000, 'transferencia');
  v_j := pg_temp.como(u_ext, format(
    $q$select public.crear_reserva(%L, %L, time '10:00', 'completa', 'balance', p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111')$q$,
    v_cancha, v_fecha));
  v_r := (v_j->>'reserva_id')::uuid;
  if v_r is null then raise exception 'FALLÓ montaje reserva: %', v_j; end if;
  if public.contacto_visible(v_r) then raise exception 'FALLÓ #130: contacto visible sin confirmar'; end if;
  perform pg_temp.como(u_ext, format('select to_json(public.autorizar_cobro_reserva(%L, (select total_jugador from public.reservas where id = %L)))', v_r, v_r));
  perform pg_temp.como(u_ext, format('select to_json(public.confirmar_reserva(%L))', v_r));
  if not public.contacto_visible(v_r) then raise exception 'FALLÓ #130: confirmada sin contacto'; end if;
  raise notice 'OK C: contacto';

  -- ── D. Formato del desafío ──────────────────────────────────
  insert into public.clubs (nombre, slug, created_by)
  values ('r254 rival', 'r254r-' || left(u_ext::text, 8), u_ext) returning id into v_rival;
  insert into public.club_members (club_id, user_id, rol) values (v_rival, u_ext, 'admin') on conflict do nothing;
  v_j := pg_temp.como(u_admin, format(
    $q$with i as (insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, modalidad, fecha_propuesta)
       values (%L, %L, %L, 'futbol5', now() + interval '3 days') returning 1) select to_json(count(*)) from i$q$,
    v_club, v_rival, u_admin));
  if not exists (select 1 from public.notifications where user_id = u_ext and type = 'club_challenge' and title like '%desafió a tu club a fútbol 5' and body like 'Propone el%') then
    raise exception 'FALLÓ #104: el aviso no dice el formato (%)', v_j;
  end if;
  raise notice 'OK D: formato';

  -- ── E. Borrar el club no «expulsa» a nadie ──────────────────
  -- La fila de quien borra queda al final (con otro orden, borrar un club con
  -- integrantes choca con el candado del último administrador, de antes).
  delete from public.club_members where club_id = v_club and user_id <> u_admin;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_jug, 'jugador');
  update public.club_members set rol = 'admin' where club_id = v_club and user_id = u_admin;
  delete from public.notifications where user_id in (u_admin2, u_jug);
  v_j := pg_temp.como(u_admin, format('select public.delete_club_as_admin(%L)::json', v_club));
  if not coalesce((v_j->>'success')::boolean, false) then raise exception 'FALLÓ montaje borrar club: %', v_j; end if;
  if exists (select 1 from public.notifications where user_id in (u_admin2, u_jug) and type = 'club_member_left') then
    raise exception 'FALLÓ #97: borrar el club avisó salidas o expulsiones';
  end if;
  raise notice 'OK E: borrar club';
end $$;

rollback;
