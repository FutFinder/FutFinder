-- =============================================================
-- FutFinder — migración 240: el desafío sigue al partido.
--
-- Tres fallos encontrados jugando un desafío entero con dos clubes:
--   1. Al aceptar un cambio de hora se movía el partido, pero el ciclo
--      (empezó / terminó) seguía la hora de la propuesta: el desafío
--      pasaba a «en juego» y pedía el marcador antes de jugarse.
--   2. Al terminar nadie recibía aviso de que faltaba el marcador.
--   3. «X desafió a tu club» no decía cuándo ni dónde, y «Quedan 7
--      cupos» salía aunque quien publicó ya hubiera ocupado uno.
--   4. Elegir un rival del tablero abierto avisaba «X desafió a tu club,
--      un administrador puede aceptar o rechazar» de un reto que en ese
--      mismo paso quedaba aceptado, y perdía la modalidad publicada.
--   5. Reconsiderar una respuesta rechazada le avisaba al propio club que
--      la reconsideró. Sólo es noticia si volvió quien la había retirado.
--
-- Cuerpos tomados de lo desplegado. `create or replace` conserva los
-- permisos de cada función.
-- =============================================================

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

    return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_club_challenge_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_retador text;
    v_member record;
    v_local timestamp := new.fecha_propuesta at time zone 'America/Santiago';
    v_detalle text := '';
begin
    -- Nace del tablero abierto y se acepta en la misma transacción: no hay
    -- nada que responder (`aceptar_respuesta_desafio_abierto`).
    if coalesce(current_setting('futfinder.desafio_del_tablero', true), '') = 'si' then
        return new;
    end if;

    select nombre into v_retador from public.clubs where id = new.club_retador_id;

    if v_local is not null then
        v_detalle := 'Propone el '
            || (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from v_local)::int]
            || ' ' || extract(day from v_local)::int || ' de '
            || (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from v_local)::int]
            || ' a las ' || to_char(v_local, 'HH24:MI')
            || case when btrim(coalesce(new.zona, '')) <> '' then ' en ' || btrim(new.zona) else '' end
            || '. ';
    end if;

    for v_member in
        select user_id from public.club_members where club_id = new.club_retado_id
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_member.user_id,
            'club_challenge',
            '⚔️ ' || coalesce(v_retador, 'Un club') || ' desafió a tu club',
            v_detalle || 'Un administrador puede aceptar o rechazar el reto.',
            jsonb_build_object(
                'challengeId', new.id,
                'clubRetadorId', new.club_retador_id,
                'clubRetadoId', new.club_retado_id
            )
        );
    end loop;

    return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.aprobar_propuesta(p_proposal_id uuid, p_me_inscribo boolean DEFAULT false)
 RETURNS matches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me       uuid := auth.uid();
    v_prop     public.club_challenge_proposals;
    v_row      public.club_challenges;
    v_match    public.matches;
    v_club     uuid;
    v_en_prop  boolean;
    v_local    text;
    v_visita   text;
    v_aprob    text;
    v_inscritos integer := 0;
    v_prop_sigue boolean;
    v_prop_inscrito boolean := false;
    v_aprob_inscrito boolean := false;
    v_prop_motivo text;
    v_aprob_motivo text;
begin
    if v_me is null then
        raise exception 'No autenticado' using errcode = '42501';
    end if;

    select * into v_prop from public.club_challenge_proposals where id = p_proposal_id;
    if not found then
        raise exception 'Esta propuesta ya no existe' using errcode = 'no_data_found';
    end if;

    select * into v_row from public.club_challenges where id = v_prop.challenge_id for update;
    if not found then
        raise exception 'Este desafío ya no existe' using errcode = 'no_data_found';
    end if;

    select * into v_prop from public.club_challenge_proposals where id = p_proposal_id for update;

    select m.club_id into v_club
      from public.club_members m
     where m.user_id = v_me and m.rol = 'admin'
       and m.club_id in (v_row.club_retador_id, v_row.club_retado_id)
       and m.club_id <> v_prop.club_proponente_id
     limit 1;
    if v_club is null then
        raise exception 'Solo un administrador del club contrario puede aprobar la propuesta'
            using errcode = '42501';
    end if;

    select exists (select 1 from public.club_members m
        where m.user_id = v_me and m.club_id = v_prop.club_proponente_id) into v_en_prop;
    if v_en_prop then
        raise exception 'No puedes aprobar una propuesta de un club al que perteneces'
            using errcode = '42501';
    end if;

    if v_prop.estado = 'aprobada' then
        select * into v_match from public.matches where challenge_proposal_id = v_prop.id;
        if found then return v_match; end if;
        raise exception 'Esta propuesta figura aprobada pero su partido no existe'
            using errcode = 'internal_error';
    end if;
    if v_prop.estado <> 'pendiente' then
        raise exception 'Esta propuesta ya fue respondida' using errcode = 'check_violation';
    end if;
    if v_row.estado <> 'esperando_aprobacion' then
        raise exception 'Este desafío no está esperando aprobación' using errcode = 'check_violation';
    end if;
    if public.club_esta_sancionado(v_row.club_retador_id)
       or public.club_esta_sancionado(v_row.club_retado_id) then
        raise exception 'Uno de los dos clubes está sancionado y no puede publicar partidos'
            using errcode = 'check_violation';
    end if;
    if v_prop.fecha <= now() then
        raise exception 'La fecha de la propuesta ya pasó. Pidan cambios y propongan otra'
            using errcode = 'check_violation';
    end if;
    if v_prop.latitud is null or v_prop.longitud is null then
        raise exception 'La propuesta no tiene la cancha ubicada en el mapa. Pidan cambios y vuelvan a proponerla'
            using errcode = 'check_violation';
    end if;
    if v_prop.latitud < -90 or v_prop.latitud > 90
       or v_prop.longitud < -180 or v_prop.longitud > 180 then
        raise exception 'La ubicación de la propuesta no es un punto válido del mapa. Pidan cambios y vuelvan a proponerla'
            using errcode = 'check_violation';
    end if;

    update public.club_challenge_proposals
       set estado = 'aprobada', respondida_por = v_me, respondida_at = now()
     where id = v_prop.id and estado = 'pendiente'
    returning * into v_prop;
    if not found then
        raise exception 'Esta propuesta ya fue respondida' using errcode = 'check_violation';
    end if;

    update public.club_challenge_proposals set estado = 'caducada'
     where challenge_id = v_row.id and id <> v_prop.id and estado = 'pendiente';

    select nombre into v_local  from public.clubs where id = v_row.club_retador_id;
    select nombre into v_visita from public.clubs where id = v_row.club_retado_id;
    v_aprob := case v_prop.metodo_inscripcion
                   when 'seleccion_admin' then 'manual' else 'inmediata' end;

    insert into public.matches (
        id_organizador, titulo, region, comuna, cancha_nombre,
        latitud, longitud, ubicacion_aproximada, hora, duracion_min,
        cupos_totales, cupos_disponibles, cupos_por_club,
        precio_cuota, modalidad, descripcion, aprobacion, metodo_inscripcion,
        club_local_id, club_visitante_id, challenge_id, challenge_proposal_id, nivel
    )
    values (
        v_me, coalesce(v_local, 'Club local') || ' vs ' || coalesce(v_visita, 'Club visitante'),
        v_prop.region, v_prop.comuna, v_prop.cancha_nombre,
        public.aproximar_grado(v_prop.latitud::numeric(10,7)),
        public.aproximar_grado(v_prop.longitud::numeric(10,7)), true,
        v_prop.fecha, v_prop.duracion_min,
        v_prop.cupos_por_club * 2, v_prop.cupos_por_club * 2, v_prop.cupos_por_club,
        v_prop.cuota_por_persona, v_prop.modalidad, v_prop.instrucciones,
        v_aprob, v_prop.metodo_inscripcion,
        v_row.club_retador_id, v_row.club_retado_id, v_row.id, v_prop.id,
        coalesce(v_prop.nivel, 'recreativo')
    )
    returning * into v_match;

    insert into public.club_match_locations (match_id, direccion, latitud, longitud)
    values (v_match.id, v_prop.direccion,
            v_prop.latitud::numeric(10,7), v_prop.longitud::numeric(10,7));

    -- ── LAS DOS RESERVAS VOLUNTARIAS ────────────────────────────
    -- Cada administrador consume UN cupo de SU club. Todo dentro de esta
    -- misma transacción: o se publica el partido con sus inscripciones,
    -- o no se publica nada.

    -- El proponente, si lo pidió Y SIGUE en su club. Pudo haberse salido
    -- entre proponer y que le aprobaran, y entonces no le corresponde.
    -- `tg_enforce_join_rules` valida en cada insert de `attendees` tres
    -- cosas que son DE LA PERSONA: choque de horario, suspensión y
    -- Trust Score. Si una de ésas tumbara la transacción, un
    -- administrador con otro partido a la misma hora impediría publicar
    -- el encuentro entero. El partido manda: se omite SU reserva, se
    -- publica igual y queda anotado por qué.
    --
    -- CUALQUIER OTRO ERROR SE RELANZA. Un fallo de integridad o de
    -- permisos no es un impedimento personal, y taparlo aquí lo
    -- convertiría en un partido publicado a medias que nadie notaría.
    -- `public.es_impedimento_personal()` es la única lista de lo que se
    -- perdona.
    if v_prop.proponente_juega and v_prop.creada_por is not null then
        select exists (select 1 from public.club_members cm
            where cm.user_id = v_prop.creada_por
              and cm.club_id = v_prop.club_proponente_id) into v_prop_sigue;

        if v_prop_sigue then
            begin
                insert into public.attendees (id_partido, id_jugador, estado, club_id, origen)
                values (v_match.id, v_prop.creada_por, 'inscrito',
                        v_prop.club_proponente_id, 'reserva_proponente');
                v_inscritos := v_inscritos + 1;
                v_prop_inscrito := true;
            exception when others then
                if not public.es_impedimento_personal(sqlerrm) then
                    raise;   -- integridad o permisos: aborta todo
                end if;
                v_prop_motivo := public.motivo_reserva_omitida(sqlerrm);
            end;
        else
            v_prop_motivo := 'ya no pertenece al club que propuso';
        end if;
    end if;

    -- Quien aprueba, si lo pidió. Su pertenencia al club ya quedó
    -- comprobada arriba: `v_club` sale de `club_members` en vivo.
    if coalesce(p_me_inscribo, false) then
        begin
            insert into public.attendees (id_partido, id_jugador, estado, club_id, origen)
            values (v_match.id, v_me, 'inscrito', v_club, 'reserva_aprobador');
            v_inscritos := v_inscritos + 1;
            v_aprob_inscrito := true;
        exception when others then
            if not public.es_impedimento_personal(sqlerrm) then
                raise;   -- integridad o permisos: aborta todo
            end if;
            v_aprob_motivo := public.motivo_reserva_omitida(sqlerrm);
        end;
    end if;

    if v_inscritos > 0 then
        update public.matches
           set cupos_disponibles = greatest(cupos_disponibles - v_inscritos, 0)
         where id = v_match.id
        returning * into v_match;
    end if;

    update public.club_challenges
       set estado = 'publicado', match_id = v_match.id
     where id = v_row.id and estado = 'esperando_aprobacion'
    returning * into v_row;
    if not found then
        raise exception 'Este desafío no está esperando aprobación' using errcode = 'check_violation';
    end if;

    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_row.id, 'partido_publicado', v_me, v_club,
        jsonb_build_object('proposal_id', v_prop.id, 'match_id', v_match.id,
            'fecha', v_match.hora, 'cancha_nombre', v_match.cancha_nombre,
            'comuna', v_match.comuna, 'cupos_por_club', v_match.cupos_por_club,
            -- Auditable: quién se autorizó a sí mismo, si se aplicó y,
            -- si no, por qué.
            'proponente_juega', v_prop.proponente_juega,
            'proponente_inscrito', v_prop_inscrito,
            'proponente_motivo', v_prop_motivo,
            'aprobador_juega', coalesce(p_me_inscribo, false),
            'aprobador_inscrito', v_aprob_inscrito,
            'aprobador_motivo', v_aprob_motivo));

    -- Aviso a quien pidió cupo y no lo obtuvo. Sólo a esa persona, y
    -- sólo cuando de verdad se omitió: nada de ruido para quien dijo
    -- «No» o para quien sí quedó dentro.
    if v_prop.proponente_juega and not v_prop_inscrito and v_prop.creada_por is not null then
        insert into public.notifications (user_id, type, title, body, data)
        values (v_prop.creada_por, 'club_match_reserva_omitida',
                'El partido fue publicado, pero no pudimos incluirte',
                'No pudimos incluirte porque ' || coalesce(v_prop_motivo, 'no pudimos incluirte')
                    || '. Puedes inscribirte cuando se resuelva.',
                jsonb_build_object('matchId', v_match.id, 'challengeId', v_row.id,
                                   'motivo', v_prop_motivo));
    end if;
    if coalesce(p_me_inscribo, false) and not v_aprob_inscrito then
        insert into public.notifications (user_id, type, title, body, data)
        values (v_me, 'club_match_reserva_omitida',
                'El partido fue publicado, pero no pudimos incluirte',
                'No pudimos incluirte porque ' || coalesce(v_aprob_motivo, 'no pudimos incluirte')
                    || '. Puedes inscribirte cuando se resuelva.',
                jsonb_build_object('matchId', v_match.id, 'challengeId', v_row.id,
                                   'motivo', v_aprob_motivo));
    end if;

    insert into public.notifications (user_id, type, title, body, data)
    select distinct m.user_id, 'club_match_published',
        '⚽ ' || coalesce(v_local, 'Club local') || ' vs ' || coalesce(v_visita, 'Club visitante'),
        'El partido ya está publicado. Son ' || v_match.cupos_por_club
            || ' cupos por club: entra a inscribirte.',
        jsonb_build_object('challengeId', v_row.id,
            'clubRetadorId', v_row.club_retador_id, 'clubRetadoId', v_row.club_retado_id,
            'matchId', v_match.id, 'proposalId', v_prop.id,
            'threadKey', 'challenge:' || v_row.id::text)
      from public.club_members m
     where m.club_id in (v_row.club_retador_id, v_row.club_retado_id);

    return v_match;
end;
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

CREATE OR REPLACE FUNCTION public.notify_open_challenge_response()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_open        public.club_open_challenges%rowtype;
    v_publica     text;
    v_responde    text;
    v_destino     record;
begin
    if new.estado <> 'pendiente' then
        return new;
    end if;
    if tg_op = 'UPDATE' and old.estado <> 'retirada' then
        return new;
    end if;

    select * into v_open from public.club_open_challenges where id = new.open_challenge_id;
    if not found or v_open.estado <> 'abierto' then
        return new;
    end if;

    select nombre into v_publica from public.clubs where id = v_open.club_id;
    select nombre into v_responde from public.clubs where id = new.club_id;

    for v_destino in
        select m.user_id
          from public.club_members m
         where m.club_id = v_open.club_id
           and public.tiene_permiso_de_club(v_open.club_id, m.user_id, 'answerChallenge')
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (
            v_destino.user_id,
            'club_open_challenge_response',
            '⚔️ ' || coalesce(v_responde, 'Un club') || ' quiere jugar tu desafío',
            'Respondió el desafío abierto de ' || coalesce(v_publica, 'tu club')
                || '. Elige una respuesta para empezar a negociar.',
            jsonb_build_object(
                'clubId', v_open.club_id,
                'openChallengeId', v_open.id,
                'responseId', new.id,
                'clubRespondedorId', new.club_id
            )
        );
    end loop;

    return new;
end;
$function$;
