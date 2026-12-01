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
-- retire. Es la sección 1 de varias; las siguientes se agregan a este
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
