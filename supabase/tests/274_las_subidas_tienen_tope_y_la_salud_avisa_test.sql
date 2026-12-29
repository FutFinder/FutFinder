-- =============================================================
-- FutFinder — pruebas de la migración 274.
--
--   S1-S6  Tope de subidas: cantidad por día, bytes, reemplazo, otra cuenta,
--          servidor, y que ningún cliente llame a las funciones.
--   H1-H7  Salud: calla si todo está bien, avisa sólo a moderadores, no
--          acumula, respeta los avisos de moderación de verdad.
--
-- Termina en ROLLBACK.
-- =============================================================

begin;

create temp table r274 (caso text, ok boolean, detalle text);

do $$
declare
  u uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v text; v_n int; v_h text[]; v_jobs text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r274-' || x || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(u) x;
  insert into public.profiles (id, username) select x, 'r274' || substr(replace(x::text, '-', ''), 1, 10) from unnest(u) x
  on conflict (id) do nothing;

  -- ── Subidas ──
  insert into storage.objects (bucket_id, name, owner_id)
  select 'avatars', u[1] || '/' || g || '.png', u[1]::text from generate_series(1, 80) g;
  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('avatars', u[1] || '/81.png', u[1]::text);
    v := 'entró';
  exception when others then v := sqlerrm; end;
  insert into r274 values ('S1 la número 81 del día se rechaza', v like 'Subiste muchas fotos%', v);

  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('avatars', u[2] || '/1.png', u[2]::text);
    insert into storage.objects (bucket_id, name, owner_id) values ('avatars', 'servidor/r274.png', null);
    v := 'ok';
  exception when others then v := sqlerrm; end;
  insert into r274 values ('S2 no frena a otra cuenta ni al servidor', v = 'ok', v);

  update storage.objects set created_at = now() - interval '2 days' where owner_id = u[1]::text;
  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('avatars', u[1] || '/82.png', u[1]::text);
    v := 'ok';
  exception when others then v := sqlerrm; end;
  insert into r274 values ('S3 al día siguiente puede seguir', v = 'ok', v);

  update storage.objects set metadata = jsonb_build_object('size', 200 * 1024 * 1024) where name = u[2] || '/1.png';
  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('match-covers', u[2] || '/2.png', u[2]::text);
    v := 'entró';
  exception when others then v := sqlerrm; end;
  insert into r274 values ('S4 pasado el máximo guardado se rechaza', v like 'Llegaste al máximo%', v);

  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('avatars', u[2] || '/1.png', u[2]::text)
    on conflict (bucket_id, name) where archived_at is null do nothing;
    v := 'ok';
  exception when others then v := sqlerrm; end;
  insert into r274 values ('S5 reemplazar el mismo archivo no lo frena el tope', v = 'ok', v);

  insert into r274
  select 'S6 ningún cliente ejecuta las funciones', bool_and(not has_function_privilege(rol, f, 'execute')), null
    from unnest(array['anon', 'authenticated']) rol,
         unnest(array['public.tg_tope_de_subidas()', 'public.salud_del_servidor()', 'public.avisar_salud_del_servidor()']) f;

  -- ── Salud: primero se deja todo sano (vuelve atrás con el rollback) ──
  delete from public.auditorias_de_saldo;
  insert into public.auditorias_de_saldo (ok, hallazgos) values (true, '{}');
  update public.user_reports set reviewed_at = now() where reviewed_at is null;
  update public.solicitudes_recinto set avisada_at = now(), estado = 'descartada' where estado = 'nueva';
  update public.complejos set revision_pedida_at = null where not aprobado_futfinder;
  update public.notifications set push_status = 'sent' where push_status = 'failed';
  update public.pagos set estado = 'reversado' where estado = 'reversar';
  delete from cron.job_run_details where status = 'failed';
  insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
  select -jobid, jobid, 'succeeded', now(), now() from cron.job;
  delete from public.moderadores;
  insert into public.moderadores (user_id) values (u[1]);

  v_h := public.salud_del_servidor();
  insert into r274 values ('H1 todo sano: no hay hallazgos', cardinality(v_h) = 0, v_h::text);
  v_n := public.avisar_salud_del_servidor();
  insert into r274 values ('H2 todo sano: no molesta a nadie', v_n = 0
    and not exists (select 1 from public.notifications where data->>'motivo' = 'salud'), v_n::text);

  insert into public.user_reports (reporter_id, reported_id, motivo, created_at)
  select u[2], u[3], motivo, now() - interval '2 days'
    from (select 'spam' as motivo) m;
  delete from public.auditorias_de_saldo;
  insert into public.auditorias_de_saldo (ok, hallazgos) values (false, '{}');
  v_h := public.salud_del_servidor();
  insert into r274 values ('H3 ve el reporte viejo y la auditoría mala',
    v_h::text like '%Reportes sin revisar: 1.%' and v_h::text like '%encontró diferencias%', v_h::text);

  insert into public.notifications (user_id, type, title, data) values (u[1], 'moderacion', 'Otro aviso', '{"decision":"advertir"}');
  perform public.avisar_salud_del_servidor();
  perform public.avisar_salud_del_servidor();
  select count(*) into v_n from public.notifications where data->>'motivo' = 'salud';
  insert into r274 values ('H4 dos días seguidos: un solo aviso, sólo al moderador', v_n = 1
    and exists (select 1 from public.notifications where data->>'motivo' = 'salud' and user_id = u[1]), v_n::text);
  insert into r274 values ('H5 no borra otros avisos de moderación',
    exists (select 1 from public.notifications where user_id = u[1] and title = 'Otro aviso'), null);

  delete from public.auditorias_de_saldo;
  insert into cron.job_run_details (runid, jobid, status, start_time, end_time)
  select -1000 - jobid, jobid, 'failed', now(), now() from cron.job where jobname = 'futfinder-desafios';
  v_h := public.salud_del_servidor();
  insert into r274 values ('H6 nombra la tarea que falló y la auditoría que no corrió',
    v_h::text like '%Tareas que fallaron: desafios.%' and v_h::text like '%no corrió%', v_h::text);

  insert into r274 values ('H7 la tarea diaria quedó programada',
    (select count(*) = 1 from cron.job where jobname = 'futfinder-salud' and active), null);
end $$;

select case when ok then '✅' else '❌' end || ' ' || caso || coalesce(' — ' || detalle, '') from r274 order by caso;
do $$ begin
  if exists (select 1 from r274 where ok is not true) then raise exception 'FALLAN PRUEBAS DE LA 274'; end if;
end $$;
rollback;
