-- 288: la cuenta y el perfil. @usuario asignado, búsqueda literal, aviso al
-- cumplir 18 y exportación completa, con el rol `authenticated`. ROLLBACK.
begin;

create temp table r288 (caso text, ok boolean, detalle text) on commit drop;

create function pg_temp.intenta(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v_n int; v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql;
    get diagnostics v_n = row_count;
    v := 'ok:' || v_n;
  exception when others then v := 'err:' || sqlstate || ':' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.llama(p_uid uuid, p_expr text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute 'select (' || p_expr || ')::jsonb' into v;
  exception when others then v := jsonb_build_object('ok', false, 'error', sqlstate || ' ' || sqlerrm);
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

create function pg_temp.persona() returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't288-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r288 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;





-- La respuesta de una función, como esa persona y con ese nivel de sesión.
create function pg_temp.rpc(p_uid uuid, p_q text, p_aal text default 'aal1') returns text language plpgsql as $$
declare r text; v_d text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  set local role authenticated;
  begin
    execute p_q into r; r := coalesce(r, 'null');
  exception when others then
    get stacked diagnostics v_d = pg_exception_detail;
    r := 'err:' || sqlerrm || '|' || coalesce(v_d, '');
  end;
  reset role; return r;
end $$;

create function pg_temp.alta(p_nombre text) returns text language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't288-' || v || '@futfinder.test',
          jsonb_build_object('username', p_nombre), '{}', now(), now());
  return (select username from public.profiles where id = v);
end $$;

do $$
declare p uuid[]; r text; j jsonb; u text; c uuid := gen_random_uuid(); ver text; i int; todos boolean := true;
begin
  select array_agg(pg_temp.persona()) into p from generate_series(1, 5);
  update public.profiles set onboarding_completed = true, edad = 30 where id = any(p);

  -- ── 125 ──
  perform pg_temp.alta('zz_fernanda_gonzalez');
  for i in 1..11 loop
    u := pg_temp.alta('zz_fernanda_gonzalez');
    todos := todos and length(u) <= 20 and u ~ '^[A-Za-z0-9_]+$';
  end loop;
  perform pg_temp.caso('125 repetido y largo cabe en 20', todos and u is not null, u);
  u := pg_temp.alta('zz.diego-soto');
  perform pg_temp.caso('125 sin punto ni guion', u = 'zz_diego_soto', u);

  -- ── 133 ──
  update public.profiles set username = 'zzd_s288', privacy_visible_in_search = true where id = p[1];
  update public.profiles set username = 'zzdos288', privacy_visible_in_search = true where id = p[2];
  r := pg_temp.rpc(p[3], $q$select string_agg(username, ',' order by username) from public.buscar_jugadores('ZZD_S')$q$);
  perform pg_temp.caso('133 el guion bajo es un guion bajo', r = 'zzd_s288', r);
  r := pg_temp.rpc(p[3], $q$select count(*) from public.buscar_jugadores('%')$q$);
  perform pg_temp.caso('133 el % no trae a todos', r = '0', r);
  r := pg_temp.rpc(p[3], $q$select count(*) from public.buscar_jugadores('zzdos28')$q$);
  perform pg_temp.caso('133 la búsqueda normal sigue', r = '1', r);

  -- ── 128 ──
  update public.profiles set edad = 17 where id = p[4];
  update public.profiles set edad = 18 where id = p[4];
  perform pg_temp.caso('128 avisa una vez y sigue oculto', (select count(*) = 1 from public.notifications where user_id = p[4] and data ->> 'motivo' = 'cumplio_18')
    and not (select privacy_visible_in_search from public.profiles where id = p[4]));
  update public.profiles set edad = 19 where id = p[4];
  update public.profiles set edad = 31 where id = p[5];
  perform pg_temp.caso('128 a nadie más', (select count(*) = 1 from public.notifications where user_id = any(p) and data ->> 'motivo' = 'cumplio_18'));

  -- ── 131 ──
  perform set_config('request.jwt.claims', '', true); -- siembra el equipo, sin sesión
  insert into public.profile_photos (user_id, photo_url) values (p[1], 'https://ejemplo.test/a.jpg'), (p[2], 'https://ejemplo.test/b.jpg');
  insert into public.complejos (id, nombre, comuna, region, direccion, latitud, longitud) values (c, 'Recinto 288', 'Ñuñoa', 'Región Metropolitana de Santiago', 'Calle 1', -33.4, -70.6);
  insert into public.complejo_admins (complejo_id, user_id, rol) values (c, p[1], 'dueño'), (c, p[2], 'admin');
  insert into public.recinto_datos_pago (complejo_id, rut, numero_cuenta, banco) values (c, '76543210-3', '555444333', 'Banco')
    on conflict (complejo_id) do update set rut = excluded.rut, numero_cuenta = excluded.numero_cuenta;
  select version into ver from public.mandato_versiones order by exigible_desde desc limit 1;
  insert into public.recinto_mandatos (complejo_id, version, aceptado_por, titular_rut) values (c, ver, p[1], '76543210-3');
  j := pg_temp.rpc(p[1], 'select public.exportar_mis_datos()', 'aal2')::jsonb;
  perform pg_temp.caso('131 trae mis fotos y no otras', jsonb_array_length(j -> 'fotos_de_la_galeria') = 1 and j #>> '{fotos_de_la_galeria,0,direccion}' like '%a.jpg');
  perform pg_temp.caso('131 y los datos de pago y el acuerdo', j #>> '{datos_de_pago_de_tus_recintos,0,numero_cuenta}' = '555444333'
    and j #>> '{acuerdos_de_pago_que_aceptaste,0,version}' = ver and j #>> '{acuerdos_de_pago_que_aceptaste,0,titular_rut}' = '76543210-3');
  r := pg_temp.rpc(p[1], 'select public.exportar_mis_datos()');
  perform pg_temp.caso('131 sin los dos pasos dice que falta, sin mostrarlos', r::jsonb #>> '{datos_de_pago_de_tus_recintos,0,protegido}' = 'true'
    and r not like '%555444333%' and r not like '%76543210%');
  r := pg_temp.rpc(p[2], 'select public.exportar_mis_datos()', 'aal2');
  perform pg_temp.caso('131 quien sólo administra no los recibe', r::jsonb -> 'datos_de_pago_de_tus_recintos' = '[]'::jsonb and r not like '%555444333%');
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r288 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r288;
  if n > 0 then raise exception '288: % de % casos fallan', n, t; end if;
  raise notice '288: % casos pasan', t;
end $$;

rollback;
