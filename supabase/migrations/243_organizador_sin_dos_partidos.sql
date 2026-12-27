-- 243. Quien organiza no queda con dos partidos a la misma hora (auditoría 61).
--
-- `tg_enforce_join_rules` deja pasar la fila del organizador y
-- `tg_reprogramar_mira_la_agenda` (123) lo excluye: se podía publicar dos
-- veces a la misma hora, o mover el partido propio encima de otro.
--
-- Se mira la misma nómina y los mismos estados que para cualquier jugador.
-- Sólo partidos normales (los de clubes no sientan solo al organizador) y
-- sólo cuando quien escribe es el organizador. Los choques que ya existan no
-- se tocan: el control salta al publicar o al cambiar hora o duración.
-- Idempotente.

create or replace function public.tg_organizador_sin_dos_partidos()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.challenge_proposal_id is not null
       or new.estado = 'cancelado'
       -- Sólo lo que pide una persona desde la app (ver la 242).
       or coalesce(current_setting('role', true), '') <> 'authenticated'
       or auth.uid() is distinct from new.id_organizador then
        return new;
    end if;
    if tg_op = 'UPDATE' then
        if new.hora is not distinct from old.hora
           and new.duracion_min is not distinct from old.duracion_min then
            return new;
        end if;
    end if;

    -- El mismo bloqueo por jugador que usan las inscripciones (109).
    perform pg_advisory_xact_lock(107, hashtext(new.id_organizador::text));

    if exists (
        select 1
          from public.attendees a
          join public.matches m on m.id = a.id_partido
         where a.id_jugador = new.id_organizador
           and a.estado in ('inscrito', 'confirmado_gps')
           and m.id <> new.id
           and m.estado = any (public.estados_que_ocupan_horario())
           -- Un reintento de «Publicar» llega con el mismo token: eso es un
           -- duplicado (lo resuelve el índice único), no un choque.
           and (tg_op = 'UPDATE' or new.client_token is null
                or m.client_token is distinct from new.client_token)
           and new.hora < m.hora + make_interval(mins => coalesce(m.duracion_min, 90))
           and m.hora < new.hora + make_interval(mins => coalesce(new.duracion_min, 90))
    ) then
        raise exception
          'Ya tienes otro partido a esa hora. Elige otro horario, o cancela o sal de ese partido primero (CHOQUE_AGENDA_ORGANIZADOR)';
    end if;
    return new;
end;
$$;

revoke all on function public.tg_organizador_sin_dos_partidos() from public, anon, authenticated;

drop trigger if exists tg_matches_organizador_agenda on public.matches;
create trigger tg_matches_organizador_agenda
    before insert or update of hora, duracion_min on public.matches
    for each row
    execute function public.tg_organizador_sin_dos_partidos();
