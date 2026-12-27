import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Check, Crown, TriangleAlert, Hourglass } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import { getClubById, listMembers } from '../services/clubs';
import { getEstadoPremium, protegerIntegrante } from '../services/premiumClub';
import Banner from '../components/Banner';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { esClubPremium } from '../utils/clubLimits';
import {
  PRECIO_PREMIUM_CLP,
  pesosCLP,
  precioPorPersona,
  beneficiosPremium,
  advertenciaDejarDePagar,
  textoVigencia,
  textoGracia,
} from '../utils/premiumClub';
import { premiumEnGracia } from '../utils/clubAvisos';

/**
 * Premium del club: qué incluye, cuánto cuesta en total y por persona, y
 * qué pasa si dejan de pagar (se dice ANTES de contratar, decisión del
 * 2026-12-01).
 *
 * EL PAGO TODAVÍA NO EXISTE: la pasarela espera a que exista la empresa.
 * Mientras tanto el botón lo dice tal cual y no simula un cobro. Activar
 * Premium hoy es `fijar_plan_club()` desde el servidor.
 */
export default function ClubPremiumScreen({ navigation, route }) {
  const { clubId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [club, setClub] = useState(null);
  const [integrantes, setIntegrantes] = useState(0);
  const [estado, setEstado] = useState(null);
  const [marcando, setMarcando] = useState(null);
  const [banner, setBanner] = useState(null);
  // Sin el club no se sabe si es Premium: antes un fallo de red dejaba
  // `club` en null y la pantalla ofrecía contratar Premium a un club que ya
  // lo tenía, con «0 integrantes» en el precio (auditoría 2026-12-20).
  const [errorCarga, setErrorCarga] = useState(null);

  const load = useCallback(async () => {
    try {
      const [{ data: c, error: errClub }, { data: miembros, error: errMiembros }, { data: e, error: errEstado }] =
        await Promise.all([getClubById(clubId), listMembers(clubId), getEstadoPremium(clubId)]);
      // 42501 = no soy integrante: es normal (quien mira el plan de otro
      // club) y no impide mostrar la página; lo demás sí es un fallo.
      const falloEstado = errEstado && errEstado.code !== '42501' ? errEstado : null;
      const fallo = (!c && (errClub || { message: 'No encontrado' })) || errMiembros || falloEstado || null;
      setErrorCarga(fallo);
      if (c) setClub(c);
      // Se reparte entre TODOS, pausados incluidos: renovar los devuelve a
      // todos (213), así que son ellos los que pagan.
      if (!errMiembros) setIntegrantes((miembros || []).length);
      if (!falloEstado) setEstado(e);
    } catch (err) {
      console.error('[FutFinder] ClubPremium: no se pudo cargar', err);
      setErrorCarga(err || { message: 'Error' });
    } finally {
      setLoading(false);
    }
  }, [clubId]);

  // 213: el admin marca a quién mantener durante la gracia.
  const alternarMantener = async (p) => {
    setMarcando(p.userId);
    const { error } = await protegerIntegrante(clubId, p.userId, !p.protegido);
    setMarcando(null);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo cambiar', message: error.message });
      return;
    }
    load();
  };

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const tema = temaDeClub(club);
  const premium = esClubPremium(club);
  const enGracia = premiumEnGracia(club, estado);
  const porPersona = precioPorPersona(integrantes);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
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
            Premium
          </Text>
          {club?.nombre ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {club.nombre}
            </Text>
          ) : null}
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={tema.main} />
        </View>
      ) : errorCarga ? (
        <View style={styles.errorBox}>
          <EmptyStateCard
            title="No pudimos cargar el plan del club"
            subtitle="Revisa tu conexión e inténtalo de nuevo."
            actionLabel="Reintentar"
            onAction={() => {
              setLoading(true);
              load();
            }}
          />
        </View>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.scroll}>
            {banner ? <Banner {...banner} onClose={() => setBanner(null)} /> : null}

            {/* ── 213: vencido, en los 7 días de gracia ── */}
            {textoGracia(estado) ? (
              <View style={styles.gracia}>
                <View style={styles.graciaFila}>
                  <Hourglass color={C.amber} size={18} strokeWidth={2.2} />
                  <Text style={styles.graciaTexto}>{textoGracia(estado)}</Text>
                </View>
                {estado.soyAdmin && estado.planDePausa.length > 0 ? (
                  <View style={styles.planLista}>
                    {estado.planDePausa.map((p) => (
                      <View key={p.userId} style={styles.planFila}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.planNombre} numberOfLines={1}>
                            {p.username}
                          </Text>
                          <Text style={[styles.planAccion, p.accion === 'pausa' && { color: C.amber }]}>
                            {p.textoAccion} · {p.actividad} {p.actividad === 1 ? 'partido' : 'partidos'} en 60 días
                          </Text>
                        </View>
                        <Pressable
                          onPress={() => alternarMantener(p)}
                          disabled={marcando === p.userId}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: p.protegido }}
                          accessibilityLabel={`Mantener a ${p.username}`}
                          style={[
                            styles.mantener,
                            p.protegido && { backgroundColor: tema.main, borderColor: tema.main },
                          ]}
                        >
                          <Text style={[styles.mantenerTexto, p.protegido && { color: tema.ink }]}>
                            {p.protegido ? 'Se queda' : 'Mantener'}
                          </Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* ── 213: quienes ya están en pausa ── */}
            {estado?.enPausa?.length ? (
              <View style={styles.gracia}>
                <Text style={styles.graciaTexto}>
                  En pausa: {estado.enPausa.map((p) => p.username).join(', ')}. Vuelven apenas renueven Premium
                  o se libere un cupo.
                </Text>
              </View>
            ) : null}

            {/* ── Precio ── */}
            <View style={[styles.precioCard, { borderColor: tema.border }]}>
              <Crown color={tema.main} size={26} strokeWidth={2.2} />
              {premium ? (
                <>
                  <Text style={styles.precioTitulo}>{enGracia ? 'Tu Premium venció' : 'Tu club es Premium'}</Text>
                  <Text style={[styles.vigencia, { color: tema.main }]}>{textoVigencia(club)}</Text>
                </>
              ) : (
                <>
                  <Text style={styles.precio}>
                    {pesosCLP(PRECIO_PREMIUM_CLP)}
                    <Text style={styles.precioMes}> al mes</Text>
                  </Text>
                  <Text style={styles.porPersona}>
                    {integrantes > 1
                      ? `Entre los ${integrantes} integrantes, ${pesosCLP(porPersona)} cada uno`
                      : 'Por club, no por persona'}
                  </Text>
                </>
              )}
            </View>

            {/* ── Beneficios ── */}
            <Text style={styles.tituloSeccion}>{premium ? 'Lo que tiene tu club' : 'Lo que incluye'}</Text>
            <View style={styles.lista}>
              {beneficiosPremium().map((b, i) => (
                <View key={b.clave} style={[styles.beneficio, i > 0 && styles.divisor]}>
                  <View style={[styles.check, { backgroundColor: tema.soft }]}>
                    <Check color={tema.main} size={14} strokeWidth={3} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.beneficioTitulo}>{b.titulo}</Text>
                    <Text style={styles.beneficioDetalle}>{b.detalle}</Text>
                  </View>
                </View>
              ))}
            </View>

            <Text style={styles.nota}>
              Jugar no tiene límite en ningún plan: los partidos y desafíos son iguales con o sin Premium.
            </Text>

            {/* ── Si dejan de pagar ── */}
            <View style={styles.aviso}>
              <TriangleAlert color={C.amber} size={18} strokeWidth={2.2} />
              <Text style={styles.avisoTexto}>{advertenciaDejarDePagar()}</Text>
            </View>
          </ScrollView>

          {!premium || enGracia ? (
            <View style={styles.pie}>
              <View style={[styles.boton, { backgroundColor: tema.main, opacity: 0.45 }]} accessibilityState={{ disabled: true }}>
                <Text style={[styles.botonTexto, { color: tema.ink }]}>
                  {enGracia ? 'Renovar: disponible muy pronto' : 'Pago disponible muy pronto'}
                </Text>
              </View>
              <Text style={styles.pieNota}>Todavía no se puede {enGracia ? 'renovar' : 'contratar'} desde la app.</Text>
            </View>
          ) : null}
        </>
      )}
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
  errorBox: { flex: 1, justifyContent: 'center', paddingHorizontal: 16 },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 32 },
  precioCard: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  precio: { color: C.textPrimary, fontSize: 34, fontFamily: F.extraBold, letterSpacing: -0.5 },
  precioMes: { color: C.textSecondary, fontSize: 15, fontFamily: F.semiBold },
  porPersona: { color: C.textSecondary, fontSize: 14, textAlign: 'center' },
  precioTitulo: { color: C.textPrimary, fontSize: 20, fontFamily: F.extraBold },
  vigencia: { fontSize: 14, fontFamily: F.bold },
  tituloSeccion: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold, marginTop: 20, marginBottom: 10 },
  lista: { backgroundColor: C.surface, borderRadius: R.card, borderWidth: 1, borderColor: C.borderSoft },
  beneficio: { flexDirection: 'row', gap: 12, padding: 14 },
  divisor: { borderTopWidth: 1, borderTopColor: C.divider },
  check: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  beneficioTitulo: { color: C.textPrimary, fontSize: 14.5, fontFamily: F.bold },
  beneficioDetalle: { color: C.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
  nota: { color: C.textMuted, fontSize: 12.5, marginTop: 12, textAlign: 'center' },
  aviso: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
    padding: 14,
    borderRadius: R.card,
    backgroundColor: C.amberSoft,
    borderWidth: 1,
    borderColor: C.amberBorder,
  },
  avisoTexto: { flex: 1, color: C.textPrimary, fontSize: 13, lineHeight: 18 },
  pie: {
    borderTopWidth: 1,
    borderTopColor: C.divider,
    paddingHorizontal: S.screenPadding,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 6,
  },
  boton: { height: 50, borderRadius: R.ctaPrimary, alignItems: 'center', justifyContent: 'center' },
  botonTexto: { fontSize: 15, fontFamily: F.bold },
  pieNota: { color: C.textFaint, fontSize: 11.5, textAlign: 'center' },
  gracia: {
    marginTop: 8,
    padding: 14,
    gap: 10,
    borderRadius: R.card,
    backgroundColor: C.amberSoft,
    borderWidth: 1,
    borderColor: C.amberBorder,
  },
  graciaFila: { flexDirection: 'row', gap: 10 },
  graciaTexto: { flex: 1, color: C.textPrimary, fontSize: 13.5, lineHeight: 19 },
  planLista: { backgroundColor: C.surface, borderRadius: R.card, overflow: 'hidden' },
  planFila: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.divider,
  },
  planNombre: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  planAccion: { color: C.textSecondary, fontSize: 12, marginTop: 1 },
  mantener: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.border,
  },
  mantenerTexto: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.bold },
});
