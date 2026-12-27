-- =============================================================
-- FutFinder — 259: borrar un club con integrantes.
-- El candado del último administrador (111) no distinguía el borrado del club
-- entero: si la fila del admin caía antes que las demás, abortaba. Mira la
-- misma marca que ya pone `delete_club_as_admin` (254).
-- =============================================================

create or replace function public.el_club_no_se_queda_sin_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- Se está borrando el club entero (`delete_club_as_admin`): el orden en que
    -- caen las filas no puede decidir si el borrado aborta.
    if coalesce(current_setting('futfinder.borrando_club', true), '') = 'si' then
        return old;
    end if;

    -- Sólo importa cuando el que se va es admin.
    if old.rol <> 'admin' then
        return old;
    end if;

    -- El club ya no existe: esto es el cascade de borrarlo, no una baja.
    -- Sin esta salida, borrar un club con nómina se bloquearía a sí mismo.
    if not exists (select 1 from public.clubs where id = old.club_id) then
        return old;
    end if;

    -- Era el último miembro: el club se borra solo
    -- (`trg_auto_delete_empty_club`) y no hay nadie a quien dejar huérfano.
    if not exists (
        select 1 from public.club_members m
         where m.club_id = old.club_id and m.id <> old.id
    ) then
        return old;
    end if;

    if not exists (
        select 1 from public.club_members m
         where m.club_id = old.club_id and m.id <> old.id and m.rol = 'admin'
    ) then
        raise exception 'El club se quedaría sin administrador: nombra a otro o saca a los demás antes de salir';
    end if;

    return old;
end;
$$;
