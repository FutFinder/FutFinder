-- 277: a la sexta vez en el día no se puede volver a pedir el mismo cupo, ni
-- llega otro aviso; otro partido y otra persona siguen libres. ROLLBACK.
begin;

create temp table f277 (org uuid, jug uuid, otro uuid, uno uuid, dos uuid) on commit drop;
create temp table r277 (caso text, ok boolean, detalle text) on commit drop;
grant select on f277 to authenticated;
grant insert, select on r277 to authenticated;

do $$
declare f record;
begin
  insert into f277 values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid()) returning * into f;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
      't277-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[f.org, f.jug, f.otro]) u;

  insert into public.matches (
    id, id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud,
    hora, duracion_min, cupos_totales, cupos_disponibles, precio_cuota, nivel,
    aprobacion, recordatorio_1h, pedir_asistencia
  )
  select id, f.org, 'Prueba 277', 'Región Metropolitana de Santiago', 'Ñuñoa',
    'Cancha ficticia ' || id, -33.45, -70.66, h, 60, 5, 5, 0, 'recreativo',
    'manual', false, false
  from (values (f.uno, now() + interval '40 days'), (f.dos, now() + interval '41 days')) v(id, h);
end;
$$;

set local role authenticated;
do $$
declare f record; r jsonb; i int; v_err text;
begin
  select * into strict f from f277;
  perform set_config('request.jwt.claims', json_build_object('sub', f.jug, 'role', 'authenticated')::text, true);
  for i in 1..5 loop
    r := public.request_join(f.uno);
    insert into r277 values ('pide ' || i, (r->>'ok') = 'true', r::text);
    perform public.cancel_join_request(f.uno);
  end loop;
  begin
    r := public.request_join(f.uno);
    insert into r277 values ('la sexta se frena', false, r::text);
  exception when others then
    get stacked diagnostics v_err = pg_exception_detail;
    insert into r277 values ('la sexta se frena', v_err = 'RATE_LIMIT', sqlerrm);
  end;
  r := public.request_join(f.dos);
  insert into r277 values ('otro partido sigue libre', (r->>'ok') = 'true', r::text);

  perform set_config('request.jwt.claims', json_build_object('sub', f.otro, 'role', 'authenticated')::text, true);
  r := public.request_join(f.uno);
  insert into r277 values ('otra persona sigue libre', (r->>'ok') = 'true', r::text);
end;
$$;
reset role;

insert into r277
select 'la sexta no avisa', count(*) = 5, count(*)::text
  from f277 f join public.notifications n on n.user_id = f.org and n.type = 'join_request'
   and n.data->>'matchId' = f.uno::text and n.data->>'playerId' = f.jug::text;

do $$
declare malos text;
begin
  select string_agg(caso || ' -> ' || detalle, E'\n') into malos from r277 where not coalesce(ok, false);
  if malos is not null then raise exception E'277 FALLA:\n%', malos; end if;
  if (select count(*) from r277) <> 9 then raise exception '277: faltan casos'; end if;
  raise notice '277 OK';
end;
$$;
rollback;
