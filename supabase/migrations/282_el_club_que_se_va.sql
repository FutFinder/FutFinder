-- =============================================================
-- 282. EL CLUB QUE SE VA NO SE LLEVA LO DE LOS DEMÁS
--
--   · Un club con historia (desafíos, partidos, resultados, sanciones o
--     reservas) no se borra: queda como «Club eliminado», sin integrantes, sin
--     datos y fuera de las búsquedas. Sus rivales conservan todo.
--   · Antes de cerrarse cancela, con aviso, lo que tenía por venir.
--   · Con una sanción vigente no se elimina ni se vacía a pedido de alguien.
--   · Quien sale del club o queda en pausa deja sus partidos por venir.
--   · Quien está en pausa no ejerce permisos delegados.
--   · Si quien creó el club ya no lo administra, le toca al admin más antiguo.
--
-- Cada función parte de su cuerpo vigente (base al 2026-12-31, 280 y 281).
-- Pruebas: supabase/tests/282_el_club_que_se_va_test.sql
-- =============================================================

-- ── El club eliminado ────────────────────────────────────────

alter table public.clubs add column if not exists eliminado_at timestamptz;
comment on column public.clubs.eliminado_at is
  'Club cerrado (282): sin integrantes ni datos. La fila queda porque de ella cuelgan resultados, sanciones y reservas ajenas.';

-- El nombre es único entre los clubes que existen: todos los cerrados se
-- llaman igual, y el nombre de uno cerrado vuelve a estar libre.
drop index if exists public.clubs_nombre_ci_idx;
create unique index clubs_nombre_ci_idx on public.clubs (lower(nombre)) where eliminado_at is null;

create or replace function public._club_de_mis_desafios(p_club_id uuid)
returns boolean language sql stable security definer set search_path to 'public'
as $function$
    select exists (
        select 1 from public.club_challenges ch
          join public.club_members m
            on m.user_id = auth.uid()
           and m.club_id in (ch.club_retador_id, ch.club_retado_id)
         where p_club_id in (ch.club_retador_id, ch.club_retado_id));
$function$;
revoke all on function public._club_de_mis_desafios(uuid) from public;
grant execute on function public._club_de_mis_desafios(uuid) to anon, authenticated;

-- Un club cerrado sólo lo leen sus rivales, para nombrarlo en sus desafíos.
drop policy if exists clubs_read on public.clubs;
create policy clubs_read on public.clubs for select
  using (eliminado_at is null or public._club_de_mis_desafios(id));

-- ── Sus archivos ─────────────────────────────────────────────

create table if not exists public.clubes_por_limpiar (
  club_id             uuid primary key,
  pedido_por          uuid,
  cerrado_at          timestamptz not null default now(),
  archivos_limpios_at timestamptz
);
alter table public.clubes_por_limpiar enable row level security;
revoke all on public.clubes_por_limpiar from public, anon, authenticated;
comment on table public.clubes_por_limpiar is
  'Clubes cerrados cuyos archivos faltan por borrar (282). Los borra quien lo cerró, desde la app, y si no la función eliminar-cuenta. Ningún cliente la lee.';

create or replace function public._puedo_limpiar_club(p_carpeta text)
returns boolean language sql stable security definer set search_path to 'public'
as $function$
    select exists (
        select 1 from public.clubes_por_limpiar l
         where l.club_id::text = p_carpeta
           and l.pedido_por = auth.uid()
           and l.archivos_limpios_at is null);
$function$;
revoke all on function public._puedo_limpiar_club(text) from public, anon;
grant execute on function public._puedo_limpiar_club(text) to authenticated;

drop policy if exists club_cerrado_limpia_select on storage.objects;
create policy club_cerrado_limpia_select on storage.objects for select to authenticated
  using (bucket_id in ('club-logos', 'club-gallery') and public._puedo_limpiar_club((storage.foldername(name))[1]));
drop policy if exists club_cerrado_limpia_delete on storage.objects;
create policy club_cerrado_limpia_delete on storage.objects for delete to authenticated
  using (bucket_id in ('club-logos', 'club-gallery') and public._puedo_limpiar_club((storage.foldername(name))[1]));

-- ── Cerrar lo que venía ──────────────────────────────────────

create or replace function public._cancelar_lo_que_venia_del_club(p_club_id uuid)
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_nombre text;
    v_ch     public.club_challenges;
    v_match  public.matches;
    v_motivo constant text := 'El club dejó de existir en FutFinder.';
    v_rival  uuid;
    v_id     uuid;
begin
    select nombre into v_nombre from public.clubs where id = p_club_id;

    for v_id in
        select id from public.club_challenges
         where p_club_id in (club_retador_id, club_retado_id)
           and estado not in ('finalizado', 'rechazado', 'sin_acuerdo', 'cancelado', 'expirado')
    loop
        v_match := null;
        -- Mismo orden de bloqueo que `cancelar_encuentro_club`: partido, desafío.
        select m.* into v_match from public.matches m
          join public.club_challenges c on c.match_id = m.id
         where c.id = v_id for update of m;
        select * into v_ch from public.club_challenges where id = v_id for update;
        -- Lo que ya se jugó no se cancela: le falta el resultado.
        if v_match.id is not null
           and (v_match.hora <= now() or v_match.estado not in ('abierto', 'lleno')) then
            continue;
        end if;
        v_rival := case when v_ch.club_retador_id = p_club_id then v_ch.club_retado_id else v_ch.club_retador_id end;

        if v_match.id is not null then
            update public.matches set estado = 'cancelado', motivo_cancelacion = v_motivo where id = v_match.id;
        end if;
        update public.club_challenges set estado = 'cancelado', motivo_cierre = v_motivo
         where id = v_id returning * into v_ch;

        if v_match.id is not null then
            insert into public.notifications (user_id, type, title, body, data)
            select x.uid, 'match_cancelled', 'Se canceló el partido',
                   format('«%s» se canceló: %s dejó de existir en FutFinder.', coalesce(v_match.titulo, 'El partido'), v_nombre),
                   jsonb_build_object('matchId', v_match.id)
              from (select id_jugador as uid from public.attendees
                     where id_partido = v_match.id and estado in ('pendiente', 'inscrito', 'confirmado_gps')
                    union
                    select id_jugador from public.match_waitlist where id_partido = v_match.id) x
             where x.uid is distinct from auth.uid()
               and not exists (select 1 from public.club_members a
                                where a.club_id = v_rival and a.user_id = x.uid and a.rol = 'admin');
            delete from public.match_waitlist where id_partido = v_match.id;
        end if;

        insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
        values (v_id, case when v_match.id is null then 'cancelado' else 'encuentro_cancelado' end, null, p_club_id,
            jsonb_build_object('match_id', v_match.id, 'club_cancela_id', p_club_id,
                               'club_cancela_nombre', v_nombre, 'motivo', v_motivo,
                               'sanciona', false, 'hora_partido', v_match.hora));

        perform public.desafio_avisar(v_ch,
            case when v_match.id is null then 'club_challenge_closed' else 'club_match_cancelled' end,
            case when v_match.id is null then 'Se cerró el desafío' else 'Se canceló el encuentro' end,
            format('%s dejó de existir en FutFinder.', v_nombre),
            array[v_rival], auth.uid(),
            jsonb_build_object('matchId', v_match.id, 'motivo', v_motivo), true);
    end loop;

    -- Canchas del desafío que no colgaban de un partido (las otras ya las soltó
    -- `tg_partido_cancelado_suelta_la_cancha`). Mismo plazo de 12 horas.
    for v_id in
        select r.id from public.reservas r
         where p_club_id in (r.club_organizador_id, r.club_rival_id)
           and r.estado in ('armando', 'procesando', 'confirmada')
           and now() <= public.inicio_de_reserva(r.fecha, r.hora_inicio)
                        - case when r.estado = 'confirmada' then interval '12 hours' else interval '0' end
           and not exists (select 1 from public.matches m
                            where m.reserva_id = r.id and m.estado in ('abierto', 'lleno', 'en_curso'))
    loop
        perform public.cancelar_reserva_interna(v_id,
            'Uno de los clubes dejó de existir, así que la cancha quedó liberada. Lo que hayas pagado te lo devolvemos.');
    end loop;
end;
$function$;
revoke all on function public._cancelar_lo_que_venia_del_club(uuid) from public, anon, authenticated;

-- ── Borrar o archivar ────────────────────────────────────────

create or replace function public.tg_club_se_archiva()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_fin   timestamptz;
    v_antes text := coalesce(current_setting('futfinder.borrando_club', true), '');
begin
    -- Ya cerrado, o cerrándose: la fila no se borra nunca más.
    if old.eliminado_at is not null then
        return null;
    end if;

    -- La sanción se cumple con el club: a pedido de alguien no se elimina.
    -- Borrar la cuenta sí pasa (no hay cómo esperar), y la sanción queda.
    if auth.uid() is not null
       and coalesce(current_setting('futfinder.borrando_cuenta', true), '') <> 'si' then
        select max(fin_at) into v_fin from public.club_sanctions
         where club_id = old.id and estado in ('vigente', 'provisional') and fin_at > now();
        if v_fin is not null then
            raise exception 'El club tiene una sanción vigente hasta el %. Hasta entonces no se puede eliminar ni quedar sin integrantes.',
                to_char(v_fin at time zone 'America/Santiago', 'DD/MM/YYYY');
        end if;
    end if;

    insert into public.clubes_por_limpiar (club_id, pedido_por) values (old.id, auth.uid())
    on conflict (club_id) do nothing;

    if not exists (select 1 from public.club_challenges where old.id in (club_retador_id, club_retado_id))
       and not exists (select 1 from public.matches where old.id in (club_local_id, club_visitante_id))
       and not exists (select 1 from public.club_match_results where old.id in (club_local_id, club_visitante_id))
       and not exists (select 1 from public.club_sanctions where club_id = old.id)
       and not exists (select 1 from public.reservas
                        where old.id in (club_organizador_id, club_rival_id, cancelacion_solicitada_por_club_id)) then
        return old;
    end if;

    perform set_config('futfinder.borrando_club', 'si', true);
    perform public._cancelar_lo_que_venia_del_club(old.id);

    update public.clubs
       set eliminado_at = now(), nombre = 'Club eliminado', slug = 'eliminado-' || old.id,
           descripcion = null, foto_url = null, banner_url = null, region = null, comuna = null,
           verificado = false, created_by = null, plan = 'gratis', premium_hasta = null,
           aviso_vencimiento_at = null
     where id = old.id;

    delete from public.messages where club_id = old.id and challenge_id is null;
    delete from public.club_open_challenge_responses where club_id = old.id;
    delete from public.club_open_challenges where club_id = old.id;
    delete from public.club_join_requests where club_id = old.id;
    delete from public.club_member_permission_overrides where club_id = old.id;
    delete from public.club_role_permissions where club_id = old.id;
    delete from public.club_photos where club_id = old.id;
    delete from public.club_trofeos where club_id = old.id;
    delete from public.club_logros where club_id = old.id;
    delete from public.club_enlaces where club_id = old.id;
    delete from public.club_nominas where club_id = old.id;
    delete from public.club_lineups where club_id = old.id;
    delete from public.club_partidos_externos where club_id = old.id;
    delete from public.club_recordatorios_cobro where club_id = old.id;
    delete from public.club_expulsados where club_id = old.id;
    delete from public.club_members where club_id = old.id;

    perform set_config('futfinder.borrando_club', v_antes, true);
    return null;
end;
$function$;
revoke all on function public.tg_club_se_archiva() from public, anon, authenticated;
drop trigger if exists trg_club_se_archiva on public.clubs;
create trigger trg_club_se_archiva before delete on public.clubs
  for each row execute function public.tg_club_se_archiva();

CREATE OR REPLACE FUNCTION public.delete_club_as_admin(p_club_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('error', 'No autenticado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM club_members
    WHERE club_id = p_club_id
      AND user_id = v_user_id
      AND rol = 'admin'
  ) THEN
    RETURN jsonb_build_object('error', 'No tienes permiso para eliminar este club');
  END IF;

  perform set_config('futfinder.borrando_club', 'si', true);

  -- 282: `trg_club_se_archiva` decide si se borra (y lo demás cae en cascada)
  -- o si queda como «Club eliminado».
  DELETE FROM clubs WHERE id = p_club_id;
  perform set_config('futfinder.borrando_club', '', true);

  RETURN jsonb_build_object('success', true);
END;
$function$;

-- ── Un club cerrado no recibe a nadie ────────────────────────

CREATE OR REPLACE FUNCTION public.check_club_limits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    select plan into v_plan from public.clubs where id = new.club_id and eliminado_at is null;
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
$function$;

CREATE OR REPLACE FUNCTION public.club_challenges_valida_sancion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_fin timestamptz;
begin
    if exists (select 1 from public.clubs
                where id in (new.club_retador_id, new.club_retado_id) and eliminado_at is not null) then
        raise exception 'Ese club ya no existe' using errcode = 'check_violation';
    end if;

    if public.club_esta_sancionado(new.club_retador_id) then
        select max(fin_at) into v_fin from public.club_sanctions
         where club_id = new.club_retador_id
           and estado in ('vigente', 'provisional')
           and fin_at > now();
        -- `coalesce` sobre el texto ya formateado y no sobre la fecha: si
        -- `v_fin` viniera nulo, `to_char` devolvería NULL y el mensaje
        -- entero se convertiría en «sancionado hasta el » a secas.
        raise exception 'Tu club está sancionado hasta el % y no puede enviar desafíos',
            coalesce(to_char(v_fin at time zone 'America/Santiago', 'DD/MM/YYYY'), 'que termine la sanción')
            using errcode = 'check_violation';
    end if;

    -- El rival sancionado tampoco: no podría aceptar, así que el desafío
    -- nacería condenado a expirar en siete días. El mensaje no dice hasta
    -- cuándo dura la sanción ajena — con saber que no se puede, basta.
    if public.club_esta_sancionado(new.club_retado_id) then
        raise exception 'Ese club está sancionado y no puede recibir desafíos por ahora'
            using errcode = 'check_violation';
    end if;

    return new;
end;
$function$;

-- ── Quien sale o queda en pausa deja sus partidos ────────────

create or replace function public.tg_deja_sus_partidos_de_club()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_id     uuid;
    v_estado text;
begin
    -- Cerrando el club entero, sus partidos ya se cancelaron.
    if coalesce(current_setting('futfinder.borrando_club', true), '') = 'si' then
        return null;
    end if;
    for v_id in
        select m.id from public.matches m
          join public.attendees a on a.id_partido = m.id
         where a.id_jugador = old.user_id and a.club_id = old.club_id
           and m.challenge_proposal_id is not null
           and m.estado in ('abierto', 'lleno') and m.hora > now()
         order by m.id
    loop
        -- El mismo bloqueo que toman los demás escritores de la nómina.
        perform 1 from public.matches where id = v_id for update;
        v_estado := null;
        delete from public.attendees
         where id_partido = v_id and id_jugador = old.user_id and club_id = old.club_id
        returning estado into v_estado;
        if v_estado in ('inscrito', 'confirmado_gps') then
            update public.matches
               set cupos_disponibles = least(cupos_disponibles + 1, cupos_totales),
                   estado = case when estado = 'lleno' then 'abierto' else estado end
             where id = v_id;
        end if;
    end loop;
    return null;
end;
$function$;
revoke all on function public.tg_deja_sus_partidos_de_club() from public, anon, authenticated;
drop trigger if exists aa_deja_sus_partidos_al_salir on public.club_members;
create trigger aa_deja_sus_partidos_al_salir after delete on public.club_members
  for each row execute function public.tg_deja_sus_partidos_de_club();
drop trigger if exists aa_deja_sus_partidos_en_pausa on public.club_members;
create trigger aa_deja_sus_partidos_en_pausa after update of congelado on public.club_members
  for each row when (new.congelado and not old.congelado)
  execute function public.tg_deja_sus_partidos_de_club();

-- ── Permisos ─────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.tiene_permiso_de_club(p_club_id uuid, p_user_id uuid, p_permiso text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    -- La guarda va PRIMERO y vale para las tres fuentes: quien ya no es del
    -- club no tiene permisos suyos, tenga la excepción que tenga.
    select case
        when not exists (
            select 1 from public.club_members m
             where m.club_id = p_club_id and m.user_id = p_user_id
               and not m.congelado
        ) then false
        else coalesce(
            (
                select true
                  from public.club_members m
                 where m.club_id = p_club_id
                   and m.user_id = p_user_id
                   and m.rol = 'admin'
            ),
            (
                select o.activo
                  from public.club_member_permission_overrides o
                 where o.club_id = p_club_id
                   and o.user_id = p_user_id
                   and o.permiso = p_permiso
            ),
            (
                select r.activo
                  from public.club_members m
                  join public.club_role_permissions r
                    on r.club_id = m.club_id
                   and r.rol = m.rol
                   and r.permiso = p_permiso
                 where m.club_id = p_club_id
                   and m.user_id = p_user_id
            ),
            false
        )
    end;
$function$;

create or replace function public._puede_quitar_admins(p_club_id uuid, p_user_id uuid)
returns boolean language sql stable security definer set search_path to 'public'
as $function$
    -- Quien creó el club mientras lo administre; si no, el admin más antiguo.
    select p_user_id is not null and p_user_id = coalesce(
        (select c.created_by from public.clubs c
           join public.club_members m on m.club_id = c.id and m.user_id = c.created_by and m.rol = 'admin'
          where c.id = p_club_id),
        (select m.user_id from public.club_members m
          where m.club_id = p_club_id and m.rol = 'admin'
          order by m.joined_at, m.id limit 1));
$function$;
revoke all on function public._puede_quitar_admins(uuid, uuid) from public, anon;
grant execute on function public._puede_quitar_admins(uuid, uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.club_quitar_admin_solo_el_creador()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
    if current_user in ('authenticated', 'anon')
       and old.rol = 'admin' and new.rol <> 'admin'
       and old.user_id is distinct from auth.uid()
       and not public._puede_quitar_admins(old.club_id, auth.uid())
    then
        raise exception 'Solo quien creó el club, o el administrador más antiguo si esa persona ya no lo administra, puede quitarle la administración a otro'
            using errcode = 'insufficient_privilege';
    end if;
    return new;
end;
$function$;

-- ── Borrar la cuenta ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.delete_my_account()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_saldo     bigint;
  v_r         record;
  v_heredero  uuid;
  v_correo    constant text := 'futfindercl@gmail.com';
begin
  if v_uid is null then
    raise exception 'Inicia sesión para borrar tu cuenta.';
  end if;

  -- Dos borrados a la vez de la misma cuenta (doble toque) no se pisan.
  perform pg_advisory_xact_lock(hashtext('delete_my_account:' || v_uid::text));
  if not exists (select 1 from auth.users where id = v_uid) then
    return;
  end if;

  -- ── Lo que no deja borrar ──
  select coalesce(sum(monto), 0) into v_saldo
    from public.balance_movimientos where user_id = v_uid;
  if v_saldo > 0 then
    raise exception 'Tienes $% de saldo a favor. Escríbenos a % para devolvértelo antes de borrar tu cuenta.',
      replace(to_char(v_saldo, 'FM999,999,999'), ',', '.'), v_correo;
  end if;

  if exists (
    select 1
      from public.reservas r
     where r.estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(r.fecha, r.hora_inicio) > now()
       and (exists (select 1 from public.balance_movimientos b
                     where b.reserva_id = r.id and b.user_id = v_uid and b.tipo = 'cobro_reserva')
            or exists (select 1 from public.pagos p
                        where p.reserva_id = r.id and p.user_id = v_uid and p.estado = 'pagado'))
  ) then
    raise exception 'Tienes reservas por jugar que ya pagaste. Cancélalas desde «Mis reservas» para que te devolvamos tu parte, o espera a jugarlas, y después borra tu cuenta.';
  end if;

  for v_r in
    select c.nombre
      from public.complejo_admins a
      join public.complejos c on c.id = a.complejo_id
     where a.user_id = v_uid
       and not exists (select 1 from public.complejo_admins o
                        where o.complejo_id = a.complejo_id and o.user_id <> v_uid and (a.rol <> 'dueño' or o.rol = 'dueño'))
     limit 1
  loop
    raise exception 'Eres la única persona a cargo del recinto «%». Escríbenos a % para traspasarlo antes de borrar tu cuenta.',
      v_r.nombre, v_correo;
  end loop;

  -- 281: un cobro abierto en la pasarela puede pagarse en cualquier momento.
  -- El enlace dura 15 minutos; pasado ese rato ya no frena el borrado (y si
  -- aun así llegara, `confirmar_pago` lo deja por devolver).
  if exists (
    select 1 from public.pagos
     where user_id = v_uid and estado = 'pendiente' and referencia_externa is not null
       and actualizado_at > now() - interval '20 minutes'
  ) then
    raise exception 'Tienes un pago con tarjeta en curso. Espera unos minutos a que termine y vuelve a intentarlo.';
  end if;
  update public.pagos set estado = 'expirado', actualizado_at = now()
   where user_id = v_uid and estado = 'pendiente' and referencia_externa is null;

  -- ── Lo que está por venir se cierra con aviso ──

  -- Sus partidos abiertos (no los de clubes: ésos son de los dos clubes y
  -- siguen, sin organizador). `cancel_match` avisa a inscritos y a la lista
  -- de espera, y libera la cancha si había reserva.
  for v_r in
    select id from public.matches
     where id_organizador = v_uid
       and challenge_proposal_id is null
       and estado in ('abierto', 'lleno')
       and hora > now()
  loop
    update public.matches set motivo_cancelacion = 'El organizador eliminó su cuenta.' where id = v_r.id;
    perform public.cancel_match(v_r.id, 'otro');
  end loop;

  -- Sale de los partidos ajenos que vienen, devolviendo el cupo (la cascada
  -- borraría la fila sin devolverlo). Un rechazo no frena el borrado.
  for v_r in
    select m.id, m.challenge_proposal_id is not null as de_club
      from public.attendees a
      join public.matches m on m.id = a.id_partido
     where a.id_jugador = v_uid
       and m.id_organizador is distinct from v_uid
       and m.estado in ('abierto', 'lleno')
       and m.hora > now()
  loop
    begin
      if v_r.de_club then
        perform public.leave_club_match(v_r.id);
      else
        perform public.leave_match(v_r.id);
      end if;
    exception when others then
      null;
    end;
  end loop;

  -- Sus reservas futuras: se cancelan, con devolución a quienes pagaron.
  for v_r in
    select id from public.reservas
     where organizador_id = v_uid
       and estado in ('armando', 'procesando', 'confirmada')
       and public.inicio_de_reserva(fecha, hora_inicio) > now()
  loop
    perform public.cancelar_reserva_interna(v_r.id,
      'La persona que organizaba la reserva eliminó su cuenta, así que la reserva se canceló. Si pagaste tu parte, te la devolvemos.');
  end loop;

  -- Sale de las reservas ajenas que se están armando (igual que
  -- `quitar_participante_reserva`: la autorización se invalida, no se borra).
  update public.autorizaciones_cobro ac
     set vigente = false
    from public.reservas r
   where ac.reserva_id = r.id and ac.user_id = v_uid and ac.vigente
     and r.estado = 'armando';
  delete from public.reserva_participantes rp
   using public.reservas r
   where rp.reserva_id = r.id and rp.user_id = v_uid
     and r.estado = 'armando' and r.organizador_id is distinct from v_uid;

  -- ── Ningún club se queda sin admin ──
  for v_r in
    select m.club_id, c.nombre
      from public.club_members m
      join public.clubs c on c.id = m.club_id
     where m.user_id = v_uid and m.rol = 'admin'
       and not exists (select 1 from public.club_members o
                        where o.club_id = m.club_id and o.user_id <> v_uid and o.rol = 'admin')
       and exists (select 1 from public.club_members o
                    where o.club_id = m.club_id and o.user_id <> v_uid)
  loop
    select o.user_id into v_heredero
      from public.club_members o
     where o.club_id = v_r.club_id and o.user_id <> v_uid
     -- 282: primero quien no está en pausa; si no queda otro, se la quita.
     order by o.congelado, (o.rol = 'capitan') desc, o.joined_at, o.id
     limit 1;
    update public.club_members set rol = 'admin', congelado = false, congelado_at = null
     where club_id = v_r.club_id and user_id = v_heredero;
    insert into public.notifications (user_id, type, title, body, data)
    values (v_heredero, 'club_member_left', format('Ahora administras «%s»', v_r.nombre),
            format('Quien administraba «%s» eliminó su cuenta y te dejamos a cargo del club.', v_r.nombre),
            jsonb_build_object('clubId', v_r.club_id));
  end loop;

  -- 282: los clubes donde queda sola se cierran acá, con sus avisos.
  perform set_config('futfinder.borrando_cuenta', 'si', true);
  for v_r in
    select m.club_id from public.club_members m
     where m.user_id = v_uid
       and not exists (select 1 from public.club_members o
                        where o.club_id = m.club_id and o.user_id <> v_uid)
  loop
    delete from public.clubs where id = v_r.club_id;
  end loop;

  -- ── Y la cuenta ──
  insert into public.cuentas_por_limpiar (user_id) values (v_uid)
  on conflict (user_id) do nothing;

  -- El resto lo resuelven las llaves: cascada para lo personal, nulo para lo
  -- contable y lo compartido (sección 1).
  delete from auth.users where id = v_uid;
  perform set_config('futfinder.borrando_cuenta', '', true);
end;
$function$;
