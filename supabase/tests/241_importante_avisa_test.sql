-- =============================================================
-- FutFinder — pruebas de la migración 241 (`/importante` avisa).
--
-- El único aviso del chat grupal salía de `chat_notify_mention_all`, que
-- terminaba si `mention_all` era falso. Un `/importante` nunca lo lleva
-- (un comando por mensaje): no había aviso ni push.
--
--   I1. `/importante` avisa a los miembros, silencien o no.
--   I2. El aviso lleva `important: true` (atraviesa el silencio en
--       `send-push` y en el popup) y no dice «mencionó».
--   I3. No avisa a quien lo escribió ni a quien no es del club.
--   I4. Cada `/importante` es un aviso NUEVO (el push sale en el INSERT).
--   I5. Un `/todos` posterior no se monta sobre el aviso importante.
--   I6. Un mensaje corriente sigue sin avisar.
--   I7. `/todos` sigue respetando el silencio.
--
-- Los mensajes se escriben con la sesión de quien los manda y los avisos se
-- leen con la de quien los recibe. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r241 (caso text, ok boolean, detalle text);
grant all on r241 to authenticated;

do $$
declare
  v_admin uuid := gen_random_uuid();
  v_ana uuid := gen_random_uuid();   -- miembro
  v_dani uuid := gen_random_uuid();  -- miembro que silenció
  v_ajeno uuid := gen_random_uuid();
  v_club uuid; v_n int; v_titulo text; v_imp text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r241-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_admin, v_ana, v_dani, v_ajeno]) u;

  insert into public.clubs (nombre, slug, created_by)
  values ('Club 241 ' || left(v_admin::text, 8), 'club-241-' || left(v_admin::text, 8), v_admin)
  returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values
    (v_club, v_admin, 'admin'), (v_club, v_ana, 'jugador'), (v_club, v_dani, 'jugador')
  on conflict (club_id, user_id) do update set rol = excluded.rol;
  delete from public.notifications where user_id in (v_admin, v_ana, v_dani, v_ajeno);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dani, 'role', 'authenticated')::text, true);
  insert into public.chat_mutes (user_id, thread_key) values (v_dani, 'club:' || v_club);

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  insert into public.messages (sender_id, club_id, content, is_important)
  values (v_admin, v_club, 'Se suspende hoy', true);

  -- I1/I2: lo que ve cada quien.
  perform set_config('request.jwt.claims', json_build_object('sub', v_dani, 'role', 'authenticated')::text, true);
  select count(*), max(title), max(data->>'important') into v_n, v_titulo, v_imp
    from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I1 avisa a quien silenció', v_n = 1, v_n::text);
  insert into r241 values ('I2 marcado como importante y sin «mencionó»',
    coalesce(v_imp = 'true' and v_titulo ilike '%importante%' and v_titulo not ilike '%mencion%', false),
    coalesce(v_titulo, 'sin aviso'));
  perform set_config('request.jwt.claims', json_build_object('sub', v_ana, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I1b avisa al miembro que no silenció', v_n = 1, v_n::text);

  -- I4/I5.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  insert into public.messages (sender_id, club_id, content, is_important)
  values (v_admin, v_club, 'Cambió la cancha', true);
  insert into public.messages (sender_id, club_id, content, mention_all)
  values (v_admin, v_club, 'confirmen', true);
  select count(*) into v_n from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I3 no avisa a quien escribe', v_n = 0, v_n::text);
  perform set_config('request.jwt.claims', json_build_object('sub', v_ana, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.notifications
   where data->>'threadKey' = 'club:' || v_club and data->>'important' = 'true';
  insert into r241 values ('I4 cada importante es un aviso nuevo', v_n = 2, v_n::text);
  select count(*) into v_n from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I5 el /todos va aparte', v_n = 3, v_n::text);

  -- I7: el silencio sigue frenando el /todos (dani: sólo los dos importantes).
  perform set_config('request.jwt.claims', json_build_object('sub', v_dani, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I7 /todos respeta el silencio', v_n = 2, v_n::text);

  -- I6.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  insert into public.messages (sender_id, club_id, content) values (v_admin, v_club, 'hola');
  perform set_config('request.jwt.claims', json_build_object('sub', v_ana, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.notifications where data->>'threadKey' = 'club:' || v_club;
  insert into r241 values ('I6 un mensaje corriente no avisa', v_n = 3, v_n::text);

  perform set_config('request.jwt.claims', json_build_object('sub', v_ajeno, 'role', 'authenticated')::text, true);
  select count(*) into v_n from public.notifications;
  insert into r241 values ('I3b no avisa a quien no es del club', v_n = 0, v_n::text);
  reset role;
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r241 order by caso;
do $$ begin
  if exists (select 1 from r241 where ok is not true) then raise exception 'La migración 241 no cumple'; end if;
end $$;

rollback;
