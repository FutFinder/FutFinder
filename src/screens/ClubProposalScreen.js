import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, FileText, MapPin, Users, Wallet, Clock, Trophy } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import Banner from '../components/Banner';
import { Card, Button, IconButton, Chip } from '../components/reservas/ui';
import { FieldLabel, TextField, ChoiceCard } from '../components/reservas/recintoUi';
import LocationAutocomplete from '../components/LocationAutocomplete';
import {
  UBICACION_VACIA,
  seleccionarLugar,
  escribirDireccion,
  ubicacionFijada,
  ubicacionDraft,
} from '../utils/ubicacionPropuesta';
import { direccionCorta } from '../utils/direccionCorta';
import { supabase } from '../services/supabase';
import { getChallenge } from '../services/clubChallenges';
import { getMisMembresiasEn } from '../services/clubs';
import {
  crearPropuestaOficial,
  aprobarPropuesta,
  rechazarPropuesta,
  retirarPropuesta,
  getPropuestaVigente,
  nuevoClientToken,
} from '../services/clubProposals';
// NIVELES VIVE EN `matchRules`, no acá. `clubChallengeRules` lo importa
// para validar el borrador pero NO lo reexporta, así que pedírselo devolvía
// `undefined` y la pantalla reventaba al dibujar la fila de niveles — el
// error decía «Cannot read properties of undefined (reading 'map')» y no
// nombraba el archivo equivocado. Es el mismo agujero que `importaciones`
// ya cuidaba para `src/utils` y que ahora cuida también para `src/services`.
import { NIVELES_DESAFIO, modalidadLabel, nivelLabel } from '../services/matchRules';
import {
  DURACIONES,
  MODALIDADES,
  METODOS_INSCRIPCION,
  CUPOS_POR_CLUB,
  INSTRUCCIONES_MAX,
  validarPropuestaOficial,
  metodoLabel,
  cuposLabel,
} from '../services/clubChallengeRules';
import { leerCanchaFutFinder } from '../utils/canchaDelDesafio';
import { anotarCanchaDeLaPropuesta } from '../services/reservas';
import { formatCLP } from '../services/reservasRules';
import { referenciaDeCancha } from '../utils/reservasJugador';
import { guardarIntencion } from '../utils/intencionDeReserva';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { formularioCambiado } from '../utils/salidaDePantalla';
import { noSePudoCargar } from '../utils/errorDeCarga';
import { leerUsuarioLocal } from '../services/sesionLocal';
import { parseFechaHora } from '../utils/openChallengeBoard';

/**
 * Propuesta oficial de un desafío: crearla o revisar la que mandó el rival.
 *
 * params: { challengeId, modo: 'crear' | 'revisar', proposalId? }
 *
 * Es el paso donde la propuesta deja de ser tentativa. Por eso acá se piden
 * dirección exacta, hora y cuota, y no la zona aproximada del asistente de
 * desafío: esto es lo que van a leer TODOS los integrantes de los dos clubes
 * para decidir si van, y la RLS de `club_challenge_proposals` se lo permite
 * aunque no sean administradores.
 *
 * Aprobar publica el partido: antes del RPC hay un resumen final y la pregunta
 * voluntaria de si quien aprueba quiere reservar un cupo de su propio club.
 *
 * Usa los tokens de `reservas` y los componentes de `components/reservas`,
 * igual que sus pantallas hermanas `ClubChallengeScreen` y
 * `ClubChallengesScreen`: son pasos del mismo flujo y mezclar dos familias de
 * paleta en la misma secuencia se ve como dos verdes distintos.
 */
function formatDate(d) {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}
function formatTime(d) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

// Fechas: `parseFechaHora` (utils/openChallengeBoard) rechaza las imposibles
// como 31/02; la copia local las corría al día siguiente sin avisar.
const parseDateTime = parseFechaHora;

/** Fecha legible de una propuesta ya creada. */
function fechaLarga(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return 'Fecha por confirmar';
  return `${d.toLocaleDateString('es-CL', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  })} · ${formatTime(d)}`;
}

/** Un equipo completo de cada modalidad: 'futbol5' → '5'. */
const cuposDe = (modalidad) => String(modalidad).replace('futbol', '');

export default function ClubProposalScreen({ navigation, route }) {
  const { challengeId, modo = 'crear', proposalId = null, canchaFutFinder = null } = route.params || {};

  /**
   * Vuelve al hilo AVISANDO de que la propuesta cambió.
   *
   * Un `goBack()` pelado no basta: el hilo ya está montado, su efecto de carga
   * sólo corre al montar y el sondeo de respaldo no relee la propuesta. Sin
   * este aviso, quien acababa de mandar la propuesta oficial volvía y seguía
   * viendo el botón «Crear propuesta oficial», como si no hubiera pasado nada.
   * Es el mismo mecanismo que ya usaban «Pedir un cambio» y el resultado.
   */
  const volverAlHilo = useCallback(() => {
    if (!challengeId) {
      if (navigation.canGoBack()) navigation.goBack();
      return;
    }
    const threadKey = `challenge:${challengeId}`;
    const params = { threadKey, propuestaCambiada: Date.now() };
    const estado = navigation.getState?.();
    const rutas = estado?.routes || [];
    // Si el hilo sigue debajo, se vuelve a él (y se le avisa).
    if (rutas.some((r) => r.name === 'ChatThread' && r.params?.threadKey === threadKey)) {
      // `pop`: se vuelve al hilo que está debajo en vez de apilar otro.
      navigation.navigate({ name: 'ChatThread', params, merge: true, pop: true });
      return;
    }
    // Sin hilo debajo (no debería pasar: al volver de elegir cancha,
    // `irALaPropuesta` siempre lo deja), se cambia la propuesta por el hilo
    // en vez de apilarlo encima del formulario ya enviado.
    navigation.replace('ChatThread', params);
  }, [challengeId, navigation]);

  const [loading, setLoading] = useState(true);
  const [falloCarga, setFalloCarga] = useState(false);
  const [intento, setIntento] = useState(0);
  const [challenge, setChallenge] = useState(null);
  const [propuesta, setPropuesta] = useState(null);
  const [misClubIds, setMisClubIds] = useState([]);
  const [misClubIdsTodos, setMisClubIdsTodos] = useState([]);
  const [banner, setBanner] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [errores, setErrores] = useState({});

  // El token se genera UNA vez por pantalla y se conserva entre reintentos:
  // si se regenerara en cada toque, un reintento tras un timeout de red
  // crearía una segunda propuesta en vez de recuperar la primera.
  const tokenRef = useRef(nuevoClientToken());

  const manana = useMemo(() => {
    const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
    d.setHours(20, 0, 0, 0);
    return d;
  }, []);

  const [fechaStr, setFechaStr] = useState(formatDate(manana));
  const [horaStr, setHoraStr] = useState(formatTime(manana));
  const [duracionMin, setDuracionMin] = useState(90);
  // Dirección, cancha, comuna, región y el punto en el mapa van juntos en un
  // solo estado, y las dos transiciones viven en `utils/ubicacionPropuesta`.
  // No es preferencia de estilo: `LocationAutocomplete` dispara `onSelect` y
  // acto seguido `onChangeText` con la dirección elegida, así que con estados
  // sueltos y manejadores en línea el segundo callback borraba las
  // coordenadas que acababa de poner el primero. Con la forma funcional de
  // `setUbicacion` el resultado ya no depende del orden.
  const [ubicacion, setUbicacion] = useState(UBICACION_VACIA);
  const { direccion, canchaNombre, comuna, region } = ubicacion;
  const hayUbicacion = ubicacionFijada(ubicacion);
  const [modalidad, setModalidad] = useState('futbol7');
  // Con lo que parte el formulario: lo pactado en el desafío, si vino algo.
  const [inicial, setInicial] = useState({
    fechaStr: formatDate(manana), horaStr: formatTime(manana), modalidad: 'futbol7',
  });
  // Nace en `null` y no en 'recreativo': «no elegí» y «elegí recreativo»
  // son cosas distintas, y el servidor las guarda distintas desde la
  // migración 156. Un valor por defecto acá volvería a borrar esa
  // diferencia, que es justo el fallo que se vino a cerrar.
  const [nivel, setNivel] = useState(null);
  const [cuposPorClub, setCuposPorClub] = useState(cuposDe('futbol7'));
  const [metodoInscripcion, setMetodoInscripcion] = useState('orden_llegada');
  const [cuotaPorPersona, setCuotaPorPersona] = useState('0');
  const [instrucciones, setInstrucciones] = useState('');
  const [motivo, setMotivo] = useState('');
  // Cancha de FutFinder elegida desde Reservas (migración 202, lámina 3). Con
  // ella la propuesta se llena sola; «Escribir otra» la suelta y vuelve al
  // formulario de siempre.
  const [canchaFF, setCanchaFF] = useState(null);

  useEffect(() => {
    const c = leerCanchaFutFinder(canchaFutFinder);
    if (!c) return;
    setCanchaFF(c);
    const direccion = c.direccion || '';
    const lat = Number(c.latitud);
    const lng = Number(c.longitud);
    setUbicacion({
      direccion,
      canchaNombre: [c.canchaNombre, c.complejoNombre].filter(Boolean).join(' · '),
      comuna: c.comuna || '',
      region: c.region || '',
      coords: Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, direccion } : null,
    });
    if (c.fecha) {
      const [a, m, d] = String(c.fecha).split('-');
      setFechaStr(`${d}/${m}/${a}`);
    }
    if (c.hora) setHoraStr(c.hora);
    // El bloque reservable manda: si es de 60 min, la propuesta no puede
    // decir 90.
    if (DURACIONES.includes(Number(c.duracionMin))) setDuracionMin(Number(c.duracionMin));
  }, [canchaFutFinder]);

  // Los cupos siguen a la modalidad mientras nadie los haya escrito: elegir
  // «Fútbol 11» dejaba 7 por club.
  const elegirModalidad = (valor) => {
    if (cuposPorClub === cuposDe(modalidad)) setCuposPorClub(cuposDe(valor));
    setModalidad(valor);
  };

  // LAS DOS RESERVAS VOLUNTARIAS, con «No» por defecto en las dos.
  // `proponenteJuega` viaja en la propuesta y NO gasta cupo mientras esté
  // pendiente: se materializa al publicarse el partido. `meInscribo` es la de
  // quien aprueba, y se decide en el momento de aprobar. Cada una gasta un
  // cupo de SU club.
  const [proponenteJuega, setProponenteJuega] = useState(false);
  const [meInscribo, setMeInscribo] = useState(false);
  // El resumen final es un paso a propósito: aprobar publica el partido y no
  // se puede deshacer.
  const [confirmando, setConfirmando] = useState(false);

  // Formulario empezado y sin enviar: se pregunta antes de salir. Se compara
  // con los valores de fábrica. Ir a elegir cancha no pregunta: la búsqueda
  // se abre encima y la propuesta no se cierra.
  const { confirmar, dialogo } = useConfirmacion();
  const [enviada, setEnviada] = useState(false);
  useConfirmarSalida({
    navigation,
    sucio: !enviada && formularioCambiado(
      {
        fechaStr, horaStr, duracionMin, ubicacion, modalidad, nivel, cuposPorClub,
        metodoInscripcion, cuotaPorPersona, instrucciones, proponenteJuega, motivo,
      },
      {
        ...inicial, duracionMin: 90,
        ubicacion: UBICACION_VACIA, nivel: null,
        cuposPorClub: cuposDe(inicial.modalidad), metodoInscripcion: 'orden_llegada',
        cuotaPorPersona: '0', instrucciones: '', proponenteJuega: false, motivo: '',
      }
    ),
    confirmar,
  });

  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ data: ch, error: errDesafio }, { data: prop }, { data: { user } = {} }] = await Promise.all([
        getChallenge(challengeId),
        getPropuestaVigente(challengeId),
        leerUsuarioLocal(),
      ]);
      if (!alive) return;
      setFalloCarga(noSePudoCargar(errDesafio));
      setChallenge(ch || null);
      setPropuesta(prop || null);

      // La fecha y la modalidad con que se retaron: antes partía siempre en
      // «mañana 20:00, Fútbol 7» y había que copiarlas a mano. La cancha de
      // FutFinder trae su propio día y hora, y manda.
      const pactada = ch?.fecha_propuesta ? new Date(ch.fecha_propuesta) : null;
      const conFecha = pactada && pactada.getTime() > Date.now() && !leerCanchaFutFinder(canchaFutFinder);
      const partida = {
        ...(conFecha ? { fechaStr: formatDate(pactada), horaStr: formatTime(pactada) } : {}),
        ...(ch?.modalidad ? { modalidad: ch.modalidad } : {}),
      };
      setInicial((v) => ({ ...v, ...partida }));
      if (partida.fechaStr) { setFechaStr(partida.fechaStr); setHoraStr(partida.horaStr); }
      if (partida.modalidad) { setModalidad(partida.modalidad); setCuposPorClub(cuposDe(partida.modalidad)); }

      if (ch && user?.id) {
        const { data: membresias } = await getMisMembresiasEn(user.id, [
          ch.club_retador_id,
          ch.club_retado_id,
        ]);
        if (alive) {
          const filas = membresias || [];
          setMisClubIds(filas.filter((m) => m.rol === 'admin').map((m) => m.club_id));
          // Se guardan TODAS las membresías, no solo las de administrador:
          // aprobar y rechazar exigen no pertenecer al club proponente ni
          // siquiera como jugador. Con la lista filtrada por rol, quien
          // administra el club rival y juega en el proponente vería el botón
          // y se estrellaría contra el error del servidor.
          setMisClubIdsTodos(filas.map((m) => m.club_id));
        }
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [challengeId, proposalId, intento]);

  // Espejo exacto de la autorización de `aprobar_propuesta` y
  // `rechazar_propuesta`. La protección real es la del servidor; esto solo
  // evita ofrecer un botón que va a fallar.
  //
  //   A) soy administrador de un club del desafío distinto al proponente, y
  //   B) NO pertenezco al club proponente en ningún rol.
  //
  // `soyProponente` mira TODAS mis membresías, no solo las de administrador:
  // si juego en el club que propuso, ese club es mío aunque no lo administre.
  const soyProponente =
    !!propuesta && misClubIdsTodos.includes(propuesta.club_proponente_id);
  const soyAdminDelRival =
    !!propuesta && misClubIds.some((id) => id !== propuesta.club_proponente_id);
  const puedoResponder =
    !!propuesta && propuesta.estado === 'pendiente' && soyAdminDelRival && !soyProponente;

  // Caso raro pero real: administro el club rival y además pertenezco al que
  // propuso. No puedo responder, y hay que decir por qué en vez de dejar la
  // pantalla muda.
  const conflictoDePertenencia =
    !!propuesta && propuesta.estado === 'pendiente' && soyAdminDelRival && soyProponente;

  // `enviada`: tras crear, aprobar o pedir cambios se sigue viendo el resumen
  // (no el formulario vacío) mientras corre la salida.
  const revisando = modo === 'revisar' || enviada || (!!propuesta && propuesta.estado === 'pendiente');

  // Una sola salida programada, y se cancela si la pantalla se cierra antes:
  // sin esto, el timer hacía un goBack/replace sobre la pantalla siguiente.
  const salidaRef = useRef(null);
  useEffect(() => () => clearTimeout(salidaRef.current), []);
  // Bloqueo de respuesta: el estado tarda un render en deshabilitar botones.
  const respondiendoRef = useRef(false);
  const programarSalida = useCallback((fn, ms) => {
    if (salidaRef.current) return;
    salidaRef.current = setTimeout(() => {
      salidaRef.current = null;
      fn();
    }, ms);
  }, []);

  const handleCrear = useCallback(async () => {
    const fecha = parseDateTime(fechaStr, horaStr);
    const draft = {
      fecha,
      duracionMin,
      ...ubicacionDraft(ubicacion),
      modalidad,
      nivel,
      cuposPorClub: parseInt(cuposPorClub, 10),
      metodoInscripcion,
      cuotaPorPersona: parseInt(cuotaPorPersona, 10),
      instrucciones,
      proponenteJuega,
    };

    const { ok, errors } = validarPropuestaOficial(draft);
    setErrores(errors);
    if (!ok) {
      setBanner({
        type: 'error',
        title: 'Falta información',
        message: 'Revisa los campos marcados antes de enviar la propuesta.',
      });
      return;
    }

    setEnviando(true);
    const { data, error } = await crearPropuestaOficial(challengeId, draft, tokenRef.current);

    if (error) {
      setEnviando(false);
      setBanner({ type: 'error', title: 'No se pudo enviar', message: error.message });
      return;
    }
    // La cancha de FutFinder se anota aparte (migración 202). Si falla, la
    // propuesta igual salió, con su cancha escrita: no se le dice «no se
    // pudo enviar» a algo que sí se envió.
    if (canchaFF?.canchaId && data?.id) {
      await anotarCanchaDeLaPropuesta(data.id, canchaFF.canchaId);
    }
    setEnviando(false);
    setPropuesta(data);
    setEnviada(true);
    setBanner({
      type: 'success',
      title: 'Propuesta enviada',
      message: 'El club rival tiene que aprobarla para que el partido se publique.',
    });
    programarSalida(volverAlHilo, 1400);
  }, [
    canchaFF,
    fechaStr,
    horaStr,
    duracionMin,
    nivel,
    ubicacion,
    modalidad,
    cuposPorClub,
    metodoInscripcion,
    cuotaPorPersona,
    instrucciones,
    proponenteJuega,
    challengeId,
    volverAlHilo,
    programarSalida,
  ]);

  /**
   * Aprobar publica el partido. Una sola llamada, y la base garantiza que no
   * haya dos partidos aunque se pulse dos veces: `challenge_proposal_id` es
   * único y la RPC devuelve el partido que ya existe. Por eso el botón se
   * bloquea con `enviando` por comodidad, no por seguridad.
   */
  const handleAprobar = useCallback(async () => {
    if (!propuesta?.id || respondiendoRef.current) return;
    respondiendoRef.current = true;
    setEnviando(true);
    const { data, error } = await aprobarPropuesta(propuesta.id, meInscribo);
    setEnviando(false);

    if (error) {
      respondiendoRef.current = false;
      setBanner({ type: 'error', title: 'No se pudo aprobar', message: error.message });
      return;
    }

    setConfirmando(false);
    setEnviada(true);
    setPropuesta((p) => (p ? { ...p, estado: 'aprobada' } : p));
    setBanner({
      type: 'success',
      title: '¡Partido publicado!',
      message: `Ya pueden inscribirse: ${cuposLabel(propuesta.cupos_por_club)}.`,
    });

    // Al partido recién creado, no de vuelta al formulario.
    programarSalida(() => {
      if (data?.id) navigation.replace('MatchDetail', { matchId: data.id });
      else volverAlHilo();
    }, 1200);
  }, [propuesta?.id, propuesta?.cupos_por_club, meInscribo, navigation, volverAlHilo, programarSalida]);

  const handleRechazar = useCallback(async () => {
    if (!propuesta?.id || respondiendoRef.current) return;
    respondiendoRef.current = true;
    setEnviando(true);
    const { error } = await rechazarPropuesta(propuesta.id, motivo);
    setEnviando(false);
    if (error) {
      respondiendoRef.current = false;
      setBanner({ type: 'error', title: 'No se pudo responder', message: error.message });
      return;
    }
    setEnviada(true);
    // La propuesta deja de estar pendiente: así desaparecen «Aprobar» y
    // «Pedir cambios» y no se puede responder dos veces mientras sale.
    setPropuesta((p) => (p ? { ...p, estado: 'rechazada' } : p));
    setBanner({
      type: 'success',
      title: 'Pediste cambios',
      message: 'El desafío vuelve a la negociación y el club rival ya lo sabe.',
    });
    programarSalida(volverAlHilo, 1400);
  }, [propuesta?.id, motivo, volverAlHilo, programarSalida]);

  const soyAdminProponente = !!propuesta && misClubIds.includes(propuesta.club_proponente_id);
  const handleRetirar = useCallback(() => {
    if (!propuesta?.id) return;
    confirmar(
      '¿Retirar la propuesta?',
      'El club rival ya no podrá aprobarla y el desafío vuelve a la negociación. Podrán acordar otra.',
      async () => {
        if (respondiendoRef.current) return;
        respondiendoRef.current = true;
        setEnviando(true);
        const { error } = await retirarPropuesta(propuesta.id);
        setEnviando(false);
        if (error) {
          respondiendoRef.current = false;
          setBanner({ type: 'error', title: 'No se pudo retirar', message: error.message });
          return;
        }
        setEnviada(true);
        setPropuesta((p) => (p ? { ...p, estado: 'caducada' } : p));
        programarSalida(volverAlHilo, 1400);
      },
      { confirmar: 'Retirar', cancelar: 'Volver' }
    );
  }, [propuesta?.id, confirmar, volverAlHilo, programarSalida]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>
            {revisando ? 'Propuesta oficial' : 'Crear propuesta oficial'}
          </Text>
          <Text style={styles.headerSubtitle}>
            {revisando
              ? 'Los datos definitivos del partido'
              : 'Cancha, hora y cupos definitivos del partido'}
          </Text>
        </View>
        <IconButton icon={X} onPress={() => navigation.goBack()} accessibilityLabel="Cerrar" />
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={C.green} />
        </View>
      ) : !challenge && falloCarga ? (
        <View style={styles.content}>
          <Banner
            type="error"
            title="No pudimos cargar el desafío"
            message="Revisa tu conexión y vuelve a intentarlo."
          />
          <Button
            label="Reintentar"
            variant="secondary"
            onPress={() => {
              setLoading(true);
              setIntento((n) => n + 1);
            }}
          />
        </View>
      ) : !challenge ? (
        <View style={styles.content}>
          <Banner
            type="info"
            title="Este desafío ya no existe"
            message="Puede que se haya cerrado mientras tenías la pantalla abierta."
          />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

            {revisando && !propuesta ? (
              // Se abrió para revisar (desde el chat o un aviso) pero ya no hay
              // propuesta vigente: antes caía en el formulario de creación con
              // el título «Propuesta oficial».
              <>
                <Banner
                  type="info"
                  title="Esta propuesta ya no está vigente"
                  message="Puede que el otro club la haya retirado o que ya se haya respondido. Revisa el chat del desafío."
                />
                <Button label="Volver" variant="secondary" onPress={volverAlHilo} style={styles.submitBtn} />
              </>
            ) : revisando && propuesta ? (
              <>
                <Card style={styles.resumen}>
                  <Row icon={<Clock color={C.green} size={16} strokeWidth={2} />} label="Cuándo">
                    {`${fechaLarga(propuesta.fecha)} · ${propuesta.duracion_min} min`}
                  </Row>
                  <Row icon={<MapPin color={C.green} size={16} strokeWidth={2} />} label="Dónde">
                    {`${propuesta.cancha_nombre}\n${propuesta.direccion}\n${propuesta.comuna}, ${propuesta.region}`}
                  </Row>
                  {/* Lámina 3: el rival sabe si la cancha se puede reservar por
                      la app o si la coordinan ellos (migración 202). */}
                  <Text style={[styles.origenCancha, propuesta.cancha_reservable_id && styles.origenCanchaFF]}>
                    {propuesta.cancha_reservable_id
                      ? `Cancha de FutFinder · horario libre al ${fechaLarga(propuesta.created_at)}`
                      : 'Cancha escrita a mano · sin reserva por la app'}
                  </Text>
                  {/* MODALIDAD Y NIVEL SE MUESTRAN ACÁ aunque no se negocien.
                      El formulario los pide y la propuesta los guarda, pero
                      esta pantalla no los enseñaba: quien aprueba estaba
                      publicando un partido para los jugadores de SU club sin
                      ver si era fútbol 7 u 11 —que decide quién puede
                      jugar— ni con qué nivel iba a quedar clasificado. */}
                  <Row icon={<Trophy color={C.green} size={16} strokeWidth={2} />} label="Partido">
                    {[
                      modalidadLabel(propuesta) || 'Modalidad sin definir',
                      propuesta.nivel ? nivelLabel(propuesta.nivel) : 'Sin nivel declarado',
                    ].join(' · ')}
                  </Row>
                  <Row icon={<Users color={C.green} size={16} strokeWidth={2} />} label="Cupos">
                    {`${cuposLabel(propuesta.cupos_por_club)} · ${metodoLabel(
                      propuesta.metodo_inscripcion
                    )}`}
                  </Row>
                  <Row icon={<Wallet color={C.green} size={16} strokeWidth={2} />} label="Cuota">
                    {propuesta.cuota_por_persona > 0
                      ? `$${propuesta.cuota_por_persona.toLocaleString('es-CL')} por equipo`
                      : 'Sin cuota'}
                  </Row>
                  {!!propuesta.instrucciones && (
                    <Row
                      icon={<FileText color={C.green} size={16} strokeWidth={2} />}
                      label="Instrucciones"
                    >
                      {propuesta.instrucciones}
                    </Row>
                  )}
                </Card>

                {propuesta.estado === 'rechazada' && (
                  <Banner
                    type="info"
                    title="Esta propuesta quedó descartada"
                    message={
                      propuesta.motivo_rechazo ||
                      'El club rival pidió cambios y el desafío volvió a la negociación.'
                    }
                  />
                )}

                {soyProponente && propuesta.estado === 'pendiente' && (
                  <Banner
                    type="info"
                    title="Esperando al club rival"
                    message="La propuesta la responde el otro club. Te avisamos apenas lo haga. Si pasa la fecha sin respuesta, el desafío se cierra."
                  />
                )}
                {soyAdminProponente && propuesta.estado === 'pendiente' && (
                  <Button
                    label="Retirar la propuesta"
                    variant="secondary"
                    onPress={handleRetirar}
                    loading={enviando}
                    style={styles.submitBtn}
                  />
                )}
                {propuesta.estado === 'caducada' && (
                  <Banner
                    type="info"
                    title="Esta propuesta ya no está vigente"
                    message="Se retiró o pasó su fecha sin respuesta. Revisa el chat del desafío."
                  />
                )}

                {propuesta.estado === 'aprobada' && (
                  <Banner
                    type="success"
                    title="El partido ya está publicado"
                    message={`Los dos clubes pueden inscribirse: ${cuposLabel(
                      propuesta.cupos_por_club
                    )}.`}
                  />
                )}

                {conflictoDePertenencia && (
                  <Banner
                    type="info"
                    title="No puedes responder por el club rival"
                    message="Perteneces a los dos clubes, así que la respuesta la tiene que dar otro administrador. Puedes seguir la negociación en el chat."
                  />
                )}

                {puedoResponder && (
                  <>
                    <View style={styles.grupo}>
                      <FieldLabel>¿Quieres incluirte como jugador?</FieldLabel>
                      <SiNo
                        valor={meInscribo}
                        onChange={(v) => {
                          setMeInscribo(v);
                          // Cambiar de opinión reabre el resumen: lo que se
                          // confirmó ya no es lo que se va a hacer.
                          setConfirmando(false);
                        }}
                        siLabel="Sí, resérvame un cupo"
                        noLabel="No, solo apruebo"
                      />
                      <Text style={styles.ayuda}>
                        Ocuparías uno de los {propuesta.cupos_por_club} cupos de TU club. Es la única
                        vez que puedes incluirte sin que te confirme otro administrador.
                      </Text>
                    </View>

                    {confirmando ? (
                      <>
                        <View style={styles.confirmBox}>
                          <Text style={styles.confirmTitulo}>Antes de publicar, revisa</Text>
                          <Text style={styles.confirmLinea}>
                            · {fechaLarga(propuesta.fecha)} · {propuesta.duracion_min} min
                          </Text>
                          <Text style={styles.confirmLinea}>
                            · {propuesta.cancha_nombre}, {propuesta.comuna}
                          </Text>
                          <Text style={styles.confirmLinea}>
                            · {modalidadLabel(propuesta) || 'Modalidad sin definir'}
                            {propuesta.nivel ? ` · ${nivelLabel(propuesta.nivel)}` : ''}
                          </Text>
                          <Text style={styles.confirmLinea}>
                            · {cuposLabel(propuesta.cupos_por_club)} ·{' '}
                            {metodoLabel(propuesta.metodo_inscripcion)}
                          </Text>
                          <Text style={styles.confirmLinea}>
                            ·{' '}
                            {propuesta.cuota_por_persona > 0
                              ? `$${propuesta.cuota_por_persona.toLocaleString('es-CL')} por equipo`
                              : 'Sin cuota'}
                          </Text>
                          <Text style={styles.confirmLinea}>
                            · {meInscribo ? 'Te incluyes como jugador' : 'No te incluyes como jugador'}
                          </Text>
                          {propuesta.proponente_juega && (
                            <Text style={styles.confirmLinea}>
                              · Quien propuso pidió un cupo de su club
                            </Text>
                          )}
                          <Text style={styles.confirmAviso}>
                            Al publicar se avisa a los integrantes de los dos clubes. Esto no se
                            puede deshacer: para cambiar algo después hace falta el visto bueno del
                            club rival.
                          </Text>
                        </View>
                        <Button
                          label="Confirmar y publicar el partido"
                          onPress={handleAprobar}
                          loading={enviando}
                          style={styles.submitBtn}
                        />
                        <Button
                          label="Volver a revisar"
                          variant="secondary"
                          onPress={() => setConfirmando(false)}
                          style={styles.submitBtn}
                        />
                      </>
                    ) : (
                      <Button
                        label="Aprobar y publicar el partido"
                        onPress={() => setConfirmando(true)}
                        style={styles.submitBtn}
                      />
                    )}

                    <View style={styles.separador} />

                    <View style={styles.grupo}>
                      <FieldLabel>¿Prefieres pedir cambios? Motivo (opcional)</FieldLabel>
                      <TextField
                        placeholder="Ej: la cancha nos queda muy lejos, ¿probamos otra?"
                        value={motivo}
                        onChangeText={setMotivo}
                        multiline
                        maxLength={INSTRUCCIONES_MAX}
                      />
                    </View>
                    <Button
                      label="Pedir cambios"
                      variant="secondary"
                      onPress={handleRechazar}
                      loading={enviando}
                      style={styles.submitBtn}
                    />
                  </>
                )}
              </>
            ) : (
              <>
                {/* Fecha y hora */}
                <View style={styles.grupo}>
                  <View style={styles.row2}>
                    <View style={{ flex: 1 }}>
                      <FieldLabel>Fecha del partido</FieldLabel>
                      <TextField
                        placeholder="DD/MM/AAAA"
                        value={fechaStr}
                        onChangeText={setFechaStr}
                        keyboardType="numbers-and-punctuation"
                        error={!!errores.fecha}
                      />
                    </View>
                    <View style={{ width: 110 }}>
                      <FieldLabel>Hora</FieldLabel>
                      <TextField
                        placeholder="HH:MM"
                        value={horaStr}
                        onChangeText={setHoraStr}
                        keyboardType="numbers-and-punctuation"
                        error={!!errores.fecha}
                      />
                    </View>
                  </View>
                  {!!errores.fecha && <Text style={styles.error}>{errores.fecha}</Text>}
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Duración</FieldLabel>
                  <View style={styles.chipsRow}>
                    {DURACIONES.map((d) => (
                      <Opcion
                        key={d}
                        label={`${d} min`}
                        activa={duracionMin === d}
                        onPress={() => setDuracionMin(d)}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Cancha</FieldLabel>
                  <View style={styles.chipsRow}>
                    <Opcion
                      label="Elegir de FutFinder"
                      activa={!!canchaFF}
                      onPress={() => {
                        if (canchaFF) return;
                        // La búsqueda se abre ENCIMA de la propuesta (B9): lo
                        // llenado sigue aquí, y la cancha elegida vuelve con
                        // `irALaPropuesta` (ResumenReservaScreen).
                        guardarIntencion({ challengeId, modalidad });
                        navigation.navigate('BuscarRecinto', { challengeId, modalidad });
                      }}
                    />
                    <Opcion label="Escribir otra" activa={!canchaFF} onPress={() => setCanchaFF(null)} />
                  </View>
                  {canchaFF ? (
                    <View style={styles.canchaFF}>
                      <Text style={styles.canchaFFTitulo}>
                        {[canchaFF.canchaNombre, canchaFF.complejoNombre].filter(Boolean).join(' · ')}
                      </Text>
                      <Text style={styles.ayuda}>{direccionCorta(canchaFF.direccion, canchaFF.complejoNombre)}</Text>
                      {referenciaDeCancha(canchaFF, formatCLP) ? (
                        <Text style={styles.ayuda}>{referenciaDeCancha(canchaFF, formatCLP)}</Text>
                      ) : null}
                      <Text style={styles.ayuda}>
                        Nadie paga ahora: cuando el rival apruebe, el club local reserva con un toque.
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.ayuda}>
                      Si el recinto no trabaja con FutFinder, la cancha no se reserva por la app: la coordinan ustedes.
                    </Text>
                  )}
                </View>

                {/* Sin coordenadas del recinto la ubicación no queda fijada, y
                    esconder los campos dejaría un error que no se puede corregir. */}
                {!canchaFF || !hayUbicacion ? (
                <>
                <View style={styles.grupo}>
                  <FieldLabel>Cancha o recinto</FieldLabel>
                  <TextField
                    placeholder="Ej: Complejo Municipal"
                    value={canchaNombre}
                    onChangeText={(v) => setUbicacion((prev) => ({ ...prev, canchaNombre: v }))}
                    maxLength={120}
                    error={!!errores.canchaNombre}
                  />
                  {!!errores.canchaNombre && (
                    <Text style={styles.error}>{errores.canchaNombre}</Text>
                  )}
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Dirección exacta</FieldLabel>
                  <LocationAutocomplete
                    value={direccion}
                    placeholder="Busca la cancha por nombre o dirección"
                    proximity={
                      hayUbicacion ? { lat: ubicacion.coords.lat, lng: ubicacion.coords.lng } : null
                    }
                    // Los dos van con la forma funcional a propósito.
                    // `LocationAutocomplete` llama `onSelect` y a continuación
                    // `onChangeText` con la dirección elegida: leyendo el estado
                    // por closure, el segundo vería el valor de antes de la
                    // selección y borraría las coordenadas recién puestas.
                    onChangeText={(v) => setUbicacion((prev) => escribirDireccion(prev, v))}
                    onSelect={(lugar) => setUbicacion((prev) => seleccionarLugar(prev, lugar))}
                    inputRowStyle={[styles.autoRow, errores.ubicacion && styles.autoRowError]}
                    inputStyle={styles.autoInput}
                    placeholderColor={C.textSecondary}
                    accentColor={C.green}
                    spinnerColor={C.green}
                  />
                  {!!errores.direccion && <Text style={styles.error}>{errores.direccion}</Text>}
                  {errores.ubicacion ? (
                    <Text style={styles.error}>{errores.ubicacion}</Text>
                  ) : hayUbicacion ? (
                    <Text style={styles.ayuda}>
                      Ubicación fijada en el mapa. Todos los integrantes de los dos clubes verán esta
                      dirección.
                    </Text>
                  ) : (
                    <Text style={styles.ayuda}>
                      Elige un resultado del buscador: el partido necesita la ubicación en el mapa.
                    </Text>
                  )}
                </View>
                </>
                ) : null}

                <View style={styles.grupo}>
                  <View style={styles.row2}>
                    <View style={{ flex: 1 }}>
                      <FieldLabel>Comuna</FieldLabel>
                      <TextField
                        placeholder="Ej: Ñuñoa"
                        value={comuna}
                        onChangeText={(v) => setUbicacion((prev) => ({ ...prev, comuna: v }))}
                        maxLength={80}
                        error={!!errores.comuna}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <FieldLabel>Región</FieldLabel>
                      <TextField
                        placeholder="Ej: Metropolitana"
                        value={region}
                        onChangeText={(v) => setUbicacion((prev) => ({ ...prev, region: v }))}
                        maxLength={80}
                        error={!!errores.region}
                      />
                    </View>
                  </View>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Modalidad</FieldLabel>
                  <View style={styles.chipsRow}>
                    {MODALIDADES.map((m) => (
                      <Opcion
                        key={m.value}
                        label={m.label}
                        activa={modalidad === m.value}
                        onPress={() => elegirModalidad(m.value)}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Nivel (opcional)</FieldLabel>
                  <View style={styles.chipsRow}>
                    {NIVELES_DESAFIO.map((n) => (
                      <Opcion
                        key={n.value}
                        label={n.label}
                        activa={nivel === n.value}
                        // Volver a tocar el elegido lo suelta: sin esto no
                        // habría forma de volver a «no lo digo» una vez
                        // marcado, y el campo es opcional.
                        onPress={() => setNivel(nivel === n.value ? null : n.value)}
                      />
                    ))}
                  </View>
                  <Text style={styles.ayuda}>
                    Lo eliges tú y no se negocia. Si lo dejas en blanco, el
                    encuentro no queda clasificado.
                  </Text>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>
                    Cupos por club ({CUPOS_POR_CLUB.min} a {CUPOS_POR_CLUB.max})
                  </FieldLabel>
                  <TextField
                    placeholder="Ej: 7"
                    value={cuposPorClub}
                    onChangeText={setCuposPorClub}
                    keyboardType="number-pad"
                    maxLength={2}
                    error={!!errores.cuposPorClub}
                  />
                  <Text style={styles.ayuda}>
                    Es el cupo de CADA club, no el total del partido.
                  </Text>
                  {!!errores.cuposPorClub && (
                    <Text style={styles.error}>{errores.cuposPorClub}</Text>
                  )}
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Cómo se llenan los cupos</FieldLabel>
                  <View style={styles.optionsBox}>
                    {METODOS_INSCRIPCION.map((m) => (
                      <ChoiceCard
                        key={m.value}
                        titulo={m.label}
                        descripcion={m.desc}
                        seleccionado={metodoInscripcion === m.value}
                        onPress={() => setMetodoInscripcion(m.value)}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel>Cuota por equipo</FieldLabel>
                  <TextField
                    placeholder="0 si no hay cuota"
                    value={cuotaPorPersona}
                    onChangeText={setCuotaPorPersona}
                    keyboardType="number-pad"
                    maxLength={7}
                    error={!!errores.cuotaPorPersona}
                  />
                  {!!errores.cuotaPorPersona && (
                    <Text style={styles.error}>{errores.cuotaPorPersona}</Text>
                  )}
                  <Text style={styles.ayudaCuota}>
                    Lo que paga cada club por el partido, vengan los jugadores que vengan. Cómo
                    se reparte dentro del equipo lo define cada club.
                  </Text>
                </View>

                <View style={styles.grupo}>
                  <FieldLabel marca="opcional">Instrucciones</FieldLabel>
                  <TextField
                    placeholder="Ej: llegar 20 minutos antes, entrada por el portón lateral..."
                    value={instrucciones}
                    onChangeText={setInstrucciones}
                    multiline
                    maxLength={INSTRUCCIONES_MAX}
                  />
                </View>

                <View style={styles.separador} />

                <View style={styles.grupo}>
                  <FieldLabel>¿Quieres incluirte como jugador?</FieldLabel>
                  <SiNo
                    valor={proponenteJuega}
                    onChange={setProponenteJuega}
                    siLabel="Sí, resérvame un cupo"
                    noLabel="No, solo organizo"
                  />
                  <Text style={styles.ayuda}>
                    Si dices que sí, ocuparás uno de los {cuposPorClub || '—'} cupos de TU club en
                    cuanto el partido se publique. Mientras la propuesta esté esperando respuesta no
                    se reserva nada.
                  </Text>
                </View>

                <Button
                  label="Enviar propuesta oficial"
                  icon={FileText}
                  onPress={handleCrear}
                  loading={enviando}
                  style={styles.submitBtn}
                />
                <Text style={styles.ayuda}>
                  El partido se publica recién cuando el club rival la apruebe.
                </Text>
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      )}
      {dialogo}
    </SafeAreaView>
  );
}

/**
 * Chip de opción única.
 *
 * Es el `Chip` del kit con la altura mínima subida a 44: el kit lo dibuja a
 * 33 porque allá son etiquetas de filtro, y acá son la única forma de elegir
 * duración, modalidad y el sí/no de inscribirse.
 */
function Opcion({ label, activa, onPress }) {
  return <Chip label={label} active={activa} onPress={onPress} style={styles.opcion} />;
}

/**
 * Sí / No con el «No» a la izquierda y activo de entrada.
 *
 * El orden no es decorativo: reservarse un cupo se lo quita a un compañero,
 * así que la opción que no cambia nada tiene que ser la que está puesta si
 * nadie toca nada. Es la misma regla que aplica el servidor por defecto.
 */
function SiNo({ valor, onChange, siLabel, noLabel }) {
  return (
    <View style={styles.chipsRow}>
      <Opcion label={noLabel} activa={valor !== true} onPress={() => onChange(false)} />
      <Opcion label={siLabel} activa={valor === true} onPress={() => onChange(true)} />
    </View>
  );
}

function Row({ icon, label, children }) {
  return (
    <View style={styles.resumenRow}>
      <View style={styles.resumenIcon}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={styles.resumenLabel}>{label}</Text>
        <Text style={styles.resumenValue}>{children}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  origenCancha: { color: C.textSecondary, fontSize: 12, fontFamily: F.bold, marginTop: 6 },
  origenCanchaFF: { color: C.green },
  canchaFF: {
    marginTop: 10,
    padding: 12,
    gap: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.greenBorderStrong,
    backgroundColor: C.greenSoft,
  },
  canchaFFTitulo: { color: C.textPrimary, fontSize: 14, fontFamily: F.extraBold },
  ayudaCuota: { color: C.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 6 },
  root: { flex: 1, backgroundColor: C.bg },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 12,
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 20, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },

  content: {
    paddingHorizontal: S.screenPadding,
    paddingBottom: 40,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },

  // Cada campo es un grupo: etiqueta, control y su ayuda o su error van
  // pegados, y la separación de 16 queda entre grupos y no dentro.
  grupo: { marginTop: 16 },

  ayuda: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, lineHeight: 16.5, marginTop: 7 },
  error: { fontFamily: F.semiBold, fontSize: 11.5, color: C.red, marginTop: 6 },

  separador: {
    height: 1,
    backgroundColor: C.dividerInner,
    marginTop: 24,
  },

  // El resumen previo a publicar. Borde verde porque es el último punto en
  // que se puede volver atrás.
  confirmBox: {
    backgroundColor: C.selectedBg,
    borderRadius: R.cardSm,
    borderWidth: 1,
    borderColor: C.green,
    padding: 14,
    marginTop: 16,
  },
  confirmTitulo: {
    fontFamily: F.extraBold,
    fontSize: 14.5,
    color: C.textPrimary,
    marginBottom: 9,
  },
  confirmLinea: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 20 },
  confirmAviso: {
    fontFamily: F.medium,
    fontSize: 11.5,
    color: C.textMuted,
    lineHeight: 17,
    marginTop: 11,
  },

  // `LocationAutocomplete` trae su propia estructura; acá sólo se le pasa la
  // paleta de esta pantalla para que no se vea como un campo de otro módulo.
  autoRow: {
    backgroundColor: C.surface,
    borderRadius: R.row,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  autoRowError: { borderColor: C.red },
  autoInput: {
    fontFamily: F.medium,
    fontSize: 14.5,
    color: C.textPrimary,
    paddingVertical: 13,
  },

  row2: { flexDirection: 'row', gap: 10 },

  chipsRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  opcion: { minHeight: 44, paddingHorizontal: 15 },

  optionsBox: { gap: 9 },

  resumen: { gap: 14, marginTop: 4 },
  resumenRow: { flexDirection: 'row', gap: 11, alignItems: 'flex-start' },
  resumenIcon: { width: 22, paddingTop: 2 },
  resumenLabel: { fontFamily: F.bold, fontSize: 11, color: C.textMuted, letterSpacing: 0.3 },
  resumenValue: { fontFamily: F.semiBold, fontSize: 14, color: C.textPrimary, lineHeight: 20, marginTop: 2 },

  submitBtn: { marginTop: 16 },
});
