-- =============================================================
-- FutFinder — pruebas de la migración 238 (la edad se cumple).
--
-- Las llamadas de la app corren con el rol `authenticated`: como `postgres`
-- la guarda de la 177 no aplica y todo daría verde.
--
-- Corre entero en una transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r238 (caso text, ok boolean, detalle text);
grant all on r238 to authenticated;

create function pg_temp.usuario(p_edad int default null, p_creada timestamptz default now())
returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'r238-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');
  update public.profiles set edad = p_edad, created_at = p_creada where id = u;
  return u;
end $$;

-- Quien cumple `p_anios` hoy, corrido `p_dias` (negativo: ya los cumplió).
create function pg_temp.nacio(p_anios int, p_dias int default -10) returns date language sql as $$
  select ((now() at time zone 'America/Santiago')::date + p_dias - make_interval(years => p_anios))::date;
$$;

create function pg_temp.registrar(p_user uuid, p_fecha date) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v := public.registrar_fecha_nacimiento(p_fecha);
  reset role;
  return v;
end $$;

create function pg_temp.edad(p_user uuid) returns int language sql as $$
  select edad from public.profiles where id = p_user;
$$;

do $$
declare
  A uuid; B uuid; C uuid; D uuid; E uuid; F uuid; G uuid;
  v jsonb; n int; t text; hoy date := (now() at time zone 'America/Santiago')::date;
begin
  -- Años cumplidos
  insert into r238 values ('el día antes del cumpleaños todavía no', public.edad_cumplida('2008-05-10', '2026-05-09') = 17, null);
  insert into r238 values ('el día del cumpleaños sí', public.edad_cumplida('2008-05-10', '2026-05-10') = 18, null);
  insert into r238 values ('29 de febrero: el 28 no, el 1 de marzo sí',
    public.edad_cumplida('2008-02-29', '2026-02-28') = 17 and public.edad_cumplida('2008-02-29', '2026-03-01') = 18, null);

  -- Cuenta nueva
  A := pg_temp.usuario();
  v := pg_temp.registrar(A, pg_temp.nacio(17));
  insert into r238 values ('cuenta nueva: guarda la fecha y calcula la edad',
    (v->>'ok')::boolean and pg_temp.edad(A) = 17 and not (v->>'cuenta_previa')::boolean, v::text);
  insert into r238 values ('de 17 sigue sin aparecer en búsquedas',
    (select not privacy_visible_in_search from public.profiles where id = A), null);
  v := pg_temp.registrar(A, pg_temp.nacio(17));
  insert into r238 values ('repetir la misma fecha no falla', (v->>'ok')::boolean and not (v->>'cuenta_previa')::boolean, v::text);
  update public.perfil_nacimientos set registrada_at = now() - interval '1 day' where user_id = A;
  v := pg_temp.registrar(A, pg_temp.nacio(17));
  insert into r238 values ('la misma fecha otro día avisa que la cuenta ya existía', (v->>'cuenta_previa')::boolean, v::text);
  v := pg_temp.registrar(A, pg_temp.nacio(25));
  insert into r238 values ('la fecha no se cambia', v->>'code' = 'ya_registrada' and pg_temp.edad(A) = 17, v::text);

  -- Rango
  B := pg_temp.usuario();
  v := pg_temp.registrar(B, pg_temp.nacio(13));
  insert into r238 values ('de 13 no se registra', v->>'code' = 'fuera_de_rango' and pg_temp.edad(B) is null, v::text);
  v := pg_temp.registrar(B, hoy + 1);
  insert into r238 values ('una fecha futura no', v->>'code' = 'invalida', v::text);
  v := pg_temp.registrar(B, pg_temp.nacio(120));
  insert into r238 values ('120 años no', v->>'code' = 'fuera_de_rango', v::text);
  v := pg_temp.registrar(B, pg_temp.nacio(14, 0));
  insert into r238 values ('14 justo hoy sí', (v->>'ok')::boolean and pg_temp.edad(B) = 14, v::text);

  -- Cuentas que ya tenían edad
  C := pg_temp.usuario(17, now() - interval '400 days');
  v := pg_temp.registrar(C, pg_temp.nacio(25));
  insert into r238 values ('de 17 no se declara de 25', v->>'code' = 'no_calza' and pg_temp.edad(C) = 17, v::text);
  v := pg_temp.registrar(C, pg_temp.nacio(16));
  insert into r238 values ('ni más joven que lo registrado', v->>'code' = 'no_calza', v::text);
  v := pg_temp.registrar(C, pg_temp.nacio(18));
  insert into r238 values ('se registró con 17 hace un año y ya cumplió 18',
    (v->>'ok')::boolean and pg_temp.edad(C) = 18 and (v->>'cuenta_previa')::boolean, v::text);
  D := pg_temp.usuario(17, now() - interval '1 day');
  v := pg_temp.registrar(D, pg_temp.nacio(18));
  insert into r238 values ('se registró ayer con 17: no puede tener 18 hace diez días', v->>'code' = 'no_calza', v::text);

  -- El cumpleaños
  E := pg_temp.usuario();
  v := pg_temp.registrar(E, pg_temp.nacio(17, 5));
  insert into r238 values ('le faltan 5 días para los 17: tiene 16', pg_temp.edad(E) = 16, v::text);
  perform public.actualizar_edades(hoy + 4);
  insert into r238 values ('el día antes sigue con 16', pg_temp.edad(E) = 16, null);
  perform public.actualizar_edades(hoy + 5);
  insert into r238 values ('el día del cumpleaños pasa a 17', pg_temp.edad(E) = 17, null);
  perform public.actualizar_edades((hoy + interval '1 year 5 days')::date);
  insert into r238 values ('al cumplir 18 no aparece sola en búsquedas',
    pg_temp.edad(E) = 18 and (select not privacy_visible_in_search from public.profiles where id = E), null);
  n := public.actualizar_edades((hoy + interval '1 year 5 days')::date);
  insert into r238 values ('correrla de nuevo no escribe nada', n = 0, n::text);
  F := pg_temp.usuario(30);
  perform public.actualizar_edades(hoy + 800);
  insert into r238 values ('quien no dio su fecha conserva la edad', pg_temp.edad(F) = 30, null);

  -- Lo que un usuario puede y no puede
  perform set_config('request.jwt.claims', json_build_object('sub', E, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.perfil_nacimientos;
  insert into r238 values ('cada uno lee sólo la suya', n = 1, n::text);
  begin
    update public.profiles set edad = 40 where id = E;
    t := 'pasó';
  exception when insufficient_privilege then t := 'rechazado'; end;
  insert into r238 values ('la edad se sigue sin poder cambiar a mano', t = 'rechazado', t);
  begin
    update public.perfil_nacimientos set fecha = '1990-01-01' where user_id = E;
    t := 'pasó';
  exception when insufficient_privilege then t := 'rechazado'; end;
  insert into r238 values ('la fecha no se escribe directo', t = 'rechazado', t);
  begin
    perform public.actualizar_edades('2090-01-01');
    t := 'pasó';
  exception when insufficient_privilege then t := 'rechazado'; end;
  insert into r238 values ('nadie corre el cron a mano', t = 'rechazado', t);
  reset role;

  -- La app de antes
  G := pg_temp.usuario();
  perform set_config('request.jwt.claims', json_build_object('sub', G, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update public.profiles set edad = 22 where id = G;
    t := 'pasó';
  exception when insufficient_privilege then t := 'rechazado'; end;
  reset role;
  insert into r238 values ('la edad sólo sale de la fecha (283)', t = 'rechazado' and pg_temp.edad(G) is null, t);

  insert into r238 values ('anon no ejecuta ni lee',
    not has_function_privilege('anon', 'public.registrar_fecha_nacimiento(date)', 'execute')
    and not has_table_privilege('anon', 'public.perfil_nacimientos', 'select'), null);

  delete from auth.users where id = A;
  insert into r238 values ('borrar la cuenta borra la fecha',
    not exists (select 1 from public.perfil_nacimientos where user_id = A), null);
end $$;

select case when ok then 'OK' else 'FALLA' end as estado, caso, detalle from r238;

do $$
declare v text;
begin
  select string_agg(caso || ' [' || coalesce(detalle, '-') || ']', E'\n') into v from r238 where ok is not true;
  if v is not null then raise exception E'238: fallaron:\n%', v; end if;
end $$;

rollback;
