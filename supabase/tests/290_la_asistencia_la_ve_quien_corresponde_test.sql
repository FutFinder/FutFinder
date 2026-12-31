-- 290: la asistencia de un partido la ve quien corresponde. Cada lectura va
-- con el rol `authenticated`. Termina en ROLLBACK.
begin;

create temp table r290 (caso text, ok boolean, detalle text) on commit drop;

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
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 't290-' || u || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '');
  return u;
end $$;

create function pg_temp.caso(p text, p_ok boolean, p_det text default '') returns void language sql as
$$ insert into r290 values (p, coalesce(p_ok, false), coalesce(p_det, '')) $$;

-- Cuántas filas ve esa persona.
create function pg_temp.ve(p_uid uuid, p_desde text) returns int language sql as
$$ select ((pg_temp.llama(p_uid, '(select to_jsonb(count(*)) from ' || p_desde || ')')) #>> '{}')::int $$;

do $$
declare
  org uuid := pg_temp.persona(); juan uuid := pg_temp.persona(); tarde uuid := pg_temp.persona(); falto uuid := pg_temp.persona();
  otro uuid := pg_temp.persona(); espera uuid := pg_temp.persona(); oculto uuid := pg_temp.persona();
  cap uuid := pg_temp.persona(); riv uuid := pg_temp.persona();
  ca uuid := gen_random_uuid(); cb uuid := gen_random_uuid();
  m uuid := gen_random_uuid(); mv uuid := gen_random_uuid(); mx uuid := gen_random_uuid(); mc uuid := gen_random_uuid();
  marcadas text; n int; r jsonb; v uuid;
begin
  -- Se siembra sin disparadores: son partidos ya jugados.
  set local session_replication_role = replica;
  update public.profiles set onboarding_completed = true, privacy_visible_in_search = true
   where id in (org, juan, tarde, falto, otro, espera, cap, riv);
  update public.profiles set privacy_visible_in_search = false where id = oculto;
  insert into public.clubs (id, nombre, slug, created_by) values
    (ca, 'Local 290', 'local-290-' || ca, cap), (cb, 'Visita 290', 'visita-290-' || cb, riv);
  insert into public.club_members (club_id, user_id, rol) values (ca, cap, 'admin'), (cb, riv, 'admin');
  insert into public.matches (id, id_organizador, titulo, comuna, cancha_nombre, latitud, longitud, hora, cupos_totales, cupos_disponibles, estado, club_local_id, club_visitante_id) values
    (m,  org, 'Jugado 290',    'Ñuñoa', 'Cancha', -33.4, -70.6, now() - interval '1 day',  10, 6, 'finalizado', null, null),
    (mv, org, 'Por jugar 290', 'Ñuñoa', 'Cancha', -33.4, -70.6, now() + interval '1 day',  10, 8, 'abierto', null, null),
    (mx, org, 'Cancelado 290', 'Ñuñoa', 'Cancha', -33.4, -70.6, now() - interval '2 days', 10, 9, 'cancelado', null, null),
    (mc, cap, 'Clubes 290',    'Ñuñoa', 'Cancha', -33.4, -70.6, now() - interval '1 day',  10, 9, 'finalizado', ca, cb);
  insert into public.attendees (id_partido, id_jugador, estado, asistencia, club_id, origen) values
    (m, juan, 'confirmado_gps', 'asistio', null, 'legado'), (m, tarde, 'confirmado_gps', 'tarde', null, 'legado'),
    (m, falto, 'no_asistio', 'no_fue', null, 'legado'), (m, espera, 'pendiente', null, null, 'legado'), (m, oculto, 'no_asistio', null, null, 'legado'),
    (mv, juan, 'inscrito', null, null, 'legado'), (mv, falto, 'inscrito', null, null, 'legado'), (mx, falto, 'inscrito', null, null, 'legado'),
    (mc, falto, 'no_asistio', null, ca, 'legado');
  set local session_replication_role = origin;

  marcadas := format('public.attendees where id_partido = %L and (estado = ''no_asistio'' or asistencia in (''tarde'', ''no_fue''))', m);
  n := pg_temp.ve(otro, marcadas);
  perform pg_temp.caso('alguien ajeno no ve atrasos ni ausencias', n = 0, n::text);
  n := pg_temp.ve(espera, marcadas);
  perform pg_temp.caso('una solicitud pendiente no basta', n = 0, n::text);
  n := pg_temp.ve(otro, format('public.attendees where id_jugador = %L and estado = ''no_asistio''', falto));
  perform pg_temp.caso('tampoco se ven buscando a la persona', n = 0, n::text);
  n := pg_temp.ve(otro, format('public.attendees where id_partido = %L', m));
  perform pg_temp.caso('alguien ajeno sí ve al resto de la nómina', n = 2, n::text);
  n := pg_temp.ve(otro, format('public.attendees where id_partido = %L', mv));
  perform pg_temp.caso('la nómina de un partido por jugar se ve completa', n = 2, n::text);
  n := pg_temp.ve(org, format('public.attendees where id_partido = %L', m));
  perform pg_temp.caso('quien organizó ve la nómina completa', n = 5, n::text);
  foreach v in array array[juan, tarde, falto] loop
    n := pg_temp.ve(v, format('public.attendees where id_partido = %L', m));
    perform pg_temp.caso('quien estaba en el partido ve la nómina completa', n = 5, n::text);
  end loop;
  n := pg_temp.ve(falto, format('public.attendees where id_jugador = %L and estado = ''no_asistio''', falto));
  perform pg_temp.caso('cada persona ve sus propias ausencias', n >= 1, n::text);
  foreach v in array array[cap, riv] loop
    n := pg_temp.ve(v, format('public.attendees where id_partido = %L', mc));
    perform pg_temp.caso('los dos clubes ven la nómina de su partido', n = 1, n::text);
  end loop;

  r := pg_temp.llama(otro, format('public.conteo_de_asistencias(%L)', falto));
  perform pg_temp.caso('la tasa de otra persona sigue completa, sin decir en qué partido', r = '{"confirmadas":0,"ausencias":2,"total":3}'::jsonb, r::text);
  r := pg_temp.llama(tarde, format('public.conteo_de_asistencias(%L)', tarde));
  perform pg_temp.caso('mi propio conteo', r = '{"confirmadas":1,"ausencias":0,"total":1}'::jsonb, r::text);
  r := pg_temp.llama(otro, format('public.conteo_de_asistencias(%L)', oculto));
  perform pg_temp.caso('un perfil oculto no entrega su conteo', r is null, r::text);
  r := pg_temp.llama(oculto, format('public.conteo_de_asistencias(%L)', oculto));
  perform pg_temp.caso('salvo a su dueño', r ->> 'ausencias' = '1', r::text);
  perform pg_temp.caso('sin sesión no hay permiso',
    not coalesce(has_function_privilege('anon', to_regprocedure('public.conteo_de_asistencias(uuid)'), 'execute'), true)
    and not coalesce(has_function_privilege('anon', to_regprocedure('public.ve_la_asistencia(uuid)'), 'execute'), true));
end $$;

select caso, case when ok then 'PASA' else 'FALLA' end as resultado, case when ok then '' else left(detalle, 300) end as detalle from r290 order by ctid;

do $$
declare n int; t int;
begin
  select count(*) filter (where not ok), count(*) into n, t from r290;
  if n > 0 then raise exception '290: % de % casos fallan', n, t; end if;
  raise notice '290: % casos pasan', t;
end $$;

rollback;
