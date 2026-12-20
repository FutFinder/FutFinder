-- =============================================================
-- FutFinder — pruebas de la migración 227
--   1. Un pendiente que Flow ya conoce no cambia de monto; se informa `cambio`.
--   2. Uno que no llegó a Flow sí se ajusta.
--   3. Una cancha no puede costar $0.
-- Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

do $$
declare
  u uuid := gen_random_uuid(); v_comp uuid; v_j json; v_monto int; v_err text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
    'r227-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', '');
  insert into public.profiles (id, username) values (u, 'r227' || substr(replace(u::text, '-', ''), 1, 10))
    on conflict (id) do nothing;

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  execute 'set local role authenticated';
  v_j := public.iniciar_carga_saldo(10000, null);
  execute 'reset role';
  if not coalesce((v_j ->> 'ok')::boolean, false) then raise exception 'preparación: %', v_j; end if;

  -- Caso 2: sin token se ajusta.
  execute 'set local role authenticated';
  v_j := public.iniciar_carga_saldo(12000, null);
  execute 'reset role';
  if (v_j ->> 'monto')::int <> 12000 or (v_j ->> 'cambio')::boolean then
    raise exception 'CASO 2 FALLA: %', v_j;
  end if;

  -- Caso 1: con token no se toca.
  update public.pagos set referencia_externa = 'tok-227-' || u where user_id = u;
  execute 'set local role authenticated';
  v_j := public.iniciar_carga_saldo(20000, null);
  execute 'reset role';
  select monto into v_monto from public.pagos where user_id = u;
  if v_monto <> 12000 or not (v_j ->> 'cambio')::boolean or (v_j ->> 'monto_pedido')::int <> 20000 then
    raise exception 'CASO 1 FALLA: monto % respuesta %', v_monto, v_j;
  end if;

  -- Caso 3.
  perform set_config('request.jwt.claims', '', true);
  insert into public.complejos (nombre, comuna, latitud, longitud) values ('r227', 'Ñuñoa', -33.45, -70.6)
    returning id into v_comp;
  begin
    insert into public.canchas_reservables (complejo_id, nombre, tipo, precio_hora) values (v_comp, 'gratis', 'futbol_7', 0);
  exception when check_violation then v_err := 'rechazada'; end;
  if v_err is null then raise exception 'CASO 3 FALLA: se creó una cancha de $0'; end if;

  raise notice '227: 3/3 casos OK';
end;
$$;

rollback;
