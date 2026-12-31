-- =============================================================
-- 285. LOS DESAFÍOS SIEMPRE TERMINAN EN ALGO
--
--   · Una propuesta sin respuesta cierra el desafío cuando pasa su fecha, y
--     quien la envió puede retirarla antes.
--   · Un partido sin marcador se cierra sin resultado a los 7 días, con aviso
--     2 días antes. Una incomparecencia confirmada también lo cierra.
--   · Quien está en pausa en su club no impide publicar el partido.
--   · Un desafío vence siempre por el mismo camino, con su aviso.
--   · Cambiar la fecha o el formato de una publicación pide a quienes
--     respondieron que confirmen de nuevo, y una fecha pasada la vence.
--   · Los avisos del resultado llegan a quien puede confirmarlo.
--
-- Pruebas: supabase/tests/285_los_desafios_terminan_test.sql
-- =============================================================

alter table public.club_challenge_events drop constraint club_challenge_events_tipo_check;
alter table public.club_challenge_events add constraint club_challenge_events_tipo_check check (tipo = any (array[
  'aceptado','rechazado','cancelado','expirado','prorroga_abierta','prorroga_respondida','sin_acuerdo',
  'propuesta_creada','propuesta_aprobada','propuesta_rechazada','propuesta_retirada','partido_publicado',
  'partido_en_juego','esperando_resultado','cambio_propuesto','cambio_respondido','encuentro_cancelado',
  'sancion_aplicada','sancion_retirada','incomparecencia_reportada','revision_solicitada','revision_resuelta',
  'resultado_propuesto','resultado_confirmado','resultado_disputado','resultado_reabierto','aviso_de_cierre',
  'sin_resultado','cancha_reservada','mitad_pagada','reserva_confirmada','cancha_soltada']));

CREATE OR REPLACE FUNCTION public.desafio_avisar(p_challenge club_challenges, p_type text, p_title text, p_body text, p_clubs uuid[], p_excepto uuid DEFAULT NULL::uuid, p_extra jsonb DEFAULT '{}'::jsonb, p_con_hilo boolean DEFAULT true)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_data jsonb;
    v_n    integer := 0;
begin
    v_data := jsonb_build_object(
        'challengeId',   p_challenge.id,
        'clubRetadorId', p_challenge.club_retador_id,
        'clubRetadoId',  p_challenge.club_retado_id
    ) || coalesce(p_extra, '{}'::jsonb);

    if p_con_hilo then
        v_data := v_data || jsonb_build_object('threadKey', 'challenge:' || p_challenge.id::text);
    end if;

    insert into public.notifications (user_id, type, title, body, data)
    select distinct m.user_id, p_type, p_title, p_body, v_data
      from public.club_members m
     -- 285: los avisos del resultado llegan a quien puede responderlos, no
     -- sólo a los administradores.
     where (m.rol = 'admin'
            or (p_type like 'club_resultado%'
                and public.tiene_permiso_de_club(m.club_id, m.user_id, 'results')))
       and m.club_id = any (p_clubs)
       and (p_excepto is null or m.user_id <> p_excepto);

    get diagnostics v_n = row_count;
    return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.es_impedimento_personal(p_error text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
    select coalesce(p_error, '') like 'CHOQUE_HORARIO%'
        or coalesce(p_error, '') like 'SUSPENDIDO%'
        or coalesce(p_error, '') like 'TRUST_BAJO%'
        or coalesce(p_error, '') like 'Estás en pausa en este club%';
$function$;

CREATE OR REPLACE FUNCTION public.motivo_reserva_omitida(p_error text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
    select case
        when coalesce(p_error,'') like 'CHOQUE_HORARIO%'
            then 'ya tienes otro partido en ese horario'
        when coalesce(p_error,'') like 'SUSPENDIDO%'
            then 'tu cuenta está suspendida temporalmente'
        when coalesce(p_error,'') like 'TRUST_BAJO%'
            then 'tu Trust Score no alcanza para este partido'
        when coalesce(p_error,'') like 'Estás en pausa en este club%'
            then 'estás en pausa en el club'
        else 'no pudimos incluirte'
    end;
$function$;

-- Cierra un encuentro ya jugado (o que no se jugó) sin marcador.
create or replace function public._cerrar_desafio_sin_resultado(p_challenge_id uuid, p_motivo text)
returns boolean language plpgsql security definer set search_path to 'public'
as $function$
declare v_row public.club_challenges;
begin
  update public.club_challenges
     set estado = 'finalizado',
         motivo_cierre = case when p_motivo = 'incomparecencia'
                              then 'Uno de los clubes no se presentó'
                              else 'Nadie confirmó el marcador a tiempo' end
   where id = p_challenge_id and estado in ('publicado', 'en_juego', 'esperando_resultado')
  returning * into v_row;
  if not found then return false; end if;

  -- El marcador que quedó sin confirmar deja de estar por responder.
  update public.club_match_results set estado = 'rechazado'
   where challenge_id = p_challenge_id and estado = 'propuesto';

  insert into public.club_challenge_events (challenge_id, tipo, payload)
  values (p_challenge_id, 'sin_resultado', jsonb_build_object('motivo', p_motivo));

  perform public.desafio_avisar(v_row, 'club_challenge_closed', 'El desafío se cerró sin resultado',
    case when p_motivo = 'incomparecencia'
         then 'Se confirmó que uno de los clubes no se presentó. No cuenta para las estadísticas.'
         else 'Pasaron 7 días sin un marcador confirmado. No cuenta para las estadísticas.' end
      || ' Pueden volver a desafiarse cuando quieran.',
    array[v_row.club_retador_id, v_row.club_retado_id]);
  return true;
end;
$function$;
revoke all on function public._cerrar_desafio_sin_resultado(uuid, text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.procesar_vencimiento_desafio(p_challenge_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_row      public.club_challenges;
    v_reglas   jsonb := public.desafio_reglas();
    v_dias     integer := (v_reglas ->> 'expiracion_pendiente_dias')::int;
    v_negoc    integer := (v_reglas ->> 'negociacion_horas')::int;
    v_prorroga integer := (v_reglas ->> 'prorroga_horas')::int;
    v_sies     integer;
    v_inicio   timestamptz;
    v_duracion integer;
    v_aviso    timestamptz;
begin
    select * into v_row
      from public.club_challenges
     where id = p_challenge_id
     for update;

    if not found then
        return null;
    end if;

    -- ── pendiente sin respuesta → expirado ──────────────────────
    if v_row.estado = 'pendiente' then
        if v_row.created_at > now() - make_interval(days => v_dias) then
            return null;
        end if;

        update public.club_challenges
           set estado        = 'expirado',
               motivo_cierre = 'Nadie respondió el desafío en ' || v_dias || ' días'
         where id = v_row.id
           and estado = 'pendiente'
        returning * into v_row;

        if not found then
            return null;
        end if;

        insert into public.club_challenge_events (challenge_id, tipo, payload)
        values (v_row.id, 'expirado', jsonb_build_object('dias', v_dias));

        -- Solo al club retador: el retado nunca respondió, y avisarle de
        -- algo que decidió ignorar es ruido.
        perform public.desafio_avisar(
            v_row,
            'club_challenge_closed',
            '⌛ Tu desafío expiró',
            'Pasaron ' || v_dias || ' días sin respuesta del club rival. Puedes volver a desafiarlo cuando quieras.',
            array[v_row.club_retador_id],
            null,
            '{}'::jsonb,
            false          -- no hay hilo: el desafío nunca se aceptó
        );

        return 'expirado';
    end if;

    -- ── negociación: prórroga y cierre ──────────────────────────
    if v_row.estado = 'negociacion' then

        -- (a) La prórroga venció. Con los dos «Sí» la negociación sigue;
        --     en cualquier otro caso el desafío se cierra sin acuerdo.
        if v_row.prorroga_abierta_at is not null
           and v_row.prorroga_vence_at is not null
           and v_row.prorroga_vence_at <= now() then

            select count(distinct club_id) into v_sies
              from public.club_challenge_extension_replies
             where challenge_id = v_row.id
               and respuesta;

            if v_sies >= 2 then
                update public.club_challenges
                   set prorroga_abierta_at  = null,
                       prorroga_vence_at    = null,
                       negociacion_vence_at = now() + make_interval(hours => v_negoc)
                 where id = v_row.id
                   and estado = 'negociacion'
                   and prorroga_abierta_at is not null
                returning * into v_row;

                if not found then
                    return null;
                end if;

                delete from public.club_challenge_extension_replies
                 where challenge_id = v_row.id;

                insert into public.club_challenge_events (challenge_id, tipo, payload)
                values (
                    v_row.id,
                    'prorroga_respondida',
                    jsonb_build_object(
                        'reabierta', true,
                        'vence_at', v_row.negociacion_vence_at
                    )
                );

                return 'negociacion';
            end if;

            update public.club_challenges
               set estado        = 'sin_acuerdo',
                   motivo_cierre = 'La prórroga venció sin que los dos clubes confirmaran el partido'
             where id = v_row.id
               and estado = 'negociacion'
               and prorroga_abierta_at is not null
            returning * into v_row;

            if not found then
                return null;
            end if;

            insert into public.club_challenge_events (challenge_id, tipo, payload)
            values (v_row.id, 'sin_acuerdo', jsonb_build_object('motivo', 'prorroga_vencida'));

            perform public.desafio_avisar(
                v_row,
                'club_challenge_closed',
                '🚫 Desafío cerrado sin acuerdo',
                'Venció la prórroga y no hubo propuesta oficial. La conversación queda como historial.',
                array[v_row.club_retador_id, v_row.club_retado_id]
            );

            return 'sin_acuerdo';
        end if;

        -- (b) Se acabaron las 72 h y todavía no hay prórroga: se abre
        --     una de 24 h y se le pregunta a los dos clubes.
        if v_row.prorroga_abierta_at is null
           and v_row.negociacion_vence_at is not null
           and v_row.negociacion_vence_at <= now() then

            update public.club_challenges
               set prorroga_abierta_at = now(),
                   prorroga_vence_at   = now() + make_interval(hours => v_prorroga)
             where id = v_row.id
               and estado = 'negociacion'
               and prorroga_abierta_at is null
            returning * into v_row;

            if not found then
                return null;
            end if;

            insert into public.club_challenge_events (challenge_id, tipo, payload)
            values (
                v_row.id,
                'prorroga_abierta',
                jsonb_build_object(
                    'horas', v_prorroga,
                    'vence_at', v_row.prorroga_vence_at
                )
            );

            perform public.desafio_avisar(
                v_row,
                'club_challenge_extension',
                '⏳ ¿Este partido se disputará?',
                'Se acabaron las ' || v_negoc || ' horas de negociación. Tienen ' || v_prorroga
                    || ' horas más: basta con que responda un administrador de cada club.',
                array[v_row.club_retador_id, v_row.club_retado_id]
            );

            return 'negociacion';
        end if;

        return null;
    end if;

    -- ── partido publicado: inicio y fin ─────────────────────────
    -- Manda el PARTIDO: «Pedir un cambio» mueve `matches.hora` y deja la
    -- propuesta como quedó firmada. La propuesta sólo responde si todavía
    -- no hay partido enlazado.
    if v_row.estado in ('publicado', 'en_juego') then
        if v_row.match_id is not null then
            select m.hora, m.duracion_min
              into v_inicio, v_duracion
              from public.matches m
             where m.id = v_row.match_id;
        end if;

        if v_inicio is null then
            select p.fecha, p.duracion_min
              into v_inicio, v_duracion
              from public.club_challenge_proposals p
             where p.challenge_id = v_row.id
               and p.estado = 'aprobada'
             order by p.respondida_at desc nulls last
             limit 1;
        end if;

        if v_inicio is null then
            return null;
        end if;

        v_duracion := coalesce(v_duracion, 90);

        if v_row.estado = 'publicado' and v_inicio <= now() then
            update public.club_challenges
               set estado = 'en_juego'
             where id = v_row.id
               and estado = 'publicado'
            returning * into v_row;

            if not found then
                return null;
            end if;

            insert into public.club_challenge_events (challenge_id, tipo, payload)
            values (v_row.id, 'partido_en_juego', jsonb_build_object('inicio', v_inicio));

            return 'en_juego';
        end if;

        if v_row.estado = 'en_juego'
           and v_inicio + make_interval(mins => v_duracion) <= now() then

            update public.club_challenges
               set estado = 'esperando_resultado'
             where id = v_row.id
               and estado = 'en_juego'
            returning * into v_row;

            if not found then
                return null;
            end if;

            insert into public.club_challenge_events (challenge_id, tipo, payload)
            values (
                v_row.id,
                'esperando_resultado',
                jsonb_build_object('inicio', v_inicio, 'duracion_min', v_duracion)
            );

            -- Mismo tipo que «hay un resultado por confirmar», sin `resultId`:
            -- así ya tiene preferencia, push y destino.
            perform public.desafio_avisar(
                v_row,
                'club_resultado_propuesto',
                '🏁 ¿Cómo salió el partido?',
                'Terminó el partido entre los dos clubes. Registra el marcador para que quede en el historial.',
                array[v_row.club_retador_id, v_row.club_retado_id],
                null,
                jsonb_build_object('matchId', v_row.match_id)
            );

            return 'esperando_resultado';
        end if;

        return null;
    end if;

    -- ── 285: propuesta sin respuesta y con la fecha pasada ──────
    if v_row.estado = 'esperando_aprobacion' then
        if not exists (select 1 from public.club_challenge_proposals
                        where challenge_id = v_row.id and estado = 'pendiente' and fecha <= now()) then
            return null;
        end if;
        update public.club_challenge_proposals set estado = 'caducada'
         where challenge_id = v_row.id and estado = 'pendiente';
        update public.club_challenges
           set estado = 'sin_acuerdo',
               motivo_cierre = 'Pasó la fecha de la propuesta sin respuesta'
         where id = v_row.id and estado = 'esperando_aprobacion'
        returning * into v_row;
        insert into public.club_challenge_events (challenge_id, tipo, payload)
        values (v_row.id, 'sin_acuerdo', jsonb_build_object('motivo', 'propuesta_vencida'));
        perform public.desafio_avisar(v_row, 'club_challenge_closed', '🚫 Desafío cerrado sin acuerdo',
            'Pasó la fecha de la propuesta oficial y nadie la respondió. Pueden volver a desafiarse cuando quieran.',
            array[v_row.club_retador_id, v_row.club_retado_id]);
        return 'sin_acuerdo';
    end if;

    -- ── 285: partido jugado y sin marcador confirmado ───────────
    if v_row.estado = 'esperando_resultado' then
        select m.hora + make_interval(mins => coalesce(m.duracion_min, 90)) into v_inicio
          from public.matches m where m.id = v_row.match_id;
        -- El plazo corre desde el último momento en que se pudo registrar:
        -- el fin del partido, o cuando la moderación lo devolvió.
        select greatest(v_inicio, max(e.created_at)) into v_inicio
          from public.club_challenge_events e
         where e.challenge_id = v_row.id
           and e.tipo in ('esperando_resultado', 'resultado_reabierto', 'revision_resuelta');
        v_inicio := coalesce(v_inicio, v_row.created_at);
        if v_inicio + interval '5 days' > now() then return null; end if;

        select max(e.created_at) into v_aviso
          from public.club_challenge_events e
         where e.challenge_id = v_row.id and e.tipo = 'aviso_de_cierre' and e.created_at > v_inicio;
        if v_aviso is null then
            insert into public.club_challenge_events (challenge_id, tipo, payload)
            values (v_row.id, 'aviso_de_cierre', jsonb_build_object('dias', 2));
            perform public.desafio_avisar(v_row, 'club_resultado_propuesto',
                'Quedan 2 días para el resultado',
                'Registren o confirmen el marcador. Si no, el desafío se cierra sin resultado y no suma a las estadísticas.',
                array[v_row.club_retador_id, v_row.club_retado_id], null,
                jsonb_build_object('matchId', v_row.match_id));
            return 'esperando_resultado';
        end if;

        -- Nadie se queda sin tiempo para responder: 2 días desde el aviso y
        -- también desde el último marcador propuesto.
        if v_inicio + interval '7 days' > now() or v_aviso + interval '2 days' > now()
           or exists (select 1 from public.club_match_results r
                       where r.challenge_id = v_row.id and r.estado = 'propuesto'
                         and r.created_at + interval '2 days' > now()) then
            return null;
        end if;
        if public._cerrar_desafio_sin_resultado(v_row.id, 'plazo') then return 'finalizado'; end if;
        return null;
    end if;

    return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.procesar_vencimientos_desafios()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_id     uuid;
    v_estado text;
    v_n      integer := 0;
    v_dias   integer := (public.desafio_reglas() ->> 'expiracion_pendiente_dias')::int;
begin
    -- 285: el tablero abierto también vence por reloj.
    perform public.expirar_desafios_abiertos();

    for v_id in
        select id
          from public.club_challenges
         where (estado = 'pendiente'
                and created_at <= now() - make_interval(days => v_dias))
            or (estado = 'negociacion'
                and (
                     (prorroga_abierta_at is null and negociacion_vence_at <= now())
                  or (prorroga_abierta_at is not null and prorroga_vence_at <= now())
                ))
            or estado in ('publicado', 'en_juego', 'esperando_aprobacion', 'esperando_resultado')
         order by created_at
    loop
        begin
            v_estado := public.procesar_vencimiento_desafio(v_id);
            if v_estado is not null then
                v_n := v_n + 1;
            end if;
        exception when others then
            raise notice '[procesar_vencimientos_desafios] % : %', v_id, sqlerrm;
        end;
    end loop;

    return v_n;
end;
$function$;

create or replace function public.expire_old_challenges()
returns void language plpgsql security definer set search_path to 'public'
as $function$
declare v_id uuid;
begin
    -- 285: el mismo camino que la tarea programada, con su evento y su aviso.
    for v_id in
        select id from public.club_challenges
         where estado = 'pendiente' and created_at < now() - interval '7 days'
         order by created_at limit 50
    loop
        perform public.procesar_vencimiento_desafio(v_id);
    end loop;
end;
$function$;

-- Retirar la propuesta propia mientras el rival no responde.
create or replace function public.retirar_propuesta(p_proposal_id uuid)
returns public.club_challenge_proposals language plpgsql security definer set search_path to 'public'
as $function$
declare
    v_me uuid := auth.uid(); v_prop public.club_challenge_proposals; v_row public.club_challenges; v_nombre text;
begin
    if v_me is null then raise exception 'No autenticado' using errcode = '42501'; end if;
    select * into v_prop from public.club_challenge_proposals where id = p_proposal_id;
    if not found or not exists (select 1 from public.club_members
                                 where club_id = v_prop.club_proponente_id and user_id = v_me and rol = 'admin') then
        raise exception 'Sólo un administrador del club que envió la propuesta puede retirarla' using errcode = '42501';
    end if;
    select * into v_row from public.club_challenges where id = v_prop.challenge_id for update;
    select * into v_prop from public.club_challenge_proposals where id = p_proposal_id for update;
    if v_prop.estado <> 'pendiente' or v_row.estado <> 'esperando_aprobacion' then
        raise exception 'Esta propuesta ya fue respondida' using errcode = 'check_violation';
    end if;

    update public.club_challenge_proposals set estado = 'caducada' where id = v_prop.id returning * into v_prop;
    update public.club_challenges set estado = 'negociacion' where id = v_row.id returning * into v_row;

    select nombre into v_nombre from public.clubs where id = v_prop.club_proponente_id;
    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_row.id, 'propuesta_retirada', v_me, v_prop.club_proponente_id, jsonb_build_object('proposal_id', v_prop.id));
    perform public.desafio_avisar(v_row, 'club_challenge_proposal_rejected',
        '↩️ ' || coalesce(v_nombre, 'El club rival') || ' retiró su propuesta',
        'El desafío vuelve a la negociación. Pueden acordar otra propuesta.',
        array[v_row.club_retador_id, v_row.club_retado_id], v_me,
        jsonb_build_object('proposalId', v_prop.id));
    return v_prop;
end;
$function$;
revoke all on function public.retirar_propuesta(uuid) from public, anon;
grant execute on function public.retirar_propuesta(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.resolver_revision_sancion(p_review_id uuid, p_decision text, p_nota text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_rev      public.club_sanction_reviews;
    v_row      public.club_challenges;
    v_dec      text;
    v_nota     text;
    v_nombre   text;
    v_estado   text;
    v_admin    record;
    v_retirada boolean := false;
begin
    v_dec := lower(btrim(coalesce(p_decision, '')));
    if v_dec not in ('retirar', 'mantener') then
        return json_build_object('ok', false,
            'reason', 'La decisión tiene que ser «retirar» o «mantener»');
    end if;

    v_nota := nullif(btrim(coalesce(p_nota, '')), '');
    if length(coalesce(v_nota, '')) > 1000 then
        return json_build_object('ok', false, 'reason', 'La nota no puede pasar de 1000 caracteres');
    end if;

    select * into v_rev from public.club_sanction_reviews where id = p_review_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'Esa revisión no existe');
    end if;
    if v_rev.estado = 'resuelta' then
        return json_build_object('ok', true, 'already', true,
            'reviewId', v_rev.id, 'decision', v_rev.decision);
    end if;

    -- 283: quien es parte no decide, si hay otra persona del equipo que pueda.
    if exists (select 1 from public.club_members m
                join public.club_challenges c on m.club_id in (c.club_retador_id, c.club_retado_id)
               where c.id = v_rev.challenge_id and m.user_id = auth.uid())
       and exists (select 1 from public.moderadores o
                    where o.user_id <> auth.uid()
                      and not exists (
                        select 1 from public.club_members m
                          join public.club_challenges c on m.club_id in (c.club_retador_id, c.club_retado_id)
                         where c.id = v_rev.challenge_id and m.user_id = o.user_id)) then
        return json_build_object('ok', false,
            'reason', 'Esta revisión es de un desafío de tu club: la tiene que resolver otra persona del equipo');
    end if;

    if v_dec = 'retirar' and v_rev.sancion_id is null then
        return json_build_object('ok', false,
            'reason', 'Esta revisión es de una cancelación y no tiene ninguna sanción que retirar');
    end if;

    select * into v_row from public.club_challenges where id = v_rev.challenge_id for update;

    if v_dec = 'retirar' then
        update public.club_sanctions
           set estado = 'retirada'
         where id = v_rev.sancion_id
           and estado in ('vigente', 'provisional');
        v_retirada := true;
    else
        -- Mantener confirma la provisional. Una que ya era 'vigente' o
        -- que se cumplió no se toca.
        update public.club_sanctions
           set estado = 'vigente'
         where id = v_rev.sancion_id
           and estado = 'provisional';
    end if;

    -- ── el desafío se descongela ────────────────────────────────
    -- En las DOS decisiones, porque lo que congela es la revisión en
    -- curso y no la sanción: mantenerla deja al club sin poder abrir
    -- desafíos NUEVOS durante 14 días, que es el castigo, pero no tiene
    -- por qué dejar este encuentro atrapado para siempre.
    --
    -- Y sólo cuando no queda ninguna otra pendiente: si los dos clubes
    -- se acusaron y pidieron revisión, el encuentro sigue congelado
    -- hasta que se resuelvan las dos. `v_rev` ya está marcada como
    -- resuelta más abajo, así que acá se excluye a mano.
    if not exists (
        select 1 from public.club_sanction_reviews r
         where r.challenge_id = v_rev.challenge_id
           and r.estado = 'pendiente'
           and r.id <> v_rev.id
    ) then
        -- Vuelve EXACTAMENTE a donde estaba. Si no hay estado guardado no
        -- se inventa ninguno: se deja como está y la respuesta lo dice
        -- con `estadoRestaurado` en null.
        --
        -- El `exception` no es decorativo: `club_challenges_unique_activo`
        -- es único sobre el par de clubes para los estados activos, así
        -- que devolver este desafío a `publicado` chocaría si esos dos
        -- clubes hubieran abierto otro encuentro entretanto. Hoy no puede
        -- pasar —un club sancionado no crea ni acepta desafíos—, pero si
        -- pasara, lo que NO puede es tumbar la resolución de la revisión,
        -- que es lo que de verdad se pidió.
        begin
            update public.club_challenges
               set estado                = estado_previo_sancion,
                   estado_previo_sancion = null
             where id = v_rev.challenge_id
               and estado = 'bloqueado_sancion'
               and estado_previo_sancion is not null
            returning estado into v_estado;
        exception when unique_violation then
            v_estado := null;
        end;
    end if;

    update public.club_sanction_reviews
       set estado       = 'resuelta',
           decision     = case when v_dec = 'retirar' then 'retirada' else 'mantenida' end,
           nota         = v_nota,
           resuelta_por = auth.uid(),
           resuelta_at  = now()
     where id = v_rev.id
       and estado = 'pendiente'
    returning * into v_rev;
    if not found then
        return json_build_object('ok', true, 'already', true, 'reviewId', p_review_id);
    end if;

    select nombre into v_nombre from public.clubs where id = v_rev.club_id;

    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_rev.challenge_id, 'revision_resuelta', auth.uid(), v_rev.club_id,
        jsonb_build_object(
            'review_id',         v_rev.id,
            'club_id',           v_rev.club_id,
            'club_nombre',       coalesce(v_nombre, 'Un club'),
            'tipo',              v_rev.tipo,
            'sancion_id',        v_rev.sancion_id,
            'decision',          v_rev.decision,
            'nota',              v_nota,
            'estado_restaurado', v_estado));

    -- Sólo al club que la pidió: es la respuesta a su reclamo.
    for v_admin in
        select cm.user_id from public.club_members cm
         where cm.club_id = v_rev.club_id and cm.rol = 'admin'
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_admin.user_id,
            'club_revision_resuelta',
            case when v_retirada then 'Se retiró la sanción de tu club'
                 else 'La revisión mantuvo la medida' end,
            case when v_retirada
                 then 'Revisamos lo que nos contaste y la sanción quedó sin efecto. Tu club vuelve a poder crear y aceptar desafíos.'
                 when v_rev.sancion_id is null then 'Revisamos lo que nos contaste. La cancelación queda como está.'
                 else 'Revisamos lo que nos contaste y la medida se mantiene.' end
            || coalesce(' ' || v_nota, ''),
            jsonb_build_object(
                'reviewId',    v_rev.id,
                'sancionId',   v_rev.sancion_id,
                'clubId',      v_rev.club_id,
                'challengeId', v_rev.challenge_id,
                'decision',    v_rev.decision,
                'threadKey',   'challenge:' || v_rev.challenge_id::text));
    end loop;

    -- 285: confirmada la incomparecencia, el encuentro no tiene marcador que
    -- esperar. Si queda otra revisión pendiente, sigue congelado.
    if v_dec = 'mantener' and exists (
         select 1 from public.club_sanctions s
          where s.id = v_rev.sancion_id and s.tipo = 'incomparecencia' and s.estado = 'vigente') then
        perform public._cerrar_desafio_sin_resultado(v_rev.challenge_id, 'incomparecencia');
    end if;

    return json_build_object(
        'ok',               true,
        'reviewId',         v_rev.id,
        'decision',         v_rev.decision,
        'sancionId',        v_rev.sancion_id,
        'clubId',           v_rev.club_id,
        'estadoRestaurado', v_estado);
end;
$function$;

-- ── Tablero abierto ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.expirar_desafios_abiertos()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    update public.club_open_challenges
       set estado = 'expirado'
     where estado = 'abierto'
       and (fecha_propuesta < now() or created_at < now() - make_interval(
           days => (public.desafio_reglas() ->> 'expiracion_pendiente_dias')::int
       ));
$function$;

CREATE OR REPLACE FUNCTION public.aceptar_respuesta_desafio_abierto(p_response_id uuid)
 RETURNS club_challenges
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me       uuid := auth.uid();
    v_resp     public.club_open_challenge_responses%rowtype;
    v_open     public.club_open_challenges%rowtype;
    v_challenge public.club_challenges;
begin
    if v_me is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select * into v_resp
      from public.club_open_challenge_responses
     where id = p_response_id
     for update;
    if not found then
        raise exception 'Esta respuesta ya no existe' using errcode = 'no_data_found';
    end if;

    select * into v_open
      from public.club_open_challenges
     where id = v_resp.open_challenge_id
     for update;
    if not found then
        raise exception 'Esta publicación ya no existe' using errcode = 'no_data_found';
    end if;

    if v_resp.estado = 'aceptada' and v_open.resultante_challenge_id is not null then
        select * into v_challenge
          from public.club_challenges
         where id = v_open.resultante_challenge_id;
        return v_challenge;
    end if;

    if v_open.estado <> 'abierto' then
        raise exception 'Esta publicación ya no está abierta'
            using errcode = 'check_violation';
    end if;
    -- 285: una fecha que ya pasó no abre una negociación.
    if v_open.fecha_propuesta < now() then
        raise exception 'La fecha de esta publicación ya pasó. Publica otra con una fecha nueva'
            using errcode = 'check_violation';
    end if;
    if v_resp.estado <> 'pendiente' then
        raise exception 'Esta respuesta ya no está pendiente'
            using errcode = 'check_violation';
    end if;

    if not public.tiene_permiso_de_club(v_open.club_id, v_me, 'answerChallenge') then
        raise exception 'No tienes permiso para elegir una respuesta de esta publicación'
            using errcode = '42501';
    end if;

    perform set_config('futfinder.desafio_del_tablero', 'si', true);
    insert into public.club_challenges (
        club_retador_id, club_retado_id, creado_por,
        fecha_propuesta, zona, mensaje, modalidad
    ) values (
        v_resp.club_id, v_open.club_id, v_resp.creado_por,
        v_open.fecha_propuesta, v_open.zona,
        coalesce(v_resp.mensaje, v_open.mensaje),
        v_open.modalidad
    )
    returning * into v_challenge;
    perform set_config('futfinder.desafio_del_tablero', '', true);

    select * into v_challenge from public.aceptar_desafio(v_challenge.id);

    update public.club_open_challenges
       set estado = 'cerrado', resultante_challenge_id = v_challenge.id
     where id = v_open.id;

    update public.club_open_challenge_responses
       set estado = 'aceptada'
     where id = v_resp.id;

    update public.club_open_challenge_responses
       set estado = 'rechazada'
     where open_challenge_id = v_open.id
       and id <> v_resp.id
       and estado = 'pendiente';

    return v_challenge;
end;
$function$;

-- Cambió lo que se respondió: cada club confirma de nuevo.
create or replace function public.tg_publicacion_cambiada_se_reconfirma()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare v_club uuid; v_nombre text;
begin
    select nombre into v_nombre from public.clubs where id = new.club_id;
    for v_club in
        update public.club_open_challenge_responses set estado = 'retirada'
         where open_challenge_id = new.id and estado = 'pendiente'
        returning club_id
    loop
        insert into public.notifications (user_id, type, title, body, data)
        select m.user_id, 'club_challenge_closed',
               coalesce(v_nombre, 'Un club') || ' cambió el partido que respondiste',
               'Ahora es ' || replace(new.modalidad, 'futbol', 'fútbol ') || ' el '
                 || to_char(new.fecha_propuesta at time zone 'America/Santiago', 'DD/MM "a las" HH24:MI')
                 || '. Si todavía les sirve, vuelve a responder.',
               jsonb_build_object('clubRetadorId', v_club, 'openChallengeId', new.id)
          from public.club_members m
         where m.club_id = v_club and public.tiene_permiso_de_club(v_club, m.user_id, 'answerChallenge');
    end loop;
    return null;
end;
$function$;
revoke all on function public.tg_publicacion_cambiada_se_reconfirma() from public, anon, authenticated;
drop trigger if exists trg_publicacion_cambiada_se_reconfirma on public.club_open_challenges;
create trigger trg_publicacion_cambiada_se_reconfirma after update of fecha_propuesta, modalidad on public.club_open_challenges
  for each row when (new.estado = 'abierto' and (new.fecha_propuesta is distinct from old.fecha_propuesta or new.modalidad is distinct from old.modalidad))
  execute function public.tg_publicacion_cambiada_se_reconfirma();
