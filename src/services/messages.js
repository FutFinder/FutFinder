import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, isSupabaseConfigured } from './supabase';
import { getMisPermisosEnClub, getRolePermissions, getAllMemberOverrides, resolvePermisos } from './clubPermissions';
import { aplicarOrdenYCursorDeMensajes } from '../utils/cursorDeMensajes';

/**
 * Servicio de mensajería en tiempo real.
 *
 * Tipos de hilo (thread):
 *  - DM (1-a-1):    threadKey = 'dm:<userId>'   target = { receiver_id }
 *  - Match grupal:  threadKey = 'match:<matchId>' target = { match_id }
 *  - Club:          threadKey = 'club:<clubId>'  target = { club_id }
 *  - Desafío:       threadKey = 'challenge:<challengeId>' target = { challenge_id }
 *
 * EL HILO DE DESAFÍO (migración 42, permiso `chatClubs` desde la 119)
 * --------------------------------------------------------------------
 * Es un grupo con los administradores de ambos clubes MÁS quien tenga
 * `chatClubs` concedido como capitán o jugador — no un DM ampliado: convive
 * con el mensaje privado que dos personas puedan tener entre ellas sin
 * mezclarse con él. Se lee mientras se conserve el acceso (aunque el
 * desafío ya esté cerrado, para no perder el historial) y solo se escribe
 * mientras el desafío siga activo. `isClubAdmin` en el resultado de
 * `getThreadAccess` sigue significando administrador REAL — gobierna cosas
 * ajenas al permiso, como los comandos del compositor — no «puede escribir
 * acá», que ahora es una pregunta más ancha.
 *
 * ESTADO DE LECTURA Y SILENCIO (migración 32)
 * -------------------------------------------
 * Los no leídos se calculan contra `chat_reads`: una fila por usuario y
 * conversación con `last_read_at`. Es un marcador AGREGADO, así que abrir un
 * chat de 200 mensajes escribe una fila, no 200.
 *
 * `chat_mutes` guarda las conversaciones silenciadas. El silencio es por
 * usuario: no afecta a los demás participantes ni impide recibir el mensaje
 * dentro de la app, solo lo saca del badge del tab.
 *
 * Mientras la migración 32 no esté aplicada, el servicio degrada solo: los
 * no leídos de club caen al marcador local en AsyncStorage que existía antes
 * y silenciar responde "no disponible" en vez de reventar la pantalla.
 */

export function threadKey({ type, id }) {
  return `${type}:${id}`;
}

export function parseThreadKey(key) {
  if (!key) return null;
  const [type, id] = key.split(':');
  return { type, id };
}

/** Longitud máxima de un mensaje. Debe coincidir con el CHECK de la BD. */
export const MAX_MESSAGE_LENGTH = 1000;

// Los comandos del compositor viven en `utils/chatMeta` porque son lógica
// pura y así se pueden probar sin levantar Supabase. Se reexportan para que
// las pantallas sigan importando todo lo del chat desde este servicio.
export {
  CHAT_COMMANDS,
  parseComposerCommand,
  suggestCommands,
  canUseMentionAll,
} from '../utils/chatMeta';
import {
  canUseMentionAll,
  mapThreadRow,
  createSharedChannel,
  canalDeChatPorUsuario,
  isGroupType,
} from '../utils/chatMeta';
import { esEstadoActivo, estadoLabel } from './clubChallengeRules';
import { accesoAlChatDelPartido, participaEnElChatDelPartido } from './matchRules';
// `blockedUsers` no importa nada de acá, así que no hay ciclo.
import { isBlockedByMe } from './blockedUsers';
import { TEXTO_EN_PAUSA } from '../utils/premiumClub';
import { crearAvisoLocal } from '../utils/avisoLocal';
import { leerUsuarioLocal } from './sesionLocal';

// ============================================================
// TOLERANCIA A MIGRACIONES SIN APLICAR
// ============================================================

/** `true` si el error significa "esa tabla/columna todavía no existe". */
function esFaltaDeEsquema(error) {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST202') return true;
  if (error.code === '42703') return true; // columna inexistente
  return /does not exist|could not find/i.test(error.message || '');
}

let _v32 = null; // null = sin comprobar | true | false

/** ¿Está aplicada la migración 32 (chat_reads / chat_mutes / is_important)? */
async function tieneEsquemaV32() {
  if (_v32 !== null) return _v32;
  if (!isSupabaseConfigured) {
    _v32 = false;
    return _v32;
  }
  const { error } = await supabase.from('chat_reads').select('thread_key').limit(1);
  _v32 = !esFaltaDeEsquema(error);
  if (!_v32) {
    console.warn(
      '[FutFinder] Chat: falta la migración 32 (chat_reads / chat_mutes / is_important). ' +
        'Los no leídos del club caen al marcador local y silenciar queda deshabilitado.'
    );
  }
  return _v32;
}

let _v39 = null; // null = sin comprobar | true | false

/** ¿Está aplicada la migración 39 (messages.mention_all / chat_mention_all)? */
async function tieneEsquemaV39() {
  if (_v39 !== null) return _v39;
  if (!isSupabaseConfigured) {
    _v39 = false;
    return _v39;
  }
  const { error } = await supabase.from('messages').select('mention_all').limit(1);
  _v39 = !esFaltaDeEsquema(error);
  if (!_v39) {
    console.warn(
      '[FutFinder] Chat: falta la migración 39 (messages.mention_all). El comando /todos no está disponible.'
    );
  }
  return _v39;
}

let _v42 = null; // null = sin comprobar | true | false

/** ¿Está aplicada la migración 42 (messages.challenge_id / hilo de desafío)? */
async function tieneEsquemaV42() {
  if (_v42 !== null) return _v42;
  if (!isSupabaseConfigured) {
    _v42 = false;
    return _v42;
  }
  const { error } = await supabase.from('messages').select('challenge_id').limit(1);
  _v42 = !esFaltaDeEsquema(error);
  if (!_v42) {
    console.warn(
      '[FutFinder] Chat: falta la migración 42 (messages.challenge_id). ' +
        'El chat de negociación de los desafíos no está disponible.'
    );
  }
  return _v42;
}

async function getMe() {
  const { data: { user } } = await leerUsuarioLocal();
  return user?.id || null;
}

// ============================================================
// OCULTAR HILOS (chat_hides) — comportamiento existente
// ============================================================

/**
 * Esconde un hilo de mi vista (chat_hides). Si después llega un mensaje
 * más nuevo, el hilo reaparece automáticamente.
 */
export async function hideThread(threadKeyStr) {
  if (!isSupabaseConfigured) return { error: null };
  try {
    const me = await getMe();
    if (!me) return { error: { message: 'No autenticado' } };
    const { error } = await supabase
      .from('chat_hides')
      .upsert(
        {
          user_id: me,
          thread_key: threadKeyStr,
          hidden_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,thread_key' }
      );
    if (error) console.error('[FutFinder] hideThread:', error);
    return { error };
  } catch (e) {
    return { error: e };
  }
}

export async function unhideThread(threadKeyStr) {
  if (!isSupabaseConfigured) return { error: null };
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };
  const { error } = await supabase
    .from('chat_hides')
    .delete()
    .eq('user_id', me)
    .eq('thread_key', threadKeyStr);
  return { error };
}

// ============================================================
// SILENCIAR CONVERSACIÓN (chat_mutes)
// ============================================================

/** Conjunto de thread_keys silenciados por mí. */
export async function listMutedThreads() {
  const empty = new Set();
  if (!isSupabaseConfigured) return { data: empty, error: null };
  if (!(await tieneEsquemaV32())) return { data: empty, error: null };

  const me = await getMe();
  if (!me) return { data: empty, error: null };

  const { data, error } = await supabase
    .from('chat_mutes')
    .select('thread_key')
    .eq('user_id', me);
  if (error) {
    console.error('[FutFinder] listMutedThreads:', error);
    return { data: empty, error };
  }
  return { data: new Set((data || []).map((r) => r.thread_key)), error: null };
}

export async function isThreadMuted(threadKeyStr) {
  const { data } = await listMutedThreads();
  return data.has(threadKeyStr);
}

/** Silencia o reactiva una conversación. `muted` es el estado deseado. */
export async function setThreadMuted(threadKeyStr, muted) {
  const resultado = await guardarSilencio(threadKeyStr, muted);
  // Silenciar saca el hilo del total del badge; reactivarlo lo devuelve.
  if (!resultado?.error) cambiosDeNoLeidos.avisar();
  return resultado;
}

async function guardarSilencio(threadKeyStr, muted) {
  if (!isSupabaseConfigured) return { error: { message: 'Demo' } };
  if (!(await tieneEsquemaV32())) {
    return { error: { message: 'Silenciar no está disponible por ahora.' } };
  }
  const me = await getMe();
  if (!me) return { error: { message: 'No autenticado' } };

  if (muted) {
    const { error } = await supabase
      .from('chat_mutes')
      .upsert({ user_id: me, thread_key: threadKeyStr }, { onConflict: 'user_id,thread_key' });
    if (error) console.error('[FutFinder] setThreadMuted(on):', error);
    return { error };
  }

  const { error } = await supabase
    .from('chat_mutes')
    .delete()
    .eq('user_id', me)
    .eq('thread_key', threadKeyStr);
  if (error) console.error('[FutFinder] setThreadMuted(off):', error);
  return { error };
}

// ============================================================
// NO LEÍDOS
// ============================================================

/**
 * No leídos por conversación, en UNA sola query agregada.
 * @returns {{ data: Map<string, {unread:number, hasImportant:boolean}>, error }}
 */
export async function getUnreadByThread() {
  const empty = new Map();
  if (!isSupabaseConfigured) return { data: empty, error: null };
  if (!(await tieneEsquemaV32())) return { data: empty, error: null };

  const { data, error } = await supabase.rpc('get_chat_unread_counts');
  if (error) {
    if (esFaltaDeEsquema(error)) return { data: empty, error: null };
    console.error('[FutFinder] getUnreadByThread:', error);
    return { data: empty, error };
  }
  const map = new Map();
  for (const row of data || []) {
    map.set(row.thread_key, {
      unread: Number(row.unread) || 0,
      hasImportant: !!row.has_important,
    });
  }
  return { data: map, error: null };
}

/**
 * Avisa dentro de la app que los no leídos pudieron cambiar por algo que hizo
 * ESTE usuario (leer o silenciar un hilo). El badge del tab Chat se suscribe
 * con `subscribeToUnreadChanges` y recarga sólo entonces, en vez de pedir
 * `get_chat_unread_total` en cada cambio de navegación (ver
 * `utils/avisoLocal.js`). Los mensajes que llegan siguen avisando por
 * Realtime (`subscribeToMessages`).
 */
const cambiosDeNoLeidos = crearAvisoLocal();

export function subscribeToUnreadChanges(onChange) {
  return cambiosDeNoLeidos.suscribir(onChange);
}

/**
 * Marca una conversación como leída (marcador agregado, 1 escritura).
 * En DMs además actualiza `read_at` para el doble check del emisor.
 */
export async function markThreadAsRead(threadKeyStr) {
  try {
    await marcarHiloComoLeido(threadKeyStr);
  } finally {
    cambiosDeNoLeidos.avisar();
  }
}

async function marcarHiloComoLeido(threadKeyStr) {
  if (!isSupabaseConfigured || !threadKeyStr) return;
  const t = parseThreadKey(threadKeyStr);
  if (!t) return;

  if (await tieneEsquemaV32()) {
    const { error } = await supabase.rpc('mark_chat_read', { p_thread_key: threadKeyStr });
    if (!error) return;
    if (!esFaltaDeEsquema(error)) console.error('[FutFinder] markThreadAsRead:', error);
  }

  // Camino antiguo (migración 32 sin aplicar).
  // OJO: aquí se escribe el marcador local directamente en vez de llamar a
  // `markClubChatRead`, porque esa función delega de vuelta en esta cuando la
  // migración 32 SÍ está aplicada y las dos se llamarían en bucle si la RPC
  // falla por algo que no sea el esquema (p. ej. un corte de red).
  if (t.type === 'club') {
    await setClubReadMarker(t.id);
    return;
  }
  if (t.type === 'dm') {
    await supabase.rpc('mark_thread_as_read', { p_other_user_id: t.id, p_match_id: null });
  }
}

/**
 * Total de no leídos para el badge del tab Chat. Las conversaciones
 * silenciadas no suman, salvo que tengan un aviso /importante sin leer.
 */
export async function countUnreadTotal() {
  if (!isSupabaseConfigured) return 0;

  if (await tieneEsquemaV32()) {
    const { data, error } = await supabase.rpc('get_chat_unread_total');
    if (!error) return Number(data) || 0;
    if (!esFaltaDeEsquema(error)) console.error('[FutFinder] countUnreadTotal:', error);
  }

  // Camino antiguo: solo DMs sin leer
  const me = await getMe();
  if (!me) return 0;
  const { count, error } = await supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('receiver_id', me)
    .is('read_at', null)
    .is('match_id', null);
  if (error) return 0;
  return count || 0;
}

// ============================================================
// CHAT DE CLUB — marcador local (compatibilidad con ClubsScreen)
// ============================================================

const clubReadKey = (clubId) => `club_chat_read:${clubId}`;

/** Marcador local de última lectura del chat de un club (previo a la mig. 32). */
async function setClubReadMarker(clubId) {
  try {
    await AsyncStorage.setItem(clubReadKey(clubId), new Date().toISOString());
  } catch (e) {
    console.warn('[FutFinder] setClubReadMarker:', e?.message || e);
  }
}

/** Marca el chat de un club como leído. */
export async function markClubChatRead(clubId) {
  if (!clubId) return;
  if (await tieneEsquemaV32()) {
    await markThreadAsRead(threadKey({ type: 'club', id: clubId }));
    return;
  }
  await setClubReadMarker(clubId);
}

/** Mensajes sin leer del chat de un club. Devuelve { data: number, error }. */
export async function getClubUnreadCount(clubId) {
  if (!isSupabaseConfigured || !clubId) return { data: 0, error: null };

  if (await tieneEsquemaV32()) {
    const { data } = await getUnreadByThread();
    return { data: data.get(threadKey({ type: 'club', id: clubId }))?.unread || 0, error: null };
  }

  const me = await getMe();
  if (!me) return { data: 0, error: null };

  let lastRead = null;
  try {
    lastRead = await AsyncStorage.getItem(clubReadKey(clubId));
  } catch {}

  let q = supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('club_id', clubId)
    .neq('sender_id', me);
  if (lastRead) q = q.gt('created_at', lastRead);

  const { count, error } = await q;
  if (error) {
    console.error('[FutFinder] getClubUnreadCount:', error);
    return { data: 0, error };
  }
  return { data: count || 0, error: null };
}

// ============================================================
// PERMISOS DE ACCESO A UNA CONVERSACIÓN
// ============================================================

/**
 * Qué puede hacer el usuario en esta conversación.
 *
 * La UI NO es la que protege el chat: la RLS ya impide leer y escribir donde
 * no corresponde (migraciones 04 y 11). Esto solo evita que la pantalla
 * muestre un compositor que la BD va a rechazar, y da el texto que explica
 * por qué.
 *
 * @returns {{ canRead:boolean, canWrite:boolean, reason:string|null,
 *             title:string|null, message:string|null, isClubAdmin:boolean }}
 */
export async function getThreadAccess(threadKeyStr, { challengeId = null } = {}) {
  const ok = {
    canRead: true,
    canWrite: true,
    reason: null,
    title: null,
    message: null,
    isClubAdmin: false,
  };
  if (!isSupabaseConfigured) return ok;

  const t = parseThreadKey(threadKeyStr);
  if (!t?.id) {
    return {
      ...ok,
      canRead: false,
      canWrite: false,
      reason: 'invalid',
      title: 'Conversación no válida',
      message: 'No pudimos identificar este chat.',
    };
  }

  const me = await getMe();
  if (!me) {
    return {
      ...ok,
      canRead: false,
      canWrite: false,
      reason: 'unauthenticated',
      title: 'Inicia sesión',
      message: 'Necesitas tu cuenta para ver este chat.',
    };
  }

  // Un fallo de red NO es «no eres del club» ni «este desafío ya no existe»:
  // con mala señal se le decía a un integrante que se uniera a su propio club.
  const sinConexion = {
    ...ok,
    canRead: false,
    canWrite: false,
    reason: 'network',
    title: 'No pudimos abrir el chat',
    message: 'Revisa tu conexión e inténtalo de nuevo.',
  };

  if (t.type === 'club') {
    const { data, error } = await supabase
      .from('club_members')
      .select('rol, congelado')
      .eq('club_id', t.id)
      .eq('user_id', me)
      .maybeSingle();
    if (error) console.error('[FutFinder] getThreadAccess(club):', error);
    if (error) return sinConexion;
    if (!data) {
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: 'not_member',
        title: 'Este chat es solo para el club',
        message: 'Únete al club para leer y escribir en su chat.',
      };
    }
    // 213: en pausa se lee pero no se escribe (`trg_en_pausa_no_escribe`).
    // Sin esto el compositor quedaba abierto y el mensaje fallaba sin decir
    // por qué.
    if (data.congelado) {
      return {
        ...ok,
        canWrite: false,
        reason: 'en_pausa',
        title: 'Estás en pausa en este club',
        message: TEXTO_EN_PAUSA,
        isClubAdmin: false,
      };
    }
    return { ...ok, isClubAdmin: data.rol === 'admin' };
  }

  if (t.type === 'match') {
    // El estado del PARTIDO importa tanto como el del jugador: el flujo
    // promete que una solicitud pendiente todavía no abre el chat y que un
    // partido cancelado lo deja en solo lectura, y el compositor aparecía
    // habilitado en los dos casos.
    const [{ data, error }, { data: partido, error: errorPartido }] = await Promise.all([
      supabase
        .from('attendees')
        .select('id, estado')
        .eq('id_partido', t.id)
        .eq('id_jugador', me)
        .maybeSingle(),
      supabase
        .from('matches')
        .select('id, estado')
        .eq('id', t.id)
        .maybeSingle(),
    ]);
    if (error) console.error('[FutFinder] getThreadAccess(match):', error);
    if (errorPartido) console.error('[FutFinder] getThreadAccess(match/partido):', errorPartido);
    if (error || errorPartido) return sinConexion;

    return { ...ok, ...accesoAlChatDelPartido(data, partido) };
  }

  if (t.type === 'challenge') {
    // Sin la migración 42 el hilo no existe: mejor decirlo que mostrar un
    // chat vacío que además rechazaría cada envío.
    if (!(await tieneEsquemaV42())) {
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: 'schema_pending',
        title: 'El chat del desafío todavía no está disponible',
        message: 'Inténtalo de nuevo más tarde.',
      };
    }

    const { data: challenge, error } = await supabase
      .from('club_challenges')
      .select('id, estado, club_retador_id, club_retado_id')
      .eq('id', t.id)
      .maybeSingle();
    if (error) console.error('[FutFinder] getThreadAccess(challenge):', error);
    if (error) return sinConexion;

    if (!challenge) {
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: 'challenge_missing',
        title: 'Este desafío ya no existe',
        message: null,
      };
    }

    // Administrador VIGENTE de cualquiera de los dos clubes, O alguien con
    // `chatClubs` concedido en cualquiera de los dos (migración 119). Es el
    // mismo criterio que aplica la RLS (`chat_puede_ver_desafio` /
    // `chat_puede_escribir_desafio`, vía `tiene_permiso_de_club`), derivada
    // de `club_members` en vivo: si te degradan o te quitan el permiso,
    // dejas de tener acceso.
    const { data: membresias, error: errMembresias } = await supabase
      .from('club_members')
      .select('club_id, rol')
      .eq('user_id', me)
      .in('club_id', [challenge.club_retador_id, challenge.club_retado_id]);
    // Un corte no es falta de permiso: se ofrece reintentar.
    if (errMembresias) return sinConexion;

    const miAdmin = (membresias || []).find((m) => m.rol === 'admin');
    let tengoAcceso = !!miAdmin;
    if (!tengoAcceso && membresias?.length) {
      const resultados = await Promise.all(
        membresias.map((m) => getMisPermisosEnClub(m.club_id))
      );
      tengoAcceso = resultados.some((r) => r?.data?.permisos?.chatClubs);
      if (!tengoAcceso && resultados.some((r) => r?.error)) return sinConexion;
    }

    if (!tengoAcceso) {
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: 'not_challenge_admin',
        // A un jugador el aviso del desafío también le llega: que al menos
        // pueda ir a ver contra quién es.
        rivalClubId: (membresias || []).some((m) => m.club_id === challenge.club_retador_id)
          ? challenge.club_retado_id
          : challenge.club_retador_id,
        title: 'Este chat es solo para quienes negocian el desafío',
        message: 'La conversación del desafío es de los administradores y capitanes de cada club, o de quien tenga el permiso para chatear con otros clubes.',
      };
    }

    // Sin responder todavía no está cerrado: el chat no ha empezado.
    if (challenge.estado === 'pendiente') {
      return {
        ...ok,
        canWrite: false,
        reason: 'challenge_pending',
        title: 'El chat se abre al aceptar',
        message: 'Cuando el club desafiado acepte, los dos clubes podrán escribirse acá.',
        isClubAdmin: !!miAdmin,
      };
    }

    // Congelado por una sanción: puede volver a su estado, no terminó.
    if (challenge.estado === 'bloqueado_sancion') {
      return {
        ...ok,
        canWrite: false,
        reason: 'challenge_paused',
        title: 'Desafío en pausa',
        message: 'Uno de los clubes está sancionado. Puedes leer la conversación, pero por ahora no admite mensajes.',
        isClubAdmin: !!miAdmin,
      };
    }

    // Desafío cerrado: el historial se conserva legible, pero nadie escribe.
    if (!esEstadoActivo(challenge.estado)) {
      return {
        ...ok,
        canWrite: false,
        reason: 'challenge_closed',
        title: 'Desafío cerrado',
        message: `Este desafío está en «${estadoLabel(challenge.estado)}». Puedes leer la conversación, pero ya no admite mensajes.`,
        isClubAdmin: !!miAdmin,
      };
    }

    return { ...ok, isClubAdmin: !!miAdmin };
  }

  if (t.type === 'dm') {
    if (t.id === me) {
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: 'self',
        title: 'No puedes chatear contigo',
        message: null,
      };
    }
    // Los chats de desafío entre clubes se permiten aunque no sean amigos.
    if (challengeId) return ok;

    const { data, error } = await supabase
      .from('friendships')
      .select('status')
      .or(
        `and(requester_id.eq.${me},addressee_id.eq.${t.id}),` +
        `and(requester_id.eq.${t.id},addressee_id.eq.${me})`
      )
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) return sinConexion;
    const status = data?.[0]?.status;
    // Sin amistad no hay fila «blocked» que mirar: el bloqueo mío se pregunta
    // igual, para no contestar «tienen que ser amigos» a quien bloqueó.
    const bloqueePorMi = status === 'accepted' ? false : await isBlockedByMe(t.id);
    if (status === 'blocked' || bloqueePorMi) {
      /**
       * LOS DOS LADOS NO SABEN LO MISMO, Y NO DEBEN SABERLO.
       *
       * A quien fue bloqueado se le dice lo mínimo: «Conversación no
       * disponible», sin motivo. Deducir el bloqueo es justo lo que la RLS de
       * `blocked_users` existe para impedir, y un texto distinto lo delataría.
       *
       * A quien bloqueó se le dice lo que él mismo hizo, y se le nombra la
       * salida: si no, lee el mismo mensaje opaco que la otra persona y no
       * recuerda por qué. `isBlockedByMe()` sólo mira MIS filas, así que
       * responder esta pregunta no revela nada de la otra dirección.
       */
      return {
        ...ok,
        canRead: false,
        canWrite: false,
        reason: bloqueePorMi ? 'blocked_by_me' : 'blocked',
        title: bloqueePorMi ? 'Bloqueaste a esta persona' : 'Conversación no disponible',
        message: bloqueePorMi
          ? 'Puedes desbloquearla desde Ajustes > Bloqueados.'
          : null,
      };
    }
    if (status !== 'accepted') {
      return {
        ...ok,
        canWrite: false,
        reason: 'not_friends',
        title: 'Solo lectura',
        message: 'Tienen que ser amigos para escribirse.',
      };
    }
    return ok;
  }

  return {
    ...ok,
    canRead: false,
    canWrite: false,
    reason: 'unknown_type',
    title: 'Conversación no válida',
    message: null,
  };
}

// ============================================================
// LISTADO DE CONVERSACIONES
// ============================================================

/**
 * Lista de conversaciones del usuario:
 *  - Chats de partido: TODO partido en el que esté inscrito (incluso sin
 *    mensajes). Como organizador también aparece, porque el trigger me
 *    agrega como attendee.
 *  - Chats de club: uno por club al que pertenezco.
 *  - DMs: los que tienen al menos un mensaje.
 *
 * Ordenadas por actividad más reciente. Los timestamps son los del servidor
 * (`messages.created_at`), nunca la hora del dispositivo.
 *
 * Antes esto eran ~11 idas y vueltas y, para "el último mensaje de cada
 * conversación", bajaba hasta 300 mensajes de TODOS los partidos (o todos
 * los clubes, o todos los DMs) juntos y agrupaba en JS quedándose con el
 * primero de cada uno — un límite arbitrario: una conversación ruidosa
 * podía dejar a otra sin vista previa. Ahora es una sola RPC
 * (`get_my_threads`, migración 40) que calcula el último mensaje POR
 * conversación en el servidor (sin ese tope compartido), reutiliza
 * `get_chat_unread_counts()` para los no leídos y ya viene ordenada.
 */
export async function listMyThreads() {
  if (!isSupabaseConfigured) return { data: [], error: null };
  try {
    const me = await getMe();
    // Sin sesión, esto se vería igual que una bandeja vacía y feliz — hay
    // que distinguirlo de "no tienes conversaciones" (ChatScreen ya sabe
    // mostrar InboxError para esto, igual que para cualquier otra falla).
    if (!me) return { data: [], error: { message: 'No autenticado' } };

    const { data, error } = await supabase.rpc('get_my_threads');
    if (error) {
      if (esFaltaDeEsquema(error)) {
        console.warn(
          '[FutFinder] Chat: falta la migración 40 (get_my_threads). La bandeja queda vacía hasta aplicarla.'
        );
        return { data: [], error: null };
      }
      console.error('[FutFinder] listMyThreads:', error);
      return { data: [], error };
    }

    const all = (data || []).map((row) => mapThreadRow(row, me));
    return { data: all, error: null };
  } catch (e) {
    console.error('[FutFinder] listMyThreads exception:', e);
    return { data: [], error: e };
  }
}

// ============================================================
// MENSAJES DE UN HILO
// ============================================================

/**
 * Historial de un hilo (antiguo → nuevo), paginado hacia atrás.
 *
 * @param {string} threadKeyStr
 * @param {{ limit?: number, before?: { created_at: string, id: string } }} opts
 *        `before` = el par (created_at, id) del mensaje más antiguo ya
 *        cargado (`cursorDeHistorial`). Sólo la fecha perdía mensajes que
 *        empataban justo en el corte: ver `utils/cursorDeMensajes.js`.
 * @returns {{ data: object[], hasMore: boolean, error }}
 */
export async function listThreadMessages(threadKeyStr, { limit = 40, before = null } = {}) {
  if (!isSupabaseConfigured) return { data: [], hasMore: false, error: null };
  try {
    const t = parseThreadKey(threadKeyStr);
    if (!t) return { data: [], hasMore: false, error: { message: 'Hilo inválido' } };

    const me = await getMe();
    if (!me) return { data: [], hasMore: false, error: { message: 'No autenticado' } };

    const [v32, v39, v42] = await Promise.all([
      tieneEsquemaV32(),
      tieneEsquemaV39(),
      tieneEsquemaV42(),
    ]);
    if (t.type === 'challenge' && !v42) {
      return {
        data: [],
        hasMore: false,
        error: { message: 'El chat del desafío todavía no está disponible.' },
      };
    }
    const baseCols =
      'id, created_at, sender_id, receiver_id, match_id, content, read_at, tarjeta, client_id' +
      (v32 ? ', is_important' : '') +
      (v39 ? ', mention_all' : '');
    const cols =
      t.type === 'club'
        ? `${baseCols}, club_id`
        : t.type === 'challenge'
        ? `${baseCols}, challenge_id`
        : baseCols;

    // Pedimos uno de más para saber si quedan mensajes anteriores. Orden y
    // cursor por el par (created_at, id), para no perder empates en el corte.
    let q = aplicarOrdenYCursorDeMensajes(
      supabase.from('messages').select(cols),
      before
    ).limit(limit + 1);

    if (t.type === 'dm') {
      q = q
        .is('match_id', null)
        .or(
          `and(sender_id.eq.${me},receiver_id.eq.${t.id}),` +
          `and(sender_id.eq.${t.id},receiver_id.eq.${me})`
        );
      // Un mensaje de desafío también tiene match_id y club_id nulos: sin
      // esto se colaría en el DM de quien lo escribió.
      if (v42) q = q.is('challenge_id', null);
    } else if (t.type === 'match') {
      q = q.eq('match_id', t.id);
    } else if (t.type === 'club') {
      q = q.eq('club_id', t.id);
    } else if (t.type === 'challenge') {
      q = q.eq('challenge_id', t.id);
    } else {
      return { data: [], hasMore: false, error: { message: 'Tipo de hilo desconocido' } };
    }

    const { data, error } = await q;
    if (error) {
      console.error('[FutFinder] listThreadMessages:', error);
      return { data: [], hasMore: false, error };
    }

    const rows = data || [];
    const hasMore = rows.length > limit;
    const page = (hasMore ? rows.slice(0, limit) : rows).reverse(); // antiguo → nuevo

    // Resolver remitentes en una sola query (para el nombre en los grupos)
    if (isGroupType(t.type) && page.length > 0) {
      const senderIds = Array.from(new Set(page.map((m) => m.sender_id).filter(Boolean)));
      if (senderIds.length > 0) {
        const { data: profs } = await supabase
          .from('profiles')
          .select('id, username, foto_url')
          .in('id', senderIds);
        const byId = new Map((profs || []).map((p) => [p.id, p]));
        for (const m of page) {
          const s = byId.get(m.sender_id);
          if (s) m.sender = s;
        }
      }
    }

    return { data: page, hasMore, error: null };
  } catch (e) {
    console.error('[FutFinder] listThreadMessages exception:', e);
    return { data: [], hasMore: false, error: e };
  }
}

/**
 * Nombre y foto de quien escribió en un hilo, para un mensaje que llegó por
 * Realtime sin `sender` (la fila cruda no trae el join). Mismas columnas que
 * `listThreadMessages` usa para los remitentes de la carga inicial.
 */
export async function getRemitente(senderId) {
  if (!isSupabaseConfigured || !senderId) return { data: null, error: null };
  const { data, error } = await supabase
    .from('profiles')
    .select('id, username, foto_url')
    .eq('id', senderId)
    .maybeSingle();
  return { data: data || null, error };
}

/**
 * Envía un mensaje al hilo. El timestamp y el autor los pone el servidor.
 *
 * @param {string} threadKeyStr
 * @param {string} content
 * @param {{ important?: boolean, mentionAll?: boolean }} opts
 * @returns {{ data, error }}
 */
export async function sendMessage(threadKeyStr, content, { important = false, mentionAll = false, clientId = null } = {}) {
  if (!isSupabaseConfigured) return { data: null, error: { message: 'Demo' } };

  const cleaned = (content || '').trim();
  if (!cleaned) return { data: null, error: { message: 'Mensaje vacío' } };
  if (cleaned.length > MAX_MESSAGE_LENGTH) {
    return {
      data: null,
      error: { message: `El mensaje no puede superar los ${MAX_MESSAGE_LENGTH} caracteres` },
    };
  }

  const t = parseThreadKey(threadKeyStr);
  if (!t) return { data: null, error: { message: 'Hilo inválido' } };

  const me = await getMe();
  if (!me) return { data: null, error: { message: 'No autenticado' } };

  const [v32, v39, v42] = await Promise.all([
    tieneEsquemaV32(),
    tieneEsquemaV39(),
    tieneEsquemaV42(),
  ]);

  if (t.type === 'challenge' && !v42) {
    return {
      data: null,
      error: {
        message:
          'El chat del desafío no está disponible por ahora.',
      },
    };
  }

  // Sin la columna `is_important` el aviso se enviaría como un mensaje normal
  // y nadie sabría que no rompió el silencio. Mejor decirlo que fingirlo.
  if (important && !v32) {
    return {
      data: null,
      error: {
        message:
          'Los avisos /importante no están disponibles por ahora. Envíalo como un mensaje normal.',
      },
    };
  }
  if (important && t.type !== 'club') {
    return {
      data: null,
      error: { message: 'Los avisos /importante solo existen en el chat del club' },
    };
  }

  // La validación real de quién puede mandar /todos y a quién llega vive en
  // el backend (trigger + fan-out server-side, migración 39): esto es solo
  // el mismo tipo de chequeo honesto que hace /importante — no fingir que
  // funciona si la migración no está, y no pretender que un DM tiene "a
  // todos" a quien mencionar.
  if (mentionAll && !canUseMentionAll(t.type)) {
    return {
      data: null,
      error: { message: 'El comando /todos solo existe en chats grupales (partido o club).' },
    };
  }
  if (mentionAll && !v39) {
    return {
      data: null,
      error: {
        message: 'El comando /todos no está disponible por ahora. Envíalo como un mensaje normal.',
      },
    };
  }

  const payload = { sender_id: me, content: cleaned };
  if (t.type === 'dm') payload.receiver_id = t.id;
  else if (t.type === 'match') payload.match_id = t.id;
  else if (t.type === 'club') payload.club_id = t.id;
  else if (t.type === 'challenge') payload.challenge_id = t.id;
  if (important) payload.is_important = true;
  if (mentionAll) payload.mention_all = true;
  if (clientId) payload.client_id = clientId;

  const baseCols =
    'id, created_at, sender_id, receiver_id, match_id, content, read_at, tarjeta, client_id' +
    (v32 ? ', is_important' : '') +
    (v39 ? ', mention_all' : '');
  const cols =
    t.type === 'club'
      ? `${baseCols}, club_id`
      : t.type === 'challenge'
      ? `${baseCols}, challenge_id`
      : baseCols;

  const { data, error } = await supabase
    .from('messages')
    .insert(payload)
    .select(cols)
    .single();

  // El intento anterior sí se guardó y se perdió la respuesta: es ése.
  if (error?.code === '23505' && clientId) {
    return supabase.from('messages').select(cols).eq('sender_id', me).eq('client_id', clientId).single();
  }
  if (error) console.error('[FutFinder] sendMessage:', error);
  return { data, error };
}

// ============================================================
// PARTICIPANTES DE UNA CONVERSACIÓN
// ============================================================

/**
 * Participantes del hilo, ya normalizados para la pantalla de detalles.
 * Cada fila: { user_id, username, foto_url, trust_score, posicion_preferida,
 *              role: 'admin'|'organizador'|'jugador'|null, is_me }
 */
export async function getThreadParticipants(threadKeyStr) {
  if (!isSupabaseConfigured) return { data: [], error: null };
  const t = parseThreadKey(threadKeyStr);
  if (!t?.id) return { data: [], error: null };

  const me = await getMe();

  const decorate = (rows, roleOf) =>
    rows.map((r) => ({
      user_id: r.user_id,
      username: r.username || 'jugador',
      foto_url: r.foto_url || null,
      trust_score: r.trust_score,
      asistencias_confirmadas: r.asistencias_confirmadas,
      posicion_preferida: r.posicion_preferida || [],
      role: roleOf(r),
      is_me: r.user_id === me,
    }));

  if (t.type === 'club') {
    const { data: members, error } = await supabase
      .from('club_members')
      .select('user_id, rol')
      .eq('club_id', t.id);
    if (error) {
      console.error('[FutFinder] getThreadParticipants(club):', error);
      return { data: [], error };
    }
    const rows = await hydrateProfiles((members || []).map((m) => m.user_id));
    const rolById = new Map((members || []).map((m) => [m.user_id, m.rol]));
    return {
      data: decorate(rows, (r) => (rolById.get(r.user_id) === 'admin' ? 'admin' : 'jugador')),
      error: null,
    };
  }

  if (t.type === 'match') {
    const [{ data: attendees, error }, { data: match }] = await Promise.all([
      supabase
        .from('attendees')
        .select('id_jugador, estado')
        .eq('id_partido', t.id)
        .neq('estado', 'cancelado'),
      supabase.from('matches').select('id_organizador').eq('id', t.id).maybeSingle(),
    ]);
    if (error) {
      console.error('[FutFinder] getThreadParticipants(match):', error);
      return { data: [], error };
    }
    // Sólo quienes de verdad están en el chat: una solicitud `pendiente` no
    // es un «inscrito» (C13). Misma regla que abre el chat.
    const dentro = (attendees || []).filter((a) => participaEnElChatDelPartido(a.estado));
    const rows = await hydrateProfiles(dentro.map((a) => a.id_jugador));
    const organizerId = match?.id_organizador || null;
    return {
      data: decorate(rows, (r) => (r.user_id === organizerId ? 'organizador' : 'jugador')),
      error: null,
    };
  }

  if (t.type === 'challenge') {
    // Los participantes son los administradores VIGENTES de los dos clubes
    // MÁS quien tenga `chatClubs` concedido (migración 119): la misma
    // definición que autoriza la RLS, no una copia guardada que habría que
    // mantener cuando cambia un administrador o un permiso.
    const { data: challenge, error: chErr } = await supabase
      .from('club_challenges')
      .select('club_retador_id, club_retado_id')
      .eq('id', t.id)
      .maybeSingle();
    if (chErr || !challenge) {
      if (chErr) console.error('[FutFinder] getThreadParticipants(challenge):', chErr);
      return { data: [], error: chErr || null };
    }

    const clubIds = [challenge.club_retador_id, challenge.club_retado_id];
    const { data: members, error } = await supabase
      .from('club_members')
      .select('user_id, club_id, rol')
      .in('club_id', clubIds);
    if (error) {
      console.error('[FutFinder] getThreadParticipants(challenge):', error);
      return { data: [], error };
    }

    const permisosPorClub = await Promise.all(
      clubIds.map(async (clubId) => {
        const [{ data: rolePermissions }, { data: overrides }] = await Promise.all([
          getRolePermissions(clubId),
          getAllMemberOverrides(clubId),
        ]);
        return [clubId, { rolePermissions, overrides }];
      })
    );
    const permisosPorClubMap = new Map(permisosPorClub);

    const conAcceso = (members || []).filter((m) => {
      if (m.rol === 'admin') return true;
      const ctx = permisosPorClubMap.get(m.club_id);
      if (!ctx) return false;
      const propio = ctx.overrides[m.user_id] || {};
      return resolvePermisos({
        rol: m.rol,
        isAdmin: false,
        rolePermissions: ctx.rolePermissions,
        overrides: propio,
      }).chatClubs;
    });

    const rows = await hydrateProfiles(conAcceso.map((m) => m.user_id));
    const clubById = new Map(conAcceso.map((m) => [m.user_id, m.club_id]));
    const rolById = new Map(conAcceso.map((m) => [m.user_id, m.rol]));
    return {
      data: decorate(rows, (r) => (rolById.get(r.user_id) === 'admin' ? 'admin' : 'invitado')).map((r) => ({
        ...r,
        club_id: clubById.get(r.user_id) || null,
      })),
      error: null,
    };
  }

  // DM: yo y el otro
  const rows = await hydrateProfiles([t.id, me].filter(Boolean));
  return { data: decorate(rows, () => null), error: null };
}

async function hydrateProfiles(ids) {
  const unique = Array.from(new Set((ids || []).filter(Boolean)));
  if (unique.length === 0) return [];
  const { data } = await supabase
    .from('profiles')
    .select('id, username, foto_url, trust_score, posicion_preferida, asistencias_confirmadas')
    .in('id', unique);
  return (data || []).map((p) => ({ ...p, user_id: p.id }));
}

// ============================================================
// REALTIME — suscripciones websocket
// ============================================================

/**
 * Suscribe a los mensajes nuevos, editados y borrados que me corresponden.
 * Llama a `onChange(payload)` con cada cambio y devuelve el cleanup.
 *
 * `onStatus(status)` recibe el estado del canal ('SUBSCRIBED', 'CHANNEL_ERROR',
 * 'TIMED_OUT', 'CLOSED') para poder pintar "Reconectando…".
 *
 * BROADCAST, NO `postgres_changes` (migración 175). Antes se escuchaba la
 * tabla `messages` ENTERA y Realtime revisaba la RLS de cada fila por cada
 * persona conectada: con mucha gente a la vez es lo primero que se cae.
 * Ahora un disparador decide quién puede leer cada mensaje y se lo manda a
 * su canal privado `chat:<mi id>`; nadie más puede unirse a ese canal. El
 * payload trae la misma forma que antes (`eventType`, `new`, `old`), y cada
 * llamador sigue filtrando por hilo del lado del cliente.
 *
 * MULTIPLEXADO: la bandeja de chats, el badge del tab y una conversación
 * abierta pueden estar escuchando los tres a la vez — antes cada uno abría
 * SU PROPIO canal Realtime a la misma tabla (hasta 3 WebSockets duplicados
 * para la misma pestaña del navegador). Ahora comparten un solo canal: se
 * abre con el primer suscriptor y se cierra con el último; cada llamador
 * sigue recibiendo únicamente lo que le interesa porque el filtrado (por
 * thread, por tipo) ya lo hace cada uno del lado del cliente, como antes.
 * La firma pública no cambió, así que ningún llamador necesita tocarse.
 */
// La multiplexación en sí (un solo canal real, fan-out a todos los
// suscriptores, se cierra solo con el último) es lógica pura — vive en
// `utils/chatMeta` (`createSharedChannel`) precisamente para poder probarla
// con un canal falso, sin Supabase real. Acá solo se cablea con el canal
// verdadero. El topic `chat:<id>` no puede llevar número de apertura (es el
// nombre que autoriza el servidor), así que `canalDeChatPorUsuario` espera a
// que salga el canal anterior antes de pedir el siguiente.
const messagesSharedChannel = createSharedChannel(
  canalDeChatPorUsuario({
    obtenerUsuario: async () => {
      const { data } = await supabase.auth.getSession();
      return data?.session?.user?.id || null;
    },
    prepararAuth: () => supabase.realtime.setAuth(),
    crearCanal: (topic, alRecibir, alCambiarEstado) =>
      supabase
        .channel(topic, { config: { private: true } })
        .on('broadcast', { event: '*' }, alRecibir)
        .subscribe(alCambiarEstado),
    quitarCanal: (canal) => supabase.removeChannel(canal),
  })
);

export function subscribeToMessages(onChange, { onStatus } = {}) {
  if (!isSupabaseConfigured) return () => {};
  return messagesSharedChannel.subscribe(onChange, { onStatus });
}

// `subscribeToClubMessages()` vivía acá y se borró: no la llamaba nadie y
// además referenciaba una variable inexistente (`messagesChannelSeq`), así
// que la primera llamada habría lanzado un ReferenceError. Los badges de no
// leídos del club se resuelven con `subscribeToMessages()` + `getUnreadByThread()`.

/**
 * Helper: determina si un mensaje pertenece al hilo dado.
 * Útil para filtrar del lado del cliente al recibir Realtime.
 */
export function messageBelongsToThread(message, threadKeyStr, myUserId) {
  const t = parseThreadKey(threadKeyStr);
  if (!t || !message) return false;
  if (t.type === 'match') return message.match_id === t.id;
  if (t.type === 'club') return message.club_id === t.id;
  if (t.type === 'challenge') return message.challenge_id === t.id;
  if (t.type === 'dm') {
    // `challenge_id` importa acá: un mensaje de desafío también viaja con
    // match_id y club_id nulos, así que sin descartarlo aparecería dentro
    // del DM de quien lo escribió.
    if (message.match_id || message.club_id || message.challenge_id) return false;
    const pair = [message.sender_id, message.receiver_id].filter(Boolean);
    return pair.includes(myUserId) && pair.includes(t.id);
  }
  return false;
}
