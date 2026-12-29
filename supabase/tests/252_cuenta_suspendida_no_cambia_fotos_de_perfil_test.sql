-- =============================================================
-- FutFinder — pruebas de la migración 252 (suspensión y fotos de perfil).
--
--   F1  Suspendida: no pone foto ni portada nueva (mensaje de la 194).
--   F2  Sí puede quitarlas y editar el resto del perfil.
--   F3  No pisa un archivo suyo del bucket `avatars`.
--   F4  Sin suspensión (o vencida) todo funciona.
--
-- Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r252 (caso text, ok boolean, detalle text);
grant all on r252 to authenticated;

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v_n int; v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql; get diagnostics v_n = row_count;
    execute 'reset role'; v := 'ok:' || v_n;
  exception when others then execute 'reset role'; v := 'err:' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u_malo uuid := gen_random_uuid(); u_bien uuid := gen_random_uuid(); r text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'r252-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_malo, u_bien]) u;
  insert into public.profiles (id, username) select u, 'r252' || substr(replace(u::text, '-', ''), 1, 10)
    from unnest(array[u_malo, u_bien]) u on conflict (id) do nothing;
  update public.profiles set foto_url = 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/a.jpg', banner_url = 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/b.jpg' where id = u_malo;
  insert into storage.objects (bucket_id, name, owner)
  values ('avatars', u_malo || '/avatar-r252.jpg', u_malo), ('avatars', u_bien || '/avatar-r252.jpg', u_bien);
  insert into public.moderacion_suspensiones (user_id, hasta) values (u_malo, now() + interval '7 days');

  r := pg_temp.como(u_malo, format('update public.profiles set foto_url = %L where id = %L', 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/otra.jpg', u_malo));
  insert into r252 values ('F1 foto nueva', r like 'err:Tu cuenta está suspendida%', r);
  r := pg_temp.como(u_malo, format('update public.profiles set banner_url = %L where id = %L', 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/otra.jpg', u_malo));
  insert into r252 values ('F1b portada nueva', r like 'err:Tu cuenta está suspendida%', r);
  r := pg_temp.como(u_malo, format('update public.profiles set bio = %L, foto_url = %L where id = %L', 'hola', 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/a.jpg', u_malo));
  insert into r252 values ('F2 guardar sin cambiar la foto', r = 'ok:1', r);
  r := pg_temp.como(u_malo, format('update public.profiles set foto_url = null, banner_url = null where id = %L', u_malo));
  insert into r252 values ('F2b quitar', r = 'ok:1', r);
  r := pg_temp.como(u_malo, format('update storage.objects set metadata = %L where bucket_id = %L and name = %L', '{"size":1}', 'avatars', u_malo || '/avatar-r252.jpg'));
  insert into r252 values ('F3 no pisa su archivo', r = 'ok:0', r);
  r := pg_temp.como(u_bien, format('update storage.objects set metadata = %L where bucket_id = %L and name = %L', '{"size":1}', 'avatars', u_bien || '/avatar-r252.jpg'));
  insert into r252 values ('F4 sin suspensión pisa', r = 'ok:1', r);
  r := pg_temp.como(u_bien, format('update public.profiles set foto_url = %L where id = %L', 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/n.jpg', u_bien));
  insert into r252 values ('F4b sin suspensión cambia foto', r = 'ok:1', r);
  update public.moderacion_suspensiones set hasta = now() - interval '1 minute' where user_id = u_malo;
  r := pg_temp.como(u_malo, format('update public.profiles set foto_url = %L where id = %L', 'https://jvfoendzblkoxvwvommz.supabase.co/storage/v1/object/public/arnes/n.jpg', u_malo));
  insert into r252 values ('F4c vencida cambia foto', r = 'ok:1', r);
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r252 order by caso;
do $$ begin
  if exists (select 1 from r252 where ok is not true) then raise exception 'La migración 252 no cumple'; end if;
end $$;

rollback;
