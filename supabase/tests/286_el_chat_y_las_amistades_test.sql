-- 286: el chat y las amistades. Leer sin escribir, una amistad por pareja, no
-- leídos, ocultar, reintentos y limpieza, con el rol `authenticated`.
-- Termina en ROLLBACK.
begin;

create temp table r286 (caso text, ok boolean, detalle text) on commit drop;

create function pg_temp.intenta(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v_n int; v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql;
    get diagnostics v_n = row_count;
    v := 'ok:' || v_n;
  exception when others then v := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.llama(p_uid uuid, p_expr text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute 'select (' || p_expr || ')::jsonb' into v;
  exception when others then v := jsonb_build_object('ok', false, 'error', sqlstate || ' ' || sqlerrm);
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.persona() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't286-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r286 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;




create function pg_temp.noleidos(p_uid uuid, p_hilo text) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select coalesce(sum(unread), 0) into n from public.get_chat_unread_counts() where thread_key = p_hilo;
  reset role; return n;
end $$;
create function pg_temp.hilo(p_uid uuid, p_hilo text) returns jsonb language plpgsql as $$
declare j jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select payload into j from public.get_my_threads() where thread_key = p_hilo;
  reset role; return j;
end $$;
create function pg_temp.lee(p_uid uuid, p_otro uuid) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.messages where (sender_id = p_uid and receiver_id = p_otro) or (sender_id = p_otro and receiver_id = p_uid);
  reset role; return n;
end $$;
create function pg_temp.pide(a uuid, b uuid) returns text language sql as $$
  select pg_temp.intenta(a, format('insert into public.friendships (requester_id, addressee_id, status) values (%L, %L, ''pending'')', a, b)) $$;
create function pg_temp.escribe(a uuid, p_col text, p_id uuid, p_cid uuid default null) returns text language sql as $$
  select pg_temp.intenta(a, format('insert into public.messages (sender_id, %I, content, client_id) values (%L, %L, ''hola'', %L)', p_col, a, p_id, p_cid)) $$;
-- Dentro de una transacción `now()` no avanza: se envejece lo ya ocurrido.
create function pg_temp.envejece(p_por interval) returns void language sql as $$
  set local session_replication_role = replica;
  update public.messages set created_at = created_at - p_por where sender_id in (select id from auth.users where email like 't286-%');
  update public.chat_reads set last_read_at = last_read_at - p_por where user_id in (select id from auth.users where email like 't286-%');
  set local session_replication_role = origin $$;

do $$
declare
  p uuid[]; r text; j jsonb; n int; c uuid := gen_random_uuid(); d uuid := gen_random_uuid(); ch uuid; m uuid; k uuid := gen_random_uuid(); t1 uuid; t2 uuid;
begin
  select array_agg(pg_temp.persona()) into p from generate_series(1, 9);
  update public.profiles set edad = 30, onboarding_completed = true where id = any(p);

  -- ── 91 ──
  r := pg_temp.pide(p[1], p[2]);
  perform pg_temp.caso('91 pedir', r = 'ok:1', r);
  r := pg_temp.intenta(p[1], format('insert into public.friendships (requester_id, addressee_id, status) values (%L, %L, ''pending'')', p[2], p[1]));
  perform pg_temp.caso('91 nadie se acepta solo', r like 'err%' and (select status = 'pending' from public.friendships where requester_id = p[1]), r);
  r := pg_temp.pide(p[2], p[1]);
  perform pg_temp.caso('91 la cruzada acepta', (select count(*) = 1 and bool_and(status = 'accepted') from public.friendships where p[1] in (requester_id, addressee_id)), r);
  r := pg_temp.pide(p[2], p[1]);
  perform pg_temp.caso('91 ya amigos: sigue una', (select count(*) = 1 from public.friendships where p[1] in (requester_id, addressee_id)), r);
  insert into public.friendships (requester_id, addressee_id, status) values (p[3], p[4], 'rejected');
  r := pg_temp.pide(p[4], p[3]);
  perform pg_temp.caso('91 quien rechazó puede pedirla después', r = 'ok:1' and (select count(*) = 1 and bool_and(status = 'pending' and requester_id = p[4]) from public.friendships where p[3] in (requester_id, addressee_id)), r);

  -- ── 90 ──
  r := pg_temp.escribe(p[1], 'receiver_id', p[2]);
  perform pg_temp.caso('90 entre amigos se escribe', r = 'ok:1', r);
  delete from public.friendships where p[1] in (requester_id, addressee_id);
  perform pg_temp.caso('90 sin amistad los dos leen', pg_temp.lee(p[1], p[2]) = 1 and pg_temp.lee(p[2], p[1]) = 1);
  j := pg_temp.hilo(p[2], 'dm:' || p[1]);
  perform pg_temp.caso('90 el hilo sigue en la bandeja', j is not null and (j ->> 'unread')::int = 1, j::text);
  r := pg_temp.intenta(p[2], format('select public.mark_chat_read(%L)', 'dm:' || p[1]));
  perform pg_temp.caso('90 y se puede marcar leído', pg_temp.noleidos(p[2], 'dm:' || p[1]) = 0, r);
  r := pg_temp.escribe(p[1], 'receiver_id', p[2]);
  perform pg_temp.caso('90 pero nadie escribe', r like 'err:42501%', r);
  perform pg_temp.caso('90 un tercero no lee', pg_temp.lee(p[5], p[1]) = 0);
  r := pg_temp.intenta(p[2], format('select public.bloquear_usuario(%L)', p[1]));
  perform pg_temp.caso('90 con bloqueo, ninguno', pg_temp.lee(p[1], p[2]) = 0 and pg_temp.lee(p[2], p[1]) = 0 and pg_temp.noleidos(p[2], 'dm:' || p[1]) = 0, r);

  -- ── 97 ──
  insert into public.clubs (id, nombre, slug, created_by) values (c, 'Club 286 ' || left(c::text, 6), 'c286-' || left(c::text, 12), p[5]), (d, 'Club 286b ' || left(d::text, 6), 'c286-' || left(d::text, 12), p[6]);
  insert into public.club_members (club_id, user_id, rol) values (c, p[5], 'admin'), (d, p[6], 'admin') on conflict do nothing;
  for n in 1..3 loop r := pg_temp.escribe(p[5], 'club_id', c); end loop;
  perform pg_temp.envejece('1 hour');
  insert into public.club_members (club_id, user_id, rol) values (c, p[7], 'capitan'), (c, p[8], 'jugador');
  perform pg_temp.caso('97 al entrar, cero', pg_temp.noleidos(p[7], 'club:' || c) = 0, r);
  update public.chat_reads set last_read_at = now() - interval '1 second' where user_id = p[7];
  r := pg_temp.escribe(p[5], 'club_id', c);
  perform pg_temp.caso('97 lo que viene después sí', pg_temp.noleidos(p[7], 'club:' || c) = 1, r);

  -- ── 92 ──
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo) values (c, p[7], 'chatClubs', true), (c, p[8], 'chatClubs', false);
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por, estado) values (c, d, p[5], 'negociacion') returning id into ch;
  r := pg_temp.escribe(p[6], 'challenge_id', ch);
  perform pg_temp.caso('92 al delegado le cuenta igual que al admin', pg_temp.noleidos(p[7], 'challenge:' || ch) = 1 and pg_temp.noleidos(p[5], 'challenge:' || ch) = 1, r);
  perform pg_temp.caso('92 sin permiso, no', pg_temp.noleidos(p[8], 'challenge:' || ch) = 0);

  -- ── 95 y 96 ──
  insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel, aprobacion)
  values (p[5], 'Arnés 286', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.6, now() + interval '3 days', 90, 8, 8, 0, 'recreativo', 'inmediata') returning id into m;
  insert into public.attendees (id_partido, id_jugador, estado, inscrito_at) values (m, p[9], 'inscrito', now() - interval '1 hour'), (m, p[8], 'inscrito', now() - interval '1 hour');
  perform pg_temp.caso('95 el chat vacío aparece', pg_temp.hilo(p[9], 'match:' || m) is not null);
  insert into public.chat_hides (user_id, thread_key, hidden_at) values (p[9], 'match:' || m, now() - interval '1 minute');
  perform pg_temp.caso('95 y se puede sacar', pg_temp.hilo(p[9], 'match:' || m) is null);
  r := pg_temp.escribe(p[8], 'match_id', m);
  perform pg_temp.caso('95 un mensaje lo devuelve', pg_temp.hilo(p[9], 'match:' || m) is not null, r);
  perform pg_temp.envejece('1 hour');
  delete from public.attendees where id_partido = m and id_jugador = p[9];
  insert into public.attendees (id_partido, id_jugador, estado) values (m, p[9], 'inscrito');
  perform pg_temp.caso('96 al volver, cero', pg_temp.noleidos(p[9], 'match:' || m) = 0);

  -- ── 98 ──
  r := pg_temp.escribe(p[8], 'match_id', m, k);
  perform pg_temp.caso('98 con su número se guarda', r = 'ok:1', r);
  r := pg_temp.escribe(p[8], 'match_id', m, k);
  perform pg_temp.caso('98 el reintento no lo repite', r like 'err:23505%' and (select count(*) = 1 from public.messages where client_id = k), r);
  r := pg_temp.escribe(p[9], 'match_id', m, k);
  perform pg_temp.caso('98 el número es por persona', r = 'ok:1', r);

  -- ── 100 ──
  delete from public.notifications where user_id = p[9];
  insert into public.notifications (user_id, type, title, read, created_at) values
    (p[9], 'match_rate', 'leído viejo', true, now() - interval '91 days'), (p[9], 'match_rate', 'sin leer', false, now() - interval '91 days'),
    (p[9], 'match_rate', 'muy viejo', false, now() - interval '181 days'), (p[9], 'match_rate', 'leído nuevo', true, now() - interval '1 day');
  insert into public.push_tickets (notification_id, token, ticket_status, ticket_id, receipt_status, created_at)
  select x.id, 't286', 'ok', v.k, v.e, v.c from (select id from public.notifications where user_id = p[9] and title = 'leído nuevo') x,
    (values ('a', 'ok', now() - interval '31 days'), ('b', 'pending', now() - interval '31 days'), ('c', 'ok', now())) v(k, e, c);
  perform public.limpiar_avisos_antiguos();
  select string_agg(title, ',' order by title) into r from public.notifications where user_id = p[9];
  perform pg_temp.caso('100 quedan los que corresponden', r = 'leído nuevo,sin leer', r);
  select string_agg(ticket_id, ',' order by ticket_id) into r from public.push_tickets where token = 't286';
  perform pg_temp.caso('100 y los comprobantes', r = 'b,c', r);
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r286 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r286;
  if n > 0 then raise exception '286: % de % casos fallan', n, t; end if;
  raise notice '286: % casos pasan', t;
end $$;

rollback;
