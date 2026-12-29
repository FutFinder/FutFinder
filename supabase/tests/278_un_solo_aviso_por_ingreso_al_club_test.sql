-- 278: un solo aviso por persona cuando alguien entra al club, sea por
-- invitación, solicitud aprobada o enlace. Termina en ROLLBACK.
begin;

create temp table f278 (adm uuid, jug uuid, inv uuid, sol uuid, enl uuid, club uuid, tok text) on commit drop;
create temp table r278 (caso text, ok boolean, detalle text) on commit drop;
grant select on f278 to authenticated;

do $$
declare f record;
begin
  insert into f278 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid(), md5(random()::text)) returning * into f;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
      't278-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[f.adm, f.jug, f.inv, f.sol, f.enl]) u;
  update public.profiles set onboarding_completed = true where id in (f.adm, f.jug, f.inv, f.sol, f.enl);
  insert into public.clubs (id, nombre, slug) values (f.club, 'Prueba 278', 't278-' || f.club);
  insert into public.club_members (club_id, user_id, rol) values (f.club, f.adm, 'admin') on conflict do nothing;
  insert into public.club_members (club_id, user_id, rol) values (f.club, f.jug, 'jugador');
  insert into public.club_join_requests (club_id, user_id, tipo) values
    (f.club, f.inv, 'invitacion'), (f.club, f.sol, 'solicitud'), (f.club, f.enl, 'invitacion');
  insert into public.club_enlaces (club_id, token) values (f.club, f.tok);
  delete from public.notifications where user_id in (f.adm, f.jug);
end;
$$;

set local role authenticated;
do $$
declare f record; r jsonb;
begin
  select * into strict f from f278;
  perform set_config('request.jwt.claims', json_build_object('sub', f.inv, 'role', 'authenticated')::text, true);
  update public.club_join_requests set status = 'approved' where club_id = f.club and user_id = f.inv;
  perform set_config('request.jwt.claims', json_build_object('sub', f.adm, 'role', 'authenticated')::text, true);
  update public.club_join_requests set status = 'approved' where club_id = f.club and user_id = f.sol;
  -- Con una invitación pendiente entra por el enlace: nadie manda
  -- `club_invite_accepted`, así que «se unió» tiene que llegar igual.
  perform set_config('request.jwt.claims', json_build_object('sub', f.enl, 'role', 'authenticated')::text, true);
  r := public.unirse_al_club_por_enlace(f.tok);
  if (r->>'ok') is distinct from 'true' then raise exception '278: el enlace no funcionó: %', r; end if;
end;
$$;
reset role;

insert into r278
select v.caso, coalesce(n.tipos, '-') = v.esperado, coalesce(n.tipos, '-')
  from f278 f
  cross join lateral (values
    ('invitación: administrador', f.adm, f.inv, 'club_invite_accepted'),
    ('invitación: jugador', f.jug, f.inv, 'club_member_joined'),
    ('solicitud: quien la aprobó', f.adm, f.sol, '-'),
    ('solicitud: jugador', f.jug, f.sol, 'club_member_joined'),
    ('enlace: administrador', f.adm, f.enl, 'club_member_joined'),
    ('enlace: jugador', f.jug, f.enl, 'club_member_joined')
  ) v(caso, recibe, entra, esperado)
  left join lateral (
    select string_agg(type, ',' order by type) tipos from public.notifications
     where user_id = v.recibe and data->>'fromUserId' = v.entra::text) n on true;

do $$
declare malos text;
begin
  select string_agg(caso || ' -> ' || detalle, E'\n') into malos from r278 where not coalesce(ok, false);
  if malos is not null then raise exception E'278 FALLA:\n%', malos; end if;
  if (select count(*) from r278) <> 6 then raise exception '278: faltan casos'; end if;
  raise notice '278 OK';
end;
$$;
rollback;
