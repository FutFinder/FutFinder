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
