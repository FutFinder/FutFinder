-- =============================================================
-- FutFinder migration 257: el aviso del desafío directo dice el formato
-- =============================================================
-- Auditoría profunda #104. Idempotente.
-- =============================================================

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
            '⚔️ ' || coalesce(v_retador, 'Un club') || ' desafió a tu club'
                || case new.modalidad
                     when 'futbol5' then ' a fútbol 5'
                     when 'futbol7' then ' a fútbol 7'
                     when 'futbol11' then ' a fútbol 11'
                     else '' end,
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
