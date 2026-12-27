-- =============================================================
-- FutFinder — 249: el recinto se entera de sus reservas.
--
-- Los avisos de confirmación y de cancelación iban sólo a jugadores: ninguna
-- función escribía a `complejo_admins`. Va como disparador sobre el estado de
-- la reserva para cubrir todos los caminos (saldo, tarjeta, partido
-- cancelado, desafío, recinto) sin redefinir esas funciones.
-- Arnés: supabase/tests/249_*.
-- =============================================================

create or replace function public.tg_avisar_al_recinto()
returns trigger
language plpgsql security definer set search_path = public
as $function$
declare
    v_tipo text;
    v_titulo text;
    v_final text;
begin
    if new.estado = 'confirmada' and old.estado is distinct from 'confirmada' then
        v_tipo := 'reserva_confirmada';
        v_titulo := 'Nueva reserva en tu recinto';
        v_final := '.';
    elsif new.estado = 'cancelada' and old.estado = 'confirmada' then
        -- Sólo la que ocupaba la hora: cancelar un grupo que se estaba armando
        -- no le cambia nada al recinto.
        v_tipo := 'reserva_cancelada';
        v_titulo := 'Se canceló una reserva';
        v_final := '. La hora quedó libre.';
    else
        return null;
    end if;

    begin
        -- El mismo tipo que recibe el jugador: la app ya instalada y
        -- `send-push` lo conocen. `paraRecinto` dice a dónde llevarlo.
        insert into public.notifications (user_id, type, title, body, data)
        select a.user_id, v_tipo, v_titulo,
               k.nombre || ', ' || to_char(new.fecha, 'DD/MM') || ' a las '
                 || to_char(new.hora_inicio, 'HH24:MI') || v_final,
               jsonb_build_object('reservaId', new.id, 'complejoId', k.complejo_id,
                                  'paraRecinto', true)
          from public.canchas_reservables k
          join public.complejo_admins a on a.complejo_id = k.complejo_id
         where k.id = new.cancha_id
           -- Quien hizo el cambio desde el recinto no necesita el aviso.
           and a.user_id is distinct from auth.uid();
    exception when others then
        -- Un aviso que falla no puede deshacer un cobro ni una cancelación.
        raise warning 'tg_avisar_al_recinto: reserva % (%): %', new.id, sqlstate, sqlerrm;
    end;
    return null;
end;
$function$;

revoke all on function public.tg_avisar_al_recinto() from public, anon, authenticated;

drop trigger if exists trg_avisar_al_recinto on public.reservas;
create trigger trg_avisar_al_recinto
    after update of estado on public.reservas
    for each row execute function public.tg_avisar_al_recinto();
