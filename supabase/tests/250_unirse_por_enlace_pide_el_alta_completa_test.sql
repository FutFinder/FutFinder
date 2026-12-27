-- =============================================================
-- 250 · Unirse por enlace pide el alta terminada. Corre como `authenticated`
-- y termina con `rollback`: si llega al final dice '250: N/N casos OK'.
-- =============================================================

begin;

create temp table r250 (caso text, ok boolean, detalle text);
grant all on r250 to authenticated, anon;

create or replace function pg_temp.como(p_uid uuid, p_sql text, p_rol text default 'authenticated')
returns json language plpgsql as $$
declare v json;
begin
  if p_uid is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_rol, 'aal', 'aal1')::text, true);
  else
    perform set_config('request.jwt.claims', json_build_object('role', p_rol)::text, true);
  end if;
  execute format('set local role %I', p_rol);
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
  u_admin uuid := gen_random_uuid(); u_medias uuid := gen_random_uuid();
  v_club uuid; v_tok text; v_j json;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r250-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_admin, u_medias]) u;
  insert into public.profiles (id, username)
  select u, 'r250' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_admin, u_medias]) u
  on conflict (id) do nothing;
  update public.profiles set onboarding_completed = false where id = u_medias;

  insert into public.clubs (nombre, slug, created_by)
  values ('r250 club ' || left(u_admin::text, 8), 'r250-club-' || left(u_admin::text, 8), u_admin)
  returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_admin, 'admin') on conflict do nothing;

  v_j := pg_temp.como(u_admin, format('select to_json(public.enlace_de_invitacion_club(%L))', v_club));
  v_tok := v_j #>> '{}';

  v_j := pg_temp.como(u_medias, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok));
  insert into r250 values ('A1 con el alta a medias no entra',
    (v_j->>'ok')::boolean is false and v_j->>'reason' like 'Termina de crear%'
      and not exists (select 1 from public.club_members where club_id = v_club and user_id = u_medias), v_j::text);

  update public.profiles set onboarding_completed = true where id = u_medias;
  v_j := pg_temp.como(u_medias, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok));
  insert into r250 values ('A2 con el alta terminada entra',
    (v_j->>'ok')::boolean and exists (select 1 from public.club_members where club_id = v_club and user_id = u_medias), v_j::text);

  insert into r250 values ('A3 anon sigue sin poder',
    pg_temp.como(null, format('select public.unirse_al_club_por_enlace(%L)::json', v_tok), 'anon')->>'error' = '42501', '');
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r250 where ok is not true;
  select count(*) into v_total from r250;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 250:\n%', v_n, v_total, v_mal;
  end if;
  raise notice '250: %/% casos OK', v_total, v_total;
end $$;

rollback;
