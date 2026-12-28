-- =============================================================
-- FutFinder — pruebas de la migración 268 (el tablero respeta la sanción).
--
--   C1. Un club sancionado no publica.            C2. Ni responde.
--   C3. Ni vuelve a postular una respuesta retirada.
--   C4. Deshacer un rechazo a un club sancionado se rechaza, con texto ajeno.
--   C5. Un club sancionado sí puede retirar lo que ya había publicado.
--   C6. Sin sanción, publicar y responder siguen funcionando.
--   C7. Con la sanción vencida, se puede publicar.
--   C8. El cliente no puede ejecutar la función.
--
-- Corre como `authenticated` y termina en ROLLBACK.
-- =============================================================

begin;

create temp table r268 (caso text, ok boolean, detalle text);

do $$
declare
  U uuid[]; A uuid; B uuid; oa uuid; ob uuid; ra uuid; e text; n int;
  mk text := left(replace(gen_random_uuid()::text, '-', ''), 8);
begin
  select array_agg(gen_random_uuid()) into U from generate_series(1, 2);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', x, 'authenticated', 'authenticated', 'r268-' || x || '@futfinder.test', 'x',
    now(), now(), now(), '{}', '{}', '', '', '', '' from unnest(U) x;
  insert into public.clubs (nombre, slug, created_by) values ('Uno ' || mk, 'uno-' || mk, U[1]) returning id into A;
  insert into public.clubs (nombre, slug, created_by) values ('Dos ' || mk, 'dos-' || mk, U[2]) returning id into B;
  insert into public.club_members (club_id, user_id, rol) values (A, U[1], 'admin'), (B, U[2], 'admin')
  on conflict (club_id, user_id) do update set rol = excluded.rol;

  -- Sin sanción: A y B publican, y A responde a B.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', U[1], 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta)
      values (A, U[1], 'futbol7', now() + interval '3 days') returning id into oa;
    perform set_config('request.jwt.claims', json_build_object('sub', U[2], 'role', 'authenticated')::text, true);
    insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta)
      values (B, U[2], 'futbol7', now() + interval '3 days') returning id into ob;
    perform set_config('request.jwt.claims', json_build_object('sub', U[1], 'role', 'authenticated')::text, true);
    insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por)
      values (ob, A, U[1]) returning id into ra;
    e := 'ok';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C6 sin sanción funciona', e = 'ok', e);

  insert into public.club_sanctions (club_id, motivo, fin_at) values (A, 'arnés 268', now() + interval '14 days');

  -- C4: el que publicó rechaza a A y después quiere deshacerlo.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', U[2], 'role', 'authenticated')::text, true);
    set local role authenticated;
    update public.club_open_challenge_responses set estado = 'rechazada' where id = ra;
    update public.club_open_challenge_responses set estado = 'pendiente' where id = ra;
    e := 'pasó';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C4 deshacer un rechazo', e like 'Ese club está sancionado%', e);

  perform set_config('request.jwt.claims', json_build_object('sub', U[1], 'role', 'authenticated')::text, true);

  begin
    set local role authenticated;
    update public.club_open_challenge_responses set estado = 'retirada' where id = ra;
    update public.club_open_challenge_responses set estado = 'pendiente' where id = ra;
    e := 'pasó';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C3 volver a postular', e like 'Tu club está sancionado hasta el %', e);

  begin
    set local role authenticated;
    insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta)
      values (A, U[1], 'futbol5', now() + interval '4 days');
    e := 'pasó';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C1 publicar', e like 'Tu club está sancionado hasta el %', e);

  delete from public.club_open_challenge_responses where id = ra;
  begin
    set local role authenticated;
    insert into public.club_open_challenge_responses (open_challenge_id, club_id, creado_por) values (ob, A, U[1]);
    e := 'pasó';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C2 responder', e like 'Tu club está sancionado hasta el %', e);

  begin
    set local role authenticated;
    update public.club_open_challenges set estado = 'cancelado' where id = oa;
    get diagnostics n = row_count;
    e := n::text;
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C5 retirar lo propio', e = '1', e);

  update public.club_sanctions set inicio_at = now() - interval '20 days', fin_at = now() - interval '1 day' where club_id = A;
  begin
    set local role authenticated;
    insert into public.club_open_challenges (club_id, creado_por, modalidad, fecha_propuesta)
      values (A, U[1], 'futbol5', now() + interval '4 days');
    e := 'ok';
  exception when others then e := sqlerrm; end;
  reset role;
  insert into r268 values ('C7 sanción vencida', e = 'ok', e);

  insert into r268 select 'C8 el cliente no la ejecuta',
    coalesce(bool_and(not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute')), false), ''
    from pg_proc p where p.proname = 'club_open_challenges_valida_sancion';
end $$;

select caso, case when ok then 'OK' else 'FALLA' end as res, detalle from r268 order by caso;
do $$ begin
  if (select count(*) from r268) <> 8 or exists (select 1 from r268 where ok is not true) then
    raise exception 'arnés 268: hay casos en FALLA';
  end if;
end $$;

rollback;
