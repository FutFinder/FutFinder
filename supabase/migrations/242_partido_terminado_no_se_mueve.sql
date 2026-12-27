-- 242. Un partido que ya terminó no cambia de fecha, hora ni duración
-- (auditoría 60).
--
-- El control de «la hora ya pasó» (`trg_match_future_only`) sólo corre al
-- crear: el organizador podía llevar al futuro un partido ya jugado, con la
-- misma nómina, y después marcar ausentes a los inscritos.
--
-- Disparador aparte: no redefine `tg_reprogramar_mira_la_agenda` (123). Se
-- mira el ajuste `role` y no `current_user`, porque dentro de una RPC
-- `security definer` (`responder_cambio_partido`) `current_user` es el dueño
-- pero `role` sigue siendo `authenticated`. El SQL de mantenimiento y los
-- procesos del servidor quedan libres.
--
-- El nombre lleva «a_» para correr antes que los otros controles de agenda.
-- No toca datos. Idempotente.

create or replace function public.tg_partido_terminado_no_se_mueve()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if coalesce(current_setting('role', true), '') <> 'authenticated' then return new; end if;
    if new.hora is not distinct from old.hora
       and new.duracion_min is not distinct from old.duracion_min then
        return new;
    end if;
    if old.hora + make_interval(mins => coalesce(old.duracion_min, 90)) <= now() then
        -- Frase en español para las versiones de la app sin traducción, y
        -- código para las nuevas.
        raise exception
          'Este partido ya terminó: no se puede cambiar su fecha, hora ni duración (PARTIDO_TERMINADO)';
    end if;
    return new;
end;
$$;

revoke all on function public.tg_partido_terminado_no_se_mueve() from public, anon, authenticated;

drop trigger if exists tg_matches_a_terminado on public.matches;
create trigger tg_matches_a_terminado
    before update of hora, duracion_min on public.matches
    for each row
    execute function public.tg_partido_terminado_no_se_mueve();
