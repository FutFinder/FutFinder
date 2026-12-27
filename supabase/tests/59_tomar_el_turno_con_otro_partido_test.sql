-- =============================================================
-- FutFinder — tomar el turno de la lista de espera teniendo otro partido.
--
-- «Tomar mi cupo» llamaba a join_match aunque hubiera otro partido a esa
-- hora, y el servidor lo rechazaba. La pantalla ahora usa swap_match: aquí se
-- comprueba que esa puerta también respeta el turno.
--
-- Corre entero dentro de la transacción y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r59 (caso text, ok boolean, detalle text);
grant all on r59 to authenticated;

do $$
declare
  v_org uuid := gen_random_uuid();
  v_in1 uuid := gen_random_uuid();
  v_in2 uuid := gen_random_uuid();
  v_c1  uuid := gen_random_uuid();   -- primero de la cola
  v_c2  uuid := gen_random_uuid();
  v_c3  uuid := gen_random_uuid();
  v_ajeno uuid := gen_random_uuid(); -- nunca estuvo en la cola
  v_p uuid; v_q uuid; v_res jsonb; v_hora timestamptz := now() + interval '1 day';
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r59-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_org, v_in1, v_in2, v_c1, v_c2, v_c3, v_ajeno]) u;

  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud,
      hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (v_org, 'r59 con cola', 'Santiago', 'Cancha', -33.45, -70.66, v_hora, 1, 1, 'abierto', 90, 'inmediata')
  returning id into v_p;
  insert into public.matches (id_organizador, titulo, comuna, cancha_nombre, latitud, longitud,
      hora, cupos_totales, cupos_disponibles, estado, duracion_min, aprobacion)
  values (v_ajeno, 'r59 el otro', 'Santiago', 'Cancha', -33.45, -70.66, v_hora, 4, 4, 'abierto', 90, 'inmediata')
  returning id into v_q;

  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub', v_in1, 'role', 'authenticated')::text, true);
  perform public.join_match(v_p);
  perform set_config('request.jwt.claims', json_build_object('sub', v_c1, 'role', 'authenticated')::text, true);
  perform public.join_waitlist(v_p);
  perform public.join_match(v_q);
  perform set_config('request.jwt.claims', json_build_object('sub', v_in1, 'role', 'authenticated')::text, true);
  perform public.leave_match_penalized(v_p);

  perform set_config('request.jwt.claims', json_build_object('sub', v_c1, 'role', 'authenticated')::text, true);
  begin
    v_res := public.join_match(v_p)::jsonb;
  exception when others then
    v_res := jsonb_build_object('ok', false, 'reason', sqlerrm);
  end;
  insert into r59 values ('A1 unirse directo choca con el otro partido', (v_res->>'ok') = 'false', v_res->>'reason');
  v_res := public.swap_match(v_q, v_p)::jsonb;
  insert into r59 values ('A2 cambiarse con el turno entra', (v_res->>'ok') = 'true', coalesce(v_res->>'reason', 'entró'));

  reset role;
  insert into r59 values ('A3 y sale de la cola',
    not exists (select 1 from public.match_waitlist where id_partido = v_p and id_jugador = v_c1), 'fuera');
end $$;

reset role;
set local request.jwt.claims to '{}';
select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r59 order by caso;
select count(*) filter (where ok) || '/' || count(*) as total from r59;

rollback;
