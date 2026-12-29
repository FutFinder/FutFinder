-- =============================================================
-- 274. LAS SUBIDAS TIENEN TOPE Y LA SALUD DEL SERVIDOR AVISA SOLA
--
-- 1. TOPE DE SUBIDAS POR CUENTA. Cada bucket limita el tamaño y el tipo de
--    un archivo, pero nada limitaba CUÁNTOS sube una cuenta. Ahora, por
--    cuenta: 80 archivos nuevos en 24 horas y 200 MB guardados en total.
--    La app comprime las fotos, así que un uso normal queda muy lejos.
--    Va en un disparador y no en una política porque un enlace de subida
--    firmado escribe sin pasar por las políticas.
--    Lo que sube el servidor (sin dueño) no cuenta ni se frena.
--
-- 2. LA SALUD AVISA. La auditoría de saldos dejaba su alerta en un log que
--    nadie mira, y un reporte sin revisar no avisaba a nadie. Una vez al día
--    se junta lo que anda mal y, SÓLO si hay algo, cada moderador recibe un
--    aviso. El de ayer sin leer se reemplaza: nunca se acumulan.
--
-- No toca datos existentes.
-- Pruebas: supabase/tests/274_las_subidas_tienen_tope_y_la_salud_avisa_test.sql
-- =============================================================

-- ── 1. Subidas ──
create or replace function public.tg_tope_de_subidas()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoy    integer;
  v_bytes  bigint;
begin
  if new.owner_id is null then
    return new;
  end if;

  select count(*) filter (where created_at > now() - interval '24 hours'),
         coalesce(sum(case when metadata->>'size' ~ '^\d{1,15}$'
                           then (metadata->>'size')::bigint end), 0)
    into v_hoy, v_bytes
    from storage.objects
   where owner_id = new.owner_id
     -- Reemplazar un archivo propio no suma uno nuevo.
     and not (bucket_id = new.bucket_id and name = new.name);

  if v_hoy >= 80 then
    raise exception 'Subiste muchas fotos hoy. Prueba de nuevo mañana.'
      using errcode = 'P0001', detail = 'TOPE_DE_SUBIDAS';
  end if;
  if v_bytes >= 200 * 1024 * 1024 then
    raise exception 'Llegaste al máximo de fotos guardadas. Borra alguna para subir otra.'
      using errcode = 'P0001', detail = 'TOPE_DE_SUBIDAS';
  end if;
  return new;
end;
$$;

revoke all on function public.tg_tope_de_subidas() from public, anon, authenticated;

drop trigger if exists futfinder_tope_de_subidas on storage.objects;
create trigger futfinder_tope_de_subidas
  before insert on storage.objects
  for each row execute function public.tg_tope_de_subidas();

-- ── 2. Salud ──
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
   where avisada_at is null and created_at < now() - interval '1 hour';
  if v_n > 0 then v := v || format('Solicitudes de recinto que no llegaron por correo: %s.', v_n); end if;

  return v;
end;
$$;

revoke all on function public.salud_del_servidor() from public, anon, authenticated;

create or replace function public.avisar_salud_del_servidor()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hallazgos text[] := public.salud_del_servidor();
  v_n integer;
begin
  delete from public.notifications
   where type = 'moderacion' and data->>'motivo' = 'salud' and not read;

  if cardinality(v_hallazgos) = 0 then
    return 0;
  end if;

  insert into public.notifications (user_id, type, title, body, data)
  select m.user_id, 'moderacion', 'Hay cosas por revisar',
         array_to_string(v_hallazgos, ' '),
         jsonb_build_object('motivo', 'salud')
    from public.moderadores m
    join public.profiles p on p.id = m.user_id;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.avisar_salud_del_servidor() from public, anon, authenticated;

-- Media hora después de la auditoría de saldos (12:00 UTC).
select cron.schedule('futfinder-salud', '30 12 * * *', 'select public.avisar_salud_del_servidor();');
