import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Linking, Platform } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommonActions } from '@react-navigation/native';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquare,
  Navigation,
} from 'lucide-react-native';

import {
  paleta as C,
  fuentes as F,
  alfa,
} from '../theme/colors';
import { direccionCorta } from '../utils/direccionCorta';
import {
  Avatar,
  Callout,
  Card,
  Divider,
  GhostButton,
  IconButton,
  Note,
  PrimaryButton,
  SectionLabel,
  SurfaceButton,
  Tag,
} from '../components/partidos/ui';
import Sheet from '../components/partidos/Sheet';
import { LoadingList, ErrorState } from '../components/partidos/StateViews';
import { formatFechaLarga } from '../components/partidos/DateTimeSheets';
import { getClubMatchLocation, getMatchAttendees, leaveMatchPenalized } from '../services/matches';
import { esUbicacionProtegida } from '../services/clubMatchRules';
import { confirmAttendanceWithGPS } from '../services/attendance';
import { getCurrentUser } from '../services/auth';
import { useOnline } from '../services/connectivity';
import { goBackOrPartidos } from '../utils/navigation';
import { enlaceComoLlegar } from '../utils/comoLlegar';
import { useCostoSalida, useTrueScoreAjustes } from '../services/trueScore';
import {
  TEXTO_REGLA_SALIDA_TS,
  nombrePuntajeDe,
  sufijoCosto,
  textoCostoSalida,
  textoEfectoGps,
} from '../utils/trueScore';
import {
  GPS_RADIUS_METERS,
  cuotaLabel,
  estadoDeMiCupo,
  hasFinished,
  isPenaltyFree,
  leavePenaltyFor,
  leaveRuleText,
  faltaLabel,
  textoConfirmacionGps,
  quienCancela,
} from '../services/matchRules';
import { contadorDeJugadores } from '../utils/asientos.js';

/**
 * Vuelve al detalle de ESTE partido sin apilar otro encima.
 *
 * Se llega aquí casi siempre desde el detalle: `navigate('MatchDetail')`
 * desde una pantalla apilada abría una segunda copia del detalle, y «atrás»
 * llevaba de vuelta a «Mi cupo». Si el de abajo es el mismo partido se vuelve
 * a él (dejándole el `aviso` para que lo muestre); si no —se entró desde
 * Reservas o un enlace—, se reemplaza esta pantalla por el detalle.
 */
function volverAlDetalle(navigation, matchId, aviso) {
  const rutas = navigation.getState?.()?.routes || [];
  const anterior = rutas[rutas.length - 2];
  if (anterior?.name === 'MatchDetail' && anterior.params?.matchId === matchId) {
    if (aviso) navigation.dispatch({ ...CommonActions.setParams({ aviso }), source: anterior.key });
    navigation.goBack();
    return;
  }
  navigation.replace('MatchDetail', aviso ? { matchId, aviso } : { matchId });
}

/**
 * «Mi cupo» (variante 4c del handoff).
 *
 * Lo que el jugador confirmado necesita el día del partido: dónde es, cuánto
 * llevar, con quién juega, cómo llegar, el chat y la salida con su regla de
 * puntaje explicada antes de tocar nada.
 */
export default function MatchSpotScreen({ route, navigation }) {
  const matchId = route?.params?.matchId;
  const insets = useSafeAreaInsets();
  const online = useOnline();

  const [match, setMatch] = useState(null);
  const [attendees, setAttendees] = useState([]);
  const [myId, setMyId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [sheet, setSheet] = useState(null);
  // Con TrueScore el costo de salirse lo calcula el servidor: hasta que
  // llegue, no se puede confirmar una salida cuyo precio no se conoce.
  const ts = !!useTrueScoreAjustes().fase1;
  const nombreTS = nombrePuntajeDe(ts);
  const costo = useCostoSalida(matchId, { activo: ts && sheet === 'leave' });
  const costoListo = !ts || costo.estado === 'listo';

  // Lo último que se cargó bien: un fallo puntual de red al volver a la
  // pantalla no la vacía (antes `setMatch(null)` la dejaba en error aunque
  // hubiera datos buenos a la vista).
  const matchRef = useRef(null);
  const load = useCallback(async () => {
    const [res, user] = await Promise.all([
      getMatchAttendees(matchId).catch((e) => ({ data: [], match: null, error: e })),
      getCurrentUser(),
    ]);
    if (!res.match && res.error && matchRef.current) {
      setFeedback({
        tone: 'error',
        title: 'No pudimos actualizar',
        text: 'Revisa tu conexión. Te mostramos lo último que cargamos.',
      });
      setLoading(false);
      return;
    }
    matchRef.current = res.match || null;
    // Ya se pudo leer: el aviso de la carga fallida no se queda pegado.
    setFeedback((f) => (f?.title === 'No pudimos actualizar' ? null : f));
    setMatch(res.match || null);
    setAttendees(res.data || []);
    if (user?.id) setMyId(user.id);
    setLoadError(res.match ? null : res.error || { message: 'No encontramos este partido.' });
    setLoading(false);
  }, [matchId]);

  // «Cómo llegar» de un partido entre clubes: las coordenadas del partido son
  // la APROXIMADA (rejilla de ~1 km); la exacta vive en `club_match_locations`,
  // igual que en el detalle. Sin esto mandaba al centro de la celda.
  const idDelPartido = match?.id ?? null;
  const protegida = esUbicacionProtegida(match);
  const [ubicacionClub, setUbicacionClub] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!idDelPartido || !protegida) {
      setUbicacionClub(null);
      return undefined;
    }
    getClubMatchLocation(idDelPartido)
      .then(({ data }) => { if (alive) setUbicacionClub(data || null); })
      .catch(() => { if (alive) setUbicacionClub(null); });
    return () => { alive = false; };
  }, [idDelPartido, protegida]);
  const ubicacionExacta = protegida
    ? ubicacionClub
    : { direccion: match?.direccion, latitud: match?.latitud, longitud: match?.longitud };
  const hayExacta = ubicacionExacta?.latitud != null && ubicacionExacta?.longitud != null;

  useEffect(() => {
    load();
    return navigation.addListener('focus', load);
  }, [load, navigation]);

  const mine = useMemo(() => attendees.find((a) => a.user_id === myId) || null, [attendees, myId]);
  const squad = useMemo(
    () => attendees.filter((a) => a.estado !== 'pendiente' && a.estado !== 'cancelado'),
    [attendees]
  );
  const libres = match?.cupos_disponibles ?? 0;

  // Un reloj propio: la ventana del GPS se abre media hora antes de empezar y
  // la pantalla puede llevar rato abierta.
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  // Quién es en este partido: sin esto la pantalla saludaba con «Cupo
  // confirmado» a cualquiera que abriera la dirección.
  const miCupo = useMemo(() => estadoDeMiCupo({ match, mine, ahora }), [match, mine, ahora]);
  const gpsPending = !!miCupo?.puedeConfirmarGps;

  const busyRef = useRef(false);
  const leave = async () => {
    if (busy || busyRef.current || !online) return;
    busyRef.current = true;
    setBusy(true);
    let res;
    try {
      res = await leaveMatchPenalized(matchId);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (!res?.ok) {
      // La hoja es un Modal: sin cerrarla, el aviso queda detrás.
      setSheet(null);
      setFeedback({ tone: 'error', title: 'No pudimos sacarte del partido', text: res?.reason || res?.error?.message || '' });
      return;
    }
    setSheet(null);
    // Se dice lo que pasó, como hace el detalle al salir desde ahí: antes la
    // pantalla se cerraba sin una palabra y el jugador no sabía si había
    // salido ni cuánto le costó.
    const pts = res.penalty ?? (ts ? 0 : leavePenaltyFor(match?.hora));
    volverAlDetalle(navigation, matchId, {
      tone: 'success',
      title: 'Saliste del partido',
      text:
        pts > 0
          ? `Se liberó tu cupo y avisamos al grupo. Tu ${nombreTS} bajó ${pts} ${pts === 1 ? 'punto' : 'puntos'}.`
          : `Se liberó tu cupo y avisamos al grupo. Sin efecto en tu ${nombreTS}.`,
    });
  };

  const confirmGps = async () => {
    if (busy || !online) return;
    setBusy(true);
    const res = await confirmAttendanceWithGPS(matchId);
    setBusy(false);
    if (!res?.ok) {
      setFeedback({ tone: 'error', title: 'No pudimos confirmar tu asistencia', text: res?.reason || '' });
      return;
    }
    const dicho = textoConfirmacionGps(res);
    setFeedback({ tone: 'success', title: dicho.titulo, text: dicho.detalle });
    load();
  };

  const openDirections = () => {
    const url = enlaceComoLlegar(
      { latitud: ubicacionExacta?.latitud, longitud: ubicacionExacta?.longitud, nombre: match?.cancha_nombre },
      Platform.OS,
      { soloPunto: true }
    );
    if (!url) return;
    Linking.openURL(url).catch(() => {});
  };

  const openChat = () =>
    navigation.navigate('ChatThread', {
      threadKey: 'match:' + matchId,
      title: match?.titulo || 'Partido',
      subtitle: [match?.cancha_nombre, match?.comuna].filter(Boolean).join(' · '),
    });

  if (loading) {
    return (
      <Shell onBack={() => goBackOrPartidos(navigation)}>
        <LoadingList count={2} />
      </Shell>
    );
  }
  if (!match) {
    return (
      <Shell onBack={() => goBackOrPartidos(navigation)}>
        <ErrorState onRetry={load} detail={loadError?.message} />
      </Shell>
    );
  }

  const canceled = match.estado === 'cancelado';
  const finished = hasFinished(match);
  const ausente = miCupo?.code === 'ausente';
  const sinCupo = miCupo?.code === 'sin_cupo' || miCupo?.code === 'pendiente';

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <IconButton icon={ArrowLeft} onPress={() => goBackOrPartidos(navigation)} tone="surface" accessibilityLabel="Volver" />
          <Text style={styles.topTitle}>Mi cupo</Text>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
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

          {canceled && !sinCupo ? (
            <Callout
              tone="danger"
              icon={AlertCircle}
              title={`${quienCancela(match)} canceló el partido`}
              text={
                match.motivo_cancelacion
                  ? `Motivo: ${match.motivo_cancelacion}`
                  : 'Ya no se juega. El chat quedó en solo lectura.'
              }
              style={{ marginBottom: 14 }}
            />
          ) : null}

          <View style={{ alignItems: 'center', gap: 12, paddingVertical: 14 }}>
            <View style={[styles.bigIcon, (sinCupo || ausente || canceled) && styles.bigIconMuted]}>
              {sinCupo || ausente || canceled ? (
                <AlertCircle color={C.textSecondary} size={28} strokeWidth={2} />
              ) : (
                <CheckCircle2 color={C.green} size={28} strokeWidth={2} />
              )}
            </View>
            <Text style={styles.bigTitle}>{miCupo?.titulo}</Text>
            <Text style={styles.bigText}>{miCupo?.texto}</Text>
            {sinCupo ? (
              <SurfaceButton
                label="Ver el partido"
                onPress={() => volverAlDetalle(navigation, matchId)}
                height={46}
              />
            ) : null}
          </View>

          {/* Datos del partido */}
          <Card style={{ padding: 14, gap: 11 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[styles.matchTitle, { flex: 1 }]} numberOfLines={2}>
                {match.titulo}
              </Text>
              {sinCupo ? null : (
                <Tag
                  label={canceled ? 'Cancelado' : ausente ? 'Ausente' : mine?.estado === 'confirmado_gps' ? 'Asistencia OK' : 'Confirmado'}
                  tone={canceled || ausente ? 'neutral' : 'green'}
                />
              )}
            </View>
            <Row icon={Calendar} strong>
              {capitalize(formatFechaLarga(match.hora))} · {timeOf(match.hora)}
            </Row>
            <Row icon={MapPin}>
              {[match.cancha_nombre, direccionCorta(match.direccion, match.cancha_nombre) || match.comuna].filter(Boolean).join(', ')}
            </Row>
            {!finished && !canceled ? (
              <Row icon={Clock}>{faltaLabel(match.hora)}</Row>
            ) : null}
            <Divider />
            <View style={styles.rowBetween}>
              <Text style={styles.metaLabel}>
                {Number(match.precio_cuota) === 0 ? 'Cuota' : 'Cuota (se acuerda con el organizador)'}
              </Text>
              <Text style={styles.metaValue}>{cuotaLabel(match.precio_cuota)}</Text>
            </View>
          </Card>

          {/* Equipo */}
          <View style={{ gap: 9, marginTop: 16 }}>
            {/* El mismo «10/14» del detalle: cuenta también a invitados y reservados. */}
            <SectionLabel
              right={
                contadorDeJugadores(match)
                  ? `${contadorDeJugadores(match).texto} confirmados`
                  : `${squad.length} en el plantel`
              }
            >
              Tu equipo para este partido
            </SectionLabel>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flexDirection: 'row' }}>
                {squad.slice(0, 5).map((a, i) => (
                  <View key={a.user_id} style={{ marginLeft: i === 0 ? 0 : -9 }}>
                    <Avatar
                      url={a.foto_url}
                      name={a.user_id === myId ? 'TÚ' : a.username}
                      size={30}
                      ring
                    />
                  </View>
                ))}
                {libres > 0 ? (
                  <View style={[styles.ghostAvatar, { marginLeft: squad.length ? -9 : 0 }]}>
                    <Text style={styles.ghostAvatarText}>+{libres}</Text>
                  </View>
                ) : null}
              </View>
              <View style={{ flex: 1 }} />
              <Pressable
                accessibilityRole="button"
                onPress={() => volverAlDetalle(navigation, matchId)}
                hitSlop={8}
              >
                <Text style={styles.link}>Ver partido</Text>
              </Pressable>
            </Card>
          </View>

          {gpsPending ? (
            <View style={{ gap: 9, marginTop: 16 }}>
              <SectionLabel>Estás en la cancha</SectionLabel>
              <PrimaryButton
                label="Confirmar mi asistencia con GPS"
                icon={MapPin}
                onPress={confirmGps}
                loading={busy}
                height={50}
              />
              <Note>
                Validamos que estés a menos de {GPS_RADIUS_METERS} m de la cancha.{' '}
                {textoEfectoGps(ts)}
              </Note>
            </View>
          ) : null}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: 14 + Math.max(insets.bottom, 8) }]}>
          {miCupo?.puedeChat ? (
            <PrimaryButton
              label="Abrir chat del partido"
              icon={MessageSquare}
              onPress={openChat}
              height={52}
            />
          ) : null}
          {miCupo?.code === 'confirmado' ? (
            <>
              <View style={{ flexDirection: 'row', gap: 9 }}>
                <SurfaceButton
                  label="Cómo llegar"
                  icon={Navigation}
                  onPress={openDirections}
                  height={46}
                  style={{ flex: 1 }}
                  disabled={!hayExacta}
                />
                {miCupo.puedeSalir ? (
                  <GhostButton
                    label="Salir del partido"
                    tone="danger"
                    onPress={() => setSheet('leave')}
                    height={46}
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
              {miCupo.puedeSalir ? (
                <Note>{ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)}</Note>
              ) : null}
            </>
          ) : null}
        </View>
      </SafeAreaView>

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
                  : `Salir del partido (−${leavePenaltyFor(match.hora)} pts)`
              }
              tone="danger"
              onPress={leave}
              height={52}
              disabled={busy || !online || !costoListo}
            />
            <Pressable accessibilityRole="button" onPress={() => setSheet(null)} style={{ height: 40, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.sheetBack}>Me quedo en el partido</Text>
            </Pressable>
          </View>
        }
      >
        <Card style={{ gap: 10 }} radius={16}>
          <SectionLabel>Qué va a pasar</SectionLabel>
          <Bullet
            tone={ts || !isPenaltyFree(match.hora) ? 'danger' : 'gold'}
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
              <Text style={styles.link}>Reintentar</Text>
            </Pressable>
          ) : null}
          <Bullet text="Tu cupo se libera y vuelve a aparecer en Partidos" />
          <Bullet text="Avisamos al grupo y al primero de la lista de espera" />
          <Bullet text="Pierdes el acceso al chat del partido" />
        </Card>
        <View style={{ marginTop: 12 }}>
          <Note tone="card" icon={Clock}>
            {ts ? TEXTO_REGLA_SALIDA_TS : leaveRuleText(match.hora)}
          </Note>
        </View>
      </Sheet>
    </View>
  );
}

function Shell({ onBack, children }) {
  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <IconButton icon={ArrowLeft} onPress={onBack} tone="surface" accessibilityLabel="Volver" />
          <Text style={styles.topTitle}>Mi cupo</Text>
        </View>
        <View style={{ paddingHorizontal: 16 }}>{children}</View>
      </SafeAreaView>
    </View>
  );
}

function Row({ icon: Icon, children, strong }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Icon color={strong ? C.green : C.textSecondary} size={15} strokeWidth={2} />
      <Text
        style={{
          flex: 1,
          fontSize: strong ? 13 : 12.5,
          fontFamily: strong ? F.bold : F.medium,
          color: strong ? C.textPrimary : C.textDim,
        }}
      >
        {children}
      </Text>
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
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 16, paddingBottom: 24 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  topTitle: { fontSize: 15, fontFamily: F.bold, color: C.textPrimary },

  bigIcon: {
    width: 66,
    height: 66,
    borderRadius: 22,
    backgroundColor: alfa(C.green, 0.13),
    borderWidth: 1,
    borderColor: C.greenBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigIconMuted: {
    backgroundColor: alfa(C.tinta, 0.05),
    borderColor: alfa(C.tinta, 0.10),
  },
  bigTitle: { fontSize: 22, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.4 },
  bigText: { fontSize: 13, lineHeight: 20, color: C.textSecondary, textAlign: 'center' },

  matchTitle: { fontSize: 16, fontFamily: F.extraBold, color: C.textPrimary },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metaLabel: { fontSize: 12, color: C.textSecondary },
  metaValue: { fontSize: 15, fontFamily: F.extraBold, color: C.green },
  link: { fontSize: 12, fontFamily: F.bold, color: C.green },

  ghostAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.chipAlt,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: C.dashed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostAvatarText: { fontSize: 10, fontFamily: F.bold, color: C.textGhost },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 9,
    backgroundColor: C.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
  sheetBack: { fontSize: 13.5, fontFamily: F.bold, color: C.textSecondary },
});
