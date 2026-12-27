-- =============================================================
-- FutFinder — prueba de la migración 259: borrar un club con integrantes
-- no choca con el candado del último administrador, sea cual sea el orden
-- en que caigan las filas; salir siendo el único admin sigue bloqueado.
-- El admin tiene el uuid más bajo y entra primero, para que sea la primera
-- fila tanto en lectura secuencial como por índice. Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  u_admin uuid := '00000000-0000-4000-8000-000000000259';
  u_jug uuid := 'ffffffff-ffff-4fff-bfff-fffffffff259';
  v_club uuid; v_j jsonb; v_bloqueado boolean := false;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r259-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_admin, u_jug]) u;
  insert into public.profiles (id, username)
  values (u_admin, 'r259admin'), (u_jug, 'r259jug')
  on conflict (id) do update set username = excluded.username;

  insert into public.clubs (nombre, slug, created_by)
  values ('r259 club', 'r259-club', u_admin) returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_admin, 'admin') on conflict do nothing;
  insert into public.club_members (club_id, user_id, rol) values (v_club, u_jug, 'jugador');

  begin
    delete from public.club_members where club_id = v_club and user_id = u_admin;
  exception when raise_exception then v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'FALLÓ: el único admin pudo irse dejando gente'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_j := public.delete_club_as_admin(v_club);
  reset role;
  if not coalesce((v_j->>'success')::boolean, false) then raise exception 'FALLÓ borrar club: %', v_j; end if;
  if exists (select 1 from public.clubs where id = v_club) then raise exception 'FALLÓ: el club sigue'; end if;
  raise notice 'OK 259';
end $$;

rollback;
