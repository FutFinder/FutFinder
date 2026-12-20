-- =============================================================
-- Semilla para la prueba de carga local (scripts/carga-local.mjs).
--
-- SÓLO PARA LA BASE LOCAL. Crea 200 usuarios `vu-NNN@carga.test`, 20 clubes
-- de 10 integrantes (el primero es admin), un partido abierto por club con
-- sus 10 inscritos, 60 mensajes por chat de club (o más: ver `historial`) y amistades en cadena.
--
-- Se corre con:
--   docker exec -i supabase_db_futfinder-local psql -U postgres -v ON_ERROR_STOP=1 < scripts/carga-local-semilla.sql
-- Con meses de historial: agregar `-v historial=200` (mensajes por persona;
-- 200 son 2.000 por club y 40.000 en total).
-- Es idempotente: primero borra lo que haya dejado una corrida anterior.
-- =============================================================

\if :{?historial}
\else
\set historial 6
\endif

begin;

-- Nunca en producción: la base local no tiene el registro de migraciones
-- de Supabase y la de producción sí.
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    raise exception 'Esta semilla es sólo para la base local';
  end if;
end $$;

-- ── Limpieza de una corrida anterior ──────────────────────────
delete from public.messages where club_id in (select id from public.clubs where slug like 'carga-local-%');
delete from public.matches where titulo like 'Carga local %';
delete from public.clubs where slug like 'carga-local-%';
delete from auth.users where email like 'vu-%@carga.test';

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
  email_change_token_new, recovery_token)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
  format('vu-%s@carga.test', lpad(g::text, 3, '0')), 'x', now(), now(), now(),
  '{"provider":"email","providers":["email"]}', '{}', '', '', '', ''
  from generate_series(1, 200) g;

insert into public.profiles (id, username, onboarding_completed, region, comuna)
select id, replace(split_part(email, '@', 1), '-', '_'), true, 'Región Metropolitana de Santiago', 'Providencia'
  from auth.users where email like 'vu-%@carga.test'
on conflict (id) do update set username = excluded.username, onboarding_completed = true;

create temp table vu on commit drop as
select id, (row_number() over (order by email))::int as n from auth.users where email like 'vu-%@carga.test';

insert into public.clubs (id, nombre, slug, created_by, region, comuna)
select gen_random_uuid(), 'Club Carga ' || c, 'carga-local-' || c, (select id from vu where n = (c - 1) * 10 + 1),
       'Región Metropolitana de Santiago', 'Providencia'
  from generate_series(1, 20) c;

create temp table club_vu on commit drop as
select cl.id as club_id, v.id as user_id, v.n, ((v.n - 1) % 10) = 0 as es_admin
  from public.clubs cl
  join vu v on cl.slug = 'carga-local-' || ((v.n - 1) / 10 + 1);

insert into public.club_members (club_id, user_id, rol)
select club_id, user_id, case when es_admin then 'admin' else 'jugador' end from club_vu
on conflict (club_id, user_id) do nothing;

insert into public.matches (id_organizador, titulo, comuna, region, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, estado)
select user_id, 'Carga local ' || n, 'Providencia', 'Región Metropolitana de Santiago', 'Cancha carga',
       -33.42, -70.61, now() + interval '3 days', 60, 14, 14, 'abierto'
  from club_vu where es_admin;

insert into public.attendees (id_partido, id_jugador, estado)
select m.id, cv.user_id, 'inscrito'
  from public.matches m
  join club_vu adm on adm.user_id = m.id_organizador and adm.es_admin
  join club_vu cv on cv.club_id = adm.club_id
 where m.titulo like 'Carga local %'
on conflict (id_partido, id_jugador) do nothing;

-- Los mensajes, con los disparadores apagados: el límite de uso (60 por
-- minuto por persona) rechazaría la semilla y fija `created_at` en now().
set local session_replication_role = replica;
insert into public.messages (sender_id, club_id, content, created_at)
select cv.user_id, cv.club_id, 'Mensaje de carga ' || g, now() - (g || ' minutes')::interval
  from club_vu cv, generate_series(1, :historial) g;

set local session_replication_role = origin;

insert into public.friendships (requester_id, addressee_id, status)
select a.id, b.id, 'accepted' from vu a join vu b on b.n = a.n + 1
on conflict do nothing;

commit;

select count(*) as usuarios from auth.users where email like 'vu-%@carga.test';
