-- =============================================================
-- FutFinder — pruebas de la migración 249.
-- Dueño y administradores reciben aviso al confirmarse y al cancelarse.
-- Llama a las funciones como `authenticated`. Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_dueno    uuid := gen_random_uuid();
  v_adm      uuid := gen_random_uuid();
  v_a        uuid := gen_random_uuid();
  v_b        uuid := gen_random_uuid();
  v_complejo uuid := gen_random_uuid();
  v_cancha   uuid := gen_random_uuid();
  v_hoy      date := (now() at time zone 'America/Santiago')::date;
  v_fecha    date := (now() at time zone 'America/Santiago')::date + 20;
  v_j        json;
  v_r        uuid;
  v_n int;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r249-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_dueno, v_adm, v_a, v_b]) as u;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_complejo, 'Complejo 249', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_complejo, 'Cancha 249', 'futbol_7', 20000, 60, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_complejo, v_dueno, 'dueño', true, true, true),
         (v_complejo, v_adm, 'admin', false, false, false);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select v_cancha, d, time '00:00', time '24:00' from generate_series(0, 6) as d;
  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[v_a, v_b]) as u;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '10:00', 'completa', 'balance', p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r, (select total_jugador from public.reservas where id = v_r));
  perform public.confirmar_reserva(v_r);
  reset role;
  select count(*) into v_n from public.notifications
   where user_id in (v_dueno, v_adm) and type = 'reserva_confirmada'
     and data->>'reservaId' = v_r::text and data->>'complejoId' = v_complejo::text
     and (data->>'paraRecinto')::boolean;
  if v_n <> 2 then raise exception 'FALLÓ: al confirmarse avisaron % de 2', v_n; end if;
  raise notice 'OK: aviso de reserva nueva a dueño y administrador';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  perform public.cancelar_reserva(v_r);
  reset role;
  select count(*) into v_n from public.notifications
   where user_id in (v_dueno, v_adm) and type = 'reserva_cancelada' and (data->>'paraRecinto')::boolean;
  if v_n <> 2 then raise exception 'FALLÓ: al cancelarse avisaron % de 2', v_n; end if;
  raise notice 'OK: aviso de cancelación';

  -- Si cancela el propio recinto, se entera el otro administrador y no quien cancela.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '12:00', 'completa', 'balance', p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.autorizar_cobro_reserva(v_r, (select total_jugador from public.reservas where id = v_r));
  perform public.confirmar_reserva(v_r);
  perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  perform public.admin_cancelar_reserva(v_r, 'Se inundó la cancha anoche');
  reset role;
  if exists (select 1 from public.notifications where user_id = v_dueno and type = 'reserva_cancelada'
              and data->>'reservaId' = v_r::text) then
    raise exception 'FALLÓ: quien canceló no necesita aviso';
  end if;
  if not exists (select 1 from public.notifications where user_id = v_adm and type = 'reserva_cancelada'
              and data->>'reservaId' = v_r::text and (data->>'paraRecinto')::boolean) then
    raise exception 'FALLÓ: el otro administrador no se enteró';
  end if;
  raise notice 'OK: cancela el recinto, se entera el resto del equipo';

  -- Una que se cancela sin haberse confirmado no ocupó nada: sin aviso.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  v_j := public.crear_reserva(v_cancha, v_fecha, time '14:00', 'completa', 'balance', p_contacto_nombre := 'QA', p_contacto_telefono := '+56911111111');
  v_r := (v_j->>'reserva_id')::uuid;
  perform public.cancelar_reserva(v_r);
  reset role;
  if exists (select 1 from public.notifications where data->>'reservaId' = v_r::text
              and data ? 'paraRecinto') then
    raise exception 'FALLÓ: avisó una reserva que nunca se confirmó';
  end if;
  raise notice 'OK: sin confirmar no se avisa';
end $$;

rollback;
