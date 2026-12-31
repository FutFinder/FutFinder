import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Modal,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import NivelChip from '../components/club/NivelChip';
import {
  ArrowLeft,
  Shield,
  SlidersHorizontal,
  ArrowUpDown,
  Plus,
  ChevronRight,
} from 'lucide-react-native';

import Banner from '../components/Banner';
import PickerSheet from '../components/partidos/PickerSheet';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { esIntentoDeVolver } from '../utils/salidaDePantalla';
import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import { REGIONES, getComunasOfRegion } from '../data/regiones-chile';
import { getClubById } from '../services/clubs';
import { getMisClubesConPermiso } from '../services/clubPermissions';
import { estadoLabel } from '../services/clubChallengeRules';
import { challengeThreadKey, challengeThreadTitle } from '../utils/challengeThread';
import {
  publishOpenChallenge,
  updateOpenChallenge,
  cancelOpenChallenge,
  listMyOpenChallenges,
  listOpenChallenges,
  respondToOpenChallenge,
  getMyResponseTo,
  withdrawResponse,
  reconsiderMyResponse,
  listResponsesForOpenChallenge,
  rejectResponse,
  reconsiderResponse,
  acceptResponse,
} from '../services/clubOpenChallenges';
import { modalidadInline } from '../utils/clubMeta';
import { distanciaEntreClubes } from '../utils/distancia';
import { textoClubesBuscando } from '../utils/clubAvisos';
import { getSancionVigente } from '../services/clubSanctions';
import { textoDeSancion } from '../utils/cancelacionEncuentro';
import { resumenEstadisticas } from '../utils/historialClub';
import { haceCuanto } from '../utils/tiempoRelativo';
import {
  parseFechaHora,
  modalidadInicial,
  formatFecha,
  formatHora,
  borradorListo,
  ordenarPublicaciones,
  cierraEnLabel,
  esCerca,
  cierraPronto,
  contarFiltrosActivos,
} from '../utils/openChallengeBoard';

const PAGINA = 20;
const BLANK_DRAFT = { modalidad: 'futbol7', fechaStr: '', horaStr: '', zona: '', mensaje: '' };
const CAMPOS_DRAFT = ['modalidad', 'fechaStr', 'horaStr', 'zona', 'mensaje'];

/** ¿El borrador cambió respecto de cómo se abrió? (para «¿Descartar?»). */
function draftCambio(actual, base) {
  if (!actual || !base) return false;
  return CAMPOS_DRAFT.some((k) => String(actual[k] ?? '') !== String(base[k] ?? ''));
}
const CARRUSEL_GAP = 11;

/** 'YYYY-MM-DD' (como llega del calendario) a 'DD/MM/AAAA' (como pide el borrador). */
function isoADDMMAAAA(iso) {
  const partes = (iso || '').split('-');
  if (partes.length !== 3) return '';
  const [yyyy, mm, dd] = partes;
  return `${dd}/${mm}/${yyyy}`;
}

function draftDesdeFecha(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? { fechaStr: formatFecha(d), horaStr: formatHora(d) } : { fechaStr: '', horaStr: '' };
}

const ESTADO_TONE = {
  pendiente: 'neutral',
  negociacion: 'green',
  esperando_aprobacion: 'green',
  publicado: 'green',
  en_juego: 'green',
  esperando_resultado: 'green',
  finalizado: 'neutral',
  resultado_en_disputa: 'red',
  bloqueado_sancion: 'red',
  rechazado: 'red',
  sin_acuerdo: 'neutral',
  cancelado: 'neutral',
  expirado: 'neutral',
  aceptado: 'green',
};

function fmtFecha(iso) {
  if (!iso) return 'A coordinar';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'A coordinar';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const dia = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d.getDay()];
  return `${dia} ${dd}/${mm} · ${hh}:${mi}`;
}

/**
 * El «tablero abierto» de desafíos de un club (migración 112): publicar
 * que se busca rival sin elegir a nadie todavía, otros clubes responden, y
 * el que publicó elige una respuesta y entra al ciclo formal de siempre
 * (1 a 1) — mismo hilo, misma propuesta oficial, mismo partido. El tablero
 * es una puerta de entrada más a ese ciclo, no un sistema aparte.
 *
 * YA NO TIENE «DIRECTOS» PROPIO. El ícono del header que abría
 * recibidos/enviados 1 a 1 se quitó: esos avisos ya aparecen en «Actividad
 * reciente» de la portada de Clubes y se responden desde Avisos, así que
 * mantener una segunda puerta acá era redundante. Nada del ciclo formal
 * cambió — sigue viviendo en `services/clubChallenges.js` y
 * `NotificationsScreen`.
 *
 * A diferencia del mockup de referencia («FutFinder Desafíos»), NO hay
 * nivel del rival, valoración, ni etiquetas «Revancha»/«Invicto»: ninguno
 * de esos datos existe en la base (`clubMeta.js` ya lo documenta). Lo que
 * sí es real y se usa tal cual: modalidad, distancia por comuna, el
 * historial V/E/D del club (`club_estadisticas()`) y «Cerca»/urgencia de
 * cierre calculados de verdad (`openChallengeBoard.js`).
 */
export default function ClubChallengesScreen({ navigation, route }) {
  const {
    clubId, prefillFecha, abrirPublicar: abrirPublicarInicial,
    // El aviso de una respuesta nueva (migración 204) trae la publicación:
    // se abren directo sus respuestas, que es donde se elige.
    respuestasDe: respuestasDeAviso,
  } = route.params || {};
  const { width } = useWindowDimensions();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState(null);
  const [errorTablero, setErrorTablero] = useState(false);
  const [working, setWorking] = useState(false);
  // `working` deshabilita en el render siguiente; el ref corta el doble
  // toque en el mismo instante (dos aceptar/rechazar seguidos).
  const workingRef = useRef(false);

  const [clubesPub, setClubesPub] = useState(null);
  const [clubesResp, setClubesResp] = useState(null);
  const [nombreDeMiClub, setNombreDeMiClub] = useState('Mi club');
  const [clubActual, setClubActual] = useState(null);
  // Un club sancionado no puede publicar, responder ni aceptar: se dice al
  // entrar, no después de llenar el formulario.
  const [sancion, setSancion] = useState(null);

  // ── Tablero abierto ────────────────────────────────────────────
  const [misPublicaciones, setMisPublicaciones] = useState([]);
  const [browsing, setBrowsing] = useState([]);
  const [misRespuestas, setMisRespuestas] = useState(new Map());
  const [filtroModalidad, setFiltroModalidad] = useState(null);
  const [filtroRegion, setFiltroRegion] = useState(null);
  const [filtroComuna, setFiltroComuna] = useState(null);
  const [filtroFromHour, setFiltroFromHour] = useState(0);
  const [filtroToHour, setFiltroToHour] = useState(23);
  const [sort, setSort] = useState('cerca');
  const [limite, setLimite] = useState(PAGINA);
  // La hora es local y se filtra en el teléfono: con ella puesta se trae más.
  const limiteEfectivo = filtroFromHour > 0 || filtroToHour < 23 ? Math.max(limite, 100) : limite;
  // Al cambiar de filtro, una respuesta anterior no debe pisar la nueva.
  const peticionRef = useRef(0);
  // `prefillFecha` llega del calendario del club («Publicar un desafío
  // para este día»): abre directo el borrador de publicar con esa fecha ya
  // puesta. `abrirPublicar` llega de «Crear partido de club» en Inicio,
  // eligiendo «Desafío abierto»: abre el mismo borrador, en blanco.
  const [subScreen, setSubScreen] = useState(prefillFecha || abrirPublicarInicial ? 'publicar' : 'lista'); // 'lista' | 'publicar' | 'editar' | 'respuestas'
  const [editId, setEditId] = useState(null);
  const [editingPub, setEditingPub] = useState(null);
  const [draft, setDraft] = useState(
    prefillFecha ? { ...BLANK_DRAFT, fechaStr: isoADDMMAAAA(prefillFecha) } : BLANK_DRAFT
  );
  // Cómo se abrió el borrador: contra esto se decide si hay algo que perder.
  const draftBaseRef = useRef(draft);
  const editIdRef = useRef(null);
  editIdRef.current = editId;
  // Se llegó directo a una sub-vista (desde el calendario, Inicio o un
  // aviso): ahí el atrás sale de la pantalla, porque la lista nunca se vio.
  const entradaDirectaRef = useRef(subScreen !== 'lista');
  const [respuestasDe, setRespuestasDe] = useState(null);
  const [respuestas, setRespuestas] = useState([]);
  // null = se pueden leer; 'cargando' | 'error' mientras no hay nada que afirmar.
  const [estadoRespuestas, setEstadoRespuestas] = useState(null);
  const [detalle, setDetalle] = useState(null);
  const [mensajeRespuesta, setMensajeRespuesta] = useState('');
  const [filtroSheetOpen, setFiltroSheetOpen] = useState(false);
  const [picker, setPicker] = useState(null); // 'region' | 'comuna' (del filtro)
  const [mineIndex, setMineIndex] = useState(0);

  /*
    DOS PERMISOS, DOS BOOLEANOS. Antes los dos se juntaban en uno solo y ese
    uno habilitaba acciones distintas: con sólo `answerChallenge` el tablero
    ofrecía «Publicar» y dejaba llenar el formulario entero para que el
    servidor lo rechazara al guardar, y con sólo `pubChallenge` ofrecía
    responder publicaciones ajenas y aceptar respuestas a la propia. El
    servidor nunca se dejó: lo que fallaba era la pantalla ofreciendo lo que
    no se podía terminar (migración 119).

      · `pubChallenge`   → publicar, editar y cancelar la publicación propia.
      · `answerChallenge`→ responder la publicación de otro club, y elegir o
                           rechazar una respuesta a la propia.
  */
  const puedoPublicar = Array.isArray(clubesPub) && clubesPub.includes(clubId);
  const puedoResponder = Array.isArray(clubesResp) && clubesResp.includes(clubId);

  const { confirmar, dialogo } = useConfirmacion();

  const borradorSucio =
    (subScreen === 'publicar' || subScreen === 'editar') && draftCambio(draft, draftBaseRef.current);

  /*
    ATRÁS DENTRO DEL TABLERO (auditoría de flujos, A14). Publicar, editar y
    ver respuestas son sub-vistas de esta misma pantalla, no pantallas
    apiladas: el atrás del sistema (gesto iOS, botón de Android, navegador)
    cerraba el tablero entero y el borrador se perdía sin aviso. Ahora
    retrocede un paso —a la lista—, igual que la flecha de la sub-vista, y
    si hay un borrador a medias pregunta antes de tirarlo.
  */
  const volverALista = () => {
    const ir = () => {
      entradaDirectaRef.current = false;
      setSubScreen('lista');
    };
    if (!borradorSucio) {
      ir();
      return;
    }
    confirmar(
      editId ? '¿Descartar los cambios?' : '¿Descartar el borrador?',
      editId
        ? 'La publicación queda como estaba.'
        : 'Si vuelves ahora, se pierde lo que llenaste del desafío.',
      ir,
      { confirmar: 'Descartar', cancelar: 'Seguir editando' }
    );
  };

  useConfirmarSalida({
    navigation,
    confirmar,
    // Sólo se pregunta al salir de la pantalla cuando se entró directo al
    // borrador; si no, el atrás vuelve a la lista (`alIntentarSalir`).
    sucio: borradorSucio,
    titulo: '¿Descartar el borrador?',
    mensaje: 'Si sales ahora, se pierde lo que llenaste del desafío.',
    textoSalir: 'Descartar',
    alIntentarSalir: (e) => {
      // Un push que lleva a otra pestaña no es «atrás»: no se intercepta.
      if (!esIntentoDeVolver(e?.data?.action)) return false;
      if (subScreen === 'lista' || entradaDirectaRef.current) return false;
      volverALista();
      return true;
    },
  });

  /*
    SIN PERMISO NO HAY FORMULARIO (auditoría de flujos, C9). El calendario
    y «Crear partido de club» abren directo el borrador de publicar, pero
    quien no tiene `pubChallenge` lo llenaba entero para que el servidor lo
    rechazara al final. Apenas se sabe el permiso, se le devuelve a la lista
    con el motivo. `null` es «no se pudo saber»: ahí no se decide nada.
  */
  useEffect(() => {
    if (subScreen !== 'publicar' || !Array.isArray(clubesPub) || puedoPublicar) return;
    entradaDirectaRef.current = false;
    setSubScreen('lista');
    setBanner({
      type: 'info',
      title: 'No puedes publicar desafíos',
      message: 'En este club sólo publican quienes tienen ese permiso. Pídeselo a un administrador.',
    });
  }, [subScreen, clubesPub, puedoPublicar]);

  const load = useCallback(async () => {
    const [{ data: clubesPubData }, { data: clubesRespData }, { data: miClub }, { data: vigente }] = await Promise.all([
      getMisClubesConPermiso(['pubChallenge']),
      getMisClubesConPermiso(['answerChallenge']),
      getClubById(clubId),
      getSancionVigente([clubId]),
    ]);
    setSancion(vigente || null);
    setClubesPub(clubesPubData ?? null);
    setClubesResp(clubesRespData ?? null);
    if (miClub?.nombre) setNombreDeMiClub(miClub.nombre);
    setClubActual(miClub || null);
    // Entrando directo al borrador, la modalidad del club se sabe recién acá;
    // sólo se pone si la persona no ha tocado nada.
    setDraft((d) => {
      if (d !== draftBaseRef.current) return d;
      if (editIdRef.current) return d;
      const conModalidad = { ...d, modalidad: modalidadInicial(miClub) };
      draftBaseRef.current = conModalidad;
      return conModalidad;
    });

    const peticion = ++peticionRef.current;
    const [{ data: mias, error: eMias }, { data: browse, error: eBrowse }] = await Promise.all([
      listMyOpenChallenges(clubId),
      listOpenChallenges({
        myClub: miClub,
        excludeClubId: clubId,
        modalidad: filtroModalidad,
        region: filtroRegion,
        comuna: filtroComuna,
        limit: limiteEfectivo,
      }),
    ]);
    if (peticion !== peticionRef.current) return;
    // Un fallo de red no es «no hay desafíos»: antes el tablero decía «Publica
    // el tuyo» y se perdían de vista las publicaciones propias, lo que
    // invitaba a publicar dos veces. Se deja lo último que cargó bien.
    if (eMias || eBrowse) {
      setErrorTablero(true);
      setLoading(false);
      return;
    }
    setErrorTablero(false);
    setMisPublicaciones(mias || []);
    setBrowsing(browse || []);

    if (browse?.length) {
      const pares = await Promise.all(browse.map((b) => getMyResponseTo(b.id, clubId)));
      const map = new Map();
      browse.forEach((b, i) => {
        if (pares[i]?.data) map.set(b.id, pares[i].data);
      });
      setMisRespuestas(map);
    } else {
      setMisRespuestas(new Map());
    }

    setLoading(false);
  }, [clubId, filtroModalidad, filtroRegion, filtroComuna, limiteEfectivo]);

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

  const abrirNegociacion = (challenge) => {
    const threadKey = challengeThreadKey(challenge?.id);
    if (!threadKey) return;
    const esRecibido = challenge.club_retado_id === clubId;
    const titulo = challengeThreadTitle({
      club_retador: esRecibido ? challenge.otroClub : { nombre: nombreDeMiClub },
      club_retado: esRecibido ? { nombre: nombreDeMiClub } : challenge.otroClub,
    });
    navigation.navigate('ChatThread', {
      threadKey,
      title: titulo,
      subtitle: estadoLabel(challenge.estado),
      challengeId: challenge.id,
    });
  };

  // ── Tablero abierto: acciones ─────────────────────────────────
  const abrirPublicar = () => {
    const enBlanco = { ...BLANK_DRAFT, modalidad: modalidadInicial(clubActual) };
    draftBaseRef.current = enBlanco;
    setDraft(enBlanco);
    setBanner(null);
    setEditId(null);
    setSubScreen('publicar');
  };

  const abrirEditar = (pub) => {
    const base = {
      modalidad: pub.modalidad,
      ...draftDesdeFecha(pub.fecha_propuesta),
      zona: pub.zona || '',
      mensaje: pub.mensaje || '',
    };
    draftBaseRef.current = base;
    setDraft(base);
    setEditId(pub.id);
    setEditingPub(pub);
    // «Cambios guardados» de la vez anterior no es de esta edición.
    setBanner(null);
    setSubScreen('editar');
  };

  // Con respuestas recibidas, cambiar la fecha o el formato las suelta: cada
  // club tiene que confirmar que el partido nuevo también le sirve (285).
  const handleSubmitDraft = () => {
    const pub = editId ? misPublicaciones.find((p) => p.id === editId) : null;
    const fecha = parseFechaHora(draft.fechaStr, draft.horaStr);
    const cambia = pub?.respuestasCount > 0 && fecha
      && (pub.modalidad !== draft.modalidad
        || Math.abs(new Date(pub.fecha_propuesta).getTime() - fecha.getTime()) >= 60000);
    if (!cambia) return guardarDraft();
    return confirmar(
      '¿Cambiar el partido?',
      'Los clubes que respondieron tendrán que volver a responder, porque cambia lo que aceptaron. Les avisamos.',
      guardarDraft,
      { confirmar: 'Cambiar', cancelar: 'Volver' }
    );
  };

  const guardarDraft = async () => {
    const fecha = parseFechaHora(draft.fechaStr, draft.horaStr);
    if (!fecha) {
      setBanner({ type: 'error', title: 'Fecha inválida', message: 'Usa el formato DD/MM/AAAA y HH:MM.' });
      return;
    }
    if (fecha.getTime() < Date.now()) {
      setBanner({ type: 'error', title: 'Fecha pasada', message: 'La fecha propuesta debe ser futura.' });
      return;
    }
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const payload = { modalidad: draft.modalidad, fechaPropuesta: fecha, zona: draft.zona, mensaje: draft.mensaje };
    const { error } = editId ? await updateOpenChallenge(editId, payload) : await publishOpenChallenge({ clubId, ...payload });
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo guardar', message: error.message });
      return;
    }
    // Guardado: ya no hay borrador que perder.
    draftBaseRef.current = draft;
    entradaDirectaRef.current = false;
    setSubScreen('lista');
    setBanner({
      type: 'success',
      title: editId ? 'Cambios guardados' : 'Publicado',
      message: editId ? '' : 'Ya está visible para otros clubes cercanos.',
    });
    await load();
  };

  // Retirar es definitivo (pasa a `cancelado`, sin vuelta): se confirma.
  const handleCancelPublicacion = (pub) => {
    confirmar(
      '¿Retirar la publicación?',
      'Deja de verse en el tablero y ya no podrás elegir a los clubes que respondieron. No se puede deshacer.',
      () => retirarPublicacion(pub),
      { confirmar: 'Retirar', cancelar: 'Volver' }
    );
  };

  const retirarPublicacion = async (pub) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await cancelOpenChallenge(pub.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo retirar', message: error.message });
      return;
    }
    draftBaseRef.current = draft;
    entradaDirectaRef.current = false;
    setSubScreen('lista');
    await load();
  };

  // La publicación cuyas respuestas se están mirando, para descartar una
  // respuesta lenta de la que se miró antes.
  const respuestasDeRef = useRef(null);
  const abrirRespuestas = async (pub) => {
    // Vaciar ANTES de pedir: si no, B mostraba un rato las respuestas de A, y
    // «Aceptar» ahí aceptaba una respuesta de A y cerraba A.
    respuestasDeRef.current = pub.id;
    setRespuestas([]);
    setRespuestasDe(pub.id);
    setEstadoRespuestas('cargando');
    setSubScreen('respuestas');
    const { data, error } = await listResponsesForOpenChallenge(pub.id);
    if (respuestasDeRef.current !== pub.id) return;
    setEstadoRespuestas(error ? 'error' : null);
    setRespuestas(data || []);
  };

  // Llegando desde el aviso, o recargando su dirección, se abre una sola vez.
  useEffect(() => {
    if (!respuestasDeAviso) return;
    // Desde el aviso la lista nunca se vio: el atrás sale de la pantalla.
    entradaDirectaRef.current = true;
    abrirRespuestas({ id: respuestasDeAviso });
  }, [respuestasDeAviso]);

  const recargarRespuestas = async () => {
    if (!respuestasDe) return;
    const { data, error } = await listResponsesForOpenChallenge(respuestasDe);
    // Si falla la recarga se queda lo que había a la vista.
    if (error) return;
    setRespuestas(data || []);
  };

  // Aceptar cierra la publicación y rechaza a todos los demás que
  // respondieron (`aceptar_respuesta_desafio_abierto`): se confirma.
  const handleAceptarRespuesta = (resp) => {
    const nombre = resp.club?.nombre || 'este club';
    confirmar(
      `¿Aceptar a ${nombre}?`,
      `Se abre la negociación con ${nombre}, tu publicación se cierra y las demás respuestas quedan rechazadas.`,
      () => aceptarRespuesta(resp),
      { confirmar: 'Aceptar', cancelar: 'Volver', tono: 'positivo' }
    );
  };

  const aceptarRespuesta = async (resp) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { data, error } = await acceptResponse(resp.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo aceptar', message: error.message });
      return;
    }
    entradaDirectaRef.current = false;
    setSubScreen('lista');
    setBanner({
      type: 'success',
      title: 'Desafío aceptado',
      message: `Se abrió el chat de negociación con ${resp.club?.nombre || 'el club'}.`,
    });
    await load();
    if (data) {
      abrirNegociacion({
        id: data.id,
        estado: 'negociacion',
        // El lado real lo decide el servidor, no se asume: `club_retado_id`
        // viene de la fila que devolvió `aceptar_respuesta_desafio_abierto`.
        // Asumir «mi club siempre es el retado» dejaba el título del chat
        // («{retador} vs {retado}») al revés cuando la convención real era
        // la otra.
        club_retado_id: data.club_retado_id,
        otroClub: resp.club,
      });
    }
  };

  const handleRechazarRespuesta = async (resp) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await rejectResponse(resp.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo rechazar', message: error.message });
      return;
    }
    await recargarRespuestas();
  };

  const handleReconsiderarRespuesta = async (resp) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await reconsiderResponse(resp.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo reconsiderar', message: error.message });
      return;
    }
    await recargarRespuestas();
  };

  const abrirDetalle = (pub) => {
    // Lo que falle dentro de la hoja se muestra en ella: no arrastra un aviso viejo.
    setBanner(null);
    setDetalle(pub);
    setMensajeRespuesta('');
  };

  const cerrarDetalle = () => setDetalle(null);

  // Para decidir hay que poder mirar al otro club: su historial y su gente.
  const verClub = (id) => {
    if (!id) return;
    setDetalle(null);
    navigation.navigate('ClubDetail', { clubId: id });
  };

  // La hoja sigue a la lista, no a la copia del momento en que se abrió: si el
  // otro club la edita se ve lo nuevo, y si la retira no se ofrece responder.
  const detalleVivo = detalle ? browsing.find((b) => b.id === detalle.id) : null;

  const handleEnviarRespuesta = async () => {
    if (!detalle) return;
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await respondToOpenChallenge(detalle.id, { clubId, mensaje: mensajeRespuesta });
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo responder', message: error.message });
      load();
      return;
    }
    const club = detalle.club;
    setDetalle(null);
    setBanner({ type: 'success', title: 'Respuesta enviada', message: `${club?.nombre || 'El club'} la verá y podrá elegirla.` });
    await load();
  };

  const handleRetirarMiRespuesta = (resp) => {
    confirmar(
      '¿Retirar tu respuesta?',
      'El club que publicó ya no podrá elegirte. Puedes volver a responder mientras la publicación siga abierta.',
      () => retirarMiRespuesta(resp),
      { confirmar: 'Retirar', cancelar: 'Volver' }
    );
  };

  const retirarMiRespuesta = async (resp) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await withdrawResponse(resp.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo retirar la respuesta', message: error.message });
      load();
      return;
    }
    await load();
  };

  const handleReconsiderarMiRespuesta = async (resp) => {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    const { error } = await reconsiderMyResponse(resp.id);
    workingRef.current = false;
    setWorking(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo reconsiderar', message: error.message });
      load();
      return;
    }
    await load();
  };

  const tema = temaDeClub(clubActual);
  const filtros = { modalidad: filtroModalidad, region: filtroRegion, comuna: filtroComuna, fromHour: filtroFromHour, toHour: filtroToHour };
  const listaOrdenada = ordenarPublicaciones(browsing, { ...filtros, sort });
  const filtrosActivos = contarFiltrosActivos(filtros);
  const cardWidth = Math.max(0, width - S.screenPadding * 2);

  const limpiarFiltros = () => {
    setFiltroModalidad(null);
    setFiltroRegion(null);
    setFiltroComuna(null);
    setFiltroFromHour(0);
    setFiltroToHour(23);
  };

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}>
            <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
          </Pressable>
          <Text style={styles.headerTitle}>Desafíos abiertos</Text>
          <View style={{ width: S.iconBtn }} />
        </View>
        <View style={styles.loadingBox}>
          <ActivityIndicator color={tema.main} />
        </View>
      </SafeAreaView>
    );
  }

  if (subScreen !== 'lista') {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <TableroSubScreen
          subScreen={subScreen}
          tema={tema}
          puedoResponder={puedoResponder}
          working={working}
          banner={banner}
          sancion={sancion}
          onVerClub={verClub}
          onCloseBanner={() => setBanner(null)}
          onBack={volverALista}
          draft={draft}
          setDraft={setDraft}
          onSubmitDraft={handleSubmitDraft}
          editId={editId}
          editingPub={editingPub}
          nombreDeMiClub={nombreDeMiClub}
          onCancelPublicacion={() => {
            const pub = misPublicaciones.find((p) => p.id === editId);
            if (pub) handleCancelPublicacion(pub);
          }}
          respuestas={respuestas}
          pubDeRespuestas={misPublicaciones.find((p) => p.id === respuestasDe) || null}
          estadoRespuestas={estadoRespuestas}
          onReintentarRespuestas={() => abrirRespuestas({ id: respuestasDe })}
          onAceptar={handleAceptarRespuesta}
          onRechazar={handleRechazarRespuesta}
          onReconsiderar={handleReconsiderarRespuesta}
        />
        {dialogo}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <Header navigation={navigation} buscando={textoClubesBuscando(browsing, browsing.length >= limiteEfectivo)} />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tema.main} colors={[tema.main]} />}
      >
        {/* Con la hoja abierta el aviso va en ella, no también detrás. */}
        {banner && !detalle ? <Banner {...banner} onClose={() => setBanner(null)} /> : null}
        {sancion ? <Banner type="error" title="Tu club está sancionado" message={textoDeSancion(sancion)} /> : null}

        {puedoPublicar && !sancion ? <PublicarBoton onPublicar={abrirPublicar} /> : null}

        <MisDesafiosCarrusel
          tema={tema}
          puedoPublicar={puedoPublicar}
          puedoResponder={puedoResponder}
          misPublicaciones={misPublicaciones}
          cardWidth={cardWidth}
          mineIndex={mineIndex}
          setMineIndex={setMineIndex}
          onVerRespuestas={abrirRespuestas}
          onEditar={abrirEditar}
        />

        <View style={styles.controlsRow}>
          <Pressable
            onPress={() => setFiltroSheetOpen(true)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.filterBtnBig, pressed && { opacity: 0.85 }]}
          >
            <SlidersHorizontal color={C.textPrimary} size={16} strokeWidth={2.1} />
            <Text style={styles.filterBtnBigText}>{filtrosActivos ? `Filtros · ${filtrosActivos}` : 'Filtros'}</Text>
          </Pressable>
          <Pressable
            onPress={() => setSort((s) => (s === 'cerca' ? 'pronto' : 'cerca'))}
            accessibilityRole="button"
            accessibilityLabel={`Orden: ${sort === 'cerca' ? 'más cerca' : 'fecha más próxima'}. Toca para cambiarlo`}
            style={({ pressed }) => [styles.sortBtnBig, pressed && { opacity: 0.85 }]}
          >
            <ArrowUpDown color={C.textSecondary} size={14} strokeWidth={2.1} />
            <Text style={styles.sortBtnBigText}>{sort === 'cerca' ? 'Más cerca' : 'Fecha más próxima'}</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>{filtrosActivos ? 'Resultados' : 'Desafíos abiertos'} ({listaOrdenada.length})</Text>
        {listaOrdenada.length === 0 ? (
          <View style={styles.emptyBoxDashed}>
            {/* Sin publicaciones de nadie no hay filtro que culpar: decir «calza
                con tus filtros» a quien no puso ninguno lo mandaba a buscar un
                criterio que no existe. */}
            <Text style={styles.emptyText}>
              {errorTablero
                ? 'No pudimos cargar los desafíos.\nRevisa tu conexión.'
                : browsing.length === 0 && !filtrosActivos
                ? 'Todavía no hay desafíos abiertos de otros clubes.\nPublica el tuyo para que te encuentren.'
                : 'Ningún desafío calza con tus filtros.\nPrueba con otra región u horario, o quita algún criterio.'}
            </Text>
            {errorTablero && (
              <Pressable onPress={load} accessibilityRole="button" hitSlop={8}>
                <Text style={[styles.emptyText, { color: tema.main, fontWeight: '700' }]}>Reintentar</Text>
              </Pressable>
            )}
          </View>
        ) : (
          listaOrdenada.map((pub) => (
            <CandidateCard key={pub.id} pub={pub} tema={tema} miRespuesta={misRespuestas.get(pub.id)} onOpen={() => abrirDetalle(pub)} />
          ))
        )}
        {browsing.length >= limiteEfectivo ? (
          <Pressable onPress={() => setLimite(limiteEfectivo + PAGINA)} accessibilityRole="button" hitSlop={8}>
            <Text style={[styles.emptyText, { color: tema.main }]}>Ver más desafíos</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <DetailSheet
        visible={!!detalle}
        pub={detalleVivo || detalle}
        cerrada={!!detalle && !detalleVivo}
        tema={tema}
        puedoResponder={puedoResponder}
        miRespuesta={detalle ? misRespuestas.get(detalle.id) : null}
        mensaje={mensajeRespuesta}
        setMensaje={setMensajeRespuesta}
        working={working}
        onClose={cerrarDetalle}
        onEnviar={handleEnviarRespuesta}
        onRetirar={handleRetirarMiRespuesta}
        onReconsiderar={handleReconsiderarMiRespuesta}
        banner={banner}
        sancion={sancion}
        onVerClub={verClub}
        onCloseBanner={() => setBanner(null)}
      />

      <FilterSheet
        visible={filtroSheetOpen}
        tema={tema}
        filtroModalidad={filtroModalidad}
        setFiltroModalidad={setFiltroModalidad}
        filtroRegion={filtroRegion}
        filtroComuna={filtroComuna}
        filtroFromHour={filtroFromHour}
        filtroToHour={filtroToHour}
        setFiltroFromHour={setFiltroFromHour}
        setFiltroToHour={setFiltroToHour}
        onAbrirPickerRegion={() => setPicker('region')}
        onAbrirPickerComuna={() => filtroRegion && setPicker('comuna')}
        count={listaOrdenada.length}
        onLimpiar={limpiarFiltros}
        onClose={() => setFiltroSheetOpen(false)}
      />

      <PickerSheet
        visible={picker === 'region'}
        onClose={() => setPicker(null)}
        title="Región"
        options={REGIONES.map((r) => r.nombre)}
        value={filtroRegion}
        searchPlaceholder="Buscar región…"
        allowClear
        clearLabel="Cualquier región"
        onSelect={(v) => {
          setFiltroRegion(v);
          setFiltroComuna(null);
        }}
      />
      <PickerSheet
        visible={picker === 'comuna'}
        onClose={() => setPicker(null)}
        title="Comuna"
        subtitle={filtroRegion ? `${getComunasOfRegion(filtroRegion).length} en ${filtroRegion}` : ''}
        options={filtroRegion ? getComunasOfRegion(filtroRegion) : []}
        value={filtroComuna}
        searchPlaceholder="Buscar comuna…"
        allowClear
        clearLabel="Cualquier comuna"
        onSelect={setFiltroComuna}
      />
      {dialogo}
    </SafeAreaView>
  );
}

function Header({ navigation, buscando }) {
  return (
    <View style={styles.header}>
      <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}>
        <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.headerTitle} numberOfLines={1}>Desafíos abiertos</Text>
        <Text style={styles.headerSubtitle} numberOfLines={1}>
          {buscando}
        </Text>
      </View>
    </View>
  );
}

/**
 * «Publicar desafío abierto», ancho y en el verde de la app (rediseño de
 * Clubes, 2026-11-26): es la acción principal de la pantalla, no un botón
 * chico en la esquina, y no lleva el color del club.
 */
function PublicarBoton({ onPublicar }) {
  return (
    <Pressable
      onPress={onPublicar}
      accessibilityRole="button"
      accessibilityLabel="Publicar desafío abierto"
      style={({ pressed }) => [styles.publicarAncho, pressed && { backgroundColor: C.greenActive }]}
    >
      <Plus color={C.textOnGreen} size={18} strokeWidth={2.6} />
      <Text style={styles.publicarAnchoTexto}>Publicar desafío abierto</Text>
    </Pressable>
  );
}

function EstadoBadge({ estado }) {
  const tone = ESTADO_TONE[estado] || 'neutral';
  const bg = tone === 'green' ? C.greenSoft : tone === 'red' ? C.redSoft : C.chip;
  const color = tone === 'green' ? C.green : tone === 'red' ? C.loss : C.textSecondary;
  return (
    <View style={[styles.estadoBadge, { backgroundColor: bg }]}>
      <Text style={[styles.estadoBadgeText, { color }]}>{estadoLabel(estado)}</Text>
    </View>
  );
}

/* ── Tablero abierto: carrusel de «Tus desafíos activos» ─────────── */

/** «Publicada recién» o «Publicada hace 5 min»; nunca «hace ahora». */
function publicadaHace(iso) {
  const cuanto = haceCuanto(iso);
  return cuanto && cuanto !== 'ahora' ? `Publicada hace ${cuanto}` : 'Publicada recién';
}

function MisDesafiosCarrusel({ tema, puedoPublicar, puedoResponder, misPublicaciones, cardWidth, mineIndex, setMineIndex, onVerRespuestas, onEditar }) {
  // El carrusel es la publicación del propio club: lo ve quien pueda hacer
  // algo con ella. Editarla es `pubChallenge`; mirar y elegir respuestas es
  // `answerChallenge`, y por eso cada botón pregunta por lo suyo.
  if (!puedoPublicar && !puedoResponder) return null;
  const activas = misPublicaciones.filter((p) => p.estado === 'abierto');
  if (activas.length === 0 || cardWidth <= 0) return null;

  const onScroll = (e) => {
    const x = e.nativeEvent.contentOffset.x;
    const i = Math.max(0, Math.min(activas.length - 1, Math.round(x / (cardWidth + CARRUSEL_GAP))));
    if (i !== mineIndex) setMineIndex(i);
  };

  return (
    <View style={styles.carruselBox}>
      <View style={styles.carruselHeadRow}>
        <View style={styles.carruselHeadLeft}>
          <View style={[styles.dotLive, { backgroundColor: tema.main }]} />
          <Text style={[styles.carruselHeadLabel, { color: tema.main }]}>TUS DESAFÍOS ACTIVOS · {activas.length}</Text>
        </View>
        {activas.length > 1 && (
          <View style={styles.dotsRow}>
            {activas.map((_, i) => (
              <View
                key={i}
                style={[styles.dot, { width: i === mineIndex ? 16 : 5, backgroundColor: i === mineIndex ? tema.main : C.chipStrong }]}
              />
            ))}
          </View>
        )}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + CARRUSEL_GAP}
        decelerationRate="fast"
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ gap: CARRUSEL_GAP }}
      >
        {activas.map((pub) => {
          const n = pub.respuestasCount || 0;
          const hayRespuestas = n > 0;
          return (
            <LinearGradient
              key={pub.id}
              colors={[C.surfaceAlt, C.surface]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[styles.mineCard, { width: cardWidth, borderColor: C.border }]}
            >
              <View style={styles.mineHeaderRow}>
                <View style={[styles.mineStateBadge, { backgroundColor: hayRespuestas ? tema.soft : C.chip }]}>
                  <Text style={[styles.mineStateBadgeText, { color: hayRespuestas ? tema.main : C.textMuted }]}>
                    {hayRespuestas ? 'Publicado' : 'Sin respuestas'}
                  </Text>
                </View>
                <Text style={styles.mineExpiry}>{cierraEnLabel(pub)}</Text>
              </View>
              <Text style={styles.mineTitle}>{modalidadInline(pub.modalidad)} · {fmtFecha(pub.fecha_propuesta)}</Text>
              <Text style={styles.mineSub} numberOfLines={1}>{pub.zona || 'Zona a coordinar por chat'}</Text>
              <View style={styles.mineActionsRow}>
                <Pressable
                  onPress={() => onVerRespuestas(pub)}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.mineCta,
                    { backgroundColor: hayRespuestas ? tema.main : C.chip },
                    pressed && { opacity: 0.85 },
                  ]}
                >
                  <Text style={[styles.mineCtaText, { color: hayRespuestas ? tema.ink : C.textPrimary }]}>
                    {hayRespuestas ? `Ver ${n} ${n === 1 ? 'respuesta' : 'respuestas'}` : 'Ver respuestas'}
                  </Text>
                </Pressable>
                {puedoPublicar ? (
                  <Pressable onPress={() => onEditar(pub)} accessibilityRole="button" accessibilityLabel="Editar publicación" style={({ pressed }) => [styles.mineEditBtn, pressed && { opacity: 0.7 }]}>
                    <Text style={styles.mineEditBtnText}>Editar</Text>
                  </Pressable>
                ) : null}
              </View>
            </LinearGradient>
          );
        })}
      </ScrollView>
    </View>
  );
}

/* ── Tablero abierto: tarjeta de candidato ──────────────────────── */

const RESPUESTA_MINI_LABEL = {
  pendiente: 'Respondida',
  retirada: null,
  rechazada: 'No elegida',
};

function CandidateCard({ pub, tema, miRespuesta, onOpen }) {
  const cerca = esCerca(pub.distanciaKm);
  const urgente = cierraPronto(pub);
  const chips = [modalidadInline(pub.modalidad), fmtFecha(pub.fecha_propuesta), pub.zona].filter(Boolean);
  const miniLabel = miRespuesta ? RESPUESTA_MINI_LABEL[miRespuesta.estado] : null;

  return (
    <Pressable onPress={onOpen} accessibilityRole="button" style={({ pressed }) => [styles.browseCard, pressed && { borderColor: tema.border }]}>
      <View style={styles.browseHeaderRow}>
        {pub.club?.foto_url ? (
          <Image source={{ uri: pub.club.foto_url }} style={styles.logo} />
        ) : (
          <View style={[styles.logo, styles.logoFallback]}>
            <Shield color={C.textMuted} size={18} strokeWidth={1.7} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.browseNameRow}>
            <Text style={styles.clubName} numberOfLines={1}>{pub.club?.nombre || 'Club'}</Text>
            {cerca && (
              <View style={[styles.tagChip, { backgroundColor: tema.soft }]}>
                <Text style={[styles.tagChipText, { color: tema.main }]}>Cerca</Text>
              </View>
            )}
          </View>
          <Text style={styles.metaText} numberOfLines={1}>
            {resumenEstadisticas(pub.estadisticas) || 'Sin partidos jugados'}
          </Text>
        </View>
        {distanciaEntreClubes(pub.distanciaKm) && (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.browseDist, { color: tema.main }]}>{distanciaEntreClubes(pub.distanciaKm)}</Text>
            <Text style={styles.browseDistSub}>de tu club</Text>
          </View>
        )}
      </View>

      {pub.club?.nivel ? <NivelChip nivel={pub.club.nivel} compacto style={styles.nivelEnTarjeta} /> : null}

      <View style={styles.chipsRow}>
        {chips.map((chip, i) => (
          <View key={i} style={styles.infoChip}>
            <Text style={styles.infoChipText} numberOfLines={1}>{chip}</Text>
          </View>
        ))}
        {miniLabel && (
          <View style={styles.infoChip}>
            <Text style={styles.infoChipText}>{miniLabel}</Text>
          </View>
        )}
      </View>

      <Text style={[styles.browseExpiry, urgente && { color: '#E09A5A' }]}>{cierraEnLabel(pub)}</Text>
    </Pressable>
  );
}

/* ── Tablero abierto: hoja de detalle + responder ───────────────── */

function DetailSheet({ visible, pub, cerrada, tema, puedoResponder, miRespuesta, mensaje, setMensaje, working, onClose, onEnviar, onRetirar, onReconsiderar, banner, onCloseBanner, sancion, onVerClub }) {
  const facts = pub
    ? [
        { k: 'Formato', v: modalidadInline(pub.modalidad) },
        { k: 'Cuándo', v: fmtFecha(pub.fecha_propuesta) },
        { k: 'Zona', v: pub.zona || 'A coordinar' },
        { k: 'Cierre', v: cierraEnLabel(pub).replace('Cierra en', 'En') },
      ]
    : [];

  // El Modal se mantiene montado aunque `pub` ya se haya limpiado, para que
  // el fade de cierre alcance a jugar (si se desmonta junto con `pub` en el
  // mismo render, la hoja desaparece de golpe en vez de apagarse).
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          {/* La hoja es un Modal: el aviso de la pantalla quedaría detrás. */}
          {pub && banner ? <Banner {...banner} onClose={onCloseBanner} /> : null}
          {pub && (
            <>
              <Pressable
                onPress={() => onVerClub(pub.club_id)}
                accessibilityRole="button"
                accessibilityLabel={`Ver el club ${pub.club?.nombre || ''}`.trim()}
                style={({ pressed }) => [styles.sheetHeaderRow, pressed && { opacity: 0.7 }]}
              >
                {pub.club?.foto_url ? (
                  <Image source={{ uri: pub.club.foto_url }} style={styles.logoLg} />
                ) : (
                  <View style={[styles.logoLg, styles.logoFallback]}>
                    <Shield color={C.textMuted} size={20} strokeWidth={1.7} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>{pub.club?.nombre || 'Club'}</Text>
                  <Text style={styles.sheetSubtitle} numberOfLines={1}>{resumenEstadisticas(pub.estadisticas) || 'Sin partidos jugados'}</Text>
                </View>
                <NivelChip nivel={pub.club?.nivel} compacto />
                <ChevronRight color={C.textMuted} size={18} strokeWidth={2.2} />
              </Pressable>

              <View style={styles.factsGrid}>
                {facts.map((fa) => (
                  <View key={fa.k} style={styles.factCard}>
                    <Text style={styles.factLabel}>{fa.k}</Text>
                    <Text style={styles.factValue} numberOfLines={2}>{fa.v}</Text>
                  </View>
                ))}
              </View>

              {pub.mensaje ? <Text style={styles.sheetMensaje}>&quot;{pub.mensaje}&quot;</Text> : null}

              {cerrada ? (
                <View style={styles.sheetRespondedBox}>
                  <Text style={styles.sheetRespondedTextMuted}>
                    Esta publicación ya se cerró. Si eligieron a tu club, el chat del desafío aparece en Chat.
                  </Text>
                </View>
              ) : null}

              {/* Sin permiso la hoja quedaba muda: se dice por qué no hay botón. */}
              {!cerrada && !puedoResponder ? (
                <View style={styles.sheetRespondedBox}>
                  <Text style={styles.sheetRespondedTextMuted}>
                    Solo administradores o capitanes con permiso pueden responder.
                  </Text>
                </View>
              ) : null}

              {!cerrada && puedoResponder && sancion && miRespuesta?.estado !== 'pendiente' ? (
                <View style={styles.sheetRespondedBox}>
                  <Text style={styles.sheetRespondedTextMuted}>{textoDeSancion(sancion)}</Text>
                </View>
              ) : null}

              {!cerrada && puedoResponder && (!sancion || miRespuesta?.estado === 'pendiente') && (
                miRespuesta ? (
                  miRespuesta.estado === 'pendiente' ? (
                    <View style={styles.sheetRespondedBox}>
                      <Text style={styles.sheetRespondedText}>Ya enviaste tu respuesta. {pub.club?.nombre || 'El club'} todavía no elige.</Text>
                      <Pressable
                        onPress={() => onRetirar(miRespuesta)}
                        accessibilityRole="button"
                        disabled={working}
                        style={({ pressed }) => [styles.withdrawFullBtn, pressed && !working && { opacity: 0.7 }]}
                      >
                        <Text style={styles.withdrawFullBtnText}>Retirar respuesta</Text>
                      </Pressable>
                    </View>
                  ) : miRespuesta.estado === 'retirada' ? (
                    <Pressable
                      onPress={() => onReconsiderar(miRespuesta)}
                      accessibilityRole="button"
                      disabled={working}
                      style={({ pressed }) => [styles.sheetPrimary, { backgroundColor: C.green }, pressed && !working && { opacity: 0.85 }]}
                    >
                      <Text style={[styles.sheetPrimaryText, { color: C.textOnGreen }]}>Volver a responder</Text>
                    </Pressable>
                  ) : (
                    <View style={styles.sheetRespondedBox}>
                      <Text style={styles.sheetRespondedTextMuted}>No fue elegida esta vez.</Text>
                    </View>
                  )
                ) : (
                  <>
                    <TextInput
                      value={mensaje}
                      onChangeText={setMensaje}
                      placeholder="Cuéntales por qué les sirve (opcional)" accessibilityLabel="Mensaje para el otro club, opcional"
                      placeholderTextColor={C.textMuted}
                      multiline
                      maxLength={300}
                      style={styles.sheetTextarea}
                    />
                    <Pressable
                      onPress={onEnviar}
                      accessibilityRole="button"
                      disabled={working}
                      style={({ pressed }) => [styles.sheetPrimary, { backgroundColor: C.green }, pressed && !working && { opacity: 0.85 }, working && { opacity: 0.6 }]}
                    >
                      {working ? <ActivityIndicator color={C.textOnGreen} /> : <Text style={[styles.sheetPrimaryText, { color: C.textOnGreen }]}>Enviar respuesta</Text>}
                    </Pressable>
                  </>
                )
              )}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/* ── Tablero abierto: hoja de filtros ────────────────────────────── */

const MODALIDAD_OPCIONES = [
  { value: null, label: 'Cualquiera' },
  { value: 'futbol5', label: 'Fútbol 5' },
  { value: 'futbol7', label: 'Fútbol 7' },
  { value: 'futbol11', label: 'Fútbol 11' },
];

const hhmm = (h) => `${String(h).padStart(2, '0')}:00`;

/**
 * Región, comuna y horario filtran contra datos que el club y la
 * publicación YA tienen registrados (`clubs.region`/`clubs.comuna`,
 * `fecha_propuesta`) — no piden nada nuevo. El orden («Ordenar por») vive
 * afuera de esta hoja, como botón aparte junto a «Filtros»: no es un
 * filtro que reduzca la lista, así que no compite por espacio acá dentro.
 */
function FilterSheet({
  visible,
  tema,
  filtroModalidad,
  setFiltroModalidad,
  filtroRegion,
  filtroComuna,
  filtroFromHour,
  filtroToHour,
  setFiltroFromHour,
  setFiltroToHour,
  onAbrirPickerRegion,
  onAbrirPickerComuna,
  count,
  onLimpiar,
  onClose,
}) {
  const horarioAcotado = filtroFromHour > 0 || filtroToHour < 23;

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <View style={styles.filterSheetHeadRow}>
            <View>
              <Text style={styles.sheetTitle}>Filtros</Text>
              <Text style={styles.sheetSubtitle}>{count} {count === 1 ? 'coincide' : 'coinciden'}</Text>
            </View>
            <Pressable onPress={onLimpiar} accessibilityRole="button" style={({ pressed }) => [styles.clearBtn, pressed && { opacity: 0.7 }]}>
              <Text style={styles.clearBtnText}>Limpiar</Text>
            </Pressable>
          </View>

          <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            <Text style={styles.fieldLabel}>Formato</Text>
            <View style={styles.chipsRow}>
              {MODALIDAD_OPCIONES.map((o) => {
                const activo = filtroModalidad === o.value;
                return (
                  <Pressable
                    key={o.label}
                    onPress={() => setFiltroModalidad(o.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: filtroModalidad === o.value }}
                    style={[styles.optionChip, activo && { backgroundColor: tema.soft, borderColor: tema.main }]}
                  >
                    <Text style={[styles.optionChipText, activo && { color: tema.main }]}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Región</Text>
            <Pressable onPress={onAbrirPickerRegion} accessibilityRole="button" accessibilityLabel={`Región: ${filtroRegion || 'todas'}`} style={({ pressed }) => [styles.pickerField, pressed && { opacity: 0.85 }]}>
              <Text style={[styles.pickerFieldText, !filtroRegion && { color: C.textMuted }]} numberOfLines={1}>
                {filtroRegion || 'Todas las regiones'}
              </Text>
            </Pressable>

            <Text style={styles.fieldLabel}>Comuna</Text>
            <Pressable
              onPress={onAbrirPickerComuna}
              accessibilityRole="button"
              accessibilityLabel={`Comuna: ${filtroComuna || 'todas'}`}
              disabled={!filtroRegion}
              style={({ pressed }) => [styles.pickerField, pressed && filtroRegion && { opacity: 0.85 }, !filtroRegion && { opacity: 0.5 }]}
            >
              <Text style={[styles.pickerFieldText, !filtroComuna && { color: C.textMuted }]} numberOfLines={1}>
                {filtroComuna || (filtroRegion ? 'Todas las comunas' : 'Elige primero la región')}
              </Text>
            </Pressable>

            <View style={styles.fieldLabelRow}>
              <Text style={styles.fieldLabel}>Horario posible</Text>
              {horarioAcotado && <Text style={[styles.fieldLabelValue, { color: tema.main }]}>{hhmm(filtroFromHour)} a {hhmm(filtroToHour)}</Text>}
            </View>
            <View style={styles.hourBoundsRow}>
              <HourBound label="Desde" value={filtroFromHour} min={0} max={filtroToHour} onChange={setFiltroFromHour} tema={tema} />
              <HourBound label="Hasta" value={filtroToHour} min={filtroFromHour} max={23} onChange={setFiltroToHour} tema={tema} />
            </View>
          </ScrollView>

          <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.sheetPrimary, { backgroundColor: C.green, marginTop: 16 }, pressed && { opacity: 0.85 }]}>
            <Text style={[styles.sheetPrimaryText, { color: C.textOnGreen }]}>{count ? `Ver ${count} ${count === 1 ? 'desafío' : 'desafíos'}` : 'Ajustar filtros'}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function HourBound({ label, value, min, max, onChange, tema }) {
  const atMin = value <= min;
  const atMax = value >= max;
  return (
    <View style={styles.hourBoundBox}>
      <Text style={styles.hourBoundLabel}>{label}</Text>
      <View style={styles.hourBoundRow2}>
        <Pressable
          disabled={atMin}
          onPress={() => onChange(value - 1)}
          accessibilityRole="button"
          accessibilityLabel={`${label}: una hora menos`}
          style={({ pressed }) => [styles.hourBoundBtn, pressed && !atMin && { opacity: 0.7 }, atMin && { opacity: 0.35 }]}
        >
          <Text style={styles.hourBoundBtnText}>−</Text>
        </Pressable>
        <Text style={styles.hourBoundValue}>{hhmm(value)}</Text>
        <Pressable
          disabled={atMax}
          onPress={() => onChange(value + 1)}
          accessibilityRole="button"
          accessibilityLabel={`${label}: una hora más`}
          style={({ pressed }) => [styles.hourBoundBtn, pressed && !atMax && { opacity: 0.7, borderColor: tema.main }, atMax && { opacity: 0.35 }]}
        >
          <Text style={[styles.hourBoundBtnText, !atMax && { color: tema.main }]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

/* ── Tablero abierto: publicar/editar/respuestas ────────────────── */

function TableroSubScreen({
  subScreen,
  tema,
  puedoResponder,
  working,
  banner,
  onCloseBanner,
  onBack,
  draft,
  setDraft,
  onSubmitDraft,
  editId,
  editingPub,
  nombreDeMiClub,
  onCancelPublicacion,
  respuestas,
  estadoRespuestas,
  pubDeRespuestas,
  onReintentarRespuestas,
  onAceptar,
  onRechazar,
  onReconsiderar,
  sancion,
  onVerClub,
}) {
  const patch = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const listo = borradorListo(draft);

  const subtitulo =
    subScreen === 'publicar'
      ? nombreDeMiClub
      : subScreen === 'editar' && editingPub
      ? `${publicadaHace(editingPub.created_at)}${
          editingPub.respuestasCount ? ` · ${editingPub.respuestasCount} ${editingPub.respuestasCount === 1 ? 'respuesta' : 'respuestas'}` : ''
        }`
      : subScreen === 'respuestas'
      ? [
          // De cuál publicación: un club puede tener varias abiertas.
          pubDeRespuestas && `${modalidadInline(pubDeRespuestas.modalidad)} · ${fmtFecha(pubDeRespuestas.fecha_propuesta)}`,
          respuestas.length > 0 && `${respuestas.length} ${respuestas.length === 1 ? 'respuesta' : 'respuestas'}`,
        ].filter(Boolean).join(' · ')
      : '';

  // Como quedó entendida, no como se escribió: «2130» se publica 21:30.
  const cuando = listo ? parseFechaHora(draft.fechaStr, draft.horaStr) : null;
  const resumenTexto = listo
    ? `${modalidadInline(draft.modalidad)} · ${cuando ? `${formatFecha(cuando)} · ${formatHora(cuando)}` : `${draft.fechaStr} ${draft.horaStr}`}${draft.zona ? ` · ${draft.zona}` : ''}`
    : 'Completa la fecha y hora para continuar.';

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.subHeaderRow}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}>
          <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.subHeaderTitle} numberOfLines={1}>
            {subScreen === 'publicar' ? 'Publicar desafío' : subScreen === 'editar' ? 'Editar publicación' : 'Respuestas'}
          </Text>
          {!!subtitulo && (
            <Text style={styles.subHeaderSubtitle} numberOfLines={1}>
              {subtitulo}
            </Text>
          )}
        </View>
      </View>

      {banner && <Banner {...banner} onClose={onCloseBanner} />}
      {sancion ? <Banner type="error" title="Tu club está sancionado" message={textoDeSancion(sancion)} /> : null}

      {(subScreen === 'publicar' || subScreen === 'editar') && (
        <>
          <Text style={styles.fieldLabel}>Modalidad</Text>
          <View style={[styles.chipsRow, styles.chipsDeModalidad]}>
            {['futbol5', 'futbol7', 'futbol11'].map((m) => {
              const activo = draft.modalidad === m;
              return (
                <Pressable key={m} onPress={() => patch('modalidad', m)} accessibilityRole="radio" accessibilityState={{ checked: activo }} style={[styles.optionChip, activo && { backgroundColor: tema.soft, borderColor: tema.main }]}>
                  <Text style={[styles.optionChipText, activo && { color: tema.main }]}>{modalidadInline(m)}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.row2}>
            <View style={{ flex: 1 }}>
              <Text style={styles.fieldLabel}>Fecha propuesta</Text>
              <TextInput style={styles.input} placeholder="DD/MM/AAAA" accessibilityLabel="Fecha propuesta, día mes y año" placeholderTextColor={C.textMuted} value={draft.fechaStr} onChangeText={(v) => patch('fechaStr', v)} keyboardType="numbers-and-punctuation" />
            </View>
            <View style={{ width: 110 }}>
              <Text style={styles.fieldLabel}>Hora</Text>
              <TextInput style={styles.input} placeholder="HH:MM" accessibilityLabel="Hora propuesta" placeholderTextColor={C.textMuted} value={draft.horaStr} onChangeText={(v) => patch('horaStr', v)} keyboardType="numbers-and-punctuation" />
            </View>
          </View>
          <View style={styles.chipsRow}>
            {['20:00', '21:00', '22:00'].map((h) => (
              <Pressable key={h} onPress={() => patch('horaStr', h)} accessibilityRole="button" style={styles.hourChip}>
                <Text style={styles.hourChipText}>{h}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.fieldLabel}>Zona / cancha (opcional)</Text>
          <TextInput style={styles.input} placeholder="Ej: Cancha La Reina — o déjalo para acordar por chat" accessibilityLabel="Zona o recinto, opcional" placeholderTextColor={C.textMuted} value={draft.zona} onChangeText={(v) => patch('zona', v)} maxLength={120} />

          <Text style={styles.fieldLabel}>Mensaje (opcional)</Text>
          <TextInput style={[styles.input, styles.inputMultiline]} placeholder="Un saludo o detalles del reto..." accessibilityLabel="Mensaje, opcional" placeholderTextColor={C.textMuted} value={draft.mensaje} onChangeText={(v) => patch('mensaje', v)} multiline maxLength={300} />

          <Text style={styles.formSummary}>{resumenTexto}</Text>

          <Pressable
            onPress={onSubmitDraft}
            accessibilityRole="button"
            disabled={!listo || working || (!!sancion && !editId)}
            style={({ pressed }) => [styles.submitBtn, { backgroundColor: listo ? tema.main : C.chip }, !!sancion && !editId && { opacity: 0.45 }, pressed && listo && !working && { opacity: 0.85 }]}
          >
            {working ? (
              <ActivityIndicator color={listo ? tema.ink : C.textMuted} />
            ) : (
              <Text style={[styles.submitBtnText, { color: listo ? tema.ink : C.textMuted }]}>
                {listo ? (editId ? 'Guardar cambios' : 'Publicar desafío') : 'Falta la fecha y hora'}
              </Text>
            )}
          </Pressable>

          {editId && (
            <Pressable onPress={onCancelPublicacion} accessibilityRole="button" style={({ pressed }) => [styles.withdrawFullBtn, pressed && { opacity: 0.7 }]}>
              <Text style={styles.withdrawFullBtnText}>Retirar publicación</Text>
            </Pressable>
          )}
        </>
      )}

      {subScreen === 'respuestas' && (
        respuestas.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {estadoRespuestas === 'cargando'
                ? 'Cargando las respuestas…'
                : estadoRespuestas === 'error'
                ? 'No pudimos cargar las respuestas.\nRevisa tu conexión.'
                : 'Todavía nadie respondió.'}
            </Text>
            {estadoRespuestas === 'error' ? (
              <Pressable onPress={onReintentarRespuestas} accessibilityRole="button" hitSlop={8}>
                <Text style={[styles.emptyText, { color: C.green, fontFamily: F.bold }]}>Reintentar</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          respuestas.map((r) => (
            <View key={r.id} style={styles.responseCard}>
              {/* Atenuado lo rechazado, no «Reconsiderar»: parecía apagado. */}
              <Pressable
                onPress={() => onVerClub(r.club_id)}
                accessibilityRole="button"
                accessibilityLabel={`Ver el club ${r.club?.nombre || ''}`.trim()}
                style={({ pressed }) => [styles.browseHeaderRow, (pressed || r.estado === 'rechazada') && { opacity: 0.55 }]}
              >
                {r.club?.foto_url ? (
                  <Image source={{ uri: r.club.foto_url }} style={styles.logo} />
                ) : (
                  <View style={[styles.logo, styles.logoFallback]}>
                    <Shield color={C.textMuted} size={18} strokeWidth={1.7} />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.clubName} numberOfLines={1}>{r.club?.nombre || 'Club'}</Text>
                  <Text style={styles.metaText} numberOfLines={1}>{resumenEstadisticas(r.estadisticas) || 'Sin partidos jugados'}</Text>
                </View>
                {r.estado === 'rechazada' && <EstadoBadge estado="rechazado" />}
                <ChevronRight color={C.textMuted} size={18} strokeWidth={2.2} />
              </Pressable>
              {r.mensaje ? <Text style={[styles.responseMensaje, r.estado === 'rechazada' && { opacity: 0.55 }]}>&quot;{r.mensaje}&quot;</Text> : null}
              {puedoResponder && r.estado === 'pendiente' ? (
                <View style={styles.mineActionsRow}>
                  <Pressable onPress={() => onRechazar(r)} accessibilityRole="button" disabled={working} style={({ pressed }) => [styles.rejectBtn, (pressed || working) && { opacity: 0.7 }]}>
                    <Text style={styles.rejectBtnText}>Rechazar</Text>
                  </Pressable>
                  <Pressable onPress={() => onAceptar(r)} accessibilityRole="button" disabled={working || !!sancion} style={({ pressed }) => [styles.mineCta, { backgroundColor: C.green, flex: 1 }, (pressed || working) && { opacity: 0.85 }]}>
                    <Text style={[styles.mineCtaText, { color: C.textOnGreen }]}>Aceptar</Text>
                  </Pressable>
                </View>
              ) : puedoResponder && r.estado === 'rechazada' ? (
                <Pressable onPress={() => onReconsiderar(r)} accessibilityRole="button" disabled={working} style={({ pressed }) => [styles.mineEditBtn, styles.reconsiderBtn, (pressed || working) && { opacity: 0.7 }]}>
                  <Text style={styles.reconsiderBtnText}>Reconsiderar</Text>
                </Pressable>
              ) : null}
            </View>
          ))
        )
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: S.screenPadding,
    paddingTop: 4,
    paddingBottom: 12,
  },
  iconBtn: {
    width: S.iconBtn,
    height: S.iconBtn,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnPressed: { backgroundColor: C.chipStrong },
  headerTitle: { color: C.textPrimary, fontSize: 18, fontFamily: F.extraBold, letterSpacing: -0.3 },
  headerSubtitle: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold, marginTop: 2 },
  publicarAncho: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: 14,
    backgroundColor: C.green,
    marginBottom: 14,
  },
  nivelEnTarjeta: { marginTop: 10 },
  publicarAnchoTexto: { fontSize: 15, fontFamily: F.extraBold, color: C.textOnGreen },
  content: { padding: S.screenPadding, paddingBottom: 40 },

  emptyBox: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 40, paddingHorizontal: 20 },
  emptyBoxDashed: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 34,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.border,
    borderRadius: R.row,
  },
  emptyText: { color: C.textMuted, fontSize: 13, textAlign: 'center', lineHeight: 19 },

  sectionTitle: { color: C.textSecondary, fontSize: 10.5, fontFamily: F.extraBold, letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 10, marginTop: 6 },

  logo: { width: 44, height: 44, borderRadius: 13 },
  logoLg: { width: 46, height: 46, borderRadius: 13 },
  logoFallback: { backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.borderSoft },
  clubName: { color: C.textPrimary, fontSize: 15, fontFamily: F.extraBold },
  metaText: { color: C.textMuted, fontSize: 12, fontFamily: F.semiBold },
  estadoBadge: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4 },
  estadoBadgeText: { fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 0.4, textTransform: 'uppercase' },

  carruselBox: { marginBottom: 18 },
  carruselHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 9 },
  carruselHeadLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotLive: { width: 7, height: 7, borderRadius: 4 },
  carruselHeadLabel: { fontSize: 10.5, fontFamily: F.extraBold, letterSpacing: 1.4, textTransform: 'uppercase' },
  dotsRow: { flexDirection: 'row', gap: 4 },
  dot: { height: 5, borderRadius: 99 },

  mineCard: { borderRadius: R.hero, borderWidth: 1, padding: 16, paddingHorizontal: 18 },
  mineHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mineStateBadge: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4 },
  mineStateBadgeText: { fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 0.6, textTransform: 'uppercase' },
  mineExpiry: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold },
  mineTitle: { color: C.textPrimary, fontSize: 17, fontFamily: F.extraBold, letterSpacing: -0.3, marginTop: 10 },
  mineSub: { color: C.textMuted, fontSize: 12.5, fontFamily: F.semiBold, marginTop: 8 },
  mineActionsRow: { flexDirection: 'row', gap: 9, marginTop: 14 },
  mineCta: { flex: 1, borderRadius: R.iconBtn, alignItems: 'center', justifyContent: 'center', paddingVertical: 12 },
  mineCtaText: { fontSize: 13.5, fontFamily: F.extraBold },
  mineEditBtn: { borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  mineEditBtnText: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.bold },
  // Va solo y en columna: con `flex: 1` se aplastaba contra la fila de arriba.
  reconsiderBtn: { marginTop: 12 },
  reconsiderBtnText: { color: C.textPrimary, fontSize: 13, fontFamily: F.bold },

  controlsRow: { flexDirection: 'row', gap: 9, marginBottom: 16 },
  filterBtnBig: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    paddingVertical: 13,
  },
  filterBtnBigText: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.extraBold },
  sortBtnBig: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  sortBtnBigText: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold },

  browseCard: { backgroundColor: C.surface, borderRadius: R.row, borderWidth: 1, borderColor: C.borderSoft, padding: 15, marginBottom: 10 },
  browseHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  browseNameRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  browseDist: { fontSize: 13, fontFamily: F.extraBold },
  browseDistSub: { color: C.textMuted, fontSize: 10.5, fontFamily: F.semiBold, marginTop: 3 },
  browseExpiry: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold, marginTop: 12 },
  tagChip: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  tagChipText: { fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 0.6, textTransform: 'uppercase' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  chipsDeModalidad: { marginTop: 0, marginBottom: 10 },
  infoChip: { backgroundColor: C.chip, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6, maxWidth: 200 },
  infoChipText: { color: C.textSecondary, fontSize: 11, fontFamily: F.bold },

  subHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 },
  subHeaderTitle: { color: C.textPrimary, fontSize: 18, fontFamily: F.extraBold, letterSpacing: -0.3 },
  subHeaderSubtitle: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold, marginTop: 2 },
  formSummary: { color: C.textMuted, fontSize: 12, fontFamily: F.semiBold, lineHeight: 17, marginTop: 14 },

  fieldLabel: { color: C.textSecondary, fontSize: 11, fontFamily: F.extraBold, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 9, marginTop: 6 },
  optionChip: { borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14, paddingVertical: 11, marginBottom: 4 },
  optionChipText: { color: C.textSecondary, fontSize: 13, fontFamily: F.bold },
  row2: { flexDirection: 'row', gap: 12 },
  input: {
    backgroundColor: C.chip,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    color: C.textPrimary,
    fontSize: 15,
    fontFamily: F.semiBold,
    paddingHorizontal: 14,
    height: 50,
    marginBottom: 12,
  },
  inputMultiline: { height: 90, paddingTop: 14, textAlignVertical: 'top' },
  hourChip: { borderRadius: 999, borderWidth: 1, borderColor: C.border, paddingHorizontal: 13, paddingVertical: 8, marginTop: -4, marginBottom: 12 },
  hourChipText: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold },
  submitBtn: { height: 52, borderRadius: R.iconBtn, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  submitBtnText: { fontSize: 15, fontFamily: F.extraBold },
  withdrawFullBtn: { height: 50, borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.loss, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  withdrawFullBtnText: { color: C.loss, fontSize: 13.5, fontFamily: F.bold },

  responseCard: { backgroundColor: C.surface, borderRadius: R.row, borderWidth: 1, borderColor: C.borderSoft, padding: 15, marginBottom: 10 },
  responseMensaje: { backgroundColor: C.chip, borderRadius: 12, padding: 12, color: C.textSecondary, fontSize: 12.5, marginTop: 12 },
  rejectBtn: { borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  rejectBtnText: { color: C.textSecondary, fontSize: 13, fontFamily: F.bold },

  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: R.hero,
    borderTopRightRadius: R.hero,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingHorizontal: S.screenPadding,
    paddingTop: 14,
    paddingBottom: 30,
  },
  sheetHandle: { width: 40, height: 4, borderRadius: 3, backgroundColor: C.chipStrong, alignSelf: 'center', marginBottom: 14 },
  sheetHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sheetTitle: { color: C.textPrimary, fontSize: 17, fontFamily: F.extraBold, letterSpacing: -0.3 },
  sheetSubtitle: { color: C.textSecondary, fontSize: 12.5, marginTop: 4 },
  factsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 },
  factCard: { flexGrow: 1, flexBasis: '45%', backgroundColor: C.chip, borderWidth: 1, borderColor: C.borderSoft, borderRadius: R.iconBtn, padding: 12 },
  factLabel: { color: C.textMuted, fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 1, textTransform: 'uppercase' },
  factValue: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.bold, marginTop: 5 },
  sheetMensaje: { color: C.textSecondary, fontSize: 12.5, fontStyle: 'italic', marginTop: 14 },
  sheetTextarea: {
    backgroundColor: C.chip,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    color: C.textPrimary,
    fontSize: 14,
    padding: 14,
    height: 90,
    textAlignVertical: 'top',
    marginTop: 16,
    marginBottom: 14,
  },
  sheetPrimary: { height: 52, borderRadius: R.iconBtn, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  sheetPrimaryText: { fontSize: 15, fontFamily: F.extraBold },
  sheetRespondedBox: { marginTop: 16 },
  sheetRespondedText: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.semiBold, lineHeight: 18 },
  sheetRespondedTextMuted: { color: C.textMuted, fontSize: 12.5, fontFamily: F.semiBold },

  filterSheetHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  clearBtn: { borderRadius: R.iconBtn, borderWidth: 1, borderColor: C.border, paddingHorizontal: 13, paddingVertical: 9 },
  clearBtnText: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold },

  pickerField: {
    backgroundColor: C.chip,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 15,
    paddingVertical: 14,
    marginBottom: 6,
  },
  pickerFieldText: { color: C.textPrimary, fontSize: 14, fontFamily: F.semiBold },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  fieldLabelValue: { fontSize: 11.5, fontFamily: F.bold, marginBottom: 9, marginTop: 6 },
  hourBoundsRow: { flexDirection: 'row', gap: 9, marginTop: 2 },
  hourBoundBox: { flex: 1, backgroundColor: C.chip, borderWidth: 1, borderColor: C.border, borderRadius: R.iconBtn, padding: 10 },
  hourBoundLabel: { color: C.textMuted, fontSize: 9.5, fontFamily: F.extraBold, letterSpacing: 1, textTransform: 'uppercase', textAlign: 'center' },
  hourBoundRow2: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  hourBoundBtn: { flex: 0, width: 32, height: 32, borderRadius: 10, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  hourBoundBtnText: { color: C.textPrimary, fontSize: 18, fontFamily: F.bold, lineHeight: 20 },
  hourBoundValue: { flex: 1, textAlign: 'center', color: C.textPrimary, fontSize: 15, fontFamily: F.extraBold },
});
