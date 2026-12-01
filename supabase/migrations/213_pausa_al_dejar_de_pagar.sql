-- =============================================================
-- 213. SI EL CLUB DEJA DE PAGAR: GRACIA, PAUSA Y REGRESO
--
-- Última etapa del Premium de clubes que se puede hacer sin pasarela
-- (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
--
-- EL CICLO
--
--   premium_hasta vence ─► 7 DÍAS DE GRACIA ─► vuelve a gratis y quedan
--                          (sigue Premium)     en pausa los que sobran
--
-- 1. Al vencer `premium_hasta`, el cron avisa a los administradores
--    (`club_premium_vencido`): tienen 7 días para renovar, y en la app ven
--    quiénes quedarían en pausa y pueden marcar a quién mantener.
-- 2. Pasados los 7 días, `aplicar_pausa_club()`:
--      · deja 2 administradores y 2 capitanes (los marcados primero, después
--        los más activos); los demás vuelven a ser jugadores;
--      · si siguen sobrando integrantes sobre 15, pone EN PAUSA a los menos
--        activos (los marcados primero se quedan; en empate se pausa al que
--        entró más reciente) y les avisa (`club_pausa`) por qué;
--      · pasa el club a gratis.
-- 3. Renovar (`fijar_plan_club(..., 'premium', ...)`) quita la pausa a
--    todos y les avisa. Si alguien se va del club y queda un cupo, vuelve
--    el pausado más activo.
--
-- ACTIVIDAD: partidos del club de los últimos 60 días en que la persona
-- asistió según la nómina final o estuvo inscrita por el club (y la
-- nómina no la marcó como que no fue).
--
-- QUÉ ES ESTAR EN PAUSA: sigue apareciendo en el club y conserva todo lo
-- suyo, pero no ocupa cupo (`check_club_limits` no lo cuenta), no escribe
-- en el chat del club ni se inscribe en sus partidos (dos disparadores lo
-- frenan en la base, venga por donde venga). Puede salirse e irse a otro
-- club como siempre.
--
-- `congelado`, `congelado_at` y `protegido` no los escribe el cliente:
-- `club_members` no le concede UPDATE de esas columnas, y su INSERT de
-- tabla lo neutraliza un disparador. Marcar a quién mantener pasa por
-- `proteger_integrante()`, que exige ser administrador.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/213_pausa_al_dejar_de_pagar_test.sql
-- =============================================================

-- ── 1. Columnas ───────────────────────────────────────────────
alter table public.club_members
    add column if not exists congelado boolean not null default false,
    add column if not exists congelado_at timestamptz,
    add column if not exists protegido boolean not null default false;

alter table public.clubs
    add column if not exists aviso_vencimiento_at timestamptz;

comment on column public.club_members.congelado is
    'En pausa porque el club dejó de pagar Premium (213). No ocupa cupo, no escribe en el chat del club ni se inscribe en sus partidos.';
comment on column public.club_members.protegido is
    'Marcado por un admin para quedarse si el club deja de pagar (213). Lo escribe proteger_integrante().';

-- `authenticated` tiene INSERT de TABLA sobre `club_members`, así que al
-- crear una fila podría mandar `congelado` o `protegido` (marcarse a sí
-- mismo para no quedar nunca en pausa). Un disparador SIN security
-- definer —`current_user` es quien escribe, como en la 211— los deja en
-- sus valores por omisión cuando escribe el cliente.
create or replace function public.club_members_pausa_solo_servidor()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if current_user in ('authenticated', 'anon') then
        new.congelado := false;
        new.congelado_at := null;
        new.protegido := false;
    end if;
    return new;
end;
$$;

revoke all on function public.club_members_pausa_solo_servidor() from public, anon, authenticated;

drop trigger if exists trg_club_members_pausa_solo_servidor on public.club_members;
create trigger trg_club_members_pausa_solo_servidor
    before insert on public.club_members
    for each row execute function public.club_members_pausa_solo_servidor();

-- ── 2. Tipos de aviso ─────────────────────────────────────────
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array[
    'match_join', 'friend_request', 'moderacion', 'friend_accept', 'message_new', 'match_reminder',
    'match_rate', 'join_request', 'join_approved', 'join_rejected', 'match_cancelled',
    'match_updated', 'match_slot_free', 'waitlist_turn', 'match_left', 'match_attendance',
    'club_request', 'club_request_accepted', 'club_request_rejected', 'club_member_joined',
    'club_member_left', 'club_invite_accepted', 'club_challenge', 'club_challenge_accepted',
    'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension',
    'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected',
    'club_match_published', 'club_match_reserva_omitida', 'club_match_change',
    'club_match_change_responded', 'club_match_cancelled', 'club_sancionado',
    'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado',
    'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada',
    'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada',
    'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada',
    'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago',
    'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido',
    'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio',
    'club_premium_vencido', 'club_pausa']::text[]));

-- ── 3. Actividad y plan de pausa ──────────────────────────────
create or replace function public.actividad_en_club(p_club_id uuid, p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
    select count(distinct x.mid)::int from (
        select j.match_id as mid
          from public.club_nomina_jugadores j
          join public.matches m on m.id = j.match_id
         where j.club_id = p_club_id and j.user_id = p_user_id and j.asistio
           and m.hora > now() - interval '60 days'
        union
        select a.id_partido
          from public.attendees a
          join public.matches m on m.id = a.id_partido
         where a.club_id = p_club_id and a.id_jugador = p_user_id
           and a.estado in ('inscrito', 'confirmado_gps')
           and m.estado <> 'cancelado'
           and m.hora > now() - interval '60 days'
           and not exists (select 1 from public.club_nomina_jugadores j2
                            where j2.match_id = a.id_partido and j2.club_id = p_club_id
                              and j2.user_id = p_user_id and not j2.asistio)
    ) x;
$$;

revoke all on function public.actividad_en_club(uuid, uuid) from public, anon, authenticated;

-- Qué le pasaría a cada integrante (no pausado) si el club vuelve a gratis
-- AHORA: 'queda', 'baja_a_jugador' o 'pausa'. No escribe nada.
create or replace function public.plan_de_pausa_club(p_club_id uuid)
returns table (user_id uuid, rol text, protegido boolean, actividad integer, accion text)
language sql
stable
security definer
set search_path = public
as $$
    -- Una sola consulta y sin tablas temporales: PostgREST corre las
    -- lecturas en transacciones de sólo lectura, donde no se puede crear
    -- ni una temporal.
    with base as (
        select cm.user_id, cm.rol, cm.protegido, cm.joined_at,
               public.actividad_en_club(p_club_id, cm.user_id) as act
          from public.club_members cm
         where cm.club_id = p_club_id and not cm.congelado
    ),
    por_rol as (
        -- Administradores y capitanes: se quedan 2 de cada uno, los marcados
        -- primero y después los más activos.
        select b.*,
               (b.rol in ('admin', 'capitan')
                and row_number() over (partition by b.rol
                                       order by b.protegido desc, b.act desc, b.joined_at asc) <= 2) as fijo
          from base b
    ),
    resto as (
        -- El resto (jugadores y quienes bajan a jugador) compite por los
        -- cupos que quedan hasta 15; en empate se pausa al más nuevo.
        select r.*,
               case when not r.fijo then
                   row_number() over (partition by r.fijo
                                      order by r.protegido desc, r.act desc, r.joined_at asc)
               end as n_resto,
               count(*) filter (where r.fijo) over () as n_fijos
          from por_rol r
    )
    select x.user_id, x.rol, x.protegido, x.act,
           case
               when x.fijo then 'queda'
               when x.n_resto <= greatest(15 - x.n_fijos, 0) then
                   case when x.rol = 'jugador' then 'queda' else 'baja_a_jugador' end
               else 'pausa'
           end
      from resto x;
$$;

revoke all on function public.plan_de_pausa_club(uuid) from public, anon, authenticated;

-- ── 4. Aplicar la pausa y volver a gratis ─────────────────────
create or replace function public.aplicar_pausa_club(p_club_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_nombre text;
    v_r record;
    v_pausados integer := 0;
begin
    select nombre into v_nombre from public.clubs where id = p_club_id;

    for v_r in select * from public.plan_de_pausa_club(p_club_id) loop
        if v_r.accion = 'baja_a_jugador' or (v_r.accion = 'pausa' and v_r.rol <> 'jugador') then
            update public.club_members set rol = 'jugador'
             where club_id = p_club_id and user_id = v_r.user_id;
        end if;
        if v_r.accion = 'pausa' then
            update public.club_members set congelado = true, congelado_at = now()
             where club_id = p_club_id and user_id = v_r.user_id;
            v_pausados := v_pausados + 1;
            insert into public.notifications (user_id, type, title, body, data)
            values (v_r.user_id, 'club_pausa',
                    '⏸️ Quedaste en pausa en ' || coalesce(v_nombre, 'tu club'),
                    'El club volvió al plan gratis (máximo 15 integrantes) y no participaste en los últimos partidos. '
                        || 'Vuelves apenas renueven Premium o se libere un cupo.',
                    jsonb_build_object('clubId', p_club_id, 'estado', 'pausa'));
        end if;
    end loop;

    update public.club_members set protegido = false where club_id = p_club_id and protegido;
    update public.clubs set plan = 'gratis', premium_hasta = null, aviso_vencimiento_at = null where id = p_club_id;

    return v_pausados;
end;
$$;

revoke all on function public.aplicar_pausa_club(uuid) from public, anon, authenticated;

-- Quita la pausa a una persona y le avisa.
create or replace function public.quitar_pausa(p_club_id uuid, p_user_id uuid, p_motivo text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_nombre text;
begin
    update public.club_members set congelado = false, congelado_at = null
     where club_id = p_club_id and user_id = p_user_id and congelado;
    if not found then return; end if;
    select nombre into v_nombre from public.clubs where id = p_club_id;
    insert into public.notifications (user_id, type, title, body, data)
    values (p_user_id, 'club_pausa',
            '▶️ Volviste a ' || coalesce(v_nombre, 'tu club'),
            p_motivo,
            jsonb_build_object('clubId', p_club_id, 'estado', 'activo'));
end;
$$;

revoke all on function public.quitar_pausa(uuid, uuid, text) from public, anon, authenticated;

-- ── 5. Renovar quita la pausa (mismo cuerpo que la 208 + el final) ─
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
declare
    v_u uuid;
begin
    if p_plan not in ('gratis', 'premium') then
        raise exception 'Plan desconocido: %', p_plan using errcode = 'check_violation';
    end if;
    if p_plan = 'premium' and p_hasta is null then
        raise exception 'Un Premium necesita fecha de término' using errcode = 'check_violation';
    end if;

    update public.clubs
       set plan = p_plan,
           premium_hasta = case when p_plan = 'premium' then p_hasta else null end,
           aviso_vencimiento_at = case when p_plan = 'premium' and p_hasta > now() then null else aviso_vencimiento_at end
     where id = p_club_id;

    if not found then
        raise exception 'Club no encontrado';
    end if;

    -- 213: renovar devuelve a todos los que estaban en pausa.
    if p_plan = 'premium' then
        for v_u in select user_id from public.club_members where club_id = p_club_id and congelado loop
            perform public.quitar_pausa(p_club_id, v_u, 'El club renovó Premium: ya puedes volver a jugar con ellos.');
        end loop;
    end if;
end;
$$;

revoke all on function public.fijar_plan_club(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.fijar_plan_club(uuid, text, timestamptz) to service_role;

-- ── 6. El cron ────────────────────────────────────────────────
create or replace function public.procesar_vencimientos_premium()
returns integer
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
    v_c record;
    v_n integer := 0;
    v_pausarian integer;
    v_admin uuid;
begin
    -- a) Recién vencidos: aviso a los administradores, una vez.
    for v_c in select id, nombre, premium_hasta from public.clubs
                where plan = 'premium' and premium_hasta <= now() and aviso_vencimiento_at is null loop
        select count(*) into v_pausarian from public.plan_de_pausa_club(v_c.id) where accion = 'pausa';
        for v_admin in select user_id from public.club_members where club_id = v_c.id and rol = 'admin' loop
            insert into public.notifications (user_id, type, title, body, data)
            values (v_admin, 'club_premium_vencido',
                    '⏳ Venció el Premium de ' || coalesce(v_c.nombre, 'tu club'),
                    'Tienen 7 días para renovarlo. '
                        || case when v_pausarian > 0
                                then 'Si no, ' || v_pausarian || case when v_pausarian = 1 then ' integrante queda' else ' integrantes quedan' end
                                     || ' en pausa. Puedes elegir a quién mantener.'
                                else 'Si no, el club vuelve al plan gratis.' end,
                    jsonb_build_object('clubId', v_c.id, 'graciaHasta', v_c.premium_hasta + interval '7 days'));
        end loop;
        update public.clubs set aviso_vencimiento_at = now() where id = v_c.id;
        v_n := v_n + 1;
    end loop;

    -- b) Gracia cumplida: pausa y vuelta a gratis.
    for v_c in select id from public.clubs
                where plan = 'premium' and premium_hasta <= now() - interval '7 days' loop
        perform public.aplicar_pausa_club(v_c.id);
        v_n := v_n + 1;
    end loop;

    return v_n;
end;
$$;

revoke all on function public.procesar_vencimientos_premium() from public, anon, authenticated;

do $$
begin
    if exists (select 1 from cron.job where jobname = 'futfinder-vencer-premium') then
        perform cron.unschedule('futfinder-vencer-premium');
    end if;
    perform cron.schedule('futfinder-vencer-premium', '7 * * * *', 'select public.procesar_vencimientos_premium();');
end;
$$;

-- ── 7. Los pausados no ocupan cupo ────────────────────────────
-- Mismo cuerpo que la 208, contando sólo a quien no está en pausa.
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

    select count(*),
           count(*) filter (where rol = 'admin'),
           count(*) filter (where rol = 'capitan')
      into v_members, v_admins, v_capitanes
      from public.club_members
     where club_id = new.club_id and id <> new.id and not congelado;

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

    -- 213: a alguien en pausa no se lo asciende.
    if tg_op = 'UPDATE' and new.congelado and new.rol <> 'jugador' then
        raise exception 'Esa persona está en pausa en el club' using errcode = 'check_violation';
    end if;

    return new;
end;
$$;

-- ── 8. Se libera un cupo: vuelve el pausado más activo ────────
create or replace function public.pausa_cupo_liberado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_plan text;
    v_max integer;
    v_activos integer;
    v_u uuid;
begin
    if old.congelado then return old; end if;
    select plan into v_plan from public.clubs where id = old.club_id;
    if not found then return old; end if;
    v_max := case when v_plan = 'premium' then 26 else 15 end;
    select count(*) into v_activos from public.club_members where club_id = old.club_id and not congelado;
    if v_activos >= v_max then return old; end if;

    select cm.user_id into v_u
      from public.club_members cm
     where cm.club_id = old.club_id and cm.congelado
     order by public.actividad_en_club(old.club_id, cm.user_id) desc, cm.joined_at asc
     limit 1;
    if v_u is not null then
        perform public.quitar_pausa(old.club_id, v_u, 'Se liberó un cupo en el club y volviste.');
    end if;
    return old;
exception when others then
    raise warning 'pausa_cupo_liberado: %', sqlerrm;
    return old;
end;
$$;

revoke all on function public.pausa_cupo_liberado() from public, anon, authenticated;

drop trigger if exists trg_pausa_cupo_liberado on public.club_members;
create trigger trg_pausa_cupo_liberado
    after delete on public.club_members
    for each row execute function public.pausa_cupo_liberado();

-- ── 9. En pausa no se escribe en el chat ni se inscribe ───────
create or replace function public.en_pausa_no_escribe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.club_id is not null and exists (
        select 1 from public.club_members
         where club_id = new.club_id and user_id = new.sender_id and congelado
    ) then
        raise exception 'Estás en pausa en este club: podrás escribir cuando renueven Premium o se libere un cupo.'
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

revoke all on function public.en_pausa_no_escribe() from public, anon, authenticated;

drop trigger if exists trg_en_pausa_no_escribe on public.messages;
create trigger trg_en_pausa_no_escribe
    before insert on public.messages
    for each row execute function public.en_pausa_no_escribe();

create or replace function public.en_pausa_no_se_inscribe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.club_id is not null and exists (
        select 1 from public.club_members
         where club_id = new.club_id and user_id = new.id_jugador and congelado
    ) then
        raise exception 'Estás en pausa en este club: podrás inscribirte cuando renueven Premium o se libere un cupo.'
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

revoke all on function public.en_pausa_no_se_inscribe() from public, anon, authenticated;

drop trigger if exists trg_en_pausa_no_se_inscribe on public.attendees;
create trigger trg_en_pausa_no_se_inscribe
    before insert on public.attendees
    for each row execute function public.en_pausa_no_se_inscribe();

-- ── 10. Lo que ve la app ──────────────────────────────────────
create or replace function public.estado_premium_club(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_rol text;
    v_c record;
    v_en_gracia boolean;
    v_plan jsonb;
    v_pausados jsonb;
    v_yo_pausado boolean;
begin
    if v_uid is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;
    select rol, congelado into v_rol, v_yo_pausado from public.club_members
     where club_id = p_club_id and user_id = v_uid;
    if v_rol is null then
        raise exception 'No eres integrante de este club' using errcode = '42501';
    end if;

    select plan, premium_hasta into v_c from public.clubs where id = p_club_id;
    v_en_gracia := v_c.plan = 'premium' and v_c.premium_hasta <= now();

    select coalesce(jsonb_agg(jsonb_build_object('user_id', cm.user_id, 'username', p.username)
                              order by lower(p.username)), '[]'::jsonb)
      into v_pausados
      from public.club_members cm join public.profiles p on p.id = cm.user_id
     where cm.club_id = p_club_id and cm.congelado;

    -- El plan de pausa sólo se muestra a los administradores, y sólo en gracia.
    if v_en_gracia and v_rol = 'admin' then
        select coalesce(jsonb_agg(jsonb_build_object(
                   'user_id', x.user_id, 'username', p.username, 'rol', x.rol,
                   'protegido', x.protegido, 'actividad', x.actividad, 'accion', x.accion)
                   order by (x.accion = 'pausa') desc, x.actividad, lower(p.username)), '[]'::jsonb)
          into v_plan
          from public.plan_de_pausa_club(p_club_id) x join public.profiles p on p.id = x.user_id;
    end if;

    return jsonb_build_object(
        'plan', v_c.plan,
        'premium_hasta', v_c.premium_hasta,
        'en_gracia', coalesce(v_en_gracia, false),
        'gracia_hasta', case when v_en_gracia then v_c.premium_hasta + interval '7 days' end,
        'soy_admin', v_rol = 'admin',
        'yo_en_pausa', coalesce(v_yo_pausado, false),
        'en_pausa', v_pausados,
        'plan_de_pausa', v_plan
    );
end;
$$;

revoke all on function public.estado_premium_club(uuid) from public, anon;
grant execute on function public.estado_premium_club(uuid) to authenticated;

create or replace function public.proteger_integrante(p_club_id uuid, p_user_id uuid, p_proteger boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
    if not exists (select 1 from public.club_members
                    where club_id = p_club_id and user_id = auth.uid() and rol = 'admin') then
        raise exception 'Sólo un administrador elige a quién mantener' using errcode = '42501';
    end if;
    if not exists (select 1 from public.clubs where id = p_club_id and plan = 'premium') then
        raise exception 'Sólo se elige mientras el club es Premium' using errcode = 'check_violation';
    end if;
    update public.club_members set protegido = coalesce(p_proteger, false)
     where club_id = p_club_id and user_id = p_user_id and not congelado;
    if not found then
        raise exception 'Esa persona no está activa en el club' using errcode = 'P0002';
    end if;
end;
$$;

revoke all on function public.proteger_integrante(uuid, uuid, boolean) from public, anon;
grant execute on function public.proteger_integrante(uuid, uuid, boolean) to authenticated;
