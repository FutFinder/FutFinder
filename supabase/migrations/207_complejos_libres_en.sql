-- =============================================================
-- FutFinder migration 207: ¿qué recintos tienen esa hora libre?
-- =============================================================
-- La portada de Reservas sólo sabía responder «libre HOY»: `buscar_complejos`
-- (migraciones 74, 76 y 77) calcula la primera hora libre del día de hoy y
-- nada más. Para un selector «¿Cuándo?» (día + hora) hace falta preguntarle
-- al servidor por OTRO día y una hora concreta.
--
-- Función NUEVA y aparte, `complejos_libres_en`, en vez de reescribir
-- `buscar_complejos`: así no hay que transcribir su cuerpo (la lección de la
-- 119 y de la 205) y la versión publicada de la app sigue llamando a la de
-- siempre. Devuelve las MISMAS columnas que `buscar_complejos`, para que el
-- cliente las lea con el mismo `comoComplejoDeLista`, con dos diferencias:
--
--   · Sólo trae los recintos que tienen un bloque libre ese día (y, si se
--     pide una hora, un bloque libre que empieza justo a esa hora).
--   · `proxima_hora_libre` es esa hora (o la primera libre del día, si no se
--     pidió hora).
--
-- «Libre» es lo mismo que en `buscar_complejos` y `get_disponibilidad_cancha`:
-- dentro del horario de la cancha ese día de la semana, todavía no empezó, sin
-- una reserva `confirmada` en ese bloque y sin bloqueo del recinto.
--
-- La fecha va de hoy a 30 días; fuera de eso, o nula, se usa hoy. Permisos:
-- los mismos de `buscar_complejos` (sólo `authenticated`).
--
-- Idempotente.
-- =============================================================

create or replace function public.complejos_libres_en(
    p_fecha date default null,
    p_hora time default null,
    p_lat numeric default null,
    p_lng numeric default null,
    p_query text default null,
    p_limit integer default 50
)
returns table (
    id uuid, nombre text, descripcion text, direccion text, comuna text, region text,
    latitud numeric, longitud numeric, foto_url text, verificado_futfinder boolean,
    rating_avg numeric, rating_count integer, tipos text[], canchas_activas integer,
    desde integer, proxima_hora_libre text, distancia_km numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_hoy date := (now() at time zone 'America/Santiago')::date;
    v_dia date;
    v_dow integer;
    v_q text := nullif(trim(coalesce(p_query, '')), '');
begin
    v_dia := case
        when p_fecha is null or p_fecha < v_hoy or p_fecha > v_hoy + 30 then v_hoy
        else p_fecha
    end;
    v_dow := extract(dow from v_dia)::integer;

    return query
    with publicados as (
        select c.*
          from public.complejos c
         where c.publicado
           and (v_q is null
                or public.sin_tildes(c.nombre) ilike '%' || public.sin_tildes(v_q) || '%'
                or public.sin_tildes(coalesce(c.comuna, '')) ilike '%' || public.sin_tildes(v_q) || '%')
    ),
    canchas as (
        select k.*
          from public.canchas_reservables k
          join publicados p on p.id = k.complejo_id
         where k.activa
    ),
    bloques as (
        select k.complejo_id,
               k.id as cancha_id,
               g.hora_inicio,
               (g.hora_inicio + (k.duracion_slot_min || ' minutes')::interval)::time as hora_fin
          from canchas k
          join public.cancha_horario_reglas hr
            on hr.cancha_id = k.id and hr.dia_semana = v_dow
          cross join lateral (
              select generate_series(
                         (v_dia + hr.hora_apertura)::timestamp,
                         (v_dia + hr.hora_cierre)::timestamp
                           - (k.duracion_slot_min || ' minutes')::interval,
                         (k.duracion_slot_min || ' minutes')::interval
                     )::time as hora_inicio
          ) g
    ),
    libres as (
        select b.complejo_id, min(b.hora_inicio) as hora
          from bloques b
         where (p_hora is null or b.hora_inicio = p_hora)
           and public.inicio_de_reserva(v_dia, b.hora_inicio) > now()
           and not exists (
               select 1 from public.reservas r
                where r.cancha_id = b.cancha_id
                  and r.fecha = v_dia
                  and r.hora_inicio = b.hora_inicio
                  and r.estado = 'confirmada'
           )
           and not public.slot_bloqueado(b.cancha_id, v_dia, b.hora_inicio, b.hora_fin)
         group by b.complejo_id
    ),
    precios as (
        select k.complejo_id,
               min(least(
                   k.precio_hora,
                   coalesce((select min(t.precio) from public.cancha_tarifas t where t.cancha_id = k.id),
                            k.precio_hora)
               ))::integer as desde,
               array_agg(distinct k.tipo) as tipos,
               count(*)::integer as activas
          from canchas k
         group by k.complejo_id
    )
    select p.id,
           p.nombre,
           p.descripcion,
           p.direccion,
           p.comuna,
           p.region,
           p.latitud,
           p.longitud,
           p.foto_url,
           p.verificado_futfinder,
           p.rating_avg,
           p.rating_count,
           coalesce(pr.tipos, array[]::text[]),
           coalesce(pr.activas, 0),
           pr.desde,
           to_char(l.hora, 'HH24:MI'),
           public.distancia_km(p_lat, p_lng, p.latitud, p.longitud)
      from publicados p
      join libres l on l.complejo_id = p.id
      left join precios pr on pr.complejo_id = p.id
     order by
       public.distancia_km(p_lat, p_lng, p.latitud, p.longitud) nulls last,
       l.hora,
       p.nombre
     limit greatest(1, least(coalesce(p_limit, 50), 100));
end;
$$;

revoke all on function public.complejos_libres_en(date, time, numeric, numeric, text, integer) from public, anon;
grant execute on function public.complejos_libres_en(date, time, numeric, numeric, text, integer) to authenticated;
