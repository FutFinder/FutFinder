-- Datos de ejemplo para capturas de Instagram. SOLO base local.
-- Lo corre cargar-demo.mjs después de crear las cuentas @demo.futfinder.test.
-- Es idempotente: borra lo demo anterior (partidos y clubes con [demo] en la
-- descripción) y lo vuelve a crear con horas relativas a ahora, para que la
-- app muestre «Hoy», «Mañana» o el día de la semana con datos frescos.

set client_min_messages = error;

begin;

-- Nombres que se leen bien en pantalla.
create temp table elenco(email text, usuario text, comuna text, trust int, partidos int) on commit drop;
insert into elenco values
 ('matias@demo.futfinder.test','Matías Rojas','Ñuñoa',92,48),
 ('camila@demo.futfinder.test','Camila Torres','Ñuñoa',88,31),
 ('felipe@demo.futfinder.test','Felipe Soto','Providencia',81,27),
 ('juanpablo@demo.futfinder.test','Juan Pablo Díaz','La Reina',95,64),
 ('ignacia@demo.futfinder.test','Ignacia Muñoz','Ñuñoa',90,22),
 ('diego@demo.futfinder.test','Diego Fuentes','Macul',77,19),
 ('seba@demo.futfinder.test','Seba Contreras','Ñuñoa',84,40),
 ('nico@demo.futfinder.test','Nico Araya','Peñalolén',70,12),
 ('mario@demo.futfinder.test','Mario Pizarro','Macul',63,15),
 ('tomas@demo.futfinder.test','Tomás Vera','Providencia',89,36),
 ('benja@demo.futfinder.test','Benja Reyes','Ñuñoa',86,29),
 ('vale@demo.futfinder.test','Vale Castillo','La Reina',93,41),
 ('fran@demo.futfinder.test','Fran Morales','Ñuñoa',80,17),
 ('cata@demo.futfinder.test','Cata Espinoza','Providencia',87,25),
 ('joaquin@demo.futfinder.test','Joaquín Lagos','Macul',78,20),
 ('martina@demo.futfinder.test','Martina Silva','Ñuñoa',91,33),
 ('vicente@demo.futfinder.test','Vicente Cárdenas','La Reina',82,26),
 ('josefa@demo.futfinder.test','Josefa Navarro','Peñalolén',85,18),
 ('agustin@demo.futfinder.test','Agustín Toro','Ñuñoa',79,23),
 ('florencia@demo.futfinder.test','Florencia Ruiz','Providencia',88,30),
 ('lucas@demo.futfinder.test','Lucas Herrera','Macul',74,14),
 ('antonia@demo.futfinder.test','Antonia Vargas','Ñuñoa',90,28),
 ('cristobal@demo.futfinder.test','Cristóbal Núñez','Peñalolén',83,21),
 ('emilia@demo.futfinder.test','Emilia Paredes','La Reina',86,24);

update public.profiles p set
  username = e.usuario, comuna = e.comuna, region = 'Metropolitana',
  trust_score = e.trust, partidos_jugados = e.partidos, asistencias_confirmadas = e.partidos,
  onboarding_completed = true, posicion_preferida = array['medio'], modalidad = 'futbol7', edad = 27
from elenco e join auth.users u on u.email = e.email
where p.id = u.id;

-- Términos vigentes aceptados, para que las cuentas demo entren directo.
-- Si cambia la versión de los términos, actualiza esta fecha.
insert into public.aceptaciones_legales(user_id, version, aceptado_at)
select u.id, '2026-12-01', now() from auth.users u
where u.email like '%@demo.futfinder.test'
  and not exists (select 1 from public.aceptaciones_legales a where a.user_id = u.id and a.version = '2026-12-01');

-- Ubicación de quien saca las capturas (Matías): Ñuñoa.
insert into public.perfil_ubicaciones(user_id, latitud, longitud, actualizada_at)
select u.id, -33.4569, -70.5977, now() from auth.users u where u.email = 'matias@demo.futfinder.test'
on conflict (user_id) do update set latitud = excluded.latitud, longitud = excluded.longitud, actualizada_at = now();

-- Lo demo anterior, fuera (también los partidos que publica grabar.mjs).
delete from public.matches where descripcion like '%[demo]%';
delete from public.matches m using auth.users u
where m.id_organizador = u.id and u.email = 'matias@demo.futfinder.test' and m.titulo = 'Pichanga del viernes';

commit;

-- ── Partidos cerca de Ñuñoa ───────────────────────────────────────
-- El organizador entra solo como asistente (trigger). Los demás se suman
-- después, uno por uno, para que la app genere sus avisos reales.
begin;
create temp table demo_partidos(clave text, org text, titulo text, comuna text, cancha text, lat numeric, lng numeric,
  dia_semana int, hora time, cupos int, llenos int, precio int, nivel text, modalidad text, dur int) on commit drop;
insert into demo_partidos values
 ('jueves','matias','Pichanga del jueves','Ñuñoa','Cancha Los Robles',-33.4545,-70.6010, 4,'21:00',14,12,3500,'intermedio','futbol7',60),
 ('sabado','vale','Pichanga recreativa del sábado','La Reina','Cancha municipal La Reina',-33.4440,-70.5760, 6,'10:30',14,9,0,'recreativo','futbol7',60),
 ('pega','tomas','Futbolito después de la pega','Providencia','Complejo Valdivia',-33.4330,-70.6100, 3,'20:00',10,7,3000,'intermedio','futbol5',60),
 ('noche','joaquin','Baby nocturno','Macul','Complejo Macul Sur',-33.4900,-70.5990, 5,'22:00',10,8,4000,'competitivo','futbol5',60),
 ('domingo','josefa','Fútbol 7 del domingo','Peñalolén','Cancha Las Torres',-33.4720,-70.5590, 7,'11:00',14,10,2500,'recreativo','futbol7',60);

insert into public.matches(id_organizador, titulo, region, comuna, cancha_nombre, direccion, latitud, longitud, hora,
  cupos_totales, cupos_disponibles, precio_cuota, nivel, modalidad, duracion_min, aprobacion, estado, descripcion)
select u.id, d.titulo, 'Metropolitana', d.comuna, d.cancha, d.cancha || ', ' || d.comuna, d.lat, d.lng,
  -- El próximo día de la semana pedido (1 = lunes … 7 = domingo), desde mañana.
  (((now() at time zone 'America/Santiago')::date
     + (((d.dia_semana - extract(isodow from (now() at time zone 'America/Santiago')::date)::int + 6) % 7) + 1))
   + d.hora) at time zone 'America/Santiago',
  d.cupos, d.cupos, d.precio, d.nivel, d.modalidad, d.dur, 'inmediata', 'abierto', 'Partido de ejemplo [demo]'
from demo_partidos d join auth.users u on u.email = d.org || '@demo.futfinder.test';
commit;

-- Se suman jugadores hasta «llenos», sin pasar por los avisos todavía.
begin;
with p as (
  select m.id, m.id_organizador, d.llenos
  from public.matches m
  join (values ('Pichanga del jueves',12),('Pichanga recreativa del sábado',9),('Futbolito después de la pega',7),
               ('Baby nocturno',8),('Fútbol 7 del domingo',10)) d(titulo, llenos) on d.titulo = m.titulo
  where m.descripcion like '%[demo]%'
), j as (
  select u.id, row_number() over (order by u.email) as n
  from auth.users u where u.email like '%@demo.futfinder.test' and u.email not in ('matias@demo.futfinder.test')
)
insert into public.attendees(id_partido, id_jugador, estado, origen)
select p.id, j.id, 'inscrito', 'orden_llegada'
from p join j on j.n < p.llenos and j.id <> p.id_organizador;
commit;

-- Los cupos libres se cuentan desde los inscritos.
update public.matches m set cupos_disponibles = m.cupos_totales - (
  select count(*) from public.attendees a where a.id_partido = m.id and a.estado in ('inscrito','confirmado_gps'))
where m.descripcion like '%[demo]%';

-- ── Clubes ────────────────────────────────────────────────────────
-- Los Robles FC es el club de Matías; los otros tres son rivales cercanos.
-- Van en La Reina y Peñalolén porque en Ñuñoa y Providencia la base local
-- tiene clubes de prueba de otras sesiones que se colarían como rivales.
-- Lo demo se reconoce por el slug terminado en -demo.
begin;
delete from public.clubs where slug like '%-demo';
create temp table demo_clubes(nombre text, slug text, comuna text, admin text, tema text, descripcion text, miembros text[]) on commit drop;
insert into demo_clubes values
 ('Los Robles FC','los-robles-fc-demo','La Reina','matias','green','Pichanga de los jueves desde 2019. Buen ambiente, puntualidad y tercer tiempo.',
   array['camila','felipe','juanpablo','ignacia','diego','seba','nico','benja','fran','martina','agustin','antonia','mario']),
 ('Los Halcones','los-halcones-demo','La Reina','joaquin','blue','Fútbol 7 los fines de semana.', array['lucas','tomas','cata','florencia','vicente']),
 ('La Cantera','la-cantera-demo','Peñalolén','josefa','red','Club de barrio. Buscamos rivales todo el año.', array['cristobal','emilia','vale']),
 ('Deportivo La Reina','deportivo-la-reina-demo','La Reina','vale','yellow','Jugamos sábado por medio.', array[]::text[]);

insert into public.clubs(nombre, slug, descripcion, region, comuna, modalidad, nivel, tema, created_by)
select c.nombre, c.slug, c.descripcion, 'Metropolitana', c.comuna, 'futbol7', 'intermedio', c.tema, u.id
from demo_clubes c join auth.users u on u.email = c.admin || '@demo.futfinder.test';

-- El fundador queda de admin (la app lo hace al crear; acá va a mano).
insert into public.club_members(club_id, user_id, rol)
select cl.id, cl.created_by, 'admin' from public.clubs cl
join demo_clubes c on c.slug = cl.slug
where not exists (select 1 from public.club_members x where x.club_id = cl.id and x.user_id = cl.created_by);

insert into public.club_members(club_id, user_id, rol)
select cl.id, u.id, 'jugador'
from demo_clubes c
join public.clubs cl on cl.slug = c.slug
cross join lateral unnest(c.miembros) m(nombre)
join auth.users u on u.email = m.nombre || '@demo.futfinder.test'
where not exists (select 1 from public.club_members x where x.club_id = cl.id and x.user_id = u.id);
commit;

-- ── Chat del partido «Pichanga del jueves» ─────────────────────────
-- Los mensajes no se pueden editar (trigger) y toman la hora de inserción,
-- así que van uno por uno, en orden y con una pausa entre ellos.
delete from public.messages m using public.matches p
where m.match_id = p.id and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, 'Buenas! Quedan 3 cupos para el jueves ⚽' from auth.users u, public.matches p
where u.email = 'matias@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, 'Me sumo! Llevo pechera blanca' from auth.users u, public.matches p
where u.email = 'camila@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, '¿Hay estacionamiento en la cancha?' from auth.users u, public.matches p
where u.email = 'felipe@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, 'Sí, en la calle de atrás' from auth.users u, public.matches p
where u.email = 'matias@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, 'Llego 20:50 para calentar 💪' from auth.users u, public.matches p
where u.email = 'ignacia@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';
select pg_sleep(1.1);
insert into public.messages(sender_id, match_id, content)
select u.id, p.id, 'Yo llevo la pelota' from auth.users u, public.matches p
where u.email = 'seba@demo.futfinder.test' and p.titulo = 'Pichanga del jueves' and p.descripcion like '%[demo]%';

-- ── Amigos de Matías (para elegir la nómina al publicar) ───────────
insert into public.friendships(requester_id, addressee_id, status)
select m.id, u.id, 'accepted'
from auth.users m, auth.users u
where m.email = 'matias@demo.futfinder.test'
  and u.email in ('camila@demo.futfinder.test','felipe@demo.futfinder.test','ignacia@demo.futfinder.test',
                  'seba@demo.futfinder.test','benja@demo.futfinder.test','diego@demo.futfinder.test')
  and not exists (select 1 from public.friendships f
                  where (f.requester_id = m.id and f.addressee_id = u.id) or (f.requester_id = u.id and f.addressee_id = m.id));
