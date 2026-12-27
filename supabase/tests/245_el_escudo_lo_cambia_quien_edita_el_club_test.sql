-- =============================================================
-- FutFinder — pruebas de la migración 245 (auditoría profunda, #90).
--
-- Las políticas de Storage de `club-logos` miran el permiso `editClub`,
-- igual que `clubs_update`. Se escribe en storage.objects como
-- `authenticated`: subir, leer (lo exige el upsert), reemplazar y borrar.
--
--   B1  Capitán CON editClub: sube, ve, reemplaza y borra.
--   B2  Jugador sin permiso: nada de eso.
--   B3  El administrador sigue pudiendo.
--   B4  Con el permiso de OTRO club no se escribe en éste.
-- =============================================================

begin;

create temp table r245 (caso text, ok boolean, detalle text);
grant all on r245 to authenticated;

-- El borrado directo de storage.objects lo bloquea un disparador de Storage;
-- la API lo habilita con este ajuste.
select set_config('storage.allow_delete_query', 'true', true);

create function pg_temp.puede(p_quien uuid, p_ruta text) returns text
language plpgsql as $f$
declare v_sube int := 0; v_ve int := 0; v_cambia int := 0; v_borra int := 0;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', p_quien, 'role', 'authenticated')::text, true);
  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('club-logos', p_ruta, p_quien::text);
    v_sube := 1;
  exception when insufficient_privilege then v_sube := 0;
  end;
  execute 'reset role';
  if v_sube = 0 then
    insert into storage.objects (bucket_id, name) values ('club-logos', p_ruta);
  end if;
  execute 'set local role authenticated';
  select count(*) into v_ve from storage.objects where bucket_id = 'club-logos' and name = p_ruta;
  update storage.objects set metadata = '{}'::jsonb where bucket_id = 'club-logos' and name = p_ruta;
  get diagnostics v_cambia = row_count;
  delete from storage.objects where bucket_id = 'club-logos' and name = p_ruta;
  get diagnostics v_borra = row_count;
  execute 'reset role';
  delete from storage.objects where bucket_id = 'club-logos' and name = p_ruta;
  return format('%s%s%s%s', v_sube, v_ve, v_cambia, v_borra);
end $f$;

do $$
declare
  v_admin uuid := gen_random_uuid();
  v_cap uuid := gen_random_uuid();
  v_jug uuid := gen_random_uuid();
  v_admin_b uuid := gen_random_uuid();
  v_a uuid; v_b uuid; v_r text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r245-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_admin, v_cap, v_jug, v_admin_b]) u;

  insert into public.clubs (nombre, slug, created_by)
  values ('r245 club A', 'r245-a-' || substr(v_admin::text, 1, 8), v_admin) returning id into v_a;
  insert into public.clubs (nombre, slug, created_by)
  values ('r245 club B', 'r245-b-' || substr(v_admin_b::text, 1, 8), v_admin_b) returning id into v_b;
  insert into public.club_members (club_id, user_id, rol) values
    (v_a, v_admin, 'admin'), (v_a, v_cap, 'capitan'), (v_a, v_jug, 'jugador'), (v_b, v_admin_b, 'admin');
  delete from public.club_member_permission_overrides where club_id in (v_a, v_b);
  update public.club_role_permissions set activo = false where club_id in (v_a, v_b) and permiso = 'editClub';
  insert into public.club_member_permission_overrides (club_id, user_id, permiso, activo)
  values (v_a, v_cap, 'editClub', true);

  v_r := pg_temp.puede(v_cap, v_a || '/logo.jpg');
  insert into r245 values ('B1 capitan con editClub', v_r = '1111', v_r);
  v_r := pg_temp.puede(v_jug, v_a || '/logo.jpg');
  insert into r245 values ('B2 jugador sin permiso', v_r = '0000', v_r);
  v_r := pg_temp.puede(v_admin, v_a || '/banner.jpg');
  insert into r245 values ('B3 administrador', v_r = '1111', v_r);
  v_r := pg_temp.puede(v_cap, v_b || '/logo.jpg');
  insert into r245 values ('B4 no escribe en otro club', v_r = '0000', v_r);
end $$;

select caso, ok, detalle from r245 order by caso;
do $$ begin
  if exists (select 1 from r245 where not ok) or (select count(*) from r245) <> 4 then
    raise exception 'FALLA r245';
  end if;
end $$;

rollback;
