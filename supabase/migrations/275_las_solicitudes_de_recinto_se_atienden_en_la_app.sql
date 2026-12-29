-- =============================================================
-- 275. LAS SOLICITUDES DE RECINTO SE ATIENDEN EN LA APP
--
-- «Quiero sumar mi recinto» sólo se veía por correo o en el panel de
-- Supabase. El aviso diario de la 274 las cuenta y lleva a Moderación, donde
-- no estaban; y como miraba si salió el correo y no si alguien la atendió,
-- habría seguido avisando para siempre.
--
--   1. `moderacion_cola()` trae la quinta cola: `solicitudes_recinto`.
--   2. `moderacion_resolver_solicitud()`: contactada, descartada o autorizar.
--      Autorizar es lo mismo que se hacía a mano: un permiso de UN uso para
--      crear el recinto. No lo publica ni lo aprueba.
--   3. La salud cuenta las que nadie ha atendido en 24 horas.
--
-- No toca datos.
-- Pruebas: supabase/tests/275_las_solicitudes_de_recinto_se_atienden_en_la_app_test.sql
-- =============================================================

create or replace function public.moderacion_cola()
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
                 end,
               'elemento_hora', case when e.tipo = 'partido'
                   then (select m.hora from public.matches m where m.id = e.id) end,
               'created_at', u.created_at,
               'descripcion', u.descripcion,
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

revoke all on function public.moderacion_cola() from public, anon;
grant execute on function public.moderacion_cola() to authenticated;

create or replace function public.moderacion_resolver_solicitud(
  p_solicitud_id uuid,
  p_decision     text,
  p_nota         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.solicitudes_recinto;
begin
  if not public.es_moderador() then
    raise exception 'NO_MODERA' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('contactada', 'descartada', 'autorizar') then
    raise exception 'DECISION_INVALIDA' using errcode = '22023';
  end if;

  select * into s from public.solicitudes_recinto where id = p_solicitud_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'Esa solicitud ya no existe.');
  end if;
  if s.estado not in ('nueva', 'contactada') then
    return jsonb_build_object('ok', false, 'reason', 'Esa solicitud ya está resuelta.');
  end if;

  if p_decision = 'autorizar' then
    if s.solicitante_id is null then
      return jsonb_build_object('ok', false,
        'reason', 'Quien la mandó ya no tiene cuenta. Pídele que se registre y mande otra.');
    end if;
    insert into public.autorizaciones_recinto (user_id, solicitud_id, nota)
    values (s.solicitante_id, s.id, left(nullif(trim(p_nota), ''), 500));
  end if;

  update public.solicitudes_recinto
     set estado = case p_decision when 'autorizar' then 'aprobada' else p_decision end
   where id = s.id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.moderacion_resolver_solicitud(uuid, text, text) from public, anon;
grant execute on function public.moderacion_resolver_solicitud(uuid, text, text) to authenticated;

create or replace function public.salud_del_servidor()
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v   text[] := '{}';
  v_n integer;
  v_t text;
begin
  -- Saldos: la última auditoría salió mal, o no hubo.
  select case when a.ok is null then 'La auditoría de saldos no corrió en las últimas 26 horas.'
              when not a.ok then 'La auditoría de saldos encontró diferencias.' end
    into v_t
    from (select 1) uno
    left join lateral (
      select ok from public.auditorias_de_saldo
       where created_at > now() - interval '26 hours'
       order by created_at desc limit 1) a on true;
  if v_t is not null then v := v || v_t; end if;

  select count(*) into v_n from public.pagos
   where estado = 'reversar' and coalesce(pagado_at, created_at) < now() - interval '24 hours';
  if v_n > 0 then v := v || format('Pagos por devolver hace más de un día: %s.', v_n); end if;

  -- Tareas programadas que fallaron, y las que corren cada pocos minutos y
  -- llevan dos horas sin hacerlo.
  select string_agg(distinct replace(j.jobname, 'futfinder-', ''), ', ') into v_t
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
   where d.status = 'failed' and d.start_time > now() - interval '24 hours';
  if v_t is not null then v := v || format('Tareas que fallaron: %s.', v_t); end if;

  select string_agg(replace(j.jobname, 'futfinder-', ''), ', ' order by j.jobname) into v_t
    from cron.job j
   where j.jobname like 'futfinder-%'
     and (not j.active
          or (j.schedule ~ '^(\*|\*/\d+) \* \* \* \*$'
              and not exists (select 1 from cron.job_run_details d
                               where d.jobid = j.jobid and d.start_time > now() - interval '2 hours')));
  if v_t is not null then v := v || format('Tareas detenidas: %s.', v_t); end if;

  select count(*) into v_n from public.notifications
   where push_status = 'failed' and created_at > now() - interval '24 hours';
  if v_n >= 5 then v := v || format('Avisos al teléfono que fallaron: %s.', v_n); end if;

  -- Lo que espera a una persona del equipo.
  select count(*) into v_n from public.user_reports
   where reviewed_at is null and created_at < now() - interval '24 hours';
  if v_n > 0 then v := v || format('Reportes sin revisar: %s.', v_n); end if;

  select count(*) into v_n from public.complejos
   where revision_pedida_at < now() - interval '24 hours' and not aprobado_futfinder;
  if v_n > 0 then v := v || format('Recintos esperando aprobación: %s.', v_n); end if;

  select count(*) into v_n from public.solicitudes_recinto
   where estado = 'nueva' and created_at < now() - interval '24 hours';
  if v_n > 0 then v := v || format('Solicitudes de recinto sin atender: %s.', v_n); end if;

  return v;
end;
$$;

revoke all on function public.salud_del_servidor() from public, anon, authenticated;
