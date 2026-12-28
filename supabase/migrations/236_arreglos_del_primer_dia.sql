-- =============================================================
-- 236. ARREGLOS DEL PRIMER DÍA EN EL SERVIDOR
--
-- Hallados el 2026-12-23 revisando lo que hace una cuenta nueva en su
-- primera hora. Cuatro cambios independientes:
--
-- 1. `handle_new_user`: quien entra con Google no trae `username` en los
--    metadatos y quedaba con la parte de su correo antes de la @ como
--    @usuario PÚBLICO (`nombre.apellido1990` de un Gmail), que además podía
--    traer «.» o «+», y Editar perfil lo rechazaba al guardar cualquier
--    otra cosa. Ahora: el `username` de los metadatos (como siempre, el
--    registro por correo lo manda); si no viene, el nombre de Google
--    (`full_name`/`name`) limpiado a [a-z0-9_]; si tampoco, 'jugador'. Nunca
--    el correo. Deja sitio para el sufijo numérico dentro de 20 caracteres.
--
-- 2. `get_my_threads` (223): `my_matches` no miraba el estado de la
--    inscripción, así que un partido con la solicitud PENDIENTE (o del que
--    sacaron a la persona) salía en la bandeja de Chat y al abrirlo decía
--    «Tu solicitud todavía está pendiente». Se filtra igual que
--    `get_chat_unread_counts`: 'inscrito' o 'confirmado_gps'. El cuerpo se
--    toma del desplegado y se cambia sólo esa línea (falla si no la
--    encuentra, para no aplicar a ciegas sobre otra versión).
--
-- 3. Al entrar a un partido se crea su `chat_reads` con la hora de entrada:
--    sin fila, `get_chat_unread_counts` contaba como no leído TODO el
--    historial del chat, y la persona nueva veía decenas de mensajes «sin
--    leer» de antes de llegar.
--
-- 4. `send_rating_reminders` (128): avisaba entre 90 y 105 minutos desde el
--    inicio, sin mirar `duracion_min`: en un partido de 120 llegaba en pleno
--    juego. Ahora avisa cuando el partido TERMINÓ (inicio + duración, con el
--    mismo margen de 15 minutos de la tarea programada).
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

-- ── 1. El @usuario de una cuenta nueva ──────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    base    text;
    nombre  text;
    intento text;
    n       integer := 0;
begin
    base := nullif(trim(new.raw_user_meta_data->>'username'), '');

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

    base := coalesce(base, 'jugador');

    intento := base;
    while exists (select 1 from public.profiles where lower(username) = lower(intento)) loop
        n := n + 1;
        intento := base || n::text;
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
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ── 2. La bandeja de Chat sólo con los partidos donde estoy ─────
do $$
declare
  v_def text := pg_get_functiondef('public.get_my_threads()'::regprocedure);
  v_nuevo text;
begin
  if v_def ~ 'a\.estado in \(''inscrito'', ''confirmado_gps''\)' then
    return; -- ya aplicado
  end if;
  v_nuevo := regexp_replace(
    v_def,
    'where a\.id_jugador = v_me(\s*\),\s*my_clubs as)',
    'where a.id_jugador = v_me and a.estado in (''inscrito'', ''confirmado_gps'')\1'
  );
  if v_nuevo = v_def then
    raise exception '236: no encontré my_matches en get_my_threads; revisar a mano';
  end if;
  execute v_nuevo;
end $$;

-- ── 3. El chat del partido parte leído desde que entras ─────────
create or replace function public.tg_chat_leido_al_entrar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.id_jugador is not null
     and new.estado in ('inscrito', 'confirmado_gps')
     and (tg_op = 'INSERT' or old.estado is distinct from new.estado)
     and (tg_op = 'INSERT' or old.estado not in ('inscrito', 'confirmado_gps')) then
    insert into public.chat_reads (user_id, thread_key, last_read_at)
    values (new.id_jugador, 'match:' || new.id_partido::text, now())
    on conflict (user_id, thread_key) do nothing;
  end if;
  return new;
end $$;

revoke all on function public.tg_chat_leido_al_entrar() from public, anon, authenticated;

drop trigger if exists trg_chat_leido_al_entrar on public.attendees;
create trigger trg_chat_leido_al_entrar
  after insert or update of estado on public.attendees
  for each row execute function public.tg_chat_leido_al_entrar();

-- ── 4. Calificar, cuando el partido terminó ─────────────────────
create or replace function public.send_rating_reminders()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
  a record;
begin
  -- Partidos que TERMINARON (inicio + duración) hace menos de 15 minutos y
  -- aún sin recordar. Un partido cancelado no se califica (124).
  for m in
    select id, titulo, cancha_nombre
    from public.matches
    where rating_reminder_sent_at is null
      and estado <> 'cancelado'
      and hora + make_interval(mins => coalesce(duracion_min, 90))
          between now() - interval '15 minutes' and now()
  loop
    for a in
      select distinct id_jugador
      from public.attendees
      where id_partido = m.id
        and estado = 'confirmado_gps'
        and id_jugador is not null
    loop
      perform public.create_notification(
        a.id_jugador,
        'match_rate',
        '¿Cómo estuvo el partido?',
        'Califica a tus compañeros de '
          || coalesce(m.cancha_nombre, m.titulo, 'tu partido'),
        jsonb_build_object('matchId', m.id)
      );
    end loop;

    update public.matches
       set rating_reminder_sent_at = now()
     where id = m.id;
  end loop;
end;
$$;

revoke all on function public.send_rating_reminders() from public, anon, authenticated;
