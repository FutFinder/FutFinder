-- =============================================================
-- 280. LAS REGLAS DE PARTIDOS Y DESAFÍOS TAMBIÉN EN EL SERVIDOR
--
-- La app ya hacía cada una de estas cosas por su camino; ahora ese camino es
-- el único:
--   · Un desafío nace pendiente y sin partido. No se borra: se cancela.
--   · Un encuentro entre clubes se cancela, se informa y se cierra sólo con el
--     partido de ese mismo desafío.
--   · El estado de un partido lo cambian las funciones, y lo acordado entre
--     dos clubes se cambia con acuerdo de los dos.
--   · Una nómina se confirma, se deja o se cambia antes de que empiece.
--   · Los mensajes y las calificaciones enviados quedan.
--   · Topes: puestos del perfil, fotos, teléfonos por cuenta y clubes.
--
-- Cada función parte de su cuerpo vigente (base al 2026-12-31).
-- Pruebas: supabase/tests/280_reglas_en_el_servidor_test.sql
-- =============================================================

-- ── Desafíos ─────────────────────────────────────────────────

revoke insert, delete on public.club_challenges from authenticated;
grant insert (club_retador_id, club_retado_id, creado_por, fecha_propuesta,
              fecha_hasta, zona, mensaje, modalidad, client_token)
  on public.club_challenges to authenticated;

drop policy if exists club_challenges_delete on public.club_challenges;
drop policy if exists club_challenges_insert on public.club_challenges;
create policy club_challenges_insert on public.club_challenges
  for insert with check (
    creado_por = (select auth.uid())
    and estado = 'pendiente'
    and match_id is null
    and public.tiene_permiso_de_club(club_retador_id, (select auth.uid()), 'pubChallenge')
  );

-- El partido apunta al desafío y lo juegan sus dos clubes.
create or replace function public._partido_es_del_desafio(p_match public.matches, p_desafio public.club_challenges)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$
  select coalesce(
    p_match.challenge_id = p_desafio.id
    and p_desafio.club_retador_id in (p_match.club_local_id, p_match.club_visitante_id)
    and p_desafio.club_retado_id in (p_match.club_local_id, p_match.club_visitante_id), false);
$function$;
revoke all on function public._partido_es_del_desafio(public.matches, public.club_challenges)
  from public, anon, authenticated;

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
    if not public._partido_es_del_desafio(v_match, v_row) then
        return json_build_object('ok', false,
            'reason', 'Ese partido no corresponde a este desafío');
    end if;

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

CREATE OR REPLACE FUNCTION public.reportar_incomparecencia(p_challenge_id uuid, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me        uuid := auth.uid();
    v_row       public.club_challenges;
    v_match     public.matches;
    v_clubes    uuid[];
    v_club      uuid;
    v_rival     uuid;
    v_motivo    text;
    v_rep       public.club_match_noshow_reports;
    v_san       public.club_sanctions;
    v_nombre    text;
    v_rival_nom text;
    v_user      text;
    v_horas     integer := (public.desafio_reglas() ->> 'incomparecencia_horas')::int;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    -- El motivo es obligatorio por lo mismo que el de la cancelación: es
    -- lo que va a leer el club acusado y lo que tendrá delante quien
    -- revise la sanción. Una acusación sin palabras no se puede responder.
    v_motivo := nullif(btrim(coalesce(p_motivo, '')), '');
    if v_motivo is null then
        return json_build_object('ok', false,
            'reason', 'Escribe qué pasó: lo leerá el club acusado y quien revise la sanción');
    end if;
    if length(v_motivo) > 300 then
        return json_build_object('ok', false,
            'reason', 'El motivo no puede pasar de 300 caracteres');
    end if;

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
    if not public._partido_es_del_desafio(v_match, v_row) then
        return json_build_object('ok', false,
            'reason', 'Ese partido no corresponde a este desafío');
    end if;

    -- ── autorización ────────────────────────────────────────────
    select array_agg(cm.club_id) into v_clubes
      from public.club_members cm
     where cm.user_id = v_me
       and cm.rol = 'admin'
       and cm.club_id in (v_row.club_retador_id, v_row.club_retado_id);

    if v_clubes is null then
        return json_build_object('ok', false,
            'reason', 'Solo un administrador de alguno de los dos clubes puede informar una incomparecencia');
    end if;
    if array_length(v_clubes, 1) > 1 then
        return json_build_object('ok', false,
            'reason', 'Administras los dos clubes de este encuentro: no puedes informar una incomparecencia contra uno de ellos');
    end if;

    v_club  := v_clubes[1];
    v_rival := case when v_club = v_row.club_retador_id
                    then v_row.club_retado_id
                    else v_row.club_retador_id end;

    -- ── reintento ───────────────────────────────────────────────
    -- Antes que los estados y que el plazo: el segundo toque del MISMO
    -- club contra el MISMO rival tiene que devolver «ya estaba» aunque
    -- entretanto se hayan pasado las 24 horas o el desafío se haya
    -- congelado. Si no, un reintento leería «el plazo venció» sobre un
    -- informe que sí se presentó a tiempo, y parecería que se perdió.
    --
    -- Por `club_reportado_id` y no sólo por el encuentro: el otro club
    -- puede tener su propio informe, y ése no es el reintento de éste.
    select * into v_rep from public.club_match_noshow_reports
     where challenge_id = v_row.id
       and club_reportado_id = v_rival;
    if found then
        return json_build_object('ok', true, 'already', true,
            'reportId', v_rep.id, 'sancionId', v_rep.sancion_id,
            'clubReportadoId', v_rep.club_reportado_id);
    end if;

    -- ── estado del encuentro ────────────────────────────────────
    if v_match.estado = 'cancelado' or v_row.estado = 'cancelado' then
        return json_build_object('ok', false,
            'reason', 'Este encuentro se canceló: nadie faltó a un partido que no se jugó');
    end if;
    if v_row.estado not in ('publicado', 'en_juego', 'esperando_resultado') then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya no admite un informe de incomparecencia');
    end if;

    -- ── la ventana de 24 horas, con el reloj del servidor ───────
    -- Abajo, estrictamente la hora de inicio y no un margen de cortesía:
    -- quien llega tarde llega, y eso se discute en la revisión, no acá.
    if now() < v_match.hora then
        return json_build_object('ok', false,
            'reason', 'Podrás informar la incomparecencia después de la hora del partido');
    end if;
    -- Arriba, 24 horas. Es el límite que hace comprobable la acusación:
    -- pasado ese día ya no queda quién se acuerde de si el rival llegó a
    -- la cancha, y quien revise la sanción tampoco tendría con qué. Sin
    -- este borde, un club puede bloquear a otro dos semanas por un
    -- partido de hace un mes.
    if now() > v_match.hora + make_interval(hours => v_horas) then
        return json_build_object('ok', false,
            'reason', 'El plazo para informar una incomparecencia venció: eran ' || v_horas
                      || ' horas desde la hora del partido');
    end if;

    select nombre into v_nombre     from public.clubs where id = v_club;
    select nombre into v_rival_nom  from public.clubs where id = v_rival;
    -- El `username` sale de `profiles` DENTRO de la función, nunca del
    -- cliente: un nombre de actor que manda quien actúa se lo puede
    -- escribir solo. La auditoría de verdad es `actor_id`.
    select username into v_user from public.profiles where id = v_me;

    begin
        insert into public.club_match_noshow_reports (
            challenge_id, match_id, club_reportante_id, club_reportado_id,
            motivo, reportado_por)
        values (v_row.id, v_match.id, v_club, v_rival, v_motivo, v_me)
        returning * into v_rep;
    exception when unique_violation then
        -- Dos administradores del mismo club informando a la vez: el
        -- índice único `(match_id, club_reportado_id)` es el que
        -- serializa de verdad, y el que impide que la carrera deje dos
        -- sanciones sobre el mismo club por el mismo partido.
        select * into v_rep from public.club_match_noshow_reports
         where match_id = v_match.id and club_reportado_id = v_rival;
        return json_build_object('ok', true, 'already', true,
            'reportId', v_rep.id, 'sancionId', v_rep.sancion_id,
            'clubReportadoId', v_rep.club_reportado_id);
    end;

    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_row.id, 'incomparecencia_reportada', v_me, v_club,
        jsonb_build_object(
            'report_id',                v_rep.id,
            'match_id',                 v_match.id,
            'club_reportante_id',       v_club,
            'club_reportante_nombre',   coalesce(v_nombre, 'Un club'),
            'club_reportado_id',        v_rival,
            'club_reportado_nombre',    coalesce(v_rival_nom, 'El club rival'),
            'actor_id',                 v_me,
            'actor_username',           v_user,
            'motivo',                   v_motivo,
            'hora_partido',             v_match.hora));

    -- La sanción nace PROVISIONAL: bloquea desde ya, pero está a la
    -- espera de que alguien la mire. El congelado del desafío lo hace
    -- `aplicar_sancion_club`.
    select * into v_san
      from public.aplicar_sancion_club(
               v_rival,
               'No se presentó al encuentro: ' || v_motivo,
               'incomparecencia',
               v_row.id,
               v_match.id,
               v_me,
               'provisional') s;

    update public.club_match_noshow_reports
       set sancion_id = v_san.id
     where id = v_rep.id;

    return json_build_object(
        'ok',              true,
        'reportId',        v_rep.id,
        'sancionId',       v_san.id,
        'clubReportadoId', v_rival,
        'finAt',           v_san.fin_at);
end;
$function$;

CREATE OR REPLACE FUNCTION public.proponer_resultado(p_challenge_id uuid, p_goles_local integer, p_goles_visitante integer, p_asistencia jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me     uuid := auth.uid();
    v_row    public.club_challenges;
    v_match  public.matches;
    v_clubes uuid[];
    v_club   uuid;
    v_rival  uuid;
    v_ya     public.club_match_results;
    v_res    public.club_match_results;
    v_nombre text;
    v_user   text;
    v_titulo text;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    if p_goles_local is null or p_goles_visitante is null then
        return json_build_object('ok', false,
            'reason', 'Ingresa el marcador de los dos equipos');
    end if;
    if p_goles_local < 0 or p_goles_visitante < 0
       or p_goles_local > 99 or p_goles_visitante > 99 then
        return json_build_object('ok', false,
            'reason', 'El marcador tiene que ser un número entre 0 y 99');
    end if;
    if p_asistencia is not null and jsonb_typeof(p_asistencia) is distinct from 'array' then
        return json_build_object('ok', false,
            'reason', 'La asistencia tiene que ser una lista de jugadores que sí llegaron');
    end if;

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
    if not public._partido_es_del_desafio(v_match, v_row) then
        return json_build_object('ok', false,
            'reason', 'Ese partido no corresponde a este desafío');
    end if;

    select array_agg(cm.club_id) into v_clubes
      from public.club_members cm
     where cm.user_id = v_me
       and cm.club_id in (v_row.club_retador_id, v_row.club_retado_id)
       and public.tiene_permiso_de_club(cm.club_id, v_me, 'results');

    if v_clubes is null then
        return json_build_object('ok', false,
            'reason', 'No tienes permiso para proponer el resultado de este desafío');
    end if;

    if array_length(v_clubes, 1) > 1 then
        return json_build_object('ok', false,
            'reason', 'Administras los dos clubes de este encuentro: no puedes proponer el resultado en nombre de uno solo');
    end if;

    v_club  := v_clubes[1];
    v_rival := case when v_club = v_row.club_retador_id
                    then v_row.club_retado_id
                    else v_row.club_retador_id end;

    -- ── estado ──────────────────────────────────────────────────
    if v_match.estado = 'cancelado' then
        return json_build_object('ok', false,
            'reason', 'Este encuentro fue cancelado: no se puede registrar un resultado');
    end if;
    -- Corrección 48b, restaurada por la 159: `resultado_en_disputa` ya NO
    -- admite una propuesta nueva. Sólo la moderación reabre una disputa,
    -- con `moderacion_reabrir_resultado()` (migración 151).
    if v_row.estado <> 'esperando_resultado' then
        return json_build_object('ok', false,
            'reason', 'Este desafío no está esperando un resultado');
    end if;

    -- Un resultado activo por desafío (garantía 3 de la cabecera). Se
    -- comprueba acá para dar un motivo legible; el índice único parcial
    -- es la garantía real ante dos propuestas a la vez.
    select * into v_ya from public.club_match_results
     where challenge_id = p_challenge_id and estado <> 'rechazado';

    if found then
        if v_ya.estado = 'confirmado' then
            return json_build_object('ok', true, 'already', true,
                'resultId', v_ya.id, 'estado', v_ya.estado);
        end if;
        return json_build_object('ok', false,
            'reason', 'Ya hay un resultado propuesto esperando confirmación del otro club');
    end if;

    select nombre into v_nombre from public.clubs where id = v_club;
    -- El `username` sale de `profiles` DENTRO de la función, nunca del
    -- cliente. La auditoría de verdad es `propuesto_por`.
    select username into v_user from public.profiles where id = v_me;
    v_titulo := coalesce(v_match.titulo, 'el partido');

    insert into public.club_match_results (
        challenge_id, match_id, club_local_id, club_visitante_id,
        goles_local, goles_visitante, club_proponente_id, propuesto_por
    )
    values (
        v_row.id, v_match.id, v_match.club_local_id, v_match.club_visitante_id,
        p_goles_local, p_goles_visitante, v_club, v_me
    )
    returning * into v_res;

    -- La asistencia real (garantía 4): sólo toca a quien sigue
    -- 'inscrito', así que una segunda propuesta tras un rechazo no
    -- vuelve a pisarla.
    if p_asistencia is not null then
        update public.attendees
           set estado = case
                            when id_jugador::text in (
                                select jsonb_array_elements_text(p_asistencia)
                            ) then 'confirmado_gps'
                            else 'no_asistio'
                        end,
               confirmado_at = case
                            when id_jugador::text in (
                                select jsonb_array_elements_text(p_asistencia)
                            ) then now()
                            else confirmado_at
                        end
         where id_partido = v_match.id
           and estado = 'inscrito';
    end if;

    insert into public.club_challenge_events (challenge_id, tipo, actor_id, club_id, payload)
    values (v_row.id, 'resultado_propuesto', v_me, v_club,
        jsonb_build_object(
            'result_id',              v_res.id,
            'match_id',               v_match.id,
            'club_proponente_id',     v_club,
            'club_proponente_nombre', coalesce(v_nombre, 'Un club'),
            'actor_id',               v_me,
            'actor_username',         v_user,
            'goles_local',            p_goles_local,
            'goles_visitante',        p_goles_visitante));

    perform public.desafio_avisar(
        v_row,
        'club_resultado_propuesto',
        'Hay un resultado por confirmar',
        coalesce(v_nombre, 'El club rival') || ' propuso ' || p_goles_local || '-' || p_goles_visitante
            || ' en «' || v_titulo || '». Confírmalo o recházalo.',
        array[v_rival],
        v_me,
        jsonb_build_object('matchId', v_match.id, 'resultId', v_res.id,
                           'golesLocal', p_goles_local, 'golesVisitante', p_goles_visitante),
        true);

    return json_build_object('ok', true, 'resultId', v_res.id, 'estado', v_res.estado,
        'golesLocal', p_goles_local, 'golesVisitante', p_goles_visitante);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_open_challenge_responses_transiciones()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  -- Retirar / deshacer (el club que responde) y rechazar / deshacer (el que
  -- publicó). La aceptación la hace `aceptar_respuesta_desafio_abierto`.
  if not ((old.estado = 'pendiente' and new.estado in ('retirada', 'rechazada'))
          or (old.estado in ('retirada', 'rechazada') and new.estado = 'pendiente')) then
    raise exception 'Ese cambio de la respuesta sólo lo hace el servidor' using errcode = '42501';
  end if;
  -- Deshacer un rechazo le toca a quien publicó; deshacer un retiro, a quien
  -- respondió.
  if old.estado = 'rechazada' and not exists (
       select 1 from public.club_open_challenges oc
        where oc.id = old.open_challenge_id
          and public.tiene_permiso_de_club(oc.club_id, auth.uid(), 'answerChallenge')) then
    raise exception 'Sólo el club que publicó puede reconsiderar la respuesta' using errcode = '42501';
  end if;
  if old.estado = 'retirada'
     and not public.tiene_permiso_de_club(old.club_id, auth.uid(), 'answerChallenge') then
    raise exception 'Sólo el club que respondió puede volver a postularse' using errcode = '42501';
  end if;
  if new.estado = 'pendiente' and not exists (
       select 1 from public.club_open_challenges oc
        where oc.id = new.open_challenge_id and oc.estado = 'abierto') then
    raise exception 'La publicación ya se cerró' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- ── Partidos ─────────────────────────────────────────────────

revoke delete, update (estado) on public.matches from authenticated;
drop policy if exists matches_delete_owner on public.matches;

CREATE OR REPLACE FUNCTION public.tg_matches_truescore_protegido()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    if public.flag_activo('truescore_fase1') and old.challenge_proposal_id is null
       and exists (select 1 from public.attendees a where a.id_partido = old.id and a.id_jugador is distinct from old.id_organizador and a.estado in ('inscrito', 'confirmado_gps')) then
      raise exception 'CANCELAR_CON_RPC';
    end if;
    return old;
  end if;
  if new.tipo_cancelacion is distinct from old.tipo_cancelacion
     or new.asistencia_confirmada_at is distinct from old.asistencia_confirmada_at
     or new.asistencia_vencida_at is distinct from old.asistencia_vencida_at
     or new.fairplay_cerrado_at is distinct from old.fairplay_cerrado_at then
    raise exception 'COLUMNA_PROTEGIDA';
  end if;
  if old.challenge_proposal_id is not null
     and (new.hora, new.duracion_min, new.cancha_nombre, new.direccion, new.comuna, new.region,
          new.latitud, new.longitud, new.precio_cuota, new.cupos_totales, new.cupos_disponibles,
          new.modalidad, new.estado)
         is distinct from
         (old.hora, old.duracion_min, old.cancha_nombre, old.direccion, old.comuna, old.region,
          old.latitud, old.longitud, old.precio_cuota, old.cupos_totales, old.cupos_disponibles,
          old.modalidad, old.estado) then
    raise exception 'Los cambios de un partido entre clubes los acuerdan los dos: propónlo desde el chat del desafío.'
      using errcode = 'P0001', detail = 'CAMBIO_ENTRE_CLUBES';
  end if;
  if public.flag_activo('truescore_fase1') and new.estado = 'cancelado' and old.estado is distinct from 'cancelado' then
    raise exception 'CANCELAR_CON_RPC';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.confirmar_nomina_club(p_match_id uuid, p_player_id uuid, p_aprobar boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me       uuid := auth.uid();
    v_match    public.matches;
    v_att      public.attendees;
    v_soy_admin boolean;
    v_ocupados integer;
    v_motivo   text;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_match from public.matches where id = p_match_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'Partido no existe');
    end if;
    if v_match.challenge_proposal_id is null then
        return json_build_object('ok', false, 'reason', 'Este no es un partido entre clubes');
    end if;

    if v_match.estado not in ('abierto', 'lleno') then
        return json_build_object('ok', false,
            'reason', case v_match.estado
                when 'cancelado' then 'Este encuentro fue cancelado: la nómina quedó cerrada'
                else 'Este encuentro ya no admite cambios en la nómina' end);
    end if;
    if v_match.hora <= now() then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya empezó: la nómina quedó cerrada');
    end if;

    if v_me = p_player_id then
        return json_build_object('ok', false,
            'reason', 'No puedes confirmarte a ti mismo: te confirma otro administrador de tu club');
    end if;

    select * into v_att from public.attendees
     where id_partido = p_match_id and id_jugador = p_player_id and estado = 'pendiente';
    if not found then
        return json_build_object('ok', false, 'reason', 'Ese jugador no tiene una postulación pendiente');
    end if;

    -- Admin DEL CLUB DEL JUGADOR. Que sea admin del otro club no sirve.
    select exists (
        select 1 from public.club_members cm
         where cm.user_id = v_me and cm.rol = 'admin' and cm.club_id = v_att.club_id
    ) into v_soy_admin;

    if not v_soy_admin then
        return json_build_object('ok', false,
            'reason', 'Solo un administrador del club del jugador puede confirmarlo');
    end if;

    if not p_aprobar then
        delete from public.attendees where id = v_att.id;
        insert into public.notifications (user_id, type, title, body, data)
        values (p_player_id, 'join_rejected', 'No quedaste en la nómina',
                coalesce(v_match.titulo, 'Partido de clubes'),
                jsonb_build_object('matchId', p_match_id));
        return json_build_object('ok', true, 'aprobado', false);
    end if;

    -- El límite se comprueba AQUÍ, con la fila bloqueada: entre postular
    -- y confirmar pueden haber entrado otros.
    v_ocupados := public.cupos_ocupados_club(p_match_id, v_att.club_id);
    if v_ocupados >= v_match.cupos_por_club then
        return json_build_object('ok', false,
            'reason', format('Tu club ya llenó sus %s cupos', v_match.cupos_por_club));
    end if;

    -- Confirmar también es una inscripción nueva: el UPDATE pasa por
    -- `trg_enforce_join_rules_al_aprobar` (migración 133).
    begin
        update public.attendees
           set estado = 'inscrito', origen = 'postulacion_aprobada'
         where id = v_att.id;
    exception when raise_exception then
        v_motivo := public.motivo_aprobacion_rechazada(sqlerrm);
        if v_motivo is null then raise; end if;
        return json_build_object('ok', false, 'reason', v_motivo,
                                 'code', split_part(sqlerrm, ':', 1));
    end;

    update public.matches
       set cupos_disponibles = greatest(cupos_disponibles - 1, 0),
           estado = case when cupos_disponibles - 1 <= 0 then 'lleno' else estado end
     where id = p_match_id;

    insert into public.notifications (user_id, type, title, body, data)
    values (p_player_id, 'join_approved', 'Estás en la nómina ✓',
            coalesce(v_match.titulo, 'Partido de clubes'),
            jsonb_build_object('matchId', p_match_id));

    return json_build_object('ok', true, 'aprobado', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.leave_club_match(p_match_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me    uuid := auth.uid();
    v_match public.matches;
    v_att   public.attendees;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_match from public.matches where id = p_match_id for update;
    if not found then
        return json_build_object('ok', false, 'reason', 'Partido no existe');
    end if;
    if v_match.challenge_proposal_id is null then
        return json_build_object('ok', false,
            'reason', 'Este no es un partido entre clubes');
    end if;

    -- De un encuentro cancelado o terminado no se sale: no hay cupo que
    -- devolverle a nadie, y en los partidos de clubes la guarda de cupos no
    -- recalcula, así que ese +1 se quedaría escrito para siempre.
    if v_match.estado = 'cancelado' then
        return json_build_object('ok', false,
            'reason', 'Este encuentro fue cancelado: no tienes que salirte');
    end if;
    if v_match.estado = 'finalizado' then
        return json_build_object('ok', false, 'reason', 'Este encuentro ya terminó');
    end if;
    if v_match.hora <= now() then
        return json_build_object('ok', false,
            'reason', 'Este encuentro ya empezó: no puedes salirte');
    end if;

    -- Todo esto ocurre con el partido bloqueado, y los demás escritores de
    -- esta nómina (`join_club_match`, `confirmar_nomina_club`) toman el mismo
    -- bloqueo: dos salidas a la vez no pueden liberar dos cupos.
    select * into v_att from public.attendees
     where id_partido = p_match_id and id_jugador = v_me;
    if not found then
        return json_build_object('ok', true, 'noEstabas', true);
    end if;

    delete from public.attendees where id = v_att.id;

    -- Sólo libera cupo lo que lo consumía. Una postulación pendiente no
    -- tenía ninguno.
    if v_att.estado in ('inscrito', 'confirmado_gps') then
        update public.matches
           set cupos_disponibles = least(cupos_disponibles + 1, cupos_totales),
               estado = case when estado = 'lleno' then 'abierto' else estado end
         where id = p_match_id;
    end if;

    return json_build_object('ok', true, 'liberoCupo',
        v_att.estado in ('inscrito', 'confirmado_gps'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.swap_match(p_old uuid, p_new uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_old record; v_new record; v_estado text; v_att uuid; v_prof record; v_username text;
  v_solto boolean := false; v_pen int := 0; v_ts jsonb; v_horas numeric; v_origen text;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;

  select * into v_old from public.matches where id = p_old for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido original no existe'); end if;

  if v_old.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false,
      'reason', 'Este es un partido entre clubes: las bajas se gestionan por club');
  end if;

  if v_old.id_organizador = v_user then
    return jsonb_build_object('ok', false, 'reason', 'Eres el anfitrión: debes cancelar tu partido');
  end if;

  if v_old.estado = 'cancelado' then
    return jsonb_build_object('ok', false, 'reason',
      'Tu partido original fue cancelado: puedes inscribirte en el otro directamente, sin costo');
  end if;
  if v_old.estado = 'finalizado' then
    return jsonb_build_object('ok', false, 'reason', 'Tu partido original ya terminó');
  end if;

  if v_old.hora <= now() + interval '2 hours' then
    return jsonb_build_object('ok', false, 'reason', 'Faltan menos de 2 horas para tu partido original');
  end if;

  select * into v_new from public.matches where id = p_new;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido no encontrado'); end if;
  if v_new.estado <> 'abierto' then return jsonb_build_object('ok', false, 'reason', 'El partido no está abierto'); end if;
  if v_new.hora <= now() then return jsonb_build_object('ok', false, 'reason', 'Este partido ya comenzó'); end if;
  if v_new.cupos_disponibles <= 0 then return jsonb_build_object('ok', false, 'reason', 'No quedan cupos'); end if;

  select trust_score, estado, suspended_until into v_prof from public.profiles where id = v_user;
  if v_prof.estado = 'suspendido' and (v_prof.suspended_until is null or v_prof.suspended_until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'Tu cuenta está suspendida temporalmente');
  end if;
  if coalesce(v_prof.trust_score,0) < coalesce(v_new.min_trust_score,0) then
    return jsonb_build_object('ok', false, 'reason',
      'Trust Score insuficiente: necesitas ' || v_new.min_trust_score || ' y tienes ' || coalesce(v_prof.trust_score,0));
  end if;

  delete from public.attendees
   where id_partido = p_old
     and id_jugador = v_user
     and estado in ('inscrito','confirmado_gps','pendiente')
  returning estado, id, origen into v_estado, v_att, v_origen;

  if found and v_estado in ('inscrito','confirmado_gps') then
    v_solto := true;
    update public.matches
       set cupos_disponibles = cupos_disponibles + 1,
           estado = case when estado = 'lleno' then 'abierto' else estado end
     where id = p_old;
    insert into public.messages (sender_id, match_id, content)
    values (v_user, p_old, 'Un jugador se ha salido, ¡vuelve a haber un cupo disponible!');
  end if;

  -- 237: a quien sentó el organizador nadie le preguntó; salirse no le cuesta
  -- (182) y cambiarse tampoco. `truescore_costo_salida` ya le decía 0.
  if v_solto and v_origen is distinct from 'asiento_asignado' then
    if public.flag_activo('truescore_fase1') then
      v_horas := greatest(extract(epoch from (v_old.hora - now())) / 3600.0, 0);
      v_ts := public.truescore_registrar(v_user, p_old, 'salida', 'salida:' || v_att,
        format('Te cambiaste de partido con %s h de aviso', round(v_horas, 1)), v_horas);
      v_pen := abs(coalesce((v_ts->>'nominal')::int, 0));
    else
      v_pen := 3;
      update public.profiles set trust_score = greatest(trust_score - 3, 0) where id = v_user;
    end if;
  end if;

  if v_new.aprobacion = 'manual' then
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'pendiente');
    select username into v_username from public.profiles where id = v_user;
    perform public.create_notification(
      v_new.id_organizador, 'join_request',
      coalesce(v_username,'Alguien') || ' quiere unirse a tu partido',
      coalesce(v_new.titulo,'Partido'),
      jsonb_build_object('matchId', p_new, 'playerId', v_user)
    );
    return jsonb_build_object('ok', true, 'pending', true, 'penalty', v_pen);
  else
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'inscrito');
    update public.matches set cupos_disponibles = cupos_disponibles - 1 where id = p_new;
    return jsonb_build_object('ok', true, 'pending', false, 'penalty', v_pen);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_match_and_join(p_old uuid, p_new uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_old record; v_new record; v_prof record; r record; v_username text; v_when text;
  v_cancelado uuid; v_pen int;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'reason', 'No autenticado'); end if;

  select * into v_old from public.matches where id = p_old for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido no existe'); end if;

  if v_old.challenge_proposal_id is not null then
    return jsonb_build_object('ok', false, 'reason',
      'Un encuentro entre clubes se cancela desde el hilo del desafío, no desde el partido');
  end if;

  if v_old.id_organizador is distinct from v_user then
    return jsonb_build_object('ok', false, 'reason', 'No eres el organizador de ese partido');
  end if;

  if v_old.estado = 'cancelado' then
    return jsonb_build_object('ok', false, 'reason',
      'Ese partido ya está cancelado: puedes inscribirte en el otro directamente');
  end if;
  if v_old.estado = 'finalizado' then
    return jsonb_build_object('ok', false, 'reason', 'Ese partido ya terminó');
  end if;

  if v_old.hora <= now() + interval '2 hours' then
    return jsonb_build_object('ok', false, 'reason', 'Faltan menos de 2 horas; no puedes cancelar para cambiarte');
  end if;

  select * into v_new from public.matches where id = p_new;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Partido destino no existe'); end if;
  if v_new.estado <> 'abierto' then return jsonb_build_object('ok', false, 'reason', 'El partido no está abierto'); end if;
  if v_new.hora <= now() then return jsonb_build_object('ok', false, 'reason', 'Este partido ya comenzó'); end if;
  if v_new.cupos_disponibles <= 0 then return jsonb_build_object('ok', false, 'reason', 'No quedan cupos'); end if;

  select trust_score, estado, suspended_until into v_prof from public.profiles where id = v_user;
  if v_prof.estado = 'suspendido' and (v_prof.suspended_until is null or v_prof.suspended_until > now()) then
    return jsonb_build_object('ok', false, 'reason', 'Tu cuenta está suspendida temporalmente');
  end if;
  if coalesce(v_prof.trust_score,0) < coalesce(v_new.min_trust_score,0) then
    return jsonb_build_object('ok', false, 'reason',
      'Trust Score insuficiente: necesitas ' || v_new.min_trust_score || ' y tienes ' || coalesce(v_prof.trust_score,0));
  end if;

  update public.matches
     set estado = 'cancelado', tipo_cancelacion = 'otro'
   where id = p_old and estado <> 'cancelado'
  returning id into v_cancelado;
  if v_cancelado is null then
    return jsonb_build_object('ok', false, 'reason', 'Ese partido ya está cancelado');
  end if;

  if public.flag_activo('truescore_fase1') then
    -- 134: la misma regla que `cancel_match` (decisión aprobada).
    v_pen := public.truescore_registrar_cancelacion(p_old, 'otro');
  else
    v_pen := 25;
    update public.profiles set trust_score = greatest(trust_score - 25, 0) where id = v_user;
  end if;

  v_when := to_char(v_old.hora at time zone 'America/Santiago', 'HH24:MI');
  for r in
    select distinct id_jugador from public.attendees
    where id_partido = p_old
      and estado in ('pendiente', 'inscrito', 'confirmado_gps')
      and id_jugador <> v_user and id_jugador is not null
  loop
    perform public.create_notification(
      r.id_jugador, 'match_cancelled',
      '❌ Partido cancelado',
      'El anfitrión canceló la pichanga de las ' || v_when || ' en ' ||
        coalesce(v_old.cancha_nombre, 'la cancha') ||
        '. Tu cupo fue liberado, ¡busca otro partido y no te quedes sin jugar!',
      jsonb_build_object('matchId', p_old)
    );
  end loop;

  for r in
    select id_jugador from public.match_waitlist where id_partido = p_old
  loop
    perform public.create_notification(
      r.id_jugador, 'match_cancelled',
      '❌ Partido cancelado',
      format('«%s» fue cancelado, así que la lista de espera se cerró.',
             coalesce(v_old.titulo, 'El partido')),
      jsonb_build_object('matchId', p_old)
    );
  end loop;
  delete from public.match_waitlist where id_partido = p_old;

  if v_new.aprobacion = 'manual' then
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'pendiente');
    select username into v_username from public.profiles where id = v_user;
    perform public.create_notification(
      v_new.id_organizador, 'join_request',
      coalesce(v_username,'Alguien') || ' quiere unirse a tu partido',
      coalesce(v_new.titulo,'Partido'),
      jsonb_build_object('matchId', p_new, 'playerId', v_user)
    );
    return jsonb_build_object('ok', true, 'pending', true, 'penalty', v_pen);
  else
    insert into public.attendees (id_partido, id_jugador, estado) values (p_new, v_user, 'inscrito');
    update public.matches set cupos_disponibles = cupos_disponibles - 1 where id = p_new;
    return jsonb_build_object('ok', true, 'pending', false, 'penalty', v_pen);
  end if;
end;
$function$;

-- ── Lo enviado queda ─────────────────────────────────────────

revoke delete on public.messages from authenticated;
drop policy if exists messages_delete on public.messages;
revoke delete on public.ratings from authenticated;
drop policy if exists ratings_delete_own on public.ratings;

-- ── Topes ────────────────────────────────────────────────────

-- Son 7 puestos posibles. Una lista repetida se deja sin repetir.
update public.profiles
   set posicion_preferida = (select array_agg(distinct x) from unnest(posicion_preferida) x)
 where cardinality(posicion_preferida) > 7;
alter table public.profiles drop constraint if exists profiles_posicion_preferida_tope;
alter table public.profiles add constraint profiles_posicion_preferida_tope
  check (cardinality(posicion_preferida) <= 7);

-- tg_tope_por_dueno(columna del dueño, columna que identifica la fila o '',
-- máximo, mensaje). Sólo mira lo que escribe la app; volver a guardar una fila
-- que ya existe (leer un chat, registrar el mismo teléfono) no cuenta.
create or replace function public.tg_tope_por_dueno()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_dueno text := to_jsonb(new) ->> tg_argv[0];
  v_n integer;
  v_ya boolean := false;
begin
  if current_user <> 'authenticated' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(tg_table_name || ':' || v_dueno, 0));
  if tg_argv[1] <> '' then
    execute format('select exists (select 1 from public.%I where %I = $1::uuid and %I::text = $2)',
                   tg_table_name, tg_argv[0], tg_argv[1])
      into v_ya using v_dueno, to_jsonb(new) ->> tg_argv[1];
    if v_ya then return new; end if;
  end if;
  execute format('select count(*) from public.%I where %I = $1::uuid', tg_table_name, tg_argv[0])
    into v_n using v_dueno;
  if v_n >= tg_argv[2]::integer then
    raise exception '%', tg_argv[3] using errcode = 'P0001', detail = 'TOPE';
  end if;
  return new;
end;
$function$;
revoke all on function public.tg_tope_por_dueno() from public, anon, authenticated;

-- Un teléfono nuevo reemplaza al que lleva más tiempo sin usarse: si fallara,
-- quien cambia de equipo se quedaría sin avisos.
create or replace function public.tg_diez_telefonos_por_cuenta()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if current_user <> 'authenticated' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('push_tokens:' || new.user_id, 0));
  if exists (select 1 from public.push_tokens where user_id = new.user_id and token = new.token) then
    return new;
  end if;
  delete from public.push_tokens
   where id in (select id from public.push_tokens where user_id = new.user_id
                 order by updated_at desc, id offset 9);
  return new;
end;
$function$;
revoke all on function public.tg_diez_telefonos_por_cuenta() from public, anon, authenticated;

drop trigger if exists trg_tope_por_dueno on public.profile_photos;
create trigger trg_tope_por_dueno before insert on public.profile_photos for each row
  execute function public.tg_tope_por_dueno('user_id', '', '12', 'Tu galería ya tiene 12 fotos. Borra una para subir otra.');
drop trigger if exists trg_tope_por_dueno on public.club_photos;
create trigger trg_tope_por_dueno before insert on public.club_photos for each row
  execute function public.tg_tope_por_dueno('club_id', '', '12', 'La galería del club ya tiene 12 fotos. Borra una para subir otra.');
drop trigger if exists trg_tope_por_dueno on public.chat_reads;
create trigger trg_tope_por_dueno before insert on public.chat_reads for each row
  execute function public.tg_tope_por_dueno('user_id', 'thread_key', '2000', 'Llegaste al máximo de conversaciones guardadas.');
drop trigger if exists trg_tope_por_dueno on public.chat_mutes;
create trigger trg_tope_por_dueno before insert on public.chat_mutes for each row
  execute function public.tg_tope_por_dueno('user_id', 'thread_key', '2000', 'Llegaste al máximo de conversaciones silenciadas.');
drop trigger if exists trg_tope_por_dueno on public.chat_hides;
create trigger trg_tope_por_dueno before insert on public.chat_hides for each row
  execute function public.tg_tope_por_dueno('user_id', 'thread_key', '2000', 'Llegaste al máximo de conversaciones eliminadas.');
drop trigger if exists trg_tope_por_dueno on public.blocked_users;
create trigger trg_tope_por_dueno before insert on public.blocked_users for each row
  execute function public.tg_tope_por_dueno('blocker_id', 'blocked_id', '2000', 'Llegaste al máximo de cuentas bloqueadas.');
drop trigger if exists trg_diez_telefonos on public.push_tokens;
create trigger trg_diez_telefonos before insert on public.push_tokens for each row
  execute function public.tg_diez_telefonos_por_cuenta();

-- La app crea el club y después suma a quien lo funda. Mientras eso sean dos
-- pasos, el tope de 3 se mira también al crear, y un club que quedó sin nadie
-- no puede acumularse: se retira al crear el siguiente.
create or replace function public.tg_fundar_club()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('fundar_club:' || auth.uid(), 0));
  if (select count(*) from public.club_members where user_id = auth.uid()) >= 3 then
    raise exception 'Ya perteneces al máximo de 3 clubes permitidos' using errcode = 'P0001';
  end if;
  delete from public.clubs c
   where c.created_by = auth.uid()
     and not exists (select 1 from public.club_members m where m.club_id = c.id)
     and not exists (select 1 from public.club_challenges d where c.id in (d.club_retador_id, d.club_retado_id))
     and not exists (select 1 from public.matches p where c.id in (p.club_local_id, p.club_visitante_id));
  return new;
end;
$function$;
revoke all on function public.tg_fundar_club() from public, anon, authenticated;
drop trigger if exists trg_fundar_club on public.clubs;
create trigger trg_fundar_club before insert on public.clubs for each row
  when (current_user = 'authenticated')
  execute function public.tg_fundar_club();
