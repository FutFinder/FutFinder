-- 258 (auditoría 52, 79 y 80). Termina en ROLLBACK.
begin;

create temp table f258 (org uuid, jug uuid, otro uuid, curso uuid, manual uuid, futuro uuid, luego uuid) on commit drop;
create temp table r258 (caso text, ok boolean, detalle text) on commit drop;
grant select on f258 to authenticated;
grant insert, select on r258 to authenticated;

do $$
declare f record;
begin
  insert into f258 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid()) returning * into f;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
      't258-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[f.org, f.jug, f.otro]) u;

  insert into public.matches (
    id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel,
    aprobacion, recordatorio_1h, pedir_asistencia
  )
  select id, f.org, 'Prueba 258', 'Región Metropolitana de Santiago', 'Ñuñoa',
    'Cancha ficticia ' || id, -33.45, -70.66, h, 60, 5, 5, 0, 'recreativo', ap, false, false
  from (values (f.curso, now() + interval '40 days', 'inmediata'), (f.manual, now() + interval '41 days', 'manual'),
               (f.futuro, now() + interval '42 days', 'inmediata'), (f.luego, now() + interval '43 days', 'manual')) v(id, h, ap);
  -- Se mueven después: no se puede crear un partido en el pasado.
  update public.matches set hora = now() - interval '3 hours' where id = f.curso;
  update public.matches set hora = now() - interval '6 hours' where id = f.manual;
end;
$$;

-- 80: entrar o pedir cupo, antes y después del inicio.
set local role authenticated;
do $$
declare f record; r jsonb;
begin
  select * into strict f from f258;
  perform set_config('request.jwt.claims', json_build_object('sub', f.jug, 'role', 'authenticated')::text, true);
  r := public.join_match(f.curso)::jsonb;
  insert into r258 values ('empezado: no se entra', r->>'reason' = 'Este partido ya comenzó', r::text);
  r := public.request_join(f.manual);
  insert into r258 values ('empezado: no se pide cupo', r->>'reason' = 'Este partido ya comenzó', r::text);
  r := public.join_match(f.futuro)::jsonb;
  insert into r258 values ('antes del inicio se entra', (r->>'ok') = 'true', r::text);
  r := public.request_join(f.luego);
  insert into r258 values ('antes del inicio se pide cupo', (r->>'ok') = 'true', r::text);
end;
$$;
reset role;

-- 79: confirmar por GPS y salirse no deja la asistencia sumada.
do $$
declare f record;
begin
  select * into strict f from f258;
  update public.matches set hora = now() + interval '20 minutes' where id = f.futuro;
  update public.profiles set asistencias_confirmadas = 4 where id = f.jug;
end;
$$;
set local role authenticated;
do $$
declare f record; r jsonb; n int;
begin
  select * into strict f from f258;
  perform set_config('request.jwt.claims', json_build_object('sub', f.jug, 'role', 'authenticated')::text, true);
  r := public.confirm_attendance_gps(f.futuro, -33.45, -70.66)::jsonb;
  select asistencias_confirmadas into n from public.profiles where id = f.jug;
  insert into r258 values ('confirmar por GPS suma', (r->>'ok') = 'true' and n = 5, r::text || ' ' || n);
  r := public.leave_match_penalized(f.futuro);
  select asistencias_confirmadas into n from public.profiles where id = f.jug;
  insert into r258 values ('salirse la descuenta', (r->>'ok') = 'true' and n = 4, r::text || ' ' || n);
end;
$$;
reset role;

do $$
declare f record; n int;
begin
  select * into strict f from f258;
  delete from public.attendees where id_partido = f.luego and id_jugador = f.jug;
  select asistencias_confirmadas into n from public.profiles where id = f.jug;
  insert into r258 values ('una inscripción sin GPS no descuenta', n = 4, n::text);

  insert into public.attendees (id_partido, id_jugador, estado) values (f.futuro, f.jug, 'inscrito');
  update public.attendees set estado = 'confirmado_gps' where id_partido = f.futuro and id_jugador = f.jug;
  delete from public.matches where id = f.futuro;
  select asistencias_confirmadas into n from public.profiles where id = f.jug;
  insert into r258 values ('borrar el partido entero no descuenta', n = 4, n::text);
end;
$$;

-- 52: el aviso agrupado toma la hora del último mensaje.
do $$
declare f record; v record; n int;
begin
  select * into strict f from f258;
  -- El remitente se firma con la sesión.
  perform set_config('request.jwt.claims', json_build_object('sub', f.otro, 'role', 'authenticated')::text, true);
  insert into public.friendships (requester_id, addressee_id, status) values (f.otro, f.jug, 'accepted');
  insert into public.messages (sender_id, receiver_id, content) values (f.otro, f.jug, 'uno');
  update public.notifications set created_at = now() - interval '1 day' where user_id = f.jug and type = 'message_new';
  insert into public.messages (sender_id, receiver_id, content) values (f.otro, f.jug, 'dos');
  select count(*) into n from public.notifications where user_id = f.jug and type = 'message_new';
  select * into v from public.notifications where user_id = f.jug and type = 'message_new' limit 1;
  insert into r258 values ('el aviso agrupado sube', n = 1 and v.created_at = now() and (v.data->>'msgCount')::int = 2,
    n || ' ' || coalesce(v.created_at::text, 'nulo'));
end;
$$;

do $$
declare malos text;
begin
  select string_agg(caso || ' -> ' || detalle, E'\n') into malos from r258 where not coalesce(ok, false);
  if malos is not null then raise exception E'258 FALLA:\n%', malos; end if;
  if (select count(*) from r258) <> 9 then raise exception '258: faltan casos'; end if;
  raise notice '258 OK';
end;
$$;
rollback;
