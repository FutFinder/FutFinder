-- =============================================================
-- FutFinder — pruebas de la migración 89 (núcleo del pago dividido con
-- tarjeta), RETIRADAS por la 209.
--
-- La 89 armó el pago dividido CON TARJETA: cada uno pagaba su cuota con una
-- orden de Flow y el último confirmaba. El diseño del 2026-12-01 («cobrar al
-- unirse», migración 209) lo cierra a propósito: dividir es sólo con saldo
-- FutFinder, porque no hay cómo devolver a cada tarjeta una parte suelta, y
-- «que exista algún camino para dividir con tarjeta» está entre lo que sería
-- un fracaso aunque funcione. Las quince pruebas de la 89 medían ese camino;
-- siguen en el historial de git (antes de la 209).
--
-- Lo que queda vigente de la 89 —`confirmar_pago` para la modalidad
-- `completa` y la devolución de lo pagado con tarjeta al cancelar— lo cubren
-- los arneses de la 168 y la 205. Acá sólo se comprueba que la puerta quedó
-- cerrada:
--
--   P1. Una dividida (`jugadores`) no puede empezar un pago con tarjeta,
--       aunque la reserva diga `tarjeta`.
--   P2. Una de capitanes, tampoco.
--
-- Termina en ROLLBACK.
-- =============================================================

begin;

do $$
declare
  v_a uuid := gen_random_uuid();
  v_cpl uuid := gen_random_uuid();
  v_cancha uuid := gen_random_uuid();
  v_r uuid := gen_random_uuid();
  v_rc uuid := gen_random_uuid();
  v_fecha date := (now() at time zone 'America/Santiago')::date + 9;
  v_res json;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_a, 'authenticated', 'authenticated',
          'r89-' || v_a || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');
  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_cpl, 'Recinto arnés 89', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (v_cancha, v_cpl, 'Cancha arnés 89', 'futbol_7', 18000, 60, true);

  insert into public.reservas (id, cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
    precio_total, precio_cancha, modalidad, medio_pago, n_jugadores, cuota, estado)
  values (v_r, v_cancha, v_a, v_fecha, time '19:00', time '20:00', 18000, 18000,
          'jugadores', 'tarjeta', 3, 6000, 'armando'),
         (v_rc, v_cancha, v_a, v_fecha, time '20:00', time '21:00', 18000, 18000,
          'capitanes', 'tarjeta', null, null, 'armando');
  insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
  values (v_r, v_a, 'organizador', 'aceptado'), (v_rc, v_a, 'organizador', 'aceptado');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);

  v_res := public.iniciar_pago_reserva(v_r);
  if (v_res->>'ok')::boolean is not false
     or v_res->>'reason' <> 'Las reservas divididas se pagan con tu saldo FutFinder' then
    raise exception 'FALLÓ (P1): una dividida no se paga con tarjeta: %', v_res;
  end if;
  v_res := public.iniciar_pago_reserva(v_rc);
  if (v_res->>'ok')::boolean is not false
     or v_res->>'reason' <> 'Las reservas divididas se pagan con tu saldo FutFinder' then
    raise exception 'FALLÓ (P2): una de capitanes no se paga con tarjeta: %', v_res;
  end if;
  reset role;
  if exists (select 1 from public.pagos where reserva_id in (v_r, v_rc)) then
    raise exception 'FALLÓ: no debería quedar ninguna orden de pago';
  end if;
  raise notice '=== LA PUERTA DE LA TARJETA EN LAS DIVIDIDAS ESTÁ CERRADA (89, revisada por la 209) ===';
end $$;

rollback;
