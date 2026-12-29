import { supabase, isSupabaseConfigured } from './supabase';
import { estadoDeOnboarding } from '../utils/routing.js';
import { buildBuscarJugadoresParams } from '../utils/buscarJugadoresParams';
import { COLUMNAS_PUBLICAS } from './perfilColumnas';
import { esFaltaDeEsquema } from '../utils/cambioRpc.js';
import {
  asistenciasVerificadas, contadoresDeAsistencia, cuentaComoParticipacion, esProximoPartido, ESTADOS_PARTICIPACION,
} from '../utils/playerMeta.js';
import { leerUsuarioLocal } from './sesionLocal';
import { cerrarSiLaCuentaNoExiste } from './cuentaEliminada';

/**
 * Servicio de perfil del jugador.
 */

/**
 * Las nueve preferencias del perfil propio, por RPC.
 *
 * Desde la migración 148 el cliente no puede leerlas de `profiles` ni
 * siquiera las suyas: los privilegios por columna no son por fila, así
 * que el dueño también las perdió. `mis_ajustes()` las devuelve y no
 * acepta a quién preguntar — sólo puede traer las de quien llama.
 *
 * Un fallo devuelve `{}`, no valores inventados: quien las necesite verá
 * los mismos huecos que vería sin conexión, y no un radio de búsqueda que
 * nadie eligió.
 */
export async function misAjustes() {
  if (!isSupabaseConfigured) return {};
  const { data, error } = await supabase.rpc('mis_ajustes');
  if (error) {
    console.error('[FutFinder] misAjustes:', error);
    return {};
  }
  return data || {};
}

export async function getMyProfile() {
  if (!isSupabaseConfigured) return null;
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return null;
  // `select('*')` ya no sirve: la 148 dejó nueve columnas fuera del
  // alcance del cliente y un `*` falla entero con «permission denied».
  const [{ data, error }, ajustes] = await Promise.all([
    supabase.from('profiles').select(COLUMNAS_PUBLICAS).eq('id', user.id).single(),
    misAjustes(),
  ]);
  if (error) {
    console.error('[FutFinder] getMyProfile:', error);
    return null;
  }
  return { ...data, ...ajustes, email: user.email };
}

/**
 * Igual que `getMyProfile()` pero propaga el error en vez de tragárselo
 * como `null` — para pantallas como Editar perfil, que necesitan
 * distinguir "sin sesión" de "falló la carga, hay que reintentar" y así
 * nunca mostrar un formulario vacío por un error de red pasajero.
 * Devuelve { data, error }.
 */
export async function getMyProfileWithStatus() {
  if (!isSupabaseConfigured) return { data: null, error: null };
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { data: null, error: { message: 'No autenticado' } };
  const [{ data, error }, ajustes] = await Promise.all([
    supabase.from('profiles').select(COLUMNAS_PUBLICAS).eq('id', user.id).single(),
    misAjustes(),
  ]);
  if (error) {
    console.error('[FutFinder] getMyProfileWithStatus:', error);
    return { data: null, error };
  }
  return { data: { ...data, ...ajustes, email: user.email }, error: null };
}

/**
 * Estado de cuenta del usuario actual para gating de funciones.
 * Devuelve { suspended, trust_score, suspended_until }.
 *
 * Sin perfil el puntaje es `null`, no 100: un hueco de datos no puede
 * pasar por la mejor reputación posible ante una regla que compare
 * puntajes. Quien no pueda decidir con `null` debe esperar el dato.
 */
export async function getMyAccountStatus() {
  if (!isSupabaseConfigured) return { suspended: false, trust_score: null, suspended_until: null };
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { suspended: false, trust_score: null, suspended_until: null };
  const { data } = await supabase
    .from('profiles')
    .select('trust_score, estado, suspended_until')
    .eq('id', user.id)
    .maybeSingle();
  const suspended =
    data?.estado === 'suspendido' &&
    (!data.suspended_until || new Date(data.suspended_until) > new Date());
  return {
    suspended,
    trust_score: data?.trust_score ?? null,
    suspended_until: data?.suspended_until || null,
  };
}

/**
 * Perfil de otra persona. Devuelve `{ data, error }` porque `null` a
 * secas mezclaba TRES cosas distintas y la pantalla las contaba todas
 * como «este jugador no existe»:
 *
 *   · la cuenta no existe;
 *   · existe pero no la puedo leer —desde la migración 143 el perfil se
 *     lee por relación, así que un desconocido que apagó «Visible en
 *     búsquedas» es privado, no inexistente—;
 *   · falló la consulta y no se sabe ninguna de las dos cosas.
 *
 * El tercero se distingue por `error`. Los otros dos NO se distinguen, y
 * es a propósito: la fila negada por RLS y la fila ausente se ven igual
 * desde acá, y separarlas obligaría al servidor a confirmar que esa
 * cuenta existe — justo lo que el interruptor viene a evitar. Por eso la
 * pantalla dice «no está disponible» y no arriesga cuál de las dos es.
 *
 * `PGRST116` es «cero filas» de `.single()`: eso NO es un error de
 * carga, es la ausencia.
 */
export async function getProfileById(id) {
  if (!isSupabaseConfigured) return { data: null, error: null };
  // De OTRA persona, sólo lo público. Las nueve preferencias no viajan
  // ni aunque se pidieran: la 148 se las quitó al cliente.
  const { data, error } = await supabase
    .from('profiles')
    .select(COLUMNAS_PUBLICAS)
    .eq('id', id)
    .maybeSingle();
  if (error && error.code !== 'PGRST116') {
    console.error('[FutFinder] getProfileById:', error);
    return { data: null, error };
  }
  return { data: data || null, error: null };
}

/**
 * Busca jugadores por username (búsqueda parcial, case-insensitive) + filtros.
 * Excluye al usuario actual. Si query está vacío, devuelve los perfiles
 * con más actividad (orden por trust_score) como sugerencia inicial.
 *
 * filters (todos opcionales):
 *   posicion : 'arquero' | 'defensa' | ... (busca en el array posicion_preferida)
 *   flanco   : 'derecho' | 'izquierdo' | 'ambos'
 *              (derecho/izquierdo incluye también a quienes juegan 'ambos')
 *   edadMin  : number
 *   edadMax  : number
 *   region   : string
 *   comuna   : string
 */
export async function searchPlayers(query, { limit = 30, filters = {} } = {}) {
  if (!isSupabaseConfigured) return { data: [], error: null };

  // La búsqueda la resuelve el servidor desde la migración 142: es él
  // quien aplica «Visible en búsquedas», quien excluye mi propio perfil
  // y quien topa el límite. Acá ya no se filtra nada; un filtro de este
  // lado sería exactamente el problema que esa migración vino a cerrar.
  const { data, error } = await supabase.rpc(
    'buscar_jugadores',
    buildBuscarJugadoresParams(query, filters, limit)
  );
  if (error) {
    console.error('[FutFinder] searchPlayers:', error);
    return { data: [], error };
  }

  return { data: data || [], error: null };
}

/**
 * Guarda mi fecha de nacimiento (migración 238), una sola vez. El servidor
 * calcula la edad y la mantiene al día.
 *
 * Devuelve `{ edad, cuentaPrevia, error }`. `error.code` puede ser
 * 'ya_registrada' o 'no_calza' (la cuenta ya tenía otra fecha u otra edad):
 * reintentar no sirve. Sin red llega el error de siempre.
 */
export async function guardarFechaNacimiento(fecha) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { data, error } = await supabase.rpc('registrar_fecha_nacimiento', { p_fecha: fecha });
  if (error) {
    console.error('[FutFinder] guardarFechaNacimiento:', error);
    return { error };
  }
  if (!data?.ok) return { error: { code: data?.code, message: data?.reason || 'No pudimos guardar tu fecha de nacimiento.' } };
  return { edad: data.edad, cuentaPrevia: Boolean(data.cuenta_previa), error: null };
}

/** Mi fecha de nacimiento ('AAAA-MM-DD') o `null` si no la he dado. Sólo la lee su dueño. */
export async function miFechaNacimiento() {
  if (!isSupabaseConfigured) return { fecha: null, error: null };
  const { data, error } = await supabase.from('perfil_nacimientos').select('fecha').maybeSingle();
  return { fecha: data?.fecha ?? null, error };
}

export async function updateMyProfile(patch) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { error: { message: 'No autenticado' } };

  // Sanitiza: solo permitimos estos campos desde el cliente.
  const allowed = [
    'username', 'foto_url', 'banner_url', 'posicion_preferida', 'flanco',
    'bio', 'region', 'comuna', 'modalidad', 'nivel',
    'latitud', 'longitud', 'location_updated_at',
    'onboarding_completed',
    'privacy_friend_requests', 'privacy_visible_in_search',
    'notif_matches', 'notif_clubs', 'notif_chat', 'notif_friends',
    'pref_region', 'pref_comuna', 'search_radius_km',
  ];
  const payload = {};
  for (const k of allowed) {
    if (patch[k] !== undefined) payload[k] = patch[k];
  }
  payload.updated_at = new Date().toISOString();

  // El `.select()` sin argumentos devolvía `*`, que desde la 148 falla.
  // Se piden las públicas: lo que la pantalla necesita de vuelta son los
  // datos visibles, y las preferencias las conserva ella en su estado.
  const actualizar = (p) =>
    supabase.from('profiles').update(p).eq('id', user.id).select(COLUMNAS_PUBLICAS).single();

  let { data, error } = await actualizar(payload);

  // Migración 30 sin aplicar: modalidad / nivel / banner_url todavía no
  // existen. Reintentamos sin ellas para no bloquear el resto del guardado;
  // la UI seguirá mostrando N.A. hasta que se aplique la migración.
  if (error && esColumnaInexistente(error, MIGRACION_30_COLS)) {
    console.warn('[FutFinder] Faltan columnas de la migración 30 en profiles; se guarda el resto.');
    const resto = { ...payload };
    for (const c of MIGRACION_30_COLS) delete resto[c];
    ({ data, error } = await actualizar(resto));
  }

  return { data, error };
}

/** Columnas que aporta la migración 30 y pueden faltar en entornos antiguos. */
const MIGRACION_30_COLS = ['modalidad', 'nivel', 'banner_url'];

/** `true` si el error de Postgres es "la columna no existe" para alguna de `cols`. */
function esColumnaInexistente(error, cols) {
  if (error?.code !== '42703') return false;
  const msg = error.message || '';
  return cols.some((c) => new RegExp(`\\b${c}\\b`).test(msg));
}

/**
 * Marca el onboarding como completado en el perfil del usuario actual.
 * Si pasa coords, también guarda lat/lng como ubicación persistente.
 */
export async function completeOnboarding({ latitud = null, longitud = null } = {}) {
  if (!isSupabaseConfigured) return { error: null };
  const patch = { onboarding_completed: true };
  if (latitud != null && longitud != null) {
    patch.latitud = latitud;
    patch.longitud = longitud;
    patch.location_updated_at = new Date().toISOString();
  }
  return updateMyProfile(patch);
}

/**
 * Guarda la ubicación GPS actual del usuario para no volver a pedirla.
 * Viaja por el UPDATE del perfil, pero el servidor la desvía a
 * `perfil_ubicaciones` (migración 139): en `profiles` queda siempre en null.
 */
export async function saveMyLocation({ latitud, longitud }) {
  return updateMyProfile({
    latitud, longitud,
    location_updated_at: new Date().toISOString(),
  });
}

/**
 * Devuelve si el usuario actual ya completó el onboarding.
 *  - true  → mandar directo a Main
 *  - false → continuar con LocationPermission/Terms
 *  - null  → no hay sesión iniciada (o no se pudo leer, con `siFalla: null`)
 */
export async function getOnboardingState(opciones) {
  if (!isSupabaseConfigured) return null;
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('onboarding_completed, username')
    .eq('id', user.id)
    .single();
  if (error) {
    console.warn('[FutFinder] getOnboardingState:', error.message);
  }
  // Sin perfil: puede ser una cuenta eliminada desde otro equipo, cuya sesión
  // sigue guardada acá. Pedirle «¿Dónde juegas?» no lleva a ninguna parte.
  if (error?.code === 'PGRST116' && await cerrarSiLaCuentaNoExiste()) return null;
  return estadoDeOnboarding({ data, error }, opciones);
}

/**
 * Trae los últimos N partidos en los que el usuario participó.
 * Devuelve filas con info del match + estado de su asistencia.
 */
export async function getMyAttendanceHistory(limit = 8) {
  if (!isSupabaseConfigured) return [];
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return [];
  return (await getAttendanceHistoryFor(user.id, limit)) || [];
}

/**
 * Historial de participaciones de CUALQUIER jugador.
 *
 * `attendees` tiene lectura pública (ver RLS en schema.sql), así que el perfil
 * público de otro jugador puede mostrar sus participaciones. Solo se exponen
 * campos públicos del partido: nada de datos de contacto ni de organización.
 *
 * @returns {Array} filas `{ id, estado, inscrito_at, confirmado_at, match }`
 *                  ordenadas por fecha del partido (más reciente primero).
 *                  `match` puede ser null si el partido fue eliminado.
 *                  `null` si la consulta falló: «no se sabe» no es «nunca jugó».
 */
export async function getAttendanceHistoryFor(userId, limit = 8) {
  if (!isSupabaseConfigured || !userId) return [];

  const { data, error } = await supabase
    .from('attendees')
    .select(
      'id, id_jugador, estado, inscrito_at, confirmado_at, ' +
      'match:matches(id, id_organizador, titulo, cancha_nombre, comuna, hora, estado)'
    )
    .eq('id_jugador', userId)
    // Por la hora del partido EN la consulta, antes del límite (P01): cortar
    // por `inscrito_at` dejaba fuera una inscripción vieja a un partido
    // próximo. `match(hora)` ordena por la columna del partido embebido.
    .order('match(hora)', { ascending: false, nullsFirst: false })
    .order('inscrito_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('[FutFinder] getAttendanceHistoryFor:', error.code || '', error.message || error);
    return null;
  }

  // Ordenamos por la hora del partido, no por la fecha de inscripción: para el
  // jugador "última participación" significa el último partido jugado.
  return (data || []).slice().sort((a, b) => {
    const ha = a.match?.hora ? new Date(a.match.hora).getTime() : 0;
    const hb = b.match?.hora ? new Date(b.match.hora).getTime() : 0;
    return hb - ha;
  });
}

/**
 * Cuántas asistencias confirmadas y ausencias tiene el jugador, contadas en
 * el servidor (P01): el historial cargado son sólo las últimas filas, y los
 * contadores de Perfil no pueden salir de una página. `null` si falló.
 */
export async function getConteoDeAsistencias(userId) {
  if (!isSupabaseConfigured || !userId) return null;
  const contar = (...estados) =>
    supabase
      .from('attendees')
      .select('id', { count: 'exact', head: true })
      .eq('id_jugador', userId)
      .in('estado', estados);
  try {
    const [c, a, t] = await Promise.all([
      contar('confirmado_gps'),
      contar('no_asistio'),
      // Un partido cancelado conserva la nómina, pero no se jugó.
      supabase
        .from('attendees')
        .select('id, match:matches!inner(id)', { count: 'exact', head: true })
        .eq('id_jugador', userId)
        .in('estado', ESTADOS_PARTICIPACION)
        .neq('match.estado', 'cancelado'),
    ]);
    if (c.error || a.error) return null;
    return { confirmadas: c.count ?? 0, ausencias: a.count ?? 0, total: t.error ? null : t.count ?? 0 };
  } catch {
    return null;
  }
}

/**
 * Estado de cuenta público de un jugador: si tiene una sanción activa y hasta
 * cuándo. No expone el motivo ni el detalle de la sanción.
 *
 * @returns {{ suspended: boolean, suspended_until: string|null }}
 */
export async function getAccountStatusFor(userId) {
  if (!isSupabaseConfigured || !userId) return { suspended: false, suspended_until: null };

  const { data, error } = await supabase
    .from('profiles')
    .select('estado, suspended_until')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.warn('[FutFinder] getAccountStatusFor:', error.message || error);
    // `estado` / `suspended_until` pueden no existir en entornos antiguos:
    // ahí no hay sanciones que leer. Cualquier otro fallo es «no lo sabemos»
    // y la tarjeta no puede afirmar buen estado (P04).
    if (esFaltaDeEsquema(error)) return { suspended: false, suspended_until: null };
    return { suspended: false, suspended_until: null, desconocido: true, error };
  }

  const suspended =
    data?.estado === 'suspendido' &&
    (!data.suspended_until || new Date(data.suspended_until) > new Date());

  return { suspended, suspended_until: data?.suspended_until || null };
}

/**
 * Estadísticas derivadas en base a profile + attendees.
 *
 * Devuelve solo CONTEOS reales. Lo que no se puede calcular queda en `null`
 * para que la vista decida cómo mostrarlo (N.A.), en vez de rellenarlo con un
 * valor optimista: antes esta función devolvía 100 % de asistencia a un
 * jugador sin partidos, y estrellas derivadas del trust_score como si fueran
 * valoraciones de otros jugadores.
 *
 * Las reglas de presentación (N.A., textos, colores) viven en
 * src/utils/playerMeta.js, no aquí.
 */
export function deriveStats(profile, history, conteo = null) {
  if (!profile) return null;
  const rows = history || [];
  // Del conteo del servidor si llegó; si no, de lo cargado (P01).
  const { confirmadas: confirmados, ausencias } = contadoresDeAsistencia(rows, conteo);
  // Denominador de la tasa: solo partidos ya cerrados (asistió o no asistió).
  const cerrados = confirmados + ausencias;

  return {
    // `partidos_jugados` es un contador de la BD; hoy nada lo incrementa, así
    // que en la práctica vale 0. La cifra real son las asistencias verificadas.
    partidos_jugados: asistenciasVerificadas(profile.asistencias_confirmadas, confirmados),
    asistencias_confirmadas: asistenciasVerificadas(profile.asistencias_confirmadas, confirmados),
    mvps: profile.mvps ?? 0,
    // Inscripciones vigentes (partido futuro, sin cancelar).
    inscritos: rows.filter((h) => esProximoPartido(h)).length,
    trust_score: profile.trust_score ?? null,
    // null = todavía no calculable. La vista lo traduce a "N.A.".
    tasa_asistencia: cerrados > 0 ? Math.round((confirmados / cerrados) * 100) : null,
    // Del servidor: el historial cargado son sólo las últimas 20 filas.
    total_historial: Number.isFinite(conteo?.total) ? conteo.total : rows.filter(cuentaComoParticipacion).length,
    confirmados_historial: confirmados,
    ausencias_historial: ausencias,
  };
}

/**
 * Mi ubicación guardada, o `null` si no hay. Es la única forma de leerla:
 * desde la migración 139 no vive en `profiles`, que es de lectura pública.
 * Devuelve { lat, lng } o null.
 */
export async function getMyLocation() {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase.rpc('mi_ubicacion');
  if (error || !data) return null;
  const lat = Number(data.latitud);
  const lng = Number(data.longitud);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}
