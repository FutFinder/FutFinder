import { supabase, isSupabaseConfigured } from './supabase';
import { esModalidadValida, distanciaEntreClubesKm } from '../utils/clubMeta';
import { buildClubPatch, slugClub } from '../utils/clubEdit';
import { esTemaClubValido } from '../theme/clubThemes.js';
import { esNivelClubValido } from '../utils/nivelClub.js';
import {
  crearRegistroDeColumnas,
  leerTolerandoColumnas,
  escribirTolerandoColumnas,
} from '../utils/columnasOpcionales';
import {
  buildRivalClubsQuery, filtrarPorNombre, idsPorCercania, RIVAL_CLUB_COLUMNS,
} from '../utils/rivalClubsQuery';
import { buildMisClubesAdminQuery } from '../utils/permisosDesafio';
import { leerUsuarioLocal } from './sesionLocal';
import { mensajeTopeAdmins, mensajeNoSeEliminoClub } from '../utils/clubAvisos.js';
import { esClubEliminado, sinClubesEliminados } from '../utils/clubEliminado.js';

/**
 * Servicio de clubes.
 *
 * Tope por club según su plan: gratis 15 integrantes, 2 administradores y
 * 2 capitanes; Premium 26, 5 y 5. Lo valida un trigger en la BD
 * (check_club_limits, migración 208).
 *
 * Ingreso al club (club_join_requests):
 *   tipo 'solicitud'  → el jugador pide entrar, un admin responde
 *   tipo 'invitacion' → un admin invita, el jugador responde
 * Al aprobarse, un trigger crea la membresía automáticamente.
 *
 * Regla: un jugador pertenece como máximo a TRES clubes, y sólo una vez a
 * cada uno. Lo valida el trigger `check_user_club_limit` de la migración 24,
 * que reemplazó el límite anterior de un club por persona.
 */

export { LIMITES_POR_PLAN, limitesDelClub, esClubPremium } from '../utils/clubLimits.js';

/**
 * Cuántos clubes puede tener una persona a la vez.
 *
 * Quien lo APLICA es el trigger `check_user_club_limit` (migración 24); acá
 * está para que la interfaz no ofrezca lo que el servidor va a rechazar, que
 * es peor que no ofrecerlo. Se exporta porque el número lo necesitan también
 * las pantallas que deciden si dibujar «Crear club», «Solicitar unirme» o
 * «Explorar clubes».
 */
export const MAX_CLUBES_POR_JUGADOR = 3;

/**
 * Columnas de `clubs` que pueden no existir todavía en un entorno dado,
 * porque las agregó una migración posterior a la creación de la tabla:
 *
 *   modalidad → migración 29 (la UI muestra "FÚTBOL N.A." mientras falte)
 *   tema      → migración 53 (el club se ve verde mientras falte)
 *   nivel     → migración 199 (sin ella el club no muestra nivel)
 *
 * El mecanismo —descubrir el hueco, recordarlo y reintentar sin la columna,
 * avisando de lo que quedó sin guardar— vive en `utils/columnasOpcionales.js`
 * y está probado ahí. Este registro se puede borrar cuando las dos
 * migraciones estén aplicadas en todos los entornos.
 */
const columnasClub = crearRegistroDeColumnas(['modalidad', 'tema', 'nivel', 'categoria']);

// Lo único es el nombre sin tildes ni símbolos: «Real F.C.» choca con «Real FC».
const MENSAJE_NOMBRE_PARECIDO = 'Ya hay un club con un nombre muy parecido. Prueba agregando tu comuna o barrio.';

async function getMe() {
  const { data: { user } } = await leerUsuarioLocal();
  return user?.id || null;
}

/**
 * Crea un club y deja al creador como admin.
 */
export async function createClub({ nombre, descripcion, region, comuna, modalidad, tema, nivel, categoria }) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };

  const nombreClean = (nombre || '').trim();
  if (nombreClean.length < 3 || nombreClean.length > 40) {
    return { error: { message: 'El nombre debe tener entre 3 y 40 caracteres' } };
  }
  // Un nombre de sólo símbolos/emoji pasa el mínimo de caracteres pero
  // `slugClub` sólo deja `a-z0-9\s-`, así que produce un slug vacío. Con el
  // índice único de `clubs.slug`, el SEGUNDO club así chocaría contra el
  // primero con un 23505 que dice «ya existe un club con ese nombre» —
  // falso: lo que choca es el slug vacío. Se corta antes, con un mensaje
  // que sí explica qué pasa.
  if (!slugClub(nombreClean)) {
    return { error: { message: 'El nombre necesita al menos una letra o un número' } };
  }
  // Modalidad, región y comuna dejaron de ser opcionales: un club sin ellas
  // no se puede ubicar ni saber a qué juega. La pantalla ya deshabilita el
  // botón sin los cuatro datos; esto es la misma regla del lado del
  // servicio, para quien llame a `createClub()` sin pasar por esa pantalla.
  if (!esModalidadValida(modalidad)) {
    return { error: { message: 'Elige una modalidad' } };
  }
  if (!region) {
    return { error: { message: 'Elige una región' } };
  }
  if (!comuna) {
    return { error: { message: 'Elige una comuna' } };
  }
  // El tema sí puede venir vacío: la columna es NOT NULL con default
  // 'green' (migración 53), así que «sin elegir» ya tiene un color válido.
  if (tema != null && !esTemaClubValido(tema)) {
    return { error: { message: 'Tema del club no válido' } };
  }
  // El nivel es opcional (migración 199): sin elegir, la columna queda NULL.
  if (nivel != null && !esNivelClubValido(nivel)) {
    return { error: { message: 'Nivel del club no válido' } };
  }

  // Máximo 3 clubes por jugador
  const { count: myClubCount } = await supabase
    .from('club_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', me);
  if ((myClubCount || 0) >= MAX_CLUBES_POR_JUGADOR) {
    return {
      error: { message: `Ya perteneces al máximo de ${MAX_CLUBES_POR_JUGADOR} clubes permitidos` },
    };
  }

  const baseRow = {
    nombre: nombreClean,
    slug: slugClub(nombreClean),
    descripcion: descripcion?.trim() || null,
    region: region || null,
    comuna: comuna || null,
    created_by: me,
    modalidad: modalidad || null,
    // Sin `tema` explícito nunca se manda `null`: violaría el NOT NULL. La
    // columna toma su propio default ('green') en ese caso.
    ...(tema ? { tema } : {}),
    ...(nivel ? { nivel } : {}),
    // Migración 232. Tolerada como `tema`/`nivel` si la columna no existe aún.
    ...(categoria ? { categoria } : {}),
  };

  // Mismo mecanismo que `updateClub()`: si `modalidad` (migración 29) o
  // `tema` (migración 53) no existen todavía en este entorno, reintenta sin
  // esa columna en vez de que el club entero no se pueda crear.
  const { data: club, error } = await escribirTolerandoColumnas({
    registro: columnasClub,
    patch: baseRow,
    escribir: (row) => supabase.from('clubs').insert(row).select().single(),
  });

  if (error) {
    console.error('[FutFinder] createClub:', error);
    if (error.code === '23505') {
      return { error: { message: MENSAJE_NOMBRE_PARECIDO } };
    }
    return { data: null, error };
  }

  // El fundador entra como admin
  const { error: memberError } = await supabase
    .from('club_members')
    .insert({ club_id: club.id, user_id: me, rol: 'admin' });

  if (memberError) {
    console.error('[FutFinder] createClub member:', memberError);
    // rollback manual: el club sin admin no sirve
    await supabase.from('clubs').delete().eq('id', club.id);
    return { data: null, error: memberError };
  }

  return { data: club, error: null };
}

/**
 * Todos los clubes a los que pertenezco (máximo 3).
 * Cada elemento: { club, miRol, totalMiembros }.
 */
export async function getMyClubs() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const me = await getMe();
  if (!me) return { data: [], error: null };

  const { data: memberships, error } = await supabase
    .from('club_members')
    .select('club_id, rol, joined_at')
    .eq('user_id', me)
    .order('joined_at', { ascending: true });
  if (error) {
    console.error('[FutFinder] getMyClubs:', error);
    return { data: [], error };
  }
  if (!memberships || memberships.length === 0) return { data: [], error: null };

  const clubIds = memberships.map((m) => m.club_id);

  const [{ data: clubsData, error: errClubs }, { data: membersData }] = await Promise.all([
    supabase.from('clubs').select('*').in('id', clubIds),
    // Los pausados (213) siguen en el club pero no ocupan cupo: se cuentan
    // los activos, igual que `check_club_limits`.
    supabase.from('club_members').select('club_id').in('club_id', clubIds).eq('congelado', false),
  ]);

  // Sin las fichas no se sabe de qué clubes soy: es un fallo, no «ninguno».
  if (errClubs) {
    console.error('[FutFinder] getMyClubs (clubs):', errClubs);
    return { data: [], error: errClubs };
  }

  const countById = new Map();
  for (const m of membersData || []) {
    countById.set(m.club_id, (countById.get(m.club_id) || 0) + 1);
  }
  const clubById = new Map((clubsData || []).map((c) => [c.id, c]));

  return {
    data: memberships
      .map((m) => ({
        club: clubById.get(m.club_id),
        miRol: m.rol,
        totalMiembros: countById.get(m.club_id) || 1,
      }))
      .filter((m) => m.club),
    error: null,
  };
}

/**
 * Los clubes de OTRA persona, para su perfil público.
 *
 * POR QUÉ NO SIRVE `getMyClubs()`: está atada a `getMe()`. Al abrir el
 * perfil ajeno la pantalla la llamaba igual —necesita MIS clubes para
 * «Invitar a mi club»— y por eso no podía usar ese resultado para la
 * ficha del otro: habría mostrado mi club en su perfil. La guarda que
 * había, `isOwnProfile ? ... : null`, evitaba ese error pero dejaba otro:
 * la tarjeta imprimía «Sin club» sin haberlo mirado nunca.
 *
 * Devuelve `{ data, error }`. Un fallo NO se disfraza de «sin club»: la
 * pantalla tiene que poder distinguir «no pertenece a ninguno» de «no
 * pudimos averiguarlo», que es el mismo error que ya se corrigió en el
 * perfil y en el estado de cuenta.
 *
 * No expone nada nuevo: `club_members` y `clubs` ya son de lectura para
 * cualquier sesión, y la nómina de un club se ve entera desde su ficha.
 */
export async function getClubesDe(userId) {
  if (!isSupabaseConfigured || !userId) return { data: [], error: null };

  const { data: memberships, error } = await supabase
    .from('club_members')
    .select('club_id, rol, joined_at')
    .eq('user_id', userId)
    .order('joined_at', { ascending: true });
  if (error) {
    console.error('[FutFinder] getClubesDe:', error);
    return { data: null, error };
  }
  if (!memberships || memberships.length === 0) return { data: [], error: null };

  const { data: clubsData, error: errorClubs } = await supabase
    .from('clubs')
    .select('id, nombre, foto_url, verificado')
    .in('id', memberships.map((m) => m.club_id));
  if (errorClubs) {
    console.error('[FutFinder] getClubesDe (clubs):', errorClubs);
    return { data: null, error: errorClubs };
  }

  const clubById = new Map((clubsData || []).map((c) => [c.id, c]));
  return {
    data: memberships
      .map((m) => ({ club: clubById.get(m.club_id), rol: m.rol }))
      .filter((m) => m.club),
    error: null,
  };
}

/**
 * Sólo los ids de los clubes a los que pertenezco, con cualquier rol.
 *
 * `getMyClubs()` trae además el club entero y el recuento de integrantes de
 * cada uno: dos consultas más que no hacen falta cuando lo único que se
 * necesita es decidir si un partido de clubes es «de los míos» —qué cupos
 * mostrar y si se ve la dirección exacta—. Eso se pregunta en cada carga de
 * Inicio y de Partidos, así que conviene que sea barato.
 *
 * Devuelve `[]` sin sesión, que es lo correcto: quien no ha entrado no
 * pertenece a ningún club.
 */
export async function getMyClubIds() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const me = await getMe();
  if (!me) return { data: [], error: null };

  const { data, error } = await supabase
    .from('club_members')
    .select('club_id')
    .eq('user_id', me);

  if (error) {
    console.error('[FutFinder] getMyClubIds:', error);
    return { data: [], error };
  }
  return { data: (data || []).map((r) => r.club_id).filter(Boolean), error: null };
}

/**
 * Mis membresías (`club_id`, `rol`) en algunos clubes: los dos de un desafío
 * o los dos de un partido entre clubes.
 *
 * Era la misma consulta copiada a mano en tres pantallas (el hilo del
 * desafío, la propuesta y el cambio de partido). Igual que entonces, un
 * fallo devuelve `[]`: quien llama pierde los atajos de administrador, no la
 * pantalla.
 */
export async function getMisMembresiasEn(userId, clubIds = []) {
  const ids = (clubIds || []).filter(Boolean);
  if (!isSupabaseConfigured || !userId || ids.length === 0) return { data: [], error: null };
  const { data, error } = await supabase
    .from('club_members')
    .select('club_id, rol')
    .eq('user_id', userId)
    .in('club_id', ids);
  if (error) return { data: [], error };
  return { data: data || [], error: null };
}

/**
 * Los clubes que ADMINISTRO, en una sola consulta.
 *
 * `data: []` es «no administro ninguno» y `data: null` es «no se pudo
 * averiguar»: son cosas distintas y tienen que llegar distintas a la
 * pantalla, igual que en `listSancionesDeClubes`. Confundirlas es lo que
 * hizo que «Desafíos» escondiera los botones de aceptar y rechazar sin que
 * nadie pudiera saber por qué —un fallo de carga y una falta de permisos se
 * veían exactamente igual—.
 *
 * Sin sesión también devuelve `null`: quien no ha entrado no es que no
 * administre clubes, es que todavía no sabemos quién es.
 */
export async function getMisClubesAdmin() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const me = await getMe();
  if (!me) {
    return { data: null, error: { message: 'No se pudo comprobar tu sesión.' } };
  }

  const { data, error } = await buildMisClubesAdminQuery(supabase, me);
  if (error) {
    console.error('[FutFinder] getMisClubesAdmin:', error);
    return { data: null, error: { message: error.message || 'No se pudo comprobar tu rol.' } };
  }
  return { data: (data || []).map((r) => r.club_id).filter(Boolean), error: null };
}

/**
 * Compat: primer club del usuario o null.
 * Usar getMyClubs() cuando se necesiten todos, y `getMisClubesAdmin()`
 * cuando lo que se decide es un permiso: comparar contra el PRIMER club
 * deja fuera a quien administra varios.
 */
export async function getMyClub() {
  const { data, error } = await getMyClubs();
  return { data: (data || [])[0] || null, error };
}

/**
 * Detalle de un club por id.
 */
export async function getClubById(clubId) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase
    .from('clubs')
    .select('*')
    .eq('id', clubId)
    .single();
  if (error) console.error('[FutFinder] getClubById:', error);
  if (esClubEliminado(data)) return { data: null, error: { message: 'No encontrado' } };
  return { data, error };
}

/**
 * Busca clubes por nombre (para descubrir y solicitar entrar).
 *
 * `region`/`comuna` viajan EN la consulta, no como un filtro posterior en el
 * cliente. Antes `ClubExplorer` pedía sólo `searchClubs('')` una vez —30
 * clubes como mucho— y filtraba nombre/región/comuna sobre esa misma
 * fotografía: con más de 30 clubes en la base, uno real y bien escrito podía
 * no aparecer nunca por buscarlo, porque ni siquiera había llegado al
 * teléfono. Acepta tanto `searchClubs('texto')` (forma antigua) como
 * `searchClubs({ query, region, comuna })`.
 */
export async function searchClubs(args = '') {
  if (!isSupabaseConfigured) return { data: [], error: null };

  const { query = '', region = null, comuna = null, categoria = null, limit = 30 } =
    typeof args === 'string' ? { query: args } : args || {};

  const BASE_COLS =
    'id, nombre, slug, descripcion, foto_url, region, comuna, verificado, plan, modalidad, tema, nivel, categoria';

  const buscar = (cols) => {
    let q = supabase
      .from('clubs')
      .select(cols)
      // los verificados tienen prioridad en búsquedas
      .order('verificado', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(limit);
    q = filtrarPorNombre(q, query);
    if (region) q = q.eq('region', region);
    if (comuna) q = q.eq('comuna', comuna);
    if (categoria && cols.includes('categoria')) q = q.eq('categoria', categoria);
    return q;
  };

  // `modalidad` (29) y `tema` (53) se piden solo si este entorno las tiene.
  const { data, error } = await leerTolerandoColumnas({
    registro: columnasClub,
    columnas: BASE_COLS,
    leer: buscar,
  });

  if (error) {
    console.error('[FutFinder] searchClubs:', error);
    return { data: [], error };
  }

  // cantidad de miembros por club, en una sola query
  const ids = (data || []).map((c) => c.id);
  let countById = new Map();
  if (ids.length > 0) {
    const { data: members } = await supabase
      .from('club_members')
      .select('club_id')
      .in('club_id', ids)
      .eq('congelado', false);
    for (const m of members || []) {
      countById.set(m.club_id, (countById.get(m.club_id) || 0) + 1);
    }
  }

  return {
    data: sinClubesEliminados(data).map((c) => ({ ...c, total_miembros: countById.get(c.id) || 0 })),
    error: null,
  };
}

/**
 * Región y comuna de TODOS los clubes, para las opciones del filtro de
 * Explorar: sacadas de la primera página, una comuna con clubes antiguos no
 * aparecía.
 */
export async function listUbicacionesDeClubes() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const filas = [];
  const TRAMO = 1000;
  for (let desde = 0; ; desde += TRAMO) {
    const { data, error } = await supabase
      .from('clubs')
      .select('region, comuna')
      .order('id')
      .range(desde, desde + TRAMO - 1);
    if (error) {
      console.error('[FutFinder] listUbicacionesDeClubes:', error);
      return { data: filas, error };
    }
    filas.push(...(data || []));
    if ((data || []).length < TRAMO) return { data: filas, error: null };
  }
}

/**
 * Clubes que pueden ser rivales de un desafío.
 *
 * Se diferencia de `searchClubs()` en que excluye el club que reta y TODOS
 * los clubes del usuario, y en que la exclusión viaja dentro de la consulta
 * (ver src/utils/rivalClubsQuery.js). Un club propio no debe llegar nunca a
 * la lista: ni con el botón deshabilitado, ni escondido en la respuesta.
 *
 * Esta es la segunda de las tres capas que exige la regla. La tercera —y la
 * única que un cliente modificado no puede saltarse— es el trigger
 * `club_challenges_valida_rival()` de la migración 41.
 */
export async function listRivalCandidates({
  retadorClubId = null,
  query = '',
  region = null,
  comuna = null,
  categoria = null,
  limit = 30,
} = {}) {
  if (!isSupabaseConfigured) return { data: [], error: null };

  // Sin saber cuáles son los míos no se puede excluirlos.
  const { data: mis, error: errMis } = await getMyClubs();
  if (errMis) return { data: [], error: errMis };
  const excludeIds = [
    retadorClubId,
    ...(mis || []).map((m) => m.club?.id),
  ].filter(Boolean);

  // El tema del rival viaja en la consulta para que su tarjeta se pinte con
  // SU color; si la migración 53 no está aplicada, se reintenta sin él.
  const traer = (extra = {}) => leerTolerandoColumnas({
    registro: columnasClub,
    columnas: RIVAL_CLUB_COLUMNS,
    leer: (columns) => buildRivalClubsQuery(supabase, {
      excludeIds, query, region, comuna, categoria, limit, columns, ...extra,
    }),
  });

  // Sin filtros, primero los de más cerca: con más de `limit` clubes en el
  // país, los últimos creados dejaban fuera al vecino de siempre.
  const base = (mis || []).find((m) => m.club?.id === retadorClubId)?.club;
  let cercanos = [];
  if (base?.region && !query.trim() && !region && !comuna) {
    const { data: deLaRegion } = await buildRivalClubsQuery(supabase, {
      excludeIds, region: base.region, categoria, limit: 1000, columns: 'id, region, comuna, categoria',
    });
    const ids = idsPorCercania(base, deLaRegion, distanciaEntreClubesKm, limit);
    if (ids.length > 0) {
      const { data: fichas } = await traer({ soloIds: ids });
      const porId = new Map((fichas || []).map((c) => [c.id, c]));
      cercanos = ids.map((id) => porId.get(id)).filter(Boolean);
    }
  }

  const { data: otros, error } = cercanos.length < limit
    ? await traer({
      excludeIds: [...excludeIds, ...cercanos.map((c) => c.id)], limit: limit - cercanos.length,
    })
    : { data: [], error: null };
  const data = [...cercanos, ...(otros || [])];

  if (error && data.length === 0) {
    console.error('[FutFinder] listRivalCandidates:', error);
    return { data: [], error };
  }

  const ids = (data || []).map((c) => c.id);
  const countById = new Map();
  if (ids.length > 0) {
    const { data: members } = await supabase
      .from('club_members')
      .select('club_id')
      .in('club_id', ids)
      .eq('congelado', false);
    for (const m of members || []) {
      countById.set(m.club_id, (countById.get(m.club_id) || 0) + 1);
    }
  }

  return {
    data: sinClubesEliminados(data).map((c) => ({ ...c, total_miembros: countById.get(c.id) || 0 })),
    error: null,
  };
}

/**
 * Miembros de un club con su perfil y reputación.
 */
export async function listMembers(clubId) {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const { data: members, error } = await supabase
    .from('club_members')
    .select('id, user_id, rol, joined_at, congelado')
    .eq('club_id', clubId)
    .order('rol', { ascending: true }) // admins primero
    .order('joined_at', { ascending: true });
  if (error) {
    console.error('[FutFinder] listMembers:', error);
    return { data: [], error };
  }
  if (!members || members.length === 0) return { data: [], error: null };

  const ids = members.map((m) => m.user_id);
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, username, foto_url, trust_score, posicion_preferida, comuna, flanco')
    .in('id', ids);
  const byId = new Map((profiles || []).map((p) => [p.id, p]));

  // El apodo vive en su propia tabla, con su propia RLS (migración 91):
  // sólo lo ve un compañero de este mismo club, nunca alguien de afuera.
  // Una consulta sin filas no es un error — la mayoría de los integrantes
  // no tiene apodo puesto — así que ni siquiera se mira `error` acá.
  const memberIds = members.map((m) => m.id);
  const { data: apodos } = await supabase
    .from('club_member_apodos')
    .select('member_id, apodo')
    .in('member_id', memberIds);
  const apodoPorMiembro = new Map((apodos || []).map((a) => [a.member_id, a.apodo]));

  return {
    data: members.map((m) => ({
      member_id: m.id,
      user_id: m.user_id,
      rol: m.rol,
      joined_at: m.joined_at,
      // 213: en pausa porque el club dejó de pagar Premium. No ocupa cupo.
      congelado: m.congelado === true,
      username: byId.get(m.user_id)?.username || 'jugador',
      foto_url: byId.get(m.user_id)?.foto_url || null,
      // Sin perfil no hay reputación: `null` para que la lista escriba
      // «N.A.» en vez de regalar un 100 que nadie se ganó.
      trust_score: byId.get(m.user_id)?.trust_score ?? null,
      posicion_preferida: byId.get(m.user_id)?.posicion_preferida || [],
      comuna: byId.get(m.user_id)?.comuna || null,
      flanco: byId.get(m.user_id)?.flanco || null,
      apodo: apodoPorMiembro.get(m.id) || null,
    })),
    error: null,
  };
}

/**
 * Solicita unirse a un club (tipo 'solicitud', responde un admin).
 */
export async function requestToJoin(clubId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };

  const { data: alreadyMember } = await supabase
    .from('club_members')
    .select('id')
    .eq('user_id', me)
    .eq('club_id', clubId)
    .maybeSingle();
  if (alreadyMember) {
    return { error: { message: 'Ya eres miembro de este club' } };
  }

  const { count: myClubCount } = await supabase
    .from('club_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', me);
  if ((myClubCount || 0) >= MAX_CLUBES_POR_JUGADOR) {
    return {
      error: { message: `Ya perteneces al máximo de ${MAX_CLUBES_POR_JUGADOR} clubes permitidos` },
    };
  }

  const { data, error } = await supabase
    .from('club_join_requests')
    .insert({ club_id: clubId, user_id: me, tipo: 'solicitud' })
    .select()
    .single();
  if (error) {
    console.error('[FutFinder] requestToJoin:', error);
    if (error.code === '23505') {
      return { error: { message: 'Ya tienes una solicitud pendiente en este club' } };
    }
  }
  return { data, error };
}

/**
 * Invita a un jugador al club (tipo 'invitacion', responde el jugador).
 * Solo admins (lo garantiza la RLS).
 */
export async function inviteToClub(clubId, userId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };

  const { data: alreadyInThisClub } = await supabase
    .from('club_members')
    .select('id')
    .eq('user_id', userId)
    .eq('club_id', clubId)
    .maybeSingle();
  if (alreadyInThisClub) {
    return { error: { message: 'Ese jugador ya es miembro de este club' } };
  }

  const { count: theirClubCount } = await supabase
    .from('club_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if ((theirClubCount || 0) >= MAX_CLUBES_POR_JUGADOR) {
    return {
      error: { message: `Ese jugador ya pertenece al máximo de ${MAX_CLUBES_POR_JUGADOR} clubes` },
    };
  }

  const { data, error } = await supabase
    .from('club_join_requests')
    .insert({ club_id: clubId, user_id: userId, tipo: 'invitacion' })
    .select()
    .single();
  if (error) {
    console.error('[FutFinder] inviteToClub:', error);
    if (error.code === '23505') {
      return { error: { message: 'Ese jugador ya tiene una invitación o solicitud pendiente' } };
    }
    // Sin decir por qué: puede ser un bloqueo, y eso no se le cuenta a nadie.
    if (error.code === '42501') {
      return { error: { message: 'No puedes invitar a esta persona.' } };
    }
  }
  return { data, error };
}

/**
 * Aprueba o rechaza una request (solicitud si soy admin, invitación si soy
 * el invitado). Al aprobar, el trigger de la BD crea la membresía.
 */
export async function respondToRequest(requestId, approve) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { data, error } = await supabase
    .from('club_join_requests')
    .update({
      status: approve ? 'approved' : 'rejected',
      responded_at: new Date().toISOString(),
    })
    .eq('id', requestId)
    .eq('status', 'pending')
    .select()
    .single();
  if (error) {
    console.error('[FutFinder] respondToRequest:', error);
    // Cero filas: ya la respondieron o la cancelaron (otro dispositivo).
    if (error.code === 'PGRST116') {
      return { error: { code: error.code, message: 'Esta invitación o solicitud ya no está vigente.' } };
    }
    // los triggers lanzan excepciones con mensajes descriptivos
    if (error.message?.includes('límite') || error.message?.includes('máximo de 3 clubes')) {
      return { error: { message: error.message } };
    }
    if (error.code === '23505') {
      return { error: { message: 'El jugador ya es miembro de este club' } };
    }
  }
  return { data, error };
}

/**
 * Solicitudes pendientes de un club (vista de admin), con perfil.
 */
export async function listPendingRequests(clubId) {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const { data, error } = await supabase
    .from('club_join_requests')
    .select('id, user_id, tipo, created_at')
    .eq('club_id', clubId)
    .eq('status', 'pending')
    .eq('tipo', 'solicitud')
    .order('created_at', { ascending: true });
  if (error) {
    console.error('[FutFinder] listPendingRequests:', error);
    return { data: [], error };
  }
  if (!data || data.length === 0) return { data: [], error: null };

  const ids = data.map((r) => r.user_id);
  const { data: profiles, error: errPerfiles } = await supabase
    .from('profiles')
    .select('id, username, foto_url, trust_score, comuna')
    .in('id', ids);
  if (errPerfiles) {
    console.error('[FutFinder] listPendingRequests (perfiles):', errPerfiles);
    return { data: [], error: errPerfiles };
  }
  const byId = new Map((profiles || []).map((p) => [p.id, p]));

  return {
    data: data.map((r) => ({
      request_id: r.id,
      user_id: r.user_id,
      created_at: r.created_at,
      username: byId.get(r.user_id)?.username || 'jugador',
      foto_url: byId.get(r.user_id)?.foto_url || null,
      trust_score: byId.get(r.user_id)?.trust_score ?? null,
      comuna: byId.get(r.user_id)?.comuna || null,
    })),
    error: null,
  };
}

/**
 * Ids de los jugadores con una invitación del club todavía sin responder.
 *
 * La usa «Invitar jugadores» para recordar a quién ya se invitó al volver a
 * entrar (auditoría de flujos, 2026-12-20): antes la marca «Invitado» vivía
 * sólo en memoria y se perdía al salir. La política de lectura de
 * `club_join_requests` deja ver todas las del club sólo al administrador; a
 * quien invita con permiso sin serlo le devuelve `[]`, y queda como antes.
 */
export async function listPendingInvitations(clubId) {
  if (!isSupabaseConfigured || !clubId) return { data: [], error: null };
  const { data, error } = await supabase
    .from('club_join_requests')
    .select('user_id')
    .eq('club_id', clubId)
    .eq('status', 'pending')
    .eq('tipo', 'invitacion');
  if (error) {
    console.error('[FutFinder] listPendingInvitations:', error);
    return { data: [], error };
  }
  return { data: (data || []).map((r) => r.user_id).filter(Boolean), error: null };
}

/**
 * Invitaciones pendientes que ME mandaron, con datos del club.
 */
export async function listMyInvitations() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const me = await getMe();
  if (!me) return { data: [], error: null };

  const { data, error } = await supabase
    .from('club_join_requests')
    .select('id, club_id, created_at')
    .eq('user_id', me)
    .eq('status', 'pending')
    .eq('tipo', 'invitacion')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[FutFinder] listMyInvitations:', error);
    return { data: [], error };
  }
  if (!data || data.length === 0) return { data: [], error: null };

  const ids = data.map((r) => r.club_id);
  const { data: clubs } = await supabase
    .from('clubs')
    .select('id, nombre, foto_url, comuna, verificado, modalidad, tema')
    .in('id', ids);
  const byId = new Map((clubs || []).map((c) => [c.id, c]));

  // Los integrantes, en una sola consulta. Sin esto la tarjeta del
  // explorador decía «0 integrantes» de un club con dos: `ClubExplorerCard`
  // lee `club.total_miembros` y cae a 0 cuando no llega. Es el mismo cierre
  // que ya hacen `searchClubs()` y `listRivalCandidates()`.
  const countById = new Map();
  const { data: members } = await supabase
    .from('club_members')
    .select('club_id')
    .in('club_id', ids)
    .eq('congelado', false);
  for (const m of members || []) {
    countById.set(m.club_id, (countById.get(m.club_id) || 0) + 1);
  }

  return {
    data: data.map((r) => {
      const club = byId.get(r.club_id);
      return {
        request_id: r.id,
        club_id: r.club_id,
        created_at: r.created_at,
        club: club ? { ...club, total_miembros: countById.get(r.club_id) || 0 } : null,
      };
    }).filter((r) => r.club),
    error: null,
  };
}

/**
 * Solicitudes de ingreso que YO envié y siguen esperando respuesta.
 *
 * Espejo de `listMyInvitations()` con el otro `tipo`. Existe porque la
 * portada de Clubes necesita saber si alguien sin club está esperando una
 * respuesta, y `getMyRequestTo()` no sirve para eso: exige saber a qué club
 * preguntarle, y quien postula a su primer club no tiene ese id en ninguna
 * parte.
 *
 * La consulta no necesita `club_id`: la RLS de `club_join_requests` deja al
 * jugador leer sus propias solicitudes (`tipo = 'solicitud' and auth.uid() =
 * user_id`, migración 11) y el índice `(user_id, status)` de esa misma
 * migración es justo el que usa.
 */
export async function listMyRequests() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const me = await getMe();
  if (!me) return { data: [], error: null };

  const { data, error } = await supabase
    .from('club_join_requests')
    .select('id, club_id, created_at')
    .eq('user_id', me)
    .eq('status', 'pending')
    .eq('tipo', 'solicitud')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[FutFinder] listMyRequests:', error);
    return { data: [], error };
  }
  if (!data || data.length === 0) return { data: [], error: null };

  const ids = data.map((r) => r.club_id);
  const { data: clubs } = await supabase
    .from('clubs')
    .select('id, nombre, foto_url, comuna, verificado, modalidad, tema')
    .in('id', ids);
  const byId = new Map((clubs || []).map((c) => [c.id, c]));

  return {
    data: data.map((r) => ({
      request_id: r.id,
      club_id: r.club_id,
      created_at: r.created_at,
      club: byId.get(r.club_id) || null,
    })).filter((r) => r.club),
    error: null,
  };
}

/**
 * Retira una invitación que todavía no se responde. Cero filas es que ya la
 * respondió (o que lo pendiente es una solicitud suya).
 */
export async function retirarInvitacion(clubId, userId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { data, error } = await supabase
    .from('club_join_requests')
    .delete()
    .eq('club_id', clubId)
    .eq('user_id', userId)
    .eq('tipo', 'invitacion')
    .eq('status', 'pending')
    .select('id');
  if (error) {
    console.error('[FutFinder] retirarInvitacion:', error);
    return { error: { message: 'Revisa tu conexión e inténtalo de nuevo.' } };
  }
  if (!data?.length) return { error: { message: 'Esa invitación ya no está pendiente.' } };
  return { error: null };
}

/**
 * Cancela mi solicitud pendiente a un club.
 */
export async function cancelRequest(requestId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { error } = await supabase
    .from('club_join_requests')
    .delete()
    .eq('id', requestId);
  if (error) console.error('[FutFinder] cancelRequest:', error);
  return { error };
}

/**
 * Mi solicitud pendiente hacia un club (para saber qué botón mostrar).
 */
// `tipo` importa: 'solicitud' la mandé yo, 'invitacion' me la mandó el club y
// lo que corresponde es aceptarla o rechazarla.
export async function getMyRequestTo(clubId) {
  if (!isSupabaseConfigured) return { data: null, error: null };
  const me = await getMe();
  if (!me) return { data: null, error: null };
  const { data, error } = await supabase
    .from('club_join_requests')
    .select('id, tipo, status, created_at')
    .eq('club_id', clubId)
    .eq('user_id', me)
    .eq('status', 'pending')
    .maybeSingle();
  if (error) console.error('[FutFinder] getMyRequestTo:', error);
  return { data, error };
}

/**
 * Salir del club.
 *  - Si soy el último miembro, el club se elimina.
 *  - Si soy admin y quedan otros miembros, no puedo salir (debo
 *    expulsarlos primero o ceder la administración).
 */
export async function leaveClub(clubId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!clubId) return { error: { message: 'clubId requerido' } };
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };

  const { data: membership } = await supabase
    .from('club_members')
    .select('id, club_id, rol')
    .eq('user_id', me)
    .eq('club_id', clubId)
    .maybeSingle();
  if (!membership) return { error: { message: 'No perteneces a este club' } };

  const { count } = await supabase
    .from('club_members')
    .select('id', { count: 'exact', head: true })
    .eq('club_id', membership.club_id);

  if (count === 1) {
    // Último miembro: al irse, el servidor cierra el club
    // (`trg_auto_delete_empty_club`): lo borra o, si tiene historia, lo deja
    // como «Club eliminado» (migración 282).
    const { error, count: deleted } = await supabase
      .from('club_members')
      .delete({ count: 'exact' })
      .eq('id', membership.id);
    if (error) {
      console.error('[FutFinder] leaveClub cierre error:', error);
      return { error: { message: mensajeNoSeEliminoClub(error) } };
    }
    if (deleted === 0) {
      console.error('[FutFinder] leaveClub cierre: 0 filas');
      return { error: { message: 'No se pudo eliminar el club. Inténtalo de nuevo.' } };
    }
    await limpiarFotosDelClub(clubId);
    return { error: null, clubDeleted: true };
  }

  if (membership.rol === 'admin') {
    // ¿quedan otros admins? (un club puede tener hasta 3)
    const { count: adminCount } = await supabase
      .from('club_members')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', membership.club_id)
      .eq('rol', 'admin');
    if ((adminCount || 0) <= 1) {
      return {
        error: {
          message: 'Eres el único administrador. Antes de salir, cede la administración a otro integrante, nombra otro administrador o quita a los demás.',
        },
      };
    }
  }

  const { error, count: deleted } = await supabase
    .from('club_members')
    .delete({ count: 'exact' })
    .eq('id', membership.id);
  if (error) {
    console.error('[FutFinder] leaveClub delete member error:', error);
    return { error };
  }
  if (deleted === 0) {
    const err = { message: 'No se pudo salir del club. Inténtalo de nuevo.' };
    console.error('[FutFinder] leaveClub: 0 filas eliminadas (RLS bloqueó la operación)');
    return { error: err };
  }
  return { error: null };
}

/**
 * Expulsa a un miembro (solo admins, lo garantiza la RLS).
 */
export async function removeMember(memberId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { error } = await supabase
    .from('club_members')
    .delete()
    .eq('id', memberId);
  if (error) console.error('[FutFinder] removeMember:', error);
  return { error };
}

/**
 * Promueve un miembro a admin. El trigger check_club_limits valida en la BD
 * el tope de 3 administradores por club.
 */
export async function promoteToAdmin(memberId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!memberId) return { error: { message: 'memberId requerido' } };

  // .select() (array) en vez de .single() para no lanzar PGRST116 cuando
  // el trigger de límites bloquea el update o RLS filtra la fila devuelta.
  const { data, error } = await supabase
    .from('club_members')
    .update({ rol: 'admin' })
    .eq('id', memberId)
    .select('id, rol');

  if (error) {
    console.error('[FutFinder] promoteToAdmin:', error);
    if (error.message?.includes('límite')) {
      return {
        error: {
          message: mensajeTopeAdmins(error.message),
        },
      };
    }
    return { data: null, error };
  }

  // Update sin error pero 0 filas: RLS lo bloqueó (no eres admin del club)
  if (!data || data.length === 0) {
    return {
      error: { message: 'No se pudo promover. Solo un administrador del club puede hacerlo.' },
    };
  }

  return { data: data[0], error: null };
}

/**
 * Nombra o quita el capitán de un integrante. `on=true` lo nombra
 * capitán; `on=false` lo vuelve a jugador.
 *
 * No cuenta contra el tope de administradores, pero desde la 208 tiene el
 * suyo: 2 capitanes en un club gratis y 5 en uno Premium. Si se pasa,
 * `check_club_limits` rechaza y el error vuelve con el mensaje del tope.
 * Puede haber más de un capitán a la vez — es un rol más, no una banda que
 * se le saca a alguien para dársela a otro.
 *
 * `.neq('rol', 'admin')` es una guarda de más, no de la RLS: esta función
 * es sólo para alternar entre capitán y jugador, nunca para tocar a un
 * administrador por accidente si algún día se llama mal desde la interfaz.
 */
export async function setCaptain(memberId, on) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!memberId) return { error: { message: 'memberId requerido' } };

  const { data, error } = await supabase
    .from('club_members')
    .update({ rol: on ? 'capitan' : 'jugador' })
    .eq('id', memberId)
    .neq('rol', 'admin')
    .select('id, rol');

  if (error) {
    console.error('[FutFinder] setCaptain:', error);
    return { data: null, error };
  }
  if (!data || data.length === 0) {
    return {
      error: { message: 'No se pudo actualizar. Solo un administrador del club puede hacerlo.' },
    };
  }
  return { data: data[0], error: null };
}

/**
 * Pone o quita el apodo de un integrante DENTRO de este club — sólo lo ven
 * sus compañeros de club (migración 91: RLS propia de `club_member_apodos`,
 * distinta de la de `club_members`, que es pública). Un apodo vacío lo
 * quita en vez de guardar una fila en blanco. Lo puede cambiar la propia
 * persona o un administrador del club — lo valida `set_apodo_club()` en
 * el servidor, no esta función.
 */
export async function setApodo(memberId, apodo) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!memberId) return { error: { message: 'memberId requerido' } };

  const { data, error } = await supabase.rpc('set_apodo_club', {
    p_member_id: memberId,
    p_apodo: apodo,
  });
  if (error) {
    console.error('[FutFinder] setApodo:', error);
    return { data: null, error: { message: error.message || 'No se pudo guardar el apodo' } };
  }
  return { data, error: null };
}

/**
 * Le quita la administración a otro administrador: queda como jugador.
 * Quién puede lo dice `puedeQuitarAdministracion` (y la migración 244).
 */
export async function quitarAdministracion(memberId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!memberId) return { error: { message: 'memberId requerido' } };

  const { data, error } = await supabase
    .from('club_members')
    .update({ rol: 'jugador' })
    .eq('id', memberId)
    .eq('rol', 'admin')
    .select('id, rol');

  if (error) {
    console.error('[FutFinder] quitarAdministracion:', error);
    return { data: null, error };
  }
  if (!data || data.length === 0) {
    return { error: { message: 'No se pudo quitar la administración. Vuelve a cargar el club.' } };
  }
  return { data: data[0], error: null };
}

/**
 * Cede MI administración a otro miembro: yo paso a jugador y él a admin.
 * Es una RPC atómica (transfer_club_admin) porque con el cupo de admins
 * lleno no se puede promover primero ni degradarse primero (la RLS
 * exigiría seguir siendo admin para promover al otro).
 */
export async function transferAdmin(memberId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!memberId) return { error: { message: 'memberId requerido' } };
  const { data, error } = await supabase.rpc('transfer_club_admin', {
    p_member_id: memberId,
  });
  if (error) {
    console.error('[FutFinder] transferAdmin:', error);
    // La función RPC no existe (migración 12 sin aplicar)
    if (error.code === 'PGRST202' || error.message?.includes('does not exist')) {
      return {
        error: { message: 'No se pudo ceder la administración. Inténtalo de nuevo más tarde.' },
      };
    }
  }
  return { data, error };
}

/**
 * Borra las fotos de un club que se acaba de cerrar. La migración 282 se lo
 * permite sólo a quien lo cerró; lo que falle queda en la cola del servidor
 * (`clubes_por_limpiar`), así que acá no se avisa.
 */
async function limpiarFotosDelClub(clubId) {
  // Los trofeos viven en una subcarpeta y `list` no baja por ellas.
  for (const [bucket, carpeta] of [
    ['club-logos', clubId],
    ['club-gallery', clubId],
    ['club-gallery', `${clubId}/trofeos`],
  ]) {
    try {
      const { data: files } = await supabase.storage.from(bucket).list(carpeta, { limit: 1000 });
      const rutas = (files || []).filter((f) => f.id).map((f) => `${carpeta}/${f.name}`);
      if (rutas.length) await supabase.storage.from(bucket).remove(rutas);
    } catch (e) {
      console.warn('[FutFinder] limpiarFotosDelClub:', e);
    }
  }
}

/**
 * Elimina el club completo (solo admins).
 * La RPC delete_club_as_admin lo borra o, si tiene historia, lo deja como
 * «Club eliminado» (migración 282). Después se limpian sus fotos.
 */
export async function deleteClub(clubId) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };

  const { data: rpcResult, error: rpcError } = await supabase.rpc(
    'delete_club_as_admin',
    { p_club_id: clubId },
  );

  if (rpcError) {
    console.error('[FutFinder] deleteClub rpc error:', rpcError);
    return { error: rpcError };
  }
  if (rpcResult?.error) {
    console.error('[FutFinder] deleteClub rpc rejected:', rpcResult.error);
    return { error: { message: rpcResult.error } };
  }

  await limpiarFotosDelClub(clubId);

  return { data: { deleted: true }, error: null };
}

/**
 * Actualiza los datos editables del club.
 *
 * QUIÉN PUEDE: solo los administradores del club, y quien lo garantiza es la
 * policy `clubs_update` (migración 20), no esta función. Un cliente
 * modificado que llame directo a PostgREST no actualiza ninguna fila: la
 * respuesta llega vacía y acá se traduce a «no tienes permiso». Esconder el
 * botón «Editar» es comodidad; la puerta está en la base de datos.
 *
 * QUÉ NO SE TOCA: `verificado` no sale nunca del cliente.
 *
 * `tema` es una de las cuatro claves de `theme/clubThemes.js`. La validación
 * de forma vive en `utils/clubEdit.js` —probada sin red— y el CHECK de la
 * migración 53 la repite en el servidor.
 *
 * @returns {{data, error, temaOmitido}} `temaOmitido` avisa de que la
 *   migración 53 todavía no está aplicada en este entorno: el resto del
 *   formulario se guardó, pero el color no. Sin ese aviso, la pantalla
 *   diría «guardado» de un color que nunca se guardó.
 */
export async function updateClub(clubId, campos = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' }, temaOmitido: false };

  const { patch, error: invalido } = buildClubPatch(campos);
  if (invalido) return { data: null, error: invalido, temaOmitido: false };

  const { data, error, omitidas } = await escribirTolerandoColumnas({
    registro: columnasClub,
    patch,
    escribir: (p) => supabase.from('clubs').update(p).eq('id', clubId).select().single(),
  });

  const temaOmitido = 'tema' in patch && omitidas.includes('tema');
  // Lo mismo con el nivel (migración 199): sin la columna, el resto se guarda.
  const nivelOmitido = 'nivel' in patch && omitidas.includes('nivel');

  if (error) {
    console.error('[FutFinder] updateClub:', error);
    if (error.code === '23505') {
      return {
        data: null,
        error: { message: MENSAJE_NOMBRE_PARECIDO },
        temaOmitido: false,
      };
    }
    // PGRST116: el update no alcanzó ninguna fila. Con la RLS de `clubs`
    // eso solo pasa por falta de permiso (o porque el club ya no existe).
    if (error.code === 'PGRST116') {
      return {
        data: null,
        error: { message: 'No tienes permiso para editar este club.' },
        temaOmitido: false,
      };
    }
    // 23514: el CHECK del servidor rechazó un valor. Hoy solo puede ser
    // `tema` o `modalidad`, y la validación del cliente ya los filtró: si
    // llegó hasta acá, es que alguien saltó el formulario.
    if (error.code === '23514') {
      return {
        data: null,
        error: { message: 'Alguno de los valores enviados no es válido.' },
        temaOmitido: false,
      };
    }
    return { data: null, error, temaOmitido: false };
  }

  return { data, error: null, temaOmitido, nivelOmitido };
}

// ── Invitación por enlace (migración 233) ──────────────────────────

/** La dirección pública de la invitación a un club. */
export function enlaceDeUnirse(token) {
  return token ? `https://www.futfinder.cl/unirse/${token}` : null;
}

/** El enlace vigente del club (lo crea si no hay). `regenerar` corta el anterior. */
export async function obtenerEnlaceDelClub(clubId, { regenerar = false } = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('enlace_de_invitacion_club', {
    p_club_id: clubId,
    p_regenerar: regenerar,
  });
  if (error) {
    console.error('[FutFinder] enlace_de_invitacion_club:', error);
    return {
      data: null,
      error: { ...error, message: error.code === '42501' ? 'No tienes permiso para invitar en este club.' : 'No pudimos crear el enlace. Inténtalo de nuevo.' },
    };
  }
  return { data: enlaceDeUnirse(data), error: null };
}

/** Lo público del club que invita, con o sin sesión. `data` null = el enlace no sirve. */
export async function clubPorEnlace(token) {
  if (!isSupabaseConfigured || !token) return { data: null, error: null };
  const { data, error } = await supabase.rpc('club_por_enlace', { p_token: token });
  if (error) console.error('[FutFinder] club_por_enlace:', error);
  return { data: data || null, error };
}

/** Entra al club con el enlace. Los topes los dice el servidor tal cual. */
export async function unirseAlClubPorEnlace(token) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('unirse_al_club_por_enlace', { p_token: token });
  if (error) {
    console.error('[FutFinder] unirse_al_club_por_enlace:', error);
    // Los RAISE de los disparadores (tope de clubes o de integrantes) ya
    // vienen en español; un fallo de red no.
    const propio = error.code === 'P0001' || /club|integrantes|máximo/i.test(error.message || '');
    return { data: null, error: { ...error, message: propio ? error.message : 'No pudimos unirte. Revisa tu conexión e inténtalo de nuevo.' } };
  }
  if (data && data.ok === false) return { data: null, error: { message: data.reason } };
  return { data, error: null };
}
