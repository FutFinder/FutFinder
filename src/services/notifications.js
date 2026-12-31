import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { paleta as C } from '../theme/colors';

import { supabase, isSupabaseConfigured } from './supabase';
// El multiplexado de un canal Realtime es lógica pura y ya estaba resuelta
// para el chat: se reutiliza en vez de escribir una segunda versión.
import { createSharedChannel } from '../utils/chatMeta';
import { aplicarFiltrosDeAvisos, filtroDeClub, paginaDeAvisos, aplicarAlcanceDeAvisos } from '../utils/consultaDeAvisos.js';
import { leerUsuarioLocal } from './sesionLocal';

/**
 * Servicio de notificaciones push de FutFinder.
 *
 * Flujo:
 *  1. registerForPushNotifications(userId)
 *     - pide permisos
 *     - obtiene Expo push token
 *     - lo guarda en la tabla `push_tokens`
 *  2. addNotificationListeners({ onReceived, onTapped })
 *     - se llama una vez en App.js para reaccionar a notifs
 *  3. unregisterPushToken(userId) (al hacer logout)
 *
 * Nota: en web no se obtienen push tokens nativos (FCM/APNs).
 * En simuladores tampoco funciona, solo dispositivos físicos.
 */

// =========================================================
// 1. Configuración global del comportamiento de notifs
// =========================================================
// Cómo se muestra una notif cuando la app está EN PRIMER PLANO.
// Por defecto Expo no muestra nada con la app abierta — esto lo cambia.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    // shouldShowAlert quedó obsoleto: ahora se controla por separado el
    // banner (foreground) y la entrada en el centro de notificaciones.
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// =========================================================
// 2. Registro del push token
// =========================================================

/**
 * Pide permisos, obtiene el token y lo guarda en Supabase.
 * Devuelve { token, error }.
 */
export async function registerForPushNotifications(userId) {
  try {
    // Web: no aplica push nativo
    if (Platform.OS === 'web') {
      return { token: null, error: null, skipped: 'web' };
    }
    // Simuladores: no funcionan
    if (!Device.isDevice) {
      console.log('[push] No se ejecuta en simulador.');
      return { token: null, error: null, skipped: 'simulator' };
    }

    // 2.1 Canal Android (sin esto NO suena en Android)
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'FutFinder',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: C.green,
      });
    }

    // 2.2 Permisos
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') {
      return { token: null, error: new Error('Permiso de notificaciones denegado') };
    }

    // 2.3 Obtener Expo push token
    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId;

    if (!projectId) {
      return {
        token: null,
        error: new Error('Falta projectId en app.config.js (extra.eas.projectId)'),
      };
    }

    const tokenResp = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenResp.data;
    // El token identifica el teléfono: sólo en desarrollo (Sentry ya descarta
    // la consola, pero el registro del sistema del teléfono no).
    if (__DEV__) console.log('[push] Expo token:', token);

    // 2.4 Guardar en Supabase
    if (isSupabaseConfigured && userId) {
      const { error } = await supabase
        .from('push_tokens')
        .upsert(
          {
            user_id: userId,
            token,
            platform: Platform.OS,
            device_name: Device.deviceName || Device.modelName || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,token' }
        );
      if (error) {
        console.warn('[push] error guardando token', error);
        return { token, error };
      }
    }

    return { token, error: null };
  } catch (err) {
    console.warn('[push] error general', err);
    return { token: null, error: err };
  }
}

/**
 * El permiso de notificaciones del sistema, sin pedirlo. `null` en la web (no
 * hay push) o si no se pudo saber.
 */
export async function estadoDelPermisoPush() {
  if (Platform.OS === 'web') return null;
  try {
    const { status, canAskAgain } = await Notifications.getPermissionsAsync();
    return { concedido: status === 'granted', sePuedePedir: canAskAgain !== false };
  } catch {
    return null;
  }
}

/** Al cerrar la sesión en todos los equipos: ninguno sigue recibiendo avisos. */
export async function borrarTodosMisTokens(userId) {
  if (!isSupabaseConfigured || !userId) return { error: null };
  const { error } = await supabase.from('push_tokens').delete().eq('user_id', userId);
  return { error };
}

/**
 * Borra el token del dispositivo actual al hacer logout.
 * (Si no lo borras, ese dispositivo seguirá recibiendo pushes del usuario anterior.)
 */
export async function unregisterPushToken(userId) {
  try {
    if (!isSupabaseConfigured || !userId) return { error: null };
    if (Platform.OS === 'web') return { error: null };

    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId;
    if (!projectId) return { error: null };

    const tokenResp = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenResp.data;

    const { error } = await supabase
      .from('push_tokens')
      .delete()
      .eq('user_id', userId)
      .eq('token', token);

    return { error };
  } catch (err) {
    return { error: err };
  }
}

// =========================================================
// 3. Listeners (notif recibida / tapeada)
// =========================================================

/**
 * Registra listeners globales.
 * onReceived(notification) → app abierta, llega push
 * onTapped(response)       → el usuario tocó la notif (en cualquier estado)
 *
 * Devuelve una función para limpiar listeners (llamar en cleanup).
 */
export function addNotificationListeners({ onReceived, onTapped } = {}) {
  const sub1 = Notifications.addNotificationReceivedListener((notif) => {
    // Sólo el tipo: el aviso entero trae mensajes y nombres.
    if (__DEV__) console.log('[push] recibido', notif?.request?.content?.data?.type);
    onReceived?.(notif);
  });
  const sub2 = Notifications.addNotificationResponseReceivedListener((resp) => {
    if (__DEV__) console.log('[push] abierto', resp?.notification?.request?.content?.data?.type);
    onTapped?.(resp);
  });
  return () => {
    sub1.remove();
    sub2.remove();
  };
}

// =========================================================
// 4. Helpers de inbox (tabla notifications)
// =========================================================

/**
 * Lista notificaciones del usuario actual (más recientes primero).
 *
 * Sin sesión, RLS devolvería igualmente una lista vacía (no hay
 * `auth.uid()` con el que calzar `user_id`) — eso se vería como "Todo al
 * día" en la bandeja, aunque el motivo real sea la falta de sesión. Se
 * chequea `user` explícitamente para distinguir ambos casos, igual que ya
 * hace `deleteAllNotifications` en este mismo archivo.
 */
export async function listNotifications({ limit = 50, tipos = null, clubId = null, cursor = null } = {}) {
  if (!isSupabaseConfigured) return { data: [], hasMore: false, error: null };
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { data: [], hasMore: false, error: { message: 'No autenticado' } };
  // Categoría y club van en la consulta, antes del límite, y se pagina por
  // (created_at, id): filtrar después de traer 50 dejaba fuera para siempre
  // lo que estuviera más atrás (C06, ver utils/consultaDeAvisos.js).
  const { data, error } = await aplicarFiltrosDeAvisos(
    supabase.from('notifications').select('*'),
    { tipos, clubId, cursor }
  ).limit(limit + 1);
  if (error) return { data: [], hasMore: false, error };
  return { ...paginaDeAvisos(data, limit), error: null };
}

/**
 * Cuántos avisos hay con esos filtros, contados en el servidor (los chips de
 * la bandeja). Contar lo cargado ya no sirve: la bandeja trae sólo una
 * página del filtro activo. `null` si no se pudo contar.
 */
export async function contarAvisos({ tipos = null, clubId = null } = {}) {
  if (!isSupabaseConfigured) return null;
  let q = supabase.from('notifications').select('id', { count: 'exact', head: true });
  if (Array.isArray(tipos)) q = q.in('type', tipos);
  if (clubId) q = q.or(filtroDeClub(clubId));
  const { count, error } = await q;
  if (error) return null;
  return count ?? null;
}

/**
 * Estado actual de las solicitudes que originaron estos avisos (amistad,
 * solicitud de club, reto, resultado propuesto), para que la bandeja no
 * ofrezca «Aceptar» —ni afirme que algo sigue pendiente— sobre algo que ya
 * se respondió, aquí, desde otra pantalla o en otro dispositivo. Devuelve
 * `{ friendships, requests, challenges, resultados }`, cada uno un `Map`
 * id → estado, o `null` si alguna consulta falló: en ese caso la bandeja
 * deja las tarjetas como están.
 */
export async function getEstadosDeOrigen(items) {
  if (!isSupabaseConfigured) return null;
  const ids = (type, key) => [
    ...new Set(
      (items || []).filter((n) => n?.type === type && n.data?.[key]).map((n) => n.data[key])
    ),
  ];
  const consultar = async (tabla, columna, lista) => {
    if (lista.length === 0) return new Map();
    const { data, error } = await supabase.from(tabla).select(`id, ${columna}`).in('id', lista);
    if (error) throw error;
    return new Map((data || []).map((r) => [r.id, r[columna]]));
  };
  try {
    const [friendships, requests, challenges, resultados, cambios] = await Promise.all([
      consultar('friendships', 'status', ids('friend_request', 'friendshipId')),
      consultar('club_join_requests', 'status', [
        ...ids('club_request', 'requestId'),
        ...ids('club_invite', 'requestId'),
      ]),
      consultar('club_challenges', 'estado', ids('club_challenge', 'challengeId')),
      consultar('club_match_results', 'estado', ids('club_resultado_propuesto', 'resultId')),
      consultar('club_match_changes', 'estado', ids('club_match_change', 'changeId')),
    ]);
    return { friendships, requests, challenges, resultados, cambios };
  } catch (e) {
    console.error('[FutFinder] getEstadosDeOrigen:', e?.message || e);
    return null;
  }
}

/** Cuenta cuántas no leídas tiene el usuario (para badge). */
export async function countUnread() {
  if (!isSupabaseConfigured) return 0;
  const { count, error } = await supabase
    .from('notifications')
    .select('*', { count: 'exact', head: true })
    .eq('read', false);
  if (error) return 0;
  return count || 0;
}

/** Marca una notif como leída. */
export async function markAsRead(notificationId) {
  if (!isSupabaseConfigured) return { error: null };
  const { error } = await supabase
    .from('notifications')
    .update({ read: true })
    .eq('id', notificationId);
  return { error };
}

/** Marca todas como leídas. */
export async function markAllAsRead({ tipos = null, clubId = null } = {}) {
  if (!isSupabaseConfigured) return { error: null };
  const { error } = await aplicarAlcanceDeAvisos(
    supabase.from('notifications').update({ read: true }).eq('read', false),
    { tipos, clubId }
  );
  return { error };
}

/** Borra una notificación. */
export async function deleteNotification(notificationId) {
  if (!isSupabaseConfigured) return { error: null };
  const { error } = await supabase
    .from('notifications')
    .delete()
    .eq('id', notificationId);
  if (!error) difundirBorrado({ id: notificationId });
  return { error };
}

/** Borra las notificaciones del usuario actual: todas, o las del filtro dado. */
export async function deleteAllNotifications({ tipos = null, clubId = null } = {}) {
  if (!isSupabaseConfigured) return { error: null };
  const { data: { user } } = await leerUsuarioLocal();
  if (!user) return { error: { message: 'No autenticado' } };
  const consulta = aplicarAlcanceDeAvisos(
    supabase.from('notifications').delete().eq('user_id', user.id),
    { tipos, clubId }
  );
  if (!Array.isArray(tipos) && !clubId) {
    const { error } = await consulta;
    if (!error) difundirBorrado({ id: null, todos: true });
    return { error };
  }
  const { data, error } = await consulta.select('id');
  if (!error) (data || []).forEach((n) => difundirBorrado({ id: n.id }));
  return { error };
}

/**
 * Suscripción Realtime a notificaciones del usuario actual.
 * Escucha INSERT (notif nueva) y UPDATE (agrupación de mensajes).
 * onEvent(notif) recibe la row actualizada en ambos casos.
 * Devuelve función para unsubscribe.
 */
/**
 * Un canal compartido POR USUARIO, no uno por llamador.
 *
 * `supabase.channel(topic)` NO crea un canal nuevo si ya existe uno con
 * ese topic: devuelve el que hay (ver `RealtimeClient.channel`). Como el
 * topic acá es determinista (`notif-<userId>`), el segundo llamador
 * recibía un canal YA SUSCRITO y el `.on('postgres_changes', …)`
 * encadenado reventaba con «cannot add postgres_changes callbacks for
 * realtime channel after subscribe()».
 *
 * Pasaba de verdad: el badge de `MainTabs` está suscrito siempre, así que
 * abrir la pantalla de Avisos disparaba el error.
 *
 * Se resuelve igual que en el chat (`createSharedChannel`): un solo canal
 * real por usuario, abierto con el primer suscriptor y cerrado con el
 * último, y cada llamador recibe los mismos eventos.
 */
const canalesPorUsuario = new Map();

function canalDeNotificaciones(userId) {
  let compartido = canalesPorUsuario.get(userId);
  if (compartido) return compartido;

  compartido = createSharedChannel({
    open: ({ emit, apertura }) => {
      const filtro = {
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${userId}`,
      };
      // `_eventType` viaja pegado a la fila (no reemplaza su forma: `.id`,
      // `.title`, etc. siguen ahí) para que quien ya escuchaba este canal
      // (badge, bandeja) no tenga que cambiar nada, y quien sí necesita
      // distinguir un aviso nuevo de una fila que solo se actualizó —el
      // popup de NotificationToastHost, que no debe abrirse por un simple
      // recuento de mensajes agrupados— pueda hacerlo sin un canal aparte.
      return supabase
        // Nombre único por apertura: ver `createSharedChannel` (chatMeta.js).
        .channel(`notif-${userId}-${apertura}`)
        .on('postgres_changes', { ...filtro, event: 'INSERT' }, (p) => emit({ ...p.new, _eventType: p.eventType }))
        .on('postgres_changes', { ...filtro, event: 'UPDATE' }, (p) => emit({ ...p.new, _eventType: p.eventType }))
        .subscribe();
    },
    close: (channel) => {
      canalesPorUsuario.delete(userId);
      try {
        supabase.removeChannel(channel);
      } catch {
        // noop
      }
    },
  });

  canalesPorUsuario.set(userId, compartido);
  return compartido;
}

/**
 * Cuenta un borrado a quienes escuchan el canal de avisos (C09): la campana
 * recarga su contador, la bandeja saca la tarjeta y el popup se cierra.
 *
 * No se escucha el DELETE de Realtime porque Supabase no deja filtrarlo por
 * `user_id` (la fila ya no existe para aplicar el filtro ni la RLS): sería
 * recibir los borrados de todos. Lo hecho en otro dispositivo lo recoge la
 * campana al volver la app a primer plano (`useUnreadNotifications`).
 */
function difundirBorrado({ id, todos = false }) {
  for (const canal of canalesPorUsuario.values()) {
    canal.difundir({ id, todos, _eventType: 'DELETE' });
  }
}

export function subscribeToNotifications(userId, onEvent) {
  if (!isSupabaseConfigured || !userId) return () => {};
  return canalDeNotificaciones(userId).subscribe((notif) => onEvent?.(notif));
}
