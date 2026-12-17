-- =============================================================
-- 219. CARGAR SALDO, CON TODOS LOS CANDADOS
--
-- Qué resuelve. Hasta hoy el saldo sólo sube con devoluciones, porque
-- `cargar_balance` (la 73) acreditaba sin cobrar y se cerró. Esta migración
-- construye la carga de verdad, y la construye pensando en quien quiera
-- aprovecharse: lo que importa no es que cargar funcione, sino que NO SE
-- PUEDA tener saldo que no se pagó.
--
-- Las reglas, y dónde vive cada una:
--
--  1. EL SALDO SÓLO SE ACREDITA EN EL SERVIDOR, CONTRA UN PAGO QUE FLOW
--     CONFIRMÓ. Lo hace `confirmar_pago` (único camino), que sólo corre con
--     `service_role` desde la Edge Function, después de preguntarle a Flow
--     con una consulta firmada. El monto sale del pago, no de la app.
--  2. UN PAGO ACREDITA UNA SOLA VEZ: índice único sobre `pago_id`, más la
--     idempotencia de `confirmar_pago`.
--  3. NO EXISTE UNA CARGA CON TARJETA SIN SU PAGO: una restricción y un
--     disparador en la propia tabla del libro. Aunque mañana alguien
--     escriba una función con un error, o conceda un permiso por descuido,
--     la base se niega a guardar una carga con tarjeta que no tenga detrás
--     un pago `pagado` del mismo usuario por el mismo monto.
--  4. LAS TABLAS DEL DINERO YA NO SE PUEDEN ESCRIBIR DESDE LA APP, ni
--     siquiera con las políticas de filas: se retiran INSERT, UPDATE,
--     DELETE y TRUNCATE a `anon` y `authenticated`. Hasta hoy sólo las
--     frenaba la falta de políticas; ahora hay dos capas.
--  5. LÍMITES, decididos en la base (`limites_de_carga`): carga mínima
--     $1.000, máxima $50.000; saldo máximo $100.000; $100.000 por día
--     ($50.000 los tres primeros días de una cuenta). Ni el cliente ni la
--     Edge Function los deciden. Cuánto se puede perder con una tarjeta
--     robada queda acotado por usuario.
--     Y UN FRENO A LAS PRUEBAS DE TARJETAS: quien acumula 5 cobros rechazados
--     en 24 horas no puede iniciar más cargas ese día. Es el patrón de quien
--     prueba tarjetas robadas con montos chicos.
--  6. UNA CARGA SE PUEDE DESHACER SÓLO SI SU SALDO SIGUE AHÍ: `revertir_carga`
--     (contracargo) resta lo acreditado únicamente cuando el saldo de la
--     persona todavía cubre esa carga completa. Si ya se gastó, no se toca
--     nada: el saldo nunca queda negativo y las reservas ya pagadas no se
--     tocan.
--  7. NO HAY RETIRO. Ninguna función devuelve saldo en dinero: el saldo
--     sólo se gasta en reservas. Lo que se carga y no se usa no vuelve a la
--     tarjeta por la app.
--  8. UNA ALARMA DIARIA: `auditar_saldos` revisa que cada peso del libro
--     tenga su pago, que ningún pago quede sin acreditar y que no haya
--     saldos negativos ni sobre el tope. Cada pasada deja una fila en
--     `auditorias_de_saldo`; una anormal además queda en el log.
--
-- `cargar_balance` se BORRA: era un tapón que ya no hace falta, y mientras
-- exista es una puerta que alguien podría volver a abrir.
--
-- Las cargas MANUALES (`metodo_carga` distinto de 'tarjeta', las que el
-- equipo siembra con `service_role`) siguen existiendo y la auditoría las
-- lista aparte, para que nunca sean silenciosas.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. Las tablas del dinero no se escriben desde la app ─────────
do $$
declare t text;
begin
  foreach t in array array[
    'balance_movimientos', 'pagos', 'autorizaciones_cobro',
    'reservas', 'reserva_participantes', 'conciliaciones'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;

-- ── 2. El libro: tipos, signos y el vínculo con el pago ──────────
alter table public.balance_movimientos
  add column if not exists pago_id uuid references public.pagos(id);

alter table public.balance_movimientos drop constraint if exists balance_movimientos_tipo_check;
alter table public.balance_movimientos add constraint balance_movimientos_tipo_check
  check (tipo in ('carga', 'cobro_reserva', 'devolucion_cancelacion', 'devolucion_reserva', 'contracargo'));

alter table public.balance_movimientos drop constraint if exists balance_movimientos_signo;
alter table public.balance_movimientos add constraint balance_movimientos_signo
  check (
    (tipo = 'carga' and monto > 0)
    or (tipo in ('cobro_reserva', 'contracargo') and monto < 0)
    or (tipo in ('devolucion_cancelacion', 'devolucion_reserva') and monto > 0)
  );

-- Una carga con tarjeta no existe sin su pago, y el pago sólo se anota en
-- cargas con tarjeta y en contracargos.
alter table public.balance_movimientos drop constraint if exists balance_carga_tarjeta_con_pago;
alter table public.balance_movimientos add constraint balance_carga_tarjeta_con_pago
  check (not (tipo = 'carga' and metodo_carga = 'tarjeta') or pago_id is not null);

alter table public.balance_movimientos drop constraint if exists balance_contracargo_con_pago;
alter table public.balance_movimientos add constraint balance_contracargo_con_pago
  check (tipo <> 'contracargo' or pago_id is not null);

alter table public.balance_movimientos drop constraint if exists balance_pago_solo_donde_va;
alter table public.balance_movimientos add constraint balance_pago_solo_donde_va
  check (pago_id is null or tipo = 'contracargo' or (tipo = 'carga' and metodo_carga = 'tarjeta'));

create unique index if not exists balance_carga_por_pago_uidx
  on public.balance_movimientos(pago_id) where tipo = 'carga';
create unique index if not exists balance_contracargo_por_pago_uidx
  on public.balance_movimientos(pago_id) where tipo = 'contracargo';

-- Un solo pendiente de carga por persona: tocar dos veces «cargar» no puede
-- abrir dos cobros.
create unique index if not exists pagos_carga_pendiente_uidx
  on public.pagos(user_id) where reserva_id is null and estado = 'pendiente';

-- El disparador es la segunda capa de la regla 3: mira el pago de verdad.
create or replace function public.tg_carga_exige_su_pago()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pago public.pagos;
  v_carga public.balance_movimientos;
begin
  if NEW.tipo = 'carga' and NEW.metodo_carga = 'tarjeta' then
    select * into v_pago from public.pagos where id = NEW.pago_id;
    if v_pago.id is null
       or v_pago.estado <> 'pagado'
       or v_pago.reserva_id is not null
       or v_pago.user_id is distinct from NEW.user_id
       or v_pago.monto <> NEW.monto then
      raise exception 'Una carga con tarjeta sólo se acredita contra un pago confirmado por el proveedor, del mismo usuario y por el mismo monto'
        using errcode = '23514';
    end if;
  elsif NEW.tipo = 'contracargo' then
    select * into v_carga from public.balance_movimientos
     where pago_id = NEW.pago_id and tipo = 'carga';
    if v_carga.id is null
       or v_carga.user_id is distinct from NEW.user_id
       or v_carga.monto <> -NEW.monto then
      raise exception 'Un contracargo sólo anula una carga existente, del mismo usuario y por el mismo monto'
        using errcode = '23514';
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists tg_carga_exige_su_pago on public.balance_movimientos;
create trigger tg_carga_exige_su_pago
  before insert on public.balance_movimientos
  for each row execute function public.tg_carga_exige_su_pago();

revoke all on function public.tg_carga_exige_su_pago() from public, anon, authenticated;

-- ── 3. Se cierra el tapón viejo ──────────────────────────────────
drop function if exists public.cargar_balance(integer, text);

-- ── 4. Los límites ───────────────────────────────────────────────
create or replace function public.limites_de_carga()
returns json
language sql
immutable
set search_path = public
as $$
  select json_build_object(
    'minimo', 1000,
    'maximo', 50000,
    'saldo_maximo', 100000,
    'por_dia', 100000,
    'por_dia_cuenta_nueva', 50000,
    'dias_cuenta_nueva', 3,
    'fallidos_por_dia', 5
  );
$$;

revoke all on function public.limites_de_carga() from public, anon;
grant execute on function public.limites_de_carga() to authenticated;

create or replace function public.monto_clp_texto(p_monto bigint)
returns text
language sql
immutable
set search_path = public
as $$
  select '$' || replace(to_char(p_monto, 'FM999,999,999'), ',', '.');
$$;

revoke all on function public.monto_clp_texto(bigint) from public, anon;
grant execute on function public.monto_clp_texto(bigint) to authenticated;

-- Cuánto puede cargar `p_user` ahora mismo y por qué tope. Una sola cuenta
-- para que `iniciar_carga_saldo` y la pantalla lean lo mismo.
create or replace function public.cupo_de_carga(p_user uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_lim json := public.limites_de_carga();
  v_saldo integer;
  v_hoy integer;
  v_fallidos integer;
  v_nueva boolean;
  v_tope_dia integer;
  v_por_saldo integer;
  v_por_dia integer;
  v_hasta integer;
begin
  select coalesce(sum(monto), 0)::integer into v_saldo
    from public.balance_movimientos where user_id = p_user;

  select coalesce(sum(monto), 0)::integer into v_hoy
    from public.pagos
   where user_id = p_user and reserva_id is null
     and estado in ('pagado', 'reversar')
     and created_at > now() - interval '24 hours';

  select count(*)::integer into v_fallidos
    from public.pagos
   where user_id = p_user and reserva_id is null and estado = 'fallido'
     and created_at > now() - interval '24 hours';

  select (u.created_at > now() - make_interval(days => (v_lim->>'dias_cuenta_nueva')::int))
    into v_nueva
    from auth.users u where u.id = p_user;
  v_nueva := coalesce(v_nueva, true);

  v_tope_dia := case when v_nueva then (v_lim->>'por_dia_cuenta_nueva')::int
                     else (v_lim->>'por_dia')::int end;
  v_por_saldo := greatest(0, (v_lim->>'saldo_maximo')::int - v_saldo);
  v_por_dia := greatest(0, v_tope_dia - v_hoy);
  v_hasta := greatest(0, least((v_lim->>'maximo')::int, v_por_saldo, v_por_dia));
  -- Demasiados cobros rechazados: se corta, sin importar el resto del cupo.
  if v_fallidos >= (v_lim->>'fallidos_por_dia')::int then v_hasta := 0; end if;

  return json_build_object(
    'saldo', v_saldo,
    'minimo', (v_lim->>'minimo')::int,
    'maximo', (v_lim->>'maximo')::int,
    'saldo_maximo', (v_lim->>'saldo_maximo')::int,
    'tope_diario', v_tope_dia,
    'cargado_hoy', v_hoy,
    'fallidos_hoy', v_fallidos,
    'cuenta_nueva', v_nueva,
    'puede_cargar_hasta', v_hasta,
    'limita', case
      when v_fallidos >= (v_lim->>'fallidos_por_dia')::int then 'intentos'
      when v_hasta = 0 and v_por_saldo = 0 then 'saldo'
      when v_hasta = 0 and v_por_dia = 0 then 'dia'
      when v_hasta = v_por_saldo and v_por_saldo < (v_lim->>'maximo')::int then 'saldo'
      when v_hasta = v_por_dia and v_por_dia < (v_lim->>'maximo')::int then 'dia'
      else 'carga'
    end
  );
end;
$$;

revoke all on function public.cupo_de_carga(uuid) from public, anon, authenticated;

-- Lo que ve la pantalla: sólo lo propio.
create or replace function public.mis_limites_de_carga()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    return json_build_object('ok', false, 'reason', 'No autenticado');
  end if;
  return (json_build_object('ok', true)::jsonb || public.cupo_de_carga(v_me)::jsonb)::json;
end;
$$;

revoke all on function public.mis_limites_de_carga() from public, anon;
grant execute on function public.mis_limites_de_carga() to authenticated;

-- ── 5. Empezar una carga ─────────────────────────────────────────
-- Crea (o reusa) el pago pendiente y devuelve lo que la Edge Function
-- necesita para armar el cobro. Aplica TODOS los límites. No habla con nadie
-- de afuera.
create or replace function public.iniciar_carga_saldo(p_monto integer)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_lim json := public.limites_de_carga();
  v_cupo json;
  v_pago public.pagos;
  v_orden text;
begin
  if v_me is null then
    return json_build_object('ok', false, 'reason', 'No autenticado');
  end if;
  if p_monto is null or p_monto < 1 then
    return json_build_object('ok', false, 'reason', 'Monto inválido');
  end if;
  if p_monto < (v_lim->>'minimo')::int then
    return json_build_object('ok', false, 'reason',
      'La carga mínima es ' || public.monto_clp_texto((v_lim->>'minimo')::int));
  end if;
  if p_monto > (v_lim->>'maximo')::int then
    return json_build_object('ok', false, 'reason',
      'La carga máxima es ' || public.monto_clp_texto((v_lim->>'maximo')::int));
  end if;

  -- El mismo candado con el que se gasta el saldo: la lectura de cuánto hay
  -- y la creación del cobro no se pisan con otro toque ni con un gasto.
  perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_me::text, 0));

  v_cupo := public.cupo_de_carga(v_me);
  if p_monto > (v_cupo->>'puede_cargar_hasta')::int then
    return json_build_object('ok', false, 'reason',
      case v_cupo->>'limita'
        when 'saldo' then 'Tu saldo no puede pasar de ' || public.monto_clp_texto((v_cupo->>'saldo_maximo')::int)
                          || '. Puedes cargar hasta ' || public.monto_clp_texto((v_cupo->>'puede_cargar_hasta')::int) || ' ahora.'
        when 'intentos' then 'Hubo varios pagos rechazados hoy. Por seguridad, no se pueden hacer más cargas hasta mañana.'
        when 'dia' then 'Llegaste al límite de carga de hoy (' || public.monto_clp_texto((v_cupo->>'tope_diario')::int)
                        || '). Inténtalo mañana o con un monto menor.'
        else 'La carga máxima es ' || public.monto_clp_texto((v_cupo->>'maximo')::int)
      end,
      'puede_cargar_hasta', (v_cupo->>'puede_cargar_hasta')::int);
  end if;

  -- Reusar el pendiente en vez de crear otro. Si el monto cambió, el
  -- pendiente viejo ya no sirve: se ajusta y la Edge Function, al ver que el
  -- monto que Flow conoce no coincide, lo cierra y pide uno nuevo.
  select * into v_pago from public.pagos
   where user_id = v_me and reserva_id is null and estado = 'pendiente'
   limit 1;
  if v_pago.id is not null then
    if v_pago.monto <> p_monto then
      update public.pagos set monto = p_monto, actualizado_at = now()
       where id = v_pago.id returning * into v_pago;
    end if;
    return json_build_object('ok', true, 'pago_id', v_pago.id,
                             'orden_comercio', v_pago.orden_comercio,
                             'monto', v_pago.monto, 'reusado', true);
  end if;

  v_orden := 'FF-C-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.pagos (user_id, reserva_id, monto, proveedor, orden_comercio)
  values (v_me, null, p_monto, 'flow', v_orden)
  returning * into v_pago;

  return json_build_object('ok', true, 'pago_id', v_pago.id,
                           'orden_comercio', v_pago.orden_comercio,
                           'monto', v_pago.monto, 'reusado', false);
end;
$$;

revoke all on function public.iniciar_carga_saldo(integer) from public, anon;
grant execute on function public.iniciar_carga_saldo(integer) to authenticated;

-- ── 6. Flow confirmó: ahora sí se acredita ───────────────────────
-- ÚNICO lugar donde entra una carga con tarjeta al libro. Es el cuerpo
-- vigente de `confirmar_pago` (la 214 y anteriores) con una sola rama
-- distinta: la de la carga de saldo (`reserva_id is null`).
create or replace function public.confirmar_pago(
    p_orden_comercio text,
    p_referencia text default null,
    p_datos jsonb default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_pago public.pagos;
    v_reserva public.reservas;
    v_lock_key bigint;
    v_ocupado boolean;
    v_pagado integer;
    v_falta integer;
    v_otros integer;
    v_saldo integer;
begin
    select * into v_pago from public.pagos
     where orden_comercio = p_orden_comercio
     for update;

    if v_pago.id is null then
        return json_build_object('ok', false, 'reason', 'Orden desconocida');
    end if;

    -- Idempotencia: el aviso llegó dos veces.
    if v_pago.estado = 'pagado' then
        return json_build_object('ok', true, 'ya_estaba', true, 'pago_id', v_pago.id);
    end if;
    if v_pago.estado in ('reversar', 'reversado') then
        return json_build_object('ok', true, 'ya_estaba', true, 'pago_id', v_pago.id,
                                 'estado', v_pago.estado);
    end if;
    if v_pago.estado <> 'pendiente' then
        return json_build_object('ok', false, 'reason',
                                 'El pago está en estado ' || v_pago.estado);
    end if;

    -- ── Una carga de saldo: no tiene reserva ni bloque que disputar ──
    if v_pago.reserva_id is null then
        -- El mismo candado con el que se gasta: la persona no puede ver un
        -- saldo a medias.
        perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_pago.user_id::text, 0));

        update public.pagos
           set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(p_datos, datos)
         where id = v_pago.id;

        -- El pago ya está `pagado` en esta transacción, que es lo que el
        -- disparador del libro exige. El índice único por `pago_id` es la
        -- barrera contra acreditar dos veces.
        insert into public.balance_movimientos (user_id, tipo, monto, metodo_carga, pago_id)
        values (v_pago.user_id, 'carga', v_pago.monto, 'tarjeta', v_pago.id)
        on conflict (pago_id) where tipo = 'carga' do nothing;

        select coalesce(sum(monto), 0)::integer into v_saldo
          from public.balance_movimientos where user_id = v_pago.user_id;

        insert into public.notifications (user_id, type, title, body, data)
        values (v_pago.user_id, 'balance_cargado', 'Saldo cargado',
                'Se agregaron ' || public.monto_clp_texto(v_pago.monto) || ' a tu saldo FutFinder.',
                jsonb_build_object('monto', v_pago.monto, 'pagoId', v_pago.id));

        return json_build_object('ok', true, 'pago_id', v_pago.id, 'tipo', 'carga',
                                 'resultado', 'cargada', 'saldo', v_saldo);
    end if;

    select * into v_reserva from public.reservas where id = v_pago.reserva_id for update;

    -- Mismo candado que `confirmar_reserva`: sin esto, dos pagos del
    -- mismo bloque podrían confirmarse los dos.
    v_lock_key := hashtextextended(
        v_reserva.cancha_id::text || '|' || v_reserva.fecha::text || '|' || v_reserva.hora_inicio::text, 0
    );
    perform pg_advisory_xact_lock(v_lock_key);

    select exists (
        select 1 from public.reservas r
         where r.cancha_id = v_reserva.cancha_id
           and r.fecha = v_reserva.fecha
           and r.hora_inicio = v_reserva.hora_inicio
           and r.estado = 'confirmada'
           and r.id <> v_reserva.id
    ) into v_ocupado;

    if v_ocupado or v_reserva.estado not in ('armando', 'procesando') then
        -- Pagó y no hay cancha. Este pago queda para devolver…
        update public.pagos
           set estado = 'reversar', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(p_datos, datos)
         where id = v_pago.id;

        update public.reservas
           set estado = 'rechazada'
         where id = v_reserva.id and estado in ('armando', 'procesando');

        insert into public.notifications (user_id, type, title, body, data)
        values (v_pago.user_id, 'reserva_cancelada', 'No pudimos tomar esa hora',
                'Otro grupo confirmó ese horario justo antes. Te devolvemos el total del pago.',
                jsonb_build_object('reservaId', v_reserva.id, 'pagoId', v_pago.id));

        -- …y los de todos los demás que ya habían puesto su parte. Es el
        -- caso que no existía con un solo pagador.
        v_otros := public.reversar_pagos_de_reserva(
            v_reserva.id,
            'No pudimos tomar esa hora',
            'Otro grupo confirmó ese horario justo antes. Te devolvemos tu parte del pago.');

        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'reversar',
                                 'otros_reversados', v_otros,
                                 'reason', 'Otro grupo tomó ese horario');
    end if;

    update public.pagos
       set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
           referencia_externa = coalesce(p_referencia, referencia_externa),
           datos = coalesce(p_datos, datos)
     where id = v_pago.id;

    -- ¿Ya está toda la plata? La regla es el dinero y no la gente: contar
    -- personas obligaría a decidir qué pasa si el grupo cambia de tamaño.
    select coalesce(sum(monto), 0) into v_pagado
      from public.pagos
     where reserva_id = v_reserva.id and estado = 'pagado';

    -- Lo que paga el jugador: la cancha más el cargo por servicio.
    v_falta := v_reserva.total_jugador - v_pagado;

    if v_falta > 0 then
        return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'parcial',
                                 'pagado', v_pagado, 'falta', v_falta,
                                 'reserva_id', v_reserva.id);
    end if;

    update public.reservas
       set estado = 'confirmada', confirmada_at = now()
     where id = v_reserva.id;

    return json_build_object('ok', true, 'pago_id', v_pago.id, 'resultado', 'confirmada',
                             'reserva_id', v_reserva.id);
end;
$$;

revoke all on function public.confirmar_pago(text, text, jsonb) from public, anon, authenticated;

-- ── 7. Un cobro de carga que no se pudo acreditar ────────────────
-- Es el cuerpo vigente (178) con un aviso que sirve también cuando no hay
-- reserva: antes hablaba siempre de «tu reserva».
create or replace function public.pago_cobrado_sin_reserva(
    p_orden_comercio text,
    p_referencia text,
    p_datos jsonb,
    p_motivo text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pago public.pagos;
begin
  select * into v_pago from public.pagos where orden_comercio = p_orden_comercio for update;
  if v_pago.id is null then
    return json_build_object('ok', false, 'reason', 'Orden desconocida');
  end if;
  -- Idempotente: Flow reintenta el aviso.
  if v_pago.estado in ('pagado', 'reversar', 'reversado') then
    return json_build_object('ok', true, 'ya_estaba', true, 'estado', v_pago.estado);
  end if;

  update public.pagos
     set estado = 'reversar',
         pagado_at = coalesce(pagado_at, now()),
         actualizado_at = now(),
         referencia_externa = coalesce(p_referencia, referencia_externa),
         datos = coalesce(p_datos, datos),
         reversa_nota = left(coalesce(p_motivo, 'Cobro sin reserva que confirmar'), 500)
   where id = v_pago.id;

  if v_pago.user_id is not null then
    insert into public.notifications (user_id, type, title, body, data)
    values (v_pago.user_id, 'reserva_cancelada', 'Te devolveremos un pago',
            case when v_pago.reserva_id is null
              then 'Recibimos un pago con tarjeta para cargar saldo que no pudimos acreditar. '
                   || 'Quedó registrado para devolverte el dinero a la misma tarjeta con la que pagaste.'
              else 'Recibimos un pago con tarjeta que no pudimos asociar a tu reserva. '
                   || 'Quedó registrado para devolución a la misma tarjeta con la que pagaste.'
            end,
            jsonb_build_object('reservaId', v_pago.reserva_id, 'pagoId', v_pago.id));
  end if;

  return json_build_object('ok', true, 'resultado', 'reversar', 'pago_id', v_pago.id);
end;
$$;

revoke all on function public.pago_cobrado_sin_reserva(text, text, jsonb, text) from public, anon, authenticated;

-- ── 8. Deshacer una carga (contracargo) ──────────────────────────
-- Sólo `service_role`. Resta del saldo lo que ese pago había acreditado, pero
-- SÓLO SI ESE DINERO SIGUE EN EL SALDO (decisión de Vicente, 2026-12-17): si
-- ya se gastó, no se revierte nada y el saldo nunca queda negativo. Lo que se
-- gastó en reservas ya es del recinto y no se persigue por esta vía.
create or replace function public.revertir_carga(p_pago_id uuid, p_motivo text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pago public.pagos;
  v_carga public.balance_movimientos;
  v_saldo integer;
begin
  select * into v_pago from public.pagos where id = p_pago_id for update;
  if v_pago.id is null or v_pago.reserva_id is not null then
    return json_build_object('ok', false, 'reason', 'Ese pago no es una carga de saldo');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || v_pago.user_id::text, 0));

  select * into v_carga from public.balance_movimientos
   where pago_id = p_pago_id and tipo = 'carga';
  if v_carga.id is null then
    return json_build_object('ok', false, 'reason', 'Esa carga nunca se acreditó');
  end if;
  if exists (select 1 from public.balance_movimientos
              where pago_id = p_pago_id and tipo = 'contracargo') then
    return json_build_object('ok', true, 'ya_estaba', true);
  end if;

  -- Sólo si ese saldo sigue ahí. Con el candado tomado, nadie lo gasta entre
  -- esta lectura y el movimiento de abajo.
  select coalesce(sum(monto), 0)::integer into v_saldo
    from public.balance_movimientos where user_id = v_carga.user_id;
  if v_saldo < v_carga.monto then
    return json_build_object('ok', false, 'reason', 'saldo_gastado',
                             'saldo', v_saldo, 'monto', v_carga.monto);
  end if;

  insert into public.balance_movimientos (user_id, tipo, monto, pago_id)
  values (v_carga.user_id, 'contracargo', -v_carga.monto, p_pago_id);

  update public.pagos
     set estado = 'reversado', reversado_at = now(), actualizado_at = now(),
         reversa_nota = left(coalesce(nullif(trim(p_motivo), ''), 'Contracargo de la carga'), 500)
   where id = p_pago_id;

  select coalesce(sum(monto), 0)::integer into v_saldo
    from public.balance_movimientos where user_id = v_carga.user_id;

  insert into public.notifications (user_id, type, title, body, data)
  values (v_carga.user_id, 'balance_cargado', 'Ajuste en tu saldo',
          'Anulamos una carga de ' || public.monto_clp_texto(v_carga.monto)
          || ' porque el pago no quedó firme.',
          jsonb_build_object('monto', -v_carga.monto, 'pagoId', p_pago_id));

  return json_build_object('ok', true, 'saldo', v_saldo);
end;
$$;

revoke all on function public.revertir_carga(uuid, text) from public, anon, authenticated;

-- ── 9. La alarma: que cada peso del libro tenga su pago ──────────
create table if not exists public.auditorias_de_saldo (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ok boolean not null,
  hallazgos jsonb not null default '{}'::jsonb
);
alter table public.auditorias_de_saldo enable row level security;
revoke all on public.auditorias_de_saldo from public, anon, authenticated;

create or replace function public.auditar_saldos()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lim json := public.limites_de_carga();
  v_h jsonb := '{}'::jsonb;
  v_n integer;
  v_x jsonb;
begin
  -- A. Una carga con tarjeta sin su pago pagado, del mismo usuario y monto.
  select coalesce(jsonb_agg(jsonb_build_object('movimiento', m.id, 'usuario', m.user_id, 'monto', m.monto)), '[]'::jsonb)
    into v_x
    from public.balance_movimientos m
    left join public.pagos p on p.id = m.pago_id
   where m.tipo = 'carga' and m.metodo_carga = 'tarjeta'
     and (p.id is null or p.estado not in ('pagado', 'reversado')
          or p.user_id is distinct from m.user_id or p.monto <> m.monto);
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('cargas_sin_su_pago', v_x); end if;

  -- B. Un pago de carga cobrado que nunca se acreditó: la persona pagó y
  --    no tiene su saldo.
  select coalesce(jsonb_agg(jsonb_build_object('pago', p.id, 'usuario', p.user_id, 'monto', p.monto)), '[]'::jsonb)
    into v_x
    from public.pagos p
   where p.reserva_id is null and p.estado = 'pagado'
     and not exists (select 1 from public.balance_movimientos m where m.pago_id = p.id and m.tipo = 'carga');
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('pagos_sin_acreditar', v_x); end if;

  -- C. Un pago de carga «reversado» que sí se había acreditado y no se anuló.
  select coalesce(jsonb_agg(jsonb_build_object('pago', p.id, 'usuario', p.user_id, 'monto', p.monto)), '[]'::jsonb)
    into v_x
    from public.pagos p
   where p.reserva_id is null and p.estado = 'reversado'
     and exists (select 1 from public.balance_movimientos m where m.pago_id = p.id and m.tipo = 'carga')
     and not exists (select 1 from public.balance_movimientos m where m.pago_id = p.id and m.tipo = 'contracargo');
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('reversados_sin_anular', v_x); end if;

  -- D. Saldos negativos (un contracargo sobre saldo gastado: hay que mirarlo).
  select coalesce(jsonb_agg(jsonb_build_object('usuario', s.user_id, 'saldo', s.saldo)), '[]'::jsonb)
    into v_x
    from (select user_id, sum(monto)::integer as saldo
            from public.balance_movimientos where user_id is not null
           group by user_id having sum(monto) < 0) s;
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('saldos_negativos', v_x); end if;

  -- E. Saldos sobre el tope, sin contar las cargas manuales del equipo.
  select coalesce(jsonb_agg(jsonb_build_object('usuario', s.user_id, 'saldo', s.saldo)), '[]'::jsonb)
    into v_x
    from (select user_id, sum(monto)::integer as saldo
            from public.balance_movimientos
           where user_id is not null
             and not (tipo = 'carga' and metodo_carga is distinct from 'tarjeta')
           group by user_id
          having sum(monto) > (v_lim->>'saldo_maximo')::int) s;
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('saldos_sobre_el_tope', v_x); end if;

  -- F. Cargas manuales posteriores a esta migración: no son un error, pero
  --    nunca deben pasar sin que alguien las vea.
  select coalesce(jsonb_agg(jsonb_build_object('movimiento', m.id, 'usuario', m.user_id, 'monto', m.monto, 'cuando', m.created_at)), '[]'::jsonb)
    into v_x
    from public.balance_movimientos m
   where m.tipo = 'carga' and m.metodo_carga is distinct from 'tarjeta'
     and m.created_at > now() - interval '48 hours';
  if jsonb_array_length(v_x) > 0 then v_h := v_h || jsonb_build_object('cargas_manuales_recientes', v_x); end if;

  -- G. Cobros de carga viejos que siguen pendientes (la conciliación debió
  --    resolverlos).
  select count(*) into v_n from public.pagos
   where reserva_id is null and estado = 'pendiente' and created_at < now() - interval '2 hours';
  if v_n > 0 then v_h := v_h || jsonb_build_object('cargas_pendientes_viejas', v_n); end if;

  -- Las cargas manuales recientes se informan pero no cuentan como falla.
  return json_build_object(
    'ok', (v_h - 'cargas_manuales_recientes') = '{}'::jsonb,
    'hallazgos', v_h
  );
end;
$$;

revoke all on function public.auditar_saldos() from public, anon, authenticated;

create or replace function public.registrar_auditoria_de_saldo()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r json := public.auditar_saldos();
begin
  insert into public.auditorias_de_saldo (ok, hallazgos)
  values ((v_r->>'ok')::boolean, (v_r->'hallazgos')::jsonb);
  if (v_r->>'ok')::boolean is not true then
    raise warning '[ALERTA][saldo] la auditoría de saldos encontró diferencias: %', v_r->'hallazgos';
  end if;
  -- Se guardan 90 días: no hace falta más historia que esa.
  delete from public.auditorias_de_saldo where created_at < now() - interval '90 days';
  return v_r;
end;
$$;

revoke all on function public.registrar_auditoria_de_saldo() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'futfinder-auditar-saldos') then
    perform cron.unschedule('futfinder-auditar-saldos');
  end if;
  -- 12:00 UTC: entre las 8 y las 9 de la mañana en Chile.
  perform cron.schedule('futfinder-auditar-saldos', '0 12 * * *',
                        'select public.registrar_auditoria_de_saldo();');
end $$;
