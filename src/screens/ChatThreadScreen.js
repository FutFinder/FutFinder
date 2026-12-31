import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  AppState,
  Modal,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  User as UserIcon,
  Users,
  BellOff,
  Bell,
  Trash2,
  Flag,
  Star,
  MapPin,
  Swords,
  Video,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  CalendarPlus,
  Search,
} from 'lucide-react-native';
import EmojiPicker from 'rn-emoji-keyboard';

import ChatThreadHeader from '../components/chat/ChatThreadHeader';
import ChatComposer from '../components/chat/ChatComposer';
import ChatOptionsMenu from '../components/chat/ChatOptionsMenu';
import MessageBubble from '../components/chat/MessageBubble';
import TarjetaClub from '../components/chat/TarjetaClub';
import { normalizarTarjeta, ordenarEmpatesDeTarjetas } from '../utils/tarjetasClub';
import {
  DayDivider,
  ContextPill,
  LoadEarlier,
  ThreadEmpty,
  ThreadDenied,
} from '../components/chat/ThreadDecorations';
import ReportPlayerSheet from '../components/player/ReportPlayerSheet';
import ChallengeHeader from '../components/clubes/ChallengeHeader';
import ChallengeEventBubble from '../components/clubes/ChallengeEventBubble';
import CambioPartidoCard from '../components/clubes/CambioPartidoCard';
import CancelarEncuentroBar from '../components/clubes/CancelarEncuentroBar';
import IncomparecenciaYRevisionBar from '../components/clubes/IncomparecenciaYRevisionBar';
import CanchaDelDesafioCard from '../components/clubes/CanchaDelDesafioCard';
import { vistaDeLaCancha, bloqueDeLaPropuesta, bloqueALaHora } from '../utils/canchaDelDesafio';
import { canchaDelDesafio, getDisponibilidad } from '../services/reservas';
import { guardarIntencion } from '../utils/intencionDeReserva';
import { irAPestana } from '../utils/navigation';
import { addMinutesToHora } from '../services/reservasRules';
import { textoDeSancion } from '../utils/cancelacionEncuentro';
import Banner from '../components/Banner';

import {
  paleta as C,
  fuentes as F,
  alfa,
} from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import {
  appEstaActiva,
  cargaPermiteMarcarLeido,
  crearAcuseDeLectura,
} from '../utils/lecturaDeHilo';
import { fusionarRecientes, traerRecientes } from '../utils/ponerseAlDia';
import { cursorDeHistorial } from '../utils/cursorDeMensajes';
import {
  listThreadMessages,
  sendMessage,
  markThreadAsRead,
  subscribeToMessages,
  messageBelongsToThread,
  parseThreadKey,
  hideThread,
  getThreadAccess,
  setThreadMuted,
  isThreadMuted,
  parseComposerCommand,
  getRemitente,
  suggestCommands,
  canUseMentionAll,
} from '../services/messages';
import { getMatchById, getMatchAttendees, withClubs } from '../services/matches';
import { enVentanaGps, puedeCalificar, textoConfirmacionGps } from '../services/matchRules';
import { getClubById, getMisMembresiasEn, listMembers } from '../services/clubs';
import { confirmAttendanceWithGPS } from '../services/attendance';
import {
  getClubesDelDesafio,
  cancelChallenge,
  getChallenge,
  listChallengeEvents,
  refreshChallenge,
  respondChallenge,
} from '../services/clubChallenges';
import {
  responderProrroga,
  listRespuestasProrroga,
  getPropuestaVigente,
  nuevoClientToken,
} from '../services/clubProposals';
import { getChallengeCta, estadoLabel } from '../services/clubChallengeRules';
import {
  getCambioPendiente,
  responderCambioPartido,
} from '../services/clubMatchChanges';
import { getResultadoActivo } from '../services/clubResults';
import { accionesDeCambio, avisoDeCanchaReservada, nombresDeLosClubes } from '../utils/cambioPartido';
import {
  cancelarEncuentroClub,
  refrescarExpedienteDeSancion,
  reportarIncomparecencia,
  solicitarRevisionSancion,
} from '../services/clubSanctions';
import { EXPEDIENTE_VACIO } from '../utils/expedienteSancion';
import { accionesDeCancelacion } from '../utils/cancelacionEncuentro';
import { accionesDeIncomparecencia, accionesDeRevision } from '../utils/revisionSancion';
import { crearSondeo } from '../utils/sondeo';
import {
  parseChallengeThread,
  challengeCtaContext,
  eventoDeApertura,
  sinAceptacionRepetida,
  ordenarHilo,
  clubPropioDelDesafio,
} from '../utils/challengeThread';
import { reportUser, reportarContenido } from '../services/reports';
import { getMisPermisosEnClub } from '../services/clubPermissions';
import { supabase } from '../services/supabase';
import { notify } from '../utils/notify';
import useConfirmacion from '../components/useConfirmacion';
import {
  decorateMessages,
  canSendDraft,
  mergeOlderMessages,
  decideAutoScroll,
  attachCachedSender,
  needsSenderFetch,
  isGroupType,
  threadHeaderTitle,
  dayLabel,
  motivoDeEnvio,
  avisoDeSalida,
} from '../utils/chatMeta';
import useConnection from '../utils/useConnection';
import { leerUsuarioLocal } from '../services/sesionLocal';
import { getProfileById } from '../services/profile';

const PAGE_SIZE = 40;

/**
 * Conversación: chat de partido, de club o mensaje directo.
 *
 * Envío
 * -----
 * El mensaje se pinta al toque con estado `sending` y se reconcilia con la
 * fila real que devuelve el servidor (misma clave temporal → se reemplaza,
 * así que Realtime no puede duplicarlo). Si falla queda como `failed` con
 * «Reintentar» y «Descartar», y el texto NO se pierde.
 *
 * Permisos
 * --------
 * `getThreadAccess` decide si se puede leer y escribir. Sin permiso de
 * escritura el chat no se oculta: se lee y el compositor se reemplaza por
 * «Solo lectura». Sin permiso de lectura se muestra el estado de acceso
 * denegado. En los dos casos la protección real es la RLS, no esta pantalla.
 */
export default function ChatThreadScreen({ route, navigation }) {
  const threadKey = route?.params?.threadKey;
  const paramTitle = route?.params?.title || 'Chat';
  const paramSubtitle = route?.params?.subtitle || '';
  const paramFotoUrl = route?.params?.fotoUrl || null;
  const t = useMemo(() => parseThreadKey(threadKey), [threadKey]);
  const isGroup = isGroupType(t?.type);

  // El desafío al que pertenece esta conversación. Puede llegar por dos
  // caminos distintos, y los dos siguen vivos:
  //   - `challenge:<id>`: el hilo GRUPAL de negociación (migración 42).
  //   - `dm:<userId>` + params.challengeId: el DM LEGADO entre dos
  //     administradores de un desafío anterior, que habilita el chat
  //     aunque no sean amigos.
  const challengeId = useMemo(
    () => parseChallengeThread(threadKey)?.challengeId || route?.params?.challengeId || null,
    [threadKey, route?.params?.challengeId]
  );
  const isChallengeThread = t?.type === 'challenge';

  const { confirmar, dialogo } = useConfirmacion();
  const [myId, setMyId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [banner, setBanner] = useState(null);
  const [access, setAccess] = useState(null);
  const [muted, setMuted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // «Acciones del partido» (rediseño de Clubes, 2026-11-26): cancelar,
  // informar incomparecencia, pedir revisión y pedir un cambio viven en una
  // hoja que se abre desde el menú «⋯», no fijas sobre el hilo.
  const [accionesOpen, setAccionesOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [mensajeAReportar, setMensajeAReportar] = useState(null);
  const [context, setContext] = useState(null); // info del club / partido
  const [clubChallenge, setClubChallenge] = useState(null);
  // Un DM abierto desde un aviso o un enlace llega sólo con el `threadKey`:
  // sin título ni foto la cabecera decía «Chat» a secas. Se carga el perfil
  // del otro para rellenar los dos.
  const [perfilDm, setPerfilDm] = useState(null);
  const fotoUrl = paramFotoUrl || perfilDm?.foto_url || null;
  useEffect(() => {
    if (t?.type !== 'dm' || !t?.id) return undefined;
    if (route?.params?.title && paramFotoUrl) return undefined;
    let vivo = true;
    getProfileById(t.id)
      .then(({ data }) => { if (vivo && data) setPerfilDm(data); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [t?.type, t?.id, route?.params?.title, paramFotoUrl]);

  // Los nombres de los dos clubes van aparte de `clubChallenge` porque esa
  // fila se reemplaza entera en cada sondeo y nunca los trae.
  const [clubesDelDesafio, setClubesDelDesafio] = useState({});
  const retadorId = clubChallenge?.club_retador_id;
  const retadoId = clubChallenge?.club_retado_id;
  useEffect(() => {
    if (!isChallengeThread || !retadorId || !retadoId) return undefined;
    let vivo = true;
    getClubesDelDesafio({ club_retador_id: retadorId, club_retado_id: retadoId })
      .then(({ data }) => { if (vivo) setClubesDelDesafio(data || {}); });
    return () => { vivo = false; };
  }, [isChallengeThread, retadorId, retadoId]);

  // EL TÍTULO NO SIEMPRE VIENE POR PARÁMETRO. La bandeja de chats y la de
  // desafíos lo pasan ya calculado; entrar desde un AVISO navega sólo con el
  // `threadKey`, y entonces la cabecera decía 'Chat' a secas — hasta en el
  // hilo de negociación entre dos clubes. Se deriva de lo ya cargado.
  const headerTitle = useMemo(
    () => threadHeaderTitle({
      paramTitle: route?.params?.title,
      tipo: t?.type,
      context,
      challenge: {
        club_retador: clubesDelDesafio[clubChallenge?.club_retador_id],
        club_retado: clubesDelDesafio[clubChallenge?.club_retado_id],
      },
      perfil: perfilDm,
    }),
    [route?.params?.title, t?.type, context, clubChallenge, clubesDelDesafio, perfilDm],
  );

  const [challengeEvents, setChallengeEvents] = useState([]);
  // La cancha del partido (migración 202): lo que devuelve
  // `cancha_del_desafio`, y si el horario elegido ya se ocupó al ir a reservar.
  const [canchaInfo, setCanchaInfo] = useState(null);
  const [canchaBusy, setCanchaBusy] = useState(false);
  const [horarioOcupado, setHorarioOcupado] = useState(false);
  const [challengeProposal, setChallengeProposal] = useState(null);
  const [prorrogaReplies, setProrrogaReplies] = useState([]);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [myClubIds, setMyClubIds] = useState([]);
  const [myClubIdsTodos, setMyClubIdsTodos] = useState([]);
  // Los clubes del desafío donde puedo tocar el RESULTADO. No es lo mismo que
  // ser administrador: la 119 permite delegar `results`, y el servidor lo
  // autoriza por permiso. Sin esto, al delegado el hilo le decía «Solo
  // lectura» y no le daba la entrada a registrar ni a confirmar.
  const [myClubIdsResultados, setMyClubIdsResultados] = useState([]);
  // Y los clubes donde puedo RESPONDER un desafío recibido, por el mismo
  // motivo: `answerChallenge` se delega desde la 119 y es lo que mira
  // `aceptar_desafio()`. Sale de la misma consulta de permisos, que ya
  // devuelve los nueve.
  const [myClubIdsResponder, setMyClubIdsResponder] = useState([]);
  // El club propio del desafío (con su `tema`), para pintar la cabecera y la
  // tarjeta de cambio con el acento de MI club, no el del rival.
  const [miClub, setMiClub] = useState(null);
  const [busyAction, setBusyAction] = useState(false);
  // Candado síncrono para «Eliminar conversación»: el estado no alcanza a
  // cambiar entre dos toques seguidos.
  const borrandoRef = useRef(false);
  // Sube cuando hay que repetir la carga completa del hilo.
  const [recargaHilo, setRecargaHilo] = useState(0);

  // Cambios negociados del partido publicado (migración 46). El partido se
  // carga acá y no se deduce del desafío porque la solicitud se compara
  // contra los valores VIGENTES: la hora, la cancha y la cuota que hoy tiene
  // `matches`, no las que tenía la propuesta que lo publicó.
  const [cambioPartido, setCambioPartido] = useState(null);
  const [cambioPendiente, setCambioPendiente] = useState(null);
  const [cambioBusy, setCambioBusy] = useState(false);
  const [cambioError, setCambioError] = useState(null);

  // El resultado activo del desafío (migración 48): `propuesto` o
  // `confirmado`, nunca `rechazado`. Es lo que decide si `getChallengeCta`
  // ofrece «Registrar resultado» o «Confirmar resultado».
  const [resultadoActivo, setResultadoActivo] = useState(null);

  // Cancelación del encuentro (migración 47).
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState(null);

  /**
   * El expediente de sanciones del hilo (migraciones 47 y 47c), en un solo
   * estado porque se lee y se refresca de una sola vez.
   *
   * Todo sale de `club_sanctions`, `club_match_noshow_reports` y
   * `club_sanction_reviews`, nunca de `club_esta_sancionado()`: esa función
   * está revocada de `authenticated` a propósito, y la RLS de las tablas ya
   * muestra sólo lo de los clubes propios.
   *
   *   · `sanciones` es la lista completa de mis clubes y no sólo la vigente:
   *     para saber si esta medida se puede revisar hace falta la sanción ATADA
   *     A ESTE DESAFÍO, que puede no ser la que hoy bloquea al club.
   *   · `sancion` es la que hoy bloquea, que es lo que lee la cabecera.
   *   · `informes` son dos como máximo, uno por club acusado: cada club puede
   *     decir que el otro no llegó, y las dos acusaciones conviven hasta que
   *     alguien las revise.
   */
  const [expediente, setExpediente] = useState(EXPEDIENTE_VACIO);
  const { sancion, sanciones, informes: reportesNoShow, revisiones } = expediente;
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [revisionError, setRevisionError] = useState(null);
  // Firma de la bitácora ya pintada, para que el sondeo no reemplace el
  // arreglo —y con él las burbujas— cuando no hay nada nuevo.
  const firmaEventosRef = useRef('');
  // Lo mismo para la fila del desafío: se relee en cada vuelta, pero sólo se
  // repinta —y sólo se vuelve a preguntar el permiso de escritura— cuando
  // cambió de verdad.
  const firmaChallengeRef = useRef('');
  // El expediente ya pintado, para poder compararlo desde el sondeo sin que
  // `cargarExpediente` se recree en cada cambio y reinicie el intervalo.
  const expedienteRef = useRef(EXPEDIENTE_VACIO);

  const listRef = useRef(null);
  const mountedRef = useRef(true);
  const selectionRef = useRef({ start: 0, end: 0 });
  const inputRef = useRef(null);

  // ── Perfiles de remitentes para enriquecer mensajes de Realtime ──
  // La fila cruda que entrega Realtime no trae `sender` (eso lo resuelve
  // listThreadMessages con un join). Se cachea lo que ya vino con `sender`
  // en la carga inicial/paginación, y solo se va a buscar a la red lo que
  // todavía no se vio (alguien que aún no había hablado en el hilo).
  const profilesRef = useRef(new Map());
  const fetchingSendersRef = useRef(new Set());

  // ── Scroll: posición al paginar, autoscroll solo si corresponde ──
  const listHeightRef = useRef(0);
  const scrollYRef = useRef(0);
  const nearBottomRef = useRef(true);
  const isPrependingRef = useRef(false);
  const didInitialScrollRef = useRef(false);
  // Al ponerse al día entran muchos de golpe y la lista crece por tandas:
  // hasta esta hora se sigue pegada al final, sin animar.
  const pegadoHastaRef = useRef(0);

  /**
   * En la web `scrollToEnd` calcula el final con la posición ESTIMADA de la
   * última fila y sin el relleno de abajo: el globo recién llegado quedaba
   * cortado. La altura real del contenido no se estima, y el navegador
   * recorta solo la posición al máximo.
   */
  const bajarAlFinal = useCallback((animated, alto = listHeightRef.current) => {
    if (Platform.OS === 'web') listRef.current?.scrollToOffset?.({ offset: alto, animated });
    else listRef.current?.scrollToEnd?.({ animated });
  }, []);

  // ── Acuse de lectura (C02): sólo lo que de verdad está a la vista ──
  // Un mensaje que llega con Detalles encima, la app en segundo plano o la
  // lista más arriba queda pendiente y se marca cuando vuelve a verse.
  const enfocadoRef = useRef(navigation?.isFocused?.() ?? true);
  const appActivaRef = useRef(appEstaActiva(AppState.currentState));
  const acuseRef = useRef(null);
  const estadoDeLectura = useCallback(
    () => ({
      enfocado: enfocadoRef.current,
      appActiva: appActivaRef.current,
      cercaDelFinal: nearBottomRef.current,
      alDia: alDiaRef.current,
    }),
    []
  );

  // ── Ponerse al día ───────────────────────────────────────────
  // Volver a la app, al hilo o a la red: se pide lo que no llegó en vivo y
  // sólo después se marca leído. Mientras falte, `alDia` frena el acuse.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const myIdRef = useRef(myId);
  myIdRef.current = myId;
  const cacheSendersRef = useRef(null);
  const alDiaRef = useRef(true);
  const cargadoRef = useRef(false);
  const poniendoRef = useRef(false);
  const repetirRef = useRef(false);
  const ponerseAlDia = useCallback(async () => {
    if (!cargadoRef.current || poniendoRef.current) {
      repetirRef.current = true;
      return;
    }
    poniendoRef.current = true;
    alDiaRef.current = false;
    try {
      do {
        repetirRef.current = false;
        const conocidos = new Set(messagesRef.current.filter((m) => !m._local).map((m) => m.id));
        const res = await traerRecientes(
          (before) => listThreadMessages(threadKey, { limit: PAGE_SIZE, before }),
          conocidos
        );
        // Sin red sigue atrasado: lo reintenta el próximo aviso de conexión.
        if (!mountedRef.current || res.error) return;
        cacheSendersRef.current?.(res.filas);
        if (nearBottomRef.current && res.filas.some((m) => !conocidos.has(m.id))) {
          pegadoHastaRef.current = Date.now() + 1500;
        }
        setMessages((prev) => fusionarRecientes(prev, res));
        if (!res.empalmo) setHasMore(!!res.hasMore);
        alDiaRef.current = !repetirRef.current;
        if (res.filas.some((m) => !conocidos.has(m.id) && m.sender_id !== myIdRef.current)) {
          acuseRef.current?.llegoAjeno(estadoDeLectura());
        } else {
          acuseRef.current?.revisar(estadoDeLectura());
        }
      } while (repetirRef.current);
    } catch (e) {
      console.warn('[FutFinder] ponerseAlDia:', e?.message || e);
    } finally {
      poniendoRef.current = false;
    }
  }, [threadKey, estadoDeLectura]);

  useEffect(() => {
    const alEnfocar = navigation?.addListener?.('focus', () => {
      enfocadoRef.current = true;
      ponerseAlDia();
    });
    const alDesenfocar = navigation?.addListener?.('blur', () => {
      enfocadoRef.current = false;
    });
    const alCambiarApp = AppState.addEventListener('change', (estado) => {
      const antes = appActivaRef.current;
      appActivaRef.current = appEstaActiva(estado);
      if (!antes && appActivaRef.current) ponerseAlDia();
    });
    return () => {
      try { alEnfocar?.(); } catch {}
      try { alDesenfocar?.(); } catch {}
      try { alCambiarApp?.remove?.(); } catch {}
    };
  }, [navigation, ponerseAlDia]);

  const { connection, reportChannelStatus } = useConnection();

  // Cada `SUBSCRIBED` cierra un hueco: el de la carga o el de un corte.
  const alCambiarCanal = useCallback((status) => {
    reportChannelStatus(status);
    if (status === 'SUBSCRIBED') ponerseAlDia();
  }, [reportChannelStatus, ponerseAlDia]);
  useEffect(() => {
    if (connection === 'online') ponerseAlDia();
    else alDiaRef.current = false;
  }, [connection, ponerseAlDia]);

  const canWrite = access ? access.canWrite : true;
  const canRead = access ? access.canRead : true;
  const isClubAdmin = !!access?.isClubAdmin;

  const cacheSenders = useCallback((msgs) => {
    for (const m of msgs || []) {
      if (m?.sender && m?.sender_id) profilesRef.current.set(m.sender_id, m.sender);
    }
  }, []);
  cacheSendersRef.current = cacheSenders;

  // ── Carga inicial ────────────────────────────────────────────
  useEffect(() => {
    mountedRef.current = true;
    profilesRef.current = new Map();
    fetchingSendersRef.current = new Set();
    listHeightRef.current = 0;
    scrollYRef.current = 0;
    nearBottomRef.current = true;
    isPrependingRef.current = false;
    didInitialScrollRef.current = false;
    cargadoRef.current = false;
    alDiaRef.current = true;
    firmaChallengeRef.current = '';
    expedienteRef.current = EXPEDIENTE_VACIO;
    acuseRef.current = crearAcuseDeLectura(() => {
      markThreadAsRead(threadKey).catch(() => {});
    });

    (async () => {
      try {
        const { data: { user } } = await leerUsuarioLocal();
        if (!mountedRef.current) return;
        setMyId(user?.id || null);

        const acc = await getThreadAccess(threadKey, { challengeId });
        if (!mountedRef.current) return;
        setAccess(acc);

        if (!acc.canRead) {
          setLoading(false);
          return;
        }

        const [page, mutedNow] = await Promise.all([
          listThreadMessages(threadKey, { limit: PAGE_SIZE }),
          isThreadMuted(threadKey),
        ]);
        if (!mountedRef.current) return;

        cacheSenders(page.data);
        setMessages(page.data || []);
        setHasMore(!!page.hasMore);
        setMuted(mutedNow);
        if (page.error) {
          setBanner({
            type: 'error',
            title: 'No pudimos cargar los mensajes',
            message: page.error.message || String(page.error),
          });
        }
        setLoading(false);
        // Sólo se da por leído lo que llegó: con error no hay nada en pantalla.
        if (cargaPermiteMarcarLeido(page)) markThreadAsRead(threadKey).catch(() => {});
        cargadoRef.current = true;
        // El canal se abrió mientras cargaba: lo de ese rato se pide ahora.
        if (repetirRef.current || page.error) ponerseAlDia();
      } catch (e) {
        console.error('[FutFinder] ChatThread load:', e);
        if (!mountedRef.current) return;
        setLoading(false);
        setBanner({
          type: 'error',
          title: 'Error inesperado',
          message: e?.message || String(e),
        });
      }
    })();

    return () => {
      mountedRef.current = false;
    };
  }, [threadKey, challengeId, recargaHilo, cacheSenders, ponerseAlDia]);

  // El silencio y el acceso (bloqueo, salir del club o del partido) se
  // leían sólo al montar: si se cambiaban en otra pantalla —silenciar desde
  // Detalles, bloquear desde el perfil— y se volvía, el hilo seguía con lo
  // viejo. Al volver a enfocar se releen; la primera vez ya lo hizo la carga.
  const primerFocoRef = useRef(true);
  const accessRef = useRef(access);
  accessRef.current = access;
  useFocusEffect(
    useCallback(() => {
      if (primerFocoRef.current) {
        primerFocoRef.current = false;
        return undefined;
      }
      let vivo = true;
      (async () => {
        try {
          const acc = await getThreadAccess(threadKey, { challengeId });
          if (!vivo || !mountedRef.current) return;
          // Si recién se puede leer (p. ej. se desbloqueó), hay que traer
          // los mensajes: se repite la carga completa.
          const antes = accessRef.current;
          // Un corte al volver no tapa una conversación que ya se lee.
          if (acc?.reason === 'network' && antes?.canRead) return;
          setAccess(acc);
          if (antes && !antes.canRead && acc?.canRead) setRecargaHilo((n) => n + 1);
          if (acc?.canRead) {
            const mutedNow = await isThreadMuted(threadKey);
            if (vivo && mountedRef.current) setMuted(mutedNow);
          }
        } catch {
          // Sin red se queda con lo que ya mostraba.
        }
      })();
      return () => { vivo = false; };
    }, [threadKey, challengeId])
  );

  // ── Contexto del hilo: nº de jugadores, fecha del partido… ───
  const [recargaContexto, setRecargaContexto] = useState(0);
  useEffect(() => {
    if (!t?.id) return undefined;
    let alive = true;

    (async () => {
      if (t.type === 'club') {
        const [{ data: club }, { data: members }] = await Promise.all([
          getClubById(t.id),
          listMembers(t.id),
        ]);
        if (!alive) return;
        setContext({
          kind: 'club',
          club,
          memberCount: (members || []).length,
        });
      } else if (t.type === 'match') {
        const [{ data: match }, attendees] = await Promise.all([
          getMatchById(t.id),
          getMatchAttendees(t.id),
        ]);
        if (!alive) return;
        const filas = attendees?.data || [];
        // Como el detalle del partido: una solicitud pendiente no es un confirmado.
        const confirmados = filas.filter((a) => a.estado !== 'cancelado' && a.estado !== 'pendiente').length;
        // MI fila de `attendees`, que es lo que deciden las reglas de GPS y
        // de calificación. Ya venía en la consulta; sólo no se guardaba.
        // `getMatchAttendees` la entrega como `user_id`, no `id_jugador`: con ese
        // nombre no se encontraba nunca y el hilo no ofrecía GPS ni calificar.
        const miAsistencia = myId ? filas.find((a) => a.user_id === myId) || null : null;
        setContext({ kind: 'match', match, confirmados, miAsistencia });
      }
    })();

    return () => {
      alive = false;
    };
  }, [t?.id, t?.type, myId, recargaContexto]);

  // ── Chat de desafío de club ──────────────────────────────────
  // En el hilo grupal se cargan además la bitácora (que se intercala como
  // burbujas de sistema) y de qué club soy administrador, que es lo que
  // decide qué acción corresponde ofrecer.
  useEffect(() => {
    if (!challengeId) return undefined;
    let alive = true;
    (async () => {
      // Primero se aplican los vencimientos de ESTA fila: el cron corre cada
      // 5 minutos y sin esto la cabecera podría mostrar «quedan 0 min» en vez
      // de la prórroga que ya correspondía. Si la RPC no existe todavía,
      // devuelve null sin error y se sigue con la lectura de siempre.
      const { data: alDia } = await refreshChallenge(challengeId);
      const { data } = alDia ? { data: alDia } : await getChallenge(challengeId);
      if (!alive) return;
      setClubChallenge(data || null);
      firmaChallengeRef.current = JSON.stringify(data ?? null);

      if (!isChallengeThread || !data) return;

      const [{ data: eventos }, { data: { user } = {} }, { data: respuestas }, { data: prop }] =
        await Promise.all([
          listChallengeEvents(challengeId),
          leerUsuarioLocal(),
          listRespuestasProrroga(challengeId),
          getPropuestaVigente(challengeId),
        ]);
      if (!alive) return;
      setChallengeEvents(eventos || []);
      firmaEventosRef.current = (eventos || []).map((e) => e.id).join(',');
      setProrrogaReplies(respuestas || []);
      setChallengeProposal(prop || null);

      if (!user?.id) return;
      const { data: membresias } = await getMisMembresiasEn(user.id, [
        data.club_retador_id,
        data.club_retado_id,
      ]);
      if (alive) {
        const filas = membresias || [];
        setMyClubIds(filas.filter((m) => m.rol === 'admin').map((m) => m.club_id));
        // Todas las membresías, con cualquier rol: responder una propuesta
        // exige NO pertenecer al club proponente ni siquiera como jugador.
        setMyClubIdsTodos(filas.map((m) => m.club_id));
      }

      // Los permisos se preguntan por club, porque pueden venir delegados a
      // un jugador. Una sola consulta por club trae los nueve, así que
      // `results` y `answerChallenge` no cuestan dos viajes. Un fallo deja
      // las listas vacías: se pierde el atajo, no el hilo.
      const permisos = await Promise.all(
        (membresias || []).map((m) =>
          getMisPermisosEnClub(m.club_id)
            .then((r) => ({ clubId: m.club_id, permisos: r?.data?.permisos || null }))
            .catch(() => ({ clubId: m.club_id, permisos: null }))
        )
      );
      if (alive) {
        setMyClubIdsResultados(
          permisos.filter((p) => p.permisos?.results).map((p) => p.clubId)
        );
        setMyClubIdsResponder(
          permisos.filter((p) => p.permisos?.answerChallenge).map((p) => p.clubId)
        );
      }
    })();
    return () => {
      alive = false;
    };
  }, [challengeId, isChallengeThread]);

  // Trae el perfil (username/foto_url) de un remitente que todavía no
  // habíamos visto hablar en este hilo, y parcha con él cualquier mensaje
  // suyo que ya esté en pantalla sin `sender`. El contenido del mensaje ya
  // se mostró al instante vía Realtime; esto solo completa nombre/avatar en
  // cuanto llega, sin bloquear la aparición del mensaje.
  const fetchAndAttachSender = useCallback((senderId) => {
    if (fetchingSendersRef.current.has(senderId)) return;
    fetchingSendersRef.current.add(senderId);
    (async () => {
      const { data } = await getRemitente(senderId);
      fetchingSendersRef.current.delete(senderId);
      if (!data || !mountedRef.current) return;
      profilesRef.current.set(senderId, data);
      setMessages((prev) =>
        prev.map((m) => (m.sender_id === senderId && !m.sender ? { ...m, sender: data } : m))
      );
    })();
  }, []);

  // ── Realtime ─────────────────────────────────────────────────
  useEffect(() => {
    if (!myId || !canRead) return undefined;

    const unsubscribe = subscribeToMessages(
      (payload) => {
        const row = payload.new || payload.old;
        if (!row) return;
        if (!messageBelongsToThread(row, threadKey, myId)) return;

        if (payload.eventType === 'INSERT') {
          const enrichedRow = attachCachedSender(row, {
            isGroup,
            myId,
            profilesById: profilesRef.current,
          });
          setMessages((prev) => {
            if (prev.some((m) => m.id === enrichedRow.id)) return prev;
            // Si es el eco de un mensaje propio que estaba en vuelo, se
            // reemplaza en vez de duplicarse.
            const pendingIdx = prev.findIndex(
              (m) =>
                (m._local && !!m.client_id && m.client_id === enrichedRow.client_id) ||
                (!enrichedRow.client_id &&
                m._status === 'sending' &&
                m.content === enrichedRow.content &&
                m.sender_id === enrichedRow.sender_id)
            );
            if (pendingIdx >= 0) {
              const next = [...prev];
              next[pendingIdx] = enrichedRow;
              return next;
            }
            // Un mensaje ajeno que llega mientras el usuario lee historial
            // no debe arrastrarlo al final: decideAutoScroll ya respeta
            // nearBottomRef, pero forzarlo aquí para los propios asegura
            // que enviar SIEMPRE haga scroll aunque se haya scrolleado
            // hacia arriba justo antes de tocar enviar.
            if (enrichedRow.sender_id === myId) nearBottomRef.current = true;
            return [...prev, enrichedRow];
          });
          if (row.sender_id !== myId) {
            acuseRef.current?.llegoAjeno(estadoDeLectura());
            // Llegó uno en vivo y todavía falta lo del medio.
            if (!alDiaRef.current) ponerseAlDia();
            if (needsSenderFetch(row, { isGroup, myId, profilesById: profilesRef.current })) {
              fetchAndAttachSender(row.sender_id);
            }
          }
        } else if (payload.eventType === 'UPDATE') {
          setMessages((prev) => prev.map((m) => (m.id === row.id ? { ...m, ...row } : m)));
        }
      },
      { onStatus: alCambiarCanal }
    );

    return () => {
      try { unsubscribe(); } catch {}
    };
  }, [threadKey, myId, canRead, isGroup, alCambiarCanal, fetchAndAttachSender, estadoDeLectura, ponerseAlDia]);

  // ── Cargar mensajes anteriores ───────────────────────────────
  const loadEarlier = useCallback(async () => {
    if (loadingEarlier || messages.length === 0) return;
    setLoadingEarlier(true);
    // El par (created_at, id): sólo la fecha perdía mensajes empatados (C03).
    const desde = cursorDeHistorial(messages);
    const page = await listThreadMessages(threadKey, { limit: PAGE_SIZE, before: desde });
    if (!mountedRef.current) return;
    setLoadingEarlier(false);
    if (page.error) {
      notify('No pudimos cargar más', page.error.message || 'Intenta de nuevo');
      return;
    }
    cacheSenders(page.data);
    setHasMore(!!page.hasMore);
    setMessages((prev) => {
      const merged = mergeOlderMessages(prev, page.data);
      // No hay scrollToEnd aquí: decideAutoScroll (en onContentSizeChange)
      // ajusta el offset para que la posición visible del usuario no
      // salte. Solo se marca "prependiendo" si de verdad se agregó algo
      // (Realtime pudo haber traído ya todo lo que esta página trajo).
      isPrependingRef.current = merged.length > prev.length;
      return merged;
    });
  }, [loadingEarlier, messages, threadKey, cacheSenders]);

  // ── Envío ────────────────────────────────────────────────────
  const deliver = useCallback(
    async (localId, body, important, mentionAll, clientId) => {
      const { data, error } = await sendMessage(threadKey, body, { important, mentionAll, clientId });
      if (!mountedRef.current) return;

      if (error) {
        const motivo = motivoDeEnvio(error);
        setMessages((prev) =>
          prev.map((m) => (m.id === localId ? { ...m, _status: 'failed', _motivo: motivo } : m))
        );
        if (!motivo) return;
        // Pudo cambiar el permiso con el chat abierto (en pausa, ya no son
        // amigos): se relee, y el compositor dice por qué no se escribe.
        getThreadAccess(threadKey, { challengeId })
          .then((acc) => { if (acc && acc.reason !== 'network' && mountedRef.current) setAccess(acc); })
          .catch(() => {});
        return;
      }
      setMessages((prev) => {
        // Si Realtime ya trajo la fila real, se descarta la optimista.
        if (data && prev.some((m) => m.id === data.id)) {
          return prev.filter((m) => m.id !== localId);
        }
        return prev.map((m) => (m.id === localId ? { ...data, _status: 'sent' } : m));
      });
    },
    [threadKey, challengeId]
  );

  const offline = connection === 'offline';

  const handleSend = useCallback(async () => {
    if (!canSendDraft(draft, { sending, canWrite, offline })) return;

    const parsed = parseComposerCommand(draft);
    const important = parsed.command === '/importante';
    const mentionAll = parsed.command === '/todos';

    // Antes del permiso: fuera del club no lo puede usar nadie.
    if (important && t?.type !== 'club') {
      notify('No disponible aquí', 'Los avisos /importante solo existen en el chat del club.');
      return;
    }
    if (important && !isClubAdmin) {
      notify(
        'Solo los administradores',
        'El comando /importante lo puede usar un administrador del club.'
      );
      return;
    }
    if (mentionAll && !canUseMentionAll(t?.type)) {
      notify('No disponible aquí', 'El comando /todos solo existe en chats grupales.');
      return;
    }
    // El cuerpo real del mensaje: sin el comando delante.
    const body = parsed.command ? parsed.body : parsed.raw.trim();
    if (!body) {
      notify('Escribe el aviso', `Después de ${parsed.command} falta el texto del mensaje.`);
      return;
    }

    setSending(true);
    setDraft('');

    const localId = `local_${Date.now()}_${Math.round(Math.random() * 1e6)}`;
    // El mismo en cada intento: reintentar no lo manda dos veces (286).
    const clientId = nuevoClientToken();
    const optimistic = {
      id: localId,
      client_id: clientId,
      created_at: new Date().toISOString(),
      sender_id: myId,
      content: body,
      is_important: important,
      mention_all: mentionAll,
      _status: 'sending',
      _local: true,
      ...(t?.type === 'match'
        ? { match_id: t.id }
        : t?.type === 'club'
        ? { club_id: t.id }
        : t?.type === 'challenge'
        ? { challenge_id: t.id }
        : { receiver_id: t.id }),
    };
    // Enviar siempre lleva al final, aunque el usuario estuviera leyendo
    // mensajes más arriba justo antes de tocar enviar.
    nearBottomRef.current = true;
    setMessages((prev) => [...prev, optimistic]);

    await deliver(localId, body, important, mentionAll, clientId);
    if (mountedRef.current) setSending(false);
  }, [draft, sending, canWrite, offline, isClubAdmin, myId, t?.type, t?.id, deliver]);

  const handleRetry = useCallback(
    async (message) => {
      nearBottomRef.current = true;
      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? { ...m, _status: 'sending' } : m))
      );
      await deliver(message.id, message.content, !!message.is_important, !!message.mention_all, message.client_id);
    },
    [deliver]
  );

  const handleDiscard = useCallback((message) => {
    setMessages((prev) => prev.filter((m) => m.id !== message.id));
  }, []);

  // ── Acciones del menú ────────────────────────────────────────
  const handleToggleMute = useCallback(async () => {
    const next = !muted;
    setMuted(next); // optimista: el estado es solo mío
    const { error } = await setThreadMuted(threadKey, next);
    if (error) {
      setMuted(!next);
      notify('No pudimos cambiar el silencio', error.message || 'Intenta de nuevo');
    }
  }, [muted, threadKey]);

  // Se pedía sin confirmar y sin guarda: un toque sin querer sacaba la
  // conversación de la bandeja, y dos toques la mandaban dos veces.
  const eliminarChat = useCallback(async () => {
    if (borrandoRef.current) return;
    borrandoRef.current = true;
    setBusyAction(true);
    let error = null;
    try {
      ({ error } = await hideThread(threadKey));
    } catch (e) {
      error = e;
    } finally {
      borrandoRef.current = false;
      setBusyAction(false);
    }
    if (error) {
      notify('No pudimos eliminar la conversación', error.message || 'Intenta de nuevo');
      return;
    }
    navigation.goBack();
  }, [threadKey, navigation]);

  const handleDeleteChat = useCallback(() => {
    if (borrandoRef.current || busyAction) return;
    confirmar(
      '¿Eliminar la conversación?',
      'Se quita de tu bandeja de chats. Si te vuelven a escribir, aparecerá de nuevo.',
      eliminarChat,
      { confirmar: 'Eliminar' }
    );
  }, [busyAction, confirmar, eliminarChat]);

  const openIdentity = useCallback(() => {
    if (!t?.id) return;
    if (t.type === 'dm') navigation.navigate('UserProfile', { userId: t.id });
    else navigation.navigate('ChatDetails', { threadKey, title: headerTitle, fotoUrl });
  }, [t?.id, t?.type, navigation, threadKey, headerTitle, fotoUrl]);

  const handleRateMatch = () => t?.id && navigation.navigate('RateMatch', { matchId: t.id });

  const handleConfirmGPS = async () => {
    if (!t?.id || busyAction) return;
    setBusyAction(true);
    const r = await confirmAttendanceWithGPS(t.id);
    setBusyAction(false);
    const dicho = textoConfirmacionGps(r);
    // La barra ofrecía GPS de nuevo hasta salir y volver a entrar.
    if (dicho) setRecargaContexto((n) => n + 1);
    setBanner(
      dicho
        ? { type: 'success', title: dicho.titulo, message: dicho.detalle }
        : { type: 'error', title: 'No pude confirmar', message: r?.reason || 'Intenta de nuevo' }
    );
  };

  const handleEmojiSelected = useCallback((emojiObj) => {
    const emoji = emojiObj.emoji;
    const { start, end } = selectionRef.current;
    setDraft((prev) => {
      const next = prev.substring(0, start) + emoji + prev.substring(end);
      const pos = start + emoji.length;
      selectionRef.current = { start: pos, end: pos };
      return next;
    });
  }, []);

  const handlePressSender = useCallback(
    (userId) => {
      if (!userId || userId === myId) return;
      navigation.navigate('UserProfile', { userId });
    },
    [navigation, myId]
  );

  /**
   * Reporte desde el chat individual. Reutiliza el mismo servicio que el
   * perfil público, así que no se puede reportar dos veces al mismo jugador
   * ni reportarse a uno mismo: eso ya lo valida `reportUser`.
   */
  const handleSubmitReport = useCallback(
    async ({ motivo, descripcion }) => {
      if (t?.type !== 'dm' || !t?.id) return { error: { message: 'Reporte no disponible aquí' } };
      const { error } = await reportUser({ reportedId: t.id, motivo, descripcion });
      if (!error) setReportOpen(false);
      setBanner(
        error
          ? { type: 'error', title: 'No pudimos enviar el reporte', message: error.message }
          : {
              type: 'success',
              title: 'Reporte enviado',
              message: 'Lo revisaremos. El jugador no sabe quién lo reportó.',
            }
      );
      return { error };
    },
    [t?.type, t?.id]
  );

  const handleReportarMensaje = useCallback(
    async ({ motivo, descripcion }) => {
      const { error } = await reportarContenido({ tipo: 'mensaje', id: mensajeAReportar?.id, motivo, descripcion });
      if (!error) setMensajeAReportar(null);
      setBanner(
        error
          ? { type: 'error', title: 'No pudimos enviar el reporte', message: error.message }
          : {
              type: 'success',
              title: 'Reporte enviado',
              message: 'Lo revisaremos. Quien lo escribió no sabe quién lo reportó.',
            }
      );
      return { error };
    },
    [mensajeAReportar?.id]
  );

  // ── Derivados de presentación ────────────────────────────────
  const decorated = useMemo(
    () =>
      decorateMessages(ordenarEmpatesDeTarjetas(sinAceptacionRepetida(messages, challengeEvents)), {
        myId,
        isGroup,
      }),
    [messages, challengeEvents, myId, isGroup]
  );

  /**
   * Lo que se pinta en la lista: los mensajes decorados y, en un hilo de
   * desafío, los eventos del ciclo intercalados por hora.
   *
   * Los eventos NO pasan por `decorateMessages`: no tienen autor, así que
   * no agrupan burbujas, no muestran avatar y no pueden partir la tanda de
   * mensajes de un administrador. Por eso se mezclan acá, después de
   * decorar, y no antes.
   */
  const timeline = useMemo(() => {
    const mensajes = decorated.map((d) => ({
      kind: 'message',
      key: String(d.message.id),
      at: d.message.created_at,
      decorated: d,
    }));

    if (!isChallengeThread) return mensajes;

    const apertura = eventoDeApertura(clubChallenge, clubesDelDesafio);
    const eventos = [apertura, ...challengeEvents].filter(Boolean).map((e) => ({
      kind: 'event',
      key: `event:${e.id}`,
      at: e.created_at,
      event: e,
    }));

    return ordenarHilo([...mensajes, ...eventos]);
  }, [decorated, challengeEvents, isChallengeThread, clubChallenge, clubesDelDesafio]);

  /**
   * Acción contextual de la cabecera, con las mismas reglas que usa el resto
   * del módulo (`getChallengeCta`). El contexto se arma con la función pura
   * `challengeCtaContext` — ver el comentario de ese archivo: armarlo a mano
   * acá es lo que una vez dejó el hilo en blanco.
   */
  const challengeCta = useMemo(() => {
    if (!isChallengeThread || !clubChallenge) return null;
    return getChallengeCta(
      challengeCtaContext({
        challenge: clubChallenge,
        misClubIds: myClubIds,
        misClubIdsTodos: myClubIdsTodos,
        misClubIdsResultados: myClubIdsResultados,
        misClubIdsResponder: myClubIdsResponder,
        online: connection !== 'offline',
        propuesta: challengeProposal,
        respuestasProrroga: prorrogaReplies,
        // Con el club sancionado, `getChallengeCta` devuelve «Club sancionado»
        // en vez de ofrecer una acción que el servidor va a rechazar.
        sancion,
        resultado: resultadoActivo,
      })
    );
  }, [
    isChallengeThread,
    clubChallenge,
    myClubIds,
    myClubIdsTodos,
    myClubIdsResultados,
    myClubIdsResponder,
    connection,
    challengeProposal,
    prorrogaReplies,
    sancion,
    resultadoActivo,
  ]);

  /**
   * El partido publicado y la solicitud de cambio que esté esperando.
   *
   * Se vuelve a pedir después de cada respuesta: aceptar mueve la hora o la
   * cancha del partido, y la tarjeta compara contra los valores vigentes. Con
   * una copia vieja diría «de 17:00 a 18:00» cuando el partido ya está a las
   * 18:00.
   */
  const cargarCambio = useCallback(
    async ({ silencioso = false } = {}) => {
      const matchId = clubChallenge?.match_id;
      if (!isChallengeThread || !matchId) {
        setCambioPartido(null);
        setCambioPendiente(null);
        return;
      }
      const [{ data: m }, { data: pend, error: ePend }] = await Promise.all([
        getMatchById(matchId),
        getCambioPendiente(matchId),
      ]);
      // `getMatchById` devuelve la fila plana. Los NOMBRES de los dos clubes
      // sólo llegan pasando por `withClubs`, y son los que lee la tarjeta: sin
      // esto decía «Esperando la respuesta de el club contrario».
      const [mConClubes] = await withClubs(m ? [m] : []);
      if (!mountedRef.current) return;

      // Un fallo de carga NO se dibuja como «no hay ninguna solicitud»: eso es
      // exactamente lo que hizo que la nómina de U3 mostrara un partido vacío,
      // coherente y falso. Se conserva lo que ya había y se dice qué pasó.
      //
      // Pero un sondeo de fondo que falla no grita: se queda con lo último
      // bueno y espera al siguiente tick. Si cada corte de red pintara un
      // error permanente en la tarjeta, el remedio del refresco sería peor
      // que la enfermedad.
      if (ePend) {
        if (!silencioso) setCambioError(ePend.message);
        return;
      }
      setCambioPartido(mConClubes || m || null);
      setCambioPendiente(pend || null);
    },
    [isChallengeThread, clubChallenge?.match_id]
  );

  useEffect(() => {
    cargarCambio();
  }, [cargarCambio]);

  /**
   * El resultado activo del encuentro (migración 48): `propuesto` o
   * `confirmado`, nunca `rechazado` — ver `getResultadoActivo`. Sin él,
   * `getChallengeCta` no puede distinguir «Registrar resultado» de
   * «Confirmar resultado» ni de «Esperando confirmación del rival».
   */
  const cargarResultado = useCallback(async () => {
    if (!isChallengeThread || !challengeId) {
      setResultadoActivo(null);
      return;
    }
    const { data } = await getResultadoActivo(challengeId);
    if (!mountedRef.current) return;
    setResultadoActivo(data || null);
  }, [isChallengeThread, challengeId]);

  useEffect(() => {
    cargarResultado();
  }, [cargarResultado]);

  /**
   * El expediente de sanciones: las de mis clubes, los informes de
   * incomparecencia del encuentro y las revisiones que pidió mi club.
   *
   * SÍ ENTRA EN EL SONDEO DE 15 SEGUNDOS, y antes no. Hasta la 47 una sanción
   * sobre mi club sólo podía nacer de que mi propio club cancelara algo, así
   * que releerla en cada vuelta no valía la consulta y estaba excluida a
   * propósito. La 47c invirtió esa premisa: informar una incomparecencia deja
   * la sanción sobre el club CONTRARIO y pedir la revisión congela el desafío
   * para los dos, así que lo que mueve mi expediente es casi siempre lo que
   * hizo la otra sesión. Sin esto, después de la acusación cruzada el club
   * acusado no veía «Solicitar revisión» hasta recargar la página —comprobado
   * a mano el 2026-08-17—, y la resolución de la revisión, que la hace una
   * persona con `service_role` y no la sesión de nadie, no llegaba nunca.
   *
   * El expediente vive además en un `ref` para que el sondeo pueda comparar
   * contra lo ya pintado sin volver a crearse en cada cambio: recrearlo
   * reiniciaría el intervalo y el refresco se aplazaría solo.
   */
  const cargarExpediente = useCallback(async () => {
    if (!isChallengeThread || !challengeId || myClubIds.length === 0) {
      expedienteRef.current = EXPEDIENTE_VACIO;
      if (mountedRef.current) setExpediente(EXPEDIENTE_VACIO);
      return;
    }
    const { expediente: alDia, cambio } = await refrescarExpedienteDeSancion({
      challengeId,
      clubIds: myClubIds,
      anterior: expedienteRef.current,
    });
    // Un fallo de red no vacía nada: `refrescarExpedienteDeSancion` conserva
    // la rebanada que no se pudo leer y devuelve `cambio: false`, así que la
    // barra se queda con lo último bueno y espera al siguiente tick. Un aviso
    // permanente por cada corte sería peor que no refrescar.
    if (!cambio || !mountedRef.current) return;
    expedienteRef.current = alDia;
    setExpediente(alDia);
  }, [isChallengeThread, challengeId, myClubIds]);

  useEffect(() => {
    cargarExpediente();
  }, [cargarExpediente]);

  /**
   * Todo lo que puede haber cambiado por acción del OTRO club: la fila del
   * desafío, los eventos del hilo, la solicitud de cambio con el partido al
   * que apunta y el expediente de sanciones.
   *
   * LA FILA DEL DESAFÍO TAMBIÉN. Pedir una revisión lo pasa a
   * `bloqueado_sancion` y resolver la última pendiente lo devuelve a su estado
   * exacto; ninguna de las dos cosas la hace necesariamente esta sesión —la
   * resolución no la hace ninguna, la ejecuta `service_role` desde el panel—,
   * así que sin releerla el hilo seguiría ofreciendo acciones sobre un
   * encuentro congelado. Se lee con `getChallenge` y no con `refrescar_desafio`
   * porque esa RPC ESCRIBE los vencimientos: en el sondeo, con dos sesiones
   * abiertas, serían dos escrituras cada quince segundos a cambio de nada.
   */
  const refrescarDesafio = useCallback(
    async ({ silencioso = false } = {}) => {
      if (!isChallengeThread || !challengeId) return;
      // `getPropuestaVigente` ENTRA ACÁ, y antes no. Es lo que decide si la
      // barra ofrece «Crear propuesta oficial» o «Revisar propuesta», así que
      // sin releerla el hilo seguía invitando a crear una propuesta que ya
      // existía — incluso después de que la mandara esta misma sesión.
      const [{ data: eventos }, { data: fila }, { data: prop }] = await Promise.all([
        listChallengeEvents(challengeId),
        getChallenge(challengeId),
        getPropuestaVigente(challengeId),
        cargarCambio({ silencioso }),
        cargarExpediente(),
        cargarResultado(),
      ]);
      if (!mountedRef.current) return;
      setChallengeProposal(prop || null);

      // El estado del desafío decide si el compositor escribe. `getThreadAccess`
      // lo mira una sola vez al montar, así que cuando el rival congela el hilo
      // hay que volver a preguntarlo — pero SÓLO cuando de verdad cambió, que
      // es lo que evita tres consultas extra en cada vuelta tranquila.
      const firmaChallenge = JSON.stringify(fila ?? null);
      if (fila && firmaChallenge !== firmaChallengeRef.current) {
        const estadoAnterior = firmaChallengeRef.current
          ? JSON.parse(firmaChallengeRef.current)?.estado
          : null;
        firmaChallengeRef.current = firmaChallenge;
        setClubChallenge(fila);
        if (estadoAnterior && estadoAnterior !== fila.estado) {
          const acc = await getThreadAccess(threadKey, { challengeId });
          if (!mountedRef.current) return;
          setAccess(acc);
        }
      }

      // Sólo se toca el estado si la bitácora de verdad cambió. Reemplazar el
      // arreglo cada 15 segundos volvería a montar las burbujas del hilo sin
      // que haya novedad ninguna, y un chat que parpadea solo es un fallo
      // nuevo a cambio de nada.
      const firma = (eventos || []).map((e) => e.id).join(',');
      if (firma === firmaEventosRef.current) return;
      firmaEventosRef.current = firma;
      setChallengeEvents(eventos || []);
    },
    [isChallengeThread, challengeId, threadKey, cargarCambio, cargarExpediente, cargarResultado]
  );

  // Al volver de «Pedir un cambio» la pantalla se refresca sola: sin esto, el
  // administrador que acaba de enviar la solicitud volvería al hilo y no la
  // vería hasta reabrirlo.
  useEffect(() => {
    if (!route?.params?.cambioPedido) return;
    refrescarDesafio();
  }, [route?.params?.cambioPedido, refrescarDesafio]);

  // Mismo motivo, al volver de proponer o confirmar un resultado (migración
  // 48): sin esto, la cabecera seguiría ofreciendo «Registrar resultado»
  // sobre un resultado que ya se propuso o ya se confirmó.
  useEffect(() => {
    if (!route?.params?.resultadoRegistrado) return;
    refrescarDesafio();
  }, [route?.params?.resultadoRegistrado, refrescarDesafio]);

  // Y al volver de mandar, aprobar o rechazar una propuesta oficial: sin
  // esto, quien acababa de mandarla volvía al hilo y la barra seguía
  // diciéndole «Crear propuesta oficial».
  useEffect(() => {
    if (!route?.params?.propuestaCambiada) return;
    refrescarDesafio();
  }, [route?.params?.propuestaCambiada, refrescarDesafio]);

  /**
   * SONDEO DE RESPALDO, Y ACÁ ES LA ÚNICA VÍA.
   *
   * La suscripción de Realtime de esta pantalla escucha `messages`, y la
   * publicación `supabase_realtime` sólo lleva `messages`, `attendees` y
   * `notifications`. `club_challenge_events` y `club_match_changes` no
   * emiten nada, así que no hay ninguna suscripción posible; y los eventos
   * del ciclo tampoco escriben un mensaje del que colgarse, porque
   * `messages.sender_id` es NOT NULL y el sistema no es un usuario.
   *
   * Sin esto, la sesión de quien pidió un cambio seguía mostrando la
   * solicitud como pendiente después de que el club contrario la respondiera,
   * hasta recargar a mano. Comprobado el 2026-08-13. Lo mismo volvió a pasar
   * con la 47c y por la misma razón: `club_sanctions`,
   * `club_match_noshow_reports` y `club_sanction_reviews` tampoco emiten nada,
   * y el club acusado no veía «Solicitar revisión» hasta recargar. Comprobado
   * el 2026-08-17. Por eso el expediente entró acá, y por eso todo lo que se
   * refresca pasa por `refrescarDesafio`: dos caminos para el mismo dato
   * terminan discrepando el día que sólo se arregla uno.
   *
   * `crearSondeo` se salta el tick si el anterior sigue en vuelo, así que las
   * seis consultas de una vuelta no se apilan cuando la red va lenta.
   */
  useEffect(
    () =>
      crearSondeo({
        activo: isChallengeThread && !!challengeId,
        onTick: () => refrescarDesafio({ silencioso: true }),
      }),
    [isChallengeThread, challengeId, refrescarDesafio]
  );

  /**
   * Qué acciones de cambio corresponde ofrecer. Espejo puro y probado de la
   * autorización del servidor: `responder_cambio_partido` vuelve a
   * comprobarlo todo con las membresías de PostgreSQL.
   */
  const accionesCambio = useMemo(
    () =>
      accionesDeCambio({
        partido: cambioPartido,
        cambio: cambioPendiente,
        userId: myId,
        clubesAdmin: myClubIds,
        clubesTodos: myClubIdsTodos,
      }),
    [cambioPartido, cambioPendiente, myId, myClubIds, myClubIdsTodos]
  );

  /**
   * Quién pide el cambio y quién debe responderlo, por nombre.
   *
   * Sale del PARTIDO —la misma fila con la que `accionesDeCambio` decide los
   * botones, así que no pueden discrepar— y no del desafío: esa fila nunca
   * trae los clubes embebidos, ni por `getChallenge` (`select('*')`) ni por
   * `refrescar_desafio` (devuelve `club_challenges` a secas).
   */
  const nombresClubes = useMemo(
    () => nombresDeLosClubes({ partido: cambioPartido, cambio: cambioPendiente }),
    [cambioPartido, cambioPendiente]
  );

  /**
   * Cuál de los dos clubes del desafío es el mío, para pintar la cabecera y
   * la tarjeta de cambio con SU acento. La regla vive en `challengeThread.js`
   * y está probada ahí: este archivo tiene JSX y `node --test` no lo carga,
   * así que decidirlo acá dejaba sin prueba el contrato que más importa del
   * color —que sea el de mi club y no el del rival—.
   *
   * `myClubIdsTodos` es cualquier membresía (jugador o admin): un jugador sin
   * cargo también ve el chat con el color de SU club.
   */
  const miClubId = useMemo(
    () => clubPropioDelDesafio(clubChallenge, myClubIdsTodos),
    [clubChallenge, myClubIdsTodos]
  );

  useEffect(() => {
    if (!miClubId) {
      setMiClub(null);
      return undefined;
    }
    let alive = true;
    (async () => {
      const { data } = await getClubById(miClubId);
      if (alive) setMiClub(data || null);
    })();
    return () => {
      alive = false;
    };
  }, [miClubId]);

  // Sin club propio resuelto (todavía cargando, o un caso sin membresía
  // reconocible), `temaDeClub` cae sola al verde de siempre: nunca se queda
  // sin color mientras se espera la consulta.
  const temaDesafio = useMemo(() => temaDeClub(miClub), [miClub]);

  const responderCambio = useCallback(
    async (aceptar, motivo) => {
      if (cambioBusy || !cambioPendiente?.id) return;
      setCambioBusy(true);
      setCambioError(null);

      const { error } = await responderCambioPartido(cambioPendiente.id, aceptar, motivo);
      if (!mountedRef.current) return;

      if (error) {
        setCambioBusy(false);
        setCambioError(error.message);
        return;
      }

      // Se recargan las tres cosas que cambiaron: el partido (si se aceptó),
      // la solicitud (ya respondida) y los eventos del hilo. Va por el mismo
      // camino que el sondeo para que la firma de la bitácora quede al día y
      // el siguiente tick no vuelva a repintar por gusto.
      await refrescarDesafio();
      if (mountedRef.current) {
        setCambioBusy(false);
        setCambioPendiente(null);
        notify(aceptar ? 'Cambio aceptado. El partido quedó actualizado.' : 'Cambio rechazado. El partido sigue igual.');
      }
    },
    [cambioBusy, cambioPendiente?.id, refrescarDesafio]
  );

  /**
   * Qué corresponde ofrecer en la barra de cancelación de arriba. Espejo puro
   * y probado de la autorización del servidor: `cancelar_encuentro_club`
   * vuelve a comprobar membresía, estado y plazo con los datos de PostgreSQL.
   *
   * El partido sale de `cambioPartido` —la fila vigente de `matches`— y no de
   * la propuesta que lo publicó: el corte de las 2 horas se mide contra la
   * hora que el partido tiene HOY, que pudo moverse con un cambio negociado.
   */
  const accionesCancelar = useMemo(
    () =>
      accionesDeCancelacion({
        challenge: clubChallenge,
        partido: cambioPartido,
        clubesAdmin: myClubIds,
      }),
    [clubChallenge, cambioPartido, myClubIds]
  );

  const cancelarEncuentro = useCallback(
    async (motivo) => {
      if (cancelBusy || !challengeId) return;
      setCancelBusy(true);
      setCancelError(null);

      const { data, error } = await cancelarEncuentroClub(challengeId, motivo);
      if (!mountedRef.current) return;

      if (error) {
        setCancelBusy(false);
        setCancelError(error.message);
        return;
      }

      // Se recarga TODO lo que la cancelación movió —el desafío, el partido,
      // la bitácora y la sanción, que es la que a partir de ahora bloquea los
      // desafíos nuevos de este club— por el MISMO camino que el sondeo, para
      // que no queden dos rutas distintas para el mismo dato.
      await refrescarDesafio();

      if (mountedRef.current) {
        setCancelBusy(false);
        setAccionesOpen(false);
        notify(
          data?.sanciona
            ? 'Encuentro cancelado. Tu club queda sancionado 14 días.'
            : 'Encuentro cancelado. Se avisó a los dos clubes y a los inscritos.'
        );
      }
    },
    [cancelBusy, challengeId, refrescarDesafio]
  );

  // ── Incomparecencia y revisión (migración 47c) ──────────────────
  // Las dos mitades miran los mismos datos que la barra de cancelación —el
  // desafío, el partido vigente y mis clubes— más lo que sólo existe acá: el
  // informe ya presentado y las revisiones que pedí.
  const accionesIncomparecencia = useMemo(
    () =>
      accionesDeIncomparecencia({
        challenge: clubChallenge,
        partido: cambioPartido,
        clubesAdmin: myClubIds,
        reportes: reportesNoShow,
      }),
    [clubChallenge, cambioPartido, myClubIds, reportesNoShow]
  );

  const accionesRevision = useMemo(
    () =>
      accionesDeRevision({
        challenge: clubChallenge,
        partido: cambioPartido,
        clubesAdmin: myClubIds,
        sanciones,
        revisiones,
      }),
    [clubChallenge, cambioPartido, myClubIds, sanciones, revisiones]
  );

  const informarIncomparecencia = useCallback(
    async (motivo) => {
      if (revisionBusy || !challengeId) return false;
      setRevisionBusy(true);
      setRevisionError(null);

      const { error } = await reportarIncomparecencia(challengeId, motivo);
      if (!mountedRef.current) return false;

      if (error) {
        setRevisionBusy(false);
        setRevisionError(error.message);
        return false;
      }

      // Se recarga todo lo que el informe movió: la bitácora del hilo, la
      // sanción provisional del club rival y el informe mismo. El desafío NO
      // cambia de estado al informar —eso pasa recién si alguien pide la
      // revisión— pero se relee igual, que es barato y evita razonar sobre
      // qué quedó viejo.
      await refrescarDesafio();

      if (mountedRef.current) {
        setRevisionBusy(false);
        // La hoja tapa el aviso: se cierra para que se lea.
        setAccionesOpen(false);
        notify('Incomparecencia informada. El club rival queda sancionado mientras se revisa.');
      }
      return true;
    },
    [revisionBusy, challengeId, refrescarDesafio]
  );

  const pedirRevision = useCallback(
    async (motivo, sancionId) => {
      if (revisionBusy || !challengeId) return false;
      setRevisionBusy(true);
      setRevisionError(null);

      const { error } = await solicitarRevisionSancion(challengeId, motivo, sancionId);
      if (!mountedRef.current) return false;

      if (error) {
        setRevisionBusy(false);
        setRevisionError(error.message);
        return false;
      }

      // Pedir la revisión SÍ congela el desafío: hay que releer la fila o la
      // pantalla seguiría ofreciendo acciones sobre un encuentro bloqueado.
      // `refrescarDesafio` la relee y, como el estado cambió, vuelve a pedir
      // el permiso de escritura para que el compositor quede de solo lectura.
      await refrescarDesafio();

      if (mountedRef.current) {
        setRevisionBusy(false);
        // La hoja tapa el aviso: se cierra para que se lea.
        setAccionesOpen(false);
        // No se promete plazo: la resolución la hace una persona y todavía no
        // hay una pieza de moderación que pueda comprometer uno.
        notify('Revisión enviada. Te avisaremos acá cuando esté resuelta.');
      }
      return true;
    },
    [revisionBusy, challengeId, refrescarDesafio]
  );

  const puedeAbrirPartido =
    challengeCta?.kind === 'ver_partido' && !!clubChallenge?.match_id;

  // Qué acciones sabe ejecutar esta pantalla hoy. `aprobar_propuesta` no
  // aprueba desde acá: lleva a `ClubProposal` en modo revisión, porque
  // publicar el partido no se hace de un toque sin haber leído cancha, hora,
  // cupos y cuota. El botón de aprobar de verdad vive en esa pantalla.
  const ctaAccionable =
    puedeAbrirPartido ||
    challengeCta?.kind === 'crear_propuesta' ||
    challengeCta?.kind === 'aprobar_propuesta' ||
    challengeCta?.kind === 'esperar_aprobacion' ||
    challengeCta?.kind === 'proponer_resultado' ||
    challengeCta?.kind === 'confirmar_resultado';

  const handleChallengeCta = useCallback(() => {
    if (puedeAbrirPartido) {
      navigation.navigate('MatchDetail', { matchId: clubChallenge.match_id });
      return;
    }
    if (challengeCta?.kind === 'crear_propuesta') {
      navigation.navigate('ClubProposal', { challengeId, modo: 'crear' });
      return;
    }
    // Quien la envió la mira y puede retirarla (285).
    if (challengeCta?.kind === 'aprobar_propuesta' || challengeCta?.kind === 'esperar_aprobacion') {
      navigation.navigate('ClubProposal', {
        challengeId,
        modo: 'revisar',
        proposalId: challengeProposal?.id,
      });
      return;
    }
    if (challengeCta?.kind === 'proponer_resultado' || challengeCta?.kind === 'confirmar_resultado') {
      navigation.navigate('ClubResult', { challengeId, matchId: clubChallenge?.match_id });
    }
  }, [
    puedeAbrirPartido,
    navigation,
    clubChallenge?.match_id,
    challengeCta?.kind,
    challengeId,
    challengeProposal?.id,
  ]);

  /**
   * Responder la prórroga. El «No» cierra el desafío en el acto, así que se
   * confirma antes: es la única acción de esta pantalla que no tiene vuelta
   * atrás. El «Sí» no la necesita — como mucho reabre la negociación.
   */
  const enviarRespuestaProrroga = useCallback(
    async (respuesta) => {
      if (challengeBusy || !challengeId) return;
      setChallengeBusy(true);
      const { data, error } = await responderProrroga(challengeId, respuesta);
      if (error) {
        setChallengeBusy(false);
        notify('No se pudo responder', error.message || '', 'error');
        return;
      }
      if (data) setClubChallenge(data);
      const [{ data: respuestas }, { data: eventos }] = await Promise.all([
        listRespuestasProrroga(challengeId),
        listChallengeEvents(challengeId),
      ]);
      setProrrogaReplies(respuestas || []);
      setChallengeEvents(eventos || []);
      firmaEventosRef.current = (eventos || []).map((e) => e.id).join(',');
      setChallengeBusy(false);
    },
    [challengeBusy, challengeId]
  );

  // ── La cancha del partido (migración 202) ─────────────────────────
  // Se vuelve a preguntar cuando cambia el estado del desafío o llega un
  // evento nuevo: los eventos de la cancha (reservada, mitad pagada,
  // confirmada, soltada) los escribe la base, y son la señal de que cambió.
  const cargarCancha = useCallback(async () => {
    if (!isChallengeThread || !challengeId) return;
    const { data } = await canchaDelDesafio(challengeId);
    if (mountedRef.current) setCanchaInfo(data || null);
  }, [isChallengeThread, challengeId]);

  useEffect(() => {
    cargarCancha();
  }, [cargarCancha, clubChallenge?.estado, challengeEvents.length]);

  // Y al volver a la pantalla: quien vuelve de Reservas acaba de reservar o
  // de pagar, y la tarjeta no puede quedarse en «Reservar ahora» hasta que
  // llegue el evento.
  useFocusEffect(
    useCallback(() => {
      cargarCancha();
    }, [cargarCancha])
  );

  const vistaCancha = useMemo(() => vistaDeLaCancha(canchaInfo, challengeProposal), [canchaInfo, challengeProposal]);

  const tituloDelPartido = canchaInfo
    ? `${canchaInfo.club_local?.nombre || 'Local'} vs ${canchaInfo.club_visitante?.nombre || 'Visita'}`
    : null;

  // Negociación: se ELIGE cancha para la propuesta (variante A, sin pagar).
  const irAElegirCancha = useCallback(() => {
    if (!canchaInfo) return;
    guardarIntencion({
      challengeId,
      titulo: tituloDelPartido,
      clubRival: canchaInfo.club_visitante?.nombre,
      modalidad: canchaInfo.modalidad,
    });
    setAccionesOpen(false);
    // La búsqueda se abre ENCIMA del chat (B9): elegir la cancha vuelve aquí
    // con la propuesta lista para enviar, sin cerrar la conversación.
    navigation.navigate('BuscarRecinto', {
      challengeId,
      ...(canchaInfo.modalidad ? { modalidad: canchaInfo.modalidad } : {}),
    });
  }, [canchaInfo, challengeId, tituloDelPartido, navigation]);

  // Partido publicado: se reserva y paga entre los dos capitanes.
  const intencionDeReservar = useCallback(() => {
    guardarIntencion({
      matchId: canchaInfo?.match_id,
      titulo: tituloDelPartido,
      clubRival: canchaInfo?.club_visitante?.nombre,
      capitanRival: canchaInfo?.capitan_rival_username,
      horaPartido: canchaInfo?.hora_partido,
      modalidad: canchaInfo?.modalidad,
    });
  }, [canchaInfo, tituloDelPartido]);

  const irAReservarBuscando = useCallback(() => {
    if (!canchaInfo?.match_id) return;
    intencionDeReservar();
    setAccionesOpen(false);
    irAPestana(navigation, 'ReservasTab');
  }, [canchaInfo, intencionDeReservar, navigation]);

  // «Reservar ahora»: con la cancha y la hora de la propuesta, directo al
  // resumen. Antes se mira la grilla: si ese horario ya se ocupó se dice acá
  // (lámina 4A, «Ese horario ya se ocupó») en vez de dejar que el resumen
  // falle después de llenar el contacto.
  const reservarAhora = useCallback(async () => {
    const elegida = canchaInfo?.cancha_elegida;
    const bloque = bloqueDeLaPropuesta(elegida?.fecha);
    if (!elegida || !bloque || !canchaInfo?.match_id) return;
    setCanchaBusy(true);
    const { data } = await getDisponibilidad(elegida.cancha_id, bloque.fecha);
    setCanchaBusy(false);
    const slot = bloqueALaHora(data?.horas, bloque.hora);
    if (!slot || !slot.disponible) {
      setHorarioOcupado(true);
      return;
    }
    intencionDeReservar();
    navigation.navigate('Resumen', {
      complejoId: elegida.complejo_id,
      canchaId: elegida.cancha_id,
      fecha: bloque.fecha,
      fechaLabel: new Date(`${bloque.fecha}T12:00:00`).toLocaleDateString('es-CL', {
        weekday: 'short', day: 'numeric', month: 'short',
      }),
      horaInicio: slot.hora,
      horaFin: slot.horaFin || addMinutesToHora(String(slot.hora).slice(0, 5), 60),
      precioBloque: slot.precio,
    });
  }, [canchaInfo, intencionDeReservar, navigation]);

  const elegirOtroHorario = useCallback(() => {
    const elegida = canchaInfo?.cancha_elegida;
    if (!elegida) return;
    setHorarioOcupado(false);
    intencionDeReservar();
    const bloque = bloqueDeLaPropuesta(elegida.fecha);
    navigation.navigate('FechaHora', {
      complejoId: elegida.complejo_id,
      canchaId: elegida.cancha_id,
      fecha: bloque?.fecha || null,
      cercaDe: bloque?.hora || null,
    });
  }, [canchaInfo, intencionDeReservar, navigation]);

  const abrirReserva = useCallback(() => {
    const id = canchaInfo?.reserva?.id;
    if (id) navigation.navigate('ArmarReserva', { reservaId: id });
  }, [canchaInfo, navigation]);

  const handleResponderProrroga = useCallback(
    (respuesta) => {
      if (respuesta) {
        enviarRespuestaProrroga(true);
        return;
      }
      // `Alert.alert` NO ABRE NADA EN WEB: el «No» de la prórroga —que cierra
      // el desafío para los dos clubes— no hacía absolutamente nada ahí, en
      // silencio. Es el mismo fallo que `useConfirmacion` existe para no
      // repetir (ver su cabecera y la nota de seguridad y privacidad).
      confirmar(
        '¿El partido no se disputará?',
        'El desafío se cierra sin acuerdo para los dos clubes y la conversación queda solo como historial.',
        () => enviarRespuestaProrroga(false),
        { confirmar: 'Sí, cerrar el desafío', cancelar: 'Volver' }
      );
    },
    [enviarRespuestaProrroga, confirmar]
  );

  /**
   * Aceptar o rechazar el desafío recibido, desde el propio hilo.
   *
   * ESTE ERA EL CALLEJÓN SIN SALIDA. `getChallengeCta` ofrecía «Responder
   * desafío» en `pendiente` y la barra no tenía con qué ejecutarlo: la única
   * puerta real era la tarjeta de Avisos. Ahora que «Pendiente para ti» abre
   * el hilo del desafío —y no un tablero que no lo contiene—, la respuesta
   * tiene que poder darse acá.
   *
   * El rechazo se confirma: cierra el desafío para los dos clubes y no tiene
   * vuelta atrás, igual que el «No» de la prórroga. Aceptar no la necesita.
   *
   * `respondChallenge` es la misma función que usa `NotificationsScreen`, así
   * que la transición, el evento y los avisos son los de siempre.
   */
  const enviarRespuestaDesafio = useCallback(
    async (aceptar) => {
      if (challengeBusy || !challengeId) return;
      setChallengeBusy(true);
      const { error } = await respondChallenge(challengeId, aceptar);
      if (error) {
        setChallengeBusy(false);
        notify('No se pudo responder', error.message || '', 'error');
        return;
      }
      await refrescarDesafio();
      setChallengeBusy(false);
    },
    [challengeBusy, challengeId, refrescarDesafio]
  );

  /** Retirar un desafío propio que nadie ha respondido (112: sólo el retador). */
  const handleCancelarDesafio = useCallback(() => {
    confirmar(
      '¿Cancelar el desafío?',
      'El club rival ya no podrá aceptarlo. Puedes volver a desafiarlo cuando quieras.',
      async () => {
        if (challengeBusy || !challengeId) return;
        setChallengeBusy(true);
        const { error } = await cancelChallenge(challengeId);
        // También con error: si ya respondieron, el hilo muestra la respuesta.
        await refrescarDesafio();
        setChallengeBusy(false);
        if (error) notify('No se pudo cancelar', error.message || '', 'error');
      },
      { confirmar: 'Sí, cancelar', cancelar: 'Volver' }
    );
  }, [confirmar, challengeBusy, challengeId, refrescarDesafio]);

  const handleResponderDesafio = useCallback(
    (aceptar) => {
      if (aceptar) {
        enviarRespuestaDesafio(true);
        return;
      }
      confirmar(
        '¿Rechazar el desafío?',
        'El desafío queda cerrado y el club rival recibe el aviso. No se puede deshacer.',
        () => enviarRespuestaDesafio(false),
        { confirmar: 'Sí, rechazar', cancelar: 'Volver' }
      );
    },
    [enviarRespuestaDesafio, confirmar]
  );

  const headerSubtitle = useMemo(() => {
    if (t?.type === 'challenge') {
      // El estado del ciclo es lo que de verdad orienta acá: el título dice
      // qué dos clubes se enfrentan, o al menos que esto es un desafío.
      if (!clubChallenge) return paramSubtitle || 'Negociación del desafío';
      // Desde la migración 200 el hilo es de los administradores Y los
      // capitanes. Quién escribe lo dice `canWrite` (el permiso `chatClubs`),
      // no el rol: mirar sólo el rol le decía «Solo lectura» a un capitán
      // que sí puede escribir.
      const quienes = canWrite ? 'Administradores y capitanes' : 'Solo lectura';
      return `${estadoLabel(clubChallenge.estado)} · ${quienes}`;
    }
    if (t?.type === 'club') {
      const n = context?.memberCount;
      return n ? `Chat del club · ${n} ${n === 1 ? 'jugador' : 'jugadores'}` : 'Chat del club';
    }
    if (t?.type === 'match') {
      const m = context?.match;
      if (!m) return paramSubtitle || 'Chat del partido';
      // `hour12: false` Y QUITAR TODOS LOS PUNTOS (2026-10-19). Sin lo
      // primero, `es-CL` resuelve a 12 horas en este runtime y la cabecera
      // decía «08:00 p. m.» mientras el resto de la app —la tarjeta, la
      // ficha, la hora de cada mensaje— dice 20:00. Sin lo segundo,
      // `replace('.', '')` se lleva SÓLO el primer punto, el de «mar.», y
      // dejaba a la vista un «p m.» que no es nada.
      const fecha = m.hora
        ? new Date(m.hora)
            .toLocaleDateString('es-CL', {
              weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
            })
            .replace(/\./g, '')
        : null;
      return [fecha, m.comuna].filter(Boolean).join(' · ') || 'Chat del partido';
    }
    return canWrite ? 'Amigos · Ver perfil' : 'Ver perfil';
  }, [t?.type, context, paramSubtitle, canWrite, clubChallenge]);

  const commandSuggestions = useMemo(
    () => (isGroup ? suggestCommands(draft, { isClubAdmin, threadType: t?.type }) : []),
    [draft, isGroup, t?.type, isClubAdmin]
  );

  const matchEnded =
    context?.kind === 'match' &&
    context.match?.hora &&
    Date.now() >=
      new Date(context.match.hora).getTime() + (context.match.duracion_min ?? 90) * 60 * 1000;

  /**
   * LAS DOS ACCIONES DE LA BARRA SE OFRECÍAN SIEMPRE, Y CASI SIEMPRE FALLABAN.
   *
   * La barra aparece cuando el partido terminó, y ahí dibujaba «GPS» y
   * «Calificar» sin mirar nada más. Pero:
   *
   *   · `confirm_attendance_gps` sólo acepta desde 30 minutos ANTES de la
   *     hora hasta 30 minutos después del término. Como la barra nace al
   *     terminar el partido y no se va nunca, el botón quedaba visible para
   *     siempre en el hilo de cualquier partido viejo, y respondía «Fuera de
   *     la ventana de confirmación» a todo el mundo. Encima faltaba justo
   *     cuando sí sirve —mientras la gente llega a la cancha—, porque
   *     entonces la barra todavía no existe.
   *   · Calificar exige haber confirmado por GPS y que el partido no esté
   *     cancelado (migración 124, y `puedeCalificar` es su espejo). El botón
   *     se le ofrecía también a quien nunca marcó y en partidos cancelados.
   *
   * Las dos reglas ya estaban escritas y probadas en `matchRules`; el hilo
   * era el único sitio que no las usaba. `MatchDetailScreen` y
   * `MatchSpotScreen` sí.
   */
  const puedeGpsAqui =
    context?.kind === 'match' &&
    context.miAsistencia?.estado === 'inscrito' &&
    enVentanaGps(context.match);

  const puedeCalificarAqui =
    context?.kind === 'match' && puedeCalificar(context.match, context.miAsistencia);

  const menuItems = useMemo(() => {
    const items = [];
    if (t?.type === 'dm') {
      items.push({
        key: 'profile',
        label: 'Ver perfil',
        icon: <UserIcon color={C.textStrong} size={17} strokeWidth={1.8} />,
        onPress: () => navigation.navigate('UserProfile', { userId: t.id }),
      });
    } else {
      items.push({
        key: 'details',
        label: 'Detalles y jugadores',
        icon: <Users color={C.textStrong} size={17} strokeWidth={1.8} />,
        onPress: openIdentity,
      });
    }

    items.push({
      key: 'mute',
      label: muted ? 'Activar notificaciones' : 'Silenciar conversación',
      icon: muted ? (
        <Bell color={C.textStrong} size={17} strokeWidth={1.8} />
      ) : (
        <BellOff color={C.textStrong} size={17} strokeWidth={1.8} />
      ),
      onPress: handleToggleMute,
    });

    // Del chat del club no se puede salir sin abandonar el club: solo se
    // silencia. Por eso «Eliminar conversación» no aparece ahí. Lo mismo
    // vale para la negociación de un desafío: tiene un plazo corriendo, y
    // sacarla de la bandeja es la mejor forma de que se venza sin que
    // nadie se entere.
    if (t?.type !== 'club' && t?.type !== 'challenge') {
      items.push({
        key: 'delete',
        label: 'Eliminar conversación',
        icon: <Trash2 color={C.textStrong} size={17} strokeWidth={1.8} />,
        onPress: handleDeleteChat,
      });
    }

    if (t?.type === 'dm') {
      items.push({
        key: 'report',
        label: 'Reportar cuenta',
        destructive: true,
        icon: <Flag color={C.red} size={17} strokeWidth={1.8} />,
        onPress: () => setReportOpen(true),
      });
    }

    // Decisión de Vicente (2026-11-26): las acciones del partido entre clubes
    // van en el menú. Va PRIMERO para que se encuentre sin buscar: cancelar se
    // necesita con apuro.
    // Sin aceptar no hay partido ni nada que hacer en esa hoja.
    if (t?.type === 'challenge' && clubChallenge?.estado !== 'pendiente') {
      items.unshift({
        key: 'acciones',
        label: 'Acciones del partido',
        icon: <SlidersHorizontal color={C.textStrong} size={17} strokeWidth={1.8} />,
        onPress: () => setAccionesOpen(true),
      });
    }

    return items;
  }, [t?.type, t?.id, clubChallenge?.estado, muted, navigation, openIdentity, handleToggleMute, handleDeleteChat]);

  // ── Render ───────────────────────────────────────────────────
  if (access && !access.canRead) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <ChatThreadHeader
            type={t?.type}
            title={headerTitle}
            subtitle=""
            fotoUrl={fotoUrl}
            connection={connection}
            onBack={() => navigation.goBack()}
            onPressIdentity={() => {}}
            onPressMenu={() => {}}
          />
          <ThreadDenied
            title={access.title || 'No puedes ver esta conversación'}
            message={access.message}
            onBack={() => navigation.goBack()}
            accion={access.rivalClubId ? {
              label: 'Ver el club rival',
              onPress: () => navigation.replace('ClubDetail', { clubId: access.rivalClubId }),
            } : null}
            onRetry={access.reason === 'network' ? () => {
              setAccess(null);
              setLoading(true);
              setRecargaHilo((n) => n + 1);
            } : undefined}
          />
        </SafeAreaView>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ChatThreadHeader
          type={t?.type}
          title={headerTitle}
          subtitle={headerSubtitle}
          fotoUrl={fotoUrl}
          muted={muted}
          connection={connection}
          onBack={() => navigation.goBack()}
          onPressIdentity={openIdentity}
          onPressMenu={() => setMenuOpen(true)}
        />

        {banner && (
          <View style={styles.bannerWrap}>
            <Banner
              type={banner.type}
              title={banner.title}
              message={banner.message}
              onClose={() => setBanner(null)}
            />
          </View>
        )}

        {/* La sanción del club NO es una acción, es información: se queda
          visible sobre el hilo aunque las acciones vivan en el menú. Lleva su
          sujeto delante («Tu club está sancionado: …») para no leerse como el
          motivo del hilo en que está pintada. */}
        {isChallengeThread && !!sancion && (
          <Pressable
            onPress={() => setAccionesOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`${textoDeSancion(sancion)}. Abrir las acciones del partido`}
            style={({ pressed }) => [styles.sancionAviso, pressed && { opacity: 0.85 }]}
          >
            <ShieldAlert color={C.amber} size={14} strokeWidth={2.2} />
            <Text style={styles.sancionAvisoTxt} numberOfLines={3}>
              {textoDeSancion(sancion)}
            </Text>
          </Pressable>
        )}

        {/* La cancha del partido (migración 202, diseño «preservas»). Va a la
          vista y no en un menú: es lo que se está conversando. */}
        {isChallengeThread && !!vistaCancha && (
          <CanchaDelDesafioCard
            info={canchaInfo}
            vista={vistaCancha}
            ocupado={canchaBusy}
            horarioOcupado={horarioOcupado}
            onVerCanchas={vistaCancha.tipo === 'reservar' ? irAReservarBuscando : irAElegirCancha}
            onElegir={irAElegirCancha}
            onReservarAhora={reservarAhora}
            onReservar={irAReservarBuscando}
            onPagar={abrirReserva}
            onVerReserva={abrirReserva}
            onElegirOtroHorario={elegirOtroHorario}
            onPedirCambio={() => {
              setHorarioOcupado(false);
              if (clubChallenge?.match_id) {
                navigation.navigate('ClubMatchChange', { matchId: clubChallenge.match_id, challengeId });
              }
            }}
            onVencido={cargarCancha}
          />
        )}

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={C.green} />
            <Text style={styles.loadingText}>Cargando mensajes…</Text>
          </View>
        ) : timeline.length === 0 ? (
          <ThreadEmpty
            // Sin permiso de escribir (en pausa, solo lectura) no se invita a
            // saludar: el compositor de abajo ya dice por qué.
            title={!canWrite ? 'Sin mensajes todavía' : isGroup ? 'Sé el primero en saludar' : 'Empieza la conversación'}
            message={
              !canWrite
                ? null
                : t?.type === 'club'
                ? 'Coordina con los jugadores del club sin compartir números.'
                : t?.type === 'match'
                ? 'Coordina con los jugadores del partido sin compartir números.'
                : t?.type === 'challenge'
                ? 'Acuerden acá la cancha, la fecha y la hora del partido.'
                : 'Escríbele para coordinar el próximo partido.'
            }
          />
        ) : (
          <FlatList
            ref={listRef}
            data={timeline}
            keyExtractor={(item) => item.key}
            renderItem={({ item }) =>
              item.kind === 'event' ? (
                <View>
                  {item.abreDia && <DayDivider label={dayLabel(item.at)} />}
                  <ChallengeEventBubble event={item.event} clubes={clubesDelDesafio} />
                </View>
              ) : (
                <View>
                  {(item.abreDia ?? item.decorated.startsDay) && <DayDivider label={dayLabel(item.at)} />}
                  {/* Tarjeta del club (211): resumen de partido o logro. Si la
                      app no la conoce, `normalizarTarjeta` da null y el mensaje
                      se dibuja normal con su texto. */}
                  {normalizarTarjeta(item.decorated.message?.tarjeta) ? (
                    <TarjetaClub
                      tarjeta={normalizarTarjeta(item.decorated.message.tarjeta)}
                      firmadoPor={
                        item.decorated.message.tarjeta?.tipo === 'resumen_partido'
                          ? item.decorated.message.sender?.username || null
                          : null
                      }
                    />
                  ) : context?.kind === 'match'
                    && avisoDeSalida(item.decorated.message?.content) ? (
                    <ContextPill
                      label={avisoDeSalida(
                        item.decorated.message.content,
                        item.decorated.message.sender?.username
                      )}
                    />
                  ) : (
                    <MessageBubble
                      item={item.decorated}
                      isGroup={isGroup}
                      onPressSender={handlePressSender}
                      onRetry={handleRetry}
                      onDiscard={handleDiscard}
                      onReport={setMensajeAReportar}
                    />
                  )}
                </View>
              )
            }
            contentContainerStyle={styles.list}
            ListHeaderComponent={
              <>
                {hasMore && <LoadEarlier loading={loadingEarlier} onPress={loadEarlier} />}
                {context?.kind === 'match' && (
                  <ContextPill
                    icon={<Video color={C.green} size={13} strokeWidth={2} />}
                    label={`Chat del partido · ${context.confirmados} ${
                      context.confirmados === 1 ? 'confirmado' : 'confirmados'
                    }`}
                  />
                )}
              </>
            }
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              scrollYRef.current = contentOffset.y;
              const distanceFromBottom =
                contentSize.height - contentOffset.y - layoutMeasurement.height;
              nearBottomRef.current =
                distanceFromBottom < 120 || Date.now() < pegadoHastaRef.current;
              // Bajar hasta lo último cuenta como leerlo.
              acuseRef.current?.revisar(estadoDeLectura());
            }}
            onScrollBeginDrag={() => { pegadoHastaRef.current = 0; }}
            scrollEventThrottle={32}
            // La barra y el compositor cambian de alto con el estado del desafío:
            // si la lista se achica con el final a la vista, el final tapado
            // es justo lo que acaba de pasar.
            onLayout={() => {
              if (didInitialScrollRef.current && nearBottomRef.current) {
                bajarAlFinal(false);
              }
            }}
            onContentSizeChange={(_w, newHeight) => {
              const action = decideAutoScroll({
                isPrepending: isPrependingRef.current,
                isInitial: !didInitialScrollRef.current || Date.now() < pegadoHastaRef.current,
                nearBottom: nearBottomRef.current,
                prevHeight: listHeightRef.current,
                newHeight,
                prevScrollY: scrollYRef.current,
              });
              if (action.type === 'toOffset') {
                listRef.current?.scrollToOffset({ offset: action.offset, animated: action.animated });
              } else if (action.type === 'toEnd') {
                bajarAlFinal(action.animated, newHeight);
                didInitialScrollRef.current = true;
              }
              isPrependingRef.current = false;
              listHeightRef.current = newHeight;
            }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            initialNumToRender={20}
            windowSize={11}
          />
        )}

        {/* Partido terminado: acciones en lugar del compositor */}
        {isGroup && matchEnded ? (
          <View style={styles.endedBar}>
            {puedeCalificarAqui && (
              <Pressable
                onPress={handleRateMatch}
                disabled={busyAction}
                accessibilityRole="button"
                accessibilityLabel="Calificar el partido"
                style={({ pressed }) => [styles.endedBtn, pressed && { opacity: 0.8 }]}
              >
                <Star color={C.green} size={16} fill={C.green} />
                <Text style={styles.endedBtnText}>Calificar</Text>
              </Pressable>
            )}
            {puedeGpsAqui && (
              <Pressable
                onPress={handleConfirmGPS}
                disabled={busyAction}
                accessibilityRole="button"
                accessibilityLabel="Confirmar asistencia con GPS"
                style={({ pressed }) => [styles.endedBtn, pressed && { opacity: 0.8 }]}
              >
                <MapPin color={C.green} size={16} />
                <Text style={styles.endedBtnText}>GPS</Text>
              </Pressable>
            )}
            <Pressable
              onPress={handleDeleteChat}
              disabled={busyAction}
              accessibilityRole="button"
              accessibilityLabel="Eliminar esta conversación"
              style={({ pressed }) => [styles.endedBtnDanger, pressed && { opacity: 0.75 }]}
            >
              <Trash2 color={C.red} size={16} />
              <Text style={styles.endedBtnDangerText}>Eliminar</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/*
              Los cambios negociados van SOBRE la cabecera del ciclo y no
              dentro: la cabecera lleva una sola acción y el estado del
              desafío, mientras que esto es una negociación aparte que corre
              con el partido ya publicado. Mezclarlas dejaría dos botones
              compitiendo por el mismo hueco.
            */}
            {isChallengeThread && cambioPendiente && (
              <CambioPartidoCard
                cambio={cambioPendiente}
                acciones={accionesCambio}
                clubProponenteNombre={nombresClubes.proponente}
                clubContrarioNombre={nombresClubes.contrario}
                ocupado={cambioBusy}
                error={cambioError}
                avisoCancha={avisoDeCanchaReservada(cambioPendiente.campos, canchaInfo?.reserva)}
                onAceptar={() => responderCambio(true)}
                onRechazar={(motivo) => responderCambio(false, motivo)}
                tema={temaDesafio}
              />
            )}

            {isChallengeThread && (
              <ChallengeHeader
                challenge={clubChallenge}
                cta={challengeCta}
                onPressCta={ctaAccionable ? handleChallengeCta : null}
                onResponderProrroga={handleResponderProrroga}
                onResponderDesafio={handleResponderDesafio}
                onCancelarDesafio={handleCancelarDesafio}
                ocupado={challengeBusy}
                tema={temaDesafio}
              />
            )}

            {challengeId && !isChallengeThread && clubChallenge?.estado === 'aceptado' && (
              clubChallenge.match_id ? (
                <Pressable
                  onPress={() =>
                    navigation.navigate('MatchDetail', { matchId: clubChallenge.match_id })
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Ver el partido de club creado"
                  style={({ pressed }) => [
                    styles.challengeBar,
                    // Misma regla que la cabecera de arriba: el color sale de
                    // MI club. Dejar esta barra verde al lado de una cabecera
                    // ya tematizada era la incoherencia que el rediseño de
                    // Clubes existe para borrar.
                    { borderColor: temaDesafio.border, backgroundColor: temaDesafio.soft },
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <Swords color={temaDesafio.main} size={18} />
                  <Text style={[styles.challengeBarText, { color: temaDesafio.main }]}>
                    Ver el partido de club creado
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() =>
                    navigation.navigate('CreateMatch', { clubChallengeId: challengeId })
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Crear partido de club"
                  style={({ pressed }) => [
                    styles.challengeBar,
                    styles.challengeBarCreate,
                    { borderColor: temaDesafio.main, backgroundColor: temaDesafio.main },
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <Swords color={temaDesafio.ink} size={18} strokeWidth={2.4} />
                  <Text style={[styles.challengeBarCreateText, { color: temaDesafio.ink }]}>
                    Crear partido de club
                  </Text>
                </Pressable>
              )
            )}

            <ChatComposer
              inputRef={inputRef}
              value={draft}
              onChangeText={setDraft}
              onSelectionChange={(e) => {
                selectionRef.current = e.nativeEvent.selection;
              }}
              onSend={handleSend}
              onOpenEmoji={() => setEmojiOpen(true)}
              sending={sending}
              canWrite={canWrite}
              readOnlyTitle={access?.title || 'Solo lectura'}
              readOnlyMessage={access?.message}
              offline={connection === 'offline'}
              commandSuggestions={commandSuggestions}
              onPickCommand={(c) => setDraft(`${c.command} `)}
            />

            <EmojiPicker
              open={emojiOpen}
              onClose={() => setEmojiOpen(false)}
              onEmojiSelected={handleEmojiSelected}
              theme={{
                backdrop: 'rgba(0,0,0,0.55)',
                knob: C.green,
                container: C.surface,
                header: C.textPrimary,
                category: {
                  icon: C.textMuted,
                  iconActive: C.green,
                  container: C.surfaceAlt,
                  containerActive: C.greenSoft,
                },
                search: {
                  background: C.surfaceAlt,
                  placeholder: C.textMuted,
                  text: C.textPrimary,
                  icon: C.textMuted,
                },
              }}
            />
          </>
        )}
      </SafeAreaView>

      <ChatOptionsMenu
        visible={menuOpen}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />

      {isChallengeThread && (
        <Modal
          visible={accionesOpen}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setAccionesOpen(false)}
        >
          <Pressable style={styles.hojaFondo} onPress={() => setAccionesOpen(false)}>
            <Pressable style={styles.hoja} onPress={() => {}} accessible={false}>
              <View style={styles.hojaAgarre} />
              <Text style={styles.hojaTitulo}>Acciones del partido</Text>
              <ScrollView contentContainerStyle={styles.hojaContenido} keyboardShouldPersistTaps="handled">
                {/* La cancha, primero: con el partido conectado de principio a
                    fin (lámina 1, «Menú ⋯ · Acciones del partido»). */}
                {vistaCancha && ['elegir', 'reservar', 'reservar_ahora'].includes(vistaCancha.tipo) ? (
                  <>
                    <Pressable
                      onPress={
                        vistaCancha.tipo === 'elegir'
                          ? irAElegirCancha
                          : vistaCancha.tipo === 'reservar_ahora'
                          ? () => { setAccionesOpen(false); reservarAhora(); }
                          : irAReservarBuscando
                      }
                      accessibilityRole="button"
                      accessibilityLabel="Reservar cancha para este partido"
                      style={({ pressed }) => [styles.cambioBar, pressed && { opacity: 0.85 }]}
                    >
                      <CalendarPlus color={C.textPrimary} size={16} strokeWidth={2.2} />
                      <Text style={styles.cambioBarText}>Reservar cancha para este partido</Text>
                    </Pressable>
                    <Pressable
                      onPress={vistaCancha.tipo === 'elegir' ? irAElegirCancha : irAReservarBuscando}
                      accessibilityRole="button"
                      accessibilityLabel="Ver canchas libres en Reservas"
                      style={({ pressed }) => [styles.cambioBar, pressed && { opacity: 0.85 }]}
                    >
                      <Search color={C.textPrimary} size={16} strokeWidth={2.2} />
                      <Text style={styles.cambioBarText}>Ver canchas libres</Text>
                    </Pressable>
                  </>
                ) : null}
                {!cambioPendiente && accionesCambio.puedePedir ? (
                  <Pressable
                    onPress={() => {
                      setAccionesOpen(false);
                      navigation.navigate('ClubMatchChange', {
                        matchId: clubChallenge.match_id,
                        challengeId,
                      });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Pedir un cambio de hora, cancha o cuota del partido"
                    style={({ pressed }) => [styles.cambioBar, pressed && { opacity: 0.85 }]}
                  >
                    <RefreshCw color={C.textPrimary} size={16} strokeWidth={2.2} />
                    <Text style={styles.cambioBarText}>Pedir un cambio de hora, cancha o cuota</Text>
                  </Pressable>
                ) : !cambioPendiente && accionesCambio.esDeClubes && accionesCambio.soyAdmin ? (
                  <View style={[styles.hojaTarjeta, styles.hojaFila]}>
                    <RefreshCw color={C.textGhost} size={15} strokeWidth={2.2} />
                    <Text style={styles.hojaPista} numberOfLines={2}>
                      {accionesCambio.bloqueoPedir}
                    </Text>
                  </View>
                ) : null}

                {/* Informar y pedir revisión van antes que cancelar: son lo que
                    se hace después de que el encuentro salió mal. Cancelar va
                    al final, aparte, porque termina el encuentro. */}
                <IncomparecenciaYRevisionBar
                  incomparecencia={accionesIncomparecencia}
                  revision={accionesRevision}
                  ocupado={revisionBusy}
                  error={revisionError}
                  onInformar={informarIncomparecencia}
                  onSolicitar={pedirRevision}
                  style={styles.hojaTarjeta}
                />

                <CancelarEncuentroBar
                  acciones={accionesCancelar}
                  partido={cambioPartido}
                  // La sanción ya está visible sobre el hilo: repetirla acá
                  // pondría el mismo aviso dos veces.
                  sancion={null}
                  ocupado={cancelBusy}
                  error={cancelError}
                  onCancelar={cancelarEncuentro}
                  style={styles.hojaTarjeta}
                />

                <Text style={styles.hojaNota}>
                  Este chat lo ven quienes tengan permiso de chat en los dos clubes.
                </Text>
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>
      )}

      {t?.type === 'dm' && (
        <ReportPlayerSheet
          visible={reportOpen}
          username={perfilDm?.username || paramTitle.replace(/^@/, '')}
          onClose={() => setReportOpen(false)}
          onSubmit={handleSubmitReport}
        />
      )}

      <ReportPlayerSheet
        visible={mensajeAReportar !== null}
        titulo="Reportar mensaje"
        etiqueta="Mensaje"
        queSeReporta="este mensaje"
        onClose={() => setMensajeAReportar(null)}
        onSubmit={handleReportarMensaje}
      />

      {dialogo}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  sancionAviso: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    marginHorizontal: 14,
    marginTop: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: C.amberSoft,
  },
  sancionAvisoTxt: { flex: 1, color: C.amber, fontSize: 12, lineHeight: 16, fontFamily: F.bold },
  hojaFondo: { flex: 1, justifyContent: 'flex-end', backgroundColor: C.scrim },
  hoja: {
    maxHeight: '85%',
    backgroundColor: C.surface,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    paddingTop: 10,
    paddingBottom: 28,
  },
  hojaAgarre: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.grip,
    marginBottom: 12,
  },
  hojaTitulo: {
    color: C.textPrimary,
    fontSize: 17,
    fontFamily: F.extraBold,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  hojaContenido: { gap: 10, paddingBottom: 6 },
  // Cada acción de la hoja es una tarjeta con el mismo margen: las barras se
  // diseñaron como franjas sobre el hilo y acá quedaban de borde a borde.
  hojaTarjeta: {
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.border,
    borderBottomColor: C.border,
    backgroundColor: C.surfaceAlt,
  },
  hojaFila: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, minHeight: 44 },
  hojaPista: { flex: 1, color: C.textSecondary, fontSize: 12, lineHeight: 16, fontFamily: F.medium },
  hojaNota: { color: C.textSecondary, fontSize: 12, lineHeight: 17, paddingHorizontal: 16, marginTop: 4 },
  bannerWrap: { paddingHorizontal: 14, paddingTop: 10 },

  list: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10 },

  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: C.textSecondary, fontSize: 13 },

  challengeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 8,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: alfa(C.green, 0.45),
    backgroundColor: alfa(C.green, 0.10),
  },

  // Pedir un cambio es una acción secundaria: discreta y sin relleno verde,
  // para que no compita con el CTA principal de la cabecera del ciclo.
  cambioBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceAlt,
  },
  cambioBarText: {
    color: C.textPrimary,
    fontSize: 13,
    fontFamily: F.extraBold,
    includeFontPadding: false,
  },
  challengeBarText: { color: C.green, fontSize: 14, fontFamily: F.extraBold },
  challengeBarCreate: { backgroundColor: C.green, borderColor: C.green },
  challengeBarCreateText: { color: C.greenInk, fontSize: 14, fontFamily: F.extraBold },

  endedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 10 : 16,
    backgroundColor: C.composerBar,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  endedBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 10,
    borderRadius: 23,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: alfa(C.green, 0.35),
  },
  endedBtnText: { color: C.textPrimary, fontSize: 13, fontFamily: F.extraBold },
  endedBtnDanger: {
    flex: 1.1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 10,
    borderRadius: 23,
    backgroundColor: C.redSoft,
    borderWidth: 1,
    borderColor: C.redBorder,
  },
  endedBtnDangerText: { color: C.red, fontSize: 13, fontFamily: F.extraBold },
});
