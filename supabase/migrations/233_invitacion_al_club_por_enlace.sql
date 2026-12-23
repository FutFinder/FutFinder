-- =============================================================
-- 233. INVITACIÓN AL CLUB POR ENLACE
--
-- Pedido de Vicente (2026-12-23). Hoy entrar a un club exige que cada uno
-- cree su cuenta y que un administrador lo busque por @usuario (y sólo
-- aparecen los que se dejaron visibles), o que la persona pida unirse y la
-- aprueben. Un capitán con un plantel de 20 no tiene cómo mandarles «únanse
-- acá» por WhatsApp.
--
-- Diseño:
--   · `club_enlaces`: UN enlace vigente por club (`club_id` es la llave),
--     con un token aleatorio de 32 hex. Regenerarlo cambia el token y el
--     enlace anterior deja de servir: así un enlace que se filtró se corta.
--   · Quién lo ve, lo crea o lo regenera: quien puede invitar en el club
--     (`tiene_permiso_de_club(club, uid, 'invite')`: admin, o el permiso
--     delegado de la 119). La tabla no se lee directo: RLS sin políticas y
--     sin grants; todo pasa por las funciones de abajo.
--   · `club_por_enlace(token)`: lo público del club que invita (nombre, foto,
--     comuna, modalidad, categoría, integrantes) para mostrar «Te invitaron
--     a…» ANTES de tener cuenta. Es lo mismo que ya se lee sin sesión en
--     `clubs` (anon tiene SELECT y `clubs_read` es `true`), más el conteo.
--     Por eso va también para `anon`.
--   · `unirse_al_club_por_enlace(token)`: mete a quien llama como 'jugador'.
--     Los topes NO se repiten acá: los disparadores de `club_members` ya los
--     hacen cumplir para cualquier inserción (`check_user_club_limit`, 3
--     clubes; `check_club_limits`, 15 o 26 integrantes) y su mensaje llega
--     tal cual. El aviso «se unió» también lo manda su disparador. Si ya es
--     integrante, contesta ok sin hacer nada. Si tenía una solicitud
--     pendiente en ese club, se borra (sin esto quedaba colgando).
--
-- Funciones `security definer` con `search_path = public`; ejecutables por
-- `authenticated` (y `club_por_enlace` también por `anon`). El disparador
-- `anon_nace_sin_llaves` (115) les quita `public` y `anon` al nacer; el grant
-- de abajo a `anon` es explícito y deliberado.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create table if not exists public.club_enlaces (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  token text not null unique,
  creado_por uuid references auth.users(id) on delete set null,
  creado_at timestamptz not null default now()
);

alter table public.club_enlaces enable row level security;
revoke all on public.club_enlaces from public, anon, authenticated;

create or replace function public._club_token_nuevo()
returns text
language sql
volatile
set search_path = public
as $$ select replace(gen_random_uuid()::text, '-', '') $$;

revoke all on function public._club_token_nuevo() from public, anon, authenticated;

-- El enlace vigente (lo crea si no hay). `p_regenerar` corta el anterior.
create or replace function public.enlace_de_invitacion_club(p_club_id uuid, p_regenerar boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_token text;
begin
  if v_uid is null then raise exception 'Inicia sesión para invitar' using errcode = '42501'; end if;
  if not public.tiene_permiso_de_club(p_club_id, v_uid, 'invite') then
    raise exception 'No tienes permiso para invitar en este club' using errcode = '42501';
  end if;

  if p_regenerar then
    insert into public.club_enlaces (club_id, token, creado_por)
    values (p_club_id, public._club_token_nuevo(), v_uid)
    on conflict (club_id) do update
      set token = excluded.token, creado_por = excluded.creado_por, creado_at = now()
    returning token into v_token;
    return v_token;
  end if;

  select token into v_token from public.club_enlaces where club_id = p_club_id;
  if v_token is null then
    insert into public.club_enlaces (club_id, token, creado_por)
    values (p_club_id, public._club_token_nuevo(), v_uid)
    on conflict (club_id) do nothing
    returning token into v_token;
    if v_token is null then
      select token into v_token from public.club_enlaces where club_id = p_club_id;
    end if;
  end if;
  return v_token;
end $$;

revoke all on function public.enlace_de_invitacion_club(uuid, boolean) from public, anon;
grant execute on function public.enlace_de_invitacion_club(uuid, boolean) to authenticated;

-- Lo que se muestra del club en «Te invitaron a…». NULL si el token no sirve.
create or replace function public.club_por_enlace(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', c.id,
    'nombre', c.nombre,
    'foto_url', c.foto_url,
    'comuna', c.comuna,
    'region', c.region,
    'modalidad', c.modalidad,
    'categoria', c.categoria,
    'tema', c.tema,
    'integrantes', (select count(*) from public.club_members m where m.club_id = c.id and not m.congelado),
    'ya_soy_integrante', exists (
      select 1 from public.club_members m where m.club_id = c.id and m.user_id = auth.uid()
    )
  )
  from public.club_enlaces e
  join public.clubs c on c.id = e.club_id
  where e.token = p_token
    and length(coalesce(p_token, '')) = 32
$$;

revoke all on function public.club_por_enlace(text) from public;
grant execute on function public.club_por_enlace(text) to anon, authenticated;

create or replace function public.unirse_al_club_por_enlace(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_club uuid;
begin
  if v_uid is null then raise exception 'Inicia sesión para unirte' using errcode = '42501'; end if;

  select club_id into v_club from public.club_enlaces
   where token = p_token and length(coalesce(p_token, '')) = 32;
  if v_club is null then
    return jsonb_build_object('ok', false, 'reason', 'Este enlace ya no sirve. Pídele uno nuevo a quien te invitó.');
  end if;

  if exists (select 1 from public.club_members where club_id = v_club and user_id = v_uid) then
    return jsonb_build_object('ok', true, 'club_id', v_club, 'ya_era', true);
  end if;

  -- Los topes (3 clubes por persona, integrantes por plan) los hacen cumplir
  -- los disparadores de `club_members`; su mensaje sube tal cual.
  insert into public.club_members (club_id, user_id, rol) values (v_club, v_uid, 'jugador');

  -- Una solicitud pendiente en este club ya no tiene sentido. Se borra: darla
  -- por aprobada dispararía `handle_club_request_approved`, que vuelve a
  -- insertar en `club_members` y chocaría con la fila recién puesta.
  delete from public.club_join_requests
   where club_id = v_club and user_id = v_uid and status = 'pending';

  return jsonb_build_object('ok', true, 'club_id', v_club, 'ya_era', false);
end $$;

revoke all on function public.unirse_al_club_por_enlace(text) from public, anon;
grant execute on function public.unirse_al_club_por_enlace(text) to authenticated;
