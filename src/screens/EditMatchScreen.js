import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  Locate,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  Callout,
  Card,
  ErrorHint,
  FieldLabel,
  GhostButton,
  IconButton,
  Input,
  Note,
  OptionChip,
  PrimaryButton,
  RadioRow,
  SectionLabel,
  SelectField,
  Stepper,
  Toggle,
} from '../components/partidos/ui';
import PickerSheet from '../components/partidos/PickerSheet';
import Sheet from '../components/partidos/Sheet';
import { DateSheet, TimeSheet, formatFechaLarga, startOfDay } from '../components/partidos/DateTimeSheets';
import { LoadingList, ErrorState } from '../components/partidos/StateViews';
import LocationAutocomplete, { reverseGeocode } from '../components/LocationAutocomplete';
import { traducirChoqueDeAgenda, adelantoSinAviso, TEXTO_ADELANTO } from '../utils/erroresDeAgenda';
import { mensajeDeChoquePropio } from '../utils/agendaPropia.js';
import { equivalenciaEnPerfil } from '../utils/equivalenciaNivel.js';
import {
  avisoDeCambioDeComuna,
  cambioDeLugar,
  escribirDireccion,
  formularioConUbicacion,
  seleccionarLugar,
  ubicacionDelFormulario,
  ubicacionFijada,
} from '../utils/ubicacionPropuesta';
import {
  getChoqueDeMiAgenda,
  getMatchAttendees,
  getMatchRequests,
  translateSchemaError,
  updateMatch,
} from '../services/matches';
import { getAsientosSinCuenta } from '../services/asientos';
import { contadorDeJugadores } from '../utils/asientos.js';
import { pickImage, uploadMatchCover } from '../services/storage';
import { getCurrentUser } from '../services/auth';
import { getCurrentLocation } from '../services/location';
import { useOnline, isNetworkError } from '../services/connectivity';
import { goBackOrPartidos } from '../utils/navigation';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { REGIONES, getComunasOfRegion, matchComuna } from '../data/regiones-chile';
import { shorten } from '../components/partidos/FiltersSheet';
import { useTrueScoreAjustes } from '../services/trueScore';
import { nombrePuntajeDe } from '../utils/trueScore';
import {
  CUPOS,
  DESC_MAX,
  DURACIONES,
  EDAD_PRESETS,
  MODALIDADES,
  CATEGORIAS,
  NIVELES,
  opcionesDeTrustMinimo,
  combineDateTime,
  cuotaLabel,
  hasFinished,
  validarCuota,
  validarRangoEdad,
  conTituloAlDia,
  otrosInscritos,
} from '../services/matchRules';

/**
 * «Editar partido publicado» (punto 12 del brief).
 *
 * A diferencia de publicar, la edición es un formulario único: el organizador
 * ya conoce su partido y viene a cambiar una cosa concreta.
 *
 * Reglas que se respetan acá y no en el resto de la app:
 *   · Los cupos totales no pueden bajar de los jugadores ya confirmados.
 *   · Cambiar fecha, hora o cancha avisa a los confirmados, así que se
 *     advierte antes de guardar.
 *   · Nunca se toca la lista de confirmados ni las solicitudes pendientes.
 */
export default function EditMatchScreen({ route, navigation }) {
  // Cómo se llama el puntaje, según el flag que responde el servidor.
  const ajustesTS = useTrueScoreAjustes();
  const nombreTS = nombrePuntajeDe(!!ajustesTS.fase1);

  const matchId = route?.params?.matchId;
  const insets = useSafeAreaInsets();
  const online = useOnline();

  const [original, setOriginal] = useState(null);
  const [form, setForm] = useState(null);
  const [confirmedCount, setConfirmedCount] = useState(0);
  // Confirmados que SÍ ocupan un cupo. En este backend `cupos_totales` son las
  // plazas ofrecidas a otros jugadores y el organizador no consume ninguna, así
  // que hay que excluirlo de toda la aritmética de cupos.
  const [ocupadas, setOcupadas] = useState(0);
  const [requestCount, setRequestCount] = useState(0);
  const [isOrganizer, setIsOrganizer] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [coverUrl, setCoverUrl] = useState(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  // La portada no espera «Guardar»: se dice en la nota, en el pie y al descartar.
  const [portadaGuardada, setPortadaGuardada] = useState(false);
  const [avisoComuna, setAvisoComuna] = useState(null);
  // Guardado con éxito: «Guardar cambios» queda apagado mientras se sale.
  // Antes seguía activo 900 ms y un segundo toque guardaba otra vez y
  // reenviaba el aviso a los confirmados (auditoría de flujos, 2026-12-20).
  const [guardado, setGuardado] = useState(false);
  const guardandoRef = useRef(false);
  const salidaTimerRef = useRef(null);
  const yaSalioRef = useRef(false);
  // Lo que hay que correr si se confirma «Descartar y salir» desde el aviso
  // que abre el atrás del sistema (ver `useConfirmarSalida` más abajo).
  const salirPendienteRef = useRef(null);

  useEffect(() => () => clearTimeout(salidaTimerRef.current), []);

  const load = useCallback(async () => {
    const [attRes, reqRes, user, asientosRes] = await Promise.all([
      getMatchAttendees(matchId).catch((e) => ({ data: [], match: null, error: e })),
      getMatchRequests(matchId).catch(() => ({ data: [] })),
      getCurrentUser(),
      getAsientosSinCuenta(matchId).catch(() => ({ data: [] })),
    ]);
    const m = attRes.match;
    if (!m) {
      setLoadError(attRes.error || { message: 'No encontramos este partido.' });
      setLoading(false);
      return;
    }
    const confirmados = (attRes.data || []).filter(
      (a) => a.estado !== 'pendiente' && a.estado !== 'cancelado'
    );
    // Sin el organizador: el aviso habla de a quién más le afecta el cambio.
    setConfirmedCount(confirmados.filter((a) => a.user_id !== m.id_organizador).length);
    // Los asientos reservados y por nombre también ocupan plaza (migración 182).
    setOcupadas(
      confirmados.filter((a) => a.user_id !== m.id_organizador).length + (asientosRes.data || []).length
    );
    setRequestCount((reqRes.data || []).length);
    setIsOrganizer(user?.id === m.id_organizador);
    setOriginal(m);
    setForm(toForm(m));
    setCoverUrl(m.foto_url || null);
    setLoading(false);
  }, [matchId]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (patch) => {
    setForm((f) => conTituloAlDia(f, { ...f, ...patch }));
    setErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      Object.keys(patch).forEach((k) => {
        delete next[k === 'edadMin' || k === 'edadMax' || k === 'edadPreset' ? 'edad' : k];
      });
      return next;
    });
  };

  /**
   * Teclear la dirección y elegir una sugerencia pasan por la misma transición
   * pura: el buscador hace eco del texto justo después de entregar el punto, y
   * solo la forma funcional lee el estado que quedó y no el rancio.
   */
  const setUbicacion = (transicion) => {
    setForm((f) => conTituloAlDia(f, formularioConUbicacion(f, transicion(ubicacionDelFormulario(f)))));
    setErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const next = { ...prev };
      ['direccion', 'cancha', 'comuna', 'region'].forEach((k) => delete next[k]);
      return next;
    });
  };

  const comunas = useMemo(() => (form?.region ? getComunasOfRegion(form.region) : []), [form?.region]);

  // Cupos totales mínimos: los que ya están tomados por otros jugadores.
  const minCupos = Math.max(CUPOS.min, ocupadas);
  // Partido normal: se edita el TOTAL de jugadores (plazas + el organizador).
  // Los partidos entre clubes siguen con su conteo propio.
  const usaAsientos = !!contadorDeJugadores(original);
  // Un partido que ya terminó no se reprograma (auditoría 60, migración 242).
  const terminado = !!original && hasFinished(original);
  const empezo = !!original && new Date(original.hora).getTime() <= Date.now();

  const dirty = useMemo(() => {
    if (!form || !original) return false;
    return JSON.stringify(form) !== JSON.stringify(toForm(original));
  }, [form, original]);

  /**
   * Cambios que obligan a avisar a los confirmados.
   *
   * EL LUGAR CUENTA, y antes no contaba. Elegir otra sugerencia dentro de la
   * misma comuna, dejando escrito el mismo nombre de cancha, movía la
   * dirección y el punto sin que esta lista ni el aviso del servidor dijeran
   * nada: el inscrito llegaba a la cancha vieja. Se mira la dirección Y las
   * coordenadas porque el buscador puede devolver dos puntos distintos con el
   * mismo texto. Es la misma regla que aplica el trigger de la migración 123.
   */
  // El atrás del sistema, el gesto de iOS y el atrás del navegador se
  // saltaban «¿Descartar los cambios?»: sólo la flecha y «Descartar» lo
  // abrían. Ahora todos pasan por `beforeRemove` y abren la misma hoja.
  const confirmarDescarte = useCallback((_titulo, _mensaje, salir) => {
    salirPendienteRef.current = salir;
    setSheet('descartar');
  }, []);
  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: dirty && !guardado,
    confirmar: confirmarDescarte,
  });

  const notifyChanges = useMemo(() => {
    if (!form || !original) return [];
    const out = [];
    const origDt = new Date(original.hora);
    const newDt = combineDateTime(form.fecha, form.hora);
    if (newDt && newDt.getTime() !== origDt.getTime()) {
      out.push('la fecha y la hora');
    }
    if (Number(form.duracion) !== Number(original.duracion_min ?? 90)) out.push('la duración');
    if (form.cancha.trim() !== (original.cancha_nombre || '')) out.push('la cancha');
    if (form.comuna !== (original.comuna || '')) out.push('la comuna');
    if (cambioDeLugar(form, original)) out.push('la dirección');
    if (Number(form.cuota || 0) !== Number(original.precio_cuota || 0)) out.push('la cuota');
    return out;
  }, [form, original]);

  const validate = () => {
    const e = {};
    if (!form.titulo.trim()) e.titulo = 'El título no puede quedar vacío';
    if (!MODALIDADES.some((m) => m.value === form.modalidad)) e.modalidad = 'Elige la modalidad';
    if (!form.cancha.trim()) e.cancha = 'Falta el nombre de la cancha';
    if (!ubicacionFijada(ubicacionDelFormulario(form))) {
      e.direccion =
        'Cambiaste la dirección: elige una sugerencia del buscador o toca «Usar mi ubicación» para fijar la ubicación de la cancha.';
    }
    if (!form.region) e.region = 'Elige una región';
    if (!form.comuna) e.comuna = 'Elige una comuna';

    const dt = combineDateTime(form.fecha, form.hora);
    // La hora futura sólo se exige si se cambió: si no, un partido que ya
    // empezó no dejaba corregir la cuota o el título (auditoría de flujos,
    // 2026-12-20). Se compara al minuto, que es lo que guarda el formulario.
    const horaCambio =
      !dt || Math.floor(dt.getTime() / 60000) !== Math.floor(new Date(original.hora).getTime() / 60000);
    if (terminado) {
      // Fecha y hora bloqueadas: no hay nada que validar.
    } else if (!dt) e.fecha = 'La fecha o la hora no son válidas';
    else if (horaCambio && dt.getTime() <= Date.now()) e.hora = 'La hora ya pasó. Elige una hora futura.';
    else if (
      horaCambio && !original.challenge_proposal_id
      && adelantoSinAviso({ original: original.hora, nueva: dt, inscritos: confirmedCount })
    ) e.hora = TEXTO_ADELANTO;

    const cupos = Number(form.cupos);
    if (!Number.isFinite(cupos) || cupos < CUPOS.min) e.cupos = 'Necesitas al menos 1 cupo';
    else if (cupos > CUPOS.max) e.cupos = `El máximo es ${CUPOS.max} cupos`;
    else if (cupos < ocupadas) {
      e.cupos = usaAsientos
        ? `Ya hay ${ocupadas + 1} jugadores con asiento: no puedes bajar de ahí sin liberar un asiento.`
        : `Ya hay ${ocupadas} ${ocupadas === 1 ? 'cupo tomado' : 'cupos tomados'}: no puedes bajar de ahí sin sacar a alguien del plantel.`;
    }

    // Sólo si se cambió: una cuota antigua sobre el tope no bloquea corregir lo demás.
    if (Number(form.cuota || 0) !== Number(original.precio_cuota || 0)) {
      const errorCuota = validarCuota(form.cuota);
      if (errorCuota) e.cuota = errorCuota;
    }

    if (form.edadPreset === -1) {
      // La MISMA regla que usa publicar. Esta pantalla tenía su propia copia
      // y sólo comparaba mínimo contra máximo: sin los límites 12–99 se podía
      // guardar `edad_min = 5` y chocar con `matches_edad_check`.
      const errorEdad = validarRangoEdad(form.edadMin, form.edadMax);
      if (errorEdad) e.edad = errorEdad;
    }

    if ((form.descripcion || '').length > DESC_MAX) {
      e.descripcion = `La descripción no puede pasar de ${DESC_MAX} caracteres`;
    }
    return e;
  };

  const attemptSave = () => {
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      setFeedback({
        tone: 'error',
        title:
          Object.keys(e).length === 1
            ? 'Falta 1 campo por corregir'
            : `Faltan ${Object.keys(e).length} campos por corregir`,
        text: 'Revisa los campos marcados. Lo que ya cambiaste se conserva.',
      });
      return;
    }
    // Sin confirmados no hay a quién avisar ni qué advertir.
    if (notifyChanges.length > 0 && confirmedCount > 0) {
      setSheet('confirmar');
      return;
    }
    save();
  };

  const save = async () => {
    if (saving || guardado || guardandoRef.current) return;
    if (!online) {
      setFeedback({
        tone: 'error',
        title: 'Sin conexión',
        text: 'No podemos guardar ahora. Tus cambios siguen en pantalla.',
      });
      return;
    }
    guardandoRef.current = true;
    setSaving(true);
    setSheet(null);

    const dt = combineDateTime(form.fecha, form.hora);
    const edad = resolveEdad(form);
    const nuevosTotales = Number(form.cupos);
    const mismaHora =
      original?.hora &&
      Math.floor(dt.getTime() / 60000) === Math.floor(new Date(original.hora).getTime() / 60000);
    const mismaDuracion = Number(form.duracion) === Number(original.duracion_min ?? 90);
    // Sólo si cambia el horario de un partido normal: los de clubes no sientan
    // solo a quien los administra.
    if (!terminado && (!mismaHora || !mismaDuracion) && !original.challenge_proposal_id) {
      const choque = await getChoqueDeMiAgenda(
        { hora: dt, duracionMin: Number(form.duracion) },
        { excluirId: matchId }
      );
      if (choque) {
        guardandoRef.current = false;
        setSaving(false);
        setErrors({ hora: mensajeDeChoquePropio(choque) });
        setFeedback({ tone: 'error', title: 'Choca con otro partido tuyo', text: mensajeDeChoquePropio(choque) });
        return;
      }
    }
    // `cupos_disponibles` ya no se manda: lo recalcula el servidor con la
    // nómina vigente al momento de guardar. Esta pantalla se abrió hace rato y
    // su conteo puede estar viejo (migración 104).

    const { error } = await updateMatch(matchId, {
      titulo: form.titulo.trim(),
      modalidad: form.modalidad,
      // Un partido de antes de la 232 puede seguir sin categoría: no se manda.
      ...(form.categoria ? { categoria: form.categoria } : {}),
      cancha_nombre: form.cancha.trim(),
      direccion: form.direccion.trim() || null,
      // `validate` no deja llegar acá sin un punto que corresponda a la
      // dirección escrita; si alguna vez llegara, no se guarda uno viejo.
      latitud: ubicacionFijada(ubicacionDelFormulario(form)) ? form.coords.lat : original.latitud,
      longitud: ubicacionFijada(ubicacionDelFormulario(form)) ? form.coords.lng : original.longitud,
      region: form.region,
      comuna: form.comuna,
      // Sin cambio de hora se reenvía la original tal cual: redondear al
      // minuto la movería unos segundos y el servidor lo tomaría como un
      // cambio de horario (aviso a los confirmados, revisión de agenda).
      hora: terminado ? original.hora : mismaHora ? original.hora : dt.toISOString(),
      cupos_totales: nuevosTotales,
      precio_cuota: form.cuota === '' ? 0 : Number(form.cuota),
      nivel: form.nivel,
      duracion_min: terminado ? original.duracion_min : Number(form.duracion),
      min_trust_score: Number(form.minTrust),
      aprobacion: form.aprobacion,
      edad_min: edad.min,
      edad_max: edad.max,
      recordatorio_1h: form.recordatorio1h,
      pedir_asistencia: empezo ? original.pedir_asistencia : form.pedirAsistencia,
      descripcion: form.descripcion.trim() || null,
    });
    setSaving(false);

    if (error) {
      guardandoRef.current = false;
      setFeedback({
        tone: 'error',
        title: 'No pudimos guardar los cambios',
        text: isNetworkError(error)
          ? 'Se cortó la conexión. Vuelve a intentarlo.'
          : traducirChoqueDeAgenda(error) ||
            translateSchemaError(error) ||
            error.message ||
            'Intenta de nuevo.',
      });
      return;
    }

    setFeedback({
      tone: 'success',
      title: 'Cambios guardados',
      text:
        notifyChanges.length === 0 || confirmedCount === 0
          ? 'El partido ya está actualizado.'
          : confirmedCount === 1
          ? 'Avisamos al jugador confirmado del cambio.'
          : `Avisamos a los ${confirmedCount} confirmados del cambio.`,
    });
    setGuardado(true);
    salirSinPreguntar();
    // Una sola salida, y el temporizador se cancela si la pantalla se cierra
    // antes (por ejemplo, con el atrás del sistema dentro de esos 900 ms).
    clearTimeout(salidaTimerRef.current);
    salidaTimerRef.current = setTimeout(() => {
      if (yaSalioRef.current) return;
      yaSalioRef.current = true;
      goBackOrPartidos(navigation);
    }, 900);
  };

  // Con cambios, `beforeRemove` intercepta esta salida y abre la hoja.
  const discard = () => {
    goBackOrPartidos(navigation);
  };

  /**
   * Portada del partido. Se sube al instante (no espera «Guardar») porque
   * `uploadMatchCover` ya escribe `foto_url` con el matchId que tenemos acá.
   */
  const pickCover = async () => {
    if (uploadingCover) return;
    const { ok, asset, reason } = await pickImage({ aspect: [16, 9], quality: 0.7 });
    if (!ok) {
      if (reason && reason !== 'Cancelado') {
        setFeedback({ tone: 'error', title: 'No pudimos abrir tus fotos', text: reason });
      }
      return;
    }
    setUploadingCover(true);
    const { url, error } = await uploadMatchCover(matchId, asset);
    setUploadingCover(false);
    if (error) {
      setFeedback({ tone: 'error', title: 'No pudimos subir la portada', text: error.message || '' });
      return;
    }
    setCoverUrl(url);
    setPortadaGuardada(true);
    setFeedback({ tone: 'success', title: 'Portada actualizada', text: 'Ya quedó guardada.' });
  };

  const avisarComuna = (nueva) => {
    const texto = avisoDeCambioDeComuna(form?.comuna, nueva);
    if (texto) setAvisoComuna({ comuna: nueva, texto });
  };

  const useMyLocation = async () => {
    const loc = await getCurrentLocation();
    if (!loc?.ok) {
      setErrors((e) => ({
        ...e,
        direccion: 'No pudimos leer tu ubicación. Revisa el permiso o escribe la dirección.',
      }));
      return;
    }
    const rev = await reverseGeocode({ lat: loc.latitude, lng: loc.longitude });
    const direccion = rev?.address || form.direccion;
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
  };

  // ------------------------------------------------------------- render

  if (loading) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <TopBar onBack={() => goBackOrPartidos(navigation)} title="Editar partido" />
          <View style={{ paddingHorizontal: 16 }}>
            <LoadingList count={2} />
          </View>
        </SafeAreaView>
      </View>
    );
  }

  if (!form) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <TopBar onBack={() => goBackOrPartidos(navigation)} title="Editar partido" />
          <ErrorState onRetry={load} detail={loadError?.message} />
        </SafeAreaView>
      </View>
    );
  }

  if (!isOrganizer) {
    return (
      <View style={styles.root}>
        <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <TopBar onBack={() => goBackOrPartidos(navigation)} title="Editar partido" />
          <View style={{ paddingHorizontal: 16, paddingTop: 20 }}>
            <Callout
              tone="danger"
              icon={AlertCircle}
              title="Solo el organizador puede editar este partido"
              text="Estos cambios también los valida el backend, así que no basta con abrir esta pantalla."
            />
            <GhostButton label="Volver" onPress={() => goBackOrPartidos(navigation)} height={48} style={{ marginTop: 14 }} />
          </View>
        </SafeAreaView>
      </View>
    );
  }

  const canceled = original.estado === 'cancelado';

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <TopBar
          onBack={discard}
          title="Editar partido"
          subtitle={`${otrosInscritos(confirmedCount, { esOrganizador: isOrganizer })}${requestCount ? ` · ${requestCount} ${requestCount === 1 ? 'solicitud' : 'solicitudes'}` : ''}`}
        />

        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {feedback ? (
            <Callout
              tone={feedback.tone === 'success' ? 'green' : 'danger'}
              icon={feedback.tone === 'success' ? CheckCircle2 : AlertCircle}
              title={feedback.title}
              text={feedback.text}
              onPress={() => setFeedback(null)}
              style={{ marginBottom: 14 }}
            />
          ) : null}

          {canceled ? (
            <Callout
              tone="gold"
              icon={AlertCircle}
              title="Este partido está cancelado"
              text="Puedes corregir sus datos, pero seguirá sin aparecer en Partidos."
              style={{ marginBottom: 14 }}
            />
          ) : null}

          {confirmedCount > 0 ? (
            <Callout
              tone="neutral"
              icon={AlertCircle}
              title={`Hay ${otrosInscritos(confirmedCount, { esOrganizador: isOrganizer })}`}
              text="Editar no saca a nadie ni borra solicitudes. Si cambias fecha, hora, duración, cancha o cuota, les avisamos."
              style={{ marginBottom: 14 }}
            />
          ) : null}

          {/* Portada */}
          <Group label="Portada del partido">
            <Pressable
              onPress={pickCover}
              disabled={uploadingCover}
              accessibilityRole="button"
              accessibilityLabel="Cambiar la portada del partido"
              style={({ pressed }) => [styles.coverBox, pressed && { opacity: 0.85 }]}
            >
              {coverUrl ? (
                <Image source={{ uri: coverUrl }} style={styles.coverImg} />
              ) : (
                <View style={styles.coverEmpty}>
                  <Camera color={C.green} size={24} strokeWidth={2} />
                  <Text style={styles.coverEmptyText}>
                    {uploadingCover ? 'Subiendo la foto…' : 'Toca para subir una foto'}
                  </Text>
                </View>
              )}
              {coverUrl ? (
                <View style={styles.coverBadge}>
                  {uploadingCover ? (
                    <ActivityIndicator color={C.greenInk} size="small" />
                  ) : (
                    <Camera color={C.greenInk} size={14} strokeWidth={2.4} />
                  )}
                </View>
              ) : null}
            </Pressable>
            <Note>
              Visible para los inscritos y en el chat del partido. La foto se guarda apenas la subes.
            </Note>
          </Group>

          {/* Qué se juega */}
          <Group label="Qué se juega">
            <Field label="Título del partido">
              <Input
                value={form.titulo}
                onChangeText={(v) => set({ titulo: v })}
                placeholder="Ej: Pichanga del jueves"
                maxLength={80}
                error={!!errors.titulo}
              />
              <ErrorHint>{errors.titulo}</ErrorHint>
            </Field>

            <Field label="Modalidad">
              <View style={styles.row}>
                {MODALIDADES.map((m) => (
                  <OptionChip
                    key={m.value}
                    label={m.label}
                    flex
                    height={48}
                    active={form.modalidad === m.value}
                    onPress={() => set({ modalidad: m.value })}
                  />
                ))}
              </View>
              <ErrorHint>{errors.modalidad}</ErrorHint>
            </Field>

            <Field label="Categoría">
              <View style={styles.row}>
                {CATEGORIAS.map((c) => (
                  <OptionChip
                    key={c.value}
                    label={c.label}
                    flex
                    height={48}
                    active={form.categoria === c.value}
                    onPress={() => set({ categoria: c.value })}
                  />
                ))}
              </View>
            </Field>

            <Field label="Nivel">
              <View style={styles.wrap}>
                {NIVELES.map((n) => (
                  <OptionChip
                    key={n.value}
                    label={n.label}
                    active={form.nivel === n.value}
                    onPress={() => set({ nivel: n.value })}
                  />
                ))}
              </View>
              <Note>En el perfil equivale a {equivalenciaEnPerfil(form.nivel)}.</Note>
            </Field>

            <Field label="Duración">
              <View style={styles.row}>
                {DURACIONES.map((d) => (
                  <OptionChip
                    key={d}
                    label={`${d} min`}
                    flex
                    height={46}
                    active={Number(form.duracion) === d}
                    onPress={() => {
                      if (!terminado) set({ duracion: d });
                    }}
                  />
                ))}
              </View>
            </Field>
          </Group>

          {/* Cupos y cuota */}
          <Group label="Cupos y cuota">
            <Field label={usaAsientos ? 'Total de jugadores' : 'Cupos totales'}>
              <Card style={{ padding: 12 }}>
                <Stepper
                  value={Number(form.cupos) + (usaAsientos ? 1 : 0)}
                  onChange={(v) => set({ cupos: usaAsientos ? v - 1 : v })}
                  unidad={usaAsientos ? ['JUGADOR', 'JUGADORES'] : undefined}
                  min={minCupos + (usaAsientos ? 1 : 0)}
                  max={CUPOS.max + (usaAsientos ? 1 : 0)}
                  error={!!errors.cupos}
                />
              </Card>
              <ErrorHint>{errors.cupos}</ErrorHint>
              <Note>
                {usaAsientos
                  ? `Contándote a ti. Hay ${ocupadas + 1} ${ocupadas + 1 === 1 ? 'asiento ocupado o reservado' : 'asientos ocupados o reservados'}: el total no baja de ahí. Subirlo abre cupos libres; los asientos se arman en Gestionar partido.`
                  : ocupadas > 0
                  ? `El mínimo es ${minCupos} porque ya hay ${ocupadas} ${ocupadas === 1 ? 'cupo tomado' : 'cupos tomados'}. Subir el total abre cupos nuevos sin tocar a nadie.`
                  : 'Nadie ha tomado un cupo todavía, así que puedes ajustar el total libremente. Tú, como organizador, no ocupas uno.'}
              </Note>
            </Field>

            <Field label="Cuota por jugador" right={cuotaLabel(form.cuota === '' ? 0 : Number(form.cuota))}>
              <Input
                value={String(form.cuota)}
                onChangeText={(v) => set({ cuota: v.replace(/[^\d]/g, '').slice(0, 7) })}
                placeholder="0"
                keyboardType="number-pad"
                prefix="$"
                suffix="CLP"
                error={!!errors.cuota}
              />
              <ErrorHint>{errors.cuota}</ErrorHint>
            </Field>
          </Group>

          {/* Dónde */}
          <Group label="Dónde se juega">
            <Field label="Nombre de la cancha">
              <Input
                value={form.cancha}
                onChangeText={(v) => set({ cancha: v })}
                placeholder="Ej: Cancha Los Olivos"
                maxLength={80}
                error={!!errors.cancha}
              />
              <ErrorHint>{errors.cancha}</ErrorHint>
            </Field>

            <Field label="Dirección o sector">
              <LocationAutocomplete
                value={form.direccion}
                placeholder="Busca por dirección o sector"
                onChangeText={(v) => setUbicacion((u) => escribirDireccion(u, v))}
                onSelect={(seleccion) => {
                  avisarComuna(seleccionarLugar(ubicacionDelFormulario(form), seleccion).comuna);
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
                accessibilityRole="button"
                onPress={useMyLocation}
                style={({ pressed }) => [styles.locBtn, pressed && { opacity: 0.8 }]}
              >
                <Locate color={C.green} size={15} strokeWidth={2} />
                <Text style={styles.locBtnText}>Usar mi ubicación</Text>
              </Pressable>
              <ErrorHint>{errors.direccion}</ErrorHint>
            </Field>

            <Field label="Región">
              <SelectField
                value={form.region ? shorten(form.region) : null}
                placeholder="Elige una región"
                onPress={() => setSheet('region')}
                error={!!errors.region}
              />
              <ErrorHint>{errors.region}</ErrorHint>
            </Field>

            <Field label="Comuna" right={form.region ? `${comunas.length} disponibles` : undefined}>
              <SelectField
                value={form.comuna}
                placeholder="Elige una comuna"
                onPress={() => setSheet('comuna')}
                error={!!errors.comuna}
              />
              <ErrorHint>{errors.comuna}</ErrorHint>
              {avisoComuna?.comuna === form.comuna ? <Note>{avisoComuna.texto}</Note> : null}
            </Field>
          </Group>

          {/* Cuándo */}
          <Group label="Cuándo se juega">
            <View style={styles.row}>
              <View style={{ flex: 1, gap: 7 }}>
                <FieldLabel>Fecha</FieldLabel>
                <SelectField
                  icon={Calendar}
                  value={capitalize(formatFechaLarga(form.fecha))}
                  placeholder="Elige el día"
                  onPress={() => {
                    if (!terminado) setSheet('fecha');
                  }}
                  error={!!errors.fecha}
                  chevron={false}
                />
              </View>
              <View style={{ flex: 1, gap: 7 }}>
                <FieldLabel>Hora</FieldLabel>
                <SelectField
                  icon={Clock}
                  value={form.hora}
                  placeholder="Elige la hora"
                  onPress={() => {
                    if (!terminado) setSheet('hora');
                  }}
                  error={!!errors.hora}
                  chevron={false}
                />
              </View>
            </View>
            <ErrorHint>{errors.fecha || errors.hora}</ErrorHint>
            {terminado ? (
              <Note>Este partido ya terminó: la fecha, la hora y la duración quedan como están.</Note>
            ) : null}
          </Group>

          {/* Acceso */}
          <Group label="Quién puede entrar">
            <Field label="Aprobación de jugadores">
              <RadioRow
                label="Inmediata"
                desc="Quien cumpla los requisitos queda confirmado al instante."
                selected={form.aprobacion === 'inmediata'}
                onPress={() => set({ aprobacion: 'inmediata' })}
              />
              <RadioRow
                label="Manual"
                desc="Revisas cada solicitud antes de confirmar el cupo."
                selected={form.aprobacion === 'manual'}
                onPress={() => set({ aprobacion: 'manual' })}
              />
              {requestCount > 0 && form.aprobacion === 'inmediata' && original.aprobacion === 'manual' ? (
                <Note>
                  Tienes {requestCount} {requestCount === 1 ? 'solicitud' : 'solicitudes'} pendientes.
                  Cambiar a inmediata no las acepta sola: revísalas en la pestaña Solicitudes.
                </Note>
              ) : null}
            </Field>

            <Field label={`${nombreTS} mínimo`}>
              <View style={styles.wrap}>
                {opcionesDeTrustMinimo(
                  ajustesTS.fase1 ? ajustesTS.niveles : [],
                  original?.min_trust_score
                ).map((t) => (
                  <OptionChip
                    key={t.value}
                    label={t.label}
                    active={Number(form.minTrust) === t.value}
                    onPress={() => set({ minTrust: t.value })}
                  />
                ))}
              </View>
              <Note>
                Subirlo no saca a los jugadores que ya están confirmados: solo afecta a las
                solicitudes nuevas.
              </Note>
            </Field>

            <Field label="Rango de edad">
              <View style={styles.wrap}>
                {EDAD_PRESETS.map((p, i) => (
                  <OptionChip
                    key={p.label}
                    label={p.label}
                    active={form.edadPreset === i}
                    onPress={() => set({ edadPreset: i })}
                  />
                ))}
                <OptionChip
                  label="Personalizado"
                  active={form.edadPreset === -1}
                  onPress={() => set({ edadPreset: -1 })}
                />
              </View>
              {form.edadPreset === -1 ? (
                <View style={styles.edadBox}>
                  <Input
                    value={String(form.edadMin)}
                    onChangeText={(v) => set({ edadMin: v.replace(/\D/g, '').slice(0, 2) })}
                    placeholder="17"
                    keyboardType="number-pad"
                    style={styles.edadInput}
                  />
                  <Text style={styles.edadDash}>–</Text>
                  <Input
                    value={String(form.edadMax)}
                    onChangeText={(v) => set({ edadMax: v.replace(/\D/g, '').slice(0, 2) })}
                    placeholder="26"
                    keyboardType="number-pad"
                    style={styles.edadInput}
                  />
                  <Text style={styles.edadUnit}>años</Text>
                </View>
              ) : null}
              <ErrorHint>{errors.edad}</ErrorHint>
            </Field>
          </Group>

          {/* Avisos y descripción */}
          <Group label="Avisos y descripción">
            <Card style={{ paddingVertical: 4, paddingHorizontal: 13 }} radius={R.row}>
              <ToggleRow
                title="Notificar jugadores 1 h antes"
                value={form.recordatorio1h}
                onChange={(v) => set({ recordatorio1h: v })}
              />
              <ToggleRow
                title="Pedir confirmación de asistencia"
                value={form.pedirAsistencia}
                onChange={(v) => set({ pedirAsistencia: v })}
                disabled={empezo}
                last
              />
            </Card>
            {empezo ? <Note>El partido ya empezó: no se puede cambiar si pide confirmar la asistencia.</Note> : null}

            <Field label="Descripción" hint="opcional" right={`${form.descripcion.length}/${DESC_MAX}`}>
              <Input
                value={form.descripcion}
                onChangeText={(v) => set({ descripcion: v })}
                placeholder="Información sobre la cancha, el ambiente o lo que deben llevar"
                multiline
                maxLength={DESC_MAX}
                error={!!errors.descripcion}
              />
              <ErrorHint>{errors.descripcion}</ErrorHint>
            </Field>
          </Group>

          <View style={{ height: 10 }} />
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: 14 + Math.max(insets.bottom, 8) }]}>
          <View style={styles.row}>
            <GhostButton label="Descartar" onPress={discard} height={52} style={{ flex: 1 }} />
            <PrimaryButton
              label="Guardar cambios"
              onPress={attemptSave}
              loading={saving}
              disabled={!dirty || !online || guardado}
              height={52}
              style={{ flex: 1.6 }}
            />
          </View>
          {!dirty ? (
            <Note>
              {portadaGuardada
                ? 'La portada ya quedó guardada. No hay otros cambios por guardar.'
                : 'Todavía no has cambiado nada.'}
            </Note>
          ) : null}
        </View>
      </SafeAreaView>

      <PickerSheet
        visible={sheet === 'region'}
        onClose={() => setSheet(null)}
        title="Región"
        options={REGIONES.map((r) => ({ value: r.nombre, label: r.nombre }))}
        value={form.region}
        searchPlaceholder="Buscar región…"
        onSelect={(v) => set({ region: v, comuna: '' })}
      />
      <PickerSheet
        visible={sheet === 'comuna'}
        onClose={() => setSheet(null)}
        title="Comuna"
        subtitle={form.region ? `${comunas.length} en ${shorten(form.region)}` : ''}
        options={comunas}
        value={form.comuna}
        searchPlaceholder="Buscar comuna…"
        onSelect={(v) => set({ comuna: v })}
      />
      <DateSheet
        visible={sheet === 'fecha'}
        onClose={() => setSheet(null)}
        value={form.fecha}
        onSelect={(v) => set({ fecha: v })}
      />
      <TimeSheet
        visible={sheet === 'hora'}
        onClose={() => setSheet(null)}
        value={form.hora}
        minDate={form.fecha}
        onSelect={(v) => set({ hora: v })}
      />

      {/* Advertencia antes de un cambio importante */}
      <Sheet
        visible={sheet === 'confirmar'}
        onClose={() => setSheet(null)}
        title="Vas a cambiar algo importante"
        subtitle={`${confirmedCount} ${confirmedCount === 1 ? 'jugador ya confirmó' : 'jugadores ya confirmaron'}`}
        footer={
          <View style={{ flex: 1, gap: 9 }}>
            <PrimaryButton label="Guardar y avisar" onPress={save} loading={saving} height={52} />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Seguir editando</Text>
            </Pressable>
          </View>
        }
      >
        <Card style={{ gap: 10 }} radius={16}>
          <SectionLabel>Qué va a pasar</SectionLabel>
          <Bullet tone="gold" text={`Cambias ${notifyChanges.join(', ')}`} />
          <Bullet
            text={
              confirmedCount === 1
                ? 'Avisamos al jugador confirmado con los datos nuevos'
                : `Avisamos a los ${confirmedCount} confirmados con los datos nuevos`
            }
          />
          <Bullet text="Nadie pierde su cupo y las solicitudes pendientes se mantienen" />
          <Bullet text={`Quien ya no pueda ir tendrá que salirse, con las reglas normales de ${nombreTS}`} />
        </Card>
      </Sheet>

      {/* Descartar cambios */}
      <Sheet
        visible={sheet === 'descartar'}
        onClose={() => setSheet(null)}
        title="¿Descartar los cambios?"
        footer={
          <View style={{ flex: 1, gap: 9 }}>
            <GhostButton
              label="Descartar y salir"
              tone="danger"
              onPress={() => {
                setSheet(null);
                const salir = salirPendienteRef.current;
                salirPendienteRef.current = null;
                if (salir) {
                  salir();
                  return;
                }
                salirSinPreguntar();
                goBackOrPartidos(navigation);
              }}
              height={52}
            />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Seguir editando</Text>
            </Pressable>
          </View>
        }
      >
        <Note>
          {portadaGuardada
            ? 'Lo que editaste no se guardó, salvo la portada nueva: esa ya quedó puesta.'
            : 'Lo que editaste no se guardó. El partido queda como estaba antes.'}
        </Note>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

// ------------------------------------------------------------ auxiliares

function toForm(m) {
  const dt = new Date(m.hora);
  const preset = matchEdadPreset(m);
  return {
    titulo: m.titulo || '',
    modalidad: m.modalidad || 'futbol7',
    categoria: m.categoria || null,
    nivel: m.nivel || 'recreativo',
    duracion: m.duracion_min ?? 90,
    cupos: m.cupos_totales ?? 1,
    cuota: String(m.precio_cuota ?? 0),
    cancha: m.cancha_nombre || '',
    direccion: m.direccion || '',
    // El punto guardado es el de la dirección guardada: se atan, y si el texto
    // cambia sin confirmar una ubicación nueva el punto deja de valer.
    coords:
      m.latitud != null
        ? { lat: Number(m.latitud), lng: Number(m.longitud), direccion: m.direccion || '' }
        : null,
    region: m.region || '',
    comuna: m.comuna || '',
    fecha: startOfDay(dt),
    hora: dt.toTimeString().slice(0, 5),
    aprobacion: m.aprobacion || 'inmediata',
    minTrust: m.min_trust_score ?? 0,
    edadPreset: preset.index,
    edadMin: preset.index === -1 ? String(m.edad_min ?? '') : '',
    edadMax: preset.index === -1 ? String(m.edad_max ?? '') : '',
    recordatorio1h: m.recordatorio_1h !== false,
    pedirAsistencia: m.pedir_asistencia !== false,
    descripcion: m.descripcion || '',
  };
}

function matchEdadPreset(m) {
  const min = m.edad_min ?? null;
  const max = m.edad_max ?? null;
  const idx = EDAD_PRESETS.findIndex((p) => p.min === min && p.max === max);
  return { index: idx >= 0 ? idx : -1 };
}

function resolveEdad(form) {
  if (form.edadPreset === -1) {
    return {
      min: form.edadMin === '' ? null : Number(form.edadMin),
      max: form.edadMax === '' ? null : Number(form.edadMax),
    };
  }
  const p = EDAD_PRESETS[form.edadPreset] || EDAD_PRESETS[0];
  return { min: p.min, max: p.max };
}

function TopBar({ onBack, title, subtitle }) {
  return (
    <View style={styles.topBar}>
      <IconButton icon={ArrowLeft} onPress={onBack} tone="surface" accessibilityLabel="Volver" />
      <View style={{ flex: 1 }}>
        <Text style={styles.topTitle}>{title}</Text>
        {subtitle ? (
          <Text style={styles.topSub} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function Group({ label, children }) {
  return (
    <View style={{ gap: 12, marginBottom: 22 }}>
      <SectionLabel>{label}</SectionLabel>
      {children}
    </View>
  );
}

function Field({ label, hint, right, children }) {
  return (
    <View style={{ gap: 7 }}>
      <FieldLabel hint={hint} right={right}>
        {label}
      </FieldLabel>
      {children}
    </View>
  );
}

function ToggleRow({ title, value, onChange, last, disabled = false }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 13,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
      }}
    >
      <Text style={{ flex: 1, fontSize: 13, fontFamily: F.bold, color: C.textPrimary }}>{title}</Text>
      <Toggle value={value} onValueChange={onChange} accessibilityLabel={title} disabled={disabled} />
    </View>
  );
}

function Bullet({ text, tone }) {
  const color = tone === 'danger' ? C.red : tone === 'gold' ? C.gold : C.textSecondary;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, marginTop: 6 }} />
      <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: C.textSoft }}>{text}</Text>
    </View>
  );
}

function capitalize(s) {
  return s ? String(s)[0].toUpperCase() + String(s).slice(1) : s;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 16, paddingBottom: 20 },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  topTitle: { fontSize: 15, fontFamily: F.bold, color: C.textPrimary },
  topSub: { fontSize: 11.5, fontFamily: F.medium, color: C.textFaint, marginTop: 1 },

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
  autoDropdown: { backgroundColor: C.surface, borderColor: C.border, borderRadius: R.row },
  autoOption: { borderTopColor: C.divider, backgroundColor: 'transparent' },
  autoOptionText: { color: C.textStrong, fontSize: 13 },

  coverBox: {
    height: 150,
    borderRadius: R.cardSm,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  coverImg: { width: '100%', height: '100%' },
  coverEmpty: { alignItems: 'center', gap: 8 },
  coverEmptyText: { fontSize: 12.5, fontFamily: F.semiBold, color: C.textSecondary },
  coverBadge: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },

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
    gap: 8,
    backgroundColor: C.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  sheetBack: { fontSize: 13.5, fontFamily: F.bold, color: C.textSecondary },
});
