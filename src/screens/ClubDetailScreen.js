import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  ArrowLeft,
  UserPlus,
  Swords,
  Zap,
  Rows3,
  Users,
  ShieldCheck,
  ChevronRight,
  Trophy,
  Search,
  Wallet,
  Crown,
} from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import ClubHeader from '../components/club/ClubHeader';
import ReportPlayerSheet from '../components/player/ReportPlayerSheet';
import useConfirmacion from '../components/useConfirmacion';
import { compartirTexto } from '../utils/compartirTexto';
import { goBackOrPartidos } from '../utils/navigation';
import { reportarContenido } from '../services/reports';
import RivalClubCard, { ANCHO_TARJETA_RIVAL } from '../components/club/RivalClubCard';
import ClubPhotoGallery from '../components/club/ClubPhotoGallery';
import AccesoEstadisticas from '../components/club/AccesoEstadisticas';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { getCurrentUser } from '../services/auth';
import { getSancionVigente } from '../services/clubSanctions';
import { getCobrosClub } from '../services/nominaFinal';
import { textoDeSancion } from '../utils/cancelacionEncuentro';
import {
  getClubById,
  listMembers,
  getMyClubs,
  getMyRequestTo,
  requestToJoin,
  respondToRequest,
  cancelRequest,
  listRivalCandidates,
  listPendingRequests,
  MAX_CLUBES_POR_JUGADOR,
} from '../services/clubs';
import { getClubUnreadCount } from '../services/messages';
import { getClubPhotos } from '../services/clubGallery';
import { desafioAbiertoCon, desafiosAbiertosDe } from '../services/clubChallenges';
import { getMisPermisosEnClub, getMisClubesConPermiso } from '../services/clubPermissions';
import {
  getClubMatchHistory,
  getClubEstadisticas,
  ESTADISTICAS_VACIAS,
} from '../services/clubMatches';
import { RESULTADO, resumenEstadisticas } from '../utils/historialClub';
import { distanciaEntreClubesKm } from '../utils/clubMeta';
import { seccionDeRivales } from '../utils/clubsHomeSources';
import { limitesDelClub, esClubPremium } from '../utils/clubLimits';
import { clubLleno } from '../utils/clubAvisos';
import { subtituloPremium, integrantesActivos, TEXTO_EN_PAUSA } from '../utils/premiumClub';
import { URL_PUBLICA } from '../utils/direccionPublica';
import { mensajeCompartirClub } from '../utils/clubAvisos';

/** Máximo de rivales en el carrusel. */
const MAX_RIVALES = 10;
/** Partidos visibles en la muestra del historial. */
const MAX_HISTORIAL = 3;

/**
 * Ficha del club.
 *
 * REDISEÑO DE CLUBES (2026-11-26). Se reordenó la pantalla según el diseño de
 * Claude Design sin quitar ni agregar funciones: cabecera con la foto del
 * club (`ClubHeader`), descripción, la acción principal para quien no es del
 * club, próximo partido (en la portada), rivales cercanos, accesos del club
 * (desafíos abiertos y alineación), historial, fotos y administración.
 *
 * LA MISMA FICHA ES LA PORTADA DE LA PESTAÑA CLUBES. `ClubsScreen` monta
 * `FichaClub` con la prop `portada`, que cambia volver por «Mis clubes» y
 * agrega el calendario, la campana de avisos y el próximo partido. Así la
 * portada y la ficha no pueden divergir: son el mismo componente.
 *
 * TODO LO QUE MUESTRA ES REAL: club, integrantes, fotos, rivales (con la
 * distancia calculada desde la comuna), historial y estadísticas. El nivel
 * (migración 199) reemplaza al rating, que no existe en la base.
 *
 * COLOR: el tema del club es sólo un acento —aro del logo, filete del
 * banner, enlaces—. Las acciones principales son el verde de la app y el
 * resultado de los partidos conserva sus colores en los cuatro temas.
 */
export default function ClubDetailScreen({ navigation, route }) {
  const { clubId, initialBanner } = route.params || {};
  return <FichaClub key={clubId} clubId={clubId} navigation={navigation} initialBanner={initialBanner} />;
}

/**
 * @param {object} [portada]  Sólo desde la pestaña Clubes:
 *   { totalClubes, onMisClubes, onAvisos, avisosCount, proximoPartido (nodo),
 *     respuestasPorDecidir, paddingBottom }
 */
export function FichaClub({ clubId, navigation, initialBanner, portada }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [club, setClub] = useState(null);
  const [members, setMembers] = useState([]);
  const [me, setMe] = useState(null);
  const [myClubs, setMyClubs] = useState([]);
  // Clubes donde puedo publicar desafíos: admin o con `pubChallenge` delegado
  // (migración 119), como pide `ClubChallengeScreen` y el servidor.
  const [clubesQueDesafian, setClubesQueDesafian] = useState([]);
  const [myRequest, setMyRequest] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [rivals, setRivals] = useState([]);
  // «Rivales cercanos» sólo si de verdad lo están (60 km); si no, otro título.
  const seccionRivales = seccionDeRivales(rivals);
  // Desafíos míos sin cerrar: con el club que miro, y a quién ya desafió éste.
  const [desafioAbierto, setDesafioAbierto] = useState(null);
  const [desafiosPorRival, setDesafiosPorRival] = useState({});
  const [historial, setHistorial] = useState([]);
  const [historialError, setHistorialError] = useState(null);
  const [estadisticas, setEstadisticas] = useState(ESTADISTICAS_VACIAS);
  const [misPermisos, setMisPermisos] = useState(null);
  const [chatSinLeer, setChatSinLeer] = useState(false);
  const [solicitudesPendientes, setSolicitudesPendientes] = useState(0);
  const [banner, setBanner] = useState(initialBanner || null);
  const [sancion, setSancion] = useState(null);
  const [tengoCobros, setTengoCobros] = useState(false);
  const [working, setWorking] = useState(false);
  // El mismo botón alterna «Solicitar unirme» / «Cancelar solicitud»: con
  // sólo el estado, un doble toque mandaba la solicitud y la cancelaba.
  const workingRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();
  // Club que no existe, sin acceso o sin red: antes `!club` dejaba el
  // spinner girando para siempre (auditoría 2026-12-20).
  const [clubError, setClubError] = useState(null);
  const [reportOpen, setReportOpen] = useState(false);

  // Un club que todavía no cargó —o uno anterior a la migración 53— resuelve
  // a verde, así la pantalla nunca se queda sin color.
  const tema = temaDeClub(club);

  const soyMiembro = members.some((m) => m.user_id === me);
  // 213: estoy en pausa porque el club dejó de pagar Premium.
  const estoyEnPausa = members.some((m) => m.user_id === me && m.congelado);
  const soyAdmin = members.some((m) => m.user_id === me && m.rol === 'admin');
  // 218: registrar partidos fuera de la app es de administradores y capitanes.
  const soyAdminOCapitan = members.some((m) => m.user_id === me && ['admin', 'capitan'].includes(m.rol));
  // Editar el club es delegable (migración 119): un capitán o jugador con
  // el permiso concedido también ve el lápiz del encabezado.
  const puedeEditarClub = soyAdmin || !!misPermisos?.editClub;
  // Publicar/crear desafíos también es delegable (permiso `pubChallenge`).
  const puedePublicarDesafios = soyAdmin || !!misPermisos?.pubChallenge;
  const tengoMaxClubs = myClubs.length >= MAX_CLUBES_POR_JUGADOR;
  const lleno = clubLleno(club, integrantesActivos(members).length);
  // Puedo desafiar a este club si soy admin de OTRO club distinto.
  // Con uno ya abierto se ofrece verlo, salvo que otro club mío pueda retarlo.
  const enDesafio = [desafioAbierto?.club_retador_id, desafioAbierto?.club_retado_id];
  const puedoDesafiar =
    !soyMiembro && clubesQueDesafian.some((id) => id !== clubId && !enDesafio.includes(id));
  // Los rivales del carrusel se calcularon para ESTE club: se los desafía
  // desde él, así que hace falta poder publicar desafíos acá.
  const puedoDesafiarRivales = puedePublicarDesafios;

  // Token de la carga vigente: si el usuario navega adentro/afuera rápido,
  // `useFocusEffect` dispara varios `load()` seguidos, y sin esto la
  // respuesta de uno viejo podía llegar DESPUÉS que la de uno nuevo y pisar
  // el estado con datos que ya no corresponden.
  const loadTokenRef = useRef(0);

  const cargarFicha = useCallback(async (token) => {
    const user = await getCurrentUser();
    const myId = user?.id || null;
    if (token !== loadTokenRef.current) return;
    setMe(myId);

    const [
      { data: c, error: errClub },
      { data: ms, error: errMiembros },
      { data: mine },
      { data: ph },
      { data: candidatos },
      { data: partidos, error: errHistorial },
      { data: stats },
      { data: conPermisoDesafio },
    ] = await Promise.all([
      getClubById(clubId),
      listMembers(clubId),
      getMyClubs(),
      getClubPhotos(clubId),
      listRivalCandidates({ retadorClubId: clubId }),
      getClubMatchHistory(clubId),
      getClubEstadisticas(clubId),
      getMisClubesConPermiso(['pubChallenge']),
    ]);
    if (token !== loadTokenRef.current) return;

    // Sin club no se sigue: se muestra «No encontramos este club» (o, si ya
    // había una ficha, se deja la que estaba y se avisa del fallo).
    // Sin la nómina no se sabe si soy integrante: seguir con `[]` mostraba
    // «Solicitar unirme» a un miembro y le escondía chat, calendario y desafíos.
    if (!c || errMiembros) {
      setClubError(errClub || errMiembros || { message: 'No encontrado' });
      setLoading(false);
      return;
    }
    setClubError(null);
    setClub(c);
    setMembers(ms || []);
    setMyClubs(mine || []);
    setClubesQueDesafian(conPermisoDesafio || []);
    setPhotos(ph || []);

    const soyDelClub = (ms || []).some((m) => m.user_id === myId);
    const [{ data: abierto }, { data: retados }] = await Promise.all([
      soyDelClub ? Promise.resolve({ data: null }) : desafioAbiertoCon(conPermisoDesafio, clubId),
      soyDelClub ? desafiosAbiertosDe(clubId) : Promise.resolve({ data: {} }),
    ]);
    if (token !== loadTokenRef.current) return;
    setDesafioAbierto(abierto);
    setDesafiosPorRival(retados || {});

    const yo = (ms || []).find((m) => m.user_id === myId);

    // La sanción del club (migración 47): la tarea «Sanción vigente» llega acá.
    // Un fallo de lectura deja lo que había.
    const { data: vigente, error: errSancion } = yo ? await getSancionVigente([clubId]) : { data: null };
    // Salir del club no borra las deudas (migración 255). Sin ella la función
    // rechaza a quien no es integrante y no se ofrece nada.
    const { data: cobros } = !yo && myId ? await getCobrosClub(clubId) : { data: null };
    if (token !== loadTokenRef.current) return;
    if (!errSancion) setSancion(vigente);
    setTengoCobros((cobros?.debes?.length || 0) + (cobros?.teDeben?.length || 0) > 0);

    if (yo) {
      // El punto rojo del chat sale del mismo contador de no leídos que usa
      // la bandeja de Chat (`get_chat_unread_counts`): no hay un dato nuevo.
      const [{ data: permisos }, { data: sinLeer }, pendientes] = await Promise.all([
        getMisPermisosEnClub(clubId),
        getClubUnreadCount(clubId),
        yo.rol === 'admin' ? listPendingRequests(clubId) : Promise.resolve({ data: [] }),
      ]);
      if (token !== loadTokenRef.current) return;
      setMisPermisos(permisos?.permisos || null);
      setChatSinLeer((sinLeer || 0) > 0);
      if (!pendientes?.error) setSolicitudesPendientes((pendientes?.data || []).length);
    } else {
      setMisPermisos(null);
      setChatSinLeer(false);
      setSolicitudesPendientes(0);
    }

    // «NO SE PUDO LEER» NO ES «NO HAY PARTIDOS»: `cargarHistorial` distingue
    // las dos cosas y la pantalla también.
    setHistorial(partidos || []);
    setHistorialError(errHistorial || null);
    setEstadisticas(stats || ESTADISTICAS_VACIAS);

    // Rivales: los candidatos ya vienen sin este club ni ninguno de los míos
    // —la exclusión la hace la consulta—, ordenados por distancia real cuando
    // se puede calcular; los que no tienen comuna conocida van al final.
    const conDistancia = (candidatos || []).map((r) => ({
      ...r,
      distanciaKm: c ? distanciaEntreClubesKm(c, r) : null,
    }));
    conDistancia.sort((a, b) => {
      if (a.distanciaKm === null) return 1;
      if (b.distanciaKm === null) return -1;
      return a.distanciaKm - b.distanciaKm;
    });
    setRivals(conDistancia.slice(0, MAX_RIVALES));

    if (!yo && myId) {
      const { data: mr } = await getMyRequestTo(clubId);
      if (token !== loadTokenRef.current) return;
      setMyRequest(mr);
    } else {
      setMyRequest(null);
    }
    setLoading(false);
  }, [clubId]);

  const load = useCallback(async () => {
    const token = ++loadTokenRef.current;
    try {
      await cargarFicha(token);
    } catch (e) {
      // Una excepción (red caída a media carga) también tiene que soltar el
      // spinner: sin esto `loading` quedaba en true para siempre.
      if (token !== loadTokenRef.current) return;
      console.error('[FutFinder] ClubDetail: no se pudo cargar', e);
      setClubError(e || { message: 'Error' });
      setLoading(false);
    }
  }, [cargarFicha]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const handleJoin = async () => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await requestToJoin(clubId);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo enviar', message: error.message });
      return;
    }
    setBanner({
      type: 'success',
      title: 'Solicitud enviada',
      message: 'Un administrador del club la revisará pronto.',
    });
    await load();
  };

  const ejecutarCancelarSolicitud = async () => {
    if (!myRequest || workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await cancelRequest(myRequest.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo cancelar', message: error.message });
      return;
    }
    setMyRequest(null);
    setBanner({ type: 'success', title: 'Solicitud cancelada', message: '' });
  };

  // Cancelar pierde el turno en la fila de solicitudes: se pregunta antes.
  const handleCancelRequest = () => {
    if (!myRequest) return;
    confirmar(
      '¿Cancelar tu solicitud?',
      'El club dejará de verla. Puedes volver a solicitar después.',
      ejecutarCancelarSolicitud,
      { confirmar: 'Cancelar solicitud', cancelar: 'Mantenerla' }
    );
  };

  // El club me invitó a mí: no es una solicitud que cancelar, es una
  // invitación que responder.
  const invitacion = myRequest?.tipo === 'invitacion';
  const ejecutarRespuesta = async (aceptar) => {
    if (!myRequest || workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await respondToRequest(myRequest.id, aceptar);
    workingRef.current = false;
    setWorking(false);
    setBanner(error
      ? { type: 'error', title: 'No se pudo responder', message: error.message }
      : {
        type: 'success',
        title: aceptar ? 'Ya eres parte del club' : 'Invitación rechazada',
        message: '',
      });
    await load();
  };
  const rechazarInvitacion = () => confirmar(
    '¿Rechazar la invitación?',
    'Para entrar después, el club tendría que volver a invitarte o tendrías que solicitarlo tú.',
    () => ejecutarRespuesta(false),
    { confirmar: 'Rechazar', cancelar: 'Cancelar' }
  );

  const handleShare = async () => {
    if (!club) return;
    // Con el enlace: antes se mandaba sólo el nombre y quien lo recibía no
    // tenía cómo llegar al club.
    const como = await compartirTexto(mensajeCompartirClub(club, `${URL_PUBLICA}/clubes/${club.id}`));
    if (como === 'copiado') {
      setBanner({ type: 'success', title: 'Enlace copiado', message: 'Pégalo donde quieras compartirlo.' });
    } else if (como === 'error') {
      setBanner({
        type: 'error',
        title: 'No se pudo compartir',
        message: 'Inténtalo de nuevo en unos segundos.',
      });
    }
  };

  // `desdeEsteClub`: desde el carrusel de rivales el desafío sale de este club
  // (sin eso, quien administra dos clubes caía con el primero preseleccionado).
  const goToChallenge = (rival, desdeEsteClub = false) => {
    navigation.navigate('ClubChallenge', {
      rivalClubId: rival.id,
      rivalNombre: rival.nombre,
      rivalFotoUrl: rival.foto_url || null,
      ...(desdeEsteClub ? { retadorClubId: clubId } : {}),
    });
  };

  const goToGallery = () => navigation.navigate('ClubGallery', { clubId });

  // Explorar para elegir rival es distinto de explorar el catálogo: acá los
  // clubes propios no deben aparecer siquiera en la lista. Sólo se declara
  // este club como retador si puedo publicar desafíos en él; si no, el
  // servicio igualmente excluye todos mis clubes.
  const goToElegirRival = () =>
    navigation.navigate('ExploreClubs', {
      modoRival: true,
      retadorClubId: puedePublicarDesafios ? clubId : null,
    });

  const abrirChat = () =>
    navigation.navigate('ChatThread', {
      threadKey: `club:${clubId}`,
      title: club?.nombre,
      subtitle: 'Chat del club',
      fotoUrl: club?.foto_url || null,
    });

  const Contenedor = portada ? View : SafeAreaView;
  const contenedorProps = portada ? { style: styles.root } : { edges: ['top'], style: styles.root };

  // «No existe» (PGRST116: `.single()` sin filas) se distingue de «no se
  // pudo cargar» (red, servidor): sólo lo segundo tiene sentido reintentar.
  const clubNoExiste = !!clubError && (clubError.code === 'PGRST116' || clubError.message === 'No encontrado');
  const reintentar = () => {
    setLoading(true);
    setClubError(null);
    load();
  };

  if (loading || !club) {
    return (
      <Contenedor {...contenedorProps}>
        {portada ? null : (
          <View style={styles.loadingBar}>
            <Pressable
              onPress={() => goBackOrPartidos(navigation)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Volver"
              style={({ pressed }) => [styles.loadingBackBtn, pressed && { opacity: 0.6 }]}
            >
              <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
            </Pressable>
          </View>
        )}
        <View style={styles.loadingBox}>
          {!loading && clubError ? (
            <View style={styles.errorBox}>
            <EmptyStateCard
              icon={<Search color={C.textSecondary} size={18} strokeWidth={2} />}
              title={clubNoExiste ? 'Este club ya no existe' : 'No pudimos cargar el club'}
              subtitle={
                clubNoExiste
                  ? 'Puede que lo hayan eliminado. Busca otros clubes para sumarte.'
                  : 'Revisa tu conexión e inténtalo de nuevo.'
              }
              actionLabel={clubNoExiste ? (portada ? undefined : 'Volver') : 'Reintentar'}
              onAction={clubNoExiste ? (portada ? undefined : () => goBackOrPartidos(navigation)) : reintentar}
            />
            </View>
          ) : (
            <ActivityIndicator color={C.green} />
          )}
        </View>
      </Contenedor>
    );
  }

  const historialVisible = historial.slice(0, MAX_HISTORIAL);
  const admins = members.filter((m) => m.rol === 'admin').length;

  return (
    <Contenedor {...contenedorProps}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: portada?.paddingBottom ?? 40 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.green} colors={[C.green]} />
        }
      >
        <ClubHeader
          club={club}
          tema={tema}
          totalMiembros={integrantesActivos(members).length}
          record={estadisticas}
          onBack={portada ? undefined : () => navigation.goBack()}
          misClubes={portada?.totalClubes}
          onMisClubes={portada?.onMisClubes}
          onShare={handleShare}
          // SÓLO el id: React Navigation serializa los params en la URL y un
          // objeto termina como `?club=[object Object]`.
          onEdit={puedeEditarClub ? () => navigation.navigate('EditClub', { clubId: club.id }) : undefined}
          onCalendario={
            soyMiembro
              ? () => navigation.navigate('ClubMatchCalendar', { clubId: club.id, clubNombre: club.nombre })
              : undefined
          }
          onAvisos={portada?.onAvisos}
          avisosCount={portada?.avisosCount || 0}
          onChat={soyMiembro ? abrirChat : undefined}
          chatSinLeer={chatSinLeer}
          // Reportar el club (migración 186): sólo quien tiene cuenta y no es del club.
          onReport={me && !soyMiembro ? () => setReportOpen(true) : undefined}
          onMiembros={() => navigation.navigate('ClubMembers', { clubId: club.id })}
        />

        <View style={styles.cuerpo}>
          {banner ? <Banner {...banner} onClose={() => setBanner(null)} /> : null}

          {/* Falló una recarga con la ficha ya a la vista: se deja la que
              estaba y se avisa, en vez de reemplazarla por un error. */}
          {clubError ? (
            <Banner
              type="error"
              title="No pudimos actualizar el club"
              message="Lo que ves puede estar desactualizado. Desliza hacia abajo para reintentar."
              onClose={() => setClubError(null)}
            />
          ) : null}

          {sancion && soyMiembro ? (
            <Banner
              type="error"
              title="Sanción vigente"
              message={`${textoDeSancion(sancion)} Se levanta sola al cumplirse el plazo. Si crees que es un error, un administrador puede pedir una revisión desde el chat del desafío.`}
              accion={soyAdmin && sancion.challenge_id ? {
                label: 'Ir al chat del desafío',
                onPress: () => navigation.navigate('ChatThread', { threadKey: `challenge:${sancion.challenge_id}` }),
              } : undefined}
            />
          ) : null}

          {tengoCobros ? (
            <Banner
              type="info"
              title="Tienes cobros pendientes en este club"
              message="Aunque ya no seas integrante, puedes revisarlos."
              accion={{ label: 'Ver mis cobros', onPress: () => navigation.navigate('ClubCobros', { clubId }) }}
            />
          ) : null}

          {estoyEnPausa ? <Banner type="info" title="Estás en pausa en este club" message={TEXTO_EN_PAUSA} /> : null}

          {club.descripcion ? <Text style={styles.descripcion}>{club.descripcion}</Text> : null}

          {/* ── Acción principal de quien no es del club ──
              Solicitar unirme no se esconde porque también pueda desafiar: se
              puede administrar un club y querer sumarse a otro como jugador. */}
          {!soyMiembro && (!tengoMaxClubs || invitacion || puedoDesafiar || desafioAbierto) ? (
            <View style={styles.bloqueAcciones}>
              {invitacion ? (
                <>
                  {tengoMaxClubs ? null : (
                    <BotonPrincipal
                      label="Aceptar invitación"
                      Icono={UserPlus}
                      onPress={() => ejecutarRespuesta(true)}
                      disabled={working}
                    />
                  )}
                  <BotonPrincipal
                    label="Rechazar invitación"
                    onPress={rechazarInvitacion}
                    disabled={working}
                    secundario
                  />
                </>
              ) : null}
              {!tengoMaxClubs && !invitacion && !myRequest && lleno ? (
                <BotonPrincipal label="Club completo" disabled secundario />
              ) : null}
              {!tengoMaxClubs && !invitacion && (myRequest || !lleno) ? (
                <BotonPrincipal
                  label={myRequest ? 'Cancelar solicitud' : 'Solicitar unirme'}
                  Icono={myRequest ? null : UserPlus}
                  onPress={myRequest ? handleCancelRequest : handleJoin}
                  disabled={working}
                  secundario={!!myRequest}
                />
              ) : null}
              {desafioAbierto ? (
                <BotonPrincipal
                  label={desafioAbierto.estado === 'pendiente' ? 'Ver desafío pendiente' : 'Ver desafío en curso'}
                  Icono={Swords}
                  onPress={() => navigation.navigate('ChatThread', { threadKey: `challenge:${desafioAbierto.id}` })}
                  secundario={!tengoMaxClubs}
                />
              ) : null}
              {puedoDesafiar ? (
                <BotonPrincipal
                  label="Desafiar a este club"
                  Icono={Swords}
                  onPress={() => goToChallenge(club)}
                  secundario={!tengoMaxClubs}
                />
              ) : null}
              {tengoMaxClubs && invitacion ? (
                <Text style={styles.ayuda}>
                  Este club te invitó, pero ya estás en {MAX_CLUBES_POR_JUGADOR} clubes, el máximo. Para aceptar, sal
                  antes de uno.
                </Text>
              ) : null}
              {!tengoMaxClubs ? (
                <Text style={styles.ayuda}>
                  {invitacion
                    ? 'Este club te invitó a ser parte.'
                    : myRequest
                    ? 'Tu solicitud está en revisión.'
                    : lleno
                    ? 'Llegó al máximo de integrantes de su plan. Podrás pedir unirte cuando se libere un cupo.'
                    : `Un administrador revisa tu solicitud. Puedes estar en hasta ${MAX_CLUBES_POR_JUGADOR} clubes.`}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* ── Próximo partido (sólo portada; lo arma ClubsScreen) ── */}
          {portada?.proximoPartido ? <View style={styles.seccion}>{portada.proximoPartido}</View> : null}

          {/* ── Rivales cercanos (sólo integrantes) ── */}
          {soyMiembro ? (
            <View style={styles.seccion}>
              <CabeceraSeccion
                titulo={seccionRivales.titulo}
                enlace="Buscar rivales"
                onEnlace={goToElegirRival}
                color={tema.main}
              />
              {seccionRivales.rivales.length === 0 ? (
                <EmptyStateCard
                  sinMargen
                  icon={<Search color={C.textSecondary} size={18} strokeWidth={2} />}
                  title="Sin rivales cerca"
                  subtitle="Amplía la búsqueda para encontrar más clubes"
                  actionLabel="Buscar clubes"
                  onAction={goToElegirRival}
                  tema={tema}
                />
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  snapToAlignment="start"
                  decelerationRate="fast"
                  snapToInterval={ANCHO_TARJETA_RIVAL + 10}
                  contentContainerStyle={styles.carrusel}
                  style={styles.carruselFuera}
                >
                  {seccionRivales.rivales.map((r) => (
                    <RivalClubCard
                      key={r.id}
                      club={r}
                      distanciaKm={r.distanciaKm}
                      puedeDesafiar={puedoDesafiarRivales}
                      onVerDesafio={desafiosPorRival[r.id]
                        ? () => navigation.navigate('ChatThread', { threadKey: `challenge:${desafiosPorRival[r.id]}` })
                        : undefined}
                      onPress={() => navigation.navigate('ClubDetail', { clubId: r.id })}
                      onChallenge={() => goToChallenge(r, true)}
                    />
                  ))}
                </ScrollView>
              )}
            </View>
          ) : null}

          {/* ── Acceso rápido a las estadísticas (Premium, 218) ── */}
          {/* Sin Premium es una vista previa vacía con «Ver Premium». */}
          {soyMiembro ? (
            <View style={styles.seccion}>
              <AccesoEstadisticas
                clubId={club.id}
                navigation={navigation}
                tema={tema}
                puedeRegistrar={soyAdminOCapitan}
                esPremium={esClubPremium(club)}
              />
            </View>
          ) : null}

          {/* ── Accesos del club (sólo integrantes) ── */}
          {soyMiembro ? (
            <View style={[styles.seccion, styles.lista]}>
              <FilaAcceso
                tema={tema}
                Icono={Crown}
                titulo="Premium"
                subtitulo={subtituloPremium(club, members.length)}
                onPress={() => navigation.navigate('ClubPremium', { clubId: club.id })}
              />
              <View style={styles.divisor} />
              <FilaAcceso
                tema={tema}
                Icono={Zap}
                titulo="Desafíos abiertos"
                subtitulo="Publica uno o busca rival"
                cuenta={portada?.respuestasPorDecidir || 0}
                onPress={() => navigation.navigate('ClubChallenges', { clubId: club.id })}
              />
              <View style={styles.divisor} />
              <FilaAcceso
                tema={tema}
                Icono={Rows3}
                titulo="Alineación"
                subtitulo="La formación del club"
                onPress={() => navigation.navigate('ClubLineup', { clubId: club.id })}
              />
              {/* Estadísticas ya no es una fila: la tarjeta de arriba lleva a
                  ellas, con Premium o como vista previa. */}
              <View style={styles.divisor} />
              <FilaAcceso
                tema={tema}
                Icono={Wallet}
                titulo="Cobros"
                subtitulo={
                  esClubPremium(club) ? 'Quién te debe y a quién le debes' : 'Disponible con Premium'
                }
                onPress={() => navigation.navigate('ClubCobros', { clubId: club.id })}
              />
            </View>
          ) : null}

          {/* ── Galería de Trofeos (212): la vitrina la ve cualquiera si el
              club es Premium; a los integrantes de un club gratis se les
              muestra para que sepan que existe. ── */}
          {esClubPremium(club) || soyMiembro ? (
            <View style={[styles.seccion, styles.lista]}>
              <FilaAcceso
                tema={tema}
                Icono={Trophy}
                titulo="Galería de Trofeos"
                subtitulo={esClubPremium(club) ? 'Los trofeos que ganó el club' : 'Disponible con Premium'}
                onPress={() => navigation.navigate('ClubTrofeos', { clubId: club.id })}
              />
            </View>
          ) : null}

          {/* ── Historial ── */}
          <View style={styles.seccion}>
            <CabeceraSeccion
              titulo="Historial"
              enlace={historial.length > MAX_HISTORIAL ? 'Ver todo' : null}
              onEnlace={() =>
                navigation.navigate('ClubHistory', { clubId: club.id, clubNombre: club.nombre })
              }
              color={tema.main}
            />
            {historialError ? (
              // Un fallo de lectura NO se disfraza de historial vacío.
              <EmptyStateCard
                sinMargen
                icon={<Trophy color={C.textSecondary} size={18} strokeWidth={2} />}
                title="No se pudo cargar el historial"
                subtitle="Revisa tu conexión y vuelve a intentarlo"
                actionLabel="Reintentar"
                onAction={load}
                tema={tema}
              />
            ) : historialVisible.length === 0 ? (
              <EmptyStateCard
                sinMargen
                icon={<Trophy color={C.textSecondary} size={18} strokeWidth={2} />}
                title="Aún no hay partidos en el historial"
                subtitle="Los partidos aparecerán acá cuando tengan un resultado confirmado"
                actionLabel={puedePublicarDesafios ? 'Buscar un rival' : null}
                onAction={puedePublicarDesafios ? goToElegirRival : null}
                variant="solid"
                tema={tema}
              />
            ) : (
              <>
                <View style={styles.historialFila}>
                  {historialVisible.map((p) => (
                    <PartidoMini
                      key={p.id}
                      partido={p}
                      // Al partido sólo entran los integrantes de los dos clubes.
                      onPress={
                        p.soyIntegrante ? () => navigation.navigate('MatchDetail', { matchId: p.id }) : null
                      }
                    />
                  ))}
                </View>
                {estadisticas.pj > 0 ? (
                  // Las tres cifras son del club completo, no de los tres
                  // partidos de arriba. La frase para el lector de pantalla
                  // sale del mismo `resumenEstadisticas` que el historial.
                  <View style={styles.stats} accessible accessibilityLabel={resumenEstadisticas(estadisticas)}>
                    <Estadistica valor={estadisticas.pj} etiqueta="Jugados" />
                    <View style={styles.statsDivisor} />
                    <Estadistica valor={estadisticas.gf} etiqueta="Goles a favor" />
                    <View style={styles.statsDivisor} />
                    <Estadistica valor={estadisticas.gc} etiqueta="Goles en contra" />
                  </View>
                ) : null}
              </>
            )}
          </View>

          {/* ── Fotos ── */}
          <View style={styles.seccion}>
            <CabeceraSeccion
              titulo="Fotos"
              enlace={photos.length > 0 ? 'Ver todas' : null}
              onEnlace={goToGallery}
              color={tema.main}
            />
          </View>
        </View>
        <ClubPhotoGallery
          photos={photos}
          puedeAñadir={soyAdmin}
          onAdd={goToGallery}
          onOpenPhoto={goToGallery}
          tema={tema}
        />

        {/* ── Administración ── */}
        {soyAdmin ? (
          <View style={[styles.cuerpo, styles.seccion]}>
            <View style={styles.adminCabecera}>
              <Text style={styles.tituloSeccion}>Administración</Text>
              <View style={styles.soloAdmins}>
                <Text style={styles.soloAdminsTexto}>Solo administradores</Text>
              </View>
            </View>
            <View style={styles.lista}>
              <FilaAcceso
                tema={tema}
                Icono={Users}
                titulo="Gestionar miembros"
                subtitulo={`${integrantesActivos(members).length} de ${limitesDelClub(club).miembros} integrantes · ${admins} de ${limitesDelClub(club).admins} administradores`}
                cuenta={solicitudesPendientes}
                onPress={() => navigation.navigate('ClubMembers', { clubId: club.id })}
              />
              <View style={styles.divisor} />
              <FilaAcceso
                tema={tema}
                Icono={ShieldCheck}
                titulo="Permisos de club"
                subtitulo="Por rol y excepciones por integrante"
                onPress={() => navigation.navigate('PermisosClub', { clubId: club.id, club })}
              />
            </View>
          </View>
        ) : null}
      </ScrollView>

      <ReportPlayerSheet
        visible={reportOpen}
        titulo="Reportar club"
        etiqueta="Club"
        queSeReporta={club.nombre}
        onClose={() => setReportOpen(false)}
        onSubmit={async ({ motivo, descripcion }) => {
          const { error } = await reportarContenido({ tipo: 'club', id: club.id, motivo, descripcion });
          if (error) {
            setBanner({ type: 'error', title: 'No se pudo enviar el reporte', message: error.message });
            return { error };
          }
          setReportOpen(false);
          setBanner({
            type: 'success',
            title: 'Reporte enviado',
            message: 'Lo revisaremos. No le avisamos al club quién lo envió.',
          });
          return {};
        }}
      />
      {dialogo}
    </Contenedor>
  );
}

/* ── Piezas de la ficha ─────────────────────────────────────────────── */

function CabeceraSeccion({ titulo, enlace, onEnlace, color }) {
  return (
    <View style={styles.cabeceraSeccion}>
      <Text style={styles.tituloSeccion}>{titulo}</Text>
      {enlace ? (
        <Pressable
          onPress={onEnlace}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`${enlace}: ${titulo}`}
          style={styles.enlace}
        >
          <Text style={[styles.enlaceTexto, { color }]}>{enlace}</Text>
          <ChevronRight color={color} size={16} strokeWidth={2.4} />
        </Pressable>
      ) : null}
    </View>
  );
}

function BotonPrincipal({ label, Icono, onPress, disabled, secundario }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.boton,
        secundario ? styles.botonSecundario : styles.botonPrimario,
        pressed && (secundario ? { backgroundColor: C.greenSoftStrong } : { backgroundColor: C.greenActive }),
        disabled && { opacity: 0.6 },
      ]}
    >
      {Icono ? <Icono color={secundario ? C.green : C.textOnGreen} size={18} strokeWidth={2.4} /> : null}
      <Text style={[styles.botonTexto, { color: secundario ? C.green : C.textOnGreen }]}>{label}</Text>
    </Pressable>
  );
}

function FilaAcceso({ Icono, titulo, subtitulo, cuenta = 0, onPress, tema }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={cuenta > 0 ? `${titulo}, ${cuenta} pendientes` : titulo}
      style={({ pressed }) => [styles.fila, pressed && { backgroundColor: C.surfaceHover }]}
    >
      {/* Verde (el color del club), como la tarjeta de Estadísticas: con el
          ícono gris los accesos se veían apagados al lado de ella. */}
      <View style={[styles.filaIcono, tema && { backgroundColor: tema.soft, borderColor: tema.border }]}>
        <Icono color={tema ? tema.main : C.textSoft} size={18} strokeWidth={2.2} />
      </View>
      <View style={styles.filaTextos}>
        <Text style={styles.filaTitulo}>{titulo}</Text>
        {subtitulo ? <Text style={styles.filaSubtitulo}>{subtitulo}</Text> : null}
      </View>
      {cuenta > 0 ? (
        <View style={styles.cuenta}>
          <Text style={styles.cuentaTexto}>{cuenta > 9 ? '9+' : cuenta}</Text>
        </View>
      ) : null}
      <ChevronRight color={C.textMuted} size={18} strokeWidth={2.2} />
    </Pressable>
  );
}

const LETRA = {
  [RESULTADO.VICTORIA]: { letra: 'V', color: C.win, fondo: C.winSoft },
  [RESULTADO.EMPATE]: { letra: 'E', color: C.draw, fondo: C.drawSoft },
  [RESULTADO.DERROTA]: { letra: 'D', color: C.loss, fondo: C.lossSoft },
};

/** Tarjeta corta del historial: resultado, marcador desde mi club, rival y día. */
function PartidoMini({ partido: p, onPress }) {
  const r = LETRA[p.resultado];
  const conMarcador = p.miMarcador !== null && p.miMarcador !== undefined;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${p.resultadoNombre || ''} ${conMarcador ? `${p.miMarcador} a ${p.suMarcador}` : ''} contra ${p.rivalNombre}, ${p.fechaLabel || ''}`}
      style={({ pressed }) => [styles.mini, pressed && { backgroundColor: C.surfaceHover }]}
    >
      {r ? (
        <View style={[styles.miniLetra, { backgroundColor: r.fondo }]}>
          <Text style={[styles.miniLetraTexto, { color: r.color }]}>{r.letra}</Text>
        </View>
      ) : null}
      <Text style={styles.miniMarcador}>{conMarcador ? `${p.miMarcador} – ${p.suMarcador}` : 'vs'}</Text>
      <Text style={styles.miniRival} numberOfLines={1}>
        {p.rivalNombre}
      </Text>
      {p.fechaLabel ? <Text style={styles.miniFecha}>{p.fechaLabel}</Text> : null}
    </Pressable>
  );
}

function Estadistica({ valor, etiqueta }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValor}>{valor}</Text>
      <Text style={styles.statEtiqueta}>{etiqueta}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  // Carga
  loadingBar: { paddingHorizontal: S.screenPadding, paddingTop: 4, paddingBottom: 12 },
  loadingBackBtn: {
    width: S.iconBtn,
    height: S.iconBtn,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorBox: { alignSelf: 'stretch', paddingHorizontal: 16 },

  cuerpo: { paddingHorizontal: 16 },
  seccion: { marginTop: 26 },
  descripcion: { color: C.textStrong, fontSize: 14, lineHeight: 21, marginTop: 20 },

  bloqueAcciones: { marginTop: 20, gap: 10 },
  boton: {
    height: 50,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  botonPrimario: { backgroundColor: C.green },
  botonSecundario: { borderWidth: 1, borderColor: C.greenBorderStrong, backgroundColor: C.greenSoft },
  botonTexto: { fontSize: 15, fontFamily: F.extraBold },
  ayuda: { color: C.textSecondary, fontSize: 12.5, textAlign: 'center' },

  cabeceraSeccion: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  tituloSeccion: { color: C.textPrimary, fontSize: 17, fontFamily: F.extraBold },
  enlace: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  enlaceTexto: { fontSize: 13.5, fontFamily: F.bold },

  carruselFuera: { marginHorizontal: -16 },
  carrusel: { gap: 10, paddingHorizontal: 16 },

  lista: {
    backgroundColor: C.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  divisor: { height: 1, backgroundColor: C.divider, marginLeft: 62 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  filaIcono: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
  },
  filaTextos: { flex: 1, minWidth: 0 },
  filaTitulo: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  filaSubtitulo: { color: C.textSecondary, fontSize: 12.5, marginTop: 2 },
  cuenta: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.textPrimary,
  },
  cuentaTexto: { color: C.bg, fontSize: 11.5, fontFamily: F.extraBold },

  historialFila: { flexDirection: 'row', gap: 8 },
  mini: {
    flex: 1,
    minWidth: 0,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  miniLetra: {
    alignSelf: 'flex-start',
    minWidth: 22,
    height: 22,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  miniLetraTexto: { fontSize: 11.5, fontFamily: F.extraBold },
  miniMarcador: { color: C.textPrimary, fontSize: 20, fontFamily: F.extraBold },
  miniRival: { color: C.textStrong, fontSize: 12.5, fontFamily: F.semiBold, marginTop: 6 },
  miniFecha: { color: C.textFaint, fontSize: 11.5, marginTop: 2 },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  stat: { flex: 1, alignItems: 'center' },
  statValor: { color: C.textPrimary, fontSize: 18, fontFamily: F.extraBold },
  statEtiqueta: { color: C.textSecondary, fontSize: 11.5, marginTop: 2 },
  statsDivisor: { width: 1, alignSelf: 'stretch', backgroundColor: C.divider },

  adminCabecera: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  soloAdmins: {
    paddingHorizontal: 10,
    height: 24,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
    justifyContent: 'center',
  },
  soloAdminsTexto: { color: C.textSecondary, fontSize: 11.5, fontFamily: F.semiBold },
});
