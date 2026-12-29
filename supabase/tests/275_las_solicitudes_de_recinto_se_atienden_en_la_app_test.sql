-- =============================================================
-- FutFinder — pruebas de la migración 275.
--
--   A1-A2  Quien no modera no ve la cola ni resuelve; sin sesión tampoco.
--   A3-A4  La cola trae nuevas y contactadas, no las cerradas, y sigue
--          trayendo las otras cuatro.
--   B1-B5  Contactar, autorizar (un solo permiso), repetir, descartar, y
--          quien ya no tiene cuenta.
--   C1     La salud deja de avisar cuando se atiende.
--
-- Cambia de rol como un usuario de verdad. Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r275 (caso text, ok boolean, detalle text);

create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then v := 'err:' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  m uuid := gen_random_uuid(); u uuid := gen_random_uuid(); v text; v_n int;
  s uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r275-' || x || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[m, u]) x;
  insert into public.profiles (id, username) select x, 'r275' || substr(replace(x::text, '-', ''), 1, 10) from unnest(array[m, u]) x
  on conflict (id) do nothing;
  insert into public.moderadores (user_id) values (m);
  delete from public.solicitudes_recinto;
  insert into public.solicitudes_recinto (id, solicitante_id, nombre_recinto, direccion, comuna, nombre_dueno, telefono, correo, estado, created_at)
  select s[g], case when g = 3 then null else u end, 'Recinto r275 ' || g, 'Calle 123', 'Ñuñoa', 'Persona de prueba',
         '+56900000000', 'r275@futfinder.test', case when g = 4 then 'descartada' else 'nueva' end, now() - interval '2 days'
    from generate_series(1, 4) g;

  v := pg_temp.como(u, 'select public.moderacion_cola()::text');
  insert into r275 values ('A1 quien no modera no lee la cola', v = 'err:NO_MODERA', v);
  v := pg_temp.como(u, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[1], 'autorizar'));
  insert into r275 values ('A2 ni se autoriza su propio recinto',
    v = 'err:NO_MODERA' and not has_function_privilege('anon', 'public.moderacion_resolver_solicitud(uuid,text,text)', 'execute')
    and not has_function_privilege('anon', 'public.moderacion_cola()', 'execute')
    and not exists (select 1 from public.autorizaciones_recinto where user_id = u), v);

  v := pg_temp.como(m, $q$select string_agg(x->>'nombre' || ':' || (x->>'tiene_cuenta'), ',' order by x->>'nombre')
                         from jsonb_array_elements(public.moderacion_cola()->'solicitudes_recinto') x$q$);
  insert into r275 values ('A3 la cola trae las pendientes y no las cerradas',
    v = 'Recinto r275 1:true,Recinto r275 2:true,Recinto r275 3:false', v);
  v := pg_temp.como(m, 'select count(*)::text from jsonb_object_keys(public.moderacion_cola())');
  insert into r275 values ('A4 están las cinco colas', v = '5', v);
  insert into r275 values ('C0 la salud las cuenta sin atender',
    public.salud_del_servidor()::text like '%Solicitudes de recinto sin atender: 3.%', null);

  v := pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[1], 'contactada'));
  insert into r275 values ('B1 contactada: sigue en la cola',
    v like '%"ok": true%' and pg_temp.como(m, $q$select jsonb_array_length(public.moderacion_cola()->'solicitudes_recinto')::text$q$) = '3', v);
  v := pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[1], 'autorizar'));
  select count(*) into v_n from public.autorizaciones_recinto where user_id = u and solicitud_id = s[1] and usada_at is null;
  insert into r275 values ('B2 autorizar da un permiso de un uso', v like '%"ok": true%' and v_n = 1
    and (select estado = 'aprobada' from public.solicitudes_recinto where id = s[1]), v);
  v := pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[1], 'autorizar'));
  select count(*) into v_n from public.autorizaciones_recinto where user_id = u;
  insert into r275 values ('B3 repetir no da otro', v like '%ya está resuelta%' and v_n = 1, v);
  v := pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[3], 'autorizar'));
  insert into r275 values ('B4 sin cuenta no se autoriza y no cambia nada', v like '%ya no tiene cuenta%'
    and (select estado = 'nueva' from public.solicitudes_recinto where id = s[3]), v);
  v := pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[2], 'inventada'));
  insert into r275 values ('B5 una decisión inventada se rechaza', v = 'err:DECISION_INVALIDA', v);

  perform pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[2], 'descartada'));
  perform pg_temp.como(m, format('select public.moderacion_resolver_solicitud(%L, %L)::text', s[3], 'contactada'));
  insert into r275 values ('C1 atendidas, la salud deja de avisar',
    public.salud_del_servidor()::text not like '%Solicitudes de recinto%', null);
end $$;

select case when ok then '✅' else '❌' end || ' ' || caso || coalesce(' — ' || detalle, '') from r275 order by caso;
do $$ begin
  if exists (select 1 from r275 where ok is not true) then raise exception 'FALLAN PRUEBAS DE LA 275'; end if;
end $$;
rollback;
