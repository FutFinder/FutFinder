-- =============================================================
-- 212. GALERÍA DE TROFEOS (PREMIUM)
--
-- Quinta etapa del Premium de clubes
-- (docs/memoria/decisiones/2026-12-01-premium-de-clubes.md).
--
-- Fotos de los trofeos reales que ganó el club, con un nombre («Copa
-- Ñuñoa 2026»), una línea opcional («Campeones invictos») y la fecha.
--
-- DÓNDE VAN LAS FOTOS: en el bucket `club-gallery`, bajo
-- `<club_id>/trofeos/`. Sus políticas de Storage ya miran la primera
-- carpeta del nombre y sólo dejan subir y borrar a los administradores de
-- ese club; no hay que tocarlas.
--
-- QUIÉN: los administradores agregan y quitan trofeos, sólo con el club en
-- Premium. Cualquier persona con sesión ve los trofeos de un club Premium:
-- es la vitrina del club. Sin Premium la tabla no devuelve nada (la RLS
-- mira el plan) y nada se borra: vuelven al reactivar.
--
-- PRIVILEGIOS POR COLUMNA: `authenticated` inserta sólo las columnas que
-- escribe la app y no actualiza nada (un trofeo mal cargado se borra y se
-- vuelve a subir). `anon` no tiene nada. Tope de 60 trofeos por club.
--
-- Idempotente: seguro de re-ejecutar.
-- Pruebas: supabase/tests/212_galeria_de_trofeos_test.sql
-- =============================================================

create table if not exists public.club_trofeos (
    id          uuid primary key default gen_random_uuid(),
    club_id     uuid not null references public.clubs(id) on delete cascade,
    foto_url    text not null,
    titulo      text not null,
    descripcion text,
    fecha       date,
    created_by  uuid references auth.users(id) on delete set null default auth.uid(),
    created_at  timestamptz not null default now()
);

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'club_trofeos_titulo_check') then
        alter table public.club_trofeos add constraint club_trofeos_titulo_check
            check (length(btrim(titulo)) between 1 and 60);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'club_trofeos_descripcion_check') then
        alter table public.club_trofeos add constraint club_trofeos_descripcion_check
            check (descripcion is null or length(descripcion) <= 140);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'club_trofeos_foto_check') then
        -- La foto tiene que estar en la carpeta de trofeos del MISMO club.
        alter table public.club_trofeos add constraint club_trofeos_foto_check
            check (foto_url like '%/club-gallery/' || club_id::text || '/trofeos/%');
    end if;
end;
$$;

create index if not exists club_trofeos_club on public.club_trofeos (club_id, fecha desc nulls last, created_at desc);

alter table public.club_trofeos enable row level security;
revoke all on public.club_trofeos from public, anon, authenticated;
grant select, delete on public.club_trofeos to authenticated;
grant insert (club_id, foto_url, titulo, descripcion, fecha, created_by) on public.club_trofeos to authenticated;

comment on table public.club_trofeos is
    'Galería de Trofeos del club (Premium, 212). Fotos en club-gallery/<club>/trofeos/. Sólo admins agregan y quitan; sin Premium la RLS no devuelve nada.';

drop policy if exists club_trofeos_select on public.club_trofeos;
create policy club_trofeos_select on public.club_trofeos
    for select to authenticated
    using (exists (select 1 from public.clubs c where c.id = club_trofeos.club_id and c.plan = 'premium'));

drop policy if exists club_trofeos_insert on public.club_trofeos;
create policy club_trofeos_insert on public.club_trofeos
    for insert to authenticated
    with check (
        created_by = (select auth.uid())
        and exists (select 1 from public.clubs c where c.id = club_trofeos.club_id and c.plan = 'premium')
        and exists (select 1 from public.club_members m
                     where m.club_id = club_trofeos.club_id
                       and m.user_id = (select auth.uid())
                       and m.rol = 'admin')
    );

drop policy if exists club_trofeos_delete on public.club_trofeos;
create policy club_trofeos_delete on public.club_trofeos
    for delete to authenticated
    using (exists (select 1 from public.club_members m
                    where m.club_id = club_trofeos.club_id
                      and m.user_id = (select auth.uid())
                      and m.rol = 'admin'));

-- Tope por club. Se serializa por club para que dos altas a la vez no se
-- pasen las dos.
create or replace function public.club_trofeos_tope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    perform pg_advisory_xact_lock(hashtext('club_trofeos:' || new.club_id::text));
    if (select count(*) from public.club_trofeos where club_id = new.club_id) >= 60 then
        raise exception 'La galería llegó al máximo de 60 trofeos' using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

revoke all on function public.club_trofeos_tope() from public, anon, authenticated;

drop trigger if exists trg_club_trofeos_tope on public.club_trofeos;
create trigger trg_club_trofeos_tope
    before insert on public.club_trofeos
    for each row execute function public.club_trofeos_tope();
