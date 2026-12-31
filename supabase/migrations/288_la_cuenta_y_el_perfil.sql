-- =============================================================
-- 288. LA CUENTA Y EL PERFIL
--
--   · El @usuario que asigna el servidor cumple las reglas de Editar perfil.
--   · Al cumplir 18 se avisa que ya se puede aparecer en las búsquedas; no
--     se enciende solo.
--   · «Exportar mis datos» suma las fotos y, a quien es dueño de un recinto,
--     sus datos de pago y los acuerdos que aceptó.
--   · Buscar jugadores toma el texto tal cual se escribe.
--
-- Pruebas: supabase/tests/288_la_cuenta_y_el_perfil_test.sql
-- =============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    base    text;
    nombre  text;
    intento text;
    n       integer := 0;
begin
    base := nullif(trim(new.raw_user_meta_data->>'username'), '');

    -- 273: por la API llega cualquier cosa como nombre de usuario. Se limpia
    -- igual que en la app, y uno reservado pasa a ser «jugador».
    if base is not null then
        base := translate(base, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun');
        base := trim(both '_' from regexp_replace(base, '[^A-Za-z0-9_]+', '_', 'g'));
        base := nullif(left(base, 20), '');
        if length(base) < 3 then base := null; end if;
    end if;

    if base is null then
        nombre := coalesce(
            nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
            nullif(trim(new.raw_user_meta_data->>'name'), '')
        );
        if nombre is not null then
            nombre := lower(translate(nombre, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'));
            nombre := regexp_replace(nombre, '[^a-z0-9]+', '_', 'g');
            nombre := trim(both '_' from nombre);
            base := nullif(left(nombre, 16), '');
            if base is not null and length(base) < 3 then base := null; end if;
        end if;
    end if;

    if base is null or public._nombre_reservado(base) then base := 'jugador'; end if;

    intento := base;
    while exists (select 1 from public.profiles where lower(username) = lower(intento)) loop
        n := n + 1;
        -- 288: con el número también tiene que caber en 20.
        intento := left(base, 20 - length(n::text)) || n::text;
        if n > 500 then
            intento := left(base, 8) || '_' || substr(replace(new.id::text, '-', ''), 1, 10);
            exit;
        end if;
    end loop;

    insert into public.profiles (id, username, comuna)
    values (new.id, intento, coalesce(new.raw_user_meta_data->>'comuna', null))
    on conflict (id) do nothing;

    return new;
exception
    when unique_violation then
        insert into public.profiles (id, comuna)
        values (new.id, coalesce(new.raw_user_meta_data->>'comuna', null))
        on conflict (id) do nothing;
        return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.buscar_jugadores(p_texto text DEFAULT NULL::text, p_region text DEFAULT NULL::text, p_comuna text DEFAULT NULL::text, p_posicion text DEFAULT NULL::text, p_flanco text DEFAULT NULL::text, p_edad_min integer DEFAULT NULL::integer, p_edad_max integer DEFAULT NULL::integer, p_limite integer DEFAULT 30)
 RETURNS TABLE(id uuid, username text, foto_url text, comuna text, region text, edad integer, flanco text, posicion_preferida text[], trust_score integer, rating_count integer, rating_nivel_avg numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_yo     uuid := auth.uid();
  v_texto  text := nullif(btrim(coalesce(p_texto, '')), '');
  v_limite integer := least(greatest(coalesce(p_limite, 30), 1), 50);
begin
  perform public._exigir_limite('buscar_jugadores', 60, 300);
  -- La pantalla vive detrás del login; la consulta también, desde ahora.
  if v_yo is null then
    raise exception 'SIN_SESION' using errcode = '42501';
  end if;

  return query
  select p.id, p.username, p.foto_url, p.comuna, p.region, p.edad, p.flanco,
         p.posicion_preferida, p.trust_score, p.rating_count, p.rating_nivel_avg
    from public.profiles p
   where p.privacy_visible_in_search is true   -- ésta es la corrección
     and p.onboarding_completed is true        -- 283: terminó de crear su cuenta
     and p.id <> v_yo
     and (v_texto  is null or strpos(lower(p.username), lower(v_texto)) > 0)
     and (p_region is null or p.region = p_region)
     and (p_comuna is null or p.comuna = p_comuna)
     and (p_posicion is null or p.posicion_preferida @> array[p_posicion])
     and (
       p_flanco is null
       or (p_flanco = 'ambos' and p.flanco = 'ambos')
       or (p_flanco in ('derecho', 'izquierdo') and p.flanco in (p_flanco, 'ambos'))
     )
     and (p_edad_min is null or p.edad >= p_edad_min)
     and (p_edad_max is null or p.edad <= p_edad_max)
   -- Sin texto, el listado inicial es una sugerencia por reputación; con
   -- texto manda el parecido del nombre y el orden lo fija `username`
   -- para que la misma búsqueda devuelva siempre lo mismo.
   order by
     case when v_texto is null then p.trust_score end desc nulls last,
     case when v_texto is null then null else p.username end asc,
     p.id
   limit v_limite;
end;
$function$;

CREATE OR REPLACE FUNCTION public.exportar_mis_datos()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Inicia sesión para exportar tus datos.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'generado_por', 'exportar_mis_datos (migración 288)',
    'fotos_de_la_galeria', coalesce((
      select jsonb_agg(jsonb_build_object('direccion', f.photo_url, 'fecha', f.created_at) order by f.created_at desc)
        from public.profile_photos f where f.user_id = v_uid), '[]'::jsonb),
    -- 288: los datos de pago piden lo mismo que su pantalla, la sesión con
    -- los dos pasos. Sin eso, el archivo dice que están y cómo traerlos.
    'datos_de_pago_de_tus_recintos', coalesce((
      select jsonb_agg(case when coalesce(auth.jwt() ->> 'aal', '') = 'aal2' then
               jsonb_build_object('recinto', c.nombre, 'rut', d.rut, 'titular', d.razon_social, 'correo', d.correo,
                 'banco', d.banco, 'tipo_cuenta', d.tipo_cuenta, 'numero_cuenta', d.numero_cuenta,
                 'telefono_pagos', d.telefono_pagos, 'actualizado', d.updated_at)
             else jsonb_build_object('recinto', c.nombre, 'protegido', true) end order by c.nombre)
        from public.recinto_datos_pago d
        join public.complejos c on c.id = d.complejo_id
        join public.complejo_admins a on a.complejo_id = d.complejo_id and a.user_id = v_uid and a.rol = 'dueño'
       where d.numero_cuenta is not null or d.rut is not null), '[]'::jsonb),
    'acuerdos_de_pago_que_aceptaste', coalesce((
      select jsonb_agg(jsonb_build_object('recinto', c.nombre, 'version', m.version, 'fecha', m.aceptado_at,
               'titular_rut', case when coalesce(auth.jwt() ->> 'aal', '') = 'aal2' then m.titular_rut end)
             order by m.aceptado_at desc)
        from public.recinto_mandatos m
        left join public.complejos c on c.id = m.complejo_id
       where m.aceptado_por = v_uid), '[]'::jsonb),
    'telefono', (
      select jsonb_build_object('telefono', t.telefono, 'verificado_at', t.verificado_at)
        from public.perfil_telefonos t where t.user_id = v_uid),
    'ubicacion_guardada', (
      select jsonb_build_object('latitud', u.latitud, 'longitud', u.longitud, 'actualizada_at', u.actualizada_at)
        from public.perfil_ubicaciones u where u.user_id = v_uid),
    'reservas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'fecha', r.fecha, 'hora_inicio', r.hora_inicio, 'hora_fin', r.hora_fin,
               'estado', r.estado, 'modalidad', r.modalidad, 'medio_pago', r.medio_pago,
               'precio_total', r.precio_total,
               'rol', case when r.organizador_id = v_uid then 'organizador' else 'participante' end)
             order by r.fecha desc, r.hora_inicio desc)
        from public.reservas r
       where r.organizador_id = v_uid
          or exists (select 1 from public.reserva_participantes p
                      where p.reserva_id = r.id and p.user_id = v_uid)), '[]'::jsonb),
    'pagos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'reserva_id', p.reserva_id, 'monto', p.monto, 'proveedor', p.proveedor,
               'orden_comercio', p.orden_comercio, 'estado', p.estado,
               'creado', p.created_at, 'pagado_at', p.pagado_at)
             order by p.created_at desc)
        from public.pagos p where p.user_id = v_uid), '[]'::jsonb),
    'movimientos_de_saldo', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tipo', b.tipo, 'monto', b.monto, 'reserva_id', b.reserva_id, 'fecha', b.created_at)
             order by b.created_at desc)
        from public.balance_movimientos b where b.user_id = v_uid), '[]'::jsonb),
    'calificaciones_que_diste', coalesce((
      select jsonb_agg(jsonb_build_object(
               'partido_id', g.match_id, 'puntualidad', g.puntualidad, 'fairplay', g.fairplay,
               'nivel', g.nivel, 'comentario', g.comentario, 'fecha', g.created_at)
             order by g.created_at desc)
        from public.ratings g where g.rater_id = v_uid), '[]'::jsonb),
    'calificaciones_de_recintos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'recinto_id', c.complejo_id, 'estrellas', c.estrellas, 'etiquetas', c.etiquetas,
               'comentario', c.comentario, 'fecha', c.created_at)
             order by c.created_at desc)
        from public.complejo_calificaciones c where c.user_id = v_uid), '[]'::jsonb),
    'reportes_que_hiciste', coalesce((
      select jsonb_agg(jsonb_build_object(
               'motivo', x.motivo, 'descripcion', x.descripcion, 'elemento', x.elemento,
               'estado', x.estado, 'fecha', x.created_at)
             order by x.created_at desc)
        from public.user_reports x where x.reporter_id = v_uid), '[]'::jsonb),
    'tickets_de_soporte', coalesce((
      select jsonb_agg(jsonb_build_object(
               'categoria', s.category, 'titulo', s.title, 'descripcion', s.description,
               'estado', s.estado, 'fecha', s.created_at)
             order by s.created_at desc)
        from public.support_tickets s where s.user_id = v_uid), '[]'::jsonb),
    'solicitudes_de_recinto', coalesce((
      select jsonb_agg(jsonb_build_object(
               'recinto', q.nombre_recinto, 'direccion', q.direccion, 'comuna', q.comuna,
               'nombre_dueno', q.nombre_dueno, 'telefono', q.telefono, 'correo', q.correo,
               'mensaje', q.mensaje, 'estado', q.estado, 'fecha', q.created_at)
             order by q.created_at desc)
        from public.solicitudes_recinto q where q.solicitante_id = v_uid), '[]'::jsonb),
    'cuentas_bloqueadas', coalesce((
      select jsonb_agg(jsonb_build_object('cuenta_id', k.blocked_id, 'fecha', k.created_at)
             order by k.created_at desc)
        from public.blocked_users k where k.blocker_id = v_uid), '[]'::jsonb),
    'historial_de_puntaje', coalesce((
      select jsonb_agg(jsonb_build_object(
               'cambio', h.change_amount, 'motivo', h.reason, 'partido_id', h.match_id, 'fecha', h.created_at)
             order by h.created_at desc)
        from public.trust_score_history h where h.user_id = v_uid), '[]'::jsonb),
    'mensajes_que_escribiste', coalesce((
      select jsonb_agg(jsonb_build_object(
               'fecha', m.created_at,
               'conversacion', case
                 when m.receiver_id is not null then 'mensaje directo'
                 when m.match_id is not null then 'partido'
                 when m.club_id is not null then 'club'
                 when m.challenge_id is not null then 'desafío entre clubes'
                 else 'otra' end,
               'texto', m.content)
             order by m.created_at desc)
        from (select * from public.messages
               where sender_id = v_uid
               order by created_at desc
               limit 5000) m), '[]'::jsonb)
  );
end;
$function$;

-- ── Al cumplir 18 ────────────────────────────────────────────
do $$
declare v_falta text;
begin
  select string_agg(m[1], ', ') into v_falta
    from pg_constraint k, regexp_matches(pg_get_constraintdef(k.oid), '''([a-z_]+)''::text', 'g') m
   where k.conrelid = 'public.notifications'::regclass and k.conname = 'notifications_type_check'
     and m[1] <> all (array['match_join', 'friend_request', 'moderacion', 'friend_accept', 'message_new', 'match_reminder', 'match_rate', 'join_request', 'join_approved', 'join_rejected', 'match_cancelled', 'match_updated', 'match_slot_free', 'waitlist_turn', 'match_left', 'match_attendance', 'club_request', 'club_request_accepted', 'club_request_rejected', 'club_member_joined', 'club_member_left', 'club_invite_accepted', 'club_challenge', 'club_challenge_accepted', 'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension', 'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected', 'club_match_published', 'club_match_reserva_omitida', 'club_match_change', 'club_match_change_responded', 'club_match_cancelled', 'club_sancionado', 'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado', 'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada', 'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada', 'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada', 'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago', 'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido', 'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio', 'club_premium_vencido', 'club_pausa', 'reserva_parte_devuelta', 'reserva_participante_salio', 'recinto_pagos', 'cuenta']);
  if v_falta is not null then
    raise exception 'La 288 borraría estos tipos de aviso: %. Súmalos a la lista.', v_falta;
  end if;
end $$;
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'match_join', 'friend_request', 'moderacion', 'friend_accept', 'message_new', 'match_reminder', 'match_rate', 'join_request', 'join_approved', 'join_rejected', 'match_cancelled', 'match_updated', 'match_slot_free', 'waitlist_turn', 'match_left', 'match_attendance', 'club_request', 'club_request_accepted', 'club_request_rejected', 'club_member_joined', 'club_member_left', 'club_invite_accepted', 'club_challenge', 'club_challenge_accepted', 'club_challenge_rejected', 'chat_mention_all', 'club_challenge_extension', 'club_challenge_closed', 'club_challenge_proposal', 'club_challenge_proposal_rejected', 'club_match_published', 'club_match_reserva_omitida', 'club_match_change', 'club_match_change_responded', 'club_match_cancelled', 'club_sancionado', 'club_revision_resuelta', 'club_resultado_propuesto', 'club_resultado_confirmado', 'club_resultado_disputado', 'reserva_confirmada', 'reserva_cancelada', 'reserva_invitacion_capitan', 'reserva_invitacion_jugador', 'reserva_invitacion_rechazada', 'reserva_cuota_recalculada', 'reserva_saldo_insuficiente', 'reserva_cancelacion_solicitada', 'balance_cargado', 'complejo_admin_agregado', 'reserva_recordatorio_pago', 'reserva_participante_quitado', 'reserva_cancelacion_rechazada', 'waitlist_turno_vencido', 'club_invite', 'club_open_challenge_response', 'club_cobro_recordatorio', 'club_premium_vencido', 'club_pausa', 'reserva_parte_devuelta', 'reserva_participante_salio', 'recinto_pagos', 'cuenta']));

create or replace function public.tg_cumplio_18()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  insert into public.notifications (user_id, type, title, body, data)
  values (new.id, 'cuenta', 'Ya puedes aparecer en las búsquedas',
          'Cumpliste 18. Si quieres que te encuentren al buscar jugadores, enciéndelo en Ajustes, en «Visible en búsquedas».',
          jsonb_build_object('motivo', 'cumplio_18'));
  return null;
end;
$function$;
revoke all on function public.tg_cumplio_18() from public, anon, authenticated;
drop trigger if exists trg_cumplio_18 on public.profiles;
create trigger trg_cumplio_18 after update of edad on public.profiles
  for each row when (old.edad < 18 and new.edad >= 18 and new.privacy_visible_in_search is not true)
  execute function public.tg_cumplio_18();
