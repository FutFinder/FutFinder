import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  Modal,
  RefreshControl,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Clock,
  AlertCircle,
  UserX,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
  alfa,
} from '../theme/colors';
import Banner from '../components/Banner';
import useConfirmacion from '../components/useConfirmacion';
import SectionHeader from '../components/ds/SectionHeader';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import PlayerProfileTopBar from '../components/player/PlayerProfileTopBar';
import PlayerHeroCard from '../components/player/PlayerHeroCard';
import PlayerBioSection from '../components/player/PlayerBioSection';
import PlayerStatsCard from '../components/player/PlayerStatsCard';
import ParticipationCard from '../components/player/ParticipationCard';
import PlayerPhotoGallery from '../components/player/PlayerPhotoGallery';
import ReputationCard from '../components/player/ReputationCard';
import AccountStatusCard from '../components/player/AccountStatusCard';
import PlayerPublicActions from '../components/player/PlayerPublicActions';
import ReportPlayerSheet from '../components/player/ReportPlayerSheet';
import ProfileSkeleton from '../components/player/ProfileSkeleton';

import { useAuth } from '../contexts/AuthContext';
import {
  getMyProfile,
  getProfileById,
  getAttendanceHistoryFor,
  getAccountStatusFor,
  getConteoDeAsistencias,
  deriveStats,
} from '../services/profile';
import { getUserRatingSummary } from '../services/ratings';
import { getProfilePhotos, MAX_PHOTOS } from '../services/gallery';
import { getMyClubs, inviteToClub, getClubesDe
} from '../services/clubs';
import {
  getFriendshipWith,
  sendFriendRequest,
  acceptFriendRequest,
  rejectFriendRequest,
  cancelFriendRequest,
  removeFriend,
} from '../services/friends';
import { reportUser, countReportsAgainst, getMyPendingReportFor } from '../services/reports';
import { isBlockedByMe, blockUser, unblockUser } from '../services/blockedUsers';
import { isSupabaseConfigured } from '../services/supabase';
// `irAPestana`: mi propio perfil también se abre apilado (UserProfile con mi
// id) y ahí `navigate('ClubsTab')` no tenía a dónde ir.
import { compartirTexto } from '../utils/compartirTexto';
import { goBackOrPartidos, irAPestana } from '../utils/navigation';
import { useTrueScoreAjustes } from '../services/trueScore';
import { useClubsHome } from '../contexts/ClubsHomeContext';
import {
  playerBadges,
  clubDelPerfil,
  ratingDisplay,
  trustDisplay,
  attendanceDisplay,
  conteoDelPerfil,
  participacionEstado,
  metaParticipacion,
  metaJugador,
  inicialDe,
  perfilIncompleto,
} from '../utils/playerMeta';
import {
  usarPerfilDemo,
  getDemoProfile,
  getDemoHistory,
  getDemoRatingSummary,
} from '../services/playerDemo';
import { URL_PUBLICA } from '../utils/direccionPublica';

/** Participaciones visibles en la muestra. */
const MAX_PARTICIPACIONES = 3;
/** Cuántas filas de historial pedimos para calcular la tasa de asistencia. */
const HISTORIAL_LIMITE = 20;

/**
 * Perfil de jugador. Una sola pantalla para tres contextos, decididos por
 * datos reales y nunca por una bandera visual:
 *
 *   1. Perfil propio completo   → isOwnProfile && hay datos
 *   2. Perfil propio recién creado → isOwnProfile && sin datos (mismos
 *      componentes, alimentados con estados vacíos)
 *   3. Perfil público de otro   → !isOwnProfile
 *
 * `isOwnProfile` se resuelve comparando IDs de usuario, no nombres.
 *
 * QUÉ ES REAL: username, foto, portada, comuna, bio, posiciones, modalidad,
 * nivel, club, galería, valoraciones (tabla `ratings`), Trust Score,
 * participaciones (tabla `attendees`, lectura pública), sanción activa
 * (`profiles.estado`) y conteo de reportes recibidos.
 *
 * QUÉ NO EXISTE EN EL BACKEND y por eso se muestra honestamente:
 *  - MVPs: la columna existe pero nada la incrementa → 0 real.
 *  - Moderación y apelaciones: no hay panel de soporte, así que "Auditoría y
 *    soporte" es informativo y "Apelar" está deshabilitado (ver reports.js).
 *
 * FIXTURES DE DESARROLLO: services/playerDemo.js, solo con __DEV__ y su
 * interruptor en true. Nunca tocan la base de datos.
 */
export default function ProfileScreen({ navigation, route }) {
  const viewUserId = route?.params?.userId || null;
  const { isAuthenticated, user: authUser } = useAuth();
  const insets = useSafeAreaInsets();
  const tsFase1 = !!useTrueScoreAjustes().fase1;
  // El club activo, el mismo que el Inicio llama «Mi club».
  const { activeClubId } = useClubsHome();

  const [myId, setMyId] = useState(null);
  const [profile, setProfile] = useState(null);
  const [history, setHistory] = useState([]);
  const [photos, setPhotos] = useState([]);
  // Falló sólo esa parte: se dice, en vez de afirmar que está vacía.
  const [errorHistorial, setErrorHistorial] = useState(false);
  const [errorFotos, setErrorFotos] = useState(false);
  const [ratingSummary, setRatingSummary] = useState(null);
  const [accountStatus, setAccountStatus] = useState({ suspended: false, suspended_until: null });
  const [reportesRecibidos, setReportesRecibidos] = useState(0);
  const [conteoAsistencias, setConteoAsistencias] = useState(null);
  const [friendship, setFriendship] = useState(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [misClubs, setMisClubs] = useState([]);
  // Los clubes de la persona que se está MIRANDO. No son `misClubs`:
  // ésos son los míos, y en un perfil ajeno sirven para «Invitar a mi
  // club». `null` significa «no pudimos averiguarlo», que no es lo
  // mismo que `[]`, «no pertenece a ninguno».
  const [clubsDelPerfil, setClubsDelPerfil] = useState([]);
  const [yaReportado, setYaReportado] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  // De quién es el perfil que ya se cargó bien (ver `falloDeRed` en `load`).
  const perfilCargadoRef = useRef(null);
  const [banner, setBanner] = useState(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const { confirmar, dialogo } = useConfirmacion();

  const [reportOpen, setReportOpen] = useState(false);
  const [avatarViewer, setAvatarViewer] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(null);
  const [blockConfirm, setBlockConfirm] = useState(false);
  // Invitar a mi club desde el perfil: va directo a ESTE jugador. Si administro
  // más de un club, primero se elige cuál (`clubPicker`).
  const [clubPicker, setClubPicker] = useState(false);
  const [invitandoClub, setInvitandoClub] = useState(false);
  const [clubesInvitados, setClubesInvitados] = useState(() => new Set());

  // Contexto único: se compara por identificador, nunca por nombre.
  const isOwnProfile = !viewUserId || (myId !== null && viewUserId === myId);

  const showBanner = useCallback((type, title, message = '') => {
    setBanner({ type, title, message });
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      // La sesión sale del contexto global (ya resuelta por el guard antes de
      // que esta pantalla pudiera montarse), no de una nueva llamada de red:
      // así "sin sesión" nunca se confunde con un problema de conexión.
      if (!isAuthenticated && !viewUserId) {
        setMyId(null);
        setLoadError('sin-sesion');
        setLoading(false);
        return;
      }

      const uid = authUser?.id || null;
      setMyId(uid);

      const propio = !viewUserId || viewUserId === uid;
      const targetId = propio ? uid : viewUserId;

      if (!targetId) {
        setLoadError(propio ? 'sin-sesion' : 'no-disponible');
        setLoading(false);
        return;
      }

      const [pRes, h, ph, rs, acc, reportes, conteo] = await Promise.all([
        propio ? getMyProfile() : getProfileById(viewUserId),
        getAttendanceHistoryFor(targetId, HISTORIAL_LIMITE),
        getProfilePhotos(targetId),
        getUserRatingSummary(targetId),
        getAccountStatusFor(targetId),
        countReportsAgainst(targetId),
        // Los contadores de asistencia, contados en el servidor y no sobre
        // las últimas filas del historial (P01).
        getConteoDeAsistencias(targetId),
      ]);

      // El perfil propio sigue llegando pelado; el ajeno viaja como
      // { data, error } para poder separar «falló la carga» de «no está
      // disponible». Antes las dos salían como «este jugador no existe».
      const p = propio ? pRes : pRes?.data || null;
      const errorPerfil = propio ? null : pRes?.error || null;

      // Recargar al volver a la pestaña no puede cambiar un perfil ya a la
      // vista por la pantalla de error porque falló la red una vez.
      const falloDeRed = () => {
        if (perfilCargadoRef.current === targetId) {
          showBanner('error', 'No pudimos actualizar', 'Revisa tu conexión. Te mostramos lo último que cargamos.');
        } else {
          setLoadError('perfil');
        }
        setLoading(false);
      };

      if (errorPerfil) {
        falloDeRed();
        return;
      }

      if (!p) {
        if (propio) falloDeRed();
        else {
          setLoadError('no-disponible');
          setLoading(false);
        }
        return;
      }
      const mismoPerfil = perfilCargadoRef.current === targetId;
      perfilCargadoRef.current = targetId;

      // Fixtures de desarrollo: solo rellenan lo que está vacío y solo con el
      // interruptor activado. Los datos reales siempre ganan.
      const demo = usarPerfilDemo();
      setProfile(demo ? getDemoProfile(p) : p);
      // Con error se conserva lo que ya se veía de ESTE perfil.
      setErrorHistorial(h === null);
      if (h) setHistory(demo && h.length === 0 ? getDemoHistory() : h);
      else if (!mismoPerfil) setHistory([]);
      setErrorFotos(!!ph.error);
      if (!ph.error) setPhotos(ph.data || []);
      else if (!mismoPerfil) setPhotos([]);
      setRatingSummary(demo && (rs?.count ?? 0) === 0 ? getDemoRatingSummary() : rs);
      setAccountStatus(acc);
      setReportesRecibidos(reportes.data || 0);
      // Con el historial de ejemplo, el conteo real (0) contradiría a la lista.
      setConteoAsistencias(demo && h?.length === 0 ? null : conteoDelPerfil(conteo, propio));

      if (propio) {
        setFriendship(null);
        setYaReportado(false);
        setIsBlocked(false);
        const clubs = await getMyClubs();
        if (!clubs.error) setMisClubs(clubs.data || []);
        setClubsDelPerfil(clubs.error ? null : clubs.data || []);
      } else {
        const [f, clubs, suyos, reporteMio, bloqueado] = await Promise.all([
          getFriendshipWith(viewUserId),
          getMyClubs(),
          getClubesDe(viewUserId),
          getMyPendingReportFor(viewUserId),
          isBlockedByMe(viewUserId),
        ]);
        setFriendship(f);
        setMisClubs(clubs.data || []);
        setClubsDelPerfil(suyos.error ? null : suyos.data || []);
        setYaReportado(Boolean(reporteMio.data));
        setIsBlocked(bloqueado);
      }
    } catch (e) {
      console.error('[FutFinder] ProfileScreen load:', e?.message || e);
      if (!perfilCargadoRef.current) setLoadError('perfil');
    } finally {
      setLoading(false);
    }
  }, [viewUserId]);

  useEffect(() => {
    const unsub = navigation.addListener('focus', load);
    load();
    return unsub;
  }, [navigation, load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // ── Derivados ──
  const stats = useMemo(
    () => deriveStats(profile, history, conteoAsistencias),
    [profile, history, conteoAsistencias]
  );
  const rating = useMemo(() => ratingDisplay(ratingSummary), [ratingSummary]);
  // Con TrueScore el puntaje es real desde el primer día (evento «inicio»),
  // así que la tarjeta lo muestra en vez de esconderlo tras «N.A.».
  const trust = useMemo(() => trustDisplay(profile, { ts: tsFase1 }), [profile, tsFase1]);
  const attendance = useMemo(
    () => attendanceDisplay(history, conteoAsistencias),
    [history, conteoAsistencias]
  );
  const badges = useMemo(() => playerBadges(profile), [profile]);

  // «Ver todo» despliega aquí mismo el historial ya cargado (P03): antes
  // mandaba a Buscar partidos, que no es ningún historial.
  const [verTodasLasParticipaciones, setVerTodasLasParticipaciones] = useState(false);
  const conPartido = useMemo(() => history.filter((h) => h.match), [history]);
  const hayMasParticipaciones = conPartido.length > MAX_PARTICIPACIONES;
  const participaciones = useMemo(
    () => (verTodasLasParticipaciones ? conPartido : conPartido.slice(0, MAX_PARTICIPACIONES)),
    [conPartido, verTodasLasParticipaciones]
  );

  // ── Acciones propias ──
  const goEdit = () => navigation.navigate('EditProfile');
  const goSettings = () => navigation.navigate('Settings');
  const goTrustHistory = () => navigation.navigate('TrustScoreHistory');

  // Oculto en las búsquedas, el enlace sólo lo abre quien ya comparte algo
  // contigo; a los demás les dice «no disponible». Mejor saberlo antes.
  const esMenor = Number(profile?.edad) > 0 && Number(profile?.edad) < 18;
  const perfilOculto = isOwnProfile && profile?.privacy_visible_in_search === false;
  const handleShare = () => {
    if (!perfilOculto) return compartirPerfil();
    confirmar(
      'Tu perfil está oculto en las búsquedas',
      'Este enlace sólo lo podrán abrir tus amigos y quienes comparten un club o un partido contigo. '
        + 'Para que lo abra cualquiera, enciende «Visible en búsquedas» en Ajustes.',
      compartirPerfil,
      { confirmar: 'Compartir igual' }
    );
    return undefined;
  };

  const compartirPerfil = async () => {
    if (!profile) return;
    const como = await compartirTexto(
      `Mira el perfil de @${profile.username || 'jugador'} en FutFinder${
          profile.comuna ? ` · ${profile.comuna}` : ''
        }${profile.id ? `\n${URL_PUBLICA}/jugador/${profile.id}` : ''}`
    );
    if (como === 'copiado') {
      showBanner('success', 'Enlace copiado', 'Pégalo donde quieras compartirlo.');
    } else if (como === 'error') {
      showBanner('error', 'No se pudo compartir', 'Inténtalo de nuevo en unos segundos.');
    }
  };

  // ── Acciones sobre otro jugador ──
  const runFriendAction = async (fn, okTitle, okMsg, errTitle) => {
    if (friendBusy) return;
    setFriendBusy(true);
    const { data, error } = (await fn()) || {};
    setFriendBusy(false);
    if (error) {
      showBanner('error', errTitle, error.message || '');
      if (error.code === 'ya_respondida') load();
      return;
    }
    // Agregar a quien ya me había pedido amistad la acepta en el acto.
    const yaSonAmigos = okTitle === 'Solicitud enviada' && data?.status === 'accepted';
    if (yaSonAmigos) showBanner('success', 'Ya son amigos', `Tú y @${profile?.username || 'jugador'} quedaron como amigos.`);
    else if (okTitle) showBanner('success', okTitle, okMsg || '');
    load();
  };

  const handleAddFriend = () =>
    runFriendAction(
      () => sendFriendRequest(viewUserId),
      'Solicitud enviada',
      `@${profile?.username || 'jugador'} decidirá si te acepta.`,
      'No pude enviar la solicitud'
    );

  const handleAcceptFriend = () =>
    friendship &&
    runFriendAction(
      () => acceptFriendRequest(friendship.id),
      '¡Amistad confirmada!',
      'Ya puedes mandarle mensajes.',
      'No pude aceptar'
    );

  const handleRejectFriend = () =>
    friendship &&
    runFriendAction(() => rejectFriendRequest(friendship.id), null, null, 'No pude rechazar');

  const handleCancelRequest = () =>
    friendship &&
    runFriendAction(() => cancelFriendRequest(friendship.id), null, null, 'No pude cancelar');

  // Quitar a un amigo no se deshace con un toque (hay que volver a mandar la
  // solicitud y esperar que acepte): se confirma antes.
  const handleRemoveFriend = () =>
    confirmar(
      '¿Quitar de tus amigos?',
      `@${profile?.username || 'jugador'} dejará de estar en tu lista de amigos. Los dos conservan la conversación, pero no podrán escribirse.`,
      () => runFriendAction(() => removeFriend(viewUserId), null, null, 'No pude eliminar'),
      { confirmar: 'Quitar amigo' }
    );

  const handleConfirmBlock = async () => {
    setBlockConfirm(false);
    await runFriendAction(
      () => blockUser(viewUserId),
      'Usuario bloqueado',
      'Ya no podrá enviarte solicitudes ni mensajes directos.',
      'No pude bloquear'
    );
  };

  const handleUnblock = () =>
    runFriendAction(() => unblockUser(viewUserId), 'Usuario desbloqueado', null, 'No pude desbloquear');

  const handleSendMessage = () => {
    if (!viewUserId || !profile) return;
    const parent = navigation.getParent();
    (parent || navigation).navigate('ChatThread', {
      threadKey: `dm:${viewUserId}`,
      title: `@${profile.username || 'jugador'}`,
      subtitle: 'Mensaje directo',
    });
  };

  // Desde el perfil de un jugador la invitación le llega a él y a nadie más:
  // mandarlo al buscador con todos los jugadores obligaba a encontrarlo de
  // nuevo en una lista enorme. El buscador sigue en el club, para cuando no
  // se sabe a quién invitar.
  const clubesQueAdministro = misClubs.filter((c) => c.miRol === 'admin' && c.club?.id);

  const invitarAClub = async (club) => {
    if (invitandoClub || !viewUserId) return;
    setInvitandoClub(true);
    const { error } = await inviteToClub(club.id, viewUserId);
    setInvitandoClub(false);
    if (error) {
      showBanner('error', 'No se pudo invitar', error.message || '');
      return;
    }
    setClubesInvitados((prev) => new Set(prev).add(club.id));
    showBanner(
      'success',
      'Invitación enviada',
      `A @${profile?.username || 'jugador'} le llegó un aviso de tu invitación a ${club.nombre}, y la verá también en su pestaña Clubes.`
    );
  };

  const handleInviteClub = () => {
    const pendientes = clubesQueAdministro.filter((c) => !clubesInvitados.has(c.club.id));
    if (pendientes.length === 0) return;
    if (clubesQueAdministro.length > 1) {
      setClubPicker(true);
      return;
    }
    invitarAClub(pendientes[0].club);
  };

  const handlePickClub = (club) => {
    setClubPicker(false);
    invitarAClub(club);
  };

  const handleSubmitReport = async ({ motivo, descripcion }) => {
    const { error } = await reportUser({ reportedId: viewUserId, motivo, descripcion });
    if (error) {
      showBanner('error', 'No se pudo enviar el reporte', error.message || '');
      return { error };
    }
    setReportOpen(false);
    setYaReportado(true);
    showBanner(
      'success',
      'Reporte enviado',
      'Lo revisaremos. No le avisamos a esa persona quién lo envió.'
    );
    return {};
  };

  // Sin sesión no hay nada que editar ni configurar (el guard global ya
  // debería haber sacado de acá a un usuario no autenticado, pero esto cubre
  // el instante entre un cierre de sesión y esa redirección).
  const canManageOwnProfile = isOwnProfile && isAuthenticated;

  // ── Estados de carga / error ──
  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <PlayerProfileTopBar
          isOwnProfile={isOwnProfile}
          showBack={route?.name === 'UserProfile'}
          title={isOwnProfile ? 'Mi perfil' : 'Perfil'}
          onBack={() => goBackOrPartidos(navigation)}
          onShare={() => {}}
          onEdit={canManageOwnProfile ? goEdit : undefined}
          onSettings={canManageOwnProfile ? goSettings : undefined}
        />
        <ProfileSkeleton />
      </SafeAreaView>
    );
  }

  if (loadError || !profile) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <PlayerProfileTopBar
          isOwnProfile={isOwnProfile}
          showBack={route?.name === 'UserProfile'}
          title={isOwnProfile ? 'Mi perfil' : 'Perfil'}
          onBack={() => goBackOrPartidos(navigation)}
          onShare={() => {}}
          onEdit={canManageOwnProfile ? goEdit : undefined}
          onSettings={canManageOwnProfile ? goSettings : undefined}
        />
        <View style={styles.errorWrap}>
          <EmptyStateCard
            icon={
              loadError === 'no-disponible' ? (
                <UserX color={C.loss} size={18} strokeWidth={2} />
              ) : (
                <AlertCircle color={C.loss} size={18} strokeWidth={2} />
              )
            }
            title={
              loadError === 'no-disponible'
                ? 'Este perfil no está disponible'
                : loadError === 'sin-sesion'
                  ? 'Inicia sesión para ver tu perfil'
                  : 'No pudimos cargar el perfil'
            }
            subtitle={
              loadError === 'no-disponible'
                ? 'Puede ser un perfil privado o una cuenta que ya no existe.'
                : loadError === 'sin-sesion'
                  ? 'Tu sesión no está activa. Inicia sesión para continuar.'
                  : 'Revisa tu conexión e inténtalo otra vez.'
            }
            actionLabel={
              loadError === 'no-disponible'
                ? 'Volver'
                : loadError === 'sin-sesion'
                  ? 'Iniciar sesión'
                  : 'Reintentar'
            }
            onAction={
              loadError === 'no-disponible'
                ? () => navigation.goBack()
                : loadError === 'sin-sesion'
                  ? () => (navigation.getParent() || navigation).reset({
                      index: 0,
                      routes: [{ name: 'Login' }],
                    })
                  : () => {
                      setLoading(true);
                      load();
                    }
            }
          />
        </View>
      </SafeAreaView>
    );
  }

  // La ficha "Club" muestra mi club sea cual sea mi rol; invitar exige ser admin.
  // El club que muestra la ficha. Antes era `isOwnProfile ? ... : null`,
  // así que en un perfil ajeno la tarjeta decía «Sin club» sin haberlo
  // consultado nunca — una afirmación falsa sobre otra persona. Ahora sale
  // de los clubes de quien se mira, propio o ajeno.
  //
  // `clubsDelPerfil === null` es el fallo de carga: ahí no se afirma ni que
  // tiene club ni que no tiene, y la ficha lo muestra vacío sin el texto.
  // En el perfil propio, el club activo: el mismo que el Inicio llama «Mi
  // club». Antes salía el primero de la lista y no calzaba.
  const clubActual = clubDelPerfil(clubsDelPerfil, isOwnProfile ? activeClubId : null);
  const clubDesconocido = clubsDelPerfil === null;
  const puedeInvitarAClub = !isOwnProfile && clubesQueAdministro.length > 0;
  const invitacionClubEnviada =
    puedeInvitarAClub && clubesQueAdministro.every((c) => clubesInvitados.has(c.club.id));
  // El estado "perfil nuevo" sale de los datos reales, no de una bandera visual.
  const perfilVacio = !errorHistorial && !errorFotos && perfilIncompleto({ profile, history, photos });

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <PlayerProfileTopBar
        isOwnProfile={isOwnProfile}
        // La pestaña Perfil es raíz; `UserProfile` siempre se abre encima de
        // otra pantalla, también cuando el perfil es el propio.
        showBack={route?.name === 'UserProfile'}
        title={isOwnProfile ? 'Mi perfil' : `@${profile.username || 'jugador'}`}
        onBack={() => goBackOrPartidos(navigation)}
        // Un perfil de menor nunca es público: no se ofrece compartirlo.
        onShare={isOwnProfile && esMenor ? undefined : handleShare}
        onEdit={goEdit}
        onSettings={goSettings}
        onReport={() => setReportOpen(true)}
      />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: 110 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={C.green}
            colors={[C.green]}
          />
        }
      >
        {banner && (
          <View style={styles.bannerWrap}>
            <Banner {...banner} onClose={() => setBanner(null)} />
          </View>
        )}

        <PlayerHeroCard
          profile={profile}
          badges={badges}
          metaLabel={metaJugador(profile, stats?.total_historial ?? 0)}
          clubNombre={clubActual}
          clubDesconocido={clubDesconocido}
          rating={rating}
          inicial={inicialDe(profile)}
          perfilVacio={perfilVacio}
          onPressAvatar={profile.foto_url ? () => setAvatarViewer(true) : undefined}
          onPressBanner={isOwnProfile ? goEdit : undefined}
          onPressClub={isOwnProfile && clubActual ? () => irAPestana(navigation, 'ClubsTab') : undefined}
          // El historial que abre es siempre el MÍO (no recibe a quién):
          // en un perfil ajeno mostraba mis puntos como si fueran del otro.
          onPressRating={isOwnProfile && rating.hasRatings ? goTrustHistory : undefined}
        />

        {/* Acciones sobre otro jugador (amistad, contactar, invitar, reportar) */}
        {!isOwnProfile && (
          <View style={styles.publicActions}>
            <PlayerPublicActions
              friendship={friendship}
              myId={myId}
              busy={friendBusy}
              puedeInvitarAClub={puedeInvitarAClub}
              invitandoAClub={invitandoClub}
              invitacionClubEnviada={invitacionClubEnviada}
              yaReportado={yaReportado}
              isBlocked={isBlocked}
              onAdd={handleAddFriend}
              onAccept={handleAcceptFriend}
              onReject={handleRejectFriend}
              onCancel={handleCancelRequest}
              onRemove={handleRemoveFriend}
              onMessage={handleSendMessage}
              onInviteClub={handleInviteClub}
              onReport={() => setReportOpen(true)}
              onBlock={() => setBlockConfirm(true)}
              onUnblock={handleUnblock}
            />
          </View>
        )}

        {/* ── Sobre mí ── */}
        {(profile.bio?.trim() || isOwnProfile) && (
          <>
            <SectionHeader
              title="Sobre mí"
              actionLabel={isOwnProfile && profile.bio?.trim() ? 'Editar' : null}
              onAction={isOwnProfile && profile.bio?.trim() ? goEdit : null}
            />
            <PlayerBioSection bio={profile.bio} isOwnProfile={isOwnProfile} onEdit={goEdit} />
          </>
        )}

        {/* ── Rendimiento ── */}
        <SectionHeader title="Rendimiento" />
        <PlayerStatsCard stats={stats} attendance={attendance} />

        {/* ── Últimas participaciones ── */}
        <SectionHeader
          title="Últimas participaciones"
          actionLabel={
            hayMasParticipaciones ? (verTodasLasParticipaciones ? 'Ver menos' : 'Ver todo') : null
          }
          onAction={
            hayMasParticipaciones ? () => setVerTodasLasParticipaciones((v) => !v) : null
          }
        />
        {participaciones.length === 0 && errorHistorial ? (
          <EmptyStateCard
            icon={<Clock color={C.textSecondary} size={18} strokeWidth={1.9} />}
            title="No pudimos cargar las participaciones"
            subtitle="Revisa tu conexión e inténtalo de nuevo."
            actionLabel="Reintentar"
            onAction={onRefresh}
            variant="solid"
          />
        ) : participaciones.length === 0 ? (
          <EmptyStateCard
            icon={<Clock color={C.textSecondary} size={18} strokeWidth={1.9} />}
            title={isOwnProfile ? 'Aún no te has inscrito a partidos' : 'Sin participaciones'}
            subtitle={
              isOwnProfile
                ? 'Cuando lo hagas, aparecerán aquí'
                : 'Este jugador todavía no ha jugado partidos'
            }
            actionLabel={isOwnProfile ? 'Buscar partidos' : null}
            onAction={isOwnProfile ? () => irAPestana(navigation, 'SearchTab') : null}
            variant="solid"
          />
        ) : (
          <View style={styles.participaciones}>
            {participaciones.map((p) => (
              <ParticipationCard
                key={p.id}
                titulo={p.match.titulo || 'Partido'}
                meta={metaParticipacion(p)}
                estado={participacionEstado(p)}
                esMvp={false}
                onPress={() =>
                  p.id.startsWith?.('demo-')
                    ? showBanner(
                        'info',
                        'Partido de ejemplo',
                        'Es una maqueta de desarrollo, no existe en la base de datos.'
                      )
                    : navigation.navigate('MatchDetail', { matchId: p.match.id })
                }
              />
            ))}
          </View>
        )}

        {/* ── Galería ── */}
        <SectionHeader
          title={isOwnProfile ? 'Mi galería' : 'Galería'}
          actionLabel={photos.length > 0 ? 'Ver todas' : null}
          onAction={photos.length > 0 ? () => setGalleryIndex(0) : null}
        />
        <PlayerPhotoGallery
          photos={photos}
          conError={errorFotos}
          onReintentar={onRefresh}
          isOwnProfile={isOwnProfile}
          llena={photos.length >= MAX_PHOTOS}
          onAdd={() => navigation.navigate('EditProfile', { seccion: 'galeria' })}
          onOpenPhoto={(idx) => setGalleryIndex(idx)}
        />

        {/* ── Reputación ── */}
        <SectionHeader
          title="Reputación"
          actionLabel={isOwnProfile ? 'Ver historial' : null}
          onAction={isOwnProfile ? goTrustHistory : null}
        />
        <ReputationCard rating={rating} trust={trust} fairplay={profile?.fairplay_score ?? null} />

        {/* ── Estado de la cuenta ── */}
        <SectionHeader title="Estado de la cuenta" />
        <AccountStatusCard
          suspended={accountStatus.suspended}
          suspendedUntil={accountStatus.suspended_until}
          desconocido={!!accountStatus.desconocido}
          stats={stats}
          reportesRecibidos={reportesRecibidos}
          isOwnProfile={isOwnProfile}
        />

        {/* ── Auditoría: solo el dueño de la cuenta ──
            Editar perfil ya vive en cada campo editable de la propia ficha
            (avatar, banner, bio, galería…) y cerrar sesión en Ajustes — la
            fila y el botón de acá abajo eran una segunda puerta a lo mismo. */}

        {!isSupabaseConfigured && (
          <Text style={styles.demoNote}>
            Modo demo · configura Supabase para ver datos reales
          </Text>
        )}
      </ScrollView>

      {/* Hoja de reporte */}
      <ReportPlayerSheet
        visible={reportOpen && !isOwnProfile}
        username={profile.username || 'jugador'}
        onClose={() => setReportOpen(false)}
        onSubmit={handleSubmitReport}
      />

      {/* Elegir a cuál de mis clubes invitarlo (solo si administro más de uno) */}
      <Modal
        visible={clubPicker}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setClubPicker(false)}
      >
        <Pressable style={styles.dialogBackdrop} onPress={() => setClubPicker(false)}>
          <Pressable style={styles.dialog} onPress={() => {}}>
            <Text style={styles.dialogTitle}>¿A qué club invitas a @{profile.username || 'jugador'}?</Text>
            <Text style={styles.dialogText}>Le llega la invitación y decide si acepta.</Text>
            {clubesQueAdministro.map(({ club }) => {
              const enviada = clubesInvitados.has(club.id);
              return (
                <Pressable
                  key={club.id}
                  onPress={() => handlePickClub(club)}
                  disabled={enviada}
                  accessibilityRole="button"
                  accessibilityLabel={enviada ? `Ya invitaste a ${club.nombre}` : `Invitar a ${club.nombre}`}
                  style={({ pressed }) => [
                    styles.dialogOption,
                    enviada && styles.dialogOptionDone,
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <Text
                    style={[styles.dialogOptionText, enviada && styles.dialogOptionTextDone]}
                    numberOfLines={1}
                  >
                    {enviada ? `${club.nombre} · invitación enviada` : club.nombre}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setClubPicker(false)}
              accessibilityRole="button"
              accessibilityLabel="Cancelar"
              style={({ pressed }) => [styles.dialogCancel, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.dialogCancelText}>Cancelar</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Confirmación de bloqueo */}
      <Modal
        visible={blockConfirm}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setBlockConfirm(false)}
      >
        <Pressable style={styles.dialogBackdrop} onPress={() => setBlockConfirm(false)}>
          <Pressable style={styles.dialog} onPress={() => {}}>
            <Text style={styles.dialogTitle}>¿Bloquear a @{profile.username || 'jugador'}?</Text>
            <Text style={styles.dialogText}>
              No podrá enviarte solicitudes de amistad ni mensajes directos. En los chats de clubes y
              partidos que compartan seguirás viendo lo que escriba. Puedes desbloquearlo cuando quieras.
            </Text>
            <Pressable
              onPress={handleConfirmBlock}
              accessibilityRole="button"
              accessibilityLabel="Confirmar bloqueo"
              style={({ pressed }) => [styles.dialogDanger, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.dialogDangerText}>Bloquear</Text>
            </Pressable>
            <Pressable
              onPress={() => setBlockConfirm(false)}
              accessibilityRole="button"
              accessibilityLabel="Cancelar"
              style={({ pressed }) => [styles.dialogCancel, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.dialogCancelText}>Cancelar</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Visor del avatar */}
      <Modal
        visible={avatarViewer}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setAvatarViewer(false)}
      >
        <Pressable accessibilityRole="button" style={styles.viewer} onPress={() => setAvatarViewer(false)}>
          {profile.foto_url && (
            <Image source={{ uri: profile.foto_url }} style={styles.viewerImg} resizeMode="contain" />
          )}
          <Text style={styles.viewerHint}>Toca para cerrar</Text>
        </Pressable>
      </Modal>

      {/* Visor de la galería con navegación */}
      <Modal
        visible={galleryIndex !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setGalleryIndex(null)}
      >
        <View style={styles.viewer}>
          <Pressable
            onPress={() => setGalleryIndex(null)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Cerrar la galería"
            style={styles.viewerClose}
          >
            <X color={C.textPrimary} size={22} strokeWidth={2.2} />
          </Pressable>

          {galleryIndex !== null && photos[galleryIndex] && (
            <Image
              source={{ uri: photos[galleryIndex].photo_url }}
              style={styles.viewerImg}
              resizeMode="contain"
              accessibilityLabel={`Foto ${galleryIndex + 1} de ${photos.length}`}
            />
          )}

          <View style={styles.viewerNav}>
            <Pressable
              onPress={() => setGalleryIndex((i) => Math.max(0, (i ?? 0) - 1))}
              disabled={galleryIndex === 0}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Foto anterior"
              style={({ pressed }) => [
                styles.viewerNavBtn,
                galleryIndex === 0 && styles.viewerNavOff,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronLeft color={C.textPrimary} size={22} strokeWidth={2.2} />
            </Pressable>
            <Text style={styles.viewerCounter}>
              {(galleryIndex ?? 0) + 1} / {photos.length}
            </Text>
            <Pressable
              onPress={() => setGalleryIndex((i) => Math.min(photos.length - 1, (i ?? 0) + 1))}
              disabled={galleryIndex === photos.length - 1}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Foto siguiente"
              style={({ pressed }) => [
                styles.viewerNavBtn,
                galleryIndex === photos.length - 1 && styles.viewerNavOff,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronRight color={C.textPrimary} size={22} strokeWidth={2.2} />
            </Pressable>
          </View>
        </View>
      </Modal>
      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: {},
  bannerWrap: { paddingHorizontal: S.screenPadding, paddingBottom: 12 },
  errorWrap: { paddingTop: 8 },

  publicActions: { marginTop: 14 },
  participaciones: { paddingHorizontal: S.screenPadding, gap: 8 },

  demoNote: {
    color: C.textMuted,
    fontSize: 11.5,
    textAlign: 'center',
    marginTop: 16,
    paddingHorizontal: S.screenPadding,
  },

  // Diálogo de confirmación
  dialogBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  dialog: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: C.surface,
    borderRadius: R.cardSm,
    borderWidth: 1,
    borderColor: C.border,
    padding: 18,
  },
  dialogTitle: { color: C.textPrimary, fontSize: 17, fontFamily: F.extraBold },
  dialogText: {
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  dialogDanger: {
    minHeight: 48,
    marginTop: 16,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: alfa(C.red, 0.35),
    backgroundColor: alfa(C.red, 0.10),
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogDangerText: { color: C.loss, fontSize: 14.5, fontFamily: F.bold },
  dialogOption: {
    minHeight: 48,
    marginTop: 10,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: alfa(C.green, 0.35),
    backgroundColor: alfa(C.green, 0.10),
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  dialogOptionDone: { borderColor: C.borderSoft, backgroundColor: C.chip },
  dialogOptionText: { color: C.green, fontSize: 14.5, fontFamily: F.bold },
  dialogOptionTextDone: { color: C.textMuted },
  dialogCancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  dialogCancelText: { color: C.textSecondary, fontSize: 14, fontFamily: F.semiBold },

  // Visores de imagen
  viewer: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  viewerImg: { width: '100%', flex: 1, borderRadius: R.cardSm },
  viewerHint: { color: C.textSecondary, fontSize: 12.5 },
  viewerClose: { position: 'absolute', top: 44, right: 20, zIndex: 2, padding: 6 },
  viewerNav: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  viewerNavBtn: {
    width: 44,
    height: 44,
    borderRadius: R.iconBtn,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerNavOff: { opacity: 0.3 },
  viewerCounter: { color: C.textPrimary, fontSize: 13, fontFamily: F.bold, minWidth: 56, textAlign: 'center' },
});
