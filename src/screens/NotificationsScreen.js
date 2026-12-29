import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  SectionList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { CommonActions } from '@react-navigation/native';
import { ArrowLeft, Check, Trash2, BellOff, ServerCrash } from 'lucide-react-native';

import {
  paleta as C,
} from '../theme/colors';
import Banner from '../components/Banner';
import NotificationCard, { CATEGORY } from '../components/notifications/NotificationCard';
import FilterChips from '../components/notifications/FilterChips';
import { getCurrentUser } from '../services/auth';
import { respondToRequest, getClubById } from '../services/clubs';
import { getMisClubesConPermiso } from '../services/clubPermissions';
import { getMatchById } from '../services/matches';
import { respondChallenge } from '../services/clubChallenges';
import { acceptFriendRequest, rejectFriendRequest } from '../services/friends';
import {
  listNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  deleteAllNotifications,
  subscribeToNotifications,
  contarAvisos,
  getEstadosDeOrigen,
} from '../services/notifications';
import { navigateToNotification } from '../utils/notificationTargets';
import { puedeResponderDesafio } from '../utils/permisosDesafio';
import { avisoDelClub } from '../utils/clubsHomeSources';
import {
  AVISOS_POR_PAGINA,
  cursorDeAvisos,
  sumarPaginaDeAvisos,
  tiposDeCategoria,
} from '../utils/consultaDeAvisos';
import { crearSecuencia } from '../utils/paginacionPartidos';
import {
  getInboxStatus,
  createRequestGuard,
  runOptimistic,
  withAllRead,
  withoutId,
  withActionsResolved,
  fusionarAvisoEnVivo,
  deshacerBorrado,
  deshacerLeidos,
  leerAlAbrir,
  conResoluciones,
  textoResolucion,
} from '../utils/notificationInbox';
import useConfirmacion from '../components/useConfirmacion';
import { textoDeFalloDeCarga } from '../utils/errorDeCarga';

/**
 * Pantalla de inbox de notificaciones — "Avisos".
 * - Carga una página del filtro activo, agrupada por fecha (Hoy / Esta semana /
 *   Anteriores), y «Ver avisos anteriores» trae la siguiente.
 * - Filtro por categoría (Todos / Clubes / Partidos / Social), aplicado en la
 *   consulta y no después: ver utils/consultaDeAvisos.js (C06).
 * - Realtime: INSERT/UPDATE del usuario se refleja en caliente.
 * - Acciones inline (Aceptar/Rechazar) para desafíos de club, solicitudes de
 *   club y solicitudes de amistad — el resto solo navega al tocar, igual que antes.
 *
 * params opcionales: { filter, clubId }. «Actividad reciente» de la portada
 * de Clubes llega con `filter: 'clubes'` y el club activo. Con `clubId`
 * presente, la categoría queda FIJA en «clubes» y los chips de filtro
 * («Todos»/«Partidos»/«Social») ni se muestran — pedido explícito: quien
 * entra desde la portada de un club sólo debe ver avisos de ESE club, sin
 * la opción de mezclar partidos o social. Además se aplica una segunda
 * pasada con `avisoDelClub` (la misma regla de `utils/clubsHomeSources.js`)
 * para no mezclar avisos de otro club que también se administre. Sin
 * `clubId` (entrar desde la campana normal), el filtro de categoría se
 * comporta como siempre, con los cuatro chips visibles.
 */

const FILTERS = [
  { key: 'todos', label: 'TODOS' },
  { key: 'clubes', label: 'CLUBES' },
  { key: 'partidos', label: 'PARTIDOS' },
  { key: 'social', label: 'SOCIAL' },
];

function formatNotifTime(iso) {
  try {
    const date = new Date(iso);
    const diff = (Date.now() - date.getTime()) / 1000;
    if (diff < 60) return 'ahora';
    if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;

    const hhmm = date.toLocaleTimeString('es-CL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const now = new Date();
    const isToday =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear();
    if (isToday) return `hoy ${hhmm}`;

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      date.getDate() === yesterday.getDate() &&
      date.getMonth() === yesterday.getMonth() &&
      date.getFullYear() === yesterday.getFullYear();
    if (isYesterday) return `ayer ${hhmm}`;

    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    if (date.getFullYear() === now.getFullYear()) return `${dd}/${mm} ${hhmm}`;
    const yy = String(date.getFullYear()).slice(2);
    return `${dd}/${mm}/${yy} ${hhmm}`;
  } catch {
    return '';
  }
}

function groupFor(iso) {
  try {
    const d = new Date(iso);
    const now = new Date();
    const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
    if (diffDays <= 0) return 'Hoy';
    if (diffDays < 7) return 'Esta semana';
    return 'Anteriores';
  } catch {
    return 'Anteriores';
  }
}

const GROUP_ORDER = ['Hoy', 'Esta semana', 'Anteriores'];

// Ids "sintéticos" para las acciones globales — comparten el mismo guard y
// el mismo set de busyIds que las notificaciones individuales, ya que no
// hay colisión posible con un uuid real.
const MARK_ALL_ID = '__markAll__';
const CLEAR_ALL_ID = '__clearAll__';

/**
 * Acciones inline disponibles para este aviso, o null si solo navega al tocar.
 *
 * `clubesAdmin` son los clubes donde el usuario puede responder un desafío:
 * los que administra, MÁS los que le concedieron `answerChallenge` o
 * `pubChallenge` (migración 119) — el servidor acepta cualquiera de los
 * dos. Antes se comparaba contra `getMyClub()`, que devuelve el PRIMERO por
 * `joined_at`: quien administra varios sólo veía botones en los retos
 * dirigidos al club más antiguo, y los demás llegaban sin acciones y sin
 * explicación.
 */
function actionsFor(n, clubesAdmin) {
  const data = n?.data || {};
  if (n.type === 'club_challenge' && data.challengeId) {
    // Sin `estado` en el payload: se ofrece y responde el servidor si el
    // desafío ya dejó de estar pendiente.
    return puedeResponderDesafio({ clubesAdmin, clubRetadoId: data.clubRetadoId })
      ? ['Aceptar reto', 'Rechazar']
      : null;
  }
  // La solicitud la responde el admin; la invitación (188), el invitado:
  // las dos son la misma fila de `club_join_requests`.
  if ((n.type === 'club_request' || n.type === 'club_invite') && data.requestId) {
    return ['Aceptar', 'Rechazar'];
  }
  if (n.type === 'friend_request' && data.friendshipId) {
    return ['Aceptar', 'Rechazar'];
  }
  return null;
}

export default function NotificationsScreen({ navigation, route }) {
  const { width: anchoPantalla } = useWindowDimensions();
  // Llegar desde «Actividad reciente» de la portada de Clubes trae
  // `filter: 'clubes'` y el club activo: la vista completa debe seguir
  // mostrando SÓLO ese club, no todos los que administro, para no
  // contradecir el resumen de tres avisos que la llevó hasta acá.
  const { filter: filterInicial, clubId: clubIdActivo } = route?.params || {};
  // `window.confirm` no abre nada en web: diálogo propio de la app.
  const { confirmar, dialogo } = useConfirmacion();
  const [items, setItems] = useState([]);
  // Clubes donde puedo aceptar/rechazar un desafío: los que administro MÁS
  // los que tengo `answerChallenge`/`pubChallenge` concedidos como capitán
  // o jugador (migración 119) — el servidor acepta cualquiera de los dos
  // para responder. `null` es «no se pudo averiguar» y no se confunde con
  // «ninguno califica» ([]).
  const [clubesAdmin, setClubesAdmin] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState(filterInicial || 'todos');
  const [banner, setBanner] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const navigatingIds = useRef(new Set());
  const actionGuard = useRef(createRequestGuard()).current;
  // Paginación (C06): la categoría y el club se piden al servidor, y lo que
  // quede más atrás se trae con «Ver avisos anteriores».
  const [hayMas, setHayMas] = useState(false);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [conteos, setConteos] = useState(null);
  const secuencia = useRef(crearSecuencia()).current;

  // Con club activo la categoría queda fija en «clubes»: no se ofrece
  // cambiar a partidos ni social, para no contradecir «Actividad reciente».
  const filtroEfectivo = clubIdActivo ? 'clubes' : filter;

  const setBusy = useCallback((id, isBusy) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (isBusy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // Los chips cuentan en el servidor: la lista trae sólo una página del
  // filtro activo, así que contar lo cargado mentiría. Con club activo no
  // hay chips.
  const recargarConteos = useCallback(async () => {
    if (clubIdActivo) return;
    const pares = await Promise.all(
      FILTERS.map(async (f) => [f.key, await contarAvisos({ tipos: tiposDeCategoria(f.key, CATEGORY) })])
    );
    setConteos(Object.fromEntries(pares));
  }, [clubIdActivo]);

  const load = useCallback(async () => {
    const turno = secuencia.abrir();
    const [{ data, hasMore, error }, clubResult] = await Promise.all([
      listNotifications({
        limit: AVISOS_POR_PAGINA,
        tipos: tiposDeCategoria(filtroEfectivo, CATEGORY),
        clubId: clubIdActivo || null,
      }),
      getMisClubesConPermiso(['pubChallenge', 'answerChallenge']),
      recargarConteos(),
    ]);
    // Cambiar de filtro con una carga en el aire: la vieja no pisa la nueva.
    if (!secuencia.vigente(turno)) return;
    if (error) {
      // No pisamos `items`: si ya había una lista cargada, se queda ahí
      // debajo del estado de error hasta el próximo reintento exitoso.
      setLoadError(error);
      return;
    }
    setLoadError(null);
    // Lo ya respondido llega sin botones y con su resultado, aunque se haya
    // respondido desde otra pantalla u otro dispositivo.
    const estados = await getEstadosDeOrigen(data || []);
    if (!secuencia.vigente(turno)) return;
    setItems(conResoluciones(data || [], estados));
    setHayMas(!!hasMore);
    setClubesAdmin(clubResult?.data ?? null);
  }, [filtroEfectivo, clubIdActivo, recargarConteos, secuencia]);

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]);

  const cargarMas = async () => {
    if (cargandoMas || !hayMas) return;
    const turno = secuencia.abrir();
    setCargandoMas(true);
    const { data, hasMore, error } = await listNotifications({
      limit: AVISOS_POR_PAGINA,
      tipos: tiposDeCategoria(filtroEfectivo, CATEGORY),
      clubId: clubIdActivo || null,
      cursor: cursorDeAvisos(items),
    });
    if (!secuencia.vigente(turno)) {
      setCargandoMas(false);
      return;
    }
    if (error) {
      setCargandoMas(false);
      setBanner({ type: 'error', title: 'No pudimos cargar más avisos', message: error.message || '' });
      return;
    }
    const estados = await getEstadosDeOrigen(data || []);
    setItems((prev) => sumarPaginaDeAvisos(prev, conResoluciones(data || [], estados)));
    setHayMas(!!hasMore);
    setCargandoMas(false);
  };

  const status = getInboxStatus({ loading, loadError });

  // Realtime: subscribirse a INSERTs/UPDATEs del usuario
  useEffect(() => {
    let unsubscribe = () => {};
    (async () => {
      const user = await getCurrentUser();
      if (!user?.id) return;
      unsubscribe = subscribeToNotifications(user.id, (notif) => {
        setItems((prev) => fusionarAvisoEnVivo(prev, notif));
        // Uno nuevo o uno borrado cambia lo que cuentan los chips.
        if (notif?._eventType === 'INSERT' || notif?._eventType === 'DELETE') recargarConteos();
      });
    })();
    return () => unsubscribe();
  }, [recargarConteos]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const handleRetry = async () => {
    setLoading(true);
    await load();
    setLoading(false);
  };

  const handlePress = async (n) => {
    // Guarda contra el doble tap: mientras se resuelve el destino de esta
    // notificación, un segundo tap sobre la misma tarjeta no dispara otra
    // navegación.
    if (navigatingIds.current.has(n.id)) return;
    navigatingIds.current.add(n.id);

    if (!n.read) {
      // Se ve leído al toque, pero si el servidor no lo guarda vuelve a
      // «sin leer» (C08). No se espera: abrir el destino no depende de esto.
      leerAlAbrir({ id: n.id, markAsRead, setItems });
    }
    // Desde una tab, los screens del root stack se alcanzan subiendo al padre.
    const root = navigation.getParent() || navigation;
    // Resolver el destino puede pedir el partido o el club a la red: con red
    // lenta el toque parecía muerto. La tarjeta se atenúa mientras tanto.
    setBusy(n.id, true);
    try {
      await navigateToNotification(n, {
        // A una pestaña (`Main`) se vuelve a la que ya está abajo con
        // `pop: true`; con `navigate` a secas React Navigation 7 apilaba otra
        // copia de las pestañas encima de los avisos (igual que App.js en
        // `handleNotificationTap`).
        navigate: (screen, params) => root.dispatch(
          CommonActions.navigate({ name: screen, params, pop: screen === 'Main' })
        ),
        onMissing: (copy) => setBanner({ type: 'info', title: copy.title, message: copy.message }),
        onUnresolved: (copy) => setBanner({ type: 'info', title: copy.title, message: copy.message }),
        getMatchById,
        getClubById,
      });
    } finally {
      navigatingIds.current.delete(n.id);
      setBusy(n.id, false);
    }
  };

  const handleDelete = async (id) => {
    if (!actionGuard.begin(id)) return;
    setBusy(id, true);
    const borrado = items.find((p) => p.id === id);
    const { error } = await runOptimistic({
      apply: (list) => withoutId(list, id),
      revert: (list) => deshacerBorrado(list, borrado ? [borrado] : []),
      action: () => deleteNotification(id),
      setItems,
    });
    actionGuard.end(id);
    setBusy(id, false);
    if (error) {
      setBanner({ type: 'error', title: 'No pudimos eliminar el aviso', message: error.message || '' });
    }
  };

  // «Leer todo» y «Borrar todas» actúan sobre lo que se está mostrando: el
  // chip elegido y, si se entró desde un club, sólo ese club.
  const alcance = () => ({
    tipos: tiposDeCategoria(filtroEfectivo, CATEGORY),
    clubId: clubIdActivo || null,
  });
  const enLaVista = (n) =>
    (filtroEfectivo === 'todos' || CATEGORY[n.type] === filtroEfectivo)
    && (!clubIdActivo || avisoDelClub(n, clubIdActivo));

  const handleMarkAll = async () => {
    if (items.length === 0) return;
    if (!actionGuard.begin(MARK_ALL_ID)) return;
    setBusy(MARK_ALL_ID, true);
    const sinLeer = items.filter((p) => !p.read && enLaVista(p)).map((p) => p.id);
    const { error } = await runOptimistic({
      apply: (list) => list.map((n) => (enLaVista(n) ? withAllRead([n])[0] : n)),
      revert: (list) => deshacerLeidos(list, sinLeer),
      action: () => markAllAsRead(alcance()),
      setItems,
    });
    actionGuard.end(MARK_ALL_ID);
    setBusy(MARK_ALL_ID, false);
    if (error) {
      setBanner({ type: 'error', title: 'No pudimos marcar todo como leído', message: error.message || '' });
    }
  };

  const handleClearAll = () => {
    if (items.length === 0) return;
    // `window.confirm` no abre nada en web —devuelve false al instante— así
    // que borrar todo no hacía absolutamente nada, sin decir por qué.
    const filtrada = filtroEfectivo !== 'todos';
    confirmar(
      filtrada ? 'Borrar los avisos de esta vista' : 'Borrar todos los avisos',
      filtrada
        ? 'Se borran solo los de este filtro. Esta acción no se puede deshacer.'
        : 'Esta acción no se puede deshacer.',
      borrarTodas,
      { confirmar: 'Borrar todo' },
    );
  };

  const borrarTodas = async () => {
    if (!actionGuard.begin(CLEAR_ALL_ID)) return;
    setBusy(CLEAR_ALL_ID, true);
    const borrados = items.filter(enLaVista);
    const { error } = await runOptimistic({
      apply: (list) => list.filter((n) => !enLaVista(n)),
      revert: (list) => deshacerBorrado(list, borrados),
      action: () => deleteAllNotifications(alcance()),
      setItems,
    });
    actionGuard.end(CLEAR_ALL_ID);
    setBusy(CLEAR_ALL_ID, false);
    if (error) {
      setBanner({ type: 'error', title: 'No pudimos borrar los avisos', message: error.message || '' });
    }
  };

  const respond = async (n, accept) => {
    const id = n.id;
    // A diferencia de eliminar/marcar todo, aceptar o rechazar tiene
    // consecuencias reales (une a un club, confirma una amistad...), así que
    // no lo aplicamos de forma optimista: se muestra ocupado y solo se
    // actualiza la tarjeta cuando el servidor confirmó qué pasó.
    if (!actionGuard.begin(id)) return;
    setBusy(id, true);

    const data = n.data || {};
    let error = null;
    let threadKey = null;
    if (n.type === 'club_challenge') {
      ({ error, threadKey } = await respondChallenge(data.challengeId, accept));
    } else if (n.type === 'club_request' || n.type === 'club_invite') {
      ({ error } = await respondToRequest(data.requestId, accept));
    } else if (n.type === 'friend_request') {
      ({ error } = accept
        ? await acceptFriendRequest(data.friendshipId)
        : await rejectFriendRequest(data.friendshipId));
    }

    actionGuard.end(id);
    setBusy(id, false);

    if (error) {
      // «Ninguna fila» (PGRST116) es que ya no estaba pendiente: se respondió
      // antes, desde otra pantalla u otro dispositivo. No es un fallo que
      // haya que mostrar en inglés: se averigua cómo terminó y se dice eso.
      // Los servicios ya lo traducen a `ya_respondida` / `ya_respondido`.
      if (['PGRST116', 'ya_respondida', 'ya_respondido'].includes(error.code)) {
        const [cerrada] = conResoluciones([n], await getEstadosDeOrigen([n]));
        if (cerrada?._actionsResolved) {
          setItems((prev) => withActionsResolved(prev, id, cerrada._resolucion));
          markAsRead(id);
          return;
        }
      }
      setBanner({ type: 'error', title: 'No pudimos procesar tu respuesta', message: error.message || '' });
      return;
    }
    setItems((prev) => withActionsResolved(prev, id, accept ? 'aceptada' : 'rechazada'));
    markAsRead(id);

    // Aceptar un desafío desde el aviso abre el chat de negociación: es
    // donde hay que actuar a continuación, y dejar al usuario mirando la
    // bandeja de avisos lo obligaría a buscarlo por su cuenta.
    if (threadKey) {
      navigation.navigate('ChatThread', { threadKey, challengeId: data.challengeId });
    }
  };

  const chips = useMemo(() => {
    const base = clubIdActivo ? items.filter((n) => avisoDelClub(n, clubIdActivo)) : items;
    return FILTERS.map((f) => ({
      ...f,
      // El conteo del servidor; si no se pudo, lo cargado (mejor que nada).
      count:
        conteos?.[f.key] ??
        (f.key === 'todos' ? base.length : base.filter((n) => CATEGORY[n.type] === f.key).length),
    }));
  }, [items, clubIdActivo, conteos]);

  const sections = useMemo(() => {
    const visible = items
      .filter((n) => filtroEfectivo === 'todos' || CATEGORY[n.type] === filtroEfectivo)
      .filter((n) => !clubIdActivo || avisoDelClub(n, clubIdActivo));
    const buckets = new Map();
    visible.forEach((n) => {
      const g = groupFor(n.created_at);
      buckets.set(g, [...(buckets.get(g) || []), n]);
    });
    return GROUP_ORDER.filter((g) => buckets.get(g)?.length).map((title) => ({
      title,
      data: buckets.get(title).map((n) => ({
        ...n,
        timeLabel: formatNotifTime(n.created_at),
        actions: n._actionsResolved ? null : actionsFor(n, clubesAdmin),
        resolucion: textoResolucion(n),
      })),
    }));
  }, [items, filtroEfectivo, clubesAdmin, clubIdActivo]);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
        <LinearGradient
          colors={C.headerGradient}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          className="px-5 pb-4 pt-3"
        >
          <View className="mt-2 flex-row items-end justify-between">
            <View className="flex-row items-center gap-3">
              <Pressable
                onPress={() => navigation.goBack()}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Salir de Avisos"
                className="h-[34px] w-[34px] items-center justify-center rounded-xl border border-white/12 bg-black/45 active:opacity-70"
              >
                <ArrowLeft size={16} color={C.textPrimary} strokeWidth={2.2} />
              </Pressable>
              <View>
                <Text className="text-[11px] font-bold uppercase tracking-[0.22em] text-verde/75">Centro de actividad</Text>
                <Text className="mt-1 text-[30px] font-extrabold tracking-tight text-white">Avisos</Text>
              </View>
            </View>
            <View className="flex-row gap-2">
              <Pressable
                onPress={handleMarkAll}
                disabled={items.length === 0 || busyIds.has(MARK_ALL_ID)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Marcar todo como leído"
                className="h-[34px] flex-row items-center gap-1.5 rounded-xl border border-white/12 bg-black/45 px-3 active:opacity-70"
                style={items.length === 0 || busyIds.has(MARK_ALL_ID) ? { opacity: 0.3 } : null}
              >
                {busyIds.has(MARK_ALL_ID) ? (
                  <ActivityIndicator size="small" color={C.green} />
                ) : (
                  <Check size={14} color={C.green} strokeWidth={2.6} />
                )}
                {/* En un celular no caben los dos: el de borrar quedaba fuera
                    de la pantalla. */}
                {anchoPantalla >= 430 ? (
                  <Text className="text-[10.5px] font-bold tracking-[0.14em] text-white/85">LEER TODO</Text>
                ) : null}
              </Pressable>
              <Pressable
                onPress={handleClearAll}
                disabled={items.length === 0 || busyIds.has(CLEAR_ALL_ID)}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Borrar los avisos"
                className="h-[34px] w-[34px] items-center justify-center rounded-xl border border-rojo/28 bg-rojo/10 active:opacity-70"
                style={items.length === 0 || busyIds.has(CLEAR_ALL_ID) ? { opacity: 0.3 } : null}
              >
                {busyIds.has(CLEAR_ALL_ID) ? (
                  <ActivityIndicator size="small" color={C.red} />
                ) : (
                  <Trash2 size={15} color={C.red} strokeWidth={1.9} />
                )}
              </Pressable>
            </View>
          </View>

          {clubIdActivo ? null : (
            <View className="mt-4">
              <FilterChips chips={chips} active={filter} onChange={setFilter} />
            </View>
          )}
        </LinearGradient>

        {banner && (
          <View style={{ paddingHorizontal: 18, paddingTop: 10 }}>
            <Banner type={banner.type} title={banner.title} message={banner.message} onClose={() => setBanner(null)} />
          </View>
        )}

        {status === 'loading' ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={C.green} />
          </View>
        ) : status === 'error' ? (
          <View className="flex-1 items-center justify-center gap-3 px-8">
            <View className="h-[46px] w-[46px] items-center justify-center rounded-2xl border border-rojo/30 bg-rojo/8">
              <ServerCrash size={21} color={C.red} strokeWidth={1.9} />
            </View>
            <Text className="text-[16px] font-bold text-white">No pudimos cargar tus avisos</Text>
            <Text className="text-center text-[13.5px] leading-5 text-white/45">
              {textoDeFalloDeCarga(loadError, 'El servidor no respondió. Revisa tu conexión e intenta de nuevo.')}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={handleRetry}
              className="mt-1 h-11 items-center justify-center rounded-[13px] bg-verde px-6 active:opacity-80"
            >
              <Text className="text-[14px] font-bold text-verde-ink">Reintentar</Text>
            </Pressable>
          </View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(item) => item.id}
            style={{ backgroundColor: C.bg }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 16, paddingBottom: 120 }}
            stickySectionHeadersEnabled={false}
            showsVerticalScrollIndicator={false}
            ItemSeparatorComponent={() => <View style={{ height: 9 }} />}
            SectionSeparatorComponent={() => <View style={{ height: 9 }} />}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.green} colors={[C.green]} />
            }
            renderSectionHeader={({ section }) => (
              <View className="mb-1 mt-2 flex-row items-center gap-2.5">
                <Text className="text-[11px] font-bold uppercase tracking-[0.22em] text-white/40">{section.title}</Text>
                <View className="h-px flex-1 bg-white/8" />
              </View>
            )}
            renderItem={({ item }) => (
              <NotificationCard
                notification={item}
                busy={busyIds.has(item.id)}
                onPress={handlePress}
                onDelete={handleDelete}
                onPrimary={(n) => respond(n, true)}
                onSecondary={(n) => respond(n, false)}
              />
            )}
            ListFooterComponent={
              hayMas && items.length > 0 ? (
                <Pressable
                  onPress={cargarMas}
                  disabled={cargandoMas}
                  accessibilityRole="button"
                  className="mt-4 h-11 flex-row items-center justify-center gap-2 rounded-[13px] border border-white/12 bg-black/45 active:opacity-70"
                >
                  {cargandoMas ? <ActivityIndicator size="small" color={C.green} /> : null}
                  <Text className="text-[13px] font-bold text-white/85">Ver avisos anteriores</Text>
                </Pressable>
              ) : null
            }
            ListEmptyComponent={
              <View className="mt-10 items-center gap-3 rounded-[20px] border border-dashed border-verde/28 bg-verde/5 px-5 py-7">
                <View className="h-[46px] w-[46px] items-center justify-center rounded-2xl border border-verde/30 bg-verde/8">
                  <BellOff size={21} color={C.green} strokeWidth={1.9} />
                </View>
                <Text className="text-[16px] font-bold text-white">Todo al día</Text>
                <Text className="text-center text-[13.5px] leading-5 text-white/45">{filtroEfectivo === 'todos' ? 'No tienes avisos por ahora.' : 'No tienes avisos en este filtro.'}</Text>
              </View>
            }
          />
        )}
      </SafeAreaView>

      {dialogo}
    </View>
  );
}
