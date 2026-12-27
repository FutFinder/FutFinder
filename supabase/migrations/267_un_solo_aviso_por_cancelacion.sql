-- =============================================================
-- FutFinder migration 267: una cancelación, un aviso
-- =============================================================
-- El administrador del club rival que además estaba inscrito (o en la lista
-- de espera) recibía dos avisos por la misma cancelación: «Se canceló el
-- partido» por jugador y «Se canceló el encuentro» por administrador.
-- Ahora recibe sólo el segundo, que trae el mismo motivo y abre el chat del
-- desafío. Quien tiene silenciados los avisos de clubes conserva los dos en
-- la bandeja: sin el del partido se quedaría sin push.
--
-- Sólo cambia `cancelar_encuentro_club`: el cuerpo es el vigente en
-- producción (comparado el 2026-12-27) más `v_ya`. Idempotente.
-- Pruebas: supabase/tests/267_un_solo_aviso_por_cancelacion_test.sql
-- =============================================================

CREATE OR REPLACE FUNCTION public.cancelar_encuentro_club(p_challenge_id uuid, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me      uuid := auth.uid();
    v_row     public.club_challenges;
    v_match   public.matches;
    v_clubes  uuid[];
    v_club    uuid;
    v_rival   uuid;
    v_motivo  text;
    v_horas   integer := (public.desafio_reglas() ->> 'cancelacion_sancion_horas')::int;
    v_sanciona boolean;
    -- Dos escalares y no una variable de fila: cuando la cancelación NO
    -- sanciona, la fila no existe, y devolver campos de una fila que
    -- nunca se asignó es exactamente el tipo de detalle que revienta en
    -- producción y no en la prueba.
    v_sancion_id  uuid;
    v_sancion_fin timestamptz;
    v_nombre  text;
    v_user    text;
    v_titulo  text;
    v_jug     record;
    v_ya      uuid[];
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    -- ── el motivo, antes de tocar nada ──────────────────────────
    -- Se valida acá y no con el CHECK de la tabla porque el motivo tiene
    -- que rechazarse aunque la cancelación NO llegue a sancionar: es
    -- obligatorio siempre, no sólo cuando hay sanción que explicar.
    v_motivo := nullif(btrim(coalesce(p_motivo, '')), '');
    if v_motivo is null then
        return json_build_object('ok', false,
            'reason', 'Escribe el motivo de la cancelación: lo verán el club rival y los jugadores inscritos');
    end if;
    if length(v_motivo) > 300 then
        return json_build_object('ok', false,
            'reason', 'El motivo no puede pasar de 300 caracteres');
    end if;

    -- Lectura sin bloqueo, sólo para saber qué partido bloquear. El
    -- bloqueo de verdad viene enseguida y en el orden correcto.
    select * into v_row from public.club_challenges where id = p_challenge_id;
    if not found then
        return json_build_object('ok', false, 'reason', 'Este desafío ya no existe');
    end if;
    if v_row.match_id is null then
        return json_build_object('ok', false,
            'reason', 'Este desafío todavía no tiene un partido publicado');
    end if;

    select * into v_match from public.matches where id = v_row.match_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'El partido de este desafío ya no existe');
    end if;
    select * into v_row from public.club_challenges where id = p_challenge_id for update;

    -- ── autorización, antes de cualquier salida temprana ────────
    -- La 43b aprendió esto a golpes: una salida temprana antes de mirar
    -- `club_members` convierte una función `security definer` en una
    -- filtración para cualquiera que acierte un identificador.
    select array_agg(cm.club_id) into v_clubes
      from public.club_members cm
     where cm.user_id = v_me
       and cm.rol = 'admin'
       and cm.club_id in (v_row.club_retador_id, v_row.club_retado_id);

    if v_clubes is null then
        return json_build_object('ok', false,
            'reason', 'Solo un administrador de alguno de los dos clubes puede cancelar el encuentro');
    end if;

    -- Quien administra los DOS clubes no cancela: la sanción recae sobre
    -- un club concreto y no hay forma de decidir cuál. Mismo conflicto de
    -- doble pertenencia que cierran la 43d y la 46.
    if array_length(v_clubes, 1) > 1 then
        return json_build_object('ok', false,
            'reason', 'Administras los dos clubes de este encuentro: no puedes cancelarlo en nombre de uno solo');
    end if;

    v_club  := v_clubes[1];
    v_rival := case when v_club = v_row.club_retador_id
                    then v_row.club_retado_id
                    else v_row.club_retador_id end;

    -- ── estado ──────────────────────────────────────────────────
    -- Reintento: ya estaba cancelado. Se devuelve sin repetir efectos,
    -- sin segundo aviso y —lo importante— sin una segunda sanción.
    if v_row.estado = 'cancelado' or v_match.estado = 'cancelado' then
        return json_build_object('ok', true, 'already', true,
            'matchId', v_match.id, 'sanciona', false);
    end if;
    if v_row.estado not in ('publicado', 'en_juego') then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya no se puede cancelar');
    end if;
    if v_match.estado not in ('abierto', 'lleno', 'en_curso') then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya no se puede cancelar');
    end if;

    -- ── el corte de las 2 horas, con el reloj del servidor ──────
    -- Un partido que ya empezó da una diferencia negativa, así que entra
    -- por esta misma rama: cancelar a mitad de encuentro sanciona.
    v_sanciona := (v_match.hora - now()) <= make_interval(hours => v_horas);

    select nombre into v_nombre from public.clubs where id = v_club;
    -- El `username` sale de `profiles` DENTRO de la función, nunca del
    -- cliente: un nombre de actor que manda quien actúa se lo puede
    -- escribir solo. La auditoría de verdad es `actor_id`.
    select username into v_user from public.profiles where id = v_me;
    v_titulo := coalesce(v_match.titulo, 'el partido');

    -- ── el partido: cambia de estado, NO se borra (lógica de la 34) ──
    -- El `where` con el estado esperado es lo que serializa dos
    -- cancelaciones simultáneas: la segunda no mueve ninguna fila.
    update public.matches
       set estado = 'cancelado',
           motivo_cancelacion = v_motivo
     where id = v_match.id
       and estado in ('abierto', 'lleno', 'en_curso')
    returning * into v_match;
    if not found then
        return json_build_object('ok', true, 'already', true,
            'matchId', v_row.match_id, 'sanciona', false);
    end if;

    update public.club_challenges
       set estado = 'cancelado',
           motivo_cierre = v_motivo
     where id = v_row.id
       and estado in ('publicado', 'en_juego')
    returning * into v_row;
    if not found then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya no se puede cancelar');
    end if;

    -- ── los jugadores inscritos ─────────────────────────────────
    -- Mismo aviso que en cualquier partido cancelado, y por la misma
    -- razón: para ellos lo que pasó es exactamente eso. Se excluye a
    -- quien cancela, que ya sabe lo que hizo.
    --
    -- 267: tampoco va a los administradores, que reciben más abajo «Se
    -- canceló el encuentro» con el mismo motivo y el enlace al hilo. La
    -- excepción es quien silenció los avisos de clubes: el push de ese otro
    -- aviso no le llegaría, así que conserva también el del partido.
    select coalesce(array_agg(distinct cm.user_id), '{}') into v_ya
      from public.club_members cm
      left join public.profiles p on p.id = cm.user_id
     where cm.rol = 'admin'
       and cm.club_id in (v_row.club_retador_id, v_row.club_retado_id)
       and (cm.user_id = v_me or p.notif_clubs is distinct from false);

    for v_jug in
        select id_jugador from public.attendees
         where id_partido = v_match.id
           and estado in ('pendiente', 'inscrito', 'confirmado_gps')
           and id_jugador <> v_me
           and id_jugador <> all (v_ya)
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_jug.id_jugador, 'match_cancelled', 'Se canceló el partido',
                format('«%s» fue cancelado por %s. Motivo: %s',
                       v_titulo, coalesce(v_nombre, 'uno de los clubes'), v_motivo),
                jsonb_build_object('matchId', v_match.id));
    end loop;

    -- La lista de espera se cierra, igual que en `cancel_match`.
    for v_jug in
        select id_jugador from public.match_waitlist
         where id_partido = v_match.id
           and id_jugador <> all (v_ya)
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_jug.id_jugador, 'match_cancelled', 'Se canceló el partido',
                format('«%s» fue cancelado, así que la lista de espera se cerró.', v_titulo),
                jsonb_build_object('matchId', v_match.id));
    end loop;

    delete from public.match_waitlist where id_partido = v_match.id;

    -- ── la bitácora del hilo ────────────────────────────────────
    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_row.id, 'encuentro_cancelado', v_me, v_club,
        jsonb_build_object(
            'match_id',            v_match.id,
            'club_cancela_id',     v_club,
            'club_cancela_nombre', coalesce(v_nombre, 'Un club'),
            'actor_id',            v_me,
            'actor_username',      v_user,
            'motivo',              v_motivo,
            'sanciona',            v_sanciona,
            'hora_partido',        v_match.hora));

    -- ── los administradores de los dos clubes ───────────────────
    perform public.desafio_avisar(
        v_row,
        'club_match_cancelled',
        'Se canceló el encuentro',
        coalesce(v_nombre, 'Uno de los clubes') || ' canceló «' || v_titulo
            || '». Motivo: ' || v_motivo,
        array[v_row.club_retador_id, v_row.club_retado_id],
        v_me,
        jsonb_build_object('matchId', v_match.id, 'clubCancelaId', v_club,
                           'motivo', v_motivo, 'sanciona', v_sanciona),
        true);

    -- ── la sanción, si corresponde ──────────────────────────────
    if v_sanciona then
        select s.id, s.fin_at into v_sancion_id, v_sancion_fin
          from public.aplicar_sancion_club(
                   v_club,
                   'Canceló el encuentro con menos de ' || v_horas || ' horas de aviso: ' || v_motivo,
                   'cancelacion_tardia',
                   v_row.id,
                   v_match.id,
                   v_me) s;
    end if;

    return json_build_object(
        'ok',           true,
        'matchId',      v_match.id,
        'clubCancelaId', v_club,
        'clubRivalId',  v_rival,
        'motivo',       v_motivo,
        'sanciona',     v_sanciona,
        'sancionId',    v_sancion_id,
        'finAt',        v_sancion_fin);
end;
$function$;

revoke all on function public.cancelar_encuentro_club(uuid,text) from public, anon;
grant execute on function public.cancelar_encuentro_club(uuid,text) to authenticated, service_role;
