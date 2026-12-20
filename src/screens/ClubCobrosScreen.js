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
import { ArrowLeft, BellRing, ChevronDown, ChevronUp, Crown } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import useConfirmacion from '../components/useConfirmacion';
import { getClubById } from '../services/clubs';
import { getCobrosClub, marcarDeudaPagada, recordarDeuda } from '../services/nominaFinal';
import { textoDeuda, pesos, fechaPartido, horasParaRecordar } from '../utils/nominaFinal';

/**
 * Cobros del club (Premium, migración 210).
 *
 * «Te deben»: lo que le deben a quien mira, por persona, sumado entre
 * partidos. Desde acá se manda el recordatorio (un push al deudor, uno cada
 * 12 horas) y se marca «Ya me pagó». «Debes»: lo que quien mira le debe a
 * otros. Cada uno ve sólo lo suyo; FutFinder no mueve esa plata.
 */
export default function ClubCobrosScreen({ navigation, route }) {
  const { clubId } = route.params || {};
  // Lo que trae el recordatorio de cobro (migración 210 guarda `monto` y
  // `partidos` en la notificación). Si el club dejó de ser Premium,
  // `cobros_club` devuelve sólo `premium: false` y la deuda no llega: sin
  // esto, quien tocó «te recuerdan una deuda» veía «Los cobros son Premium»
  // y nada de lo que debe (auditoría 2026-12-20, C10).
  const montoRecordado = Number(route.params?.monto) || 0;
  const partidosRecordados = Number(route.params?.partidos) || 0;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [club, setClub] = useState(null);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [banner, setBanner] = useState(null);
  const [abierto, setAbierto] = useState(null);
  const [trabajando, setTrabajando] = useState(null);
  // Guarda contra el doble toque: el estado tarda un render en deshabilitar.
  const trabajandoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  const load = useCallback(async () => {
    const [{ data: c }, { data, error: err }] = await Promise.all([getClubById(clubId), getCobrosClub(clubId)]);
    setClub(c);
    setDatos(data);
    setError(err || null);
    setLoading(false);
  }, [clubId]);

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

  const recordar = async (p) => {
    if (trabajandoRef.current) return;
    trabajandoRef.current = true;
    setTrabajando(`r-${p.userId}`);
    const { error: err } = await recordarDeuda(clubId, p.userId);
    trabajandoRef.current = false;
    setTrabajando(null);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo enviar', message: err.message });
      return;
    }
    setBanner({
      type: 'success',
      title: 'Recordatorio enviado',
      message: `${p.username} recibió un aviso con lo que te debe.`,
    });
    load();
  };

  const ejecutarPagado = async (p, matchId = null) => {
    if (trabajandoRef.current) return;
    trabajandoRef.current = true;
    setTrabajando(`p-${p.userId}-${matchId || 'todo'}`);
    const { error: err } = await marcarDeudaPagada(clubId, p.userId, matchId);
    trabajandoRef.current = false;
    setTrabajando(null);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo marcar', message: err.message });
      return;
    }
    setBanner({
      type: 'success',
      title: 'Listo',
      message: matchId ? `Marcaste ese partido como pagado.` : `${p.username} ya no te debe nada.`,
    });
    load();
  };

  // Marcar como pagado borra la deuda y no hay cómo deshacerlo desde la app:
  // un toque perdido en «Pagó» la hacía desaparecer sin aviso.
  const marcarPagado = (p, matchId = null) => {
    const partido = matchId ? (p.detalle || []).find((d) => d.matchId === matchId) : null;
    const monto = partido ? partido.monto : p.total;
    confirmar(
      `¿Marcar a @${p.username} como pagado (${pesos(monto)})?`,
      partido
        ? `Se borra lo que te debe del partido contra ${partido.rivalNombre}. No se puede deshacer.`
        : 'Se borra todo lo que te debe en este club. No se puede deshacer.',
      () => ejecutarPagado(p, matchId),
      { confirmar: 'Marcar pagado', cancelar: 'Cancelar', tono: 'positivo' }
    );
  };

  const tema = temaDeClub(club);

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
        >
          <ArrowLeft color={C.textPrimary} size={20} strokeWidth={2.2} />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Cobros
          </Text>
          {club?.nombre ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {club.nombre}
            </Text>
          ) : null}
        </View>
      </View>

      {banner ? (
        <View style={styles.bannerBox}>
          <Banner {...banner} onClose={() => setBanner(null)} />
        </View>
      ) : null}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={tema.main} />
        </View>
      ) : error ? (
        <View style={styles.cuerpo}>
          <EmptyStateCard
            title="No se pudieron cargar los cobros"
            subtitle="Revisa tu conexión y vuelve a intentarlo"
            actionLabel="Reintentar"
            onAction={load}
          />
        </View>
      ) : !datos?.premium ? (
        <View style={styles.cuerpo}>
          <View style={[styles.premiumCard, { borderColor: tema.border }]}>
            <Crown color={tema.main} size={22} strokeWidth={2.2} />
            <Text style={styles.premiumTitulo}>Los cobros son parte de Premium</Text>
            <Text style={styles.premiumTexto}>
              Con Premium, quien paga la cancha por todos marca en la nómina quién le pagó y quién le
              debe, ve todo sumado acá y puede mandar un recordatorio. Lo registrado sigue guardado y
              vuelve al activarlo.
            </Text>
            {/* Quien llega por un recordatorio de cobro y el club ya no es
                Premium no ve su deuda: el servidor no la entrega sin Premium.
                Se muestra al menos lo que decía el recordatorio. */}
            <Text style={styles.premiumTexto}>
              {montoRecordado > 0
                ? `Según el recordatorio que te llegó, debes ${pesos(montoRecordado)}${
                  partidosRecordados > 0
                    ? ` de ${partidosRecordados} ${partidosRecordados === 1 ? 'partido' : 'partidos'}`
                    : ''
                }. Coordina el pago directamente con quien te lo envió.`
                : 'Si te llegó un recordatorio de cobro, consulta el detalle con quien te lo envió.'}
            </Text>
            <Pressable
              onPress={() => navigation.navigate('ClubPremium', { clubId })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.verPremium, { borderColor: tema.border }, pressed && { opacity: 0.7 }]}
            >
              <Text style={[styles.verPremiumTexto, { color: tema.main }]}>Ver Premium</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tema.main} colors={[tema.main]} />
          }
        >
          <Text style={styles.tituloSeccion}>Te deben</Text>
          {datos.teDeben.length === 0 ? (
            <Text style={styles.vacio}>
              Nadie te debe. Cuando pagues un partido por todos, márcalo en la nómina final.
            </Text>
          ) : (
            <View style={styles.lista}>
              {datos.teDeben.map((p, i) => {
                const espera = horasParaRecordar(p.ultimoRecordatorioAt);
                const verDetalle = abierto === p.userId;
                return (
                  <View key={p.userId} style={[styles.persona, i > 0 && styles.divisor]}>
                    <Pressable
                      onPress={() => setAbierto(verDetalle ? null : p.userId)}
                      accessibilityRole="button"
                      accessibilityLabel={`${p.username} te debe ${textoDeuda(p)}`}
                      style={styles.personaFila}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.personaNombre} numberOfLines={1}>
                          {p.username}
                        </Text>
                        <Text style={[styles.personaMonto, { color: C.amber }]}>{textoDeuda(p)}</Text>
                      </View>
                      {verDetalle ? (
                        <ChevronUp color={C.textFaint} size={18} />
                      ) : (
                        <ChevronDown color={C.textFaint} size={18} />
                      )}
                    </Pressable>

                    {verDetalle
                      ? p.detalle.map((d) => (
                          <View key={d.matchId} style={styles.detalle}>
                            <Text style={styles.detalleTexto} numberOfLines={1}>
                              vs {d.rivalNombre}
                              {d.hora ? ` · ${fechaPartido(d.hora)}` : ''} · {pesos(d.monto)}
                            </Text>
                            <Pressable
                              onPress={() => marcarPagado(p, d.matchId)}
                              disabled={Boolean(trabajando)}
                              hitSlop={6}
                              accessibilityRole="button"
                              accessibilityLabel={`Marcar como pagado el partido contra ${d.rivalNombre}`}
                            >
                              <Text style={[styles.detalleAccion, { color: tema.main }]}>Pagó</Text>
                            </Pressable>
                          </View>
                        ))
                      : null}

                    <View style={styles.acciones}>
                      <Pressable
                        onPress={() => recordar(p)}
                        disabled={Boolean(trabajando) || espera > 0}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.botonSecundario,
                          (espera > 0 || pressed) && { opacity: 0.55 },
                        ]}
                      >
                        {trabajando === `r-${p.userId}` ? (
                          <ActivityIndicator color={C.textPrimary} size="small" />
                        ) : (
                          <>
                            <BellRing color={C.textPrimary} size={14} strokeWidth={2.2} />
                            <Text style={styles.botonSecundarioTexto}>
                              {espera > 0 ? `Recordar en ${espera} h` : 'Recordar'}
                            </Text>
                          </>
                        )}
                      </Pressable>
                      <Pressable
                        onPress={() => marcarPagado(p)}
                        disabled={Boolean(trabajando)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.botonPrimario,
                          { backgroundColor: tema.main },
                          pressed && { opacity: 0.7 },
                        ]}
                      >
                        {trabajando === `p-${p.userId}-todo` ? (
                          <ActivityIndicator color={tema.ink} size="small" />
                        ) : (
                          <Text style={[styles.botonPrimarioTexto, { color: tema.ink }]}>Ya me pagó todo</Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          <Text style={styles.tituloSeccion}>Debes</Text>
          {datos.debes.length === 0 ? (
            <Text style={styles.vacio}>No le debes nada a nadie del club.</Text>
          ) : (
            <View style={styles.lista}>
              {datos.debes.map((p, i) => (
                <View key={p.userId} style={[styles.persona, i > 0 && styles.divisor]}>
                  <View style={styles.personaFila}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.personaNombre} numberOfLines={1}>
                        A {p.username}
                      </Text>
                      <Text style={[styles.personaMonto, { color: C.amber }]}>{textoDeuda(p)}</Text>
                    </View>
                  </View>
                </View>
              ))}
              <Text style={styles.nota}>Cuando le pagues, pídele que lo marque en Cobros.</Text>
            </View>
          )}

          <Text style={styles.pie}>
            FutFinder no cobra ni mueve este dinero: sólo lleva la cuenta entre ustedes.
          </Text>
        </ScrollView>
      )}
      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingVertical: 10,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: R.iconBtn,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: { flex: 1, minWidth: 0 },
  headerTitle: { color: C.textPrimary, fontSize: 18, fontFamily: F.extraBold, letterSpacing: -0.3 },
  headerSubtitle: { color: C.textMuted, fontSize: 12, marginTop: 2 },
  bannerBox: { paddingHorizontal: S.screenPadding, paddingBottom: 8 },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cuerpo: { paddingHorizontal: S.screenPadding, paddingTop: 8 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },
  premiumCard: { backgroundColor: C.surface, borderRadius: R.card, borderWidth: 1, padding: 18, gap: 8 },
  premiumTitulo: { color: C.textPrimary, fontSize: 16, fontFamily: F.bold },
  premiumTexto: { color: C.textSecondary, fontSize: 13.5, lineHeight: 19 },
  verPremium: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: R.pill,
    borderWidth: 1,
  },
  verPremiumTexto: { fontSize: 13.5, fontFamily: F.bold },
  tituloSeccion: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold, marginTop: 18, marginBottom: 10 },
  vacio: { color: C.textMuted, fontSize: 13, lineHeight: 18 },
  lista: { backgroundColor: C.surface, borderRadius: R.card, borderWidth: 1, borderColor: C.borderSoft },
  persona: { padding: 14, gap: 10 },
  divisor: { borderTopWidth: 1, borderTopColor: C.divider },
  personaFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  personaNombre: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  personaMonto: { fontSize: 13.5, fontFamily: F.semiBold, marginTop: 2 },
  detalle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingLeft: 8,
  },
  detalleTexto: { flex: 1, color: C.textSecondary, fontSize: 12.5 },
  detalleAccion: { fontSize: 12.5, fontFamily: F.bold },
  acciones: { flexDirection: 'row', gap: 8 },
  botonSecundario: {
    flex: 1,
    height: 40,
    borderRadius: R.ctaSecondary,
    borderWidth: 1,
    borderColor: C.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  botonSecundarioTexto: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.bold },
  botonPrimario: { flex: 1, height: 40, borderRadius: R.ctaPrimary, alignItems: 'center', justifyContent: 'center' },
  botonPrimarioTexto: { fontSize: 13.5, fontFamily: F.bold },
  nota: { color: C.textFaint, fontSize: 12, paddingHorizontal: 14, paddingBottom: 12 },
  pie: { color: C.textFaint, fontSize: 11.5, textAlign: 'center', marginTop: 20 },
});
