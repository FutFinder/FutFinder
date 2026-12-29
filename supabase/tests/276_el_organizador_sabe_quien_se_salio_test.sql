-- 276: quien organiza recibe un aviso cuando alguien libera su cupo; retirar
-- una solicitud pendiente no avisa. Termina en ROLLBACK.
begin;

create temp table f276 (org uuid, jug uuid, pend uuid, curso uuid, futuro uuid) on commit drop;
create temp table r276 (caso text, ok boolean, detalle text) on commit drop;
grant select on f276 to authenticated;
grant insert, select on r276 to authenticated;

do $$
declare f record;
begin
  insert into f276 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid()) returning * into f;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
      't276-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[f.org, f.jug, f.pend]) u;

  insert into public.matches (
    id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel,
    aprobacion, recordatorio_1h, pedir_asistencia
  )
  select id, f.org, 'Prueba 276', 'Región Metropolitana de Santiago', 'Ñuñoa',
    'Cancha ficticia ' || id, -33.45, -70.66, h, 60, 5, 5, 0, 'recreativo',
    'inmediata', false, false
  from (values (f.curso, now() + interval '40 days'), (f.futuro, now() + interval '41 days')) v(id, h);

  insert into public.attendees (id_partido, id_jugador, estado) values
    (f.curso, f.jug, 'inscrito'), (f.futuro, f.jug, 'inscrito'), (f.curso, f.pend, 'pendiente');
  -- Se mueve después: no se puede crear un partido en el pasado.
  update public.matches set hora = now() - interval '10 minutes' where id = f.curso;
end;
$$;

set local role authenticated;
do $$
declare f record; r jsonb; n int;
begin
  select * into strict f from f276;
  perform set_config('request.jwt.claims', json_build_object('sub', f.jug, 'role', 'authenticated')::text, true);

  r := public.leave_match_penalized(f.futuro);
  insert into r276 values ('se sale', (r->>'ok') = 'true', r::text);

  perform set_config('request.jwt.claims', json_build_object('sub', f.pend, 'role', 'authenticated')::text, true);
  r := public.leave_match_penalized(f.curso);
  insert into r276 values ('la solicitud se retira', (r->>'ok') = 'true', r::text);
end;
$$;
reset role;

insert into r276
select 'un solo aviso, al organizador y con destino', count(*) = 1 and bool_and(
    n.user_id = f.org and n.title like '% salió de tu partido'
    and n.data->>'matchId' = f.futuro::text and n.data->>'playerId' = f.jug::text), count(*)::text
  from f276 f join public.notifications n
    on n.type = 'match_left' and n.data->>'matchId' in (f.futuro::text, f.curso::text);

do $$
declare malos text;
begin
  select string_agg(caso || ' -> ' || detalle, E'\n') into malos from r276 where not coalesce(ok, false);
  if malos is not null then raise exception E'276 FALLA:\n%', malos; end if;
  if (select count(*) from r276) <> 3 then raise exception '276: faltan casos'; end if;
  raise notice '276 OK';
end;
$$;
rollback;
