import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  Linking,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { direccionCorta } from '../utils/direccionCorta';
import ReportPlayerSheet from '../components/player/ReportPlayerSheet';
import { reportarContenido } from '../services/reports';
import {
  AlertCircle,
  ArrowLeft,
  Flag,
  Calendar,
  CalendarDays,
  CalendarX,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  ListChecks,
  MapPin,
  MessageSquare,
  Navigation,
  Search as SearchIcon,
  Settings2,
  Share2,
  ShieldCheck,
  Star,
  Trophy,
  Users,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  Avatar,
  Callout,
  Card,
  CheckRow,
  DetailRow,
  Divider,
  GhostButton,
  IconButton,
  Note,
  PrimaryButton,
  ProgressBar,
  SectionLabel,
  StatCell,
  StatusButton,
  SurfaceButton,
  Tag,
} from '../components/partidos/ui';
import AsientosDelPartido from '../components/partidos/AsientosDelPartido';
import { tomarAsientoReservado } from '../services/asientos';
import { contadorDeJugadores, mensajeDelLink, tokenDeInvitacion } from '../utils/asientos.js';
import Sheet from '../components/partidos/Sheet';
import TrueScoreChip from '../components/TrueScoreChip';
import ReclamosDelPartido from '../components/partidos/ReclamosDelPartido';
import { getCostoSalida, useCostoSalida, useTrueScoreAjustes } from '../services/trueScore';
import { estadoCostoSalida } from '../utils/trueScore';
import { nivelVisible } from '../utils/historialClub';
import { COSTO_CAMBIO_SIN_TRUESCORE, fraseCostoCambio } from '../utils/costoDeCambio';
import {
  TEXTO_REGLA_SALIDA_TS,
  nombrePuntajeDe,
  sufijoCosto,
  textoComoSubir,
  textoCostoSalida,
  textoEfectoGps,
} from '../utils/trueScore';
import ShareSheet from '../components/partidos/ShareSheet';
import useConfirmacion from '../components/useConfirmacion';
import { LoadingDetail, ErrorState, OfflineNotice } from '../components/partidos/StateViews';
import { formatFechaLarga } from '../components/partidos/DateTimeSheets';
import { fmtKm } from '../components/partidos/PartidoCard';
import {
  cancelMyJoinRequest,
  countMatchesWithoutMinTrust,
  getMatchAttendees,
  getScheduleConflict,
  getWaitlist,
  joinMatch,
  joinWaitlist,
  leaveMatchPenalized,
  leaveWaitlist,
  requestJoinMatch,
  swapMatch,
  cancelMatchAndJoin,
} from '../services/matches';
import { confirmAttendanceWithGPS } from '../services/attendance';
import { getCurrentUser } from '../services/auth';
import { getMyProfile, getMyAccountStatus } from '../services/profile';
import {
  cacheRead,
  cacheWrite,
  isNetworkError,
  markOffline,
  markOnline,
  useOnline,
} from '../services/connectivity';
import {
  ATTENDANCE_WINDOW_HOURS,
  GPS_RADIUS_METERS,
  WAITLIST_CONFIRM_MINUTES,
  cuotaLabel,
  cuotaPorEquipoLabel,
  ctaDelAsiento,
  edadLabel,
  elAsientoSaltaElBloqueo,
  enVentanaGps,
  estadoLabel,
  getBlockReason,
  getCtaState,
  accesoAlReclamo,
  textoDeMiPartidoTerminado,
  textoDePartidoDeClubTerminado,
  tituloDeCancelado,
  hasFinished,
  hasStarted,
  plazoDeAsistencia,
  isPenaltyFree,
  leavePenaltyFor,
  leaveRuleText,
  textoDeEspera,
  modalidadLabel,
  motivoSinCambio,
  nivelLabel,
  puedeCalificar,
  textoConfirmacionGps,
  faltaLabel,
  cumpleRequisitos,
  cuposGuardados,
  trustLabel, categoriaLabel } from '../services/matchRules';
import { getMyClubIds } from '../services/clubs';
import { canchaDelPartido } from '../services/reservas';
import { getResultadoActivo } from '../services/clubResults';
import { guardarIntencion } from '../utils/intencionDeReserva';
import {
  esPartidoDeClubes,
  esUbicacionProtegida,
  esUbicacionAproximada,
  cuposLabel as cuposLabelClubes,
  puedeVerDireccion,
  clubesDelPartido,
  soyDeAlgunClub,
  resumenNomina,
  usaNominaPorClub,
} from '../services/clubMatchRules';
import { getNominaPartido, suscribirseANomina } from '../services/clubRoster';
import { haversineKm, getClubMatchLocation } from '../services/matches';
import { getCurrentLocation } from '../services/location';
import { goBackOrPartidos, irAPestana } from '../utils/navigation';
import { enlaceComoLlegar } from '../utils/comoLlegar';

/**
 * Detalle del partido (sección 2 del handoff).
 *
 * Toda la pantalla se deriva del estado real: el CTA sticky, los bloqueos, la
 * lista de espera y el acceso al chat salen de `matchRules`, así que nunca hay
 * un botón activo que el backend vaya a rechazar después.
 */
/**
 * Bloqueos que ya se dicen con un aviso arriba (cancelado, terminado): no se
 * repiten abajo en «Por qué no puedes unirte».
 */
const BLOQUEOS_CON_AVISO_ARRIBA = new Set(['finalizado', 'cancelado']);

export default function MatchDetailScreen({ route, navigation }) {
  const matchId = route?.params?.matchId;
  // Link de invitación (`/p/<id>?inv=<token>`): da acceso sólo a los asientos
  // reservados de este partido.
  const invToken = tokenDeInvitacion(route?.params?.inv);
  // Sube con cada recarga: los asientos sin cuenta se vuelven a leer con la nómina.
  const [version, setVersion] = useState(0);
  const insets = useSafeAreaInsets();
  const online = useOnline();

  const [match, setMatch] = useState(null);
  const [attendees, setAttendees] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [myId, setMyId] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [openWithoutTrust, setOpenWithoutTrust] = useState(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [fromCache, setFromCache] = useState(null);
  const [busy, setBusy] = useState(false);
  // El estado `busy` tarda un render en llegar al botón: dos toques rápidos en
  // «Unirme» o «Solicitar» alcanzaban a mandar dos RPC. El ref corta en seco.
  const busyRef = useRef(false);
  const scrollRef = useRef(null);
  const { confirmar, dialogo } = useConfirmacion();
  const [feedback, setFeedback] = useState(null); // { tone, title, text }
  const [sheet, setSheet] = useState(null); // 'join' | 'leave' | 'share' | 'waitlist'
  // Con TrueScore el costo de salirse lo calcula el servidor (tabla
  // interpolada por horas de aviso); la pantalla sólo lo muestra.
  const ajustesTS = useTrueScoreAjustes();
  const ts = !!ajustesTS.fase1;
  // Cómo se llama el puntaje en esta instalación. Sale del flag del hook, no
  // del valor recordado del módulo, para que el rótulo se repinte al llegar.
  const nombreTS = nombrePuntajeDe(ts);
  // Nadie confirma una salida sin saber lo que cuesta: el botón espera al
  // servidor y, si la consulta falla, ofrece reintentar en vez de seguir.
  const costo = useCostoSalida(matchId, { activo: ts && sheet === 'leave' });
  const costoListo = !ts || costo.estado === 'listo';
  const [checks, setChecks] = useState({ llegar: false, cuota: false, aviso: false });
  const [userCoords, setUserCoords] = useState(null);
  // Mis clubes: deciden si este partido es «de los míos» —qué cupos se
  // muestran— y si se puede ver la dirección exacta.
  const [misClubIds, setMisClubIds] = useState([]);
  // La ubicación exacta de un partido de clubes no viene en `matches`: vive en
  // `club_match_locations`, protegida por RLS. `'cargando'` mientras se pide,
  // `null` cuando no corresponde o no hay, y el objeto cuando sí.
  const [ubicacionProtegida, setUbicacionProtegida] = useState('cargando');
  // `null` mientras no se sepa: la etiqueta se queda entonces sin numerador.
  const [inscritosDeMiClub, setInscritosDeMiClub] = useState(null);
  // Si este desafío puede reservar cancha en FutFinder, si ya la reservó y
  // quién es el capitán del otro club (migración 99). `null` = no aplica.
  const [cancha, setCancha] = useState(null);
  // El marcador del partido de clubes: con el partido jugado va donde decía «VS».
  const [resultado, setResultado] = useState(null);

  const cacheKey = `partidos/detail/${matchId}`;

  const load = useCallback(async () => {
    const [attRes, user, profile, status, conf, wl, misClubes] = await Promise.all([
      getMatchAttendees(matchId).catch((e) => ({ data: [], match: null, error: e })),
      getCurrentUser(),
      getMyProfile().catch(() => null),
      getMyAccountStatus().catch(() => null),
      getScheduleConflict(matchId).catch(() => ({ conflict: false })),
      getWaitlist(matchId).catch(() => ({ data: [] })),
      getMyClubIds().catch(() => ({ data: [] })),
    ]);

    // Aparte del Promise.all: solo tiene sentido en un partido de clubes y
    // el servidor responde `aplica: false` en cualquier otro.
    canchaDelPartido(matchId).then(({ data }) => setCancha(data || null)).catch(() => setCancha(null));

    /*
     * La ubicación TAMBIÉN va aparte (G01). Sólo sirve para escribir la
     * distancia a la cancha, así que nada de lo que se ve depende de ella; y
     * dentro del `Promise.all` era lo único que podía no contestar nunca y
     * dejar la pantalla en su esqueleto para siempre. Ahora llega cuando
     * llegue, o no llega, y el partido se dibuja igual.
     */
    getCurrentLocation()
      .then((loc) => {
        if (loc?.ok) setUserCoords({ lat: loc.latitude, lng: loc.longitude });
      })
      .catch(() => {});

    setMyId(user?.id || null);
    // `getMyProfile()` devuelve el perfil plano; le sumamos el estado de cuenta
    // para que `getBlockReason` tenga todo en un solo objeto.
    setMyProfile({
      ...(profile || {}),
      suspended: status?.suspended || false,
      suspended_until: status?.suspended_until || null,
    });
    setConflict(conf?.conflict ? conf : null);
    setWaitlist(wl?.data || []);
    setMisClubIds(misClubes?.data || []);

    if (attRes.error || !attRes.match) {
      const net = isNetworkError(attRes.error);
      // El caché es SOLO para fallos de red. Si la consulta llegó bien y el
      // partido no existe (lo cancelaron o lo borraron), mostrar la copia
      // guardada haría creer que el partido sigue en pie.
      const cached = net ? await cacheRead(cacheKey) : null;
      if (cached?.value) {
        markOffline();
        setMatch(cached.value.match);
        setAttendees(cached.value.attendees || []);
        setFromCache(cached.at);
        setLoadError(null);
      } else {
        if (net) markOffline();
        setMatch(null);
        setFromCache(null);
        setLoadError(
          net
            ? { message: 'Sin conexión y sin una copia guardada de este partido.' }
            : attRes.error || { message: 'Este partido no existe o fue cancelado por el organizador.' }
        );
      }
    } else {
      markOnline();
      setMatch(attRes.match);
      if (attRes.match.challenge_id && attRes.match.estado === 'finalizado') {
        getResultadoActivo(attRes.match.challenge_id)
          .then(({ data }) => setResultado(data || null))
          .catch(() => {});
      }
      setAttendees(attRes.data || []);
      setFromCache(null);
      setLoadError(null);
      cacheWrite(cacheKey, { match: attRes.match, attendees: attRes.data || [] });
    }

    setVersion((v) => v + 1);
    setLoading(false);
    setRefreshing(false);
  }, [matchId, cacheKey]);

  useEffect(() => {
    load();
    return navigation.addListener('focus', load);
  }, [load, navigation]);
  // La inscripción puede cambiar desde otra sesión: el organizador aprueba o
  // rechaza, alguien se sale, se libera un cupo. `suscribirseANomina` escucha
  // `attendees` de este partido y mantiene un sondeo corto de respaldo, así
  // que la pantalla se entera sola en vez de quedarse pendiente hasta que el
  // usuario la recargue a mano.
  useEffect(() => {
    if (!matchId) return undefined;
    return suscribirseANomina(matchId, load);
  }, [matchId, load]);

  /**
   * La ubicación exacta de un partido de clubes, si me corresponde verla.
   *
   * Se pide APARTE del partido y sólo cuando `challenge_proposal_id` está
   * puesto: para un partido normal la dirección viene en la propia fila y esta
   * consulta sería un viaje perdido.
   *
   * No distingue «no soy del club» de «no hay ubicación guardada», y no le
   * hace falta: la RLS devuelve cero filas en los dos casos y la pantalla
   * dibuja lo mismo. Un error tampoco deja la pantalla en blanco — se queda
   * sin dirección exacta y el resto del partido se ve igual.
   */
  // Se leen los dos valores primitivos y no el objeto entero: así el efecto
  // se repite cuando cambia el partido, y no cada vez que se recarga la lista
  // de inscritos.
  const idDelPartido = match?.id ?? null;
  const propuestaDelPartido = match?.challenge_proposal_id ?? null;

  useEffect(() => {
    let alive = true;
    if (!idDelPartido) return undefined;
    if (!propuestaDelPartido) {
      setUbicacionProtegida(null);
      return undefined;
    }
    setUbicacionProtegida('cargando');
    getClubMatchLocation(idDelPartido)
      .then(({ data }) => {
        if (alive) setUbicacionProtegida(data || null);
      })
      .catch(() => {
        if (alive) setUbicacionProtegida(null);
      });
    return () => {
      alive = false;
    };
  }, [idDelPartido, propuestaDelPartido]);

  /**
   * Cuántos de MI club van a este partido.
   *
   * Es lo único que convierte «9 cupos para tu club» en «3 de 9 inscritos de
   * tu club». Se pide sólo en los partidos con reparto por club: en un partido
   * normal el numerador ya sale de `cupos_disponibles` y esta consulta sería
   * un viaje perdido.
   *
   * Se resuscribe a los cambios de la nómina para que el número no se quede
   * viejo mientras la pantalla está abierta. Si la consulta falla se deja en
   * `null`, que es lo que hace volver a la etiqueta sin numerador: mejor no
   * decir el número que decir uno equivocado.
   */
  useEffect(() => {
    if (!idDelPartido || !propuestaDelPartido) {
      setInscritosDeMiClub(null);
      return undefined;
    }
    // Mi club sale del PARTIDO, no de la nómina: si todavía no hay nadie
    // inscrito, lo correcto es «0 de 9», no quedarse sin numerador.
    const miClubId = [match?.club_local_id, match?.club_visitante_id].find(
      (id) => id && misClubIds.includes(id)
    );
    if (!miClubId) {
      setInscritosDeMiClub(null);
      return undefined;
    }

    let alive = true;
    const recargar = () => {
      getNominaPartido(idDelPartido)
        .then(({ data }) => {
          if (!alive) return;
          setInscritosDeMiClub(resumenNomina(data, miClubId, match?.cupos_por_club).inscritos);
        })
        .catch(() => {
          if (alive) setInscritosDeMiClub(null);
        });
    };
    recargar();
    const baja = suscribirseANomina(idDelPartido, recargar);
    return () => {
      alive = false;
      baja();
    };
  }, [
    idDelPartido,
    propuestaDelPartido,
    misClubIds,
    match?.club_local_id,
    match?.club_visitante_id,
    match?.cupos_por_club,
  ]);

  // Alternativa honesta para el bloqueo por Trust Score.
  useEffect(() => {
    if (!match) return;
    if ((match.min_trust_score ?? 0) <= 0) return;
    countMatchesWithoutMinTrust({ region: match.region }).then(setOpenWithoutTrust);
  }, [match?.id, match?.min_trust_score]);

  // --------------------------------------------------------- derivados

  const myAttendee = useMemo(
    () => attendees.find((a) => a.user_id === myId) || null,
    [attendees, myId]
  );
  const myWaitlist = useMemo(
    () => waitlist.find((w) => w.user_id === myId) || null,
    [waitlist, myId]
  );
  const confirmed = useMemo(
    () => attendees.filter((a) => a.estado !== 'pendiente' && a.estado !== 'cancelado'),
    [attendees]
  );
  const reclamo = accesoAlReclamo(
    attendees.find((a) => a.user_id === myId),
    attendees,
    ajustesTS
  );
  const pendingRequests = useMemo(
    () => attendees.filter((a) => a.estado === 'pendiente'),
    [attendees]
  );
  const organizer = useMemo(
    () => attendees.find((a) => a.is_organizer) || null,
    [attendees]
  );

  const esDeClubes = esPartidoDeClubes(match);
  // Un reloj propio: el turno de la lista de espera y la ventana del GPS se
  // abren y se cierran con el tiempo, y la pantalla puede quedarse abierta.
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  const usaNominaClub = usaNominaPorClub(match);
  // En el flujo formal `id_organizador` es quien aprobó porque la columna es
  // NOT NULL; no lo convierte en organizador ni le abre la gestión normal.
  const isOrganizer = !!(match && myId && match.id_organizador === myId && !usaNominaClub);
  const ctx = { match, myId, myProfile, myAttendee, myWaitlist, waitlist, conflict, online, ahora };
  const ctaBase = match ? getCtaState(ctx) : null;
  // CON EL LINK DE ASIENTO RESERVADO (`?inv=`) el botón de abajo toma ESE
  // asiento: decía «Unirme al partido», y tocarlo daba un cupo público y
  // dejaba la reserva sin dueño (el partido perdía un cupo).
  // Desde la hora de inicio (o cancelado) ya nadie entra: ni asiento, ni
  // solicitudes, ni lista de espera, ni choque de horario que resolver.
  const yaNoSeEntra = !!match
    && (['cancelado', 'finalizado', 'en_curso'].includes(match.estado) || hasStarted(match, ahora));
  const ofreceAsiento = !!(invToken && match && !isOrganizer && !usaNominaClub
    && !yaNoSeEntra
    && (!myAttendee || myAttendee.estado === 'pendiente'));
  const ctaNormal = ofreceAsiento ? ctaDelAsiento(ctaBase) : ctaBase;
  const cta = usaNominaClub
    ? {
        kind: 'nomina_club',
        label: 'Ver nómina del partido',
        hint: 'La inscripción, las postulaciones y las bajas se gestionan por club.',
      }
    : ctaNormal;
  const block = match ? getBlockReason(ctx) : null;
  const { trust: cumpleTS, edad: cumpleEdad } = cumpleRequisitos(match, isOrganizer ? null : myProfile);
  // Quien ya está dentro (o ya pidió cupo) no necesita que le expliquen por
  // qué no puede unirse: le salía al empezar el partido o al perder la señal.
  const yaEstoy = !!myAttendee && myAttendee.estado !== 'cancelado';
  const bloqueoSaltado = ofreceAsiento && elAsientoSaltaElBloqueo(block);
  const sinCambio = cta?.asiento ? null : motivoSinCambio(conflict);

  const protegida = esUbicacionProtegida(match);
  const veDireccion = puedeVerDireccion(match, misClubIds);
  const clubes = esDeClubes ? clubesDelPartido(match) : null;

  // DOS ubicaciones, y no se pueden confundir:
  //
  //   · la EXACTA sale de `club_match_locations` y sólo llega si la RLS la
  //     entrega, es decir si pertenezco a alguno de los dos clubes;
  //   · la APROXIMADA viene en el propio partido (rejilla de ~1 km) y la ve
  //     cualquiera: es la que permite descubrirlo en listas, mapa y filtros.
  //
  // Un partido normal no tiene esta división: su ubicación es exacta y
  // pública, y por eso entra por la misma puerta que la exacta.
  const cargandoUbicacion = protegida && ubicacionProtegida === 'cargando';
  const ubicacionExacta = protegida
    ? (cargandoUbicacion ? null : ubicacionProtegida)
    : { direccion: match?.direccion, latitud: match?.latitud, longitud: match?.longitud };
  const hayExacta = ubicacionExacta?.latitud != null && ubicacionExacta?.longitud != null;

  // Para pintar y medir se usa la exacta si la hay, y si no la aproximada. La
  // distancia se calcula igual —conviene saber si el partido queda lejos—,
  // pero cuando sale de la aproximada hay que decir que lo es.
  const ubicacion = hayExacta
    ? ubicacionExacta
    : { direccion: null, latitud: match?.latitud, longitud: match?.longitud };
  const hayCoordenadas = ubicacion?.latitud != null && ubicacion?.longitud != null;
  const distanciaAproximada = !hayExacta && esUbicacionAproximada(match);

  const distanceKm =
    userCoords && hayCoordenadas
      ? haversineKm(userCoords, {
          lat: Number(ubicacion.latitud),
          lng: Number(ubicacion.longitud),
        })
      : null;

  /*
    Vocabulario de cupos en este backend (verificado contra la base):
    `cupos_totales` son las plazas OFRECIDAS a otros jugadores, no la capacidad
    de la cancha, y el organizador no consume una. Por eso el plantel
    (`confirmed`, que incluye al organizador) y la aritmética de cupos son dos
    cuentas distintas y no se pueden mezclar.
  */

  const total = match?.cupos_totales ?? 0;
  const libres = match?.cupos_disponibles ?? 0;
  const tomados = Math.max(0, total - libres);
  // Un partido cancelado no se califica: la cancelación conserva las
  // confirmaciones de GPS, así que sin esta regla el detalle ofrecía evaluar a
  // los compañeros de un partido que no se jugó. La regla vive en
  // `matchRules` y la exige también el servidor (migración 124).
  const canRate = puedeCalificar(match, myAttendee, ahora);
  // La ventana es la que acepta `confirm_attendance_gps`: media hora antes y
  // hasta media hora después del término. Ofrecerla solo «durante el partido»
  // dejaba sin botón a quien ya estaba en la cancha 15 minutos antes.
  const canConfirmGps =
    !!myAttendee &&
    myAttendee.estado === 'inscrito' &&
    match?.estado !== 'cancelado' &&
    enVentanaGps(match, ahora);
  const chatOpen = isOrganizer || (!!myAttendee && myAttendee.estado !== 'pendiente');

  // ----------------------------------------------------------- acciones

  const say = (tone, title, text = '') => {
    const aviso = { tone, title, text };
    setFeedback(aviso);
    // El aviso sale arriba de todo y los botones están fijos abajo: con la
    // página bajada, ni el resultado ni el error se veían.
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    // Sólo se borra a sí mismo: el de un éxito viejo borraba el error nuevo.
    if (tone === 'success') setTimeout(() => setFeedback((f) => (f === aviso ? null : f)), 5000);
  };

  // Aviso que deja otra pantalla al volver acá (p. ej. «Mi cupo» o «Mi
  // solicitud» tras salir o cancelar): se muestra una vez y se borra, para
  // que no reaparezca al recargar.
  const avisoAlVolver = route?.params?.aviso;
  useEffect(() => {
    if (!avisoAlVolver) return;
    say(avisoAlVolver.tone, avisoAlVolver.title, avisoAlVolver.text);
    navigation.setParams({ aviso: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avisoAlVolver]);

  const guard = async (fn) => {
    if (busy || busyRef.current) return;
    if (!online) {
      say('error', 'Sin conexión', 'Esta acción necesita red. Vuelve a intentarlo al reconectar.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const doJoin = () =>
    guard(async () => {
      const res = await joinMatch(matchId);
      if (!res?.ok) {
        // La hoja es un Modal: sin cerrarla, el aviso queda detrás.
        setSheet(null);
        say('error', 'No pudimos confirmar tu cupo', res?.reason || 'Intenta de nuevo.');
        return;
      }
      setSheet(null);
      setChecks({ llegar: false, cuota: false, aviso: false });
      say('success', 'Cupo confirmado', 'Ya estás en la lista. El chat del partido quedó habilitado.');
      await load();
    });

  // Toma uno de los asientos reservados con el link de invitación.
  const doTomarAsiento = () =>
    guard(async () => {
      const m = mensajeDelLink(await tomarAsientoReservado(matchId, invToken));
      if (m.tono === 'ok') {
        say('success', m.texto, 'El chat del partido quedó habilitado.');
        navigation.setParams({ inv: undefined });
      } else {
        say('error', m.tono === 'aviso' ? 'Sin asientos reservados' : 'No pudimos darte el asiento', m.texto);
        // Un link que ya no sirve no se vuelve a ofrecer; uno que falló por red, sí.
        if (!m.reintentar) navigation.setParams({ inv: undefined });
      }
      await load();
    });

  const doRequest = () =>
    guard(async () => {
      const res = await requestJoinMatch(matchId);
      if (!res?.ok) {
        say('error', 'No pudimos enviar tu solicitud', res?.reason || 'Intenta de nuevo.');
        return;
      }
      say('success', 'Solicitud enviada', 'El organizador la revisará y te avisamos.');
      await load();
      navigation.navigate('MatchRequestStatus', { matchId });
    });

  const doCancelRequest = () =>
    guard(async () => {
      const res = await cancelMyJoinRequest(matchId);
      if (!res?.ok) {
        say('error', 'No pudimos cancelar la solicitud', res?.reason || res?.error?.message || 'Intenta de nuevo.');
        return;
      }
      say('success', 'Solicitud cancelada', 'Puedes volver a pedir cupo si te decides.');
      await load();
    });

  const doJoinWaitlist = () =>
    guard(async () => {
      const res = await joinWaitlist(matchId);
      if (!res?.ok) {
        // La hoja es un Modal: sin cerrarla, el aviso queda detrás.
        setSheet(null);
        say('error', 'No pudimos anotarte en la lista', res?.reason || 'Intenta de nuevo.');
        return;
      }
      say(
        'success',
        `Estás en la lista de espera · N° ${res.posicion}`,
        `Si se libera un cupo te avisamos y tienes ${WAITLIST_CONFIRM_MINUTES} min para confirmar.`
      );
      await load();
    });

  const doLeaveWaitlist = () =>
    guard(async () => {
      const res = await leaveWaitlist(matchId);
      if (!res?.ok) {
        say('error', 'No pudimos sacarte de la lista', res?.reason || res?.error?.message || 'Intenta de nuevo.');
        return;
      }
      say('success', 'Saliste de la lista de espera', `Esto no afecta tu ${nombreTS}.`);
      await load();
    });


  const doLeave = () =>
    guard(async () => {
      const res = await leaveMatchPenalized(matchId);
      if (!res?.ok) {
        // La hoja es un Modal: sin cerrarla, el aviso queda detrás.
        setSheet(null);
        say('error', 'No pudimos sacarte del partido', res?.reason || res?.error?.message || '');
        return;
      }
      setSheet(null);
      const pts = res.penalty ?? (ts ? 0 : leavePenaltyFor(match.hora));
      say(
        'success',
        'Saliste del partido',
        pts > 0
          ? `Se liberó tu cupo y avisamos al grupo. Tu ${nombreTS} bajó ${pts} ${pts === 1 ? 'punto' : 'puntos'}.`
          : `Se liberó tu cupo y avisamos al grupo. Sin efecto en tu ${nombreTS}.`
      );
      await load();
    });

  const doSwap = () =>
    guard(async () => {
      if (!conflict) return;
      const res = isOrganizerOf(conflict)
        ? await cancelMatchAndJoin(conflict.matchId, matchId)
        : await swapMatch(conflict.matchId, matchId);
      if (!res?.ok) {
        say('error', 'No pudimos cambiarte de partido', res?.reason || res?.error?.message || '');
        return;
      }
      const dejo = isOrganizerOf(conflict) ? 'Cancelaste tu partido.' : 'Saliste del anterior.';
      say(
        'success',
        res.pending ? 'Solicitud enviada' : 'Te cambiaste de partido',
        `${
          res.pending
            ? `${dejo} El organizador debe aceptarte.`
            : `${dejo} Ya estás dentro de este.`
        } ${fraseCostoCambio(res.penalty, nombreTS)}`
      );
      await load();
    });

  const doConfirmGps = () =>
    guard(async () => {
      const res = await confirmAttendanceWithGPS(matchId);
      if (!res?.ok) {
        say('error', 'No pudimos confirmar tu asistencia', res?.reason || '');
        return;
      }
      const dicho = textoConfirmacionGps(res);
      say('success', dicho.titulo, dicho.detalle);
      await load();
    });

  const openDirections = () => {
    // Sólo con la EXACTA: llevar a alguien al centro de una celda de un
    // kilómetro no es «cómo llegar», y además sería enseñar por el mapa lo
    // que no se enseña escrito.
    // `soloPunto`: sin la exacta no hay enlace (ni búsqueda por el nombre).
    const url = enlaceComoLlegar(
      {
        latitud: ubicacionExacta?.latitud,
        longitud: ubicacionExacta?.longitud,
        nombre: match.cancha_nombre || 'Cancha',
      },
      Platform.OS,
      { soloPunto: true }
    );
    if (!url) return;
    Linking.openURL(url).catch(() => {});
  };

  // Gestionar es sólo del organizador: a los demás se les muestra el plantel.
  const verJugadores = () => {
    if (isOrganizer) navigation.navigate('ManageMatch', { matchId, tab: 'confirmados' });
    else setSheet('plantel');
  };

  const openChat = () => {
    if (!chatOpen) return;
    navigation.navigate('ChatThread', {
      threadKey: 'match:' + matchId,
      title: match?.titulo || 'Partido',
      subtitle: [match?.cancha_nombre, match?.comuna].filter(Boolean).join(' · '),
    });
  };

  // `iAmHost` es el nombre que manda `get_schedule_conflict` (migración 104).
  const isOrganizerOf = (c) => !!c?.iAmHost;

  // Cambiarse de partido deja (o CANCELA, si lo organiza él) el anterior: no
  // puede pasar al primer toque. Antes «Cambiarme a este partido» llamaba a
  // `doSwap` directo y un organizador cancelaba su propio partido con
  // inscritos sin ningún aviso (auditoría de flujos, 2026-12-20).
  // Salirse o cancelar para cambiarse cuesta puntaje: se dice ANTES. Con
  // TrueScore el número lo da el servidor; si no contesta, no se sigue.
  const pedirCambio = () => guard(async () => {
    if (!conflict) return;
    let puntos = isOrganizerOf(conflict)
      ? COSTO_CAMBIO_SIN_TRUESCORE.cancelar
      : COSTO_CAMBIO_SIN_TRUESCORE.salir;
    if (ts) {
      const { estado, costo: c, error } = estadoCostoSalida(await getCostoSalida(conflict.matchId));
      if (estado !== 'listo') {
        say('error', 'No pudimos calcular el costo', error || 'Intenta de nuevo.');
        return;
      }
      puntos = c.puntos;
    }
    const costoTexto = fraseCostoCambio(puntos, nombreTS);
    const titulo = conflict.titulo ? `«${conflict.titulo}»` : 'tu otro partido';
    // Con aprobación manual acá sólo se gana una solicitud, y el cupo de allá
    // se pierde igual: hay que decirlo antes, no después.
    const manual = match.aprobacion === 'manual';
    const ojo = manual
      ? ' OJO: acá quedas sólo con una solicitud. Si el organizador no te acepta, te quedas sin ninguno de los dos.'
      : '';
    if (isOrganizerOf(conflict)) {
      confirmar(
        `¿Cancelar ${titulo}?`,
        `Organizas ${titulo} a esa misma hora. Para ${manual ? 'pedir cupo' : 'entrar'} acá lo vamos a CANCELAR: se avisa a todos los inscritos y pierden su cupo.${ojo} ${costoTexto} Esto no se puede deshacer.`,
        doSwap,
        { confirmar: manual ? 'Cancelarlo y pedir cupo' : 'Cancelar mi partido y unirme', cancelar: 'Quedarme como estoy' }
      );
      return;
    }
    confirmar(
      manual ? '¿Salir y pedir cupo acá?' : '¿Cambiarte de partido?',
      `Vas a salir de ${titulo} para ${manual ? 'pedir cupo en este' : 'entrar a este'}. Tu cupo allá se libera y puede tomarlo otra persona.${ojo} ${costoTexto}`,
      doSwap,
      { confirmar: manual ? 'Salir y pedir cupo' : 'Salir y cambiarme', cancelar: 'Quedarme como estoy' }
    );
  });

  const onCta = () => {
    switch (cta?.kind) {
      case 'gestionar':
        navigation.navigate('ManageMatch', { matchId });
        break;
      case 'nomina_club':
        navigation.navigate('ClubMatchRoster', { matchId });
        break;
      case 'unirme':
        if (cta.asiento) {
          doTomarAsiento();
          return;
        }
        if (conflict) {
          pedirCambio();
          return;
        }
        setSheet('join');
        break;
      case 'solicitar':
        if (conflict) {
          pedirCambio();
          return;
        }
        doRequest();
        break;
      case 'espera':
        setSheet('waitlist');
        break;
      case 'tomar_cupo':
        // Con otro partido a esa hora, unirse directo lo rechaza el servidor y
        // el turno se pierde: se ofrece el cambio, igual que en «Unirme».
        if (conflict) {
          pedirCambio();
          return;
        }
        if (cta.via === 'solicitar') doRequest();
        else doJoin();
        break;
      case 'en_espera':
        doLeaveWaitlist();
        break;
      case 'pendiente':
        navigation.navigate('MatchRequestStatus', { matchId });
        break;
      case 'confirmado':
        navigation.navigate('MatchSpot', { matchId });
        break;
      default:
        break;
    }
  };

  // ------------------------------------------------------------- render

  if (loading) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <View style={styles.topBar}>
            <IconButton icon={ArrowLeft} onPress={() => goBackOrPartidos(navigation)} accessibilityLabel="Volver" />
          </View>
          <LoadingDetail />
        </SafeAreaView>
      </View>
    );
  }

  if (!match) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <View style={styles.topBar}>
            <IconButton icon={ArrowLeft} onPress={() => goBackOrPartidos(navigation)} accessibilityLabel="Volver" />
          </View>
          {/* Un partido que ya no existe no es un error de carga: no ofrecemos
              reintentar, ofrecemos salida. */}
          {/^Este partido no existe/.test(loadError?.message || '') ? (
            <ErrorState
              icon={CalendarX}
              title="Este partido ya no está disponible"
              detail={loadError.message}
              actionLabel="Buscar otros partidos"
              onAction={() => irAPestana(navigation, 'SearchTab')}
            />
          ) : (
            <ErrorState
              onRetry={() => {
                setLoading(true);
                load();
              }}
              detail={loadError?.message}
            />
          )}
        </SafeAreaView>
      </View>
    );
  }

  const estado = estadoLabel(match, ahora);
  const modalidad = modalidadLabel(match);
  const closed = ['cancelado', 'finalizado'].includes(match.estado) || hasFinished(match);
  const contador = contadorDeJugadores(match);
  const asistencia = plazoDeAsistencia(match, {
    horas: ts ? Number(ajustesTS.confirmacion_plazo_horas) || 24 : ATTENDANCE_WINDOW_HOURS,
    ahora,
  });
  const heroColors = closed || libres <= 0 ? C.heroNeutral : C.hero;

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingBottom: 24 }}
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
        {/* ---------------- Hero ---------------- */}
        <LinearGradient colors={heroColors} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }}>
          <SafeAreaView edges={['top']}>
            <View style={styles.heroBar}>
              <IconButton icon={ArrowLeft} onPress={() => goBackOrPartidos(navigation)} accessibilityLabel="Volver" />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <IconButton icon={Share2} onPress={() => setSheet('share')} accessibilityLabel="Compartir" />
                {/* Reportar el partido (migración 186): quien tiene cuenta y no lo organiza. */}
                {myId && !isOrganizer && match.id_organizador !== myId ? (
                  <IconButton icon={Flag} onPress={() => setSheet('report')} accessibilityLabel="Reportar partido" />
                ) : null}
                {isOrganizer ? (
                  <IconButton
                    icon={Settings2}
                    onPress={() => navigation.navigate('ManageMatch', { matchId })}
                    accessibilityLabel="Gestionar partido"
                  />
                ) : null}
              </View>
            </View>

            <View style={styles.heroBody}>
              <View style={styles.badgeRow}>
                {modalidad ? <Tag label={modalidad} tone="green" /> : null}
                {categoriaLabel(match.categoria) ? <Tag label={categoriaLabel(match.categoria)} tone="green" /> : null}
                {nivelVisible(match) ? <Tag label={nivelLabel(match.nivel)} tone="solid" /> : null}
                <View style={{ flex: 1 }} />
                <Tag
                  label={isOrganizer && match.estado !== 'cancelado' ? 'Organizas tú' : estado.label}
                  tone={
                    isOrganizer && match.estado !== 'cancelado'
                      ? 'solid'
                      : estado.tone === 'green'
                      ? 'green'
                      : estado.tone === 'gold'
                      ? 'gold'
                      : estado.tone === 'danger'
                      ? 'danger'
                      : 'solid'
                  }
                />
              </View>

              <Text style={styles.heroTitle}>{match.titulo}</Text>

              <View style={styles.heroRow}>
                <Calendar color={closed ? C.textSecondary : C.green} size={15} strokeWidth={2} />
                <Text style={styles.heroWhen}>
                  {capitalize(formatFechaLarga(match.hora))} · {timeOf(match.hora)}
                </Text>
              </View>
              <View style={styles.heroRow}>
                <MapPin color={C.textSecondary} size={15} strokeWidth={2} />
                <Text style={styles.heroPlace} numberOfLines={2}>
                  {[match.cancha_nombre, match.comuna].filter(Boolean).join(' · ')}
                  {distanceKm != null ? ` · ${fmtKm(distanceKm)}` : ''}
                </Text>
              </View>
            </View>
          </SafeAreaView>
        </LinearGradient>

        <View style={styles.body}>
          {/* La portada que sube el organizador, para los del partido. */}
          {match.foto_url && (isOrganizer || yaEstoy) ? (
            <Image
              source={{ uri: match.foto_url }}
              style={styles.portada}
              resizeMode="cover"
              accessibilityLabel="Portada del partido"
            />
          ) : null}

          {/* Sin conexión */}
          {fromCache && !online ? <OfflineNotice at={fromCache} onRetry={load} /> : null}

          {/* Feedback de acciones */}
          {feedback ? (
            <Callout
              tone={feedback.tone === 'success' ? 'green' : 'danger'}
              icon={feedback.tone === 'success' ? CheckCircle2 : AlertCircle}
              title={feedback.title}
              text={feedback.text}
              onPress={() => setFeedback(null)}
            />
          ) : null}

          {/* Llegó con el link de invitación y todavía no tiene asiento */}
          {ofreceAsiento ? (
            <Card style={{ gap: 10 }}>
              <View>
                <Text style={styles.orgName}>Te guardaron un asiento</Text>
                <Text style={[styles.metaText, { marginTop: 3 }]}>
                  Este link es para los jugadores que el organizador ya tiene confirmados. Toma tu asiento
                  y quedas dentro del partido.
                </Text>
              </View>
              <PrimaryButton label="Tomar mi asiento" onPress={doTomarAsiento} loading={busy} disabled={busy} height={46} />
            </Card>
          ) : null}

          {/* Organizador: solicitudes por revisar */}
          {isOrganizer && pendingRequests.length > 0 ? (
            <Callout
              tone="green"
              icon={ListChecks}
              title={`${pendingRequests.length} ${pendingRequests.length === 1 ? 'solicitud' : 'solicitudes'} por revisar`}
              text="Toca para aceptar o rechazar jugadores"
              onPress={() => navigation.navigate('ManageMatch', { matchId, tab: 'solicitudes' })}
            />
          ) : null}

          {/* Cancelado: motivo visible */}
          {match.estado === 'cancelado' ? (
            <Callout
              tone="danger"
              icon={AlertCircle}
              title={tituloDeCancelado(match, { organizo: isOrganizer })}
              text={
                match.motivo_cancelacion
                  ? `Motivo: ${match.motivo_cancelacion}`
                  : 'No dejó un motivo. El chat quedó en solo lectura.'
              }
            />
          ) : null}

          {/* Terminado: se dice arriba y no a media página. */}
          {block?.code === 'finalizado' ? (
            <Callout
              tone="neutral"
              icon={Clock}
              title="Este partido ya terminó"
              text={
                esDeClubes
                  ? textoDePartidoDeClubTerminado(myAttendee)
                  : isOrganizer
                  ? asistencia?.texto
                  : cta?.kind === 'jugado'
                  ? textoDeMiPartidoTerminado(myAttendee, {
                    abierta: !!asistencia?.abierta,
                    pide: match.pedir_asistencia !== false,
                  })
                  : 'Busca otro partido abierto cerca de ti.'
              }
            />
          ) : null}

          {reclamo ? (
            <AltRow
              icon={Info}
              title={reclamo.titulo}
              sub={reclamo.detalle}
              onPress={() => navigation.navigate('TrustScoreHistory')}
            />
          ) : null}

          {/* Aprobación manual */}
          {match.aprobacion === 'manual' && !isOrganizer && !myAttendee && match.estado === 'abierto' && !yaNoSeEntra ? (
            <Callout
              tone="gold"
              icon={ShieldCheck}
              title="El organizador revisa cada solicitud"
              text={`Tu cupo no queda reservado hasta que ${organizer?.username ? '@' + organizer.username : 'el organizador'} lo acepte. Te avisamos por notificación.`}
            />
          ) : null}

          {/* Completo */}
          {/* Un partido lleno pasa a `lleno`: con sólo `abierto` no salía nunca. */}
          {libres <= 0 && ['abierto', 'lleno'].includes(match.estado) && !yaNoSeEntra
            && !myAttendee && !myWaitlist && !isOrganizer && !usaNominaClub ? (
            <Callout
              tone="neutral"
              icon={Users}
              title={contador ? `Partido completo: ${contador.texto}` : `Los ${total} cupos están tomados`}
              text={`Puedes entrar a la lista de espera: si alguien libera su cupo, te avisamos y tienes ${WAITLIST_CONFIRM_MINUTES} min para confirmar.`}
            />
          ) : null}

          {/* Choque de horario */}
          {conflict && !myAttendee && !isOrganizer && !yaNoSeEntra ? (
            <Callout
              tone="gold"
              icon={Clock}
              title="Ya tienes un partido a esta hora"
              text={
                cta?.kind === 'espera'
                  ? `Estás en «${conflict.titulo}». Anotarte en la lista no te saca de ese; si te toca un cupo acá, tendrás que elegir uno.`
                  : sinCambio
                  || (cta?.asiento
                    ? `Estás en «${conflict.titulo}». Para tomar este asiento, primero tienes que salirte de ese.`
                    : isOrganizerOf(conflict)
                    ? `Organizas «${conflict.titulo}». Para entrar acá tendrías que cancelarlo.`
                    : `Estás en «${conflict.titulo}». Para entrar acá tendrías que salirte de ese.`)
              }
            />
          ) : null}

          {/* Celdas de resumen */}
          <View style={styles.stats}>
            <StatCell
              value={
                esDeClubes && match.cupos_por_club != null
                  ? String(match.cupos_por_club)
                  : contador
                  ? contador.texto
                  : libres <= 0
                  ? '0'
                  : String(libres)
              }
              label={esDeClubes && match.cupos_por_club != null ? 'POR CLUB' : contador ? 'JUGADORES' : 'CUPOS'}
              highlight={libres > 0 && !closed}
            />
            <StatCell value={cuotaLabel(match.precio_cuota)} label={esDeClubes ? 'POR EQUIPO' : 'CUOTA'} />
            <StatCell value={`${match.duracion_min ?? 90}'`} label="DURACIÓN" />
            <StatCell
              value={trustLabel(match)}
              label={ts ? 'TRUESCORE' : 'TRUST'}
              small={(match.min_trust_score ?? 0) === 0}
              highlight={(match.min_trust_score ?? 0) > 0}
            />
          </View>

          {/* Partido de clubes: quiénes se enfrentan y cómo se reparten los
              cupos. Va antes de «Ubicación» porque en este partido lo primero
              que se quiere saber es contra quién se juega. */}
          {esDeClubes ? (
            <Section label="Partido de clubes">
              <Card>
                <View style={styles.clubesRow}>
                  <ClubLado club={clubes.local} etiqueta="LOCAL" />
                  {resultado?.estado === 'confirmado' ? (
                    <Text
                      style={[styles.clubesVs, styles.clubesMarcador]}
                      numberOfLines={1}
                      accessibilityLabel={`Resultado final: ${clubes.local.nombre} ${resultado.goles_local}, ${clubes.visitante.nombre} ${resultado.goles_visitante}`}
                    >
                      {resultado.goles_local} - {resultado.goles_visitante}
                    </Text>
                  ) : (
                    <Text style={styles.clubesVs}>VS</Text>
                  )}
                  <ClubLado club={clubes.visitante} etiqueta="VISITANTE" />
                </View>
                <View style={{ height: 10 }} />
                <DetailRow
                  label="Cupos"
                  value={cuposLabelClubes(match, misClubIds, { inscritosDeMiClub })}
                />
                <DetailRow
                  label="Inscripción"
                  value={
                    match.metodo_inscripcion === 'seleccion_admin'
                      ? 'La elige el administrador de cada club'
                      : 'Por orden de llegada'
                  }
                  last
                />
                {/* La nómina vive en su propia pantalla: son dos listas con
                    dos conteos, y meterlas acá dentro obligaría a elegir cuál
                    se ve entera. Sólo se ofrece a quien es de alguno de los
                    dos clubes — al resto, la RLS le devolvería cero filas. */}
                {match.cupos_por_club != null && soyDeAlgunClub(match, misClubIds) && (
                  <>
                    <View style={{ height: 12 }} />
                    <SurfaceButton
                      label="Ver nómina del partido"
                      icon={Users}
                      height={44}
                      onPress={() => navigation.navigate('ClubMatchRoster', { matchId: match.id })}
                    />
                  </>
                )}

                {/* LA CANCHA DEL DESAFÍO. Si el recinto trabaja con FutFinder,
                    acá se reserva y se paga entre los dos capitanes: cada club
                    pone la mitad de su partido. Solo se le ofrece a quien
                    dirige el club LOCAL —es el anfitrión, y quien reserve paga
                    su mitad— y el capitán del otro club queda invitado solo.
                    El botón desaparece en cuanto hay una reserva viva. */}
                {/* El servidor mira el estado, no el reloj: a un partido ya
                    empezado o jugado le seguía ofreciendo reservar. */}
                {cancha?.puedoReservar && !yaNoSeEntra ? (
                  <>
                    <View style={{ height: 12 }} />
                    <SurfaceButton
                      label="Reservar la cancha en FutFinder"
                      icon={CalendarDays}
                      height={44}
                      onPress={() => {
                        guardarIntencion({
                          matchId: match.id,
                          titulo: match.titulo,
                          clubRival: cancha.clubRival,
                          capitanRival: cancha.capitanRivalNombre,
                          horaPartido: cancha.horaPartido,
                        });
                        // La pestaña vive dentro de `Main`, y además hay que
                        // sacar el detalle de la pila: cambiarla dejando esta
                        // pantalla encima hace que el botón parezca no hacer
                        // nada, porque la pestaña cambia DEBAJO de lo que se ve.
                        irAPestana(navigation, 'ReservasTab');
                      }}
                    />
                    <Text style={styles.canchaAyuda}>
                      Se divide entre los dos capitanes
                      {cancha.capitanRivalNombre ? ` · @${cancha.capitanRivalNombre} pone la otra mitad` : ''}
                    </Text>
                  </>
                ) : cancha?.reservaId && !cancha.puedoVerReserva ? (
                  <Text style={styles.canchaAyuda}>
                    {cancha.reservaEstado === 'confirmada'
                      ? 'La cancha ya está reservada. El detalle del pago lo ven los dos capitanes.'
                      : 'La reserva de la cancha está en curso: falta que paguen los dos capitanes.'}
                  </Text>
                ) : cancha?.reservaId ? (
                  <>
                    <View style={{ height: 12 }} />
                    <SurfaceButton
                      label="Ver la cancha reservada"
                      icon={CalendarDays}
                      height={44}
                      onPress={() => navigation.navigate('ArmarReserva', { reservaId: cancha.reservaId })}
                    />
                  </>
                ) : null}
              </Card>
            </Section>
          ) : null}

          {/* Ubicación */}
          <Section label="Ubicación">
            <Card padded={false} style={{ overflow: 'hidden' }}>
              <View style={{ padding: 13, gap: 8 }}>
                <View>
                  <Text style={styles.cardTitle}>{match.cancha_nombre}</Text>
                  {/* La calle y el número de un partido de clubes NO están en
                      `matches`: viven en `club_match_locations`, y la RLS sólo
                      los entrega a los integrantes de los dos clubes. Si aquí
                      no hay dirección es porque el servidor no la dio. La
                      comuna y la región sí son públicas: hacen falta para
                      saber si el partido queda cerca. */}
                  {ubicacion?.direccion ? (
                    <Text style={styles.cardSub}>{direccionCorta(ubicacion.direccion, match.cancha_nombre)}</Text>
                  ) : (
                    <Text style={styles.cardSub}>
                      {[match.comuna, match.region].filter(Boolean).join(' · ')}
                    </Text>
                  )}
                  {cargandoUbicacion ? (
                    <Text style={styles.cardSub}>Buscando la dirección exacta…</Text>
                  ) : protegida && !veDireccion ? (
                    <Text style={styles.cardSub}>
                      Ubicación aproximada. La dirección exacta la ven los integrantes de los dos
                      clubes.
                    </Text>
                  ) : protegida && !hayExacta ? (
                    <Text style={styles.cardSub}>
                      Ubicación aproximada: no pudimos cargar la dirección exacta. Desliza para
                      reintentar.
                    </Text>
                  ) : null}
                </View>
                {distanceKm != null ? (
                  <View style={styles.metaRow}>
                    <Text style={styles.metaText}>
                      {distanciaAproximada ? 'A unos ' : 'A '}
                      {fmtKm(distanceKm)} de ti
                    </Text>
                    <View style={styles.metaDot} />
                    <Text style={styles.metaText}>{match.comuna}</Text>
                  </View>
                ) : null}
                <SurfaceButton
                  label={cargandoUbicacion ? 'Cargando ubicación…' : 'Cómo llegar'}
                  icon={Navigation}
                  onPress={openDirections}
                  height={44}
                  disabled={!hayExacta}
                />
                {/* «Cómo llegar» necesita la EXACTA. Sin ella hay dos motivos
                    posibles y conviene no confundirlos: que no me corresponda
                    verla, o que el partido no tenga ninguna guardada. */}
                {!hayExacta && !cargandoUbicacion && protegida && !veDireccion ? (
                  <Note>
                    Te mostramos la zona aproximada. Únete a alguno de los dos clubes para ver la
                    dirección exacta y cómo llegar.
                  </Note>
                ) : !hayExacta && !cargandoUbicacion ? (
                  <Note>Este partido no tiene coordenadas guardadas, así que no podemos abrir el mapa.</Note>
                ) : null}
              </View>
            </Card>
          </Section>

          {/* Detalles */}
          <Section label="Detalles del partido">
            <Card style={{ paddingVertical: 4, paddingHorizontal: 13 }}>
              {/* Modalidad, nivel y duración ya están en las etiquetas y
                  las celdas de arriba: acá iban repetidos. */}
              <DetailRow
                label="Inscripción"
                value={match.aprobacion === 'manual' ? 'Manual' : 'Inmediata'}
                tone={match.aprobacion === 'manual' ? 'gold' : 'green'}
              />
              {(match.min_trust_score ?? 0) > 0 ? (
                <DetailRow label={`${nombreTS} mínimo`} value={trustLabel(match)} />
              ) : null}
              <DetailRow label="Rango de edad" value={edadLabel(match)} />
              <DetailRow
                label="Cuota"
                value={
                  esDeClubes
                    ? cuotaPorEquipoLabel(match.precio_cuota)
                    : Number(match.precio_cuota) === 0
                      ? 'Gratis'
                      : `${cuotaLabel(match.precio_cuota)} por jugador`
                }
                last
              />
            </Card>
            {/* Con cuota 0 la nota hablaba de pagar algo que no existe. */}
            {Number(match.precio_cuota) > 0 ? <Note>
              {esDeClubes
                ? 'Cada club paga la cuota completa, vengan los jugadores que vengan. Cómo se reparte dentro del equipo lo define cada club. FutFinder no procesa pagos.'
                : 'La cuota se acuerda y paga directamente con el organizador. FutFinder no procesa pagos.'}
            </Note> : null}
          </Section>

          {/* Organizador */}
          {organizer && !usaNominaClub ? (
            <Section label="Organizador">
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                <Avatar url={organizer.foto_url} name={organizer.username} size={44} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.orgName} numberOfLines={1}>
                    @{organizer.username}
                  </Text>
                  <View style={styles.metaRow}>
                    <TrueScoreChip score={organizer.trust_score} conNivel />
                    {organizer.comuna ? (
                      <>
                        <View style={styles.metaDot} />
                        <Text style={styles.metaText}>{organizer.comuna}</Text>
                      </>
                    ) : null}
                  </View>
                </View>
                {organizer.user_id !== myId && !organizer.perfil_oculto ? (
                  <Pressable
                    onPress={() => navigation.navigate('UserProfile', { userId: organizer.user_id })}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.smallBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={styles.smallBtnText}>Ver perfil</Text>
                  </Pressable>
                ) : null}
                {chatOpen ? (
                  <Pressable
                    onPress={openChat}
                    accessibilityRole="button"
                    accessibilityLabel="Abrir el chat del partido"
                    style={({ pressed }) => [styles.chatBtn, pressed && { opacity: 0.8 }]}
                  >
                    <MessageSquare color={C.green} size={16} strokeWidth={2} />
                  </Pressable>
                ) : null}
              </Card>
              {!chatOpen ? (
                <Note>
                  El chat del partido se abre cuando tu cupo esté confirmado. Así el grupo queda
                  solo entre quienes van a jugar.
                </Note>
              ) : null}
            </Section>
          ) : null}

          {/* Jugadores */}
          {!usaNominaClub && contador ? (
            <Section label="Jugadores" right={yaNoSeEntra ? undefined : contador.completo ? 'Completo' : contador.resto}>
              <AsientosDelPartido
                match={match}
                nomina={attendees}
                miId={myId}
                cerrado={yaNoSeEntra}
                guardados={cuposGuardados(waitlist, myId, ahora)}
                version={version}
                onVerPerfil={(userId) => navigation.navigate('UserProfile', { userId })}
                onUnirme={!closed && (cta?.kind === 'unirme' || cta?.kind === 'solicitar') ? onCta : undefined}
                etiquetaUnirme={cta?.kind === 'solicitar' ? 'Solicitar cupo' : 'Unirme'}
              />
              {chatOpen || isOrganizer || pendingRequests.length > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text style={[styles.metaText, { flex: 1 }]}>
                    {pendingRequests.length > 0 && (isOrganizer || match.aprobacion === 'manual')
                      ? `${pendingRequests.length} ${pendingRequests.length === 1 ? 'solicitud' : 'solicitudes'} en revisión`
                      : ''}
                  </Text>
                  {chatOpen || isOrganizer ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => verJugadores()}
                      hitSlop={8}
                    >
                      <Text style={styles.link}>{isOrganizer && match.estado !== 'cancelado' ? 'Gestionar asientos' : 'Ver jugadores'}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </Section>
          ) : null}

          {!usaNominaClub && !contador ? <Section
            label="Jugadores"
            right={`${confirmed.length} en el plantel`}
          >
            <Card style={{ gap: 11 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flexDirection: 'row' }}>
                  {confirmed.slice(0, 5).map((a, i) => (
                    <View key={a.user_id} style={{ marginLeft: i === 0 ? 0 : -9 }}>
                      <Avatar url={a.foto_url} name={a.username} size={32} ring />
                    </View>
                  ))}
                  {libres > 0 && !yaNoSeEntra ? (
                    <View style={[styles.ghostAvatar, { marginLeft: confirmed.length ? -9 : 0 }]}>
                      <Text style={styles.ghostAvatarText}>+{libres}</Text>
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1 }} />
                {chatOpen || isOrganizer ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => verJugadores()}
                    hitSlop={8}
                  >
                    <Text style={styles.link}>Ver jugadores</Text>
                  </Pressable>
                ) : null}
              </View>
              <ProgressBar ratio={total ? tomados / total : 0} />
              <Text style={styles.metaText}>
                {yaNoSeEntra
                  ? `${tomados} de ${total} cupos tomados`
                  : libres > 0
                  ? `${tomados} de ${total} cupos tomados · ${libres === 1 ? 'queda' : 'quedan'} ${libres}`
                  : `Los ${total} cupos están tomados`}
                {pendingRequests.length > 0 && (isOrganizer || match.aprobacion === 'manual')
                  ? ` · ${pendingRequests.length} ${pendingRequests.length === 1 ? 'solicitud' : 'solicitudes'} en revisión`
                  : ''}
              </Text>
            </Card>
          </Section> : null}

          {/* Reclamos de asistencia (TrueScore fase 2) */}
          {!usaNominaClub ? <ReclamosDelPartido matchId={matchId} attendees={attendees} /> : null}

          {/* Lista de espera */}
          {!usaNominaClub && waitlist.length > 0 ? (
            <Section label="Lista de espera" right={`${waitlist.length} en espera`}>
              <Card style={{ paddingVertical: 4, paddingHorizontal: 13 }}>
                {waitlist.map((w, i) => (
                  <View
                    key={w.id}
                    style={[styles.wlRow, i === waitlist.length - 1 && { borderBottomWidth: 0 }]}
                  >
                    <Text style={styles.wlPos}>{w.posicion}</Text>
                    <Avatar url={w.foto_url} name={w.username} size={28} />
                    <Text style={styles.wlName} numberOfLines={1}>
                      @{w.username}
                      {w.user_id === myId ? ' · tú' : ''}
                    </Text>
                    {w.prioridad ? <Tag label="Prioridad" tone="green" /> : null}
                    <TrueScoreChip score={w.trust_score} />
                  </View>
                ))}
              </Card>
            </Section>
          ) : null}

          {/* Requisitos: para entrar, así que desde el inicio ya no van. */}
          {yaNoSeEntra ? null : <Section label="Requisitos">
            <Card style={{ gap: 10 }}>
              {/* Entre clubes la nómina la arma cada club: ni puntaje mínimo, ni
                  asistencia por GPS, ni descuento por salirse. */}
              {usaNominaClub ? (
                <Requisito text="Juegan los integrantes de los dos clubes" />
              ) : (
                <Requisito
                  {...marcaDeRequisito(cumpleTS)}
                  text={
                    (match.min_trust_score ?? 0) > 0
                      ? `${nombreTS} ${match.min_trust_score} o más`
                      : `Sin ${nombreTS} mínimo — cualquiera puede unirse`
                  }
                />
              )}
              <Requisito
                {...marcaDeRequisito(cumpleEdad)}
                text={
                  match.edad_min != null || match.edad_max != null
                    ? `Jugadores de ${edadLabel(match).toLowerCase()}`
                    : 'Sin restricción de edad'
                }
              />
              {!usaNominaClub && match.pedir_asistencia !== false ? (
                <Requisito ok text="Confirmación de asistencia al finalizar" />
              ) : null}
              {usaNominaClub ? null : <Requisito
                text={
                  ts
                    ? `Confirmar tu llegada en cancha con GPS (radio de ${GPS_RADIUS_METERS} m)`
                    : `Confirmar en cancha con GPS (radio de ${GPS_RADIUS_METERS} m)`
                }
              />}
              {usaNominaClub ? null : <Requisito text={ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)} />}
            </Card>
          </Section>}

          {/* Descripción */}
          {match.descripcion ? (
            <Section label="Descripción">
              <Card>
                <Text style={styles.desc}>{match.descripcion}</Text>
              </Card>
            </Section>
          ) : null}

          {/* Bloqueo explícito */}
          {block && !block.soft && !isOrganizer && !yaEstoy && !bloqueoSaltado && !BLOQUEOS_CON_AVISO_ARRIBA.has(block.code)
            && block.code !== 'organizador' && block.code !== 'ya_confirmado' ? (
            <Section label="Por qué no puedes unirte">
              <View style={styles.blockCard}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={styles.blockIcon}>
                    <AlertCircle color={C.red} size={18} strokeWidth={2} />
                  </View>
                  <Text style={styles.blockTitle}>{block.title}</Text>
                </View>
                <Text style={styles.blockText}>{block.detail}</Text>

                {block.trust ? (
                  <View style={styles.trustBox}>
                    <View style={styles.trustRow}>
                      <Text style={styles.trustLabel}>Tu {nombreTS}</Text>
                      <Text style={styles.trustValue}>
                        {block.trust.actual} / {block.trust.requerido}
                      </Text>
                    </View>
                    <View style={styles.trustTrack}>
                      <LinearGradient
                        colors={[C.red, C.gold]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={{
                          height: '100%',
                          width: `${Math.min(100, (block.trust.actual / block.trust.requerido) * 100)}%`,
                        }}
                      />
                    </View>
                    <Text style={styles.trustHint}>{textoComoSubir(ts)}</Text>
                  </View>
                ) : null}
              </View>

              {block.code === 'trust_bajo' ? (
                <View style={{ gap: 9, marginTop: 10 }}>
                  <AltRow
                    icon={SearchIcon}
                    title="Ver partidos sin mínimo"
                    sub={
                      openWithoutTrust == null
                        ? 'Buscamos partidos que acepten a cualquiera'
                        : `${openWithoutTrust} ${openWithoutTrust === 1 ? 'partido acepta' : 'partidos aceptan'} a cualquiera`
                    }
                    onPress={() =>
                      irAPestana(navigation, 'SearchTab', { initialFilters: { sinMinimoTrust: true } })
                    }
                  />
                  <AltRow
                    icon={Trophy}
                    title="Publicar tu propio partido"
                    sub={
                      ts
                        ? 'Confirmar la asistencia a tiempo cuida tu TrueScore'
                        : `Organizar también suma ${nombreTS}`
                    }
                    onPress={() => navigation.navigate('CreateMatch')}
                  />
                </View>
              ) : null}

              {block.code === 'restringido' ? (
                <View style={{ marginTop: 10 }}>
                  {/* Antes prometía «el motivo»: el historial muestra los
                      movimientos de puntaje, que no son la causa de una
                      restricción. El enlace queda, sin prometer de más. */}
                  <AltRow
                    icon={Info}
                    title={`Ver mi historial de ${nombreTS}`}
                    sub="Cada movimiento de tu puntaje"
                    onPress={() => navigation.navigate('TrustScoreHistory')}
                  />
                </View>
              ) : null}
            </Section>
          ) : null}

          {/* Post-partido */}
          {canConfirmGps ? (
            <Section label="Estás en la cancha">
              <PrimaryButton
                label="Confirmar mi asistencia con GPS"
                icon={MapPin}
                onPress={doConfirmGps}
                loading={busy}
                height={50}
              />
              <Note>
                Validamos que estés a menos de {GPS_RADIUS_METERS} m de la cancha.{' '}
                {textoEfectoGps(ts)}
              </Note>
            </Section>
          ) : null}

          {canRate ? (
            <Section label="Después del partido">
              <SurfaceButton
                label="Calificar a los jugadores"
                icon={Star}
                onPress={() => navigation.navigate('RateMatch', { matchId })}
                height={48}
              />
            </Section>
          ) : null}

          {isOrganizer && hasFinished(match) && match.estado !== 'cancelado' ? (
            <Section label="Asistencia">
              <SurfaceButton
                label={asistencia?.abierta ? 'Registrar quién asistió' : 'Ver la asistencia'}
                icon={ListChecks}
                onPress={() => navigation.navigate('ManageMatch', { matchId, tab: 'asistencia' })}
                height={48}
              />
              <Note>{asistencia?.texto}</Note>
            </Section>
          ) : null}
        </View>
      </ScrollView>

      {/* ---------------- CTA sticky ---------------- */}
      <View style={[styles.footer, { paddingBottom: 14 + Math.max(insets.bottom, 8) }]}>
        {cta?.kind === 'nomina_club' ? (
          <View style={{ gap: 9 }}>
            <PrimaryButton
              label={cta.label}
              icon={Users}
              onPress={onCta}
              height={52}
              disabled={!online}
            />
            <Note>
              {inscritosDeMiClub == null
                ? cta.hint
                : `${inscritosDeMiClub} de ${match.cupos_por_club} inscritos de tu club. ${cta.hint}`}
            </Note>
          </View>
        ) : cta?.kind === 'confirmado' ? (
          <View style={{ gap: 9 }}>
            <View style={styles.confirmedBox}>
              <View style={styles.confirmedIcon}>
                <CheckCircle2 color={C.green} size={18} strokeWidth={2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.confirmedTitle}>Cupo confirmado</Text>
                <Text style={styles.confirmedText}>
                  {yaNoSeEntra ? 'El partido ya empezó.' : 'Ya estás en la lista.'}
                  {yaNoSeEntra ? '' : libres > 0 ? ` ${libres === 1 ? 'Queda' : 'Quedan'} ${libres} ${libres === 1 ? 'cupo' : 'cupos'}.` : ' Plantel completo.'}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Ver mi cupo" onPress={() => navigation.navigate('MatchSpot', { matchId })} hitSlop={8}>
                <ChevronRight color={C.green} size={18} />
              </Pressable>
            </View>
            {!closed ? (
              <View style={{ flexDirection: 'row', gap: 9 }}>
                <SurfaceButton
                  label="Chat del partido"
                  icon={MessageSquare}
                  onPress={openChat}
                  height={46}
                  style={{ flex: 1 }}
                />
                {yaNoSeEntra ? null : (
                  <GhostButton
                    label="Salir del partido"
                    tone="danger"
                    onPress={() => setSheet('leave')}
                    height={46}
                    style={{ flex: 1 }}
                  />
                )}
              </View>
            ) : null}
            {yaNoSeEntra ? null : (
              <Note>{ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)}</Note>
            )}
          </View>
        ) : cta?.kind === 'jugado' ? (
          <View style={{ gap: 9 }}>
            <StatusButton label={cta.label} tone="muted" icon={CheckCircle2} />
            <SurfaceButton label="Chat del partido" icon={MessageSquare} onPress={openChat} height={46} />
          </View>
        ) : cta?.kind === 'pendiente' ? (
          <View style={{ gap: 9 }}>
            <StatusButton label="Solicitud pendiente" tone="gold" />
            <View style={{ flexDirection: 'row', gap: 9 }}>
              <SurfaceButton
                label="Ver estado"
                onPress={() => navigation.navigate('MatchRequestStatus', { matchId })}
                height={46}
                style={{ flex: 1 }}
              />
              <GhostButton
                label="Cancelar solicitud"
                tone="danger"
                onPress={doCancelRequest}
                height={46}
                style={{ flex: 1 }}
                disabled={busy || !online}
              />
            </View>
            <Note>El chat se abre solo cuando tu cupo esté confirmado.</Note>
          </View>
        ) : cta?.kind === 'tomar_cupo' ? (
          <View style={{ gap: 9 }}>
            <PrimaryButton
              label={cta.label}
              height={50}
              onPress={onCta}
              loading={busy}
              disabled={cta.disabled || busy || !!sinCambio}
            />
            {sinCambio ? <Note>{sinCambio}</Note> : null}
            <GhostButton
              label="Salir de la lista de espera"
              onPress={doLeaveWaitlist}
              height={46}
              disabled={busy || !online}
            />
            <Note>{cta.hint}</Note>
          </View>
        ) : cta?.kind === 'en_espera' ? (
          <View style={{ gap: 9 }}>
            <StatusButton label={cta.label} tone="gold" />
            <GhostButton
              label="Salir de la lista de espera"
              onPress={doLeaveWaitlist}
              height={46}
              disabled={busy || !online}
            />
            <Note>{cta.hint}</Note>
          </View>
        ) : cta?.kind === 'bloqueado' ? (
          <View style={{ gap: 9 }}>
            <StatusButton label={cta.label} tone="muted" icon={AlertCircle} />
            <GhostButton
              label="Buscar otros partidos"
              onPress={() => irAPestana(navigation, 'SearchTab')}
              height={46}
            />
          </View>
        ) : cta?.kind === 'gestionar' ? (
          <View style={{ gap: 9 }}>
            <PrimaryButton
              label="Gestionar partido"
              icon={Settings2}
              onPress={onCta}
              height={52}
              disabled={cta.disabled}
            />
            {match.estado !== 'cancelado' && !hasFinished(match) ? (
              <GhostButton
                label="Cancelar partido"
                tone="danger"
                onPress={() => navigation.navigate('ManageMatch', { matchId, action: 'cancelar' })}
                height={46}
              />
            ) : null}
          </View>
        ) : cta?.kind === 'espera' ? (
          <View style={{ gap: 9 }}>
            <StatusButton label={cta.guardado ? 'Cupo guardado para la lista de espera' : 'Partido completo'} tone="muted" />
            <GhostButton
              label="Entrar a la lista de espera"
              icon={Users}
              onPress={onCta}
              height={48}
              disabled={busy || !online}
            />
            <Note>
              {textoDeEspera(waitlist.length, !!ajustesTS.fase2)} Puedes salir cuando quieras, sin efecto en
              tu {nombreTS}.
            </Note>
          </View>
        ) : sinCambio ? (
          <View style={{ gap: 9 }}>
            <StatusButton label="Ya tienes un partido a esta hora" tone="muted" icon={AlertCircle} />
            <GhostButton
              label="Ver mi otro partido"
              onPress={() => navigation.push('MatchDetail', { matchId: conflict.matchId })}
              height={46}
            />
            <Note>{sinCambio}</Note>
          </View>
        ) : (
          <View style={{ gap: 9 }}>
            <PrimaryButton
              label={conflict && !cta?.asiento
                ? (match.aprobacion === 'manual' ? 'Salir del otro y pedir cupo' : 'Cambiarme a este partido')
                : cta?.label}
              onPress={onCta}
              loading={busy}
              disabled={cta?.disabled}
              height={52}
            />
            <Note>
              {conflict && !cta?.asiento
                ? isOrganizerOf(conflict)
                  ? `Organizas «${conflict.titulo}» a la misma hora: para entrar acá habría que cancelarlo.`
                  : `Saldrás de «${conflict.titulo}» antes de entrar acá.`
                : cta?.hint}
            </Note>
          </View>
        )}
      </View>

      {/* ---------------- Hojas ---------------- */}
      <ReportPlayerSheet
        visible={sheet === 'report'}
        titulo="Reportar partido"
        etiqueta="Partido"
        queSeReporta={match.titulo || 'este partido'}
        onClose={() => setSheet(null)}
        onSubmit={async ({ motivo, descripcion }) => {
          const { error } = await reportarContenido({ tipo: 'partido', id: match.id, motivo, descripcion });
          if (error) {
            say('error', 'No se pudo enviar el reporte', error.message);
            return { error };
          }
          setSheet(null);
          say('success', 'Reporte enviado', 'Lo revisaremos. No le avisamos al organizador quién lo envió.');
          return {};
        }}
      />

      <Sheet visible={sheet === 'plantel'} onClose={() => setSheet(null)} title="Jugadores">
        <View style={{ gap: 12 }}>
          {confirmed.map((a) => (
            <Pressable
              accessibilityRole="button"
              key={a.user_id}
              onPress={() => {
                setSheet(null);
                navigation.navigate('UserProfile', { userId: a.user_id });
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Avatar url={a.foto_url} name={a.username} size={32} />
              <Text style={styles.sheetPlace}>@{a.username}</Text>
            </Pressable>
          ))}
        </View>
      </Sheet>

      <ShareSheet
        visible={sheet === 'share'}
        onClose={() => setSheet(null)}
        match={match}
        onShareInApp={chatOpen ? () =>
          navigation.navigate('ChatThread', {
            threadKey: 'match:' + matchId,
            title: match.titulo,
          }) : undefined}
      />

      {/* Confirmación de inscripción inmediata */}
      <Sheet
        visible={sheet === 'join'}
        onClose={() => setSheet(null)}
        title="Confirmar tu cupo"
        footer={
          <View style={{ flex: 1, gap: 9 }}>
            <PrimaryButton
              label="Confirmar mi cupo"
              onPress={doJoin}
              loading={busy}
              disabled={!checks.llegar || !checks.cuota || !checks.aviso}
              height={52}
            />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Volver al partido</Text>
            </Pressable>
          </View>
        }
      >
        <Card style={{ padding: 14, gap: 10 }}>
          <Text style={styles.sheetTitle}>{match.titulo}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Calendar color={C.green} size={15} strokeWidth={2} />
            <Text style={styles.sheetWhen}>
              {capitalize(formatFechaLarga(match.hora))} · {timeOf(match.hora)} · {match.duracion_min ?? 90} min
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <MapPin color={C.textSecondary} size={15} strokeWidth={2} />
            <Text style={styles.sheetPlace}>
              {[match.cancha_nombre, match.comuna].filter(Boolean).join(' · ')}
              {distanceKm != null ? ` · ${fmtKm(distanceKm)}` : ''}
            </Text>
          </View>
          <Divider />
          <DetailRow label="Cuota por jugador" value={cuotaLabel(match.precio_cuota)} tone="green" last />
          <Note>
            {Number(match.precio_cuota) === 0
              ? 'Este partido es gratis. Si hay gastos, el organizador los avisa en el chat.'
              : 'Se paga en la cancha, directamente al organizador. FutFinder no procesa el pago.'}
          </Note>
        </Card>

        <View style={{ gap: 8, marginTop: 14 }}>
          <SectionLabel>Antes de confirmar</SectionLabel>
          <CheckRow
            label={`Puedo llegar a las ${timeOf(match.hora)} a ${match.comuna}`}
            checked={checks.llegar}
            onPress={() => setChecks((c) => ({ ...c, llegar: !c.llegar }))}
          />
          <CheckRow
            label={
              Number(match.precio_cuota) === 0
                ? 'Entendí que este partido es gratis'
                : `Llevo los ${cuotaLabel(match.precio_cuota)} de la cuota`
            }
            checked={checks.cuota}
            onPress={() => setChecks((c) => ({ ...c, cuota: !c.cuota }))}
          />
          <CheckRow
            label="Si no puedo ir, aviso con anticipación"
            checked={checks.aviso}
            onPress={() => setChecks((c) => ({ ...c, aviso: !c.aviso }))}
          />
        </View>

        <View style={{ marginTop: 14 }}>
          <Note tone="card" icon={CheckCircle2}>
            Este partido acepta jugadores al instante: tu cupo queda tomado en cuanto confirmes.
            {' '}
            {ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)}
          </Note>
        </View>
      </Sheet>

      {/* Confirmación de lista de espera */}
      <Sheet
        visible={sheet === 'waitlist'}
        onClose={() => setSheet(null)}
        title="Entrar a la lista de espera"
        footer={
          <View style={{ flex: 1, gap: 9 }}>
            <PrimaryButton
              label="Anotarme en la lista"
              onPress={() => {
                setSheet(null);
                doJoinWaitlist();
              }}
              loading={busy}
              height={52}
            />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Volver al partido</Text>
            </Pressable>
          </View>
        }
      >
        <Card style={{ gap: 10 }}>
          <Text style={styles.sheetTitle}>{match.titulo}</Text>
          <Text style={styles.sheetPlace}>
            {capitalize(formatFechaLarga(match.hora))} · {timeOf(match.hora)}
          </Text>
          <Divider />
          <Requisito ok text={`Si se libera un cupo avisamos al primero de la lista`} />
          <Requisito ok text={`Tienes ${WAITLIST_CONFIRM_MINUTES} min para confirmar cuando te toque`} />
          <Requisito ok text={`Salir de la lista no afecta tu ${nombreTS}`} />
          <Requisito text="Si te toca y ya tienes otro partido a esa hora, tendrás que elegir uno" />
        </Card>
      </Sheet>

      {/* Salir del partido */}
      <Sheet
        visible={sheet === 'leave'}
        onClose={() => setSheet(null)}
        title="¿Salir de este partido?"
        subtitle={`${match.titulo} · ${faltaLabel(match.hora).toLowerCase()}`}
        footer={
          <View style={{ flex: 1, gap: 9 }}>
            <GhostButton
              label={
                ts
                  ? costo.estado === 'listo'
                    ? `Salir del partido${sufijoCosto(costo.costo)}`
                    : costo.estado === 'cargando'
                    ? 'Calculando el costo…'
                    : 'Salir del partido'
                  : isPenaltyFree(match.hora)
                  ? `Salir del partido (−${leavePenaltyFor(match.hora)} pts)`
                  : `Salir igual (−${leavePenaltyFor(match.hora)} pts)`
              }
              tone="danger"
              onPress={doLeave}
              height={52}
              disabled={busy || !online || !costoListo}
            />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Me quedo en el partido</Text>
            </Pressable>
          </View>
        }
      >
        <Card style={{ gap: 10 }}>
          <SectionLabel>Qué va a pasar</SectionLabel>
          <Requisito
            tone="danger"
            text={
              ts
                ? costo.estado === 'listo'
                  ? textoCostoSalida(costo.costo)
                  : costo.estado === 'cargando'
                  ? 'Calculando lo que te cuesta salir ahora…'
                  : costo.error
                : `Tu ${nombreTS} baja ${leavePenaltyFor(match.hora)} ${leavePenaltyFor(match.hora) === 1 ? 'punto' : 'puntos'}`
            }
          />
          {ts && costo.estado === 'error' ? (
            <Pressable
              onPress={costo.reintentar}
              accessibilityRole="button"
              style={{ alignSelf: 'flex-start' }}
            >
              <Text style={styles.retryLink}>Reintentar</Text>
            </Pressable>
          ) : null}
          <Requisito tone="gold" text="Tu cupo se libera y vuelve a aparecer en Partidos" />
          <Requisito text="Avisamos a los jugadores confirmados y al primero de la lista de espera" />
          <Requisito text="Pierdes el acceso al chat del partido" />
        </Card>
        <View style={{ marginTop: 12 }}>
          <Note tone="card" icon={Clock}>
            {ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)}
          </Note>
        </View>
      </Sheet>
      {dialogo}
    </View>
  );
}

// ------------------------------------------------------------ auxiliares

function Section({ label, right, children }) {
  return (
    <View style={{ gap: 9, marginTop: 16 }}>
      <SectionLabel right={right}>{label}</SectionLabel>
      {children}
    </View>
  );
}

/**
 * Un club del enfrentamiento: escudo (o iniciales si no tiene) y nombre.
 *
 * El nombre va a dos líneas y la columna es flexible, así que un club con
 * nombre largo se recorta en vez de empujar al VS fuera de la tarjeta.
 */
function ClubLado({ club, etiqueta }) {
  return (
    <View style={styles.clubLado}>
      <View style={styles.clubEscudo}>
        {club.fotoUrl ? (
          <Image source={{ uri: club.fotoUrl }} style={styles.clubEscudoImg} accessibilityIgnoresInvertColors />
        ) : (
          <Text style={styles.clubIniciales}>{club.iniciales}</Text>
        )}
      </View>
      <Text style={styles.clubEtiqueta}>{etiqueta}</Text>
      <Text style={styles.clubNombre} numberOfLines={2}>
        {club.nombre}
      </Text>
    </View>
  );
}

// Cumple → visto; no cumple → rojo; no se sabe (sin perfil) → sin marca.
function marcaDeRequisito(cumple) {
  if (cumple === true) return { ok: true };
  return cumple === false ? { tone: 'danger' } : {};
}

function Requisito({ text, ok, tone }) {
  const color = tone === 'danger' ? C.red : tone === 'gold' ? C.gold : ok ? C.green : C.textSecondary;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9 }}>
      {ok ? (
        <Check color={color} size={15} strokeWidth={2.6} style={{ marginTop: 2 }} />
      ) : (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, marginTop: 6 }} />
      )}
      <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18.5, color: C.textStrong }}>{text}</Text>
    </View>
  );
}

function AltRow({ icon: Icon, title, sub, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.altRow, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.altIcon}>
        <Icon color={C.green} size={16} strokeWidth={2} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.altTitle}>{title}</Text>
        <Text style={styles.altSub}>{sub}</Text>
      </View>
      <ChevronRight color={C.textSecondary} size={17} />
    </Pressable>
  );
}

function timeOf(iso) {
  try {
    return new Date(iso).toTimeString().slice(0, 5);
  } catch {
    return '';
  }
}

function capitalize(s) {
  return s ? String(s)[0].toUpperCase() + String(s).slice(1) : s;
}

const styles = StyleSheet.create({
  portada: { width: '100%', aspectRatio: 16 / 9, borderRadius: R.cardSm, backgroundColor: C.surface },
  clubesRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  clubesMarcador: { fontSize: 24, letterSpacing: 0, color: C.textPrimary, width: 72 },
  clubesVs: {
    color: C.green,
    fontSize: 15,
    fontFamily: F.extraBold,
    letterSpacing: 1,
    paddingTop: 20,
    width: 30,
    textAlign: 'center',
  },
  clubLado: { flex: 1, minWidth: 0, alignItems: 'center', gap: 6 },
  clubEscudo: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: C.chip,
    borderWidth: 1,
    borderColor: C.greenBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  clubEscudoImg: { width: 46, height: 46, borderRadius: 23 },
  clubIniciales: { color: C.green, fontSize: 15, fontFamily: F.extraBold, letterSpacing: 0.5 },
  clubEtiqueta: { color: C.textFaint, fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 1 },
  clubNombre: {
    color: C.textStrong,
    fontSize: 13,
    fontFamily: F.extraBold,
    textAlign: 'center',
    lineHeight: 17,
  },

  root: { flex: 1, backgroundColor: C.bg },
  topBar: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12 },

  heroBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
  },
  heroBody: { paddingHorizontal: 18, paddingBottom: 18, gap: 10 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroTitle: { fontSize: 25, lineHeight: 29, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.7 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  heroWhen: { flex: 1, fontSize: 14, fontFamily: F.bold, color: C.textPrimary },
  heroPlace: { flex: 1, fontSize: 13, fontFamily: F.medium, color: C.textDim },

  body: { paddingHorizontal: 16, paddingTop: 14, gap: 10 },
  stats: { flexDirection: 'row', gap: 7, marginTop: 4 },

  cardTitle: { fontSize: 14, fontFamily: F.bold, color: C.textPrimary },
  canchaAyuda: {
    fontFamily: 'Manrope_500Medium', fontSize: 11.5, color: C.textSecondary,
    lineHeight: 16, marginTop: 8, paddingHorizontal: 2,
  },
  cardSub: { fontSize: 12, color: C.textSecondary, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaText: { fontSize: 11.5, fontFamily: F.semiBold, color: C.textFaint },
  metaDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: '#434A44' },
  link: { fontSize: 12, fontFamily: F.bold, color: C.green },
  desc: { fontSize: 13, lineHeight: 21, color: C.textDim },

  orgName: { fontSize: 14, fontFamily: F.bold, color: C.textPrimary },
  smallBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: C.chip,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: { fontSize: 12, fontFamily: F.bold, color: C.textStrong },
  chatBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: C.greenSoft,
    borderWidth: 1,
    borderColor: C.greenBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },

  ghostAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.chipAlt,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: C.dashed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostAvatarText: { fontSize: 10.5, fontFamily: F.bold, color: C.textGhost },

  wlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.divider,
  },
  wlPos: { width: 20, fontSize: 12, fontFamily: F.bold, color: C.textGhost },
  wlName: { flex: 1, fontSize: 12.5, fontFamily: F.semiBold, color: C.textStrong },

  blockCard: {
    backgroundColor: alfa(C.red, 0.07),
    borderWidth: 1,
    borderColor: alfa(C.red, 0.30),
    borderRadius: R.cardSm,
    padding: 15,
    gap: 11,
  },
  blockIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: alfa(C.red, 0.14),
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockTitle: { flex: 1, fontSize: 14.5, fontFamily: F.bold, color: C.red },
  blockText: { fontSize: 12.5, lineHeight: 19, color: C.textSoft },
  trustBox: { backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: 12, padding: 12, gap: 8 },
  trustRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  trustLabel: { fontSize: 11.5, fontFamily: F.semiBold, color: C.textSecondary },
  retryLink: { fontSize: 12.5, fontFamily: F.bold, color: C.green },
  trustValue: { fontSize: 12.5, fontFamily: F.bold, color: C.textPrimary },
  trustTrack: { height: 6, borderRadius: 3, backgroundColor: C.chip, overflow: 'hidden' },
  trustHint: { fontSize: 11, lineHeight: 16, color: C.textFaint },

  altRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.hairline,
    borderRadius: 16,
    padding: 13,
  },
  altIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  altTitle: { fontSize: 13, fontFamily: F.bold, color: C.textPrimary },
  altSub: { fontSize: 11.5, color: C.textFaint, marginTop: 1 },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 14,
    backgroundColor: C.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  confirmedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 13,
    borderRadius: R.row,
    backgroundColor: alfa(C.green, 0.11),
    borderWidth: 1,
    borderColor: C.greenBorder,
  },
  confirmedIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: alfa(C.green, 0.18),
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmedTitle: { fontSize: 13.5, fontFamily: F.bold, color: C.green },
  confirmedText: { fontSize: 11.5, color: C.textSecondary, marginTop: 1 },

  sheetTitle: { fontSize: 17, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.3 },
  sheetWhen: { flex: 1, fontSize: 13, fontFamily: F.bold, color: C.textPrimary },
  sheetPlace: { flex: 1, fontSize: 12.5, fontFamily: F.medium, color: C.textDim },
  sheetBack: { fontSize: 13.5, fontFamily: F.bold, color: C.textSecondary },
});
