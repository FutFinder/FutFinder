-- =============================================================
-- FutFinder migration 205: el cargo por servicio al jugador
-- =============================================================
-- CAMBIO DE MODELO DEL 2026-12-01. Hasta acá (migración 62) FutFinder
-- le cobraba una comisión al RECINTO (`comision_params`,
-- `calcular_comision`, `reserva_comisiones`). El modelo nuevo se la
-- cobra al JUGADOR, como un «cargo por servicio» que se suma al precio
-- de la cancha. El diseño completo y el porqué están en
-- docs/superpowers/specs/2026-12-01-cargo-por-servicio-y-cobro-al-unirse-design.md
-- (parte «Entrega 1»).
--
--   · 5% de la base, con piso $1.000 y techo $3.000.
--   · Los montos son FINALES, con IVA incluido; `iva_tasa` se guarda en
--     cada fila para que el día que cambie las filas viejas sigan
--     explicándose solas.
--   · El cargo nunca supera la base (una cancha en promoción de $500
--     paga $500 de cargo como máximo, no $1.000).
--
-- Esta migración NO toca la comisión al recinto de la 62: sus funciones
-- y su tabla siguen donde están hasta que una migración posterior las
-- retire (lo único que cambia es que `crear_reserva` deja de escribirla,
-- sección 2). Es la sección 1 de varias; las siguientes se agregan a este
-- mismo archivo.
--
-- CONGELADO AL RESERVAR, igual que en la 62: el monto, la tasa, el piso,
-- el techo y el IVA se guardan tal como estaban ese día. Recalcular las
-- reservas viejas con la constante de hoy corrompería la contabilidad.
--
-- Idempotente: seguro de re-ejecutar.
--
-- OJO, las funciones se reescriben enteras: conservan los parches que la
-- 176 (`is distinct from` cuando se compara con el organizador, para que
-- un organizador nulo no abra la puerta) y la 178 (candado
-- `saldo_del_pagador` en `confirmar_reserva_interna`) hicieron sobre el
-- cuerpo desplegado. Esos parches no están en las migraciones de origen
-- (55, 89, 94). El caso 27 del arnés falla si se pierden.
-- =============================================================

-- ── 1. El cálculo y dónde se guarda ──────────────────────────────

-- Los parámetros, en un solo lugar. Cambiarlos es un `create or replace`
-- en una migración nueva; las filas ya escritas no se tocan porque cada
-- una guarda los suyos.
create or replace function public.cargo_servicio_params()
returns json
language sql
immutable
set search_path = public
as $$
    select json_build_object(
        'tasa', 0.05,
        'piso', 1000,
        'techo', 3000,
        'iva_tasa', 0.19
    );
$$;

-- Único cálculo del cargo. El cliente NO debe replicar esta fórmula: el
-- valor que vale es el que quedó guardado en la fila. El
-- `least(..., p_base)` final es el mismo borde de la 62: `precio_hora`
-- admite 0 y bajos, y el cargo nunca puede ser mayor que la base.
create or replace function public.calcular_cargo_servicio(p_base integer)
returns integer
language sql
immutable
set search_path = public
as $$
    select case
        when p_base is null or p_base <= 0 then 0
        else least(
            greatest(
                (public.cargo_servicio_params()->>'piso')::integer,
                least(
                    (public.cargo_servicio_params()->>'techo')::integer,
                    round(p_base * (public.cargo_servicio_params()->>'tasa')::numeric)::integer
                )
            ),
            p_base
        )
    end;
$$;

revoke all on function public.cargo_servicio_params() from public, anon;
revoke all on function public.calcular_cargo_servicio(integer) from public, anon;
-- `authenticated` conserva EXECUTE: la app puede mostrar la regla antes
-- de que exista una reserva. Lo sensible es el monto de una reserva
-- concreta, y eso está en la tabla.
grant execute on function public.cargo_servicio_params() to authenticated;
grant execute on function public.calcular_cargo_servicio(integer) to authenticated;

-- Lo que paga el jugador por una reserva: la cancha más el cargo. Las
-- reservas anteriores quedan con cargo 0 y total = precio_total.
alter table public.reservas
    add column if not exists cargo_servicio integer not null default 0
        check (cargo_servicio >= 0);

alter table public.reservas
    add column if not exists total_jugador integer
        generated always as (precio_total + cargo_servicio) stored;

-- El cargo de cada reserva, congelado. `base` es el monto sobre el que se
-- aplicó el porcentaje; se guarda explícito para no tener que
-- reinterpretar las filas viejas si la base cambia de definición.
create table if not exists public.reserva_cargos_servicio (
    reserva_id uuid primary key references public.reservas(id) on delete cascade,
    base integer not null check (base >= 0),
    tasa numeric(5, 4) not null check (tasa >= 0 and tasa <= 1),
    piso integer not null check (piso >= 0),
    techo integer not null check (techo >= 0),
    iva_tasa numeric(5, 4) not null check (iva_tasa >= 0 and iva_tasa <= 1),
    monto integer not null check (monto >= 0),
    created_at timestamptz not null default now(),

    -- El cargo nunca puede superar la base: si pasa, hay un error de
    -- cálculo, no un caso raro.
    constraint reserva_cargos_servicio_no_supera_base check (monto <= base)
);

alter table public.reserva_cargos_servicio enable row level security;

-- Lectura sólo para el organizador y los participantes de la reserva (en
-- modalidad `completa` el organizador no figura en `reserva_participantes`,
-- por eso se mira también `es_organizador_de_reserva`). Los administradores
-- del complejo NO la leen: el cargo es entre FutFinder y el jugador. `to
-- authenticated` para que una consulta de `anon` devuelva cero filas en
-- vez de chocar con un error de privilegio en el helper.
drop policy if exists "reserva_cargos_servicio_select" on public.reserva_cargos_servicio;
create policy "reserva_cargos_servicio_select"
    on public.reserva_cargos_servicio for select
    to authenticated
    using (
        public.es_organizador_de_reserva(reserva_id, auth.uid())
        or public.es_participante_de_reserva(reserva_id, auth.uid())
    );
-- Sin policies de escritura: sólo las escriben funciones `security
-- definer`. Nadie más, nunca.

-- ── 2. crear_reserva congela el cargo y deja de escribir la comisión ──
-- Cuerpo de la 84 (verificado igual a producción) con cuatro cambios:
-- calcula el cargo sobre la cancha, lo guarda en la reserva y en
-- `reserva_cargos_servicio`, la cuota de `jugadores` lo incluye, y ya no
-- inserta en `reserva_comisiones`. La respuesta suma `cargo_servicio` y
-- `total_jugador`. Misma firma y mismos permisos.
create or replace function public.crear_reserva(
    p_cancha_id uuid,
    p_fecha date,
    p_hora_inicio time,
    p_modalidad text,
    -- El `default 'balance'` se conserva tal cual estaba: quitarlo haría
    -- que Postgres se niegue a reemplazar la función, y cambiarlo movería
    -- el medio de pago por omisión de quien la llame sin nombrarlo.
    p_medio_pago text default 'balance',
    p_n_jugadores integer default null,
    p_es_desafio_club boolean default false,
    p_club_organizador_id uuid default null,
    p_club_rival_id uuid default null,
    p_contacto_nombre text default null,
    p_contacto_telefono text default null,
    p_cobros uuid[] default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_cancha public.canchas_reservables;
    v_hora_fin time;
    v_precio_total integer;
    v_cuota integer;
    v_estado text;
    v_reserva_id uuid;
    v_ocupada boolean;
    v_contacto_tel text;
    v_precio_cancha integer;
    v_cargo integer;
    v_total_cobros integer := 0;
    v_n_cobros integer := 0;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    if p_modalidad not in ('completa', 'capitanes', 'jugadores') then
        return json_build_object('ok', false, 'reason', 'Modalidad inválida');
    end if;
    if p_medio_pago not in ('balance', 'tarjeta') then
        return json_build_object('ok', false, 'reason', 'Medio de pago inválido');
    end if;
    if p_modalidad in ('capitanes', 'jugadores') and p_medio_pago <> 'balance' then
        return json_build_object('ok', false, 'reason', 'Esta modalidad requiere Balance FutFinder');
    end if;
    if p_modalidad = 'jugadores' and (p_n_jugadores is null or p_n_jugadores < 2) then
        return json_build_object('ok', false, 'reason', 'Indica cuántos jugadores participan (mínimo 2)');
    end if;
    if p_es_desafio_club and (p_club_organizador_id is null or p_club_rival_id is null) then
        return json_build_object('ok', false, 'reason', 'Falta indicar los clubes del desafío');
    end if;

    -- Contacto obligatorio (migración 67).
    if p_contacto_nombre is null or length(trim(p_contacto_nombre)) < 2 then
        return json_build_object('ok', false, 'reason', 'Escribe un nombre de contacto');
    end if;
    v_contacto_tel := public.normaliza_telefono_cl(p_contacto_telefono);
    if v_contacto_tel is null then
        return json_build_object('ok', false, 'reason', 'Revisa el teléfono: son 9 dígitos y parte con 9');
    end if;

    if p_modalidad <> 'jugadores' then
        p_n_jugadores := null;
    end if;
    if not p_es_desafio_club then
        p_club_organizador_id := null;
        p_club_rival_id := null;
    end if;

    select * into v_cancha from public.canchas_reservables where id = p_cancha_id;
    if v_cancha is null or not v_cancha.activa then
        return json_build_object('ok', false, 'reason', 'Cancha no disponible');
    end if;

    -- Una hora que ya empezó no se reserva (migración 84). Va ANTES de
    -- calcular precios y cargos: si ya pasó, no hay nada que cobrar.
    if public.inicio_de_reserva(p_fecha, p_hora_inicio) <= now() then
        return json_build_object('ok', false, 'reason', 'Esa hora ya pasó. Elige otra.');
    end if;

    v_hora_fin := p_hora_inicio + (v_cancha.duracion_slot_min || ' minutes')::interval;
    v_precio_cancha := public.precio_de_bloque(p_cancha_id, p_fecha, p_hora_inicio);

    -- Cobros adicionales (migración 68). Se validan contra el complejo de
    -- ESTA cancha y solo los activos: un id de otro recinto, o uno
    -- apagado, no entra. Se cuenta cuántos coinciden para detectar un id
    -- inválido en vez de ignorarlo en silencio y cobrar de menos.
    if p_cobros is not null and array_length(p_cobros, 1) > 0 then
        select count(*), coalesce(sum(cc.precio), 0)
          into v_n_cobros, v_total_cobros
          from public.complejo_cobros cc
         where cc.id = any(p_cobros)
           and cc.activo
           and cc.complejo_id = v_cancha.complejo_id;

        if v_n_cobros <> array_length(array(select distinct unnest(p_cobros)), 1) then
            return json_build_object('ok', false, 'reason', 'Alguno de los adicionales ya no está disponible');
        end if;
    end if;

    -- El precio total es cancha + adicionales. El cargo por servicio se
    -- calcula sobre la CANCHA sola (no sobre los adicionales) y se suma
    -- aparte: lo que paga el jugador es precio_total + cargo.
    v_precio_total := v_precio_cancha + v_total_cobros;
    v_cargo := public.calcular_cargo_servicio(v_precio_cancha);

    select exists (
        select 1 from public.reservas
         where cancha_id = p_cancha_id
           and fecha = p_fecha
           and hora_inicio = p_hora_inicio
           and estado = 'confirmada'
    ) into v_ocupada;
    if v_ocupada then
        return json_build_object('ok', false, 'reason', 'ocupado');
    end if;

    if public.slot_bloqueado(p_cancha_id, p_fecha, p_hora_inicio, v_hora_fin) then
        return json_build_object('ok', false, 'reason', 'bloqueado');
    end if;

    if p_modalidad = 'jugadores' then
        -- La cuota reparte lo que paga el jugador, cargo incluido.
        -- `total_jugador` es columna generada: se calcula acá, no se lee.
        v_cuota := ceil((v_precio_total + v_cargo)::numeric / p_n_jugadores);
    end if;

    v_estado := case when p_modalidad = 'completa' then 'procesando' else 'armando' end;

    insert into public.reservas (
        cancha_id, organizador_id, fecha, hora_inicio, hora_fin,
        precio_total, precio_cancha, cargo_servicio, modalidad, medio_pago, n_jugadores, cuota, estado,
        es_desafio_club, club_organizador_id, club_rival_id
    ) values (
        p_cancha_id, v_me, p_fecha, p_hora_inicio, v_hora_fin,
        v_precio_total, v_precio_cancha, v_cargo, p_modalidad, p_medio_pago, p_n_jugadores, v_cuota, v_estado,
        p_es_desafio_club, p_club_organizador_id, p_club_rival_id
    )
    returning id into v_reserva_id;

    -- Se copian NOMBRE y PRECIO, no solo el id: cambiar el precio del
    -- cobro mañana no puede reescribir lo que se cobró hoy.
    if p_cobros is not null and array_length(p_cobros, 1) > 0 then
        insert into public.reserva_cobros (reserva_id, cobro_id, nombre, precio)
        select distinct v_reserva_id, cc.id, cc.nombre, cc.precio
          from public.complejo_cobros cc
         where cc.id = any(p_cobros) and cc.activo and cc.complejo_id = v_cancha.complejo_id;
    end if;

    -- Cargo por servicio, CONGELADO acá y para siempre. La base es la
    -- cancha sola. Desde la 205 ya no se escribe la comisión al recinto
    -- (`reserva_comisiones`): las filas anteriores quedan como estaban.
    insert into public.reserva_cargos_servicio
        (reserva_id, base, tasa, piso, techo, iva_tasa, monto)
    values (
        v_reserva_id,
        v_precio_cancha,
        (public.cargo_servicio_params()->>'tasa')::numeric,
        (public.cargo_servicio_params()->>'piso')::integer,
        (public.cargo_servicio_params()->>'techo')::integer,
        (public.cargo_servicio_params()->>'iva_tasa')::numeric,
        v_cargo
    );

    insert into public.reserva_contacto (reserva_id, nombre, telefono)
    values (v_reserva_id, trim(p_contacto_nombre), v_contacto_tel);

    if p_modalidad in ('capitanes', 'jugadores') then
        insert into public.reserva_participantes (reserva_id, user_id, rol, estado)
        values (v_reserva_id, v_me, 'organizador', 'aceptado');
    end if;

    return json_build_object(
        'ok', true,
        'reserva_id', v_reserva_id,
        'cargo_servicio', v_cargo,
        'total_jugador', v_precio_total + v_cargo
    );
end;
$$;

revoke all on function public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])
    from public, anon;
grant execute on function public.crear_reserva(uuid, date, time, text, text, integer, boolean, uuid, uuid, text, text, uuid[])
    to authenticated;

-- ── 3. Todo lo que cobra al jugador usa `total_jugador` ──────────
-- Desde la sección 2 el jugador paga la cancha MÁS el cargo, así que todo
-- lo que calcula cuánto pone cada uno, cuánto se autoriza, cuánto falta o
-- cuánto se cobra de más pasa de `precio_total` a `total_jugador`. Donde
-- `precio_total` es el precio del RECINTO (lo que se muestra como «precio de
-- la cancha»), se queda. Cada cuerpo es copia del vigente (indicado en cada
-- una) con sólo esos cambios; los permisos se reafirman tal como están hoy.
-- Una reserva vieja tiene cargo 0 y total_jugador = precio_total, así que
-- para ellas nada cambia.

-- 3a. Cuánto le toca a cada uno. Cuerpo de la 89. Permisos de la 165:
-- sólo la usan otras funciones.
create or replace function public.cuota_de_reserva(p_reserva_id uuid, p_user_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_reserva public.reservas;
    v_participa boolean;
begin
    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva.id is null then
        return null;
    end if;

    -- La reserva completa la paga quien organiza, entera (cargo incluido).
    if v_reserva.modalidad = 'completa' then
        return case when v_reserva.organizador_id = p_user_id
                    then v_reserva.total_jugador else null end;
    end if;

    select exists (
        select 1 from public.reserva_participantes rp
         where rp.reserva_id = p_reserva_id
           and rp.user_id = p_user_id
           and rp.estado = 'aceptado'
    ) into v_participa;

    if not v_participa and v_reserva.organizador_id is distinct from p_user_id then
        return null;
    end if;

    -- Entre dos capitanes, mitad y mitad. Se redondea HACIA ARRIBA, igual
    -- que la cuota de `crear_reserva`: con un total impar, el sobrante de
    -- un peso lo pone el sistema y no queda plata sin cobrar.
    if v_reserva.modalidad = 'capitanes' then
        return ceil(v_reserva.total_jugador::numeric / 2);
    end if;

    -- Entre todos: la cuota ya está congelada en la reserva.
    return coalesce(
        v_reserva.cuota,
        ceil(v_reserva.total_jugador::numeric / greatest(coalesce(v_reserva.n_jugadores, 1), 1))
    );
end;
$$;

revoke all on function public.cuota_de_reserva(uuid, uuid) from public, anon, authenticated;

-- 3b. Confirmar un pago con tarjeta: parcial hasta que esté lo que paga el
-- jugador. Cuerpo de la 89; único cambio, `v_falta`.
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

    -- Una carga de saldo no tiene reserva. Todavía no existe ese camino,
    -- pero cuando exista entra por acá y no por otra función.
    if v_pago.reserva_id is null then
        update public.pagos
           set estado = 'pagado', pagado_at = now(), actualizado_at = now(),
               referencia_externa = coalesce(p_referencia, referencia_externa),
               datos = coalesce(p_datos, datos)
         where id = v_pago.id;
        return json_build_object('ok', true, 'pago_id', v_pago.id, 'tipo', 'carga');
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

-- 3c. El cuerpo de confirmar con Balance. Cuerpo de la 94; cambian el
-- monto de la completa, la mitad de capitanes y el control de sobrecobro.
create or replace function public.confirmar_reserva_interna(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_reserva public.reservas;
    v_lock_key bigint;
    v_ya_confirmada boolean;
    v_pagadores uuid[];
    v_montos integer[];
    v_faltan_autorizar uuid[] := array[]::uuid[];
    v_faltan_saldo uuid[] := array[]::uuid[];
    v_uid uuid;
    v_monto integer;
    v_saldo integer;
    v_ok_autorizacion boolean;
    i integer;
begin
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado = 'confirmada' then
        return json_build_object('ok', true, 'already', true);
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'La reserva no está disponible para confirmar');
    end if;
    -- Una reserva con tarjeta NO se confirma por acá: la confirma
    -- `confirmar_pago` cuando el proveedor avisa (migración 78). Cobrarla
    -- del Balance falsearía el medio de pago.
    if v_reserva.medio_pago <> 'balance' then
        return json_build_object('ok', false, 'reason',
            'Esta reserva se paga con tarjeta: se confirma sola al completar el pago');
    end if;

    -- Serializa a cualquiera que intente confirmar ESTE slot al mismo
    -- tiempo. Un `for update` normal no alcanza acá: puede que todavía
    -- no exista ninguna fila 'confirmada' que lockear (varias reservas
    -- 'armando'/'procesando' del mismo slot coexisten a propósito).
    v_lock_key := hashtextextended(
        v_reserva.cancha_id::text || '|' || v_reserva.fecha::text || '|' || v_reserva.hora_inicio::text, 0
    );
    perform pg_advisory_xact_lock(v_lock_key);

    select exists (
        select 1 from public.reservas
         where cancha_id = v_reserva.cancha_id
           and fecha = v_reserva.fecha
           and hora_inicio = v_reserva.hora_inicio
           and estado = 'confirmada'
           and id <> v_reserva.id
    ) into v_ya_confirmada;
    if v_ya_confirmada then
        return json_build_object('ok', false, 'reason', 'ocupado');
    end if;

    -- ── Pagadores y monto exacto de cada uno ──
    -- `estado = 'aceptado'` es imprescindible acá: sin filtrar, una fila
    -- 'rechazada' (que nadie borra ni limpia — es historial, igual que
    -- las autorizaciones) sigue contando como pagador para siempre.
    -- Los montos salen de `total_jugador`: cancha más cargo por servicio.
    if v_reserva.modalidad = 'completa' then
        v_pagadores := array[v_reserva.organizador_id];
        v_montos := array[v_reserva.total_jugador];
    else
        select array_agg(user_id order by user_id), array_agg(
                   case when v_reserva.modalidad = 'capitanes'
                        then ceil(v_reserva.total_jugador::numeric / 2)::integer
                        else v_reserva.cuota
                   end order by user_id)
          into v_pagadores, v_montos
          from public.reserva_participantes
         where reserva_id = p_reserva_id and estado = 'aceptado';
    end if;

    if v_pagadores is null or array_length(v_pagadores, 1) is null then
        return json_build_object('ok', false, 'reason', 'No hay participantes para cobrar');
    end if;

    -- ── El grupo tiene que estar COMPLETO ──
    -- Por CONTEO de participantes, no por sum(v_montos) = total_jugador:
    -- el redondeo hacia arriba de las cuotas casi nunca calza exacto con
    -- el total, así que comparar sumas daría falsos rechazos.
    if v_reserva.modalidad = 'capitanes' and array_length(v_pagadores, 1) <> 2 then
        return json_build_object('ok', false, 'reason', 'falta_capitan');
    end if;
    if v_reserva.modalidad = 'jugadores' and array_length(v_pagadores, 1) <> v_reserva.n_jugadores then
        return json_build_object('ok', false, 'reason', 'faltan_jugadores');
    end if;

    -- ── Aceptación + autorización vigente de CADA pagador ──
    for i in 1 .. array_length(v_pagadores, 1) loop
        v_uid := v_pagadores[i];
        v_monto := v_montos[i];

        if v_reserva.modalidad <> 'completa' and not exists (
            select 1 from public.reserva_participantes
             where reserva_id = p_reserva_id and user_id = v_uid and estado = 'aceptado'
        ) then
            v_faltan_autorizar := array_append(v_faltan_autorizar, v_uid);
            continue;
        end if;

        select exists (
            select 1 from public.autorizaciones_cobro
             where reserva_id = p_reserva_id and user_id = v_uid
               and vigente = true and monto = v_monto
        ) into v_ok_autorizacion;
        if not v_ok_autorizacion then
            v_faltan_autorizar := array_append(v_faltan_autorizar, v_uid);
        end if;
    end loop;

    if array_length(v_faltan_autorizar, 1) > 0 then
        return json_build_object(
            'ok', false, 'reason', 'autorizacion_pendiente',
            'usuarios_afectados', to_json(v_faltan_autorizar)
        );
    end if;

    -- 178: un candado por pagador (saldo_del_pagador) para que dos reservas
    -- del mismo jugador no gasten el mismo saldo a la vez.
    perform pg_advisory_xact_lock(hashtextextended('saldo_del_pagador:' || u::text, 0))
       from unnest(v_pagadores) as u order by u;

    -- ── Doble validación de saldo: acá, dentro de la transacción de
    -- confirmar, es la que de verdad cuenta. Nunca se expone el número:
    -- solo quién de los ya-conocidos participantes no alcanza. ──
    for i in 1 .. array_length(v_pagadores, 1) loop
        v_uid := v_pagadores[i];
        v_monto := v_montos[i];
        select coalesce(sum(monto), 0) into v_saldo
          from public.balance_movimientos where user_id = v_uid;
        if v_saldo < v_monto then
            v_faltan_saldo := array_append(v_faltan_saldo, v_uid);
        end if;
    end loop;

    if array_length(v_faltan_saldo, 1) > 0 then
        -- El alias del unnest NO puede llamarse v_uid: esa variable ya
        -- existe en el DECLARE de esta función, y Postgres no distingue
        -- cuál de las dos quiere el SELECT ("column reference is
        -- ambiguous", 42702).
        insert into public.notifications (user_id, type, title, body, data)
        select v_afectado_id, 'reserva_saldo_insuficiente', 'Necesitas cargar saldo',
               'Tu Balance no alcanza para confirmar esta reserva.',
               jsonb_build_object('reservaId', p_reserva_id)
          from unnest(v_faltan_saldo) as v_afectado_id;

        return json_build_object(
            'ok', false, 'reason', 'saldo_insuficiente',
            'usuarios_afectados', to_json(v_faltan_saldo)
        );
    end if;

    -- ── Todo validado: cobrar a todos y confirmar, mismo statement ──
    for i in 1 .. array_length(v_pagadores, 1) loop
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_pagadores[i], 'cobro_reserva', -v_montos[i], p_reserva_id);
    end loop;

    -- TODO (heredado de la 55): sum(v_montos) puede quedar unos pesos
    -- por encima de total_jugador por el ceil() de las cuotas. No se le
    -- cobra el excedente al organizador porque él no autorizó ESE monto
    -- (regla #4: nunca cobrar sin autorización explícita).
    if (select coalesce(sum(m), 0) from unnest(v_montos) as m) > v_reserva.total_jugador then
        raise notice 'confirmar_reserva %: excedente de redondeo de % pesos sin registrar',
            p_reserva_id, (select sum(m) from unnest(v_montos) as m) - v_reserva.total_jugador;
    end if;

    update public.reservas
       set estado = 'confirmada', confirmada_at = now()
     where id = p_reserva_id;

    insert into public.notifications (user_id, type, title, body, data)
    select v_pagadores[gs], 'reserva_confirmada', '¡Cancha reservada!',
           'Tu reserva quedó confirmada.',
           jsonb_build_object('reservaId', p_reserva_id)
      from generate_subscripts(v_pagadores, 1) as gs;

    return json_build_object('ok', true, 'reserva_id', p_reserva_id);
end;
$$;

-- Nadie la llama de afuera: es el cuerpo compartido, no una puerta.
revoke all on function public.confirmar_reserva_interna(uuid) from public, anon, authenticated;

-- 3d. Autorizar mi parte. Cuerpo de la 94; cambian el monto esperado de
-- la completa y la mitad de capitanes.
create or replace function public.autorizar_cobro_reserva(
    p_reserva_id uuid,
    p_monto integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_monto_esperado integer;
    v_participante public.reserva_participantes;
    v_listos integer;
    v_necesarios integer;
    v_confirmacion json := null;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_monto is null or p_monto < 0 then
        return json_build_object('ok', false, 'reason', 'Monto inválido');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.estado not in ('armando', 'procesando') then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite autorizaciones');
    end if;

    -- Lo que paga el jugador es `total_jugador` (cancha más cargo).
    if v_reserva.modalidad = 'completa' then
        if v_me is distinct from v_reserva.organizador_id then
            return json_build_object('ok', false, 'reason', 'Solo el organizador paga en esta modalidad');
        end if;
        v_monto_esperado := v_reserva.total_jugador;
    elsif v_reserva.modalidad = 'capitanes' then
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me and rol in ('organizador', 'capitan');
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No eres capitán de esta reserva');
        end if;
        v_monto_esperado := ceil(v_reserva.total_jugador::numeric / 2);
        v_necesarios := 2;
    else -- jugadores
        select * into v_participante
          from public.reserva_participantes
         where reserva_id = p_reserva_id and user_id = v_me;
        if v_participante is null then
            return json_build_object('ok', false, 'reason', 'No formas parte de esta reserva');
        end if;
        v_monto_esperado := v_reserva.cuota;
        v_necesarios := v_reserva.n_jugadores;
    end if;

    if p_monto <> v_monto_esperado then
        return json_build_object(
            'ok', false, 'reason', 'El monto no coincide con la cuota vigente',
            'monto_esperado', v_monto_esperado
        );
    end if;

    if v_reserva.modalidad <> 'completa' then
        update public.reserva_participantes
           set estado = 'aceptado', monto_autorizado = p_monto, autorizado_at = now()
         where reserva_id = p_reserva_id and user_id = v_me;
    end if;

    insert into public.autorizaciones_cobro (reserva_id, user_id, monto, vigente)
    values (p_reserva_id, v_me, p_monto, true);

    -- ── ¿Entró el último? ──
    -- Se cuenta lo mismo que cuenta `confirmar_reserva_interna`: quién
    -- está 'aceptado' Y tiene autorización vigente por la cuota vigente.
    -- Contar solo 'aceptado' dispararía el intento cada vez que alguien
    -- acepta después de un recálculo de cuota, aunque su autorización
    -- vieja ya no sirva.
    if v_reserva.modalidad <> 'completa' and v_necesarios is not null then
        select count(*) into v_listos
          from public.reserva_participantes rp
         where rp.reserva_id = p_reserva_id
           and rp.estado = 'aceptado'
           and exists (
               select 1 from public.autorizaciones_cobro ac
                where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
                  and ac.vigente = true and ac.monto = v_monto_esperado
           );

        if v_listos >= v_necesarios then
            -- Savepoint: si confirmar falla, se deshace confirmar —el
            -- cobro es todo o nada— pero la autorización de arriba queda.
            begin
                v_confirmacion := public.confirmar_reserva_interna(p_reserva_id);
            exception when others then
                v_confirmacion := json_build_object('ok', false, 'reason', 'error_al_confirmar');
            end;
        end if;
    end if;

    return json_build_object(
        'ok', true,
        'monto', p_monto,
        'confirmacion', v_confirmacion,
        'confirmada', coalesce((v_confirmacion->>'ok')::boolean, false)
    );
end;
$$;

revoke all on function public.autorizar_cobro_reserva(uuid, integer) from public, anon;
grant execute on function public.autorizar_cobro_reserva(uuid, integer) to authenticated;

-- 3e. Cambiar entre cuántos se divide. Cuerpo de la 55; cambia la cuota.
-- Permisos de la 58.
create or replace function public.recalcular_cuota_reserva(
    p_reserva_id uuid,
    p_n_jugadores integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_cuota integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;
    if p_n_jugadores is null or p_n_jugadores < 2 then
        return json_build_object('ok', false, 'reason', 'Mínimo 2 jugadores');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador cambia la convocatoria');
    end if;
    if v_reserva.modalidad <> 'jugadores' then
        return json_build_object('ok', false, 'reason', 'Esta reserva no se paga por cuota entre jugadores');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'La reserva ya no admite cambios');
    end if;

    -- Se reparte lo que paga el jugador: cancha más cargo por servicio.
    v_cuota := ceil(v_reserva.total_jugador::numeric / p_n_jugadores);

    update public.reservas
       set n_jugadores = p_n_jugadores, cuota = v_cuota
     where id = p_reserva_id;

    update public.autorizaciones_cobro
       set vigente = false
     where reserva_id = p_reserva_id and vigente = true;

    -- El organizador no vuelve a "pendiente" (nunca tuvo una invitación
    -- que aceptar), pero sí pierde su autorización de monto, igual que
    -- todos: paga la misma cuota que el resto.
    update public.reserva_participantes
       set monto_autorizado = null,
           autorizado_at = null,
           estado = case when rol = 'organizador' then estado else 'pendiente' end
     where reserva_id = p_reserva_id;

    insert into public.notifications (user_id, type, title, body, data)
    select user_id, 'reserva_cuota_recalculada', 'La cuota de tu partido cambió',
           'Ahora es $' || v_cuota || ' por jugador. Autorízalo de nuevo para seguir participando.',
           jsonb_build_object('reservaId', p_reserva_id, 'cuota', v_cuota)
      from public.reserva_participantes
     where reserva_id = p_reserva_id and rol <> 'organizador';

    return json_build_object('ok', true, 'cuota', v_cuota);
end;
$$;

revoke all on function public.recalcular_cuota_reserva(uuid, integer) from public, anon;
grant execute on function public.recalcular_cuota_reserva(uuid, integer) to authenticated;

-- 3f. Recordarle al que falta. Cuerpo de la 94; cambia la mitad de
-- capitanes (sin esto, quien ya autorizó la mitad con cargo no contaba
-- como listo y recibía el recordatorio igual).
create or replace function public.recordar_pago_reserva(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_monto integer;
    v_nombre text;
    v_reciente boolean;
    v_avisados integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if v_reserva.organizador_id is distinct from v_me then
        return json_build_object('ok', false, 'reason', 'Solo el organizador manda el recordatorio');
    end if;
    if v_reserva.estado <> 'armando' then
        return json_build_object('ok', false, 'reason', 'Esta reserva ya no está armándose');
    end if;

    -- Un recordatorio por hora. Sin tope, el botón se convierte en una
    -- forma de spamear a alguien desde adentro de la app.
    select exists (
        select 1 from public.notifications
         where type = 'reserva_recordatorio_pago'
           and data->>'reservaId' = p_reserva_id::text
           and created_at > now() - interval '1 hour'
    ) into v_reciente;
    if v_reciente then
        return json_build_object('ok', false, 'reason', 'Ya mandaste un recordatorio hace poco. Espera un rato.');
    end if;

    v_monto := case when v_reserva.modalidad = 'capitanes'
                    then ceil(v_reserva.total_jugador::numeric / 2)::integer
                    else v_reserva.cuota end;
    select username into v_nombre from public.profiles where id = v_me;

    -- A los que NO tienen autorización vigente por la cuota vigente: los
    -- que no contestaron y también los que autorizaron un monto viejo
    -- después de un recálculo. Los dos tienen que volver a entrar.
    insert into public.notifications (user_id, type, title, body, data)
    select rp.user_id, 'reserva_recordatorio_pago', 'Te falta confirmar tu parte',
           coalesce(v_nombre, 'El organizador') || ' está esperando tu parte para cerrar la cancha.',
           jsonb_build_object('reservaId', p_reserva_id)
      from public.reserva_participantes rp
     where rp.reserva_id = p_reserva_id
       and rp.user_id <> v_me
       and rp.estado <> 'rechazado'
       and not exists (
           select 1 from public.autorizaciones_cobro ac
            where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
              and ac.vigente = true and ac.monto = v_monto
       );
    get diagnostics v_avisados = row_count;

    if v_avisados = 0 then
        return json_build_object('ok', false, 'reason', 'No falta nadie por confirmar.');
    end if;

    return json_build_object('ok', true, 'avisados', v_avisados);
end;
$$;

revoke all on function public.recordar_pago_reserva(uuid) from public, anon;
grant execute on function public.recordar_pago_reserva(uuid) to authenticated;

-- 3g. La nómina de una reserva. Cuerpo de la 94; la cuota de completa y
-- capitanes sale de `total_jugador`, y la respuesta suma `cargo_servicio`
-- y `total_jugador`. `precio_total` se queda: es el precio de la cancha.
create or replace function public.detalle_reserva(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_cuota integer;
    v_necesarios integer;
    v_participantes json;
    v_listos integer;
    v_en_reserva integer;
    v_mi_estado text;
    v_mio_listo boolean;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    -- Security definer: la RLS del que llama no filtra nada acá, así que
    -- el permiso se comprueba a mano o cualquiera lee la nómina de
    -- cualquier reserva con solo tener el id.
    if v_reserva.organizador_id is distinct from v_me
       and not public.es_participante_de_reserva(p_reserva_id, v_me) then
        return json_build_object('ok', false, 'reason', 'Esta reserva no es tuya');
    end if;

    v_cuota := case
        when v_reserva.modalidad = 'completa' then v_reserva.total_jugador
        when v_reserva.modalidad = 'capitanes' then ceil(v_reserva.total_jugador::numeric / 2)::integer
        else v_reserva.cuota end;
    v_necesarios := case
        when v_reserva.modalidad = 'completa' then 1
        when v_reserva.modalidad = 'capitanes' then 2
        else v_reserva.n_jugadores end;

    -- `listo` = aceptó Y su autorización vigente es por la cuota VIGENTE.
    -- Nunca se devuelve el saldo de nadie: la privacidad del Balance es
    -- la regla de la migración 55 y no se relaja para pintar una lista.
    select coalesce(json_agg(json_build_object(
               'user_id', t.user_id,
               'username', t.username,
               'foto_url', t.foto_url,
               'rol', t.rol,
               'estado', t.estado,
               'monto_autorizado', t.monto_autorizado,
               'listo', t.listo,
               'soy_yo', t.user_id = v_me
           ) order by t.rol <> 'organizador', t.username), '[]'::json),
           count(*) filter (where t.listo),
           count(*) filter (where t.estado <> 'rechazado')
      into v_participantes, v_listos, v_en_reserva
      from (
        select rp.user_id, p.username, p.foto_url, rp.rol, rp.estado, rp.monto_autorizado,
               (rp.estado = 'aceptado' and exists (
                   select 1 from public.autorizaciones_cobro ac
                    where ac.reserva_id = p_reserva_id and ac.user_id = rp.user_id
                      and ac.vigente = true and ac.monto = v_cuota
               )) as listo
          from public.reserva_participantes rp
          join public.profiles p on p.id = rp.user_id
         where rp.reserva_id = p_reserva_id
      ) t;

    select rp.estado,
           (rp.estado = 'aceptado' and exists (
               select 1 from public.autorizaciones_cobro ac
                where ac.reserva_id = p_reserva_id and ac.user_id = v_me
                  and ac.vigente = true and ac.monto = v_cuota))
      into v_mi_estado, v_mio_listo
      from public.reserva_participantes rp
     where rp.reserva_id = p_reserva_id and rp.user_id = v_me;

    return json_build_object(
        'ok', true,
        'reserva', json_build_object(
            'id', v_reserva.id,
            'fecha', v_reserva.fecha,
            'hora_inicio', v_reserva.hora_inicio,
            'hora_fin', v_reserva.hora_fin,
            'inicio', public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio),
            'estado', v_reserva.estado,
            'modalidad', v_reserva.modalidad,
            'medio_pago', v_reserva.medio_pago,
            'precio_total', v_reserva.precio_total,
            'cargo_servicio', v_reserva.cargo_servicio,
            'total_jugador', v_reserva.total_jugador,
            'n_jugadores', v_reserva.n_jugadores,
            'cuota', v_cuota,
            'organizador_id', v_reserva.organizador_id
        ),
        'cancha', (select json_build_object('id', k.id, 'nombre', k.nombre, 'tipo', k.tipo,
                                            'complejo_id', c.id, 'complejo_nombre', c.nombre,
                                            'complejo_direccion', c.direccion, 'complejo_comuna', c.comuna,
                                            'complejo_foto_url', c.foto_url)
                     from public.canchas_reservables k
                     join public.complejos c on c.id = k.complejo_id
                    where k.id = v_reserva.cancha_id),
        'soy_organizador', v_reserva.organizador_id = v_me,
        'mi_estado', v_mi_estado,
        'mi_listo', coalesce(v_mio_listo, false),
        'participantes', v_participantes,
        'cupos', v_necesarios,
        'listos', coalesce(v_listos, 0),
        'en_reserva', coalesce(v_en_reserva, 0),
        'faltan_invitar', greatest(0, v_necesarios - coalesce(v_en_reserva, 0)),
        'faltan_autorizar', greatest(0, v_necesarios - coalesce(v_listos, 0))
    );
end;
$$;

revoke all on function public.detalle_reserva(uuid) from public, anon;
grant execute on function public.detalle_reserva(uuid) to authenticated;

-- 3h. Mis reservas. Cuerpo de la 101; suma `cargo_servicio` y
-- `total_jugador` al final de la fila, `cuota` sigue la misma regla que
-- `detalle_reserva` (completa → `total_jugador`, capitanes → la mitad;
-- antes las dos venían nulas y la pantalla las calculaba con el precio de
-- la cancha) y `listos` compara contra la mitad con cargo.
-- `create or replace` no puede cambiar el tipo de fila de un
-- `returns table`: hay que soltar y recrear, y volver a conceder.
drop function if exists public.mis_reservas(integer);

create function public.mis_reservas(p_limite integer default 60)
returns table (
    id uuid,
    fecha date,
    hora_inicio time,
    hora_fin time,
    inicio timestamptz,
    estado text,
    modalidad text,
    medio_pago text,
    precio_total integer,
    cuota integer,
    soy_organizador boolean,
    cancha_id uuid,
    cancha_nombre text,
    cancha_tipo text,
    complejo_id uuid,
    complejo_nombre text,
    complejo_direccion text,
    complejo_comuna text,
    complejo_foto_url text,
    complejo_latitud numeric,
    complejo_longitud numeric,
    pago_estado text,
    cobros json,
    puede_cancelar boolean,
    cancelacion_hasta timestamptz,
    n_jugadores integer,
    cupos integer,
    listos integer,
    mi_estado text,
    es_desafio_club boolean,
    cancelacion_estado text,
    puedo_responder_cancelacion boolean,
    cargo_servicio integer,
    total_jugador integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
begin
    if v_me is null then
        return;
    end if;

    return query
    select r.id,
           r.fecha,
           r.hora_inicio,
           r.hora_fin,
           public.inicio_de_reserva(r.fecha, r.hora_inicio) as inicio,
           r.estado,
           r.modalidad,
           r.medio_pago,
           r.precio_total,
           -- Lo que paga cada uno, con la misma regla que `detalle_reserva`:
           -- la completa entera, capitanes la mitad, jugadores la cuota
           -- congelada. Todo sobre lo que paga el jugador (cancha más cargo).
           case when r.modalidad = 'completa' then r.total_jugador
                when r.modalidad = 'capitanes'
                then ceil(r.total_jugador::numeric / 2)::integer
                else r.cuota end as cuota,
           (r.organizador_id = v_me) as soy_organizador,
           k.id,
           k.nombre,
           k.tipo,
           c.id,
           c.nombre,
           c.direccion,
           c.comuna,
           c.foto_url,
           c.latitud,
           c.longitud,
           (select p.estado from public.pagos p
             where p.reserva_id = r.id
             order by p.created_at desc limit 1) as pago_estado,
           (select coalesce(json_agg(json_build_object('nombre', rc.nombre, 'precio', rc.precio)
                            order by rc.precio), '[]'::json)
              from public.reserva_cobros rc where rc.reserva_id = r.id) as cobros,
           (r.estado in ('armando', 'procesando')
            or (r.estado = 'confirmada'
                and now() <= public.inicio_de_reserva(r.fecha, r.hora_inicio) - interval '12 hours')
           ) as puede_cancelar,
           case when r.estado = 'confirmada'
                then public.inicio_de_reserva(r.fecha, r.hora_inicio) - interval '12 hours'
                else null end as cancelacion_hasta,
           r.n_jugadores,
           case when r.modalidad = 'completa' then 1
                when r.modalidad = 'capitanes' then 2
                else r.n_jugadores end as cupos,
           (select count(*)::integer
              from public.reserva_participantes rp
             where rp.reserva_id = r.id
               and rp.estado = 'aceptado'
               and exists (
                   select 1 from public.autorizaciones_cobro ac
                    where ac.reserva_id = r.id and ac.user_id = rp.user_id
                      and ac.vigente = true
                      and ac.monto = case when r.modalidad = 'capitanes'
                                          then ceil(r.total_jugador::numeric / 2)::integer
                                          else r.cuota end
               )) as listos,
           (select rp.estado from public.reserva_participantes rp
             where rp.reserva_id = r.id and rp.user_id = v_me) as mi_estado,
           r.es_desafio_club,
           r.cancelacion_estado,
           -- Lo calcula el servidor porque el cliente NO puede leer
           -- `club_members` del club ajeno para saber si le toca a él.
           -- Y es el club que NO pidió: el que pidió ya dijo lo suyo.
           (r.es_desafio_club
            and r.cancelacion_estado = 'solicitada'
            and exists (
                select 1 from public.club_members m
                 where m.user_id = v_me and m.rol = 'admin'
                   and m.club_id in (r.club_organizador_id, r.club_rival_id)
                   and m.club_id is distinct from r.cancelacion_solicitada_por_club_id
            )) as puedo_responder_cancelacion,
           r.cargo_servicio,
           r.total_jugador
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
      join public.complejos c on c.id = k.complejo_id
     where r.organizador_id = v_me
        or public.es_participante_de_reserva(r.id, v_me)
        -- UN ADMIN DE CLUB VE LA CANCHA DEL DESAFÍO DE SU CLUB aunque no
        -- juegue. Sin esto, el hueco quedaba a medio tapar: quien tiene que
        -- RESPONDER la cancelación es un `admin`, y quien está DENTRO de la
        -- reserva es el `capitan` — pueden ser dos personas distintas, así
        -- que el admin nunca veía la reserva ni el botón. De paso resuelve
        -- que hoy, si reserva el capitán, el admin del club no ve nada.
        or (r.es_desafio_club and exists (
                select 1 from public.club_members m
                 where m.user_id = v_me and m.rol = 'admin'
                   and m.club_id in (r.club_organizador_id, r.club_rival_id)
            ))
     order by public.inicio_de_reserva(r.fecha, r.hora_inicio) desc
     limit greatest(1, least(coalesce(p_limite, 60), 200));
end;
$$;

revoke all on function public.mis_reservas(integer) from public, anon;
grant execute on function public.mis_reservas(integer) to authenticated;

-- 3i. Lo que el chat del desafío sabe de la cancha. Cuerpo de la 202;
-- `mitad` sale de `total_jugador` (la pantalla la muestra en «Pagar mi
-- mitad», y tiene que ser lo que después se cobra) y la reserva suma
-- `cargo_servicio` y `total_jugador`. `precio_total` se queda.
create or replace function public.cancha_del_desafio(p_challenge_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_me uuid := auth.uid();
    v_ch public.club_challenges;
    v_match public.matches;
    v_rol_local text;
    v_rol_visita text;
    v_prop record;
    v_res record;
    v_capitan uuid;
    v_mitad integer;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_ch from public.club_challenges where id = p_challenge_id;
    if v_ch is null then
        return json_build_object('ok', false, 'reason', 'Ese desafío no existe');
    end if;

    select rol into v_rol_local from public.club_members
     where club_id = v_ch.club_retador_id and user_id = v_me;
    select rol into v_rol_visita from public.club_members
     where club_id = v_ch.club_retado_id and user_id = v_me;
    if v_rol_local is null and v_rol_visita is null then
        return json_build_object('ok', false, 'reason', 'No eres de ninguno de los dos clubes');
    end if;

    if v_ch.match_id is not null then
        select * into v_match from public.matches where id = v_ch.match_id;
    end if;

    -- La cancha elegida: la de la propuesta aprobada o, si no hay, la de la
    -- pendiente.
    select p.id as propuesta_id, p.estado, p.fecha, p.created_at,
           k.id as cancha_id, k.nombre as cancha_nombre, k.tipo as cancha_tipo,
           c.id as complejo_id, c.nombre as complejo_nombre, c.direccion, c.comuna
      into v_prop
      from public.club_challenge_proposals p
      join public.canchas_reservables k on k.id = p.cancha_reservable_id
      join public.complejos c on c.id = k.complejo_id
     where p.challenge_id = p_challenge_id
       and p.estado in ('aprobada', 'pendiente')
     order by (p.estado = 'aprobada') desc, p.created_at desc
     limit 1;

    -- Corre siempre, aunque no haya reserva: un `record` que nunca recibió un
    -- `select into` revienta al leerlo, y sin filas queda en nulos.
    select r.id, r.estado, r.fecha, to_char(r.hora_inicio, 'HH24:MI') as hora,
               r.precio_total, r.cargo_servicio, r.total_jugador, r.cancelacion_estado,
               k.nombre as cancha_nombre, c.nombre as complejo_nombre, c.id as complejo_id,
               exists (select 1 from public.reserva_participantes rp
                        where rp.reserva_id = r.id and rp.rol = 'organizador' and rp.autorizado_at is not null) as pago_local,
               exists (select 1 from public.reserva_participantes rp
                        where rp.reserva_id = r.id and rp.rol = 'capitan' and rp.autorizado_at is not null) as pago_rival,
               (select rp.user_id from public.reserva_participantes rp
                 where rp.reserva_id = r.id and rp.rol = 'capitan' limit 1) as capitan_rival,
               public.plazo_de_la_reserva_del_desafio(r.id) as plazo_at
          into v_res
          from public.reservas r
          join public.canchas_reservables k on k.id = r.cancha_id
          join public.complejos c on c.id = k.complejo_id
         where r.id = v_match.reserva_id;

    v_capitan := coalesce(v_res.capitan_rival, public.capitan_del_club(v_ch.club_retado_id));
    -- La mitad de lo que paga el jugador (cancha más cargo): es el monto que
    -- `autorizar_cobro_reserva` espera de cada capitán.
    v_mitad := case when v_res.id is not null then ceil(v_res.total_jugador::numeric / 2)::integer end;

    return json_build_object(
        'ok', true,
        'estado_desafio', v_ch.estado,
        'soy_local', coalesce(v_rol_local in ('admin', 'capitan'), false),
        'soy_visitante', v_rol_visita is not null,
        'club_local', (select json_build_object('id', id, 'nombre', nombre) from public.clubs where id = v_ch.club_retador_id),
        'club_visitante', (select json_build_object('id', id, 'nombre', nombre) from public.clubs where id = v_ch.club_retado_id),
        'modalidad', v_ch.modalidad,
        'match_id', v_match.id,
        'match_estado', v_match.estado,
        'hora_partido', v_match.hora,
        -- Elegir cancha es de la negociación; reservar, del partido publicado.
        'puedo_elegir', coalesce(v_rol_local in ('admin', 'capitan'), false)
            and v_ch.estado = 'negociacion',
        'puedo_reservar', coalesce(v_rol_local in ('admin', 'capitan'), false)
            and v_match.id is not null and v_match.estado = 'abierto'
            and coalesce(v_res.estado, 'ninguna') not in ('armando', 'procesando', 'confirmada'),
        'rival_sin_capitan', public.capitan_del_club(v_ch.club_retado_id) is null,
        'capitan_rival_username', (select username from public.profiles where id = v_capitan),
        'soy_capitan_rival', coalesce(v_capitan = v_me, false),
        'cancha_elegida', case when v_prop.cancha_id is null then null else json_build_object(
            'propuesta_id', v_prop.propuesta_id,
            'propuesta_estado', v_prop.estado,
            'fecha', v_prop.fecha,
            'verificada_at', v_prop.created_at,
            'cancha_id', v_prop.cancha_id,
            'cancha_nombre', v_prop.cancha_nombre,
            'cancha_tipo', v_prop.cancha_tipo,
            'complejo_id', v_prop.complejo_id,
            'complejo_nombre', v_prop.complejo_nombre,
            'direccion', v_prop.direccion,
            'comuna', v_prop.comuna) end,
        'reserva', case when v_res.id is null then null else json_build_object(
            'id', v_res.id,
            'estado', v_res.estado,
            'fecha', v_res.fecha,
            'hora', v_res.hora,
            'precio_total', v_res.precio_total,
            'cargo_servicio', v_res.cargo_servicio,
            'total_jugador', v_res.total_jugador,
            'mitad', v_mitad,
            'cancha_nombre', v_res.cancha_nombre,
            'complejo_nombre', v_res.complejo_nombre,
            'complejo_id', v_res.complejo_id,
            'pago_local', v_res.pago_local,
            'pago_rival', v_res.pago_rival,
            'plazo_at', v_res.plazo_at,
            'cancelacion_estado', v_res.cancelacion_estado) end
    );
end;
$$;

revoke all on function public.cancha_del_desafio(uuid) from public, anon;
grant execute on function public.cancha_del_desafio(uuid) to authenticated;

-- 3j. El detalle que ve el RECINTO. Cuerpo de la 68 sin la clave `cuota`:
-- desde la sección 2 la cuota de `jugadores` incluye el cargo por servicio,
-- y con ella y `precio_total` el recinto deduciría lo que FutFinder le
-- cobra al jugador. Ninguna pantalla del recinto la leía (ReservaRecinto,
-- recintoAgenda, AgendaRecinto). No trae `cargo_servicio` ni
-- `total_jugador`. Mismos permisos.
create or replace function public.admin_reserva_detalle(p_reserva_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
    v_cancha_id uuid;
    v_out json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;

    select cancha_id into v_cancha_id from public.reservas where id = p_reserva_id;

    if v_cancha_id is null or not public.es_admin_cancha(v_cancha_id) then
        raise exception 'Esa reserva no es de un recinto que administres';
    end if;

    select json_build_object(
               'ok', true,
               'id', r.id,
               'cancha_id', r.cancha_id,
               'cancha_nombre', k.nombre,
               'cancha_tipo', k.tipo,
               'complejo_id', k.complejo_id,
               'fecha', to_char(r.fecha, 'YYYY-MM-DD'),
               'hora_inicio', to_char(r.hora_inicio, 'HH24:MI'),
               'hora_fin', to_char(r.hora_fin, 'HH24:MI'),
               'estado', r.estado,
               'modalidad', r.modalidad,
               'medio_pago', r.medio_pago,
               'precio_total', r.precio_total,
               'precio_cancha', r.precio_cancha,
               'cobros', coalesce((select json_agg(json_build_object('nombre', rc.nombre, 'precio', rc.precio)
                                                   order by rc.nombre)
                                     from public.reserva_cobros rc where rc.reserva_id = r.id), '[]'::json),
               'total_cobros', coalesce((select sum(rc.precio) from public.reserva_cobros rc
                                          where rc.reserva_id = r.id), 0),
               -- El desglose que el recinto ve al abrir la reserva:
               -- bruto, comisión y neto. Los tres con IVA incluido;
               -- `comision_iva_tasa` va para que el recinto pueda
               -- separarlo en su contabilidad.
               'comision_base', coalesce(c.base, r.precio_total),
               'comision', coalesce(c.monto, 0),
               'comision_tasa', c.tasa,
               'comision_iva_tasa', c.iva_tasa,
               'neto', coalesce(c.base, r.precio_total) - coalesce(c.monto, 0),
               'n_jugadores', r.n_jugadores,
               -- Sin `cuota` desde la 205: en `jugadores` la cuota ya trae el
               -- cargo por servicio, y el recinto podría deducirlo. El cargo es
               -- entre FutFinder y el jugador; ninguna pantalla del recinto la
               -- leía.
               'es_desafio_club', r.es_desafio_club,
               -- Ver la nota de la agenda: el filtro va acá además de
               -- en la policy, porque esto es `security definer`.
               'contacto_nombre', case when public.contacto_visible(r.id) then ct.nombre end,
               'contacto_telefono', case when public.contacto_visible(r.id) then ct.telefono end,
               'contacto_visible', public.contacto_visible(r.id),
               'organizador_username', p.username,
               'organizador_foto_url', p.foto_url,
               'created_at', r.created_at,
               'confirmada_at', r.confirmada_at,
               'cancelada_at', r.cancelada_at,
               'cancelacion_estado', r.cancelacion_estado,
               'participantes_total', (select count(*) from public.reserva_participantes rp
                                        where rp.reserva_id = r.id),
               'participantes_aceptados', (select count(*) from public.reserva_participantes rp
                                            where rp.reserva_id = r.id and rp.estado = 'aceptado'),
               'participantes_pendientes', (select count(*) from public.reserva_participantes rp
                                             where rp.reserva_id = r.id and rp.estado = 'pendiente')
           )
      into v_out
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
      join public.profiles p            on p.id = r.organizador_id
      left join public.reserva_comisiones c on c.reserva_id = r.id
      left join public.reserva_contacto ct  on ct.reserva_id = r.id
     where r.id = p_reserva_id;

    return v_out;
end;
$$;

revoke all on function public.admin_reserva_detalle(uuid) from public, anon;
grant execute on function public.admin_reserva_detalle(uuid) to authenticated;
