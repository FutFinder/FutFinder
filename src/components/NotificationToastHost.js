import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bell, X } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { useAuth } from '../contexts/AuthContext';
import { CommonActions } from '@react-navigation/native';
import { markAsRead, subscribeToNotifications } from '../services/notifications';
import { notify } from '../utils/notify';
import { listMutedThreads } from '../services/messages';
import { misAjustes } from '../services/profile';
import { navigateToNotification } from '../utils/notificationTargets';
import { getMatchById } from '../services/matches';
import { getClubById } from '../services/clubs';
import { ICON, TAG, FALLBACK_TAG } from './notifications/NotificationCard';
import {
  empujarToast, quitarToast, limpiarToasts, suscribirseAToasts, toastsDelUsuario, debeAbrirToast, crearRelojesDeToasts, avisoDelChatAbierto } from '../utils/notificationToasts';
import { navigationRef } from '../navigation/AppNavigator';

/**
 * El popup que se abre arriba cuando llega un aviso nuevo mientras la app
 * está abierta, con acceso directo a lo que avisa — para eso está: en la
 * bandeja de Avisos hay que salir de donde estás para enterarte, y acá no.
 *
 * NO SE MUESTRA SI YA ESTÁS EN "Avisos": la fila nueva ya aparece sola ahí
 * por el mismo canal Realtime (ver NotificationsScreen), así que el popup
 * encima sería el mismo aviso dos veces.
 *
 * SOLO POR INSERT, NO POR UPDATE: una fila que se actualiza (p.ej. el
 * recuento de un `message_new` agrupado subiendo de 2 a 3) no es un aviso
 * nuevo — ver el comentario de `_eventType` en `services/notifications.js`.
 *
 * Reutiliza el ícono y el color por tipo de NotificationCard (misma fuente
 * de verdad que la bandeja) y el mismo `navigateToNotification` que ya usan
 * App.js (tap sobre un push) y NotificationsScreen (tap sobre la tarjeta),
 * así que un tipo nuevo o un destino corregido no se mantiene en tres partes.
 */
export default function NotificationToastHost() {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    // Cerrar sesión o cambiar de cuenta: nada de la anterior queda arriba (C10).
    limpiarToasts();
    if (!user?.id) return undefined;
    let vigente = true;
    const desuscribir = subscribeToNotifications(user.id, (notif) => {
      // Un aviso borrado no puede seguir flotando arriba (C09).
      if (notif._eventType === 'DELETE') {
        if (notif.todos) limpiarToasts();
        else quitarToast(notif.id);
        return;
      }
      if (notif._eventType !== 'INSERT') return;
      const rutaActual = navigationRef.getCurrentRoute?.();
      if (rutaActual?.name === 'Notifications') return;
      if (avisoDelChatAbierto(notif, rutaActual)) return;
      // Un tipo apagado en Ajustes o un hilo silenciado no abren popup (C05).
      // Se pregunta en el momento —es raro y barato— para no depender de una
      // caché que quede vieja cuando alguien cambia la preferencia.
      (async () => {
        const esDeChat = notif.type === 'message_new' || notif.type === 'chat_mention_all';
        // Si una consulta falla se muestra: mejor un popup de más que uno perdido.
        const [ajustes, silenciados] = await Promise.all([
          misAjustes().catch(() => ({})),
          esDeChat ? listMutedThreads().then((r) => r.data).catch(() => null) : null,
        ]);
        if (!vigente) return;
        if (!debeAbrirToast(notif, ajustes, silenciados)) return;
        empujarToast(notif);
      })();
    });
    return () => {
      vigente = false;
      desuscribir();
      limpiarToasts();
    };
  }, [user?.id]);

  useEffect(() => suscribirseAToasts(setToasts), []);

  const relojesRef = useRef(null);
  if (!relojesRef.current) relojesRef.current = crearRelojesDeToasts(quitarToast);
  useEffect(() => { relojesRef.current.alCambiar(toasts); }, [toasts]);
  useEffect(() => () => relojesRef.current.parar(), []);

  const visibles = toastsDelUsuario(toasts, user?.id);
  if (visibles.length === 0) return null;

  const abrir = async (n) => {
    quitarToast(n.id);
    // Tocarlo es haberlo leído, igual que en la bandeja y en el push.
    markAsRead(n.id).catch(() => {});
    await navigateToNotification(n, {
      // A una pestaña se vuelve a la `Main` de abajo, no se apila otra (App.js).
      navigate: (screen, params) => navigationRef.dispatch(
        CommonActions.navigate({ name: screen, params, pop: screen === 'Main' })
      ),
      onMissing: (copy) => notify(copy.title, copy.message),
      onUnresolved: (copy) => notify(copy.title, copy.message),
      getMatchById,
      getClubById,
    });
  };

  return (
    <View style={[styles.capa, { top: insets.top + 8 }]} pointerEvents="box-none">
      {visibles.map((n) => {
        const Icon = ICON[n.type] || Bell;
        const tag = TAG[n.type] || FALLBACK_TAG;
        return (
          // Dos `Pressable` HERMANOS y no uno anidado en otro: en web cada
          // uno con accessibilityRole="button" se pinta como <button>, y un
          // <button> dentro de otro <button> es HTML inválido — el navegador
          // lo repara reestructurando el DOM y el toast entero terminaba sin
          // pintarse (confirmado: React avisaba "cannot be a descendant of
          // <button>" y la captura de pantalla mostraba la cola vacía).
          <View key={n.id} style={[styles.toast, { borderColor: tag.border }]}>
            <Pressable
              onPress={() => abrir(n)}
              accessibilityRole="button"
              accessibilityLabel={`${n.title}${n.body ? `. ${n.body}` : ''}. Toca para verlo`}
              style={({ pressed }) => [styles.contenido, pressed && { opacity: 0.85 }]}
            >
              <View style={[styles.iconWrap, { backgroundColor: tag.bg, borderColor: tag.border }]}>
                <Icon color={tag.color} size={18} strokeWidth={1.9} />
              </View>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={styles.titulo}>{n.title}</Text>
                {n.body ? <Text numberOfLines={2} style={styles.mensaje}>{n.body}</Text> : null}
              </View>
            </Pressable>
            <Pressable
              onPress={() => quitarToast(n.id)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Cerrar este aviso"
              style={styles.cerrar}
            >
              <X color={C.textMuted} size={14} strokeWidth={2.2} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  capa: {
    position: 'absolute',
    left: 12,
    right: 12,
    gap: 8,
    zIndex: 9999,
    alignItems: 'center',
  },
  toast: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    padding: 12,
    borderRadius: R.cardSm,
    backgroundColor: C.surface,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  contenido: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  iconWrap: {
    height: 34,
    width: 34,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titulo: { fontSize: 14, fontFamily: F.extraBold, letterSpacing: -0.2, color: C.tinta },
  mensaje: { color: C.textDim, fontSize: 12.5, lineHeight: 17.5, marginTop: 3 },
  cerrar: {
    height: 24,
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
