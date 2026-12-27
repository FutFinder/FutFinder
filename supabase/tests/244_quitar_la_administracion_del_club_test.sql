-- =============================================================
-- FutFinder — pruebas de la migración 244 (auditoría profunda, #89).
--
--   A1  Otro administrador (no el creador) no puede quitar la administración.
--   A2  Quien creó el club sí puede quitársela a otro administrador.
--   A3  El único administrador no puede quedarse sin rol por UPDATE.
--   A4  Ceder la administración (transfer_club_admin) sigue funcionando.
--   A5  Un administrador puede dejar de serlo él mismo si queda otro.
--
-- Todo se hace como `authenticated`, igual que la app. ROLLBACK al final.
-- =============================================================

begin;

create temp table r244 (caso text, ok boolean, detalle text);
grant all on r244 to authenticated;

do $$
declare
  v_creador uuid := gen_random_uuid();
  v_otro uuid := gen_random_uuid();
  v_socio uuid := gen_random_uuid();
  v_club uuid; v_m_creador uuid; v_m_otro uuid; v_m_socio uuid;
  v_n int; v_err text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    confirmation_token, email_change, email_change_token_new, recovery_token)
  select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
         'r244-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
    from unnest(array[v_creador, v_otro, v_socio]) u;

  insert into public.clubs (nombre, slug, created_by)
  values ('r244 club', 'r244-' || substr(v_creador::text, 1, 8), v_creador)
  returning id into v_club;
  insert into public.club_members (club_id, user_id, rol) values (v_club, v_creador, 'admin') returning id into v_m_creador;
  insert into public.club_members (club_id, user_id, rol) values (v_club, v_otro, 'admin') returning id into v_m_otro;
  insert into public.club_members (club_id, user_id, rol) values (v_club, v_socio, 'jugador') returning id into v_m_socio;

  -- ── A1 ──
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_otro, 'role', 'authenticated')::text, true);
  v_err := null;
  begin
    update public.club_members set rol = 'jugador' where id = v_m_creador;
    get diagnostics v_n = row_count;
  exception when others then v_err := sqlerrm; v_n := 0;
  end;
  reset role;
  insert into r244 values ('A1 otro admin no quita la administracion', v_n = 0, coalesce(v_err, v_n || ' filas'));
  update public.club_members set rol = 'admin' where id = v_m_creador;

  -- ── A2 ──
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_creador, 'role', 'authenticated')::text, true);
  v_err := null;
  begin
    update public.club_members set rol = 'jugador' where id = v_m_otro;
    get diagnostics v_n = row_count;
    set constraints all immediate;
    set constraints all deferred;
  exception when others then v_err := sqlerrm; v_n := 0;
  end;
  reset role;
  insert into r244 values ('A2 quien creo el club si puede', v_n = 1, coalesce(v_err, v_n || ' filas'));

  -- ── A3: queda un solo admin (el creador) e intenta bajarse ──
  set local role authenticated;
  v_err := null;
  begin
    update public.club_members set rol = 'jugador' where id = v_m_creador;
    set constraints all immediate;
  exception when others then v_err := sqlerrm;
  end;
  set constraints all deferred;
  reset role;
  select count(*) into v_n from public.club_members where club_id = v_club and rol = 'admin';
  insert into r244 values ('A3 el club no se queda sin admin', v_n = 1, coalesce(v_err, v_n || ' admins'));
  update public.club_members set rol = 'admin' where id = v_m_creador;

  -- ── A4: ceder ──
  set local role authenticated;
  v_err := null;
  begin
    perform public.transfer_club_admin(v_m_socio);
    set constraints all immediate;
    set constraints all deferred;
  exception when others then v_err := sqlerrm;
  end;
  reset role;
  select count(*) into v_n from public.club_members where id = v_m_socio and rol = 'admin';
  insert into r244 values ('A4 ceder sigue funcionando', v_n = 1, coalesce(v_err, 'ok'));

  -- ── A5: bajarse uno mismo habiendo otro ──
  update public.club_members set rol = 'admin' where id = v_m_creador;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_socio, 'role', 'authenticated')::text, true);
  v_err := null;
  begin
    update public.club_members set rol = 'jugador' where id = v_m_socio;
    get diagnostics v_n = row_count;
    set constraints all immediate;
    set constraints all deferred;
  exception when others then v_err := sqlerrm; v_n := 0;
  end;
  reset role;
  insert into r244 values ('A5 puede bajarse uno mismo si queda otro', v_n = 1, coalesce(v_err, v_n || ' filas'));
end $$;

select caso, ok, detalle from r244 order by caso;
do $$ begin
  if exists (select 1 from r244 where not ok) or (select count(*) from r244) <> 5 then
    raise exception 'FALLA r244';
  end if;
end $$;

rollback;
