-- =============================================================
-- FutFinder — 248: el recinto ve cuántos pagaron de verdad.
--
-- La agenda y el detalle contaban filas de `reserva_participantes`: el
-- organizador entra como 'aceptado' sin pagar, así que sin un peso puesto se
-- leía «1 de 1 pagaron», y el total contaba invitados (también los que
-- rechazaron) en vez de los cupos. Arnés: supabase/tests/248_*.
-- =============================================================

-- Cuántas partes tiene una reserva y cuántas están puestas. Las mismas reglas
-- que `mis_reservas` (`cupos` y `listos`). Interna: sólo la llaman las
-- funciones del recinto, que ya comprobaron que la cancha es suya.
create or replace function public.partes_de_reserva(
    p_reserva_id uuid, out partes_total integer, out partes_pagadas integer)
language sql stable security definer set search_path = public
as $function$
    select t.total,
           case when r.estado = 'confirmada' then t.total
                when r.modalidad = 'completa' then 0
                else (select count(*)::integer
                        from public.reserva_participantes rp
                       where rp.reserva_id = r.id and rp.estado = 'aceptado'
                         and exists (
                             select 1 from public.autorizaciones_cobro ac
                              where ac.reserva_id = r.id and ac.user_id = rp.user_id
                                and ac.vigente
                                and ac.monto = case when r.modalidad = 'capitanes'
                                                    then ceil(r.total_jugador::numeric / 2)::integer
                                                    else r.cuota end))
           end
      from public.reservas r
     cross join lateral (
           select case r.modalidad when 'completa' then 1
                                   when 'capitanes' then 2
                                   else r.n_jugadores end as total) t
     where r.id = p_reserva_id;
$function$;

revoke all on function public.partes_de_reserva(uuid) from public, anon, authenticated;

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
                 coalesce(c.base, r.precio_total) - coalesce(c.monto, 0) as neto,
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
            join public.profiles p            on p.id = r.organizador_id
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
               'neto_confirmado',      coalesce(sum(coalesce(cc.base, r.precio_total) - coalesce(cc.monto, 0))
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
               'neto', coalesce(c.base, r.precio_total) - coalesce(c.monto, 0),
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
      join public.profiles p            on p.id = r.organizador_id
     cross join lateral public.partes_de_reserva(r.id) pr
      left join public.reserva_comisiones c on c.reserva_id = r.id
      left join public.reserva_contacto ct  on ct.reserva_id = r.id
     where r.id = p_reserva_id;

    return v_out;
end;
$function$;
