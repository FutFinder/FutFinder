-- =============================================================
-- 208. EL PLAN DEL CLUB VUELVE
--
-- Primera etapa del Premium de clubes (decisión del 2026-12-01,
-- docs/memoria/decisiones/2026-12-01-premium-de-clubes.md). La 152 había
-- borrado `clubs.plan` y dejado a todos con 26 integrantes y 3
-- administradores; ahora el plan vuelve y vuelve a elegir los topes:
--
--                    gratis   premium
--   integrantes        15       26
--   administradores     2        5
--   capitanes           2        5      ← nuevo: hasta hoy no tenían tope
--
-- En producción, al escribir esto, el club más grande tenía 3 integrantes
-- y ningún club pasaba de 1 administrador ni tenía capitanes: nadie queda
-- por encima del tope nuevo.
--
-- QUÉ HACE
--
-- 1. `clubs.plan` ('gratis' | 'premium', por defecto 'gratis') y
--    `clubs.premium_hasta` (hasta cuándo está pagado). Ninguna de las dos
--    se puede escribir desde el cliente: la 129 concede INSERT y UPDATE de
--    `clubs` por columna, y las columnas nuevas no entran en esa lista. El
--    SELECT de la tabla es entero, así que la app las lee sin más.
--
-- 2. `verificado` pasa a ser el sello Premium y se DERIVA del plan: un
--    disparador lo fija en cada INSERT y UPDATE de `clubs`. Se conserva la
--    columna en vez de leer `plan` en su lugar porque las versiones nativas
--    instaladas la piden en sus `select` y PostgREST rechaza con 400 una
--    columna que no existe (la misma lección de la 152). De paso, todo lo
--    que ya ordena por `verificado` («Buscar rivales», el buscador) pone a
--    los Premium primero sin tocar el cliente.
--
-- 3. `check_club_limits()` vuelve a mirar el plan, y suma el tope de
--    capitanes. Sigue colgada de `trg_check_club_limits` (BEFORE INSERT OR
--    UPDATE OF rol en `club_members`): sólo frena ALTAS y ASCENSOS. Un club
--    que baja de plan con más gente que el tope no pierde a nadie; sólo no
--    suma. Congelar a los inactivos es otra etapa.
--
-- 4. `fijar_plan_club(club, plan, hasta)`: la única puerta para cambiar
--    el plan. Sólo la ejecutan `postgres` y `service_role` (la futura
--    confirmación del pago y, mientras no haya pasarela, una activación a
--    mano). Lleva su propio `revoke ... from authenticated`: el disparador
--    de la 115 cierra a `anon`, no a `authenticated`.
--
-- LO QUE NO HACE TODAVÍA: vencer el plan. `premium_hasta` queda guardado,
-- pero pasar a gratis al vencer (con los 7 días de gracia y la
-- congelación) es la etapa de «si el club deja de pagar».
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/208_el_plan_del_club_vuelve_test.sql
-- =============================================================

-- ── 1. Las columnas ───────────────────────────────────────────
alter table public.clubs
    add column if not exists plan text not null default 'gratis',
    add column if not exists premium_hasta timestamptz;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'clubs_plan_check'
           and conrelid = 'public.clubs'::regclass
    ) then
        alter table public.clubs
            add constraint clubs_plan_check check (plan in ('gratis', 'premium'));
    end if;
end;
$$;

comment on column public.clubs.plan is
    'gratis | premium. Elige los topes de check_club_limits() y deriva verificado. Sólo lo cambia fijar_plan_club() (208).';
comment on column public.clubs.premium_hasta is
    'Hasta cuándo está pagado el Premium. Lo escribe fijar_plan_club(); vencerlo es una etapa posterior (208).';
comment on column public.clubs.verificado is
    'Sello Premium: lo deriva el disparador clubs_verificado_es_premium a partir de plan (208). No escribir a mano.';

-- ── 2. `verificado` = Premium ─────────────────────────────────
create or replace function public.clubs_verificado_es_premium()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.verificado := (new.plan = 'premium');
    return new;
end;
$$;

revoke all on function public.clubs_verificado_es_premium() from public, anon, authenticated;

drop trigger if exists clubs_verificado_es_premium on public.clubs;
create trigger clubs_verificado_es_premium
    before insert or update on public.clubs
    for each row execute function public.clubs_verificado_es_premium();

-- Las filas que ya existen: todas nacen 'gratis' por el default, así que
-- el check se apaga donde estuviera puesto a mano. El UPDATE dispara el
-- disparador, que es el que escribe.
update public.clubs set plan = plan where verificado is distinct from (plan = 'premium');

-- ── 3. Los topes vuelven a depender del plan ──────────────────
create or replace function public.check_club_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_plan text;
    v_members integer;
    v_admins integer;
    v_capitanes integer;
    v_max_members integer;
    v_max_admins integer;
    v_max_capitanes integer;
    v_pista text;
begin
    select plan into v_plan from public.clubs where id = new.club_id;
    if not found then
        raise exception 'Club no encontrado';
    end if;

    if v_plan = 'premium' then
        v_max_members := 26; v_max_admins := 5; v_max_capitanes := 5;
        v_pista := '';
    else
        v_max_members := 15; v_max_admins := 2; v_max_capitanes := 2;
        v_pista := ' (con Premium, hasta ';
    end if;

    -- cuenta sin incluir la fila que se está insertando/actualizando
    select count(*),
           count(*) filter (where rol = 'admin'),
           count(*) filter (where rol = 'capitan')
      into v_members, v_admins, v_capitanes
      from public.club_members
     where club_id = new.club_id and id <> new.id;

    if tg_op = 'INSERT' and v_members >= v_max_members then
        raise exception 'El club alcanzó el límite de % integrantes%', v_max_members,
            case when v_pista = '' then '' else v_pista || '26)' end;
    end if;

    if new.rol = 'admin' and v_admins >= v_max_admins then
        raise exception 'El club alcanzó el límite de % administradores%', v_max_admins,
            case when v_pista = '' then '' else v_pista || '5)' end;
    end if;

    if new.rol = 'capitan' and v_capitanes >= v_max_capitanes then
        raise exception 'El club alcanzó el límite de % capitanes%', v_max_capitanes,
            case when v_pista = '' then '' else v_pista || '5)' end;
    end if;

    return new;
end;
$$;

-- ── 4. La puerta para cambiar el plan ─────────────────────────
create or replace function public.fijar_plan_club(
    p_club_id uuid,
    p_plan text,
    p_hasta timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_plan not in ('gratis', 'premium') then
        raise exception 'Plan desconocido: %', p_plan using errcode = 'check_violation';
    end if;
    if p_plan = 'premium' and p_hasta is null then
        raise exception 'Un Premium necesita fecha de término' using errcode = 'check_violation';
    end if;

    update public.clubs
       set plan = p_plan,
           premium_hasta = case when p_plan = 'premium' then p_hasta else null end
     where id = p_club_id;

    if not found then
        raise exception 'Club no encontrado';
    end if;
end;
$$;

revoke all on function public.fijar_plan_club(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.fijar_plan_club(uuid, text, timestamptz) to service_role;
