-- =============================================================
-- FutFinder migration 244: quitar la administración de un club
-- =============================================================
-- Auditoría profunda, #89.
--
-- `club_members_update` deja a cualquier administrador escribir el `rol` de
-- cualquier integrante, incluidos los otros administradores. La app no lo
-- ofrecía; al empezar a ofrecerlo hay que fijar las dos reglas acá:
--
--   1. A OTRO administrador sólo le quita la administración quien creó el
--      club (`clubs.created_by`). Es la regla más conservadora: con «cualquier
--      admin», el recién nombrado podía dejar fuera al resto.
--   2. Un club con integrantes no se queda sin administrador. El disparador
--      de la 111 sólo miraba el DELETE; por UPDATE el único admin podía
--      bajarse a jugador y dejar el club huérfano.
--
-- La regla 1 mira `current_user`: sólo alcanza a las escrituras directas de la
-- app. Las funciones `security definer` (ceder, pausa del plan, borrar la
-- cuenta) corren como su dueño y siguen igual. Por eso este disparador NO es
-- `security definer`.
--
-- Idempotente.
-- =============================================================

create or replace function public.club_quitar_admin_solo_el_creador()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    if current_user in ('authenticated', 'anon')
       and old.rol = 'admin' and new.rol <> 'admin'
       and old.user_id is distinct from auth.uid()
       and not exists (
           select 1 from public.clubs c
            where c.id = old.club_id and c.created_by = auth.uid()
       )
    then
        raise exception 'Solo quien creó el club puede quitarle la administración a otro administrador'
            using errcode = 'insufficient_privilege';
    end if;
    return new;
end;
$$;

drop trigger if exists trg_club_quitar_admin_solo_el_creador on public.club_members;
create trigger trg_club_quitar_admin_solo_el_creador
    before update of rol on public.club_members
    for each row execute function public.club_quitar_admin_solo_el_creador();

-- Diferido: `transfer_club_admin` baja primero a uno y después sube al otro,
-- así que la regla se comprueba al terminar la transacción.
create or replace function public.el_club_conserva_un_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if exists (select 1 from public.club_members m where m.club_id = old.club_id)
       and not exists (
           select 1 from public.club_members m
            where m.club_id = old.club_id and m.rol = 'admin'
       )
    then
        raise exception 'El club se quedaría sin administrador: nombra a otro antes'
            using errcode = 'check_violation';
    end if;
    return null;
end;
$$;

revoke all on function public.el_club_conserva_un_admin() from public, anon, authenticated;

drop trigger if exists trg_el_club_conserva_un_admin on public.club_members;
create constraint trigger trg_el_club_conserva_un_admin
    after update of rol on public.club_members
    deferrable initially deferred
    for each row
    when (old.rol = 'admin' and new.rol <> 'admin')
    execute function public.el_club_conserva_un_admin();
