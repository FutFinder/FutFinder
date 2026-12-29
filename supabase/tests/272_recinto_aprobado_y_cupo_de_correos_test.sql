-- =============================================================
-- FutFinder — pruebas de la migración 272, llamando como `authenticated`.
-- Termina en ROLLBACK.
-- =============================================================
begin;

create temp table r272 (caso text, ok boolean, detalle text);

create function pg_temp.como(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute p_sql into v;
    v := coalesce(v, 'ok');
  exception when others then v := sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
-- Cuántos correos deja pasar a una persona que llama p_veces seguidas.
create function pg_temp.pasan(p_uid uuid, p_fn text, p_veces int) returns int language plpgsql as $$
declare n int := 0;
begin
  for i in 1..p_veces loop
    if pg_temp.como(p_uid, format('select public.%I()::text', p_fn)) = 'true' then n := n + 1; end if;
  end loop;
  return n;
end $$;

do $$
declare
  d uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); g uuid[];
  c_ok uuid := gen_random_uuid(); c_nuevo uuid := gen_random_uuid(); c_n uuid := gen_random_uuid();
  v text; n int; x record; u uuid;
begin
  select array_agg(gen_random_uuid()) into g from generate_series(1, 12);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', z, 'authenticated', 'authenticated',
         'r272-' || z || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(g || d || ad) z;

  insert into public.complejos (id, nombre, direccion, comuna, region, latitud, longitud, publicado, aprobado_futfinder)
  values (c_ok, 'Recinto aprobado', 'Calle 1', 'Santiago', 'Metropolitana', -33.45, -70.66, true, true),
         (c_nuevo, 'Recinto en armado', 'Calle 2', 'Santiago', 'Metropolitana', -33.45, -70.66, false, false);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min)
  values (c_n, c_ok, 'Cancha 1', 'futbol_5', 20000, 60);
  insert into public.complejo_admins (complejo_id, user_id, rol) values
    (c_ok, d, 'dueño'), (c_nuevo, d, 'dueño'), (c_ok, ad, 'admin');

  -- ── A. El nombre y la dirección se aprueban una vez ──
  for x in select * from (values
    ('A1 el dueño no renombra un recinto aprobado', c_ok, '''Otro nombre'', null, null, null', false),
    ('A2 ni le cambia la dirección', c_ok, 'null, null, ''Otra calle 99'', null', false),
    ('A3 sí cambia la descripción', c_ok, 'null, ''Descripción nueva'', null, null', true),
    ('A4 mandar el mismo nombre no molesta', c_ok, '''Recinto aprobado'', ''Otra más'', ''Calle 1'', null', true),
    ('A5 antes de aprobarse se puede renombrar', c_nuevo, '''Nombre corregido'', null, ''Calle 3'', null', true)
  ) t(caso, complejo, args, pasa)
  loop
    v := pg_temp.como(d, format('select public.admin_actualizar_complejo(%L, %s)::text', x.complejo, x.args));
    insert into r272 values (x.caso,
      case when x.pasa then v in ('ok', '') else v like '%recinto aprobado los cambia el equipo%' end, v);
  end loop;
  insert into r272 select 'A6 el aprobado quedó como estaba',
    nombre = 'Recinto aprobado' and direccion = 'Calle 1' and descripcion = 'Otra más', nombre || ' / ' || direccion
    from public.complejos where id = c_ok;
  insert into r272 select 'A7 el que está en armado sí cambió',
    nombre = 'Nombre corregido' and direccion = 'Calle 3', nombre || ' / ' || direccion
    from public.complejos where id = c_nuevo;
  v := pg_temp.como(ad, format('select public.admin_actualizar_complejo(%L, ''Intruso'')::text', c_ok));
  insert into r272 values ('A8 sin permiso de ficha sigue respondiendo eso', v like 'No tienes permiso%', v);
  update public.complejos set nombre = 'Lo cambió el equipo', comuna = 'Ñuñoa' where id = c_ok;
  insert into r272 select 'A9 el equipo sí puede, por SQL', nombre = 'Lo cambió el equipo', nombre
    from public.complejos where id = c_ok;

  -- ── B. Lo que el dueño ya reparte no cambió: el día a día no es un permiso (83) ──
  v := pg_temp.como(ad, format(
    'select public.admin_crear_bloqueo(%L, current_date + 3, ''10:00'', ''11:00'')::text', c_n));
  insert into r272 values ('B1 un administrador sin permisos sigue ocupando una hora', v ~ '^[0-9a-f-]{36}$', v);

  -- ── C. Correos por persona ──
  delete from public.rate_limit_hits where cubo like '%\_correo%';
  n := pg_temp.pasan(g[1], 'limite_correo_de_reporte', 8);
  insert into r272 values ('C1 reportes: 5 por hora y persona', n = 5, n::text);
  n := pg_temp.pasan(g[1], 'limite_correo_de_solicitud', 8);
  insert into r272 values ('C2 solicitudes: 3 por hora y persona', n = 3, n::text);
  -- Pasa la hora: se borra sólo el contador por hora.
  delete from public.rate_limit_hits where clave = g[1]::text and cubo in ('reporte_correo', 'solicitud_correo');
  n := pg_temp.pasan(g[1], 'limite_correo_de_reporte', 8);
  insert into r272 values ('C3 reportes: 8 al día y persona', n = 3, n::text);
  delete from public.rate_limit_hits where clave = g[1]::text and cubo in ('reporte_correo', 'solicitud_correo');
  n := pg_temp.pasan(g[1], 'limite_correo_de_solicitud', 8);
  insert into r272 values ('C4 solicitudes: 5 al día y persona', n = 2, n::text);

  -- ── D. Correos entre todos: muchas cuentas no vacían el cupo del código ──
  n := 0;
  foreach u in array g[2:12] loop n := n + pg_temp.pasan(u, 'limite_correo_de_reporte', 5); end loop;
  insert into r272 values ('D1 reportes: 15 al día entre todos', n = 15 - 8, n::text);
  n := 0;
  foreach u in array g[2:12] loop n := n + pg_temp.pasan(u, 'limite_correo_de_solicitud', 5); end loop;
  insert into r272 values ('D2 solicitudes: 15 al día, en su propio cupo', n = 15 - 5, n::text);

  -- ── E. Quién puede llamar qué ──
  insert into r272 values ('E1 anon no, authenticated sí; el interno, nadie',
    not has_function_privilege('anon', 'public.limite_correo_de_solicitud()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.limite_correo_de_solicitud()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.limite_correo_de_reporte()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.limite_correo_de_reporte()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._cupo_de_correo(text,integer,integer,integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public._cupo_de_correo(text,integer,integer,integer)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.tg_recinto_aprobado()', 'EXECUTE'), '');
end $$;

select case when ok then 'ok   ' else 'FALLA' end || ' ' || caso || ' [' || coalesce(detalle, '∅') || ']' from r272;

do $$
declare n int; f int;
begin
  select count(*), count(*) filter (where ok is not true) into n, f from r272;
  if f > 0 or n <> 17 then raise exception '272: % fallas de % casos (se esperaban 17)', f, n; end if;
  raise notice '272: % casos OK', n;
end $$;

rollback;
