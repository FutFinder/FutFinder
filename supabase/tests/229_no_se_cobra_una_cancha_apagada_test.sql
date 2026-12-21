-- =============================================================
-- FutFinder — pruebas de la migración 229 (no se cobra una cancha apagada).
--
--   A  Dividida con una parte ya pagada: el dueño apaga la cancha y otro
--      pone su parte → no se le cobra, motivo 'cancha_no_disponible', el
--      grupo queda 'rechazada' y al que ya había pagado se le devuelve y avisa.
--   B  Dividida en un recinto despublicado, nadie pagó aún → no se cobra y
--      el grupo se cierra.
--   C  Carga de Flow PARA una reserva de cancha apagada → no se crea el pago;
--      `codigo` = 'cancha_no_disponible' y un `reason` legible.
--   D  Lo mismo con el recinto despublicado.
--   E  Lo normal sigue: la carga para una reserva de cancha encendida crea el
--      pago, y la dividida cobra a cada uno y confirma.
--   F  Una carga simple (sin reserva) sigue creando el pago.
--   G  Permisos sin cambio: authenticated ejecuta, anon no.
--
-- Las llamadas de la app corren como `authenticated` con la cuenta de cada
-- uno; apagar la cancha y despublicar lo hace el DUEÑO, también como
-- `authenticated`. Termina en ROLLBACK y no deja nada.
-- =============================================================

begin;

create temp table r229 (caso text, ok boolean, detalle text);
grant all on r229 to authenticated, anon;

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
  u4 uuid := gen_random_uuid(); u5 uuid := gen_random_uuid();
  v_comp uuid := gen_random_uuid(); v_comp2 uuid := gen_random_uuid();
  k_on uuid := gen_random_uuid(); k_off uuid := gen_random_uuid(); k_comp2 uuid := gen_random_uuid();
  v_f date := (now() at time zone 'America/Santiago')::date + 40;
  v_ra uuid; v_rb uuid; v_rc uuid; v_rd uuid; v_re uuid; v_re2 uuid;
  v_j json; v_cuota int; v_n int; v_saldo int;
  c_tel constant text := '+56911111111';
begin
  -- ── Montaje (como postgres) ──────────────────────────────────
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change,
    email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r229-' || u || '@futfinder.test', 'x', now(), now() - interval '30 days', now(), '{}', '{}', '', '', '', ''
    from unnest(array[u_dueno, u1, u2, u3, u4, u5]) u;
  insert into public.profiles (id, username)
  select u, 'r229' || substr(replace(u::text, '-', ''), 1, 10) from unnest(array[u_dueno, u1, u2, u3, u4, u5]) u
  on conflict (id) do nothing;

  insert into public.complejos (id, nombre, comuna, latitud, longitud, publicado, aprobado_futfinder)
  values (v_comp, 'r229 recinto', 'Ñuñoa', -33.45, -70.60, true, true),
         (v_comp2, 'r229 recinto 2', 'Ñuñoa', -33.45, -70.60, true, true);
  insert into public.complejo_admins (complejo_id, user_id, rol, puede_canchas, puede_cobros, puede_ficha)
  values (v_comp, u_dueno, 'dueño', true, true, true), (v_comp2, u_dueno, 'dueño', true, true, true);
  insert into public.canchas_reservables (id, complejo_id, nombre, tipo, precio_hora, duracion_slot_min, activa)
  values (k_on, v_comp, 'r229 sigue', 'futbol_7', 20000, 60, true),
         (k_off, v_comp, 'r229 se apaga', 'futbol_7', 20000, 60, true),
         (k_comp2, v_comp2, 'r229 del recinto 2', 'futbol_7', 20000, 60, true);
  insert into public.cancha_horario_reglas (cancha_id, dia_semana, hora_apertura, hora_cierre)
  select k, d, time '08:00', time '23:00' from unnest(array[k_on, k_off, k_comp2]) k, generate_series(0, 6) d;

  insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga)
  select u, 'carga', 100000, 'transferencia' from unnest(array[u1, u2, u3]) u;

  -- ── Reservas creadas con todo encendido ──────────────────────
  v_j := pg_temp.como(u2, format($q$select public.crear_reserva(%L, %L, time '12:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  v_ra := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u1, format($q$select public.crear_reserva(%L, %L, time '12:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_comp2, v_f, c_tel));
  v_rb := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u4, format($q$select public.crear_reserva(%L, %L, time '14:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_off, v_f, c_tel));
  v_rc := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u4, format($q$select public.crear_reserva(%L, %L, time '14:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_comp2, v_f, c_tel));
  v_rd := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u4, format($q$select public.crear_reserva(%L, %L, time '14:00', 'completa', 'balance',
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  v_re := (v_j->>'reserva_id')::uuid;
  v_j := pg_temp.como(u2, format($q$select public.crear_reserva(%L, %L, time '16:00', 'jugadores', 'balance', 2,
           p_contacto_nombre := 'QA 229', p_contacto_telefono := %L)$q$, k_on, v_f, c_tel));
  v_re2 := (v_j->>'reserva_id')::uuid;
  insert into r229 values ('0 montaje: las seis reservas se crearon',
    v_ra is not null and v_rb is not null and v_rc is not null and v_rd is not null and v_re is not null and v_re2 is not null,
    concat_ws(' ', v_ra, v_rb, v_rc, v_rd, v_re, v_re2, v_j));

  -- A: el organizador pone su parte con la cancha encendida e invita a u3.
  select cuota into v_cuota from public.reservas where id = v_ra;
  v_j := pg_temp.como(u2, format('select public.autorizar_cobro_reserva(%L, %s)', v_ra, v_cuota));
  perform pg_temp.como(u2, format($q$select public.invitar_participante_reserva(%L, %L, 'jugador')$q$, v_ra, u3));
  insert into r229 values ('0 montaje: el organizador de la dividida pagó su parte',
    (v_j->>'ok')::boolean is true
      and (select -sum(monto) from public.balance_movimientos where reserva_id = v_ra and user_id = u2) = v_cuota,
    v_j::text);

  -- ── El dueño apaga una cancha y despublica el otro recinto ───
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_actualizar_cancha(%L, p_activa := false)::text)', k_off), 'aal2');
  insert into r229 values ('0 montaje: el dueño apagó la cancha',
    (select not activa from public.canchas_reservables where id = k_off), v_j::text);
  v_j := pg_temp.como(u_dueno, format('select json_build_object(''r'', public.admin_publicar_complejo(%L, false)::text)', v_comp2), 'aal2');
  insert into r229 values ('0 montaje: el dueño despublicó el recinto',
    (select not publicado from public.complejos where id = v_comp2), v_j::text);

  -- ════════════════ A. Dividida, cancha apagada, una parte ya pagada ════════════════
  v_j := pg_temp.como(u3, format('select public.autorizar_cobro_reserva(%L, %s)', v_ra, v_cuota));
  insert into r229 values ('A1 cancha apagada: no cobra y dice cancha_no_disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'cancha_no_disponible', v_j::text);
  insert into r229 values ('A2 al que intentó pagar no se le cobró nada',
    not exists (select 1 from public.balance_movimientos where reserva_id = v_ra and user_id = u3), '');
  insert into r229 values ('A3 el grupo queda rechazada',
    (select estado from public.reservas where id = v_ra) = 'rechazada', (select estado from public.reservas where id = v_ra));
  select coalesce(sum(monto), 0)::int into v_saldo from public.balance_movimientos where user_id = u2;
  insert into r229 values ('A4 al organizador se le devolvió su parte entera', v_saldo = 100000, 'saldo=' || v_saldo);
  select count(*) into v_n from public.notifications
   where user_id = u2 and type = 'reserva_parte_devuelta' and title = 'La cancha ya no está disponible';
  insert into r229 values ('A5 y se le avisó por qué', v_n = 1, 'n=' || v_n);

  -- ════════════════ B. Dividida en un recinto despublicado ════════════════
  select cuota into v_cuota from public.reservas where id = v_rb;
  v_j := pg_temp.como(u1, format('select public.autorizar_cobro_reserva(%L, %s)', v_rb, v_cuota));
  insert into r229 values ('B1 recinto despublicado: no cobra y dice cancha_no_disponible',
    (v_j->>'ok')::boolean is false and v_j->>'reason' = 'cancha_no_disponible', v_j::text);
  insert into r229 values ('B2 no hay movimientos y el grupo queda rechazada',
    not exists (select 1 from public.balance_movimientos where reserva_id = v_rb)
      and (select estado from public.reservas where id = v_rb) = 'rechazada',
    (select estado from public.reservas where id = v_rb));

  -- ════════════════ C. Carga para una reserva de cancha apagada ════════════════
  v_j := pg_temp.como(u4, format('select public.iniciar_carga_saldo(null, %L)', v_rc));
  insert into r229 values ('C1 no arma la carga: codigo cancha_no_disponible y un reason legible',
    (v_j->>'ok')::boolean is false and v_j->>'codigo' = 'cancha_no_disponible'
      and v_j->>'reason' like 'El recinto dejó de ofrecer esa cancha%', v_j::text);
  insert into r229 values ('C2 no se creó ningún pago',
    not exists (select 1 from public.pagos where user_id = u4), '');

  -- ════════════════ D. Carga para una reserva de un recinto despublicado ════════════════
  v_j := pg_temp.como(u4, format('select public.iniciar_carga_saldo(null, %L)', v_rd));
  insert into r229 values ('D1 recinto despublicado: tampoco arma la carga',
    (v_j->>'ok')::boolean is false and v_j->>'codigo' = 'cancha_no_disponible', v_j::text);
  insert into r229 values ('D2 no se creó ningún pago',
    not exists (select 1 from public.pagos where user_id = u4), '');

  -- ════════════════ E. Lo normal sigue cobrando ════════════════
  v_j := pg_temp.como(u4, format('select public.iniciar_carga_saldo(null, %L)', v_re));
  insert into r229 values ('E1 carga para una reserva de cancha encendida: crea el pago',
    (v_j->>'ok')::boolean is true and v_j->>'orden_comercio' is not null
      and exists (select 1 from public.pagos where user_id = u4 and para_reserva_id = v_re and estado = 'pendiente'),
    v_j::text);
  select cuota into v_cuota from public.reservas where id = v_re2;
  perform pg_temp.como(u2, format('select public.autorizar_cobro_reserva(%L, %s)', v_re2, v_cuota));
  perform pg_temp.como(u2, format($q$select public.invitar_participante_reserva(%L, %L, 'jugador')$q$, v_re2, u3));
  v_j := pg_temp.como(u3, format('select public.autorizar_cobro_reserva(%L, %s)', v_re2, v_cuota));
  select count(*) into v_n from public.balance_movimientos
   where reserva_id = v_re2 and tipo = 'cobro_reserva' and monto = -v_cuota and user_id in (u2, u3);
  insert into r229 values ('E2 dividida con la cancha encendida: cobra a los dos y confirma',
    (v_j->>'confirmada')::boolean is true and v_n = 2
      and (select estado from public.reservas where id = v_re2) = 'confirmada', v_j::text || ' n=' || v_n);

  -- ════════════════ F. Carga simple ════════════════
  v_j := pg_temp.como(u5, 'select public.iniciar_carga_saldo(10000, null)');
  insert into r229 values ('F1 carga sin reserva: crea el pago como siempre',
    (v_j->>'ok')::boolean is true
      and exists (select 1 from public.pagos where user_id = u5 and para_reserva_id is null
                   and estado = 'pendiente' and monto = 10000), v_j::text);

  -- ════════════════ G. Permisos ════════════════
  insert into r229 values ('G1 authenticated ejecuta las dos, anon ninguna',
    has_function_privilege('authenticated', 'public.autorizar_cobro_reserva(uuid, integer)', 'execute')
      and has_function_privilege('authenticated', 'public.iniciar_carga_saldo(integer, uuid)', 'execute')
      and not has_function_privilege('anon', 'public.autorizar_cobro_reserva(uuid, integer)', 'execute')
      and not has_function_privilege('anon', 'public.iniciar_carga_saldo(integer, uuid)', 'execute'), '');
end $$;

do $$
declare v_mal text; v_n int; v_total int;
begin
  select string_agg(caso || ' → ' || coalesce(detalle, ''), E'\n'), count(*) filter (where ok is not true)
    into v_mal, v_n from r229 where ok is not true;
  select count(*) into v_total from r229;
  if v_n > 0 then
    raise exception E'FALLARON % de % casos de la 229:\n%', v_n, v_total, v_mal;
  end if;
  raise notice '229: %/% casos OK', v_total, v_total;
end $$;

rollback;
