-- =============================================================
-- FutFinder — pruebas de la migración 251 (`/todos` en un desafío).
--
--   T1  El `/todos` avisa al admin rival y al capitán (con `chatClubs`).
--   T2  Avisa a un jugador con `chatClubs` delegado.
--   T3  No avisa a quien no puede leer el hilo (jugador sin permiso).
--   T4  Capitán con el permiso quitado: no lee y no recibe.
--
-- Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r251 (caso text, ok boolean, detalle text);
grant all on r251 to authenticated;

do $$
declare
  v_a uuid := gen_random_uuid();   -- admin retador (escribe)
  v_b uuid := gen_random_uuid();   -- admin retado
  v_cap uuid := gen_random_uuid(); -- capitán retado, con permiso
  v_sin uuid := gen_random_uuid(); -- capitán retador, sin permiso
  v_del uuid := gen_random_uuid(); -- jugador con permiso delegado
  v_jug uuid := gen_random_uuid(); -- jugador corriente
  v_c1 uuid; v_c2 uuid; v_ch uuid; v_n int; r record;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r251-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_a, v_b, v_cap, v_sin, v_del, v_jug]) u;

  insert into public.clubs (nombre, slug, created_by)
  values ('R251 A ' || left(v_a::text, 8), 'r251a-' || left(v_a::text, 8), v_a) returning id into v_c1;
  insert into public.clubs (nombre, slug, created_by)
  values ('R251 B ' || left(v_b::text, 8), 'r251b-' || left(v_b::text, 8), v_b) returning id into v_c2;
  insert into public.club_members (club_id, user_id, rol) values
    (v_c1, v_a, 'admin'), (v_c2, v_b, 'admin'), (v_c2, v_cap, 'capitan'),
    (v_c1, v_sin, 'capitan'), (v_c2, v_del, 'jugador'), (v_c2, v_jug, 'jugador')
  on conflict (club_id, user_id) do update set rol = excluded.rol;
  insert into public.club_role_permissions (club_id, rol, permiso) values
    (v_c2, 'capitan', 'chatClubs') on conflict (club_id, rol, permiso) do update set activo = true;
  delete from public.club_role_permissions where club_id = v_c1 and permiso = 'chatClubs';
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo)
  values (v_c2, v_del, 'chatClubs', true);
  insert into public.club_challenges (club_retador_id, club_retado_id, creado_por)
  values (v_c1, v_c2, v_a) returning id into v_ch;
  update public.club_challenges set estado = public.desafio_reglas() -> 'estados_activos' ->> 0
   where id = v_ch;
  delete from public.notifications where user_id in (v_a, v_b, v_cap, v_sin, v_del, v_jug);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  insert into public.messages (sender_id, challenge_id, content, mention_all)
  values (v_a, v_ch, 'confirmen', true);

  for r in select * from (values
      ('T1 admin rival', v_b, 1), ('T1 capitán', v_cap, 1), ('T2 delegado', v_del, 1),
      ('T3 jugador sin permiso', v_jug, 0), ('T4 capitán sin permiso', v_sin, 0),
      ('T1 quien escribe', v_a, 0)) t(caso, uid, esperado)
  loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.uid, 'role', 'authenticated')::text, true);
    select count(*) into v_n from public.notifications where data->>'threadKey' = 'challenge:' || v_ch;
    insert into r251 values (r.caso, v_n = r.esperado, v_n::text);
  end loop;

  reset role;
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r251 order by caso;
do $$ begin
  if exists (select 1 from r251 where ok is not true) then raise exception 'La migración 251 no cumple'; end if;
end $$;

rollback;
