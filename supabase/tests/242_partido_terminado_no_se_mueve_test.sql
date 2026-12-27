-- Arnés de la migración 242 (auditoría 60): un partido que ya terminó no
-- cambia de fecha, hora ni duración. Datos ficticios; termina en ROLLBACK.
-- El `update` se hace como `authenticated`, igual que la app.
begin;

create temp table fx (org uuid, terminado uuid, en_juego uuid, futuro uuid) on commit drop;
grant select on fx to authenticated;

do $$
declare v_org uuid := gen_random_uuid(); a uuid; b uuid; c uuid;
begin
    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
        confirmation_token, email_change, email_change_token_new, recovery_token
    ) values ('00000000-0000-0000-0000-000000000000', v_org, 'authenticated', 'authenticated',
        'a242-' || v_org || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', '');

    insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles)
    values (v_org, 'Arnés 242: terminado', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.61, now() + interval '10 days', 60, 5, 5)
    returning id into a;
    insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles)
    values (v_org, 'Arnés 242: en juego', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.61, now() + interval '20 days', 90, 5, 5)
    returning id into b;
    insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles)
    values (v_org, 'Arnés 242: futuro', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.61, now() + interval '30 days', 60, 5, 5)
    returning id into c;
    -- Como `postgres` y sin claim: así se simula que el tiempo pasó.
    update public.matches set hora = now() - interval '3 hours' where id = a;
    update public.matches set hora = now() - interval '10 minutes' where id = b;
    insert into fx values (v_org, a, b, c);
end $$;

select set_config('request.jwt.claim.sub', org::text, true),
       set_config('request.jwt.claims', json_build_object('sub', org, 'role', 'authenticated')::text, true)
  from fx;
set local role authenticated;

do $$
declare f record; v_caso text; v_sql text; n int;
begin
    select * into strict f from fx;

    foreach v_sql in array array[
        'update public.matches set hora = now() + interval ''5 days'' where id = %L',
        'update public.matches set duracion_min = 120 where id = %L'
    ] loop
        begin
            execute format(v_sql, f.terminado);
            raise exception 'FALLÓ: se aceptó «%» sobre un partido terminado', v_sql;
        exception when others then
            if sqlerrm not like '%PARTIDO_TERMINADO%' then raise; end if;
        end;
    end loop;

    -- El resto del partido terminado se sigue pudiendo corregir, mandando
    -- incluso la misma hora (así guarda el formulario).
    update public.matches set titulo = 'Arnés 242: corregido', hora = hora, duracion_min = duracion_min where id = f.terminado;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'FALLÓ: no dejó corregir el título'; end if;

    -- Uno que está en juego y uno futuro se mueven como siempre.
    update public.matches set duracion_min = 120 where id = f.en_juego;
    update public.matches set hora = now() + interval '31 days' where id = f.futuro;
    raise notice 'OK 242';
end $$;

rollback;
