-- =============================================================
-- 232. CATEGORÍA DEL PARTIDO Y DEL CLUB: MASCULINO, MIXTO O FEMENINO
--
-- Pedido de Vicente (2026-12-23): poder filtrar partidos por masculino,
-- mixto o femenino, y que el club diga lo mismo al crearlo. Una jugadora no
-- tenía cómo saber si un partido abierto era mixto o si iba a ser la única.
--
--   · `matches.categoria` y `clubs.categoria`: 'masculino' | 'mixto' |
--     'femenino', o NULL. NULL es «sin definir»: lo que ya existía no se
--     etiqueta a ciegas (decir «mixto» de una pichanga que no lo es sería
--     peor que no decir nada). La app la pide al publicar y al crear un club.
--   · `publicar_partido_con_asientos` (última versión: 187, comparada con la
--     desplegada el 2026-12-23: idéntica) suma `categoria` al insert. Nada
--     más cambia: mismo `security invoker`, `search_path`, `revoke` y `grant`.
--   · `matches` y `clubs` tienen privilegios POR COLUMNA para `authenticated`
--     (insert/update): sin el grant, la columna nueva no se podría escribir
--     desde la app (crear el club, editar el partido o el club).
--   · Índice parcial para el filtro de la búsqueda de partidos.
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

alter table public.matches add column if not exists categoria text;
alter table public.clubs add column if not exists categoria text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'matches_categoria_valida') then
    alter table public.matches add constraint matches_categoria_valida
      check (categoria is null or categoria in ('masculino', 'mixto', 'femenino'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clubs_categoria_valida') then
    alter table public.clubs add constraint clubs_categoria_valida
      check (categoria is null or categoria in ('masculino', 'mixto', 'femenino'));
  end if;
end $$;

grant insert (categoria), update (categoria) on public.matches to authenticated;
grant insert (categoria), update (categoria) on public.clubs to authenticated;
-- La lectura no necesita grant: las dos tablas tienen SELECT a nivel de tabla.

create index if not exists matches_categoria_abiertos_idx
  on public.matches (categoria, hora)
  where estado in ('abierto', 'lleno');

create or replace function public.publicar_partido_con_asientos(p_partido jsonb, p_asientos jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_total integer := (p_partido->>'jugadores_total')::integer;
  v_token uuid := nullif(p_partido->>'client_token', '')::uuid;
  v_id uuid;
  v_libres integer;
  r public.matches;
begin
  if v_uid is null then raise exception 'ASIENTO_NO_AUTENTICADO'; end if;
  if v_total is null or v_total < 2 or v_total > 31 then raise exception 'ASIENTO_TOTAL_INVALIDO'; end if;

  if v_token is not null then
    select id into v_id from public.matches where client_token = v_token and id_organizador = v_uid;
    if found then
      return jsonb_build_object('match', (select to_jsonb(x) from public.matches x where x.id = v_id), 'duplicate', true);
    end if;
  end if;

  -- Cada confirmado es un amigo o un nombre. Un nombre vacío o genérico lo
  -- rechaza `_asiento_nombre_limpio` más abajo, y un amigo sin cuenta,
  -- `_asiento_sentar_amigo`.
  if jsonb_typeof(coalesce(p_asientos, '[]'::jsonb)) <> 'array' then raise exception 'ASIENTO_TIPO_INVALIDO'; end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_asientos, '[]'::jsonb)) a
     where coalesce(a->>'tipo', '') not in ('amigo', 'nombre')
  ) then
    raise exception 'ASIENTO_SIN_IDENTIFICAR';
  end if;

  r := jsonb_populate_record(null::public.matches, p_partido);

  insert into public.matches (
    id_organizador, titulo, region, comuna, cancha_nombre, direccion, latitud, longitud, hora,
    cupos_totales, cupos_disponibles, precio_cuota, nivel, descripcion, duracion_min, aprobacion,
    min_trust_score, modalidad, edad_min, edad_max, recordatorio_1h, pedir_asistencia, client_token,
    categoria
  ) values (
    v_uid, r.titulo, r.region, r.comuna, r.cancha_nombre, r.direccion, r.latitud, r.longitud, r.hora,
    v_total - 1, v_total - 1, coalesce(r.precio_cuota, 0), coalesce(r.nivel, 'recreativo'), r.descripcion,
    coalesce(r.duracion_min, 90), coalesce(r.aprobacion, 'inmediata'), coalesce(r.min_trust_score, 0),
    r.modalidad, r.edad_min, r.edad_max, coalesce(r.recordatorio_1h, true), coalesce(r.pedir_asistencia, true),
    v_token,
    r.categoria
  ) returning id into v_id;

  perform public.asientos_armar(v_id, coalesce(p_asientos, '[]'::jsonb));

  -- Un partido se publica para buscar gente: tiene que quedar al menos un
  -- asiento libre.
  select cupos_disponibles into v_libres from public.matches where id = v_id;
  if coalesce(v_libres, 0) < 1 then raise exception 'ASIENTO_SIN_LIBRES'; end if;

  return jsonb_build_object('match', (select to_jsonb(x) from public.matches x where x.id = v_id), 'duplicate', false);
end $$;

revoke all on function public.publicar_partido_con_asientos(jsonb, jsonb) from public, anon;
grant execute on function public.publicar_partido_con_asientos(jsonb, jsonb) to authenticated;
