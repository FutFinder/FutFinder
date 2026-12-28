-- 269. El aviso de que cambió el partido dice la nueva fecha y hora.
--
-- «El organizador cambió la fecha y hora de «título».» no decía a cuál: el
-- inscrito tenía que abrir el partido, y en la notificación del teléfono no se
-- enteraba (prueba en la app, 2026-12-28). Ahora termina con «Ahora es el
-- martes 29 de diciembre a las 21:00.», en hora de Chile. Los demás cambios se
-- siguen diciendo igual.
--
-- Parte del cuerpo desplegado en producción, leído de `pg_proc` el 2026-12-28:
-- el de la 123 con el `is distinct from` de la 176.
--
-- Regresión: supabase/tests/269_el_aviso_dice_la_nueva_hora_test.sql

create or replace function public.notify_match_updated()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_cambios text[] := array[]::text[];
    v_row     record;
    v_body    text;
    v_club    boolean := new.challenge_proposal_id is not null;
    v_local   timestamp := new.hora at time zone 'America/Santiago';
begin
    if new.estado = 'cancelado' then
        return new; -- la cancelación tiene su propio aviso
    end if;

    -- `array_append` y no `||`: con un literal sin tipo, `||` resuelve
    -- `anyarray || anyarray` e intenta leer el texto como arreglo (44c).
    if new.hora is distinct from old.hora then
        v_cambios := array_append(v_cambios, 'la fecha y hora');
    end if;
    if new.cancha_nombre is distinct from old.cancha_nombre then
        v_cambios := array_append(v_cambios, 'la cancha');
    end if;
    if new.comuna is distinct from old.comuna then
        v_cambios := array_append(v_cambios, 'la comuna');
    end if;
    if new.direccion is distinct from old.direccion
       or new.latitud is distinct from old.latitud
       or new.longitud is distinct from old.longitud then
        v_cambios := array_append(v_cambios, 'la dirección');
    end if;
    if new.precio_cuota is distinct from old.precio_cuota then
        v_cambios := array_append(v_cambios, 'la cuota');
    end if;

    if array_length(v_cambios, 1) is null then
        return new;
    end if;

    if v_club then
        v_body := format('Los dos clubes acordaron cambiar %s de «%s».',
                         array_to_string(v_cambios, ', '), new.titulo);
    else
        v_body := format('El organizador cambió %s de «%s».',
                         array_to_string(v_cambios, ', '), new.titulo);
    end if;

    -- El aviso decía QUE cambió la hora y no A CUÁL: había que abrir el partido.
    if new.hora is distinct from old.hora and v_local is not null then
        v_body := v_body || format(' Ahora es el %s %s de %s a las %s.',
            (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from v_local)::int],
            extract(day from v_local)::int,
            (array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month from v_local)::int],
            to_char(v_local, 'HH24:MI'));
    end if;

    for v_row in
        select id_jugador from public.attendees
        where id_partido = new.id
          and estado in ('pendiente', 'inscrito', 'confirmado_gps')
          and (v_club or id_jugador is distinct from new.id_organizador)
    loop
        insert into public.notifications (user_id, type, title, body, data)
        values (v_row.id_jugador, 'match_updated', 'Cambió tu partido', v_body,
                jsonb_build_object('matchId', new.id));
    end loop;

    return new;
end;
$$;

revoke all on function public.notify_match_updated() from public, anon, authenticated;
