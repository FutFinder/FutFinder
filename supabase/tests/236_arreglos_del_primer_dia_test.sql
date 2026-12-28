-- =============================================================
-- FutFinder — pruebas de la migración 236 (arreglos del primer día).
--
--   A  El @usuario de una cuenta nueva: con Google sale del nombre, nunca del
--      correo; el del registro por correo no cambia; choques y nombres que no
--      dan para un usuario.
--   B  La bandeja de Chat: con la solicitud pendiente el partido no sale;
--      inscrito, sí (como `authenticated`).
--   C  Al entrar a un partido su chat parte leído: lo de antes no cuenta como
--      no leído y lo que llega después sí; también al aceptar una solicitud.
--   D  El recordatorio de calificar: terminado sí, en juego no, cancelado no.
--   E  Ninguna de las tres funciones internas es una puerta de la app.
--
-- Todo va dentro de una transacción que se revierte.
-- =============================================================

begin;
create temp table r236 (caso text, ok boolean, detalle text);

create or replace function pg_temp.hilos(p_uid uuid, p_key text)
returns json language plpgsql as $$
declare v json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select json_build_object('n', count(*), 'sin_leer', max((payload->>'unread')::int)) into v
    from public.get_my_threads() where thread_key = p_key;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  g uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  org uuid := gen_random_uuid(); pend uuid := gen_random_uuid(); ins uuid := gen_random_uuid();
  m_ab uuid; m_fin uuid; m_juego uuid; m_canc uuid; k text; v json; v_n int;
begin
  -- ── A. Usuario ───────────────────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', g[i], 'authenticated', 'authenticated',
         'correo.privado' || i || '+' || left(g[i]::text, 8) || '@gmail.test', '', now(), now(), now(), '{"provider":"google"}',
         (array['{"full_name":"Zzqé Ñuñwx Grande Largo"}', '{"name":"Zzqé Ñuñwx Grande Largo"}', '{}', '{"full_name":"李"}', '{"username":"r236_correo"}'])[i]::jsonb,
         '', '', '', ''
    from generate_series(1, 5) i order by i;
  insert into r236 select 'A1 Google: el usuario sale del nombre', username = 'zzqe_nunwx_grand' , username from public.profiles where id = g[1];
  insert into r236 select 'A2 mismo nombre: se distingue con un número', username = 'zzqe_nunwx_grand1', username from public.profiles where id = g[2];
  insert into r236 select 'A3 Google sin nombre: jugador, no el correo', username ~ '^jugador\d*$', username from public.profiles where id = g[3];
  insert into r236 select 'A4 un nombre sin letras latinas: jugador', username ~ '^jugador\d*$', username from public.profiles where id = g[4];
  insert into r236 select 'A5 el registro por correo no cambia', username = 'r236_correo', username from public.profiles where id = g[5];
  insert into r236 select 'A6 los cinco sirven en Editar perfil (3 a 20, a-z 0-9 _)', count(*) = 5, count(*)::text
    from public.profiles where id = any(g) and username ~ '^[a-z0-9_]{3,20}$';

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r236-' || u || '@futfinder.test', 'x',
         now(), now() - interval '30 days', now(), '{}', jsonb_build_object('username', 'r236' || left(replace(u::text, '-', ''), 10)), '', '', '', ''
    from unnest(array[org, pend, ins]) u;

  -- ── B y C. Chat ──────────────────────────────────────────────
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (org, 'r236 abierto', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '2 days', 10, 10, 'abierto', 90, 'manual') returning id into m_ab;
  k := 'match:' || m_ab;
  insert into public.attendees (id_partido, id_jugador, estado) values (m_ab, org, 'inscrito') on conflict do nothing;
  insert into public.messages (match_id, sender_id, content) values (m_ab, org, 'viejo 1'), (m_ab, org, 'viejo 2');
  -- La transacción tiene una sola hora: se fecha a mano, sin disparadores.
  set local session_replication_role = replica;
  update public.messages set created_at = now() - interval '1 hour' where match_id = m_ab;
  set local session_replication_role = origin;

  insert into public.attendees (id_partido, id_jugador, estado) values (m_ab, pend, 'pendiente'), (m_ab, ins, 'inscrito');
  v := pg_temp.hilos(pend, k);
  insert into r236 values ('B1 solicitud pendiente: el partido no sale en Chat', (v->>'n')::int = 0, v::text);
  insert into r236 values ('B2 y no se le marca nada como leído', not exists (select 1 from public.chat_reads where user_id = pend and thread_key = k), '');
  v := pg_temp.hilos(ins, k);
  insert into r236 values ('B3 inscrito: sí sale', (v->>'n')::int = 1, v::text);
  insert into r236 values ('C1 lo escrito antes de entrar no cuenta como no leído', (v->>'sin_leer')::int = 0, v::text);
  insert into public.messages (match_id, sender_id, content) values (m_ab, org, 'nuevo');
  update public.chat_reads set last_read_at = now() - interval '1 minute' where user_id = ins and thread_key = k;
  v := pg_temp.hilos(ins, k);
  insert into r236 values ('C2 lo que llega después sí cuenta', (v->>'sin_leer')::int = 1, v::text);
  update public.attendees set estado = 'inscrito' where id_partido = m_ab and id_jugador = pend;
  insert into r236 values ('C3 al aceptar la solicitud también parte leído', exists (select 1 from public.chat_reads where user_id = pend and thread_key = k), '');
  v := pg_temp.hilos(pend, k);
  insert into r236 values ('C4 y el partido aparece en Chat', (v->>'n')::int = 1, v::text);

  -- ── D. Calificar ─────────────────────────────────────────────
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (org, 'r236 terminado', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '3 days', 10, 10, 'abierto', 120, 'inmediata') returning id into m_fin;
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (org, 'r236 en juego', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '5 days', 10, 10, 'abierto', 120, 'inmediata') returning id into m_juego;
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (org, 'r236 cancelado', 'Santiago', 'Cancha', -33.45, -70.66, now() + interval '7 days', 10, 10, 'abierto', 120, 'inmediata') returning id into m_canc;
  insert into public.attendees (id_partido, id_jugador, estado) values (m_fin, ins, 'inscrito'), (m_juego, ins, 'inscrito'), (m_canc, ins, 'inscrito');
  -- Las reglas de inscripción y de cambio de hora no son lo que se prueba acá.
  set local session_replication_role = replica;
  update public.attendees set estado = 'confirmado_gps' where id_jugador = ins and id_partido in (m_fin, m_juego, m_canc);
  update public.matches set hora = now() - interval '125 minutes' where id = m_fin;
  update public.matches set hora = now() - interval '95 minutes' where id = m_juego;
  update public.matches set hora = now() - interval '125 minutes', estado = 'cancelado' where id = m_canc;
  set local session_replication_role = origin;
  perform public.send_rating_reminders();
  perform public.send_rating_reminders();
  select count(*) into v_n from public.notifications where user_id = ins and type = 'match_rate' and data->>'matchId' = m_fin::text;
  insert into r236 values ('D1 terminado (120 min): avisa una sola vez', v_n = 1, 'n=' || v_n);
  select count(*) into v_n from public.notifications where user_id = ins and type = 'match_rate' and data->>'matchId' = m_juego::text;
  insert into r236 values ('D2 todavía en juego a los 95 min: no avisa', v_n = 0, 'n=' || v_n);
  select count(*) into v_n from public.notifications where user_id = ins and type = 'match_rate' and data->>'matchId' = m_canc::text;
  insert into r236 values ('D3 cancelado: no avisa', v_n = 0, 'n=' || v_n);

  -- ── E. Permisos ──────────────────────────────────────────────
  insert into r236 select 'E1 ' || f || ' no la ejecuta la app',
      to_regprocedure('public.' || f || '()') is not null
      and not coalesce(has_function_privilege('authenticated', to_regprocedure('public.' || f || '()')::oid, 'execute'), true)
      and not coalesce(has_function_privilege('anon', to_regprocedure('public.' || f || '()')::oid, 'execute'), true), ''
    from unnest(array['handle_new_user', 'tg_chat_leido_al_entrar', 'send_rating_reminders']) f;
  insert into r236 values ('E2 get_my_threads: authenticated sí, anon no',
    has_function_privilege('authenticated', 'public.get_my_threads()', 'execute') and not has_function_privilege('anon', 'public.get_my_threads()', 'execute'), '');
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) into v_mal, v_n from r236 where ok is not true;
  select count(*) into v_total from r236;
  if v_n > 0 then raise exception E'FALLARON % de % casos de la 236:\n%', v_n, v_total, v_mal; end if;
  raise notice '236: %/% casos OK', v_total, v_total;
end $$;

rollback;
