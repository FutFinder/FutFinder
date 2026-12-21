-- =============================================================
-- FutFinder — pruebas de la migración 228 (no se confirma una cancha apagada).
--
--   A  Completa con saldo: el dueño apaga la cancha después de crear la
--      reserva → no se confirma, motivo 'cancha_no_disponible', no se cobra.
--   B  Completa con saldo: el recinto se despublica → lo mismo.
--   C  Dividida con partes pagadas (214): la cancha se apaga y entra el
--      último → no se confirma, se devuelve la parte de CADA uno (neto 0),
--      se avisa y el grupo queda 'rechazada'.
--   D  Carga de Flow PARA una reserva sobre una cancha apagada: la carga
--      queda en el saldo, la reserva no se confirma y el aviso dice por qué.
--   E  Cobro directo con tarjeta sobre un recinto despublicado: el pago
--      queda en 'reversar' y la reserva 'rechazada'.
--   F  Lo normal sigue confirmando (completa y dividida).
--   G  `confirmar_reserva_interna` sigue cerrada para `authenticated`.
--
-- Las llamadas de la app corren como `authenticated` con la cuenta de cada
-- uno; apagar la cancha y despublicar lo hace el DUEÑO, también como
-- `authenticated`. Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

create temp table r228 (caso text, ok boolean, detalle text);
grant all on r228 to authenticated, anon;

-- Corre `p_sql` como `authenticated` con la cuenta `p_uid` y devuelve su
-- json; si revienta, devuelve el error como json. El personal del recinto
-- entra con dos pasos (167): para el dueño se pasa 'aal2'.
create or replace function pg_temp.como(p_uid uuid, p_sql text, p_aal text default 'aal1')
returns json language plpgsql as $$
declare v json;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v; execute 'reset role';
  exception when others then
    execute 'reset role';
    v := json_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;

do $$
declare
  u_dueno uuid := gen_random_uuid();
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  u4 uuid := gen_random_uuid();
  v_comp uuid := gen_random_uuid(); v_comp2 uuid := gen_random_uuid();
  k_on uuid := gen_random_uuid(); k_off uuid := gen_random_uuid(); k_comp2 uuid := gen_random_uuid();
  v_f date := (now() at time zone 'America/Santiago')::date + 40;
  v_ra uuid; v_rb uuid; v_rc uuid; v_rd uuid; v_re uuid; v_rf uuid; v_rf2 uuid;
  v_j json; v_total int; v_cuota int; v_n int; v_saldo int; v_orden text; v_pago uuid;
  c_tel constant text := '+56911111111';
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r228-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_dueno, u1, u2, u3, u4]) u;
  insert into public.profiles (id, username)
  select u, 'r228' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_dueno, u1, u2, u3, u4]) u
  on conflict (id) do nothing;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_comp, 'r228 recinto', 'Ñuñoa', -33.45, -70.60, true, true),
         (v_comp2, 'r228 recinto 2', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_comp, u_dueno, 'dueño', true, true, true), (v_comp2, u_dueno, 'dueño', true, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k_on, v_comp, 'r228 sigue', 'futbol_7', 20000, 60, true),
         (k_off, v_comp, 'r228 se apaga', 'futbol_7', 20000, 60, true),
         (k_comp2, v_comp2, 'r228 del recinto 2', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '08:00', time '23:00' from unnest(array[k_on, k_off, k_comp2]) k, generate_series(0, 6) d;

  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[u1, u2, u3]) u;

  -- ── Reservas creadas con todo encendido ──────────────────────
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '10:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  v_ra := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '10:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_comp2, v_f, c_tel));
  v_rb := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u2, format($q$select public.crear_reserva(%L, %L, time '12:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  v_rc := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u4, format($q$select public.crear_reserva(%L, %L, time '14:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  v_rd := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '10:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  v_rf := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u2, format($q$select public.crear_reserva(%L, %L, time '12:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 228', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  v_rf2 := (v_j->>'reserva_id')::uuid;
  insert into r228 values ('0 montaje: las seis reservas se crearon',
    v_ra is not null and v_rb is not null and v_rc is not null and v_rd is not null and v_rf is not null and v_rf2 is not null,
    concat_ws(' ', v_ra, v_rb, v_rc, v_rd, v_rf, v_rf2, v_j));

  -- E: una reserva de tarjeta directa (camino dormido de la 222) con su pago pendiente.
  insert into public.reservas (cancha_id, organizador_id, fecha, hora_inicio, hora_fin, precio_total, modalidad,
    medio_pago, precio_cancha, estado, cargo_servicio)
  values (k_comp2, u4, v_f, '16:00', '17:00', 20000, 'completa', 'tarjeta', 20000, 'armando', 1000)
  returning id into v_re;
  insert into public.pagos (user_id, reserva_id, monto, proveedor, orden_comercio)
  values (u4, v_re, 21000, 'flow', 'R228-E-' || replace(gen_random_uuid()::text, '-', ''))
  returning id into v_pago;

  -- C: el primero pone su parte mientras la cancha sigue encendida.
  select cuota into v_cuota from public.reservas where id = v_rc;
  v_j := pg_temp.como(u2, format('select public.autorizar_cobro_reserva(%L, %s)', v_rc, v_cuota));
  perform pg_temp.como(u2, format($q$select public.invitar_participante_reserva(%L, %L, 'jugador')$q$, v_rc, u3));
  insert into r228 values ('0 montaje: el organizador de la dividida pagó su parte',
    (v_j->>'ok')::boolean is true
      and (select -sum(monto) from public.balance_movimientos where reserva_id = v_rc and user_id = u2) = v_cuota,
    v_j::text);

  -- D: la carga de Flow para la reserva se pide con la cancha encendida.
  v_j := pg_temp.como(u4, format('select public.iniciar_carga_saldo(null, %L)', v_rd));
  v_orden := v_j->>'orden_comercio';
  insert into r228 values ('0 montaje: la carga para la reserva quedó pendiente', v_orden is not null, v_j::text);

  -- ── El dueño apaga una cancha y despublica el otro recinto ───
  -- Por las mismas funciones que usa el panel del recinto.
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_actualizar_cancha(%L, p_activa := false)::text)', k_off), 'aal2');
  insert into r228 values ('0 montaje: el dueño apagó la cancha',
    (select not activa from public.canchas_reservables where id = k_off), v_j::text);
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_publicar_complejo(%L, false)::text)', v_comp2), 'aal2');
  insert into r228 values ('0 montaje: el dueño despublicó el recinto',
    (select not publicado from public.complejos where id = v_comp2), v_j::text);

  -- ════════════════ A. Completa sobre una cancha apagada ════════════════
  select total_jugador into v_total from public.reservas where id = v_ra;
  perform pg_temp.como(u1, format('select public.autorizar_cobro_reserva(%L, %s)', v_ra, v_total));
  v_j := pg_temp.como(u1, format('select public.confirmar_reserva(%L)', v_ra));
  insert into r228 values ('A1 cancha apagada: no confirma y dice cancha_no_disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'cancha_no_disponible', v_j::text);
  insert into r228 values ('A2 la reserva no quedó confirmada',
    (select estado from public.reservas where id = v_ra) <> 'confirmada', '');
  insert into r228 values ('A3 y no se cobró nada',
    not exists (select 1 from public.balance_movimientos where reserva_id = v_ra), '');

  -- ════════════════ B. Completa en un recinto despublicado ════════════════
  select total_jugador into v_total from public.reservas where id = v_rb;
  perform pg_temp.como(u1, format('select public.autorizar_cobro_reserva(%L, %s)', v_rb, v_total));
  v_j := pg_temp.como(u1, format('select public.confirmar_reserva(%L)', v_rb));
  insert into r228 values ('B1 recinto despublicado: no confirma y dice cancha_no_disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'cancha_no_disponible', v_j::text);
  insert into r228 values ('B2 la reserva no quedó confirmada y no se cobró',
    (select estado from public.reservas where id = v_rb) <> 'confirmada'
      and not exists (select 1 from public.balance_movimientos where reserva_id = v_rb), '');

  -- ════════════════ C. Dividida con partes pagadas ════════════════
  -- Desde la 229 el que intenta poner su parte sobre una cancha apagada ya no
  -- llega a confirmar (lo cubre el arnés de la 229); acá se prueba la red de
  -- seguridad de la 228: la confirmación misma, llamada por el servidor con
  -- una parte ya pagada (la del organizador).
  v_j := public.confirmar_reserva_interna(v_rc);
  insert into r228 values ('C1 confirmar con la cancha apagada: no se confirma',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'cancha_no_disponible', v_j::text);
  insert into r228 values ('C2 el grupo queda rechazada',
    (select estado from public.reservas where id = v_rc) = 'rechazada',
    (select estado from public.reservas where id = v_rc));
  select coalesce(sum(monto), 0)::int into v_n from public.balance_movimientos where reserva_id = v_rc;
  insert into r228 values ('C3 la reserva queda en cero: se devolvió todo lo pagado', v_n = 0, 'neto=' || v_n);
  select count(*) into v_n from public.balance_movimientos
   where reserva_id = v_rc and tipo = 'devolucion_reserva' and monto = v_cuota and user_id = u2;
  insert into r228 values ('C4 el que había pagado recibió su parte de vuelta', v_n = 1, 'n=' || v_n);
  select count(*) into v_n from public.notifications
   where user_id = u2 and type = 'reserva_parte_devuelta' and title = 'La cancha ya no está disponible';
  insert into r228 values ('C5 y se le avisó por qué', v_n = 1, 'n=' || v_n);
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u2;
  insert into r228 values ('C6 el saldo del organizador volvió entero', v_saldo = 100000, 'saldo=' || v_saldo);

  -- ════════════════ D. Carga de Flow para una reserva de cancha apagada ════════════════
  v_j := public.confirmar_pago(v_orden, 'TOKENR228DAAAAAAAAAAA', '{}'::jsonb);
  insert into r228 values ('D1 la carga se acredita pero la reserva no se paga',
    (v_j->>'ok')::boolean and v_j->>'resultado' = 'cargada' and v_j->>'reserva' = 'cancha_no_disponible', v_j::text);
  insert into r228 values ('D2 la reserva no quedó confirmada',
    (select estado from public.reservas where id = v_rd) <> 'confirmada', '');
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u4;
  insert into r228 values ('D3 el dinero quedó entero en el saldo',
    v_saldo = (select monto from public.pagos where orden_comercio = v_orden), 'saldo=' || v_saldo);
  insert into r228 values ('D4 el aviso dice que la cancha ya no está disponible',
    exists (select 1 from public.notifications where user_id = u4 and type = 'reserva_cancelada'
             and title = 'La cancha ya no está disponible'), '');

  -- ════════════════ E. Cobro directo con tarjeta, recinto despublicado ════════════════
  v_j := public.confirmar_pago((select orden_comercio from public.pagos where id = v_pago), 'TOKENR228EAAAAAAAAAAA', '{}'::jsonb);
  insert into r228 values ('E1 el pago queda para devolver con el motivo nuevo',
    v_j->>'resultado' = 'reversar' and v_j->>'reason' = 'cancha_no_disponible'
      and (select estado from public.pagos where id = v_pago) = 'reversar', v_j::text);
  insert into r228 values ('E2 la reserva queda rechazada, no confirmada',
    (select estado from public.reservas where id = v_re) = 'rechazada', (select estado from public.reservas where id = v_re));

  -- ════════════════ F. Lo normal sigue confirmando ════════════════
  select total_jugador into v_total from public.reservas where id = v_rf;
  perform pg_temp.como(u1, format('select public.autorizar_cobro_reserva(%L, %s)', v_rf, v_total));
  v_j := pg_temp.como(u1, format('select public.confirmar_reserva(%L)', v_rf));
  insert into r228 values ('F1 completa con la cancha encendida: confirma',
    (v_j->>'ok')::boolean is true and (select estado from public.reservas where id = v_rf) = 'confirmada', v_j::text);
  select cuota into v_cuota from public.reservas where id = v_rf2;
  perform pg_temp.como(u2, format('select public.autorizar_cobro_reserva(%L, %s)', v_rf2, v_cuota));
  perform pg_temp.como(u2, format($q$select public.invitar_participante_reserva(%L, %L, 'jugador')$q$, v_rf2, u3));
  v_j := pg_temp.como(u3, format('select public.autorizar_cobro_reserva(%L, %s)', v_rf2, v_cuota));
  insert into r228 values ('F2 dividida con la cancha encendida: confirma al entrar el último',
    (v_j->>'confirmada')::boolean is true and (select estado from public.reservas where id = v_rf2) = 'confirmada', v_j::text);

  -- ════════════════ G. Permisos ════════════════
  v_j := pg_temp.como(u1, format('select public.confirmar_reserva_interna(%L)', v_rf2));
  insert into r228 values ('G1 authenticated no llama confirmar_reserva_interna', v_j->>'error' = '42501', v_j::text);
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r228 where ok is not true;
  select count(*) into v_total from r228;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 228:\n%', v_n, v_total, v_mal;
  end if;
  raise notice '228: %/% casos OK', v_total, v_total;
end $$;

rollback;
