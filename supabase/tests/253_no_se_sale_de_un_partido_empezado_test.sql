-- 253 (auditoría 67): de un partido que ya empezó no se sale, por ninguna de
-- las dos puertas; una solicitud pendiente sí se retira y antes del inicio
-- todo sigue igual. Termina en ROLLBACK.
begin;

create temp table f253 (org uuid, jug uuid, pend uuid, curso uuid, futuro uuid) on commit drop;
create temp table r253 (caso text, ok boolean, detalle text) on commit drop;
grant select on f253 to authenticated;
grant insert, select on r253 to authenticated;

do $$
declare f record;
begin
  insert into f253 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid()) returning * into f;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
      't253-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[f.org, f.jug, f.pend]) u;

  insert into public.matches (
    id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel,
    aprobacion, recordatorio_1h, pedir_asistencia
  )
  select id, f.org, 'Prueba 253', 'Región Metropolitana de Santiago', 'Ñuñoa',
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
  select * into strict f from f253;
  perform set_config('request.jwt.claims', json_build_object('sub', f.jug, 'role', 'authenticated')::text, true);

  r := public.leave_match_penalized(f.curso);
  insert into r253 values ('empezado: no se sale', (r->>'ok') = 'false', r::text);
  r := public.leave_match(f.curso)::jsonb;
  insert into r253 values ('empezado: tampoco por leave_match', (r->>'ok') = 'false', r::text);
  select count(*) into n from public.attendees where id_partido = f.curso and id_jugador = f.jug;
  insert into r253 values ('empezado: la inscripción queda', n = 1, n::text);
  r := public.leave_match_penalized(f.futuro);
  insert into r253 values ('antes del inicio se sale', (r->>'ok') = 'true', r::text);

  perform set_config('request.jwt.claims', json_build_object('sub', f.pend, 'role', 'authenticated')::text, true);
  r := public.leave_match_penalized(f.curso);
  insert into r253 values ('una solicitud pendiente se retira', (r->>'ok') = 'true', r::text);
end;
$$;
reset role;

do $$
declare malos text;
begin
  select string_agg(caso || ' -> ' || detalle, E'\n') into malos from r253 where not coalesce(ok, false);
  if malos is not null then raise exception E'253 FALLA:\n%', malos; end if;
  if (select count(*) from r253) <> 5 then raise exception '253: faltan casos'; end if;
  raise notice '253 OK';
end;
$$;
rollback;
