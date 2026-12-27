-- Arnés de la migración 243 (auditoría 61): quien organiza no queda con dos
-- partidos a la misma hora, ni al publicar ni al mover. Datos ficticios;
-- termina en ROLLBACK. Todo se hace como `authenticated`.
begin;

create temp table fx (org uuid, ajeno uuid) on commit drop;
grant select on fx to authenticated;

do $$
declare v_org uuid := gen_random_uuid(); v_ajeno uuid := gen_random_uuid();
begin
    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
        confirmation_token, email_change, email_change_token_new, recovery_token
    ) select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
        'a243-' || u || '@futfinder.test', 'x', now(), now(), now(), '{}', '{}', '', '', '', ''
      from unnest(array[v_org, v_ajeno]) u;
    insert into fx values (v_org, v_ajeno);
end $$;

create or replace function pg_temp.soy(p uuid) returns void language plpgsql as $$
begin
    perform set_config('request.jwt.claim.sub', p::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
end $$;
grant execute on function pg_temp.soy(uuid) to authenticated;

create or replace function pg_temp.partido(p_hora timestamptz, p_token uuid default gen_random_uuid())
returns jsonb language sql as $$
    select jsonb_build_object(
        'titulo', 'Arnés 243', 'region', 'Región Metropolitana de Santiago', 'comuna', 'Ñuñoa',
        'cancha_nombre', 'Cancha ficticia ' || p_token, 'latitud', -33.4569, 'longitud', -70.6107,
        'hora', p_hora, 'duracion_min', 60, 'jugadores_total', 10, 'client_token', p_token);
$$;
grant execute on function pg_temp.partido(timestamptz, uuid) to authenticated;

set local role authenticated;
do $$
declare
    f record; v_base timestamptz := date_trunc('hour', now()) + interval '15 days';
    v_tok uuid := gen_random_uuid(); uno uuid; dos uuid; ajeno uuid; r jsonb;
begin
    select * into strict f from fx;

    perform pg_temp.soy(f.ajeno);
    ajeno := (public.publicar_partido_con_asientos(pg_temp.partido(v_base + interval '2 days'), '[]') -> 'match' ->> 'id')::uuid;

    perform pg_temp.soy(f.org);
    uno := (public.publicar_partido_con_asientos(pg_temp.partido(v_base, v_tok), '[]') -> 'match' ->> 'id')::uuid;

    -- 1. Publicar encima del propio (RPC y alta directa) se rechaza.
    begin
        perform public.publicar_partido_con_asientos(pg_temp.partido(v_base + interval '30 minutes'), '[]');
        raise exception 'FALLÓ 1: publicó dos partidos a la misma hora';
    exception when others then
        if sqlerrm not like '%CHOQUE_AGENDA_ORGANIZADOR%' then raise; end if;
    end;
    begin
        insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles)
        values (f.org, 'Arnés 243 directo', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.61, v_base, 60, 5, 5);
        raise exception 'FALLÓ 1b: el alta directa publicó encima';
    exception when others then
        if sqlerrm not like '%CHOQUE_AGENDA_ORGANIZADOR%' then raise; end if;
    end;

    -- 2. Reintentar con el mismo token no choca consigo mismo.
    r := public.publicar_partido_con_asientos(pg_temp.partido(v_base, v_tok), '[]');
    if not (r ->> 'duplicate')::boolean then raise exception 'FALLÓ 2'; end if;
    begin
        insert into public.matches (id_organizador, titulo, region, comuna, cancha_nombre, latitud, longitud, hora, duracion_min, cupos_totales, cupos_disponibles, client_token)
        values (f.org, 'Arnés 243', 'Región Metropolitana de Santiago', 'Ñuñoa', 'Cancha ficticia', -33.45, -70.61, v_base, 60, 5, 5, v_tok);
        raise exception 'FALLÓ 2b: el token repetido entró';
    exception when unique_violation then null;
    end;

    -- 3. Uno seguido del otro sí se puede.
    dos := (public.publicar_partido_con_asientos(pg_temp.partido(v_base + interval '1 hour'), '[]') -> 'match' ->> 'id')::uuid;

    -- 4. Mover encima del otro propio se rechaza; guardar sin mover, no.
    begin
        update public.matches set hora = v_base where id = dos;
        raise exception 'FALLÓ 4: movió encima de su otro partido';
    exception when others then
        if sqlerrm not like '%CHOQUE_AGENDA_ORGANIZADOR%' then raise; end if;
    end;
    begin
        update public.matches set duracion_min = 90 where id = uno;
        raise exception 'FALLÓ 4b: alargó encima de su otro partido';
    exception when others then
        if sqlerrm not like '%CHOQUE_AGENDA_ORGANIZADOR%' then raise; end if;
    end;
    update public.matches set titulo = 'Arnés 243 bis', hora = hora, duracion_min = duracion_min where id = uno;

    -- 5. Mover encima de uno ajeno donde estoy inscrito se rechaza.
    perform public.join_match(ajeno);
    begin
        update public.matches set hora = v_base + interval '2 days' where id = dos;
        raise exception 'FALLÓ 5: movió encima de un partido donde está inscrito';
    exception when others then
        if sqlerrm not like '%CHOQUE_AGENDA_ORGANIZADOR%' then raise; end if;
    end;

    -- 6. Uno cancelado no ocupa la hora.
    perform public.cancel_match(uno);
    update public.matches set hora = v_base where id = dos;
    raise notice 'OK 243';
end $$;

rollback;
