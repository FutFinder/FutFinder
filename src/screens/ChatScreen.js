import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import ChatInboxHeader from '../components/chat/ChatInboxHeader';
import ChatFilterPills from '../components/chat/ChatFilterPills';
import ConversationCard from '../components/chat/ConversationCard';
import { FriendRequestsCard } from '../components/chat/ThreadDecorations';
import BuscadorDeAmigos from '../components/chat/BuscadorDeAmigos';
import {
  InboxSkeleton,
  InboxEmpty,
  InboxError,
  OfflineBanner,
  FilterEmpty,
} from '../components/chat/ChatStates';

import {
  paleta as C,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import { listMyThreads, subscribeToMessages } from '../services/messages';
import {
  listIncomingRequests,
  listMyFriends,
} from '../services/friends';
import { isSupabaseConfigured } from '../services/supabase';
import { isNetworkError } from '../services/connectivity';
import {
  filterThreads,
  separarChatsTerminados,
  filterCounts,
  solicitudesTrasCargar,
  sortThreadsByActivity,
} from '../utils/chatMeta';
import { armarListaDeAmigos, filtrarAmigos } from '../utils/amigosDelChat';
import { crearSecuencia } from '../utils/paginacionPartidos';
import useConnection from '../utils/useConnection';

/**
 * Bandeja «Chats y amigos».
 *
 * Muestra en una sola lista los tres tipos de conversación (partido, club y
 * mensaje directo) ordenados por actividad más reciente, con los no leídos
 * calculados en el servidor.
 *
 * Actualización en tiempo real: cualquier INSERT/UPDATE en `messages` y
 * cualquier cambio en `friendships` recarga la bandeja. La recarga va
 * agrupada en una ventana corta para que una ráfaga de mensajes no dispare
 * veinte consultas seguidas.
 *
 * Un fallo de la carga secundaria (solicitudes de amistad, lista de amigos)
 * NO bloquea la pantalla: la bandeja se muestra igual y cada una conserva lo
 * último que se supo.
 *
 * El filtro «Amigos» no lista sólo los DM con mensajes: lista a TODOS los
 * amigos aceptados (utils/amigosDelChat), con un buscador arriba, y tocar a
 * uno abre `dm:<id>` igual que el botón «Mensaje» del perfil.
 */
export default function ChatScreen({ navigation }) {
  const [filter, setFilter] = useState('todos');
  const [threads, setThreads] = useState([]);
  const [requests, setRequests] = useState([]);
  const [amigos, setAmigos] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(() => new Date());

  const { connection, reportChannelStatus } = useConnection();

  const mountedRef = useRef(true);
  const reloadTimerRef = useRef(null);
  // Una carga por turno (C11): la bandeja carga al montar, al volver el foco,
  // al refrescar y con Realtime; una respuesta vieja no pisa a la nueva.
  const secuencia = useRef(crearSecuencia()).current;

  const load = useCallback(async ({ silent = false } = {}) => {
    const turno = secuencia.abrir();
    if (!silent) setError(null);

    const [threadsRes, reqsRes, amigosRes] = await Promise.all([
      listMyThreads(),
      // La carga secundaria no puede tumbar la bandeja; si falla, la tarjeta
      // de solicitudes conserva lo último que se supo (C16).
      listIncomingRequests().catch((e) => ({ data: null, error: e })),
      // Igual la lista de amigos del filtro «Amigos».
      listMyFriends().catch((e) => ({ data: null, error: e })),
    ]);

    if (!mountedRef.current || !secuencia.vigente(turno)) return;

    if (threadsRes.error) {
      const msg = threadsRes.error.message || String(threadsRes.error);
      const faltaTabla = /messages/i.test(msg) && /does not exist|could not find/i.test(msg);
      setError({
        sinRed: isNetworkError(threadsRes.error),
        code: faltaTabla ? 'CH-MIGRACION-04' : threadsRes.error.code || 'CH-503',
        message: faltaTabla
          ? 'Falta correr la migración 04 en Supabase (crea la tabla messages).'
          : msg,
      });
      // Si igual vinieron conversaciones parciales, se muestran.
      if ((threadsRes.data || []).length > 0) setThreads(sortThreadsByActivity(threadsRes.data));
    } else {
      setError(null);
      setThreads(sortThreadsByActivity(threadsRes.data || []));
    }

    setRequests((previas) => solicitudesTrasCargar(previas, reqsRes));
    if (amigosRes && !amigosRes.error && Array.isArray(amigosRes.data)) {
      setAmigos(amigosRes.data);
    }
    setNow(new Date());
    setLoading(false);
    setRefreshing(false);
  }, [secuencia]);

  /** Recarga agrupada: varias señales seguidas producen una sola consulta. */
  const scheduleReload = useCallback(() => {
    if (reloadTimerRef.current) return;
    reloadTimerRef.current = setTimeout(() => {
      reloadTimerRef.current = null;
      load({ silent: true });
    }, 400);
  }, [load]);

  useEffect(() => {
    mountedRef.current = true;
    load();
    return () => {
      mountedRef.current = false;
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    };
  }, [load]);

  // Recargar al volver a la pestaña (p. ej. tras leer una conversación).
  useEffect(() => navigation.addListener('focus', () => load({ silent: true })), [
    navigation,
    load,
  ]);

  // Realtime: mensajes nuevos. Los cambios de amistad no llegan por Realtime
  // (`friendships` no está en la publicación); se ven al volver a la pestaña.
  useEffect(() => {
    const unsubMessages = subscribeToMessages(scheduleReload, {
      onStatus: reportChannelStatus,
    });
    return () => {
      try { unsubMessages(); } catch {}
    };
  }, [scheduleReload, reportChannelStatus]);

  const listaAmigos = useMemo(
    () => armarListaDeAmigos({ amigos, hilos: threads }),
    [amigos, threads]
  );
  const counts = useMemo(
    () => ({ ...filterCounts(threads), amigos: listaAmigos.length }),
    [threads, listaAmigos]
  );
  const enAmigos = filter === 'amigos';
  // Los chats de partidos que ya pasaron van al final, bajo «Anteriores».
  const visible = useMemo(() => {
    if (enAmigos) return filtrarAmigos(listaAmigos, busqueda);
    const { activos, anteriores } = separarChatsTerminados(filterThreads(threads, filter), new Date());
    if (anteriores.length === 0) return activos;
    return [...activos, { key: '__anteriores', __seccion: 'Anteriores' }, ...anteriores];
  }, [enAmigos, listaAmigos, busqueda, threads, filter]);

  const openThread = useCallback(
    (thread) => {
      navigation.getParent()?.navigate('ChatThread', {
        threadKey: thread.key,
        title: thread.title,
        subtitle: thread.subtitle,
        fotoUrl: thread.foto_url || null,
      });
    },
    [navigation]
  );

  const goFriends = useCallback(
    () => navigation.getParent()?.navigate('Friends'),
    [navigation]
  );
  const goSearchPlayers = useCallback(
    () => navigation.navigate('SearchTab', { initialMode: 'players' }),
    [navigation]
  );
  const goSearchMatches = useCallback(
    () => navigation.navigate('SearchTab', { initialMode: 'matches' }),
    [navigation]
  );
  const goExploreClubs = useCallback(
    () => navigation.getParent()?.navigate('ExploreClubs'),
    [navigation]
  );

  const showRequestsCard =
    requests.length > 0 && (filter === 'todos' || filter === 'amigos');

  const hasNothingAtAll =
    threads.length === 0 && requests.length === 0 && amigos.length === 0;
  const muestraBuscador = enAmigos && listaAmigos.length > 0;
  const busquedaSinResultados = muestraBuscador && busqueda.trim() !== '';

  const renderBody = () => {
    if (loading) return <InboxSkeleton />;

    if (error && threads.length === 0) {
      return <InboxError code={error.code} sinRed={error.sinRed || connection !== 'online'} onRetry={() => { setLoading(true); load(); }} />;
    }

    if (hasNothingAtAll) {
      return (
        <InboxEmpty onSearchPlayers={goSearchPlayers} onSearchMatches={goSearchMatches} />
      );
    }

    return (
      <FlatList
        data={visible}
        keyExtractor={(t) => t.key}
        renderItem={({ item }) =>
          item.__seccion ? (
            <Text style={styles.seccionAnteriores}>{item.__seccion.toUpperCase()}</Text>
          ) : (
            <ConversationCard thread={item} now={now} onPress={() => openThread(item)} />
          )
        }
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        ListHeaderComponent={
          showRequestsCard || muestraBuscador ? (
            <>
              {showRequestsCard && (
                <View style={{ marginBottom: 12 }}>
                  <FriendRequestsCard requests={requests} onPress={goFriends} />
                </View>
              )}
              {muestraBuscador && (
                <View style={{ marginBottom: 12 }}>
                  <BuscadorDeAmigos value={busqueda} onChange={setBusqueda} />
                </View>
              )}
            </>
          ) : null
        }
        ListEmptyComponent={
          busquedaSinResultados ? (
            <Text style={styles.sinCoincidencias}>
              Ningún amigo coincide con «{busqueda.trim()}».
            </Text>
          ) : (
            <FilterEmpty
              filter={filter}
              onExploreClubs={goExploreClubs}
              onSearchPlayers={goSearchPlayers}
            />
          )
        }
        ListFooterComponent={
          <>
            {!!error && threads.length > 0 && (
              <Text style={styles.softError}>
                No pudimos actualizar todo. Desliza para reintentar.
              </Text>
            )}
            {!isSupabaseConfigured && (
              <Text style={styles.demo}>
                Modo demo — el chat se activa cuando Supabase esté configurado.
              </Text>
            )}
          </>
        }
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        windowSize={9}
        removeClippedSubviews={false}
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
      />
    );
  };

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ChatInboxHeader pendingRequests={requests.length} onPressFriends={goFriends} />

        {connection !== 'online' && <OfflineBanner />}

        {!loading && !hasNothingAtAll && (
          <ChatFilterPills value={filter} counts={counts} onChange={setFilter} />
        )}

        {renderBody()}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  list: {
    paddingHorizontal: S.screenPadding,
    paddingBottom: 120, // deja aire sobre la tab bar flotante
  },
  sinCoincidencias: {
    marginTop: 18,
    color: C.textMuted,
    fontSize: 13,
    fontFamily: F.semiBold,
    textAlign: 'center',
  },
  seccionAnteriores: {
    marginTop: 14,
    marginBottom: 2,
    marginLeft: 4,
    color: C.textSecondary,
    fontFamily: F.bold,
    fontSize: 11,
    letterSpacing: 2.2,
  },
  softError: {
    marginTop: 18,
    color: C.amber,
    fontSize: 12,
    fontFamily: F.semiBold,
    textAlign: 'center',
  },
  demo: {
    marginTop: 18,
    color: C.textMuted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
});
