-- =============================================================
-- FutFinder — 246: la solicitud de cancelación de un desafío vence.
--
-- `cancelar_reserva` sólo deja PEDIRLA con 12 horas o más, pero
-- `responder_cancelacion_desafio` (101) no miraba la hora al aceptarla.
-- Vale sólo para reservas confirmadas. Arnés: supabase/tests/246_*.
-- =============================================================

CREATE OR REPLACE FUNCTION public.responder_cancelacion_desafio(p_reserva_id uuid, p_acepta boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_reserva public.reservas;
    v_mi_club_id uuid;
begin
    if v_me is null then
        return json_build_object('ok', false, 'reason', 'No autenticado');
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    if not v_reserva.es_desafio_club or v_reserva.cancelacion_estado <> 'solicitada' then
        return json_build_object('ok', false, 'reason', 'No hay una solicitud de cancelación pendiente');
    end if;

    -- Responde el club que NO la pidió: el que pidió ya dijo lo suyo.
    select m.club_id into v_mi_club_id
      from public.club_members m
     where m.user_id = v_me and m.rol = 'admin'
       and m.club_id in (v_reserva.club_organizador_id, v_reserva.club_rival_id)
       and m.club_id <> v_reserva.cancelacion_solicitada_por_club_id
     limit 1;

    if v_mi_club_id is null then
        return json_build_object('ok', false, 'reason', 'Solo el club que no pidió la cancelación puede responder');
    end if;

    -- 246: la solicitud vence 12 horas antes del partido, el mismo plazo que
    -- para pedirla. Sin esto se aceptaba con el partido ya jugado: se les
    -- devolvía a los dos capitanes y el recinto perdía el cobro.
    if v_reserva.estado = 'confirmada'
       and now() > public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) - interval '12 hours' then
        return json_build_object('ok', false, 'reason',
            'La solicitud venció: quedaban menos de 12 horas para el partido y la cancha sigue reservada');
    end if;

    if not p_acepta then
        update public.reservas set cancelacion_estado = 'rechazada' where id = p_reserva_id;

        -- NUEVO EN LA 101: avisar. Antes el club que pidió cancelar se
        -- quedaba esperando una respuesta que ya había llegado.
        insert into public.notifications (user_id, type, title, body, data)
        select m.user_id, 'reserva_cancelacion_rechazada', 'El otro club no quiere cancelar',
               'La cancha del desafío sigue reservada. Hablen y vuelvan a intentarlo si hace falta.',
               jsonb_build_object('reservaId', p_reserva_id)
          from public.club_members m
         where m.rol = 'admin' and m.club_id = v_reserva.cancelacion_solicitada_por_club_id;

        return json_build_object('ok', true, 'cancelacion_estado', 'rechazada');
    end if;

    -- Aceptar es cancelar de verdad: se reusa la misma cola que el resto
    -- —devolver, marcar cancelada, avisar— en vez de repetirla acá.
    return public.cancelar_reserva_interna(
        p_reserva_id,
        'El otro club aceptó cancelar la reserva del desafío.'
    );
end;
$function$;
