-- =============================================================
-- 234. EL PARTIDO COMPARTIDO SE VE SIN CUENTA
--
-- Pedido de Vicente (2026-12-23). El enlace `futfinder.cl/p/<id>` que el
-- organizador manda al grupo de WhatsApp llevaba directo a iniciar sesión,
-- sin mostrar NADA del partido: el primero que lo abría decía «me pide
-- cuenta, ni veo el partido» y la mitad no seguía. Es el canal principal
-- para que llegue gente nueva.
--
-- `partido_publico(id)` devuelve lo que hace falta para decidir «voy»: qué,
-- cuándo, dónde, cuánto, cupos y quién organiza (su @usuario, que ya es
-- público en nóminas y chats). Nada de la nómina ni de los asientos.
--
-- Qué partidos: sólo los partidos abiertos de siempre (sin clubes ni
-- propuesta de desafío). Los de clubes siguen pidiendo cuenta: su lectura
-- ya está restringida a los integrantes de los dos clubes
-- (`matches_read_publico_o_de_mi_club`). Hoy `anon` igual puede leer
-- `matches` por la tabla (SELECT a nivel de tabla), así que esto no abre
-- nada nuevo de los partidos; sí suma el @usuario del organizador, que
-- `anon` no podía leer (`profiles` está cerrado, 142/143/148).
--
-- `security definer`, `search_path = public`, `stable`; ejecutable por
-- `anon` y `authenticated` (grant explícito: el disparador de la 115 le
-- quita `anon` al nacer).
--
-- Idempotente: seguro de re-ejecutar.
-- =============================================================

create or replace function public.partido_publico(p_match_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', m.id,
    'titulo', m.titulo,
    'hora', m.hora,
    'duracion_min', m.duracion_min,
    'region', m.region,
    'comuna', m.comuna,
    'cancha_nombre', m.cancha_nombre,
    'direccion', m.direccion,
    'precio_cuota', m.precio_cuota,
    'cupos_totales', m.cupos_totales,
    'cupos_disponibles', m.cupos_disponibles,
    'modalidad', m.modalidad,
    'nivel', m.nivel,
    'categoria', m.categoria,
    'edad_min', m.edad_min,
    'edad_max', m.edad_max,
    'estado', m.estado,
    'organizador', (select p.username from public.profiles p where p.id = m.id_organizador)
  )
  from public.matches m
  where m.id = p_match_id
    and m.challenge_proposal_id is null
    and m.club_local_id is null
    and m.club_visitante_id is null
$$;

revoke all on function public.partido_publico(uuid) from public;
grant execute on function public.partido_publico(uuid) to anon, authenticated;
