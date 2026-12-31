/**
 * Cola de popups para notificaciones que llegan por Realtime mientras la
 * app está abierta — no confundir con `utils/avisos.js`, que es el mensaje
 * genérico de "tu acción falló/funcionó". Acá el disparador es un evento
 * externo (alguien más hizo algo), no algo que la persona acaba de tocar, y
 * cada item necesita su propio ícono/color por tipo y su propio destino de
 * navegación — por eso es una cola aparte y no una rama más de `avisos.js`.
 *
 * SE ENCOLA POR `id` DE LA NOTIFICACIÓN, NO POR CORRELATIVO. El canal
 * Realtime de `services/notifications.js` es compartido (un solo socket por
 * usuario para el badge, la bandeja y este popup): si dos suscriptores
 * distintos llegan a reencolar la misma fila, o si Realtime reentrega el
 * mismo INSERT, el segundo debe pisar al primero en vez de mostrar el mismo
 * aviso dos veces.
 *
 * SIN REACT ACÁ, mismo motivo que `avisos.js`: se prueba con `node --test`
 * sin montar nada. La pantalla solo se suscribe.
 */

import { isPushAllowed } from './notificationPreferences.js';

let cola = [];

/** Los que se ven a la vez; el resto queda en la bandeja de Avisos. */
export const MAX_TOASTS = 3;
let suscriptores = [];

function avisar() {
  suscriptores.forEach((f) => f(cola));
}

/** Encola una notificación entrante. Si ya estaba encolada, la actualiza sin duplicarla. */
export function empujarToast(notificacion) {
  const id = notificacion?.id;
  if (!id) return null;
  const existe = cola.some((n) => n.id === id);
  cola = existe ? cola.map((n) => (n.id === id ? notificacion : n)) : [...cola, notificacion].slice(-MAX_TOASTS);
  avisar();
  return id;
}

/** Saca uno de la cola: al tocarlo, al cerrarlo, o cuando se le acaba el tiempo. */
export function quitarToast(id) {
  const antes = cola.length;
  cola = cola.filter((n) => n.id !== id);
  if (cola.length !== antes) avisar();
}

/** Lo que hay ahora. */
export function toastsActuales() {
  return cola;
}

/** Se suscribe a los cambios. Devuelve cómo desuscribirse. */
export function suscribirseAToasts(fn) {
  suscriptores = [...suscriptores, fn];
  fn(cola);
  return () => { suscriptores = suscriptores.filter((f) => f !== fn); };
}

/**
 * Vacía la cola. La llama `NotificationToastHost` al cerrar sesión y al
 * cambiar de cuenta (C10): la cola es global al módulo y el host sigue
 * montado en la pantalla de acceso, así que sin esto un popup de la cuenta
 * anterior seguía arriba hasta expirar.
 */
export function limpiarToasts() {
  if (cola.length === 0) return;
  cola = [];
  avisar();
}

/**
 * Lo que se puede pintar para esta sesión: nada sin sesión, y sólo los
 * avisos de la cuenta actual. Segunda barrera por si algo de la cuenta
 * anterior quedara en la cola entre el cambio y la limpieza.
 */
export function toastsDelUsuario(toasts, userId) {
  if (!userId) return [];
  return (toasts || []).filter((n) => !n?.user_id || n.user_id === userId);
}

// Los avisos que nacen de un hilo de chat y que, por eso, el silencio de
// ese hilo (`chat_mutes`) tiene que callar.
const AVISOS_DE_CHAT = new Set(['message_new', 'chat_mention_all']);

/**
 * ¿Este aviso es de un hilo que la persona silenció? (C05, parte de cliente)
 *
 * Silenciar prometía «Silenciado hasta que lo reactives» y el popup se abría
 * igual. Ahora no se abre. La excepción es la regla del producto: lo marcado
 * importante sigue llegando, si el aviso trae esa marca. El push y la fila en
 * `notifications` los decide el servidor (`send-push`, el disparador), y eso
 * sigue pendiente: necesita migración y Edge Function.
 */
export function avisoSilenciado(notif, silenciados) {
  if (!notif || !AVISOS_DE_CHAT.has(notif.type)) return false;
  const threadKey = notif.data?.threadKey || notif.data?.threadId;
  if (!threadKey || !silenciados || typeof silenciados.has !== 'function') return false;
  if (notif.data?.important === true || notif.data?.is_important === true) return false;
  return silenciados.has(threadKey);
}

/**
 * ¿Se abre la ventana emergente? No, si la persona apagó ese tipo de aviso en
 * Ajustes o silenció el hilo. La fila de la bandeja queda igual. Sin saber las
 * preferencias se muestra: mejor un popup de más que uno perdido.
 */
export function debeAbrirToast(notif, ajustes, silenciados) {
  return isPushAllowed(ajustes, notif?.type) && !avisoSilenciado(notif, silenciados);
}

/** Cuánto dura en pantalla antes de irse solo. */
export const DURACION_TOAST_MS = 5000;

/**
 * ¿El aviso es del chat que la persona tiene abierto? Chateando con alguien,
 * cada mensaje entrante abría «X te envió un mensaje» encima de la misma
 * conversación (el hilo lo marca leído al llegar, y el servidor vuelve a
 * avisar con el siguiente).
 */
export function avisoDelChatAbierto(notif, rutaActual) {
  if (!notif || !AVISOS_DE_CHAT.has(notif.type)) return false;
  if (rutaActual?.name !== 'ChatThread') return false;
  const threadKey = notif.data?.threadKey || notif.data?.threadId;
  return !!threadKey && rutaActual?.params?.threadKey === threadKey;
}

/**
 * Un reloj por aviso, por `id`: que llegue otro no le devuelve el tiempo al
 * anterior. `alCambiar(cola)` arma los que faltan y suelta los que ya no están.
 */
export function crearRelojesDeToasts(alVencer, duracion = DURACION_TOAST_MS) {
  const relojes = new Map();
  const soltar = (id) => {
    clearTimeout(relojes.get(id));
    relojes.delete(id);
  };
  return {
    alCambiar(toasts) {
      const vivos = new Set(toasts.map((n) => n.id));
      [...relojes.keys()].filter((id) => !vivos.has(id)).forEach(soltar);
      vivos.forEach((id) => {
        if (relojes.has(id)) return;
        relojes.set(id, setTimeout(() => { relojes.delete(id); alVencer(id); }, duracion));
      });
    },
    parar() {
      [...relojes.keys()].forEach(soltar);
    },
  };
}
