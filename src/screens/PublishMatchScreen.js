import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Link2,
  Locate,
  MapPin,
  Share2,
  ShieldCheck,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  Card,
  DetailRow,
  ErrorHint,
  FieldLabel,
  GhostButton,
  Input,
  Note,
  OptionChip,
  PrimaryButton,
  RadioRow,
  SelectField,
  Stepper,
  SurfaceButton,
  Tag,
  Toggle,
} from '../components/partidos/ui';
import PickerSheet from '../components/partidos/PickerSheet';
import ShareSheet from '../components/partidos/ShareSheet';
import {
  DateSheet,
  TimeSheet,
  formatFechaLarga,
  formatFechaRelativa,
  startOfDay,
} from '../components/partidos/DateTimeSheets';
import ListaDeAsientos from '../components/partidos/ListaDeAsientos';
import { SelectorDeAmigos, NombreDeAsientoSheet } from '../components/partidos/SelectorDeAmigos';
import LocationAutocomplete, { reverseGeocode } from '../components/LocationAutocomplete';
import { publicarPartidoConAsientos, useNombresVigentes } from '../services/asientos';
import { getMyProfile } from '../services/profile';
import {
  ARMADO_INICIAL,
  TOTAL_JUGADORES,
  asientosDelBorrador,
  asientosIniciales,
  asientosSinIdentificar,
  conFaltan,
  conTotal,
  conTotalYFaltan,
  limitesDeFaltan,
  libresDelBorrador,
  resumenDeJugadores,
  resumenDelBorrador,
  soloIdentificados,
  validarArmado,
  validarIdentificados,
} from '../utils/asientos.js';
import { createMatch, getChoqueDeMiAgenda, translateSchemaError } from '../services/matches';
import { mensajeDeChoquePropio } from '../utils/agendaPropia.js';
import { traducirChoqueDeAgenda } from '../utils/erroresDeAgenda.js';
import { equivalenciaEnPerfil } from '../utils/equivalenciaNivel.js';
import { getChallenge, linkChallengeMatch } from '../services/clubChallenges';
import { esIntentoDeVolver } from '../utils/salidaDePantalla';
import { getCurrentLocation } from '../services/location';
import { isSupabaseConfigured } from '../services/supabase';
import { isNetworkError, useOnline } from '../services/connectivity';
import { goBackOrPartidos, irAPestana } from '../utils/navigation';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { REGIONES, PRIMERA_REGION, getComunasOfRegion, matchComuna } from '../data/regiones-chile';
import {
  avisoDeCambioDeComuna,
  escribirDireccion,
  formularioConUbicacion,
  seleccionarLugar,
  ubicacionDelFormulario,
  ubicacionFijada,
} from '../utils/ubicacionPropuesta';
import {
  CUPOS,
  DESC_MAX,
  DURACIONES,
  EDAD_PRESETS,
  FIELD_ORDER,
  MODALIDADES,
  MODALIDAD_INICIAL,
  NIVELES,
  modalidadLabel,
  CATEGORIAS,
  categoriaLabel,
  opcionesDeTrustMinimo,
  sugerenciaDeTotal,
  totalAlElegirModalidad,
  tituloDelPartido,
  combineDateTime,
  cuotaLabel,
  edadLabel,
  isFreshPublishEntry,
  nivelLabel,
  trustLabel,
  horaYaPaso,
  validateDraft,
} from '../services/matchRules';
import { regionParaFormulario } from '../utils/filtrosIniciales.js';
import { shorten } from '../components/partidos/FiltersSheet';
import { fechasRapidas, horasRapidas } from '../utils/accesosDePublicar';
import { useTrueScoreAjustes } from '../services/trueScore';
import { nombrePuntajeDe } from '../utils/trueScore';

const REGION_DEFAULT = PRIMERA_REGION;

/** Borrador inicial. Los tres pasos comparten este objeto. */
function initialDraft(region = REGION_DEFAULT) {
  const d = startOfDay(new Date());
  return {
    // Paso 1 · formato y cupos
    // `cupos` sólo lo usa el flujo antiguo de clubes («jugadores que faltan»).
    cupos: 1,
    // Partido normal: total de jugadores y los asientos que el creador ya
    // tiene ocupados o reservados (el suyo no va en la lista). Abre con
    // 14 jugadores y falta 1: 12 reservados más el creador.
    total: ARMADO_INICIAL.total,
    asientos: asientosIniciales(ARMADO_INICIAL),

    // Vacía es Gratis, y se ve al lado del campo: con $5.000 puestos se
    // publicaba de pago sin querer.
    cuota: '',
    nivel: 'intermedio',
    duracion: 90,
    minTrust: 0,
    edadPreset: 0,
    edadMin: '',
    edadMax: '',
    descripcion: '',
    // Paso 2 · dónde y cuándo
    titulo: '',
    modalidad: MODALIDAD_INICIAL,
    // Sin elegir: se pide (migración 232). Un valor por defecto etiquetaría
    // mal la mitad de los partidos.
    categoria: null,
    cancha: '',
    direccion: '',
    // `{ lat, lng, direccion }` o `null`: el punto viaja con la dirección de
    // la que salió (ver `utils/ubicacionPropuesta`).
    coords: null,
    region,
    comuna: '',
    fecha: d,
    // Desde las 20:00 esa hora de hoy ya pasó: se pide.
    hora: horaYaPaso(d, '20:00') ? null : '20:00',
    // Paso 3 · acceso
    aprobacion: 'inmediata',
    recordatorio1h: true,
    pedirAsistencia: true,
  };
}

/**
 * «Publicar partido abierto» — wizard de tres pasos (sección 3 del handoff).
 *
 * Un solo borrador vive en este componente, así que volver atrás nunca pierde
 * información. La validación es por campo: el banner cuenta los errores, los
 * campos inválidos se marcan en rojo, se hace scroll al primero y cada error
 * desaparece en cuanto se corrige, sin tocar el resto del formulario.
 *
 * Si llega `matchId` por params (llamadas antiguas a la ruta CreateMatch),
 * redirige a la edición: publicar y editar son flujos distintos.
 */
export default function PublishMatchScreen({ navigation, route }) {
  // Cómo se llama el puntaje, según el flag que responde el servidor.
  const ajustesTS = useTrueScoreAjustes();
  const nombreTS = nombrePuntajeDe(!!ajustesTS.fase1);
  // Los mínimos salen de los niveles del servidor (truescore_config), no de
  // una lista fija que ya no calzaba con ellos.
  const opcionesTrust = opcionesDeTrustMinimo(ajustesTS.fase1 ? ajustesTS.niveles : []);

  const insets = useSafeAreaInsets();
  const online = useOnline();
  const scrollRef = useRef(null);
  const positions = useRef({});

  const clubChallengeId = route?.params?.clubChallengeId || null;
  const [clubChallenge, setClubChallenge] = useState(null);

  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState(() => initialDraft());
  // La región de la persona, para los borradores que se abran después.
  const regionPropiaRef = useRef(REGION_DEFAULT);
  const [errors, setErrors] = useState({});
  const [touchedStep, setTouchedStep] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [published, setPublished] = useState(null);
  const [submitError, setSubmitError] = useState(null);
  const [sheet, setSheet] = useState(null); // 'region' | 'comuna' | 'fecha' | 'hora' | 'share'
  const [locBusy, setLocBusy] = useState(false);
  // Asientos: a qué asiento va el amigo o el nombre que se está eligiendo
  // (`{ indice }` reemplaza uno ya ocupado; `{}` toma uno libre).
  const [paraAmigo, setParaAmigo] = useState(null);
  const [paraNombre, setParaNombre] = useState(null);
  const [creador, setCreador] = useState(null);
  const nombresActivos = useNombresVigentes();
  // El flujo antiguo de clubes sigue publicando «jugadores que faltan».
  const conAsientos = !clubChallengeId;
  // Ubicación del teléfono. Sirve SOLO para ordenar las sugerencias del
  // buscador: nunca se publica como ubicación de la cancha.
  const [proximidad, setProximidad] = useState(null);

  // Token de idempotencia: se crea una vez por borrador, así que dos toques
  // seguidos en «Publicar» no pueden crear dos partidos.
  const clientToken = useRef(makeToken());

  // ¿La persona escribió o eligió algo? Lo marcan `set` y `setUbicacion`
  // (acciones suyas); el prellenado del desafío de clubes no cuenta.
  const [editado, setEditado] = useState(false);

  // Atrás del sistema, gesto de iOS, atrás del navegador, la flecha y
  // «Cancelar» sacaban del asistente y el borrador se perdía sin aviso
  // (auditoría de flujos, 2026-12-20). Desde el paso 2 o 3, atrás retrocede
  // un paso; en el paso 1 con algo escrito, pregunta antes de descartar.
  const stepRef = useRef(step);
  stepRef.current = step;
  const { confirmar, dialogo } = useConfirmacion();
  const { salirSinPreguntar, volverAVigilar } = useConfirmarSalida({
    navigation,
    sucio: editado && !published,
    confirmar,
    titulo: '¿Descartar el borrador?',
    mensaje: 'Si sales ahora, se pierde lo que llevas del partido.',
    textoSalir: 'Descartar',
    alIntentarSalir: (e) => {
      // Sólo «atrás» retrocede un paso: un push o un `replace` siguen su camino.
      if (!esIntentoDeVolver(e?.data?.action)) return false;
      if (stepRef.current <= 1) return false;
      setTouchedStep(null);
      setErrors({});
      setStep(stepRef.current - 1);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return true;
    },
  });

  // Ruta antigua CreateMatch con matchId → edición.
  useEffect(() => {
    if (route?.params?.matchId) {
      navigation.replace('EditMatch', { matchId: route.params.matchId });
    }
  }, [route?.params?.matchId, navigation]);

  // La ruta CreateMatch se reutiliza para cada «Publicar partido»: si la
  // pantalla no se remonta entre una publicación y la siguiente (recupera
  // el foco con la instancia anterior aún viva), el paso y el borrador de
  // la vez pasada quedarían pegados. Cada foco de una entrada nueva (sin
  // `draftStep` de un borrador guardado) fuerza volver al paso 1 con un
  // borrador limpio, para que «Publicar un partido» y el botón central
  // nunca hereden el paso en el que quedó la publicación anterior.
  //
  // Depende de una clave con los valores que importan y no del objeto
  // `route.params`: con la pantalla enfocada, un objeto de params nuevo con
  // los mismos valores volvía a correr el efecto y borraba el borrador a
  // medio escribir (auditoría de flujos, 2026-12-20).
  const clavePublicacion = JSON.stringify([
    route?.params?.matchId ?? null,
    route?.params?.draftStep ?? null,
    route?.params?.clubChallengeId ?? null,
    route?.params?.clubId ?? null,
  ]);
  //
  // Y sólo cuando es de verdad otra entrada: la clave cambió o la publicación
  // anterior ya terminó. Volver a enfocar la MISMA entrada (p. ej. tras abrir
  // un aviso encima y volver con «atrás») ya no borra lo que se lleva escrito.
  const claveAplicadaRef = useRef(null);
  const publishedRef = useRef(null);
  publishedRef.current = published;
  useFocusEffect(
    useCallback(() => {
      const entradaNueva =
        claveAplicadaRef.current !== clavePublicacion || !!publishedRef.current;
      claveAplicadaRef.current = clavePublicacion;
      if (!entradaNueva) return;
      if (!isFreshPublishEntry(route?.params)) return;
      setStep(1);
      setDraft(initialDraft(regionPropiaRef.current));
      setErrors({});
      setTouchedStep(null);
      setSubmitting(false);
      setPublished(null);
      setSubmitError(null);
      setSheet(null);
      setEditado(false);
      volverAVigilar();
      clientToken.current = makeToken();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [clavePublicacion])
  );

  const [desafioFallo, setDesafioFallo] = useState(false);
  const [intentoDesafio, setIntentoDesafio] = useState(0);
  const faltaElDesafio = !!clubChallengeId && !clubChallenge;

  // Modo «partido de clubes»: prefija fecha, zona y título del desafío.
  useEffect(() => {
    if (!clubChallengeId) return;
    (async () => {
      setDesafioFallo(false);
      const { data } = await getChallenge(clubChallengeId).catch(() => ({ data: null }));
      // Sin el desafío no se puede publicar: saldría como partido abierto.
      if (!data) {
        setDesafioFallo(true);
        return;
      }
      setClubChallenge(data);
      setDraft((d) => {
        const next = { ...d };
        if (data.fecha_propuesta) {
          const dt = new Date(data.fecha_propuesta);
          if (!Number.isNaN(dt.getTime())) {
            next.fecha = startOfDay(dt);
            next.hora = dt.toTimeString().slice(0, 5);
          }
        }
        if (data.zona && !next.cancha) next.cancha = data.zona;
        if (!next.titulo) next.titulo = 'Partido de Clubes';
        return next;
      });
    })();
  }, [clubChallengeId, intentoDesafio]);

  // Ubicación aproximada al abrir: solo para sugerir la cancha más cercana.
  // Antes se guardaba en el borrador y terminaba publicada como la ubicación
  // de la cancha aunque el organizador escribiera otra dirección.
  useEffect(() => {
    (async () => {
      const loc = await getCurrentLocation();
      if (loc?.ok) setProximidad({ lat: loc.latitude, lng: loc.longitude });
    })();
  }, []);

  // El asiento del creador se dibuja con su perfil.
  useEffect(() => {
    let vivo = true;
    getMyProfile().then((p) => {
      if (!vivo || !p?.id) return;
      setCreador({ username: p.username, foto_url: p.foto_url, user_id: p.id });
      const propia = regionParaFormulario(p, REGIONES.map((r) => r.nombre), REGION_DEFAULT);
      regionPropiaRef.current = propia;
      // Con comuna o dirección puestas, la región ya la decidió la persona.
      setDraft((d) => (d.region === REGION_DEFAULT && !d.comuna && !d.direccion ? { ...d, region: propia } : d));
    });
    return () => {
      vivo = false;
    };
  }, []);

  // Las reglas del borrador más las del armado de asientos, que se muestran
  // en el mismo sitio que antes mostraba el error de cupos.
  const validar = useCallback(
    (d, s) => {
      const e = validateDraft(d, s);
      if (conAsientos && (s == null || s === 1)) {
        const m = validarArmado(d.total, d.asientos);
        if (m) e.cupos = m;
        else delete e.cupos;
      }
      // Cada confirmado tiene que decir quién es (cuenta o nombre). Se pide
      // en el último paso, que es donde se completan: en el paso 1 recién
      // se decide cuántos son.
      if (conAsientos && (s == null || s === 3)) {
        const m = validarIdentificados(d.asientos, { nombres: nombresActivos });
        if (m) e.asientos = m;
        else delete e.asientos;
      }
      // El punto exacto se exige para publicar: se dice acá, donde se escribe,
      // y no recién con «Publicar» en el último paso.
      if ((s == null || s === 2) && !ubicacionFijada(ubicacionDelFormulario(d))) {
        e.ubicacion = 'Elige una sugerencia del buscador o toca «Usar mi ubicación»: necesitamos el punto exacto.';
      }
      return e;
    },
    [conAsientos, nombresActivos]
  );

  // Cambiar el día puede dejar en el pasado la hora ya elegida: se vuelve a pedir.
  const elegirFecha = (fecha) =>
    set({ fecha, hora: horaYaPaso(fecha, draft.hora) ? null : draft.hora });

  const set = useCallback((patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setEditado(true);
    // Tocar cualquier campo descarta el error del último intento de publicar:
    // ya no describe el estado del borrador.
    setSubmitError(null);
    // El error del campo desaparece en cuanto se corrige; los demás siguen.
    setErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      Object.keys(patch).forEach((k) => {
        const field =
          k === 'edadMin' || k === 'edadMax' || k === 'edadPreset'
            ? 'edad'
            : k === 'total' || k === 'asientos'
            ? 'cupos'
            : k;
        delete next[field];
        if (k === 'asientos' || k === 'total') delete next.asientos;
      });
      return next;
    });
  }, []);

  /**
   * Los dos caminos que tocan la ubicación (teclear y elegir una sugerencia)
   * pasan por acá: la transición es pura y se aplica en forma funcional, que
   * es lo único que hace correcta la secuencia `onSelect` → `onChangeText`
   * con la que el buscador hace eco del texto elegido.
   */
  const setUbicacion = useCallback((transicion) => {
    setDraft((d) => formularioConUbicacion(d, transicion(ubicacionDelFormulario(d))));
    setEditado(true);
    setSubmitError(null);
    setErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      ['ubicacion', 'direccion', 'cancha', 'comuna', 'region'].forEach((k) => delete next[k]);
      return next;
    });
  }, []);

  // Revalida en vivo una vez que el usuario intentó avanzar.
  useEffect(() => {
    if (touchedStep == null) return;
    setErrors(validar(draft, touchedStep));
  }, [draft, touchedStep, validar]);

  const comunas = useMemo(() => (draft.region ? getComunasOfRegion(draft.region) : []), [draft.region]);
  const dt = combineDateTime(draft.fecha, draft.hora);
  const errorCount = Object.keys(errors).length;

  // ---------------------------------------------------- asientos del borrador
  // El paso 1 pide el total y cuántos faltan; los confirmados (sin contar al
  // creador) son la lista `draft.asientos`, que nace en «Reservado» y se
  // completa en el último paso. Así el largo de la lista ES los confirmados.
  const libresPublicos = libresDelBorrador(draft.total, draft.asientos);
  const faltan = libresPublicos;
  const confirmados = draft.asientos.length + 1;
  // Cambiar el total conserva a los confirmados (cambian los que faltan),
  // salvo que ya no quepan: siempre tiene que quedar al menos un cupo libre.
  // Las reglas viven en `utils/asientos.js`, con sus pruebas.
  const cambiarTotal = (v) => set({ total: v, asientos: conTotal(draft.asientos, v) });
  const cambiarFaltan = (v) => set({ asientos: conFaltan(draft.asientos, draft.total, v) });
  const limFaltan = limitesDeFaltan(draft.total);
  // Elegir Fútbol 5 con el total de Fútbol 7 sugiere 10 (no lo cambia solo:
  // el total se fijó en el paso 1 y cambiarlo a escondidas sorprendería).
  const sugerencia = conAsientos ? sugerenciaDeTotal(draft.modalidad, draft.total) : null;
  // Los desafíos entre clubes siguen en 7 y 11: Fútbol 5 es de partidos normales.
  const modalidades = conAsientos ? MODALIDADES : MODALIDADES.filter((m) => m.value !== 'futbol5');
  // Elegir modalidad fija el total típico (5→10, 7→14, 11→22), salvo un
  // número propio. Antes venía en el paso 2, después del total.
  const elegirModalidad = (modalidad) => {
    if (!conAsientos) { set({ modalidad }); return; }
    const total = totalAlElegirModalidad(modalidad, draft.total);
    set({ modalidad, total, asientos: conTotalYFaltan(draft.asientos, draft.total, total) });
  };
  const aceptarSugerencia = () =>
    sugerencia &&
    set({ total: sugerencia.total, asientos: conTotalYFaltan(draft.asientos, draft.total, sugerencia.total) });
  const reservados = draft.asientos.filter((a) => a.tipo === 'reservado').length;
  // Con el error a la vista, las filas sin identificar se marcan en rojo.
  const marcarSinIdentificar = !!errors.asientos;
  const listaDeAsientos = useMemo(() => {
    const lista = asientosDelBorrador(draft.total, draft.asientos, creador);
    if (!marcarSinIdentificar) return lista;
    const faltan = new Set(asientosSinIdentificar(draft.asientos));
    return lista.map((a) => (a.indice != null && faltan.has(a.indice) ? { ...a, falta: true } : a));
  }, [draft.total, draft.asientos, creador, marcarSinIdentificar]);
  const sinIdentificar = conAsientos ? asientosSinIdentificar(draft.asientos).length : 0;
  const amigosSentados = useMemo(
    () => draft.asientos.filter((a) => a.tipo === 'amigo').map((a) => a.user_id),
    [draft.asientos]
  );
  // Pone `asiento` en el lugar de `destino.indice`, o al final si era un libre.
  const ponerAsiento = (destino, asiento) => {
    const lista = [...draft.asientos];
    if (destino?.indice != null) lista[destino.indice] = asiento;
    else lista.push(asiento);
    set({ asientos: lista });
  };
  // Sacar a alguien de un asiento confirmado lo deja reservado: los que
  // faltan sólo se cambian en el paso 1.
  const quitarAsiento = (a) => ponerAsiento({ indice: a.indice }, { tipo: 'reservado' });

  const registerPos = (field) => (e) => {
    positions.current[field] = e.nativeEvent.layout.y;
  };

  const scrollToFirstError = (errs) => {
    const first = FIELD_ORDER.find((f) => errs[f]);
    if (!first) return;
    const y = positions.current[first];
    if (y != null) {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 90), animated: true });
    }
  };

  const goNext = () => {
    const errs = validar(draft, step);
    setTouchedStep(step);
    setErrors(errs);
    if (Object.keys(errs).length) {
      scrollToFirstError(errs);
      return;
    }
    setTouchedStep(null);
    setErrors({});
    setStep(step + 1);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const goBack = () => {
    if (step === 1) {
      goBackOrPartidos(navigation);
      return;
    }
    setTouchedStep(null);
    setErrors({});
    setStep(step - 1);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const [avisoComuna, setAvisoComuna] = useState(null);
  const avisarComuna = (nueva) => {
    const texto = avisoDeCambioDeComuna(draft.comuna, nueva);
    if (texto) setAvisoComuna({ comuna: nueva, texto });
  };

  const useMyLocation = async () => {
    setLocBusy(true);
    try {
      const loc = await getCurrentLocation();
      if (!loc?.ok) {
        setSubmitError('No pudimos leer tu ubicación. Revisa el permiso o escribe la dirección.');
        return;
      }
      const rev = await reverseGeocode({ lat: loc.latitude, lng: loc.longitude });
      const direccion = rev?.address || draft.direccion;
      const patch = {
        direccion,
        coords: { lat: loc.latitude, lng: loc.longitude, direccion },
      };
      const m = matchComuna(rev?.comunaRaw) || matchComuna(rev?.regionRaw);
      if (m) {
        patch.region = m.region;
        patch.comuna = m.comuna;
        avisarComuna(m.comuna);
      }
      set(patch);
      setSubmitError(null);
    } finally {
      setLocBusy(false);
    }
  };

  const publish = async () => {
    if (submitting || published) return; // doble pulsación
    if (faltaElDesafio) return; // ver el aviso con «Reintentar»
    const errs = validar(draft, null);
    if (Object.keys(errs).length) {
      // Si el error está en un paso anterior, volvemos a ese paso.
      const stepOf = (f) =>
        f === 'asientos'
          ? 3
          : ['titulo', 'modalidad', 'cancha', 'region', 'comuna', 'fecha', 'hora'].includes(f)
          ? 2
          : 1;
      const first = FIELD_ORDER.find((f) => errs[f]);
      const target = first ? stepOf(first) : 1;
      setStep(target);
      setTouchedStep(target);
      setErrors(validar(draft, target));
      setTimeout(() => scrollToFirstError(errs), 60);
      return;
    }

    if (!isSupabaseConfigured) {
      setSubmitError('Modo demo: Supabase no está configurado, el partido no se guardaría.');
      return;
    }
    if (!online) {
      setSubmitError('Necesitas conexión para publicar. Tu borrador se mantiene tal como está.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    const edad = resolveEdad(draft);
    const payload = {
      titulo: tituloDelPartido(draft),
      region: draft.region,
      comuna: draft.comuna,
      cancha_nombre: draft.cancha.trim(),
      direccion: draft.direccion.trim() || null,
      // Solo se publica el punto que corresponde a la dirección escrita: el
      // GPS del teléfono sirve para ordenar sugerencias, no para decir dónde
      // está la cancha.
      latitud: ubicacionFijada(ubicacionDelFormulario(draft)) ? draft.coords.lat : null,
      longitud: ubicacionFijada(ubicacionDelFormulario(draft)) ? draft.coords.lng : null,
      hora: dt.toISOString(),
      ...(conAsientos ? { jugadores_total: Number(draft.total) } : { cupos_totales: Number(draft.cupos) }),
      precio_cuota: draft.cuota === '' ? 0 : Number(draft.cuota),
      nivel: draft.nivel,
      duracion_min: Number(draft.duracion),
      aprobacion: draft.aprobacion,
      min_trust_score: Number(draft.minTrust),
      modalidad: draft.modalidad,
      categoria: draft.categoria,
      edad_min: edad.min,
      edad_max: edad.max,
      recordatorio_1h: draft.recordatorio1h,
      pedir_asistencia: draft.pedirAsistencia,
      descripcion: draft.descripcion.trim() || null,
      client_token: clientToken.current,
    };
    if (clubChallenge) {
      payload.club_local_id = clubChallenge.club_retador_id;
      payload.club_visitante_id = clubChallenge.club_retado_id;
      payload.challenge_id = clubChallenge.id;
    }

    if (payload.latitud == null || payload.longitud == null) {
      setSubmitting(false);
      setStep(2);
      setTouchedStep(2);
      setSubmitError(
        'Falta la ubicación exacta de la cancha. Elige una sugerencia del buscador o toca «Usar mi ubicación».'
      );
      return;
    }

    // Antes de crear: que no quede con dos partidos a la misma hora.
    const choque = await getChoqueDeMiAgenda(
      { hora: dt, duracionMin: Number(draft.duracion) },
      { excluirToken: clientToken.current }
    );
    if (choque) {
      setSubmitting(false);
      setStep(2);
      setTouchedStep(null);
      setErrors({ hora: mensajeDeChoquePropio(choque) });
      setSubmitError(mensajeDeChoquePropio(choque));
      return;
    }

    const { data, error, duplicate } = conAsientos
      ? await publicarPartidoConAsientos(payload, draft.asientos)
      : await createMatch(payload);
    setSubmitting(false);

    if (error) {
      setSubmitError(
        isNetworkError(error)
          ? 'Se cortó la conexión al publicar. Vuelve a intentarlo: no se creó ningún partido duplicado.'
          : traducirChoqueDeAgenda(error) ||
            translateSchemaError(error) ||
            error.message ||
            'No pudimos publicar el partido. Intenta de nuevo.'
      );
      return;
    }

    if (clubChallenge && data?.id && !duplicate) {
      await linkChallengeMatch(clubChallenge.id, data.id);
    }
    // Ya publicado: salir de acá (atrás, «Ir a Partidos», el detalle) no
    // descarta nada.
    salirSinPreguntar();
    setPublished(data);
  };

  // ------------------------------------------------------------ éxito

  if (published) {
    return (
      <PublishedView
        match={published}
        reservados={conAsientos ? reservados : 0}
        onInvitar={() => navigation.replace('ManageMatch', { matchId: published.id, tab: 'confirmados' })}
        onOpen={() => navigation.replace('MatchDetail', { matchId: published.id })}
        onShare={() => setSheet('share')}
        // `navigate('Main')` apilaba otra copia de las pestañas.
        onBack={() => irAPestana(navigation, 'SearchTab')}
        shareOpen={sheet === 'share'}
        onCloseShare={() => setSheet(null)}
      />
    );
  }

  // ------------------------------------------------------------ wizard

  const stepTitle = ['Formato y cupos', 'Dónde y cuándo', 'Acceso y publicación'][step - 1];
  const stepSub = [
    conAsientos
      ? 'Cuántos juegan, cuántos te faltan y cuánto cuesta'
      : 'Cuántos faltan, cuánto cuesta y a qué ritmo se juega',
    'La cancha, la comuna y el horario del partido',
    'Cómo entran los jugadores y qué avisos enviamos',
  ][step - 1];

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.root}
    >
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        {/* Barra superior */}
        <View style={styles.topBar}>
          <Pressable
            onPress={goBack}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={step === 1 ? 'Cancelar' : 'Volver al paso anterior'}
            style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
          >
            <ArrowLeft color={C.textPrimary} size={19} strokeWidth={2} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.topTitle}>Publicar partido abierto</Text>
            <Text style={styles.topSub} numberOfLines={1}>
              {step === 1
                ? 'Encuentra jugadores para completar tu partido'
                : step === 2
                ? `${MODALIDADES.find((m) => m.value === draft.modalidad)?.label} · ${
                    conAsientos
                      ? `${draft.total} jugadores`
                      : `${draft.cupos} ${draft.cupos === 1 ? 'cupo' : 'cupos'}`
                  }`
                : 'Último paso'}
            </Text>
          </View>
        </View>

        {/* Progreso */}
        <View style={styles.progressWrap}>
          <View style={styles.progressRow}>
            {[1, 2, 3].map((i) => (
              <View key={i} style={styles.progressTrack}>
                {i <= step ? (
                  <LinearGradient
                    colors={i === step ? [C.greenDark, C.green] : [C.greenDark, C.greenDark]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
              </View>
            ))}
          </View>
          <View style={styles.stepHeadRow}>
            <Text style={styles.stepTitle}>{stepTitle}</Text>
            <Text style={styles.stepCount}>PASO {step}/3</Text>
          </View>
          <Text style={styles.stepSub}>{stepSub}</Text>
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Banner de errores / éxito de validación */}
          {errorCount > 0 ? (
            <View style={styles.errBanner}>
              <AlertCircle color={C.red} size={17} strokeWidth={2} />
              <View style={{ flex: 1 }}>
                <Text style={styles.errBannerTitle}>
                  {errorCount === 1 ? 'Falta 1 campo por corregir' : `Faltan ${errorCount} campos por corregir`}
                </Text>
                <Text style={styles.errBannerText}>
                  Revisa los campos marcados. Lo que ya completaste se conserva.
                </Text>
              </View>
            </View>
          ) : touchedStep === step && !submitError ? (
            <View style={styles.okBanner}>
              <CheckCircle2 color={C.green} size={17} strokeWidth={2} />
              <Text style={styles.okBannerText}>Todo listo, puedes continuar</Text>
            </View>
          ) : null}

          {submitError ? (
            <View style={styles.errBanner}>
              <AlertCircle color={C.red} size={17} strokeWidth={2} />
              <Text style={[styles.errBannerText, { flex: 1, color: C.textSoft }]}>{submitError}</Text>
            </View>
          ) : null}

          {faltaElDesafio && desafioFallo ? (
            <View style={{ gap: 9 }}>
              <View style={styles.errBanner}>
                <AlertCircle color={C.red} size={17} strokeWidth={2} />
                <Text style={[styles.errBannerText, { flex: 1, color: C.textSoft }]}>
                  No pudimos cargar el desafío, así que todavía no se puede publicar. Revisa tu
                  conexión.
                </Text>
              </View>
              <GhostButton label="Reintentar" onPress={() => setIntentoDesafio((n) => n + 1)} height={48} />
            </View>
          ) : null}

          {clubChallenge ? (
            <View style={styles.okBanner}>
              <ShieldCheck color={C.green} size={17} strokeWidth={2} />
              <Text style={styles.okBannerText}>
                Partido de Clubes — al publicarlo aparece para ambos equipos.
              </Text>
            </View>
          ) : null}

          {/* =============== PASO 1 =============== */}
          {step === 1 ? (
            <View style={{ gap: 16 }}>
              {/* La modalidad va primero: fija el total típico de jugadores. */}
              <Field label="Modalidad" onLayout={registerPos('modalidad')}>
                <View style={styles.row}>
                  {modalidades.map((m) => (
                    <OptionChip
                      key={m.value}
                      label={m.label}
                      flex
                      height={48}
                      active={draft.modalidad === m.value}
                      onPress={() => elegirModalidad(m.value)}
                    />
                  ))}
                </View>
                <ErrorHint>{errors.modalidad}</ErrorHint>
                {sugerencia ? (
                  <View style={{ gap: 8 }}>
                    <Note>{sugerencia.texto}</Note>
                    <SurfaceButton
                      label={`Cambiar a ${sugerencia.total} jugadores`}
                      onPress={aceptarSugerencia}
                    />
                  </View>
                ) : null}
              </Field>

              <Field label="Categoría" onLayout={registerPos('categoria')}>
                <View style={styles.row}>
                  {CATEGORIAS.map((c) => (
                    <OptionChip
                      key={c.value}
                      label={c.label}
                      flex
                      height={48}
                      active={draft.categoria === c.value}
                      onPress={() => set({ categoria: c.value })}
                    />
                  ))}
                </View>
                <ErrorHint>{errors.categoria}</ErrorHint>
              </Field>

              {conAsientos ? (
                <View onLayout={registerPos('cupos')}>
                  <Card style={{ padding: 14, gap: 14 }}>
                    <View style={{ gap: 11 }}>
                      <View>
                        <Text style={styles.cardTitle}>Jugadores del partido</Text>
                        <Text style={styles.cardSub}>El total, contándote a ti.</Text>
                      </View>
                      <Stepper
                        value={draft.total}
                        onChange={cambiarTotal}
                        unidad={['JUGADOR', 'JUGADORES']}
                        min={TOTAL_JUGADORES.min}
                        max={TOTAL_JUGADORES.max}
                        error={!!errors.cupos}
                      />
                    </View>
                    <View style={{ height: 1, backgroundColor: C.hairline }} />
                    <View style={{ gap: 11 }}>
                      <View>
                        <Text style={styles.cardTitle}>¿Cuántos te faltan?</Text>
                        <Text style={styles.cardSub}>
                          Los cupos que se publican para que se una gente nueva.
                        </Text>
                      </View>
                      <Stepper
                        value={faltan}
                        onChange={cambiarFaltan}
                        min={limFaltan.min}
                        max={limFaltan.max}
                        error={!!errors.cupos}
                      />
                    </View>
                    <ErrorHint>{errors.cupos}</ErrorHint>
                    <Note>
                      {confirmados === 1
                        ? `Por ahora vas solo: se publican ${faltan} cupos.`
                        : `Ya tienes ${confirmados} confirmados, contándote. En el último paso eliges quiénes son: una cuenta o un nombre para cada uno.`}
                    </Note>
                  </Card>
                </View>
              ) : (
              <View onLayout={registerPos('cupos')}>
                <Card style={{ padding: 14, gap: 11 }}>
                  <View>
                    <Text style={styles.cardTitle}>Jugadores que faltan</Text>
                    <Text style={styles.cardSub}>
                      Indica cuántas personas pueden unirse, no la capacidad total de la cancha.
                    </Text>
                  </View>
                  <Stepper
                    value={draft.cupos}
                    onChange={(v) => set({ cupos: v })}
                    min={CUPOS.min}
                    max={CUPOS.max}
                    error={!!errors.cupos}
                  />
                  <ErrorHint>{errors.cupos}</ErrorHint>
                </Card>
              </View>
              )}

              <Field label="Cuota por jugador" right={cuotaLabel(draft.cuota === '' ? 0 : Number(draft.cuota))} onLayout={registerPos('cuota')}>
                <Input
                  value={String(draft.cuota)}
                  onChangeText={(v) => set({ cuota: v.replace(/[^\d]/g, '').slice(0, 7) })}
                  placeholder="0"
                  keyboardType="number-pad"
                  prefix="$"
                  suffix="CLP"
                  error={!!errors.cuota}
                />
                <ErrorHint>{errors.cuota}</ErrorHint>
                <Note>
                  Déjalo en 0 y se publica como Gratis. El pago se acuerda directamente con los
                  jugadores: FutFinder no procesa pagos.
                </Note>
              </Field>

              <Field label="Nivel del encuentro" onLayout={registerPos('nivel')}>
                {NIVELES.map((n) => (
                  <RadioRow
                    key={n.value}
                    label={n.label}
                    desc={`${n.desc} · En el perfil: ${equivalenciaEnPerfil(n.value)}`}
                    selected={draft.nivel === n.value}
                    onPress={() => set({ nivel: n.value })}
                    error={!!errors.nivel}
                  />
                ))}
                <ErrorHint>{errors.nivel}</ErrorHint>
              </Field>

              <Field label="Duración del partido" onLayout={registerPos('duracion')}>
                <View style={styles.row}>
                  {DURACIONES.map((d) => (
                    <OptionChip
                      key={d}
                      label={`${d} min`}
                      flex
                      height={46}
                      active={Number(draft.duracion) === d}
                      onPress={() => set({ duracion: d })}
                    />
                  ))}
                </View>
                <ErrorHint>{errors.duracion}</ErrorHint>
              </Field>

              <Field label={`${nombreTS} mínimo para unirse`} onLayout={registerPos('minTrust')}>
                {opcionesTrust.map((t) => (
                  <RadioRow
                    key={t.value}
                    label={t.label}
                    desc={t.desc}
                    selected={Number(draft.minTrust) === t.value}
                    onPress={() => set({ minTrust: t.value })}
                  />
                ))}
                <Note>
                  Los jugadores bajo este nivel no podrán solicitar un cupo, y el botón les
                  aparecerá bloqueado con el motivo.
                </Note>
              </Field>

              <Field label="Rango de edad" onLayout={registerPos('edad')}>
                <View style={styles.wrap}>
                  {EDAD_PRESETS.map((p, i) => (
                    <OptionChip
                      key={p.label}
                      label={p.label}
                      active={draft.edadPreset === i}
                      onPress={() => set({ edadPreset: i })}
                    />
                  ))}
                  <OptionChip
                    label="Personalizado"
                    active={draft.edadPreset === -1}
                    onPress={() => set({ edadPreset: -1 })}
                  />
                </View>
                {draft.edadPreset === -1 ? (
                  <View style={styles.edadBox}>
                    <Input
                      value={String(draft.edadMin)}
                      onChangeText={(v) => set({ edadMin: v.replace(/\D/g, '').slice(0, 2) })}
                      placeholder="17"
                      keyboardType="number-pad"
                      style={styles.edadInput}
                    />
                    <Text style={styles.edadDash}>–</Text>
                    <Input
                      value={String(draft.edadMax)}
                      onChangeText={(v) => set({ edadMax: v.replace(/\D/g, '').slice(0, 2) })}
                      placeholder="26"
                      keyboardType="number-pad"
                      style={styles.edadInput}
                    />
                    <Text style={styles.edadUnit}>años</Text>
                  </View>
                ) : null}
                <ErrorHint>{errors.edad}</ErrorHint>
                <Note>Los jugadores fuera del rango no podrán solicitar un cupo.</Note>
              </Field>

              <Field
                label="Descripción"
                hint="opcional"
                right={`${draft.descripcion.length}/${DESC_MAX}`}
                onLayout={registerPos('descripcion')}
              >
                <Input
                  value={draft.descripcion}
                  onChangeText={(v) => set({ descripcion: v })}
                  placeholder="Agrega información sobre la cancha, el ambiente o lo que deben llevar"
                  multiline
                  maxLength={DESC_MAX}
                  error={!!errors.descripcion}
                />
                <ErrorHint>{errors.descripcion}</ErrorHint>
              </Field>
            </View>
          ) : null}

          {/* =============== PASO 2 =============== */}
          {step === 2 ? (
            <View style={{ gap: 14 }}>
              <Field label="Título del partido (opcional)" onLayout={registerPos('titulo')}>
                <Input
                  value={draft.titulo}
                  onChangeText={(v) => set({ titulo: v })}
                  placeholder="Ej: Pichanga del jueves"
                  maxLength={80}
                  error={!!errors.titulo}
                />
                <ErrorHint>{errors.titulo}</ErrorHint>
                {!errors.titulo ? (
                  <Note>{`Si lo dejas vacío se publica como «${tituloDelPartido({ ...draft, titulo: '' })}».`}</Note>
                ) : null}
              </Field>

              <Field label="Nombre de la cancha" onLayout={registerPos('cancha')}>
                <Input
                  value={draft.cancha}
                  onChangeText={(v) => set({ cancha: v })}
                  placeholder="Ej: Cancha Los Olivos"
                  maxLength={80}
                  error={!!errors.cancha}
                />
                <ErrorHint>{errors.cancha}</ErrorHint>
              </Field>

              <Field label="Dirección o sector" onLayout={registerPos('ubicacion')}>
                <LocationAutocomplete
                  value={draft.direccion}
                  placeholder="Busca por dirección o sector"
                  proximity={draft.coords || proximidad}
                  onChangeText={(v) => setUbicacion((u) => escribirDireccion(u, v))}
                  onSelect={(seleccion) => {
                    avisarComuna(seleccionarLugar(ubicacionDelFormulario(draft), seleccion).comuna);
                    setUbicacion((u) => seleccionarLugar(u, seleccion));
                  }}
                  inputRowStyle={styles.autoRow}
                  inputStyle={styles.autoInput}
                  dropdownStyle={styles.autoDropdown}
                  optionStyle={styles.autoOption}
                  optionTextStyle={styles.autoOptionText}
                  placeholderColor={C.textPlaceholder}
                  accentColor={C.green}
                  spinnerColor={C.green}
                />
                <Pressable
                  onPress={useMyLocation}
                  disabled={locBusy}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.locBtn, pressed && { opacity: 0.8 }]}
                >
                  <Locate color={C.green} size={15} strokeWidth={2} />
                  <Text style={styles.locBtnText}>
                    {locBusy ? 'Leyendo tu ubicación…' : 'Usar mi ubicación'}
                  </Text>
                </Pressable>
                <ErrorHint>{errors.ubicacion}</ErrorHint>
                <Note>
                  Solo la usamos para ubicar la cancha. No publicamos tu ubicación personal.
                </Note>
              </Field>

              <Field label="Región" onLayout={registerPos('region')}>
                <SelectField
                  value={draft.region ? shorten(draft.region) : null}
                  placeholder="Elige una región"
                  onPress={() => setSheet('region')}
                  error={!!errors.region}
                />
                <ErrorHint>{errors.region}</ErrorHint>
              </Field>

              <Field
                label="Comuna"
                right={draft.region ? `${comunas.length} disponibles` : undefined}
                onLayout={registerPos('comuna')}
              >
                <SelectField
                  value={draft.comuna}
                  placeholder="Elige una comuna"
                  onPress={() => setSheet('comuna')}
                  error={!!errors.comuna}
                />
                <ErrorHint>{errors.comuna}</ErrorHint>
                {avisoComuna?.comuna === draft.comuna ? <Note>{avisoComuna.texto}</Note> : null}
              </Field>

              <View style={styles.row} onLayout={registerPos('fecha')}>
                <View style={{ flex: 1, gap: 7 }}>
                  <FieldLabel>Fecha</FieldLabel>
                  <SelectField
                    icon={Calendar}
                    value={formatFechaRelativa(draft.fecha)}
                    placeholder="Elige el día"
                    onPress={() => setSheet('fecha')}
                    error={!!errors.fecha}
                    chevron={false}
                  />
                </View>
                <View style={{ flex: 1, gap: 7 }} onLayout={registerPos('hora')}>
                  <FieldLabel>Hora</FieldLabel>
                  <SelectField
                    icon={Clock}
                    value={draft.hora}
                    placeholder="Elige la hora"
                    onPress={() => setSheet('hora')}
                    error={!!errors.hora}
                    chevron={false}
                  />
                </View>
              </View>
              <ErrorHint>{errors.fecha || errors.hora}</ErrorHint>

              <View style={styles.wrap}>
                {fechasRapidas().map((f) => (
                  <OptionChip
                    key={f.label}
                    label={f.label}
                    height={36}
                    active={sameDay(draft.fecha, f.fecha)}
                    onPress={() => elegirFecha(f.fecha)}
                  />
                ))}
                {horasRapidas(draft.fecha).map((h) => (
                  <OptionChip
                    key={h}
                    label={h}
                    height={36}
                    active={draft.hora === h}
                    disabled={horaYaPaso(draft.fecha, h)}
                    onPress={() => set({ hora: h })}
                  />
                ))}
              </View>
              <Note>
                Los accesos rápidos completan fecha y hora; también puedes abrir el selector
                completo. Las fechas y horas pasadas quedan bloqueadas.
              </Note>
            </View>
          ) : null}

          {/* =============== PASO 3 =============== */}
          {step === 3 ? (
            <View style={{ gap: 16 }}>
              <Field label="Aprobación de jugadores" onLayout={registerPos('aprobacion')}>
                <RadioRow
                  label="Inmediata"
                  desc="Los jugadores que cumplan los requisitos quedan confirmados automáticamente."
                  selected={draft.aprobacion === 'inmediata'}
                  onPress={() => set({ aprobacion: 'inmediata' })}
                />
                <RadioRow
                  label="Manual"
                  desc="Revisarás cada solicitud antes de confirmar un cupo."
                  selected={draft.aprobacion === 'manual'}
                  onPress={() => set({ aprobacion: 'manual' })}
                />
                <ErrorHint>{errors.aprobacion}</ErrorHint>
              </Field>

              <Field label="Recordatorios">
                <Card style={{ paddingVertical: 4, paddingHorizontal: 13 }} radius={R.row}>
                  <ToggleRow
                    title="Notificar jugadores 1 h antes"
                    desc="Enviamos un aviso con la cancha y la hora a los confirmados."
                    value={draft.recordatorio1h}
                    onChange={(v) => set({ recordatorio1h: v })}
                  />
                  <ToggleRow
                    title="Pedir confirmación de asistencia"
                    desc={`Al terminar te pedimos marcar quién asistió. Afecta el ${nombreTS} del grupo.`}
                    value={draft.pedirAsistencia}
                    onChange={(v) => set({ pedirAsistencia: v })}
                    last
                  />
                </Card>
              </Field>

              <Field label="Resumen antes de publicar">
                <Card style={{ padding: 14, gap: 11 }}>
                  <Text style={styles.summaryTitle}>{tituloDelPartido(draft)}</Text>
                  <View style={styles.wrap}>
                    <Tag label={MODALIDADES.find((m) => m.value === draft.modalidad)?.label} tone="green" />
                    {categoriaLabel(draft.categoria) ? <Tag label={categoriaLabel(draft.categoria)} /> : null}
                    <Tag label={nivelLabel(draft.nivel)} />
                    <Tag label={`${draft.duracion} min`} />
                  </View>
                  <View style={{ height: 1, backgroundColor: C.hairline }} />
                  <DetailRow
                    label="Fecha y hora"
                    value={dt ? `${capitalize(formatFechaLarga(dt))} · ${draft.hora}` : '—'}
                  />
                  <DetailRow
                    label="Cancha"
                    value={[draft.cancha, draft.comuna].filter(Boolean).join(' · ') || '—'}
                  />
                  {conAsientos ? (
                    <DetailRow
                      label="Jugadores"
                      value={resumenDelBorrador(draft.total, draft.asientos)}
                    />
                  ) : (
                    <DetailRow
                      label="Jugadores que faltan"
                      value={`${draft.cupos} ${draft.cupos === 1 ? 'cupo' : 'cupos'}`}
                    />
                  )}
                  <DetailRow
                    label="Cuota"
                    value={cuotaLabel(draft.cuota === '' ? 0 : Number(draft.cuota))}
                    tone="green"
                  />
                  <DetailRow label={`${nombreTS} mínimo`} value={trustLabel({ min_trust_score: Number(draft.minTrust) })} />
                  <DetailRow label="Rango de edad" value={edadLabel(resolveEdadAsMatch(draft))} />
                  <DetailRow
                    label="Aprobación"
                    value={draft.aprobacion === 'manual' ? 'Manual' : 'Inmediata'}
                  />
                  <DetailRow
                    label="Recordatorio 1 h antes"
                    value={draft.recordatorio1h ? 'Sí' : 'No'}
                  />
                  <DetailRow
                    label="Pedir asistencia"
                    value={draft.pedirAsistencia ? 'Sí' : 'No'}
                    last
                  />
                </Card>
              </Field>

              {conAsientos ? (
                <View style={{ gap: 8 }} onLayout={registerPos('asientos')}>
                  <FieldLabel
                    right={`${confirmados - sinIdentificar}/${draft.total} · ${faltan} ${faltan === 1 ? 'libre' : 'libres'}`}
                  >
                    Tus jugadores
                  </FieldLabel>
                  {/* Sobre la lista: al fallar, la pantalla sube hasta acá, y con el
                      aviso y la salida debajo de diez filas no se veían. */}
                  <ErrorHint>{errors.asientos}</ErrorHint>
                  {sinIdentificar > 0 ? (
                    <GhostButton
                      label={
                        sinIdentificar === 1
                          ? 'No sé quién es: dejarlo como cupo libre'
                          : `No sé quiénes son: dejar ${sinIdentificar} cupos libres`
                      }
                      onPress={() => set({ asientos: soloIdentificados(draft.asientos) })}
                      height={46}
                      style={{ marginBottom: 4 }}
                    />
                  ) : null}
                  <ListaDeAsientos
                    asientos={listaDeAsientos}
                    editable
                    libresFijos
                    nombresActivos={nombresActivos}
                    miId={creador?.user_id}
                    onAmigo={(a) => setParaAmigo({ indice: a.indice })}
                    onNombre={(a) => setParaNombre({ indice: a.indice, nombre: a.tipo === 'nombre' ? a.nombre : '' })}
                    onLiberar={quitarAsiento}
                  />
                  {!errors.asientos ? (
                    <Note>
                      {confirmados > 1
                        ? `${
                            nombresActivos
                              ? 'Cada confirmado necesita una cuenta (+) o su nombre (lápiz).'
                              : 'Cada confirmado necesita la cuenta de un amigo (+).'
                          }${
                            sinIdentificar > 0
                              ? ` Te ${sinIdentificar === 1 ? 'falta 1' : `faltan ${sinIdentificar}`} antes de publicar.`
                              : ''
                          } Los cupos libres son los que se publican.`
                        : 'Los cupos libres son los que se publican. Si ya tienes jugadores confirmados, vuelve al paso 1 y baja los que faltan.'}
                    </Note>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={{ height: 12 }} />
        </ScrollView>

        {/* CTA sticky */}
        <View style={[styles.footer, { paddingBottom: 16 + Math.max(insets.bottom, 8) }]}>
          {step < 3 ? (
            <View style={styles.row}>
              <GhostButton
                label={step === 1 ? 'Cancelar' : 'Atrás'}
                icon={step === 1 ? undefined : ArrowLeft}
                onPress={goBack}
                height={52}
                style={{ flex: 1 }}
              />
              <PrimaryButton
                label="Continuar"
                icon={ArrowRight}
                iconRight
                onPress={goNext}
                height={52}
                style={{ flex: 1.8 }}
              />
            </View>
          ) : (
            <View style={{ gap: 9 }}>
              <PrimaryButton
                label="Publicar partido"
                onPress={publish}
                loading={submitting}
                disabled={!online || faltaElDesafio}
                height={54}
              />
              <GhostButton label="Volver y editar" onPress={goBack} height={48} />
              {!online ? (
                <Note>Sin conexión no podemos publicar. Tu borrador queda intacto.</Note>
              ) : null}
            </View>
          )}
        </View>
      </SafeAreaView>

      <PickerSheet
        visible={sheet === 'region'}
        onClose={() => setSheet(null)}
        title="Región"
        options={REGIONES.map((r) => ({ value: r.nombre, label: r.nombre }))}
        value={draft.region}
        searchPlaceholder="Buscar región…"
        onSelect={(v) => set({ region: v, comuna: '' })}
      />
      <PickerSheet
        visible={sheet === 'comuna'}
        onClose={() => setSheet(null)}
        title="Comuna"
        subtitle={draft.region ? `${comunas.length} en ${shorten(draft.region)}` : ''}
        options={comunas}
        value={draft.comuna}
        searchPlaceholder="Buscar comuna…"
        emptyText="Elige primero una región"
        onSelect={(v) => set({ comuna: v })}
      />
      <DateSheet
        visible={sheet === 'fecha'}
        onClose={() => setSheet(null)}
        value={draft.fecha}
        onSelect={elegirFecha}
      />
      <TimeSheet
        visible={sheet === 'hora'}
        onClose={() => setSheet(null)}
        value={draft.hora}
        minDate={draft.fecha}
        onSelect={(v) => set({ hora: v })}
      />
      <SelectorDeAmigos
        visible={!!paraAmigo}
        onClose={() => setParaAmigo(null)}
        consejoSinAmigos={
          nombresActivos
            ? 'Escribe su nombre en el asiento o, si todavía no sabes quién viene, súmalo en «¿Cuántos te faltan?».'
            : 'Si todavía no sabes quién viene, súmalo en «¿Cuántos te faltan?».'
        }
        excluidos={amigosSentados}
        onElegir={(f) => {
          ponerAsiento(paraAmigo, { tipo: 'amigo', user_id: f.user_id, username: f.username, foto_url: f.foto_url });
          setParaAmigo(null);
        }}
      />
      <NombreDeAsientoSheet
        visible={!!paraNombre}
        onClose={() => setParaNombre(null)}
        inicial={paraNombre?.nombre || ''}
        onGuardar={(nombre) => {
          ponerAsiento(paraNombre, { tipo: 'nombre', nombre });
          setParaNombre(null);
        }}
      />
      {dialogo}
    </KeyboardAvoidingView>
  );
}

// ------------------------------------------------------------- éxito

function PublishedView({ match, reservados = 0, onOpen, onShare, onInvitar, onBack, shareOpen, onCloseShare }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={[styles.successScroll, { paddingBottom: 24 + insets.bottom }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ alignItems: 'center', gap: 12 }}>
            <View style={styles.successIcon}>
              <CheckCircle2 color={C.green} size={30} strokeWidth={2} />
            </View>
            <Text style={styles.successTitle}>Partido publicado</Text>
            <Text style={styles.successText}>
              Ya aparece en Partidos para los jugadores cerca de {match?.comuna || 'tu zona'}.
            </Text>
          </View>

          <Card style={{ padding: 16, gap: 12, marginTop: 20 }}>
            <Text style={styles.summaryTitle}>{match?.titulo}</Text>
            <View style={styles.wrap}>
              {match?.modalidad ? (
                <Tag label={modalidadLabel(match)} tone="green" />
              ) : null}
              {categoriaLabel(match?.categoria) ? <Tag label={categoriaLabel(match.categoria)} /> : null}
              <Tag label={nivelLabel(match?.nivel)} />
              <Tag label={`${match?.duracion_min} min`} />
            </View>
            <View style={{ height: 1, backgroundColor: C.hairline }} />
            <Row icon={Calendar} tone="green">
              {match?.hora
                ? `${capitalize(formatFechaLarga(match.hora))} · ${new Date(match.hora).toTimeString().slice(0, 5)}`
                : '—'}
            </Row>
            <Row icon={MapPin}>
              {[match?.cancha_nombre, match?.comuna].filter(Boolean).join(' · ')}
            </Row>
            <Row icon={ShieldCheck}>
              {`${resumenDeJugadores(match) || `${match?.cupos_disponibles} ${match?.cupos_disponibles === 1 ? 'cupo' : 'cupos'}`} · ${cuotaLabel(match?.precio_cuota)} · ${match?.aprobacion === 'manual' ? 'Aprobación manual' : 'Inscripción inmediata'} · ${edadLabel(match)}`}
            </Row>
          </Card>

          <View style={{ gap: 9, marginTop: 20 }}>
            <PrimaryButton label="Ver mi partido" onPress={onOpen} height={52} />
            {reservados > 0 ? (
              <SurfaceButton
                label={`Invitar a tus ${reservados} ${reservados === 1 ? 'reservado' : 'reservados'}`}
                icon={Link2}
                onPress={onInvitar}
                height={48}
              />
            ) : null}
            <SurfaceButton label="Compartir el partido" icon={Share2} onPress={onShare} height={48} />
            <Pressable accessibilityRole="button" onPress={onBack} style={({ pressed }) => [{ height: 44, alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.7 }]}>
              <Text style={{ fontSize: 13.5, fontFamily: F.bold, color: C.textSecondary }}>
                Volver a Partidos
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
      <ShareSheet visible={shareOpen} onClose={onCloseShare} match={match} />
    </View>
  );
}

// ------------------------------------------------------------ helpers

function Field({ label, hint, right, children, onLayout }) {
  return (
    <View style={{ gap: 7 }} onLayout={onLayout}>
      <FieldLabel hint={hint} right={right}>
        {label}
      </FieldLabel>
      {children}
    </View>
  );
}

function ToggleRow({ title, desc, value, onChange, last }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontFamily: F.bold, color: C.textPrimary }}>{title}</Text>
        <Text style={{ fontSize: 11, lineHeight: 16, color: C.textFaint, marginTop: 2 }}>{desc}</Text>
      </View>
      <Toggle value={value} onValueChange={onChange} accessibilityLabel={title} />
    </View>
  );
}

function Row({ icon: Icon, children, tone }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Icon color={tone === 'green' ? C.green : C.textSecondary} size={15} strokeWidth={2} />
      <Text
        style={{
          flex: 1,
          fontSize: tone === 'green' ? 13 : 12.5,
          fontFamily: tone === 'green' ? F.bold : F.medium,
          color: tone === 'green' ? C.textPrimary : C.textDim,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

function resolveEdad(draft) {
  if (draft.edadPreset === -1) {
    return {
      min: draft.edadMin === '' ? null : Number(draft.edadMin),
      max: draft.edadMax === '' ? null : Number(draft.edadMax),
    };
  }
  const p = EDAD_PRESETS[draft.edadPreset] || EDAD_PRESETS[0];
  return { min: p.min, max: p.max };
}

function resolveEdadAsMatch(draft) {
  const e = resolveEdad(draft);
  return { edad_min: e.min, edad_max: e.max };
}

function sameDay(a, b) {
  if (!a || !b) return false;
  return startOfDay(new Date(a)).getTime() === startOfDay(new Date(b)).getTime();
}

function capitalize(s) {
  return s ? String(s)[0].toUpperCase() + String(s).slice(1) : s;
}

/** Token de idempotencia con formato uuid v4. */
function makeToken() {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[(Math.floor(Math.random() * 4) + 8)];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: alfa(C.tinta, 0.08),
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: { fontSize: 15, fontFamily: F.bold, color: C.textPrimary },
  topSub: { fontSize: 11.5, fontFamily: F.medium, color: C.textFaint, marginTop: 1 },

  progressWrap: { paddingHorizontal: 16, paddingBottom: 14 },
  progressRow: { flexDirection: 'row', gap: 5, marginBottom: 9 },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.chip,
    overflow: 'hidden',
  },
  stepHeadRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  stepTitle: { fontSize: 19, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.4 },
  stepCount: { fontSize: 11, fontFamily: F.bold, color: C.textFaint },
  stepSub: { fontSize: 12, fontFamily: F.medium, color: C.textFaint, marginTop: 3 },

  scroll: { paddingHorizontal: 16, paddingBottom: 20 },

  errBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: alfa(C.red, 0.09),
    borderWidth: 1,
    borderColor: C.redBorder,
    borderRadius: R.row,
    padding: 12,
    marginBottom: 12,
  },
  errBannerTitle: { fontSize: 13, fontFamily: F.bold, color: C.red },
  errBannerText: { fontSize: 11.5, lineHeight: 17, color: '#8D958D', marginTop: 2 },
  okBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: alfa(C.green, 0.10),
    borderWidth: 1,
    borderColor: C.greenBorder,
    borderRadius: R.row,
    padding: 12,
    marginBottom: 12,
  },
  okBannerText: { flex: 1, fontSize: 12.5, fontFamily: F.bold, color: C.green },

  cardTitle: { fontSize: 14, fontFamily: F.bold, color: C.textPrimary },
  cardSub: { fontSize: 11.5, lineHeight: 17, color: C.textFaint, marginTop: 2 },
  summaryTitle: { fontSize: 17, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.3 },

  row: { flexDirection: 'row', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },

  edadBox: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  edadInput: { width: 62, textAlign: 'center' },
  edadDash: { fontSize: 13, fontFamily: F.semiBold, color: C.textPlaceholder },
  edadUnit: { fontSize: 11.5, color: C.textGhost },

  autoRow: {
    height: 48,
    borderRadius: R.row,
    backgroundColor: C.surface,
    borderColor: C.border,
    paddingHorizontal: 13,
  },
  autoInput: { fontSize: 14, fontFamily: F.semiBold, color: C.textPrimary },
  autoDropdown: {
    backgroundColor: C.surface,
    borderColor: C.border,
    borderRadius: R.row,
  },
  autoOption: { borderTopColor: C.divider, backgroundColor: 'transparent' },
  autoOptionText: { color: C.textStrong, fontSize: 13 },

  locBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: alfa(C.green, 0.35),
  },
  locBtnText: { fontSize: 12.5, fontFamily: F.bold, color: C.green },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 14,
    backgroundColor: C.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },

  successScroll: { paddingHorizontal: 22, paddingTop: 40 },
  successIcon: {
    width: 70,
    height: 70,
    borderRadius: 24,
    backgroundColor: alfa(C.green, 0.13),
    borderWidth: 1,
    borderColor: C.greenBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successTitle: { fontSize: 24, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.5 },
  successText: { fontSize: 13, lineHeight: 20, color: C.textSecondary, textAlign: 'center' },
});
