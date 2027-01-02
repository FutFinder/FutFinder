import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Check, UserPlus, RotateCw, Search } from 'lucide-react-native';

import PersonRow from '../components/chat/PersonRow';
import {
  paleta as C,
  medidas as S,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  listMyFriends,
  listIncomingRequests,
  listOutgoingRequests,
  acceptFriendRequest,
  rejectFriendRequest,
  cancelFriendRequest,
} from '../services/friends';
import { notify } from '../utils/notify';
import { enviadaHace } from '../utils/chatMeta';
import { irAPestana } from '../utils/navigation';

/**
 * «Amigos y solicitudes».
 *
 * Tres pestañas con datos reales: recibidas, enviadas y amigos. Cada acción
 * (aceptar, rechazar, cancelar) escribe en `friendships` y se refleja en la
 * fila sin recargar toda la pantalla, pero además se refresca en segundo
 * plano para que el contador quede correcto.
 *
 * Reglas que se respetan aquí:
 *   - Nunca se ofrece «Agregar amigo» sobre una solicitud pendiente.
 *   - Una solicitud ya resuelta no vuelve a mostrar los botones (queda con su
 *     estado final), así que no se puede aceptar dos veces.
 *   - El botón queda deshabilitado mientras la operación está en vuelo, para
 *     que un doble toque no cree dos escrituras.
 */
export default function FriendsScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState('recibidas');
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [friends, setFriends] = useState([]);
  // friendship_id → { estado, solicitud }. Guarda la SOLICITUD entera, no
  // sólo su estado: en cuanto se responde deja de ser «pendiente» y la
  // siguiente carga ya no la trae, así que sin la copia la fila resuelta
  // desaparecía de la pantalla junto con su atajo al chat.
  const [resolved, setResolved] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [busyId, setBusyId] = useState(null);
  // Candado síncrono: `busyId` es estado y no alcanza a cambiar entre dos
  // toques seguidos, así que el segundo también pasaba la guarda.
  const busyRef = useRef(false);

  /**
   * UN FALLO NO SE DIBUJA COMO UN VACÍO. Los tres servicios devolvían un
   * arreglo pelado y se tragaban el error, así que este `catch` no podía
   * ejecutarse nunca y la pantalla afirmaba «no tienes amigos» con la red
   * caída. Ahora devuelven `{ data, error }` y basta con que uno falle para
   * mostrar el estado de error, que además se puede reintentar.
   */
  // ¿Ya se cargó bien alguna vez? Entonces un fallo de una recarga (al
  // volver a la pantalla, o tras aceptar) no cambia la lista por la pantalla
  // de error: se avisa y se deja lo que había, con el «Ahora son amigos».
  const cargadaRef = useRef(false);
  const load = useCallback(async () => {
    const fallo = () => {
      if (cargadaRef.current) notify('No pudimos actualizar', 'Revisa tu conexión. Te mostramos lo último que cargamos.');
      else setError(true);
    };
    try {
      const [inc, out, frs] = await Promise.all([
        listIncomingRequests(),
        listOutgoingRequests(),
        listMyFriends(),
      ]);
      if (inc.error || out.error || frs.error) {
        fallo();
        return;
      }
      setIncoming(inc.data || []);
      setOutgoing(out.data || []);
      setFriends(frs.data || []);
      setError(false);
      cargadaRef.current = true;
    } catch (e) {
      console.error('[FutFinder] FriendsScreen.load:', e);
      fallo();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Al volver (de un perfil, del chat o tras recibir una solicitud) la lista
  // quedaba como estaba al entrar: se recarga cada vez que la pantalla se
  // enfoca, no sólo al montar.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const counts = useMemo(
    () => ({
      // El contador cuenta lo ACCIONABLE; la lista de abajo además conserva
      // lo que se acaba de responder, para no borrarlo de un parpadeo.
      recibidas: incoming.filter((r) => !resolved[r.friendship_id]).length,
      enviadas: outgoing.length,
      amigos: friends.length,
    }),
    [incoming, outgoing, friends, resolved]
  );

  /**
   * Las recibidas que se ven: las pendientes de verdad, más las que se
   * respondieron en esta visita.
   *
   * Responder cambia el estado de la fila, así que la recarga que viene
   * detrás ya no la devuelve. Sin esto, «Ahora son amigos · Abrir chat»
   * vivía unos cientos de milisegundos y la lista saltaba al vacío justo
   * después de aceptar. Se quedan hasta que se sale de la pantalla.
   */
  const recibidas = useMemo(() => {
    const vivas = new Set(incoming.map((r) => r.friendship_id));
    const respondidas = Object.values(resolved)
      .map((r) => r.solicitud)
      .filter((r) => r && !vivas.has(r.friendship_id));
    return [...incoming, ...respondidas];
  }, [incoming, resolved]);

  const respond = async (request, accept) => {
    if (busyRef.current || busyId) return;
    busyRef.current = true;
    setBusyId(request.friendship_id);
    let err = null;
    try {
      ({ error: err } = accept
        ? await acceptFriendRequest(request.friendship_id)
        : await rejectFriendRequest(request.friendship_id));
    } catch (e) {
      err = e;
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }

    if (err) {
      notify(
        accept ? 'No pudimos aceptar' : 'No pudimos rechazar',
        err.message || 'Puede que la solicitud ya no exista.'
      );
      load();
      return;
    }
    setResolved((prev) => ({
      ...prev,
      [request.friendship_id]: { estado: accept ? 'accepted' : 'rejected', solicitud: request },
    }));
    load();
  };

  const cancel = async (request) => {
    if (busyRef.current || busyId) return;
    busyRef.current = true;
    setBusyId(request.friendship_id);
    let err = null;
    try {
      ({ error: err } = await cancelFriendRequest(request.friendship_id));
    } catch (e) {
      err = e;
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
    if (err) {
      notify('No pudimos cancelar', err.message || 'Intenta de nuevo');
      if (err.code === 'ya_respondida') load();
      return;
    }
    setOutgoing((prev) => prev.filter((r) => r.friendship_id !== request.friendship_id));
  };

  const openProfile = (userId) => navigation.navigate('UserProfile', { userId });
  // El buscador de jugadores vive en la pestaña Partidos, en modo jugadores.
  // `irAPestana` y no `navigate('Main')`: desde esta pantalla apilada eso
  // apilaba otra copia de las pestañas.
  const buscarJugadores = () => irAPestana(navigation, 'SearchTab', { initialMode: 'players' });
  const openChat = (user) =>
    navigation.navigate('ChatThread', {
      threadKey: `dm:${user.user_id}`,
      title: '@' + user.username,
      subtitle: 'Amigos',
      fotoUrl: user.foto_url || null,
    });

  const renderRecibidas = () => {
    if (recibidas.length === 0) {
      return (
        <Empty
          title="Sin solicitudes pendientes"
          text="Cuando alguien quiera agregarte, la solicitud aparecerá aquí."
        />
      );
    }
    return recibidas.map((r) => {
      const state = resolved[r.friendship_id]?.estado;
      return (
        <PersonRow
          key={r.friendship_id}
          profile={r}
          onPress={() => openProfile(r.user_id)}
          highlight
        >
          {!state && (
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => respond(r, true)}
                disabled={busyId === r.friendship_id}
                accessibilityRole="button"
                accessibilityLabel={`Aceptar la solicitud de @${r.username}`}
                style={({ pressed }) => [
                  styles.accept,
                  busyId === r.friendship_id && { opacity: 0.5 },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text style={styles.acceptText}>Aceptar</Text>
              </Pressable>
              <Pressable
                onPress={() => respond(r, false)}
                disabled={busyId === r.friendship_id}
                accessibilityRole="button"
                accessibilityLabel={`Rechazar la solicitud de @${r.username}`}
                style={({ pressed }) => [
                  styles.reject,
                  busyId === r.friendship_id && { opacity: 0.5 },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={styles.rejectText}>Rechazar</Text>
              </Pressable>
            </View>
          )}

          {state === 'accepted' && (
            <Pressable
              onPress={() => openChat(r)}
              accessibilityRole="button"
              accessibilityLabel={`Ahora son amigos. Abrir el chat con @${r.username}`}
              style={({ pressed }) => [styles.doneAccepted, pressed && { opacity: 0.85 }]}
            >
              <Check color={C.green} size={16} strokeWidth={2.4} />
              <Text style={styles.doneAcceptedText}>Ahora son amigos · Abrir chat</Text>
            </Pressable>
          )}

          {state === 'rejected' && (
            <View style={styles.doneRejected}>
              <Text style={styles.doneRejectedText}>Solicitud rechazada</Text>
            </View>
          )}
        </PersonRow>
      );
    });
  };

  const renderEnviadas = () => {
    if (outgoing.length === 0) {
      return (
        <Empty
          title="No tienes solicitudes enviadas"
          text="Busca jugadores y envíales una solicitud para empezar a chatear."
          action="Buscar jugadores"
          onAction={buscarJugadores}
        />
      );
    }
    return outgoing.map((r) => (
      <PersonRow
        key={r.friendship_id}
        profile={r}
        line={r.perfil_oculto ? 'Su perfil es privado' : enviadaHace(r.sent_at)}
        onPress={() => openProfile(r.user_id)}
        right={
          <Pressable
            onPress={() => cancel(r)}
            disabled={busyId === r.friendship_id}
            accessibilityRole="button"
            accessibilityLabel={`Cancelar la solicitud enviada a @${r.username}`}
            style={({ pressed }) => [
              styles.cancelBtn,
              busyId === r.friendship_id && { opacity: 0.5 },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </Pressable>
        }
      />
    ));
  };

  const renderAmigos = () => {
    if (friends.length === 0) {
      return (
        <Empty
          title="Todavía no tienes amigos"
          text="Agrega jugadores para hablar sin compartir tu número."
          action="Buscar jugadores"
          onAction={buscarJugadores}
        />
      );
    }
    return friends.map((f) => (
      <PersonRow
        key={f.friendship_id}
        profile={f}
        onPress={() => openProfile(f.user_id)}
        highlight
        right={
          <Pressable
            onPress={() => openChat(f)}
            accessibilityRole="button"
            accessibilityLabel={`Abrir el chat con @${f.username}`}
            style={({ pressed }) => [styles.chatBtn, pressed && { opacity: 0.8 }]}
          >
            <Text style={styles.chatBtnText}>Chatear</Text>
          </Pressable>
        }
      />
    ));
  };

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable
            onPress={() => navigation.goBack()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Volver"
            style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
          >
            <ArrowLeft color={C.textPrimary} size={22} strokeWidth={2.1} />
          </Pressable>
          <Text style={styles.headerTitle} accessibilityRole="header">
            Amigos y solicitudes
          </Text>
        </View>

        <View style={styles.segmented}>
          {[
            { id: 'recibidas', label: 'Recibidas' },
            { id: 'enviadas', label: 'Enviadas' },
            { id: 'amigos', label: 'Amigos' },
          ].map((s) => {
            const active = tab === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => setTab(s.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.segment, active && styles.segmentActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {s.label}
                  {counts[s.id] > 0 ? ` ${counts[s.id]}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={C.green} />
            <Text style={styles.loadingText}>Cargando…</Text>
          </View>
        ) : error ? (
          <View style={styles.loading}>
            <Text style={styles.errorTitle}>No pudimos cargar tus amigos</Text>
            <Pressable
              onPress={() => {
                setLoading(true);
                load();
              }}
              accessibilityRole="button"
              accessibilityLabel="Reintentar"
              style={({ pressed }) => [styles.retry, pressed && { opacity: 0.85 }]}
            >
              <RotateCw color={C.greenInk} size={17} strokeWidth={2.2} />
              <Text style={styles.retryText}>Reintentar</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  setRefreshing(true);
                  load();
                }}
                tintColor={C.green}
              />
            }
          >
            {tab === 'recibidas' && renderRecibidas()}
            {tab === 'enviadas' && renderEnviadas()}
            {tab === 'amigos' && renderAmigos()}
          </ScrollView>
        )}
      </SafeAreaView>

      {/* Siempre a mano, no sólo en las listas vacías: con amigos o
          solicitudes en pantalla no había cómo llegar a agregar a alguien. */}
      <Pressable
        onPress={buscarJugadores}
        accessibilityRole="button"
        accessibilityLabel="Buscar jugadores para agregar"
        style={({ pressed }) => [
          styles.fab,
          { bottom: insets.bottom + 20 },
          pressed && { opacity: 0.85 },
        ]}
      >
        <UserPlus color={C.greenInk} size={19} strokeWidth={2.4} />
        <Text style={styles.fabText}>Agregar amigos</Text>
      </Pressable>
    </View>
  );
}

function Empty({ title, text, action, onAction }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <UserPlus color={C.green} size={26} strokeWidth={1.7} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyText}>{text}</Text>
      {action && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={action}
          style={({ pressed }) => [styles.emptyBtn, pressed && { opacity: 0.85 }]}
        >
          <Search color={C.green} size={16} strokeWidth={2} />
          <Text style={styles.emptyBtnText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 6,
    paddingRight: S.screenPadding,
    paddingTop: 4,
    paddingBottom: 12,
  },
  backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: C.textPrimary, fontSize: 17, fontFamily: F.extraBold },

  segmented: {
    flexDirection: 'row',
    marginHorizontal: S.screenPadding,
    marginBottom: 16,
    padding: 4,
    borderRadius: 22,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  segment: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 18 },
  segmentActive: { backgroundColor: C.green },
  segmentText: { color: C.textDim, fontSize: 12.5, fontFamily: F.bold },
  segmentTextActive: { color: C.greenInk, fontFamily: F.extraBold },

  // Espacio abajo para que el botón flotante no tape la última fila.
  list: { paddingHorizontal: S.screenPadding, paddingBottom: 110, gap: 10 },

  fab: {
    position: 'absolute',
    right: S.screenPadding,
    height: 54,
    paddingHorizontal: 20,
    borderRadius: 27,
    backgroundColor: C.green,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
    elevation: 10,
  },
  fabText: { color: C.greenInk, fontSize: 15, fontFamily: F.bold },

  actionRow: { flexDirection: 'row', gap: 9, marginTop: 12 },
  accept: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptText: { color: C.greenInk, fontSize: 13, fontFamily: F.extraBold },
  reject: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectText: { color: C.textSoft, fontSize: 13, fontFamily: F.extraBold },

  doneAccepted: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: alfa(C.green, 0.12),
    borderWidth: 1,
    borderColor: alfa(C.green, 0.35),
  },
  doneAcceptedText: { color: C.green, fontSize: 13, fontFamily: F.extraBold },
  doneRejected: {
    marginTop: 12,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneRejectedText: { color: C.textFaint, fontSize: 13, fontFamily: F.bold },

  cancelBtn: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.border,
  },
  cancelText: { color: C.textSoft, fontSize: 12, fontFamily: F.extraBold },

  chatBtn: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: alfa(C.green, 0.14),
    borderWidth: 1,
    borderColor: alfa(C.green, 0.4),
  },
  chatBtnText: { color: C.green, fontSize: 12, fontFamily: F.extraBold },

  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  loadingText: { color: C.textSecondary, fontSize: 13 },
  errorTitle: { color: C.textPrimary, fontSize: 15, fontFamily: F.extraBold },
  retry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 20,
    borderRadius: 23,
    backgroundColor: C.green,
  },
  retryText: { color: C.greenInk, fontSize: 13.5, fontFamily: F.extraBold },

  empty: { alignItems: 'center', paddingVertical: 50, paddingHorizontal: 24 },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: alfa(C.green, 0.08),
    borderWidth: 1,
    borderColor: alfa(C.green, 0.28),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: { color: C.textPrimary, fontSize: 16, fontFamily: F.extraBold, textAlign: 'center' },
  emptyText: {
    marginTop: 7,
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  emptyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 18,
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 23,
    borderWidth: 1,
    borderColor: alfa(C.green, 0.45),
  },
  emptyBtnText: { color: C.green, fontSize: 13, fontFamily: F.extraBold },
});
