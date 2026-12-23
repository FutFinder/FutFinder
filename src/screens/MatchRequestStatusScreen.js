import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CommonActions } from '@react-navigation/native';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquareOff,
} from 'lucide-react-native';

import {
  paleta as C,
  fuentes as F,
  alfa,
} from '../theme/colors';
import {
  Avatar,
  Callout,
  Card,
  Divider,
  GhostButton,
  IconButton,
  Note,
  SectionLabel,
  StatusButton,
  SurfaceButton,
} from '../components/partidos/ui';
import { LoadingList, ErrorState } from '../components/partidos/StateViews';
import { formatFechaLarga } from '../components/partidos/DateTimeSheets';
import { cancelMyJoinRequest, getMatchAttendees } from '../services/matches';
import { getCurrentUser } from '../services/auth';
import { suscribirseANomina } from '../services/clubRoster';
import { useOnline } from '../services/connectivity';
import { goBackOrPartidos } from '../utils/navigation';
import { cuotaLabel } from '../services/matchRules';
import { useTrueScoreAjustes } from '../services/trueScore';
import { nombrePuntajeDe } from '../utils/trueScore';

/**
 * «Mi solicitud» (variante 4b del handoff).
 *
 * Estado real de una solicitud con aprobación manual: quién la revisa, en qué
 * paso va y la opción de retirarla. El chat sigue cerrado hasta que el cupo
 * esté confirmado, y así se dice explícitamente.
 */
export default function MatchRequestStatusScreen({ route, navigation }) {
  // Cómo se llama el puntaje, según el flag que responde el servidor.
  const nombreTS = nombrePuntajeDe(!!useTrueScoreAjustes().fase1);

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

  // Lo último que se cargó bien. El sondeo de respaldo corre cada pocos
  // segundos: un solo fallo de red vaciaba la pantalla y la dejaba en error
  // aunque la solicitud siguiera intacta. Ahora se conserva y se avisa.
  const matchRef = useRef(null);
  const load = useCallback(async () => {
    const [res, user] = await Promise.all([
      getMatchAttendees(matchId).catch((e) => ({ data: [], match: null, error: e })),
      getCurrentUser(),
    ]);
    if (!res.match && res.error && matchRef.current) {
      setFeedback({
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

  const mine = useMemo(() => attendees.find((a) => a.user_id === myId) || null, [attendees, myId]);
  const organizer = useMemo(() => attendees.find((a) => a.is_organizer) || null, [attendees]);
  const pending = mine?.estado === 'pendiente';
  const accepted = !!mine && mine.estado !== 'pendiente' && mine.estado !== 'cancelado';

  const busyRef = useRef(false);
  const cancel = async () => {
    if (busy || busyRef.current || !online) return;
    busyRef.current = true;
    setBusy(true);
    let res;
    try {
      res = await cancelMyJoinRequest(matchId);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (!res?.ok) {
      setFeedback({ tone: 'error', title: 'No pudimos cancelar la solicitud', text: res?.reason || res?.error?.message || 'Intenta de nuevo.' });
      return;
    }
    // Antes se cerraba sin decir nada. Se deja constancia en el detalle, como
    // hace el propio detalle al cancelar desde ahí.
    const aviso = {
      tone: 'success',
      title: 'Solicitud cancelada',
      text: 'Puedes volver a pedir cupo si te decides.',
    };
    const rutas = navigation.getState?.()?.routes || [];
    const anterior = rutas[rutas.length - 2];
    if (anterior?.name === 'MatchDetail' && anterior.params?.matchId === matchId) {
      navigation.dispatch({ ...CommonActions.setParams({ aviso }), source: anterior.key });
      navigation.goBack();
      return;
    }
    navigation.replace('MatchDetail', { matchId, aviso });
  };

  if (loading) {
    return (
      <Shell onBack={() => goBackOrPartidos(navigation)} title="Mi solicitud">
        <LoadingList count={2} />
      </Shell>
    );
  }
  if (!match) {
    return (
      <Shell onBack={() => goBackOrPartidos(navigation)} title="Mi solicitud">
        <ErrorState onRetry={load} detail={loadError?.message} />
      </Shell>
    );
  }

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <IconButton icon={ArrowLeft} onPress={() => goBackOrPartidos(navigation)} tone="surface" accessibilityLabel="Volver" />
          <Text style={styles.topTitle}>Mi solicitud</Text>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {feedback ? (
            <Callout
              tone="danger"
              icon={AlertCircle}
              title={feedback.title}
              text={feedback.text}
              onPress={() => setFeedback(null)}
              style={{ marginBottom: 14 }}
            />
          ) : null}

          {/* Encabezado del estado */}
          <View style={{ alignItems: 'center', gap: 12, paddingVertical: 14 }}>
            <View style={[styles.bigIcon, accepted ? styles.bigIconOk : styles.bigIconPending]}>
              {accepted ? (
                <CheckCircle2 color={C.green} size={28} strokeWidth={2} />
              ) : (
                <Clock color={C.gold} size={28} strokeWidth={2} />
              )}
            </View>
            <Text style={styles.bigTitle}>
              {accepted ? 'Solicitud aceptada' : pending ? 'Solicitud pendiente' : 'Sin solicitud activa'}
            </Text>
            <Text style={styles.bigText}>
              {accepted
                ? 'El organizador te aceptó: tu cupo está confirmado y el chat quedó abierto.'
                : pending
                ? 'El organizador revisará tu solicitud. Te avisamos en cuanto responda.'
                : 'Esta solicitud ya no existe. Puede que la hayas cancelado o que el organizador la respondiera.'}
            </Text>
          </View>

          {/* Partido */}
          <Card style={{ padding: 14, gap: 11 }}>
            <Text style={styles.matchTitle}>{match.titulo}</Text>
            <Row icon={Calendar}>
              {capitalize(formatFechaLarga(match.hora))} · {timeOf(match.hora)}
            </Row>
            <Row icon={MapPin}>{[match.cancha_nombre, match.comuna].filter(Boolean).join(' · ')}</Row>
            <Divider />
            <View style={styles.rowBetween}>
              <Text style={styles.metaLabel}>Cuota por jugador</Text>
              <Text style={styles.metaValue}>{cuotaLabel(match.precio_cuota)}</Text>
            </View>
            {organizer ? (
              <>
                <Divider />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Avatar url={organizer.foto_url} name={organizer.username} size={32} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.orgName} numberOfLines={1}>
                      @{organizer.username}
                    </Text>
                    <Text style={styles.orgSub}>
                      Organizador · TS {organizer.trust_score ?? 'N.A.'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => navigation.navigate('UserProfile', { userId: organizer.user_id })}
                    style={({ pressed }) => [styles.smallBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={styles.smallBtnText}>Ver perfil</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </Card>

          {/* Timeline */}
          <View style={{ gap: 9, marginTop: 16 }}>
            <SectionLabel>Estado</SectionLabel>
            <Card style={{ padding: 15 }}>
              <Step
                done
                title="Solicitud enviada"
                sub={mine?.inscrito_at ? whenLabel(mine.inscrito_at) : 'Enviada'}
              />
              <Step
                active={pending}
                done={accepted}
                tone={accepted ? 'green' : 'gold'}
                title={accepted ? 'Revisada por el organizador' : 'En revisión del organizador'}
                sub={accepted ? 'Te aceptó en el partido' : 'Tu cupo aún no está reservado'}
              />
              <Step
                done={accepted}
                last
                title="Respuesta"
                sub={accepted ? 'Cupo confirmado' : 'Te llega una notificación'}
              />
            </Card>
          </View>

          {!accepted ? (
            <View style={{ marginTop: 14 }}>
              <Note tone="card" icon={MessageSquareOff}>
                El chat del partido se abre solo cuando tu cupo esté confirmado. Así el grupo queda
                entre quienes van a jugar.
              </Note>
            </View>
          ) : null}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: 14 + Math.max(insets.bottom, 8) }]}>
          {accepted ? (
            <View style={{ gap: 9 }}>
              <SurfaceButton
                label="Ver mi cupo"
                onPress={() => navigation.replace('MatchSpot', { matchId })}
                height={52}
              />
            </View>
          ) : pending ? (
            <View style={{ gap: 9 }}>
              <StatusButton label="Solicitud pendiente" tone="gold" />
              <GhostButton
                label="Cancelar solicitud"
                tone="danger"
                onPress={cancel}
                height={46}
                disabled={busy || !online}
              />
              <Note>Cancelar una solicitud no afecta tu {nombreTS}.</Note>
            </View>
          ) : (
            <GhostButton label="Volver al partido" onPress={() => goBackOrPartidos(navigation)} height={50} />
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}

function Shell({ onBack, title, children }) {
  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <IconButton icon={ArrowLeft} onPress={onBack} tone="surface" accessibilityLabel="Volver" />
          <Text style={styles.topTitle}>{title}</Text>
        </View>
        <View style={{ paddingHorizontal: 16 }}>{children}</View>
      </SafeAreaView>
    </View>
  );
}

function Step({ title, sub, done, active, tone = 'green', last }) {
  const color = done ? C.green : active ? (tone === 'gold' ? C.gold : C.green) : C.grip;
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <View style={{ alignItems: 'center' }}>
        <View style={[styles.dot, { borderColor: color, backgroundColor: done ? alfa(C.green, 0.18) : 'transparent' }]}>
          {done || active ? <View style={[styles.dotInner, { backgroundColor: color }]} /> : null}
        </View>
        {!last ? <View style={styles.line} /> : null}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 16 }}>
        <Text style={[styles.stepTitle, { color: done || active ? (active && tone === 'gold' ? C.gold : C.textPrimary) : C.textGhost }]}>
          {title}
        </Text>
        <Text style={styles.stepSub}>{sub}</Text>
      </View>
    </View>
  );
}

function Row({ icon: Icon, children }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
      <Icon color={C.textSecondary} size={15} strokeWidth={2} />
      <Text style={{ flex: 1, fontSize: 12.5, fontFamily: F.semiBold, color: C.textSoft }}>{children}</Text>
    </View>
  );
}

function whenLabel(iso) {
  try {
    const d = new Date(iso);
    const today = new Date();
    const same =
      d.getFullYear() === today.getFullYear() &&
      d.getMonth() === today.getMonth() &&
      d.getDate() === today.getDate();
    const hhmm = d.toTimeString().slice(0, 5);
    return same
      ? `Hoy ${hhmm}`
      : `${d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })} ${hhmm}`;
  } catch {
    return '';
  }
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
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  bigIconPending: { backgroundColor: 'rgba(240,200,90,0.10)', borderColor: C.goldBorder },
  bigIconOk: { backgroundColor: alfa(C.green, 0.13), borderColor: C.greenBorder },
  bigTitle: { fontSize: 22, fontFamily: F.extraBold, color: C.textPrimary, letterSpacing: -0.4, textAlign: 'center' },
  bigText: { fontSize: 13, lineHeight: 20, color: C.textSecondary, textAlign: 'center' },

  matchTitle: { fontSize: 16, fontFamily: F.extraBold, color: C.textPrimary },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metaLabel: { fontSize: 12, color: C.textSecondary },
  metaValue: { fontSize: 14, fontFamily: F.extraBold, color: C.green },
  orgName: { fontSize: 12.5, fontFamily: F.bold, color: C.textPrimary },
  orgSub: { fontSize: 11, color: C.textFaint, marginTop: 1 },
  smallBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 9,
    backgroundColor: C.chip,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: { fontSize: 11.5, fontFamily: F.bold, color: C.textStrong },

  dot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotInner: { width: 7, height: 7, borderRadius: 4 },
  line: { width: 1.5, flex: 1, minHeight: 26, backgroundColor: C.track },
  stepTitle: { fontSize: 12.5, fontFamily: F.bold },
  stepSub: { fontSize: 11, color: C.textFaint, marginTop: 1 },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 14,
    backgroundColor: C.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: C.hairline,
  },
});
