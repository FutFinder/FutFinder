-- =============================================================
-- 287. EL DÍA A DÍA DE LOS RECINTOS
--
--   · Los archivos del recinto siguen los mismos permisos que su ficha y
--     sus canchas.
--   · Una reserva cuyo organizador ya no tiene cuenta sigue en la agenda.
--   · Una hora ocupada no se ocupa dos veces, ni a la vez que se paga.
--   · Queda quién canceló una reserva y por qué, y se avisa también a los
--     invitados que no habían respondido.
--   · Solicitudes: una ya contactada no se repite, y atenderlas no gasta el
--     límite de quien las corrige.
--   · Al dueño se le avisa cuando se aprueba su recinto y cuando cambia el
--     acuerdo de pagos.
--
-- Pruebas: supabase/tests/287_el_dia_a_dia_de_los_recintos_test.sql
-- =============================================================

-- ── Archivos ─────────────────────────────────────────────────
alter policy complejo_fotos_admin_upload on storage.objects with check (
  bucket_id = 'complejo-fotos' and public.puede_en_complejo(((storage.foldername(name))[1])::uuid,
    case when (storage.foldername(name))[2] = 'canchas' then 'canchas' else 'ficha' end));
alter policy complejo_fotos_admin_update on storage.objects using (
  bucket_id = 'complejo-fotos' and public.puede_en_complejo(((storage.foldername(name))[1])::uuid,
    case when (storage.foldername(name))[2] = 'canchas' then 'canchas' else 'ficha' end));
alter policy complejo_fotos_admin_delete on storage.objects using (
  bucket_id = 'complejo-fotos' and public.puede_en_complejo(((storage.foldername(name))[1])::uuid,
    case when (storage.foldername(name))[2] = 'canchas' then 'canchas' else 'ficha' end));

-- ── Dos pasos: se pide el código, no se dice «no administras» ─
create or replace function public._exigir_mfa_si_administro()
returns void language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if exists (select 1 from public.complejo_admins x where x.user_id = auth.uid()) then
    perform public._exigir_mfa_staff();
  end if;
end;
$function$;
revoke all on function public._exigir_mfa_si_administro() from public, anon, authenticated;

-- ── Quién canceló y por qué ──────────────────────────────────
-- Tabla aparte: los participantes leen `reservas` y esto es del recinto.
create table if not exists public.reserva_cancelaciones (
  reserva_id uuid primary key references public.reservas(id) on delete cascade,
  cancelada_por uuid references public.profiles(id) on delete set null,
  por_recinto boolean not null default false,
  motivo text,
  created_at timestamptz not null default now()
);
create index if not exists reserva_cancelaciones_por_idx on public.reserva_cancelaciones (cancelada_por);
alter table public.reserva_cancelaciones enable row level security;
revoke all on public.reserva_cancelaciones from anon, authenticated;
comment on table public.reserva_cancelaciones is 'Quién canceló cada reserva y el motivo. Sólo la leen las RPC del recinto (287).';

CREATE OR REPLACE FUNCTION public.admin_agenda_complejo(p_complejo_id uuid, p_fecha date)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_reservas json;
    v_bloqueos json;
    v_resumen json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();
    if not public.es_admin_complejo(p_complejo_id) then
        raise exception 'No administras este complejo';
    end if;

    select coalesce(json_agg(x order by x.hora_inicio, x.cancha_nombre), '[]'::json)
      into v_reservas
      from (
          select r.id,
                 r.cancha_id,
                 k.nombre                      as cancha_nombre,
                 k.tipo                        as cancha_tipo,
                 -- `fecha` en cada reserva y no solo en la raíz de la
                 -- respuesta: sin ella el cliente no puede saber si el
                 -- partido ya terminó. Ver el encabezado.
                 to_char(r.fecha, 'YYYY-MM-DD')    as fecha,
                 to_char(r.hora_inicio, 'HH24:MI') as hora_inicio,
                 to_char(r.hora_fin, 'HH24:MI')    as hora_fin,
                 r.estado,
                 r.modalidad,
                 r.medio_pago,
                 r.precio_total,
                 -- Qué tiene que preparar el recinto. No es un detalle
                 -- contable: es la razón por la que la función sirve. Si el
                 -- recinto se entera de que tenía que prestar un balón
                 -- cuando el partido ya empezó, deja de usarla.
                 coalesce((select json_agg(json_build_object('nombre', rc.nombre, 'precio', rc.precio)
                                           order by rc.nombre)
                             from public.reserva_cobros rc where rc.reserva_id = r.id), '[]'::json) as cobros,
                 r.precio_cancha,
                 coalesce((select sum(rc.precio) from public.reserva_cobros rc
                            where rc.reserva_id = r.id), 0) as total_cobros,
                 -- Desglose de la comisión (migración 62). `left join`
                 -- porque una reserva anterior a esa migración no tiene
                 -- fila: en producción no existe ninguna, pero no se
                 -- asume que no exista.
                 coalesce(c.base, r.precio_total)                        as comision_base,
                 coalesce(c.monto, 0)                                    as comision,
                 public.descuento_de_reserva(r.id) as descuento_pasarela, coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id) as neto,
                 r.es_desafio_club,
                 r.n_jugadores,
                 -- Contacto del organizador, solo dentro de la ventana
                 -- (migración 67). Se filtra acá ADEMÁS de en la policy
                 -- porque esta función es `security definer` y se salta la
                 -- RLS: sin este `case`, el recinto vería el teléfono para
                 -- siempre.
                 case when public.contacto_visible(r.id) then ct.nombre end   as contacto_nombre,
                 case when public.contacto_visible(r.id) then ct.telefono end as contacto_telefono,
                 p.username                    as organizador_username,
                 p.foto_url                    as organizador_foto_url,
                 -- Agregado, nunca la lista: el recinto necesita saber
                 -- si esto se va a completar, no quiénes son.
                 -- 248: cupos y partes pagadas, no invitados y aceptados.
                 -- Los nombres viejos cambian de contenido para que la app ya
                 -- instalada deje de decir «1 de 1 pagaron».
                 pr.partes_total                                        as participantes_total,
                 pr.partes_pagadas                                      as participantes_aceptados,
                 pr.partes_total,
                 pr.partes_pagadas,
                 r.cancelada_at
            from public.reservas r
            join public.canchas_reservables k on k.id = r.cancha_id
            left join public.profiles p            on p.id = r.organizador_id
           cross join lateral public.partes_de_reserva(r.id) pr
            left join public.reserva_comisiones c on c.reserva_id = r.id
            left join public.reserva_contacto ct  on ct.reserva_id = r.id
           where k.complejo_id = p_complejo_id
             and r.fecha = p_fecha
             and r.estado in ('confirmada', 'armando', 'procesando', 'cancelada')
      ) x;

    select coalesce(json_agg(y order by y.hora_inicio, y.cancha_nombre), '[]'::json)
      into v_bloqueos
      from (
          select b.id,
                 b.cancha_id,
                 k.nombre                      as cancha_nombre,
                 to_char(b.hora_inicio, 'HH24:MI') as hora_inicio,
                 to_char(b.hora_fin, 'HH24:MI')    as hora_fin,
                 b.motivo,
                 -- `externo` significa que la cancha SÍ se va a usar: hay
                 -- gente que va a llegar y quien abre el recinto tiene que
                 -- saberlo. Sin monto ni comisión, porque no pasó por la app.
                 b.tipo,
                 b.contacto_nombre,
                 b.contacto_telefono
            from public.cancha_bloqueos b
            join public.canchas_reservables k on k.id = b.cancha_id
           where k.complejo_id = p_complejo_id
             and b.fecha = p_fecha
      ) y;

    select json_build_object(
               'reservas_confirmadas', count(*) filter (where r.estado = 'confirmada'),
               'reservas_en_curso',    count(*) filter (where r.estado in ('armando', 'procesando')),
               'reservas_canceladas',  count(*) filter (where r.estado = 'cancelada'),
               -- Solo lo confirmado suma plata: lo que está armando
               -- todavía no es un peso de nadie.
               'monto_confirmado',     coalesce(sum(r.precio_total) filter (where r.estado = 'confirmada'), 0),
               -- Solo las confirmadas pagan comisión: una cancelada no
               -- cobra nada, sin importar quién canceló ni cuándo. Por
               -- eso no hace falta borrar el monto al cancelar — queda
               -- congelado y simplemente no se suma.
               'comision_confirmada',  coalesce(sum(cc.monto) filter (where r.estado = 'confirmada'), 0),
               'descuento_confirmado', coalesce(sum(public.descuento_de_reserva(r.id)) filter (where r.estado = 'confirmada'), 0), 'neto_confirmado',      coalesce(sum(coalesce(cc.base, r.precio_total) - coalesce(cc.monto, 0) - public.descuento_de_reserva(r.id))
                                                filter (where r.estado = 'confirmada'), 0),
               'bloqueos', (select count(*) from public.cancha_bloqueos b
                             join public.canchas_reservables k2 on k2.id = b.cancha_id
                            where k2.complejo_id = p_complejo_id and b.fecha = p_fecha),
               'canchas_activas', (select count(*) from public.canchas_reservables
                                    where complejo_id = p_complejo_id and activa),
               'canchas_total', (select count(*) from public.canchas_reservables
                                  where complejo_id = p_complejo_id)
           )
      into v_resumen
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
      left join public.reserva_comisiones cc on cc.reserva_id = r.id
     where k.complejo_id = p_complejo_id
       and r.fecha = p_fecha;

    return json_build_object(
        'ok', true,
        'fecha', to_char(p_fecha, 'YYYY-MM-DD'),
        'resumen', v_resumen,
        'reservas', v_reservas,
        'bloqueos', v_bloqueos
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reserva_detalle(p_reserva_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_cancha_id uuid;
    v_out json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();

    select cancha_id into v_cancha_id from public.reservas where id = p_reserva_id;

    if v_cancha_id is null or not public.es_admin_cancha(v_cancha_id) then
        raise exception 'Esa reserva no es de un recinto que administres';
    end if;

    select json_build_object(
               'ok', true,
               'id', r.id,
               'cancha_id', r.cancha_id,
               'cancha_nombre', k.nombre,
               'cancha_tipo', k.tipo,
               'complejo_id', k.complejo_id,
               'fecha', to_char(r.fecha, 'YYYY-MM-DD'),
               'hora_inicio', to_char(r.hora_inicio, 'HH24:MI'),
               'hora_fin', to_char(r.hora_fin, 'HH24:MI'),
               'estado', r.estado,
               'modalidad', r.modalidad,
               'medio_pago', r.medio_pago,
               'precio_total', r.precio_total,
               'precio_cancha', r.precio_cancha,
               'cobros', coalesce((select json_agg(json_build_object('nombre', rc.nombre, 'precio', rc.precio)
                                                   order by rc.nombre)
                                     from public.reserva_cobros rc where rc.reserva_id = r.id), '[]'::json),
               'total_cobros', coalesce((select sum(rc.precio) from public.reserva_cobros rc
                                          where rc.reserva_id = r.id), 0),
               -- El desglose que el recinto ve al abrir la reserva:
               -- bruto, comisión y neto. Los tres con IVA incluido;
               -- `comision_iva_tasa` va para que el recinto pueda
               -- separarlo en su contabilidad.
               'comision_base', coalesce(c.base, r.precio_total),
               'comision', coalesce(c.monto, 0),
               'comision_tasa', c.tasa,
               'comision_iva_tasa', c.iva_tasa,
               'descuento_pasarela', public.descuento_de_reserva(r.id), 'neto', coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id),
               'n_jugadores', r.n_jugadores,
               -- Sin `cuota` desde la 205: en `jugadores` la cuota ya trae el
               -- cargo por servicio, y el recinto podría deducirlo. El cargo es
               -- entre FutFinder y el jugador; ninguna pantalla del recinto la
               -- leía.
               'es_desafio_club', r.es_desafio_club,
               -- Ver la nota de la agenda: el filtro va acá además de
               -- en la policy, porque esto es `security definer`.
               'contacto_nombre', case when public.contacto_visible(r.id) then ct.nombre end,
               'contacto_telefono', case when public.contacto_visible(r.id) then ct.telefono end,
               'contacto_visible', public.contacto_visible(r.id),
               'organizador_username', p.username,
               'organizador_foto_url', p.foto_url,
               'created_at', r.created_at,
               'confirmada_at', r.confirmada_at,
               'cancelada_at', r.cancelada_at,
               'cancelacion_estado', r.cancelacion_estado,
               -- 287: el motivo y el usuario sólo si canceló el recinto. Lo
               -- que escribió un jugador es para su grupo.
               'cancelacion', (select json_build_object(
                                        'por_recinto', rx.por_recinto,
                                        'usuario', case when rx.por_recinto then px.username end,
                                        'motivo', case when rx.por_recinto then rx.motivo end)
                                 from public.reserva_cancelaciones rx
                                 left join public.profiles px on px.id = rx.cancelada_por
                                where rx.reserva_id = r.id),
               -- 248: cupos y partes pagadas (ver la agenda).
               'participantes_total', pr.partes_total,
               'participantes_aceptados', pr.partes_pagadas,
               'partes_total', pr.partes_total,
               'partes_pagadas', pr.partes_pagadas,
               'participantes_pendientes', (select count(*) from public.reserva_participantes rp
                                             where rp.reserva_id = r.id and rp.estado = 'pendiente')
           )
      into v_out
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
      left join public.profiles p            on p.id = r.organizador_id
     cross join lateral public.partes_de_reserva(r.id) pr
      left join public.reserva_comisiones c on c.reserva_id = r.id
      left join public.reserva_contacto ct  on ct.reserva_id = r.id
     where r.id = p_reserva_id;

    return v_out;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_calendario_cancha(p_cancha_id uuid, p_fecha date)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_cancha public.canchas_reservables;
    v_dow integer;
    v_slot_min integer;
    v_slots json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();
    if not public.es_admin_cancha(p_cancha_id) then
        raise exception 'No administras esta cancha';
    end if;

    select * into v_cancha from public.canchas_reservables where id = p_cancha_id;
    if v_cancha is null then
        return json_build_object('ok', false, 'reason', 'Cancha no existe');
    end if;

    v_dow := extract(dow from p_fecha)::integer;
    v_slot_min := v_cancha.duracion_slot_min;

    select coalesce(json_agg(s order by s.hora_inicio), '[]'::json)
      into v_slots
      from (
          select to_char(g.hora_inicio, 'HH24:MI') as hora_inicio,
                 to_char(g.hora_fin, 'HH24:MI')    as hora_fin,
                 -- Mismo precio que ve el jugador, resuelto por la misma
                 -- función: si el recinto viera otro número, el problema
                 -- sería del recinto y del soporte, no del jugador.
                 public.precio_de_bloque(p_cancha_id, p_fecha, g.hora_inicio) as precio,
                 case
                     when bl.id is not null then 'bloqueada'
                     when res.id is not null then 'reservada'
                     else 'libre'
                 end as estado,
                 case when bl.id is null then null else json_build_object(
                     'id', bl.id, 'motivo', bl.motivo, 'tipo', bl.tipo,
                     'contacto_nombre', bl.contacto_nombre,
                     'contacto_telefono', bl.contacto_telefono,
                     'hora_inicio', to_char(bl.hora_inicio, 'HH24:MI'),
                     'hora_fin', to_char(bl.hora_fin, 'HH24:MI')
                 ) end as bloqueo,
                 case when res.id is null then null else json_build_object(
                     'id', res.id, 'estado', res.estado,
                     'modalidad', res.modalidad, 'medio_pago', res.medio_pago,
                     'precio_total', res.precio_total,
                     'organizador_username', res.username,
                     'organizador_foto_url', res.foto_url,
                     'contacto_nombre', res.contacto_nombre,
                     'contacto_telefono', res.contacto_telefono
                 ) end as reserva,
                 -- Grupos que están juntando la plata sobre este bloque.
                 -- NO lo ocupan: el bloque sigue 'libre'.
                 (select count(*)
                    from public.reservas r2
                   where r2.cancha_id = p_cancha_id
                     and r2.fecha = p_fecha
                     and r2.estado in ('armando', 'procesando')
                     and public.tramos_se_cruzan(r2.hora_inicio, r2.hora_fin,
                                                 g.hora_inicio, g.hora_fin)) as grupos_en_curso
            from (
                select h as hora_inicio,
                       (h + (v_slot_min || ' minutes')::interval)::time as hora_fin
                  from (
                      select generate_series(
                                 (p_fecha + hr.hora_apertura)::timestamp,
                                 (p_fecha + hr.hora_cierre)::timestamp - (v_slot_min || ' minutes')::interval,
                                 (v_slot_min || ' minutes')::interval
                             )::time as h
                        from public.cancha_horario_reglas hr
                       where hr.cancha_id = p_cancha_id
                         and hr.dia_semana = v_dow
                  ) gen
            ) g
            left join lateral (
                select b.id, b.motivo, b.tipo, b.contacto_nombre, b.contacto_telefono,
                       b.hora_inicio, b.hora_fin
                  from public.cancha_bloqueos b
                 where b.cancha_id = p_cancha_id
                   and b.fecha = p_fecha
                   and g.hora_inicio < b.hora_fin
                   and (case when g.hora_fin <= g.hora_inicio then time '24:00' else g.hora_fin end) > b.hora_inicio
                 -- 287: si quedaron dos de antes, el que trae a alguien.
                 order by (b.tipo = 'externo') desc, b.hora_inicio, b.id
                 limit 1
            ) bl on true
            left join lateral (
                select r.id, r.estado, r.modalidad, r.medio_pago, r.precio_total,
                       p.username, p.foto_url,
                       case when public.contacto_visible(r.id) then ct.nombre end   as contacto_nombre,
                       case when public.contacto_visible(r.id) then ct.telefono end as contacto_telefono
                  from public.reservas r
                  left join public.profiles p on p.id = r.organizador_id
                  left join public.reserva_contacto ct on ct.reserva_id = r.id
                 where r.cancha_id = p_cancha_id
                   and r.fecha = p_fecha
                   and r.estado = 'confirmada'
                   and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, g.hora_inicio, g.hora_fin)
                 limit 1
            ) res on true
      ) s;

    return json_build_object(
        'ok', true,
        'cancha_id', p_cancha_id,
        'cancha_nombre', v_cancha.nombre,
        'duracion_slot_min', v_slot_min,
        'activa', v_cancha.activa,
        'fecha', to_char(p_fecha, 'YYYY-MM-DD'),
        'slots', v_slots
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_reservas_proximas(p_complejo_id uuid, p_limite integer DEFAULT 20)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_total integer;
    v_monto integer;
    v_reservas json;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();
    if not public.es_admin_complejo(p_complejo_id) then
        raise exception 'No administras este complejo';
    end if;

    select count(*), coalesce(sum(r.precio_total), 0)
      into v_total, v_monto
      from public.reservas r
      join public.canchas_reservables k on k.id = r.cancha_id
     where k.complejo_id = p_complejo_id
       and r.estado = 'confirmada'
       and public.inicio_de_reserva(r.fecha, r.hora_inicio) > now();

    select coalesce(json_agg(x order by x.fecha, x.hora_inicio, x.cancha_nombre), '[]'::json)
      into v_reservas
      from (
          select r.id,
                 to_char(r.fecha, 'YYYY-MM-DD')     as fecha,
                 to_char(r.hora_inicio, 'HH24:MI')  as hora_inicio,
                 to_char(r.hora_fin, 'HH24:MI')     as hora_fin,
                 r.cancha_id,
                 k.nombre                           as cancha_nombre,
                 r.precio_total,
                 coalesce(c.base, r.precio_total)                        as comision_base,
                 coalesce(c.monto, 0)                                    as comision,
                 public.descuento_de_reserva(r.id) as descuento_pasarela, coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) - public.descuento_de_reserva(r.id) as neto,
                 p.username                         as organizador_username,
                 p.foto_url                         as organizador_foto_url
            from public.reservas r
            join public.canchas_reservables k on k.id = r.cancha_id
            left join public.profiles p            on p.id = r.organizador_id
            left join public.reserva_comisiones c on c.reserva_id = r.id
           where k.complejo_id = p_complejo_id
             and r.estado = 'confirmada'
             and public.inicio_de_reserva(r.fecha, r.hora_inicio) > now()
           order by r.fecha, r.hora_inicio, k.nombre
           limit greatest(1, coalesce(p_limite, 20))
      ) x;

    return json_build_object(
        'ok', true,
        -- `total` es de TODAS las que quedan, no de las que caben en la
        -- lista: la hoja dice "tienes 12 por jugar" y muestra las
        -- primeras. Si devolviera el largo del arreglo, mentiría.
        'total', v_total,
        'monto_total', v_monto,
        'reservas', v_reservas
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_canchas_complejo(p_complejo_id uuid)
 RETURNS TABLE(id uuid, complejo_id uuid, nombre text, tipo text, precio_hora integer, duracion_slot_min integer, activa boolean, foto_url text, tiene_horario boolean, tiene_tarifas boolean, dias_con_horario integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();
    if not public.es_admin_complejo(p_complejo_id) then
        raise exception 'No administras este complejo';
    end if;

    return query
    select k.id,
           k.complejo_id,
           k.nombre,
           k.tipo,
           k.precio_hora,
           k.duracion_slot_min,
           k.activa,
           k.foto_url,
           exists (select 1 from public.cancha_horario_reglas hr where hr.cancha_id = k.id) as tiene_horario,
           exists (select 1 from public.cancha_tarifas t where t.cancha_id = k.id)          as tiene_tarifas,
           (select count(distinct hr.dia_semana)::integer
              from public.cancha_horario_reglas hr
             where hr.cancha_id = k.id)                                                     as dias_con_horario
      from public.canchas_reservables k
     where k.complejo_id = p_complejo_id
     order by k.activa desc, k.nombre;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_crear_bloqueo(p_cancha_id uuid, p_fecha date, p_hora_inicio time without time zone, p_hora_fin time without time zone, p_motivo text DEFAULT NULL::text, p_tipo text DEFAULT 'cerrado'::text, p_contacto_nombre text DEFAULT NULL::text, p_contacto_telefono text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_id uuid;
    v_tel text;
    v_nombre text;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();
    if not public.es_admin_cancha(p_cancha_id) then
        raise exception 'No administras esta cancha';
    end if;
    -- 247: como término, 00:00 es la medianoche con la que acaba el día.
    if p_hora_fin = time '00:00' then
        p_hora_fin := time '24:00';
    end if;
    if p_hora_fin <= p_hora_inicio then
        raise exception 'La hora de término tiene que ser posterior a la de inicio';
    end if;
    if coalesce(p_tipo, 'cerrado') not in ('cerrado', 'externo') then
        raise exception 'Motivo inválido';
    end if;

    -- 287: el mismo candado con que se confirma una reserva.
    perform pg_advisory_xact_lock(hashtextextended('cancha_dia:' || p_cancha_id::text || '|' || p_fecha::text, 0));

    if exists (
        select 1 from public.reservas r
         where r.cancha_id = p_cancha_id
           and r.fecha = p_fecha
           and r.estado = 'confirmada'
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, p_hora_inicio, p_hora_fin)
    ) then
        raise exception 'Ese horario tiene una reserva confirmada: cancélala antes de bloquearlo';
    end if;

    if exists (
        select 1 from public.cancha_bloqueos b
         where b.cancha_id = p_cancha_id and b.fecha = p_fecha
           and b.hora_inicio < p_hora_fin and b.hora_fin > p_hora_inicio
    ) then
        raise exception 'Esa hora ya está ocupada: libérala antes de ocuparla de nuevo';
    end if;

    -- El contacto solo se guarda en un arriendo por fuera; si viene con
    -- una mantención se descarta en silencio, que es más amable que
    -- rechazar el bloqueo entero por un campo que la pantalla no debería
    -- haber mandado.
    if coalesce(p_tipo, 'cerrado') = 'externo' then
        v_nombre := nullif(trim(coalesce(p_contacto_nombre, '')), '');
        if p_contacto_telefono is not null and length(trim(p_contacto_telefono)) > 0 then
            v_tel := public.normaliza_telefono_cl(p_contacto_telefono);
            if v_tel is null then
                raise exception 'Revisa el teléfono: son 9 dígitos y parte con 9';
            end if;
        end if;
    end if;

    insert into public.cancha_bloqueos
        (cancha_id, fecha, hora_inicio, hora_fin, motivo, creado_por,
         tipo, contacto_nombre, contacto_telefono)
    values
        (p_cancha_id, p_fecha, p_hora_inicio, p_hora_fin, nullif(trim(p_motivo), ''), auth.uid(),
         coalesce(p_tipo, 'cerrado'), v_nombre, v_tel)
    returning id into v_id;

    return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_actualizar_bloqueo(p_bloqueo_id uuid, p_fecha date DEFAULT NULL::date, p_hora_inicio time without time zone DEFAULT NULL::time without time zone, p_hora_fin time without time zone DEFAULT NULL::time without time zone, p_motivo text DEFAULT NULL::text, p_tipo text DEFAULT NULL::text, p_contacto_nombre text DEFAULT NULL::text, p_contacto_telefono text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_b public.cancha_bloqueos;
    v_fecha date;
    v_desde time;
    v_hasta time;
    v_tipo text;
    v_nombre text;
    v_tel text;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    perform public._exigir_mfa_si_administro();

    select * into v_b from public.cancha_bloqueos where id = p_bloqueo_id;
    if v_b is null or not public.es_admin_cancha(v_b.cancha_id) then
        raise exception 'No administras este bloqueo';
    end if;

    v_fecha := coalesce(p_fecha, v_b.fecha);
    v_desde := coalesce(p_hora_inicio, v_b.hora_inicio);
    v_hasta := coalesce(p_hora_fin, v_b.hora_fin);
    v_tipo  := coalesce(p_tipo, v_b.tipo);

    -- 247: como término, 00:00 es la medianoche con la que acaba el día.
    if v_hasta = time '00:00' then
        v_hasta := time '24:00';
    end if;
    if v_hasta <= v_desde then
        raise exception 'La hora de término tiene que ser posterior a la de inicio';
    end if;
    if v_tipo not in ('cerrado', 'externo') then
        raise exception 'Motivo inválido';
    end if;

    -- 287: el mismo candado con que se confirma una reserva.
    perform pg_advisory_xact_lock(hashtextextended('cancha_dia:' || v_b.cancha_id::text || '|' || v_fecha::text, 0));

    if exists (
        select 1 from public.reservas r
         where r.cancha_id = v_b.cancha_id
           and r.fecha = v_fecha
           and r.estado = 'confirmada'
           and public.tramos_se_cruzan(r.hora_inicio, r.hora_fin, v_desde, v_hasta)
    ) then
        raise exception 'Ese horario tiene una reserva confirmada: cancélala antes de bloquearlo';
    end if;

    if (v_fecha, v_desde, v_hasta) is distinct from (v_b.fecha, v_b.hora_inicio, v_b.hora_fin)
       and exists (
        select 1 from public.cancha_bloqueos b
         where b.cancha_id = v_b.cancha_id and b.fecha = v_fecha and b.id <> v_b.id
           and b.hora_inicio < v_hasta and b.hora_fin > v_desde
    ) then
        raise exception 'Esa hora ya está ocupada: libérala antes de ocuparla de nuevo';
    end if;

    if v_tipo = 'externo' then
        v_nombre := case when p_contacto_nombre is null then v_b.contacto_nombre
                         else nullif(trim(p_contacto_nombre), '') end;
        if p_contacto_telefono is null then
            v_tel := v_b.contacto_telefono;
        elsif length(trim(p_contacto_telefono)) = 0 then
            v_tel := null;
        else
            v_tel := public.normaliza_telefono_cl(p_contacto_telefono);
            if v_tel is null then
                raise exception 'Revisa el teléfono: son 9 dígitos y parte con 9';
            end if;
        end if;
    else
        v_nombre := null;
        v_tel := null;
    end if;

    update public.cancha_bloqueos set
        fecha       = v_fecha,
        hora_inicio = v_desde,
        hora_fin    = v_hasta,
        motivo      = case when p_motivo is null then motivo
                           else nullif(trim(p_motivo), '') end,
        tipo        = v_tipo,
        contacto_nombre   = v_nombre,
        contacto_telefono = v_tel
     where id = p_bloqueo_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_cancelar_reserva(p_reserva_id uuid, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_reserva public.reservas;
    v_complejo_nombre text;
    v_devuelto integer := 0;
    v_tarjeta integer := 0;
    v_pago record;
begin
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;

    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null or not public.es_admin_cancha(v_reserva.cancha_id) then
        raise exception 'Esa reserva no es de un recinto que administres';
    end if;

    if v_reserva.estado not in ('confirmada', 'armando', 'procesando') then
        raise exception 'Esta reserva ya no está activa';
    end if;

    if now() >= public.inicio_de_reserva(v_reserva.fecha, v_reserva.hora_inicio) then
        raise exception 'El partido ya empezó: no se puede cancelar una reserva en curso';
    end if;

    if p_motivo is null or length(trim(p_motivo)) < 10 then
        raise exception 'Escribe el motivo: es lo único que el jugador va a saber';
    end if;

    -- Devolución a cada persona que puso plata: su NETO (214, ver arriba).
    for v_pago in
        select user_id, -sum(monto)::integer as monto
          from public.balance_movimientos
         where reserva_id = p_reserva_id
         group by user_id
        having -sum(monto) > 0
    loop
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_pago.user_id, 'devolucion_cancelacion', v_pago.monto, p_reserva_id);
        v_devuelto := v_devuelto + v_pago.monto;
    end loop;

    -- 168: y lo pagado con tarjeta queda para devolver a la tarjeta.
    v_tarjeta := public.reversar_pagos_de_reserva(
        p_reserva_id,
        'Te devolveremos tu pago con tarjeta',
        'El recinto canceló la reserva y tu pago con tarjeta quedó registrado para devolución. '
        || 'La devolución se hace a la misma tarjeta con la que pagaste.');

    update public.reservas
       set estado = 'cancelada',
           cancelada_at = now(),
           cancelacion_estado = 'aceptada'
     where id = p_reserva_id;

    insert into public.reserva_cancelaciones (reserva_id, cancelada_por, por_recinto, motivo)
    values (p_reserva_id, auth.uid(), true, left(trim(p_motivo), 500))
    on conflict (reserva_id) do nothing;

    select c.nombre into v_complejo_nombre
      from public.complejos c
      join public.canchas_reservables k on k.complejo_id = c.id
     where k.id = v_reserva.cancha_id;

    -- Al organizador y a cada participante, haya respondido o no: todos
    -- perdieron la hora. A quien dijo que no iba, no (287).
    insert into public.notifications (user_id, type, title, body, data)
    select u, 'reserva_cancelada',
           'El recinto canceló tu reserva',
           coalesce(v_complejo_nombre, 'El recinto') || ' canceló la reserva del '
             || to_char(v_reserva.fecha, 'DD/MM') || ' a las '
             || to_char(v_reserva.hora_inicio, 'HH24:MI') || '. Motivo: ' || trim(p_motivo),
           jsonb_build_object('reservaId', p_reserva_id, 'motivo', trim(p_motivo),
                              'canceladaPorRecinto', true)
      from (
          select v_reserva.organizador_id as u
          union
          select rp.user_id from public.reserva_participantes rp
           where rp.reserva_id = p_reserva_id and rp.estado <> 'rechazado'
      ) destinatarios
     where u is not null;

    return json_build_object('ok', true, 'devuelto', v_devuelto,
                             'tarjeta_por_devolver', v_tarjeta);
end;
$function$;

CREATE OR REPLACE FUNCTION public.cancelar_reserva_interna(p_reserva_id uuid, p_motivo text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_reserva public.reservas;
    v_pago record;
    v_tarjeta integer := 0;
begin
    select * into v_reserva from public.reservas where id = p_reserva_id for update;
    if v_reserva is null then
        return json_build_object('ok', false, 'reason', 'Reserva no existe');
    end if;
    -- Ya muerta: no es un error. La llama un trigger, y reventar ahí
    -- impediría cancelar el partido por algo que ya estaba resuelto.
    if v_reserva.estado not in ('armando', 'procesando', 'confirmada') then
        return json_build_object('ok', true, 'already', true, 'estado', v_reserva.estado);
    end if;

    -- 214: con cobro al unirse también una reserva que se armaba tiene plata.
    -- Se devuelve el NETO de cada persona (cobros menos lo ya devuelto), en
    -- cualquier estado activo: sumar sólo los cobros devolvería dos veces a
    -- quien pagó, recibió una devolución y volvió a pagar.
    for v_pago in
        select user_id, -sum(monto)::integer as monto
          from public.balance_movimientos
         where reserva_id = p_reserva_id
         group by user_id
        having -sum(monto) > 0
    loop
        insert into public.balance_movimientos (user_id, tipo, monto, reserva_id)
        values (v_pago.user_id, 'devolucion_cancelacion', v_pago.monto, p_reserva_id);
    end loop;

    -- 168: lo pagado con tarjeta no está en el saldo. Queda para devolver
    -- a la tarjeta, en cualquier estado activo.
    v_tarjeta := public.reversar_pagos_de_reserva(
        p_reserva_id,
        'Te devolveremos tu pago con tarjeta',
        'La reserva se canceló y tu pago con tarjeta quedó registrado para devolución. '
        || 'La devolución se hace a la misma tarjeta con la que pagaste.');

    update public.reservas
       set estado = 'cancelada', cancelada_at = now(), cancelacion_estado = 'aceptada'
     where id = p_reserva_id;

    insert into public.reserva_cancelaciones (reserva_id, cancelada_por, por_recinto, motivo)
    values (p_reserva_id, (select id from public.profiles where id = auth.uid()), false, left(p_motivo, 500))
    on conflict (reserva_id) do nothing;

    insert into public.notifications (user_id, type, title, body, data)
    select distinct uid, 'reserva_cancelada', 'Reserva cancelada',
           coalesce(p_motivo, 'La reserva fue cancelada.'),
           jsonb_build_object('reservaId', p_reserva_id)
      from (
          select v_reserva.organizador_id as uid
          union
          -- 281: a quien dijo que no iba no se le avisa.
          select user_id from public.reserva_participantes
           where reserva_id = p_reserva_id and estado <> 'rechazado'
      ) u
     where uid is not null;

    return json_build_object('ok', true, 'reserva_id', p_reserva_id,
                             'tarjeta_por_devolver', v_tarjeta);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mis_complejos()
 RETURNS TABLE(id uuid, nombre text, descripcion text, direccion text, region text, comuna text, latitud numeric, longitud numeric, foto_url text, verificado_futfinder boolean, publicado boolean, aprobado_futfinder boolean, revision_pedida_at timestamp with time zone, rating_avg numeric, rating_count integer, created_at timestamp with time zone, updated_at timestamp with time zone, rol text, puede_canchas boolean, puede_cobros boolean, puede_ficha boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    -- 287: con los dos pasos exigidos se pide el código; antes salía vacía.
    perform public._exigir_mfa_si_administro();
    return query
    select c.id, c.nombre, c.descripcion, c.direccion, c.region, c.comuna,
           c.latitud, c.longitud, c.foto_url, c.verificado_futfinder,
           c.publicado, c.aprobado_futfinder, c.revision_pedida_at,
           c.rating_avg, c.rating_count, c.created_at, c.updated_at,
           ca.rol,
           -- Las mismas tres respuestas que daría `puede_en_complejo()`,
           -- incluido que el dueño no tiene banderas que mirar. Si algún
           -- día esto y esa función dejaran de coincidir, el panel
           -- escondería filas que sí se pueden usar, o al revés.
           ca.rol = 'dueño' or coalesce(ca.puede_canchas, false),
           ca.rol = 'dueño' or coalesce(ca.puede_cobros, false),
           ca.rol = 'dueño' or coalesce(ca.puede_ficha, false)
      from public.complejos c
      join public.complejo_admins ca on ca.complejo_id = c.id
     where ca.user_id = auth.uid()
     order by c.nombre;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_quitar_admin(p_complejo_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public._exigir_mfa_staff();
    if auth.uid() is null then
        raise exception 'No autenticado';
    end if;
    -- 287: quien administra sin ser dueño puede dejar de hacerlo.
    if p_user_id = auth.uid() then
        delete from public.complejo_admins
         where complejo_id = p_complejo_id and user_id = p_user_id and rol = 'admin';
        if found then return; end if;
    end if;
    if not exists (
        select 1 from public.complejo_admins
         where complejo_id = p_complejo_id
           and user_id = auth.uid()
           and rol = 'dueño'
    ) then
        raise exception 'Solo el dueño del complejo puede quitar administradores';
    end if;
    if exists (
        select 1 from public.complejo_admins
         where complejo_id = p_complejo_id
           and user_id = p_user_id
           and rol = 'dueño'
    ) then
        raise exception 'No puedes quitar a un dueño del complejo';
    end if;

    delete from public.complejo_admins
     where complejo_id = p_complejo_id
       and user_id = p_user_id;
end;
$function$;

-- ── Solicitudes ──────────────────────────────────────────────
-- El límite de ediciones es de quien corrige; atenderlas cambia el estado.
drop trigger if exists trg_limite_de_uso_edicion on public.solicitudes_recinto;
create trigger trg_limite_de_uso_edicion before update on public.solicitudes_recinto
  for each row when (new.estado is not distinct from old.estado)
  execute function public.tg_limite_de_uso('solicitudes_recinto_edit', '10', '3600');

-- Una sola en pie por recinto y persona: queda la que ya se contactó.
update public.solicitudes_recinto s set estado = 'descartada'
  from (select id, row_number() over (
                 partition by solicitante_id, lower(trim(nombre_recinto))
                 order by (estado = 'contactada') desc, created_at desc, id) as n
          from public.solicitudes_recinto
         where estado in ('nueva', 'contactada') and solicitante_id is not null) d
 where d.id = s.id and d.n > 1;
drop index if exists public.uq_solicitudes_recinto_pendiente;
create unique index uq_solicitudes_recinto_pendiente
  on public.solicitudes_recinto (solicitante_id, lower(trim(nombre_recinto)))
  where estado in ('nueva', 'contactada') and solicitante_id is not null;

CREATE OR REPLACE FUNCTION public.crear_solicitud_recinto(p_nombre_recinto text, p_direccion text, p_comuna text, p_nombre_dueno text, p_telefono text, p_correo text, p_mensaje text DEFAULT NULL::text, p_n_canchas integer DEFAULT NULL::integer, p_fotos text[] DEFAULT NULL::text[], p_servicios text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_uid       uuid := auth.uid();
    v_ok        jsonb;
    v_id        uuid;
    v_existente uuid;
begin
    v_ok := public.valida_solicitud_recinto(
        v_uid, p_nombre_recinto, p_direccion, p_comuna, p_nombre_dueno,
        p_telefono, p_correo, p_mensaje, p_n_canchas, p_fotos, p_servicios);
    if not (v_ok ->> 'ok')::boolean then
        return v_ok;
    end if;

    -- Apretar dos veces no manda dos solicitudes: si ya hay una sin
    -- atender por el mismo recinto, se devuelve esa. Corregirla es otra
    -- puerta (`actualizar_solicitud_recinto`), a propósito: esta función
    -- no puede adivinar si lo que llegó es una corrección o un doble clic.
    select id into v_existente
      from public.solicitudes_recinto
     where solicitante_id = v_uid
       and estado in ('nueva', 'contactada')
       and lower(trim(nombre_recinto)) = lower(v_ok ->> 'nombre_recinto')
     limit 1;

    if v_existente is not null then
        return jsonb_build_object('ok', true, 'id', v_existente, 'reusada', true);
    end if;

    insert into public.solicitudes_recinto (
        solicitante_id, nombre_recinto, direccion, comuna,
        nombre_dueno, telefono, correo, mensaje,
        n_canchas, fotos, servicios
    ) values (
        v_uid,
        v_ok ->> 'nombre_recinto', v_ok ->> 'direccion', v_ok ->> 'comuna',
        v_ok ->> 'nombre_dueno', v_ok ->> 'telefono', v_ok ->> 'correo',
        v_ok ->> 'mensaje',
        p_n_canchas,
        array(select jsonb_array_elements_text(v_ok -> 'fotos')),
        array(select jsonb_array_elements_text(v_ok -> 'servicios'))
    )
    returning id into v_id;

    return jsonb_build_object('ok', true, 'id', v_id, 'reusada', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.actualizar_solicitud_recinto(p_id uuid, p_nombre_recinto text, p_direccion text, p_comuna text, p_nombre_dueno text, p_telefono text, p_correo text, p_mensaje text DEFAULT NULL::text, p_n_canchas integer DEFAULT NULL::integer, p_fotos text[] DEFAULT NULL::text[], p_servicios text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_uid    uuid := auth.uid();
    v_ok     jsonb;
    v_estado text;
begin
    v_ok := public.valida_solicitud_recinto(
        v_uid, p_nombre_recinto, p_direccion, p_comuna, p_nombre_dueno,
        p_telefono, p_correo, p_mensaje, p_n_canchas, p_fotos, p_servicios);
    if not (v_ok ->> 'ok')::boolean then
        return v_ok;
    end if;

    -- El dueño y el estado se miran JUNTOS y con un solo mensaje: decir
    -- «esa solicitud no es tuya» le confirmaría a quien prueba un id
    -- ajeno que ese id existe.
    select estado into v_estado
      from public.solicitudes_recinto
     where id = p_id and solicitante_id = v_uid;

    if v_estado is null then
        return jsonb_build_object('ok', false, 'reason', 'No encontramos esa solicitud.');
    end if;
    if v_estado <> 'nueva' then
        return jsonb_build_object('ok', false,
            'reason', 'Ya estamos trabajando en esa solicitud. Escríbenos y la corregimos contigo.');
    end if;

    -- Renombrarla con el nombre de OTRA solicitud pendiente propia
    -- dejaría dos «nuevas» iguales, y `crear_` no sabría cuál devolver.
    if exists (
        select 1 from public.solicitudes_recinto
         where solicitante_id = v_uid
           and estado in ('nueva', 'contactada')
           and id <> p_id
           and lower(trim(nombre_recinto)) = lower(v_ok ->> 'nombre_recinto')
    ) then
        return jsonb_build_object('ok', false,
            'reason', 'Ya tienes otra solicitud con ese nombre. Corrige esa.');
    end if;

    -- `avisada_at` vuelve a null A PROPÓSITO: es la marca que mira la
    -- Edge Function para decidir si manda el correo. Sin esto, el equipo
    -- se quedaría con el primer aviso —el del dato malo— y la corrección
    -- no saldría nunca de la base.
    update public.solicitudes_recinto
       set nombre_recinto = v_ok ->> 'nombre_recinto',
           direccion      = v_ok ->> 'direccion',
           comuna         = v_ok ->> 'comuna',
           nombre_dueno   = v_ok ->> 'nombre_dueno',
           telefono       = v_ok ->> 'telefono',
           correo         = v_ok ->> 'correo',
           mensaje        = v_ok ->> 'mensaje',
           n_canchas      = p_n_canchas,
           fotos          = array(select jsonb_array_elements_text(v_ok -> 'fotos')),
           servicios      = array(select jsonb_array_elements_text(v_ok -> 'servicios')),
           avisada_at     = null
     where id = p_id;

    return jsonb_build_object('ok', true, 'id', p_id, 'corregida', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.crear_mi_recinto(p_nombre text, p_direccion text, p_comuna text, p_region text, p_latitud numeric, p_longitud numeric, p_descripcion text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_me uuid := auth.uid();
    v_auth public.autorizaciones_recinto;
    v_id uuid;
begin
    if v_me is null then
        raise exception 'No autenticado';
    end if;

    -- `for update` y no un simple select: dos toques seguidos del botón
    -- llegarían a la vez y gastarían la misma autorización dos veces.
    select * into v_auth
      from public.autorizaciones_recinto
     where user_id = v_me and usada_at is null
     order by created_at
     limit 1
       for update;

    if v_auth.id is null then
        return json_build_object('ok', false, 'reason',
            'Todavía no tienes autorización para crear un recinto.');
    end if;

    if coalesce(trim(p_nombre), '') = '' then
        return json_build_object('ok', false, 'reason', 'El recinto necesita un nombre');
    end if;
    if coalesce(trim(p_comuna), '') = '' then
        return json_build_object('ok', false, 'reason', 'Falta la comuna');
    end if;
    if p_latitud is null or p_longitud is null then
        return json_build_object('ok', false, 'reason',
            'Elige la dirección del buscador para fijar el punto en el mapa');
    end if;
    -- Chile continental, insular y austral. No es una validación fina: es
    -- para que un punto en otro continente no entre por un error de signo,
    -- que es como se ven los errores de coordenadas en la práctica.
    if p_latitud not between -56 and -17 or p_longitud not between -110 and -66 then
        return json_build_object('ok', false, 'reason',
            'Esas coordenadas no caen en Chile. Vuelve a elegir la dirección.');
    end if;

    insert into public.complejos (
        nombre, descripcion, direccion, comuna, region,
        latitud, longitud, publicado, verificado_futfinder,
        aprobado_futfinder, created_by
    )
    values (
        trim(p_nombre), nullif(trim(coalesce(p_descripcion, '')), ''),
        nullif(trim(coalesce(p_direccion, '')), ''), trim(p_comuna),
        nullif(trim(coalesce(p_region, '')), ''),
        p_latitud, p_longitud, false, false,
        false, v_me
    )
    returning id into v_id;

    -- El dueño y el recinto nacen juntos. Un recinto sin dueño no lo puede
    -- administrar nadie y habría que arreglarlo a mano.
    insert into public.complejo_admins (complejo_id, user_id, rol)
    values (v_id, v_me, 'dueño');

    -- 287: lo que marcó en la solicitud ya viene marcado.
    insert into public.complejo_servicios (complejo_id, servicio)
    select v_id, x from public.solicitudes_recinto s cross join lateral unnest(s.servicios) x
     where s.id = v_auth.solicitud_id
    on conflict do nothing;

    update public.autorizaciones_recinto
       set usada_at = now(), complejo_id = v_id
     where id = v_auth.id;

    return json_build_object('ok', true, 'complejo_id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.moderacion_aprobar_recinto(p_complejo_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_nombre text;
    v_ya boolean;
begin
    if not public.es_moderador() then
        raise exception 'NO_MODERA' using errcode = '42501';
    end if;

    select nombre, aprobado_futfinder into v_nombre, v_ya
      from public.complejos where id = p_complejo_id;

    if v_nombre is null then
        return json_build_object('ok', false, 'reason', 'Ese recinto ya no existe');
    end if;

    -- Idempotente a propósito: dos moderadores mirando la misma cola, o un
    -- doble toque, no tienen por qué ser un error.
    if v_ya then
        return json_build_object('ok', true, 'ya_estaba', true, 'nombre', v_nombre);
    end if;

    update public.complejos
       set aprobado_futfinder = true, updated_at = now()
     where id = p_complejo_id;

    -- 287: lo que la app prometía. Va con un tipo que las apps instaladas ya
    -- saben abrir en el panel del recinto.
    insert into public.notifications (user_id, type, title, body, data)
    select a.user_id, 'complejo_admin_agregado', 'Aprobamos tu recinto',
           v_nombre || ' está aprobado. Entra a tu panel para publicarlo.',
           jsonb_build_object('complejoId', p_complejo_id, 'aprobado', true)
      from public.complejo_admins a
     where a.complejo_id = p_complejo_id and a.rol = 'dueño';

    return json_build_object('ok', true, 'ya_estaba', false, 'nombre', v_nombre);
end;
$function$;

CREATE OR REPLACE FUNCTION public.moderacion_cola()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.es_moderador() then
    raise exception 'NO_MODERA' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'revisiones_de_sancion', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'club_id', r.club_id, 'club', c.nombre,
               'challenge_id', r.challenge_id, 'tipo', r.tipo,
               'motivo', r.motivo, 'contexto', r.contexto,
               'created_at', r.created_at) order by r.created_at)
        from public.club_sanction_reviews r
        left join public.clubs c on c.id = r.club_id
       where r.estado = 'pendiente'), '[]'::jsonb),

    'resultados_en_disputa', coalesce((
      select jsonb_agg(jsonb_build_object(
               'challenge_id', d.id,
               'club_retador', cr.nombre, 'club_retado', cd.nombre,
               'match_id', d.match_id) order by d.created_at)
        from public.club_challenges d
        left join public.clubs cr on cr.id = d.club_retador_id
        left join public.clubs cd on cd.id = d.club_retado_id
       where d.estado = 'resultado_en_disputa'), '[]'::jsonb),

    -- Se resuelven con moderacion_resolver_reporte (migración 194).
    -- `elemento_nombre` y `elemento_hora`, migración 196.
    'reportes_sin_mirar', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', u.id, 'motivo', u.motivo, 'elemento', u.elemento,
               'elemento_nombre', case e.tipo
                   when 'club' then (select c.nombre from public.clubs c where c.id = e.id)
                   when 'foto_club' then (select c.nombre from public.club_photos f
                                            join public.clubs c on c.id = f.club_id
                                           where f.id = e.id)
                   when 'partido' then (select m.titulo from public.matches m where m.id = e.id)
                   when 'trofeo' then (select t.titulo from public.club_trofeos t where t.id = e.id)
                 end,
               'elemento_hora', case when e.tipo = 'partido'
                   then (select m.hora from public.matches m where m.id = e.id) end,
               'created_at', u.created_at,
               'descripcion', u.descripcion,
               'evidencia', u.evidencia,
               'reportado_id', u.reported_id,
               'reportado', (select p.username from public.profiles p where p.id = u.reported_id),
               'reportes_previos', (select count(*) from public.user_reports o
                                       where o.reported_id = u.reported_id and o.id <> u.id),
               'suspendida_hasta', (select s.hasta from public.moderacion_suspensiones s
                                       where s.user_id = u.reported_id and s.hasta > now())) order by u.created_at)
        from public.user_reports u
        cross join lateral (
          select split_part(u.elemento, ':', 1) as tipo,
                 case when split_part(u.elemento, ':', 2)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      then split_part(u.elemento, ':', 2)::uuid end as id
        ) e
       where u.reviewed_at is null), '[]'::jsonb),

    -- Los recintos que pidieron revisión y todavía no están aprobados.
    -- Van con las canchas ACTIVAS CON HORARIO, que es lo que la 82 exige
    -- para poder pedir la revisión y lo primero que el equipo mira.
    'recintos_esperando', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'nombre', k.nombre,
               'comuna', k.comuna, 'region', k.region,
               'direccion', k.direccion,
               'latitud', k.latitud, 'longitud', k.longitud,
               'foto_url', k.foto_url, 'descripcion', k.descripcion,
               'precio_desde', (select min(cr.precio_hora) from public.canchas_reservables cr
                                 where cr.complejo_id = k.id and cr.activa),
               'dueno', (select p.username from public.complejo_admins ca
                           join public.profiles p on p.id = ca.user_id
                          where ca.complejo_id = k.id and ca.rol = 'dueño'
                          order by ca.created_at limit 1),
               'canchas', (
                 select count(*) from public.canchas_reservables cr
                  where cr.complejo_id = k.id and cr.activa
                    and exists (select 1 from public.cancha_horario_reglas hr
                                 where hr.cancha_id = cr.id)),
               'pedida_at', k.revision_pedida_at) order by k.revision_pedida_at)
        from public.complejos k
       where k.revision_pedida_at is not null
         and not k.aprobado_futfinder), '[]'::jsonb),

    -- Quien quiere sumar su recinto (migración 275). Trae el contacto porque
    -- atenderla es una llamada; una descartada o autorizada ya no aparece.
    'solicitudes_recinto', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'nombre', s.nombre_recinto,
               'direccion', s.direccion, 'comuna', s.comuna,
               'dueno', s.nombre_dueno, 'telefono', s.telefono, 'correo', s.correo,
               'mensaje', s.mensaje, 'n_canchas', s.n_canchas,
               'servicios', to_jsonb(s.servicios),
               'fotos', cardinality(s.fotos),
               'estado', s.estado,
               'tiene_cuenta', s.solicitante_id is not null,
               'created_at', s.created_at) order by s.created_at)
        from public.solicitudes_recinto s
       where s.estado in ('nueva', 'contactada')), '[]'::jsonb)
  );
end;
$function$;

-- ── Acuerdo de pagos ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.admin_aceptar_mandato(p_complejo_id uuid, p_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public._exigir_dueno(p_complejo_id);
  perform public._exigir_dos_pasos();
  if p_version is distinct from (select version from public.mandato_versiones order by exigible_desde desc limit 1) then
    return jsonb_build_object('ok', false, 'reason', 'El acuerdo cambió mientras lo leías. Vuelve a abrir esta pantalla.');
  end if;
  if not exists (select 1 from public.recinto_datos_pago where complejo_id = p_complejo_id and rut is not null) then
    return jsonb_build_object('ok', false, 'reason', 'Primero agrega los datos de tu cuenta: el acuerdo queda a nombre de su titular.');
  end if;
  insert into public.recinto_mandatos (complejo_id, version, aceptado_por, aceptado_usuario, titular_rut)
  values (p_complejo_id, p_version, auth.uid(),
          (select username from public.profiles where id = auth.uid()),
          (select rut from public.recinto_datos_pago where complejo_id = p_complejo_id))
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $function$;

-- Con el acuerdo obligatorio, a los dueños que no han aceptado el último.
create or replace function public._avisar_acuerdo_pendiente(p_titulo text, p_cuerpo text)
returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare v_c uuid; v_n int := 0; v_ultima text;
begin
  select version into v_ultima from public.mandato_versiones order by exigible_desde desc limit 1;
  for v_c in
    select distinct a.complejo_id from public.complejo_admins a
     where a.rol = 'dueño'
       and not exists (select 1 from public.recinto_mandatos m
                         join public.complejo_admins d on d.complejo_id = m.complejo_id
                                                      and d.user_id = m.aceptado_por and d.rol = 'dueño'
                        where m.complejo_id = a.complejo_id and m.version = v_ultima)
  loop
    perform public._avisar_recinto_pagos(v_c, p_titulo, p_cuerpo);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;
revoke all on function public._avisar_acuerdo_pendiente(text, text) from public, anon, authenticated;

create or replace function public.tg_acuerdo_nuevo()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if public.flag_activo('mandato_recinto_obligatorio') then
    perform public._avisar_acuerdo_pendiente('Hay un acuerdo de pagos nuevo',
      'rige desde el ' || to_char(new.exigible_desde, 'DD/MM/YYYY') || '. Acéptalo antes para seguir recibiendo reservas.');
  end if;
  return null;
end;
$function$;
revoke all on function public.tg_acuerdo_nuevo() from public, anon, authenticated;
drop trigger if exists trg_acuerdo_nuevo on public.mandato_versiones;
create trigger trg_acuerdo_nuevo after insert on public.mandato_versiones
  for each row execute function public.tg_acuerdo_nuevo();

create or replace function public.recordar_acuerdo_de_pagos()
returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare v_dias int; v_fecha date;
begin
  if not public.flag_activo('mandato_recinto_obligatorio') then return 0; end if;
  select exigible_desde into v_fecha from public.mandato_versiones order by exigible_desde desc limit 1;
  v_dias := v_fecha - (now() at time zone 'America/Santiago')::date;
  if v_dias in (7, 1) then
    return public._avisar_acuerdo_pendiente('Falta aceptar el acuerdo de pagos',
      'rige desde el ' || to_char(v_fecha, 'DD/MM/YYYY') || '. Sin aceptarlo dejas de recibir reservas.');
  elsif v_dias = 0 then
    return public._avisar_acuerdo_pendiente('Tu recinto no está recibiendo reservas',
      'acepta el acuerdo de pagos nuevo para volver a recibirlas.');
  end if;
  return 0;
end;
$function$;
revoke all on function public.recordar_acuerdo_de_pagos() from public, anon, authenticated;
select cron.schedule('futfinder-recordar-acuerdo', '0 14 * * *', 'select public.recordar_acuerdo_de_pagos();');
