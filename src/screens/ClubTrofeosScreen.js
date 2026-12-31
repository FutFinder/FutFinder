import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  TextInput,
  Image,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Crown, Flag, ImagePlus, Trash2, Trophy } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import ReportPlayerSheet from '../components/player/ReportPlayerSheet';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { getCurrentUser } from '../services/auth';
import { getClubById, listMembers } from '../services/clubs';
import { pickImage } from '../services/storage';
import { reportarContenido } from '../services/reports';
import { getClubTrofeos, agregarTrofeo, quitarTrofeo } from '../services/clubTrofeos';
import { esClubPremium } from '../utils/clubLimits';
import {
  validarTrofeo,
  anioDesdeTexto,
  TOPE_TROFEOS,
  LARGO_TITULO,
  LARGO_DESCRIPCION,
} from '../utils/trofeos';

const FORMULARIO_VACIO = { titulo: '', descripcion: '', anio: '' };

/**
 * Galería de Trofeos del club (Premium, migración 212): fotos de los
 * trofeos reales que ganó el club, con nombre, una línea y el año. La ve
 * cualquiera; agregan y quitan los administradores. Sin Premium se explica
 * y lo subido sigue guardado.
 */
export default function ClubTrofeosScreen({ navigation, route }) {
  const { clubId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [club, setClub] = useState(null);
  const [soyAdmin, setSoyAdmin] = useState(false);
  const [trofeos, setTrofeos] = useState([]);
  const [miId, setMiId] = useState(null);
  const [aReportar, setAReportar] = useState(null);
  const [error, setError] = useState(null);
  const [banner, setBanner] = useState(null);
  const [foto, setFoto] = useState(null);
  const [form, setForm] = useState(FORMULARIO_VACIO);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();
  // Con una foto elegida hay un trofeo a medio cargar: salir con el atrás del
  // sistema lo perdía sin aviso.
  useConfirmarSalida({
    navigation,
    sucio: Boolean(foto) && !guardando,
    confirmar,
    titulo: '¿Descartar el trofeo?',
    mensaje: 'Si sales ahora, se pierden la foto y los datos que escribiste.',
  });

  const load = useCallback(async () => {
    const [user, { data: c }, { data: miembros }, { data, error: err }] = await Promise.all([
      getCurrentUser(),
      getClubById(clubId),
      listMembers(clubId),
      getClubTrofeos(clubId),
    ]);
    // Un fallo al leer el club no borra el que ya estaba.
    if (c) setClub(c);
    setMiId(user?.id || null);
    setSoyAdmin(Boolean(user?.id && (miembros || []).some((m) => m.user_id === user.id && m.rol === 'admin')));
    setTrofeos(data || []);
    setError(err || null);
    setLoading(false);
  }, [clubId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const tema = temaDeClub(club);
  const premium = esClubPremium(club);
  const puedeAgregar = premium && soyAdmin && trofeos.length < TOPE_TROFEOS;

  const elegirFoto = async () => {
    const r = await pickImage({ aspect: [4, 5], quality: 0.7 });
    if (!r.ok) {
      if (r.reason && r.reason !== 'Cancelado') setBanner({ type: 'error', title: 'No se pudo abrir la foto', message: r.reason });
      return;
    }
    setFoto(r.asset);
    setForm(FORMULARIO_VACIO);
  };

  const guardar = async () => {
    const problema = validarTrofeo(form);
    if (problema) {
      setBanner({ type: 'error', title: 'Revisa el trofeo', message: problema });
      return;
    }
    // El estado tarda un render en deshabilitar: dos toques subían dos.
    if (guardandoRef.current) return;
    guardandoRef.current = true;
    setGuardando(true);
    const { error: err } = await agregarTrofeo(clubId, foto, form);
    guardandoRef.current = false;
    setGuardando(false);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo agregar', message: err.message });
      return;
    }
    setFoto(null);
    setForm(FORMULARIO_VACIO);
    setBanner({ type: 'success', title: 'Trofeo agregado', message: 'Ya está en la galería del club.' });
    load();
  };

  const quitar = (t) => {
    confirmar(`¿Quitar «${t.titulo}»?`, 'Se borra la foto de la galería de trofeos.', async () => {
      const { error: err } = await quitarTrofeo(t);
      if (err) {
        setBanner({ type: 'error', title: 'No se pudo quitar', message: err.message });
        return;
      }
      load();
    });
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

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
            Galería de Trofeos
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
      ) : !club ? (
        // Sin el club no se sabe si es Premium: se ofrece reintentar, no se
        // le dice «hazte Premium» a quien ya lo es.
        <View style={styles.cuerpo}>
          <EmptyStateCard
            title="No pudimos cargar el club"
            subtitle="Revisa tu conexión y vuelve a intentarlo"
            actionLabel="Reintentar"
            onAction={() => {
              setLoading(true);
              load();
            }}
          />
        </View>
      ) : !premium ? (
        <View style={styles.cuerpo}>
          <View style={[styles.premiumCard, { borderColor: tema.border }]}>
            <Crown color={tema.main} size={22} strokeWidth={2.2} />
            <Text style={styles.premiumTitulo}>La Galería de Trofeos es parte de Premium</Text>
            <Text style={styles.premiumTexto}>
              Con Premium, los administradores suben las fotos de los trofeos que ganó el club y quedan
              a la vista de todos. Lo que ya subieron sigue guardado y vuelve al activarlo.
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
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={tema.main} colors={[tema.main]} />
          }
        >
          {/* ── Agregar (sólo admins) ── */}
          {puedeAgregar && !foto ? (
            <Pressable
              onPress={elegirFoto}
              accessibilityRole="button"
              style={({ pressed }) => [styles.agregar, { borderColor: tema.border }, pressed && { opacity: 0.7 }]}
            >
              <ImagePlus color={tema.main} size={20} strokeWidth={2.2} />
              <Text style={[styles.agregarTexto, { color: tema.main }]}>Agregar trofeo</Text>
            </Pressable>
          ) : null}

          {foto ? (
            <View style={styles.formulario}>
              <Image source={{ uri: foto.uri }} style={styles.formFoto} resizeMode="cover" />
              <View style={{ flex: 1, gap: 8 }}>
                <TextInput
                  value={form.titulo}
                  onChangeText={(t) => setForm((f) => ({ ...f, titulo: t }))}
                  placeholder="Nombre (ej.: Copa Ñuñoa)"
                  placeholderTextColor={C.textPlaceholder}
                  maxLength={LARGO_TITULO}
                  style={styles.input}
                  accessibilityLabel="Nombre del trofeo"
                />
                <TextInput
                  value={form.descripcion}
                  onChangeText={(t) => setForm((f) => ({ ...f, descripcion: t }))}
                  placeholder="Una línea (opcional)"
                  placeholderTextColor={C.textPlaceholder}
                  maxLength={LARGO_DESCRIPCION}
                  style={styles.input}
                  accessibilityLabel="Descripción del trofeo"
                />
                <TextInput
                  value={form.anio}
                  onChangeText={(t) => setForm((f) => ({ ...f, anio: anioDesdeTexto(t) }))}
                  placeholder="Año (opcional)"
                  placeholderTextColor={C.textPlaceholder}
                  keyboardType="number-pad"
                  maxLength={4}
                  style={styles.input}
                  accessibilityLabel="Año del trofeo"
                />
                <View style={styles.formBotones}>
                  <Pressable
                    onPress={() => setFoto(null)}
                    disabled={guardando}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.botonSecundario, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.botonSecundarioTexto}>Cancelar</Text>
                  </Pressable>
                  <Pressable
                    onPress={guardar}
                    disabled={guardando}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.botonPrimario,
                      { backgroundColor: tema.main },
                      (pressed || guardando) && { opacity: 0.7 },
                    ]}
                  >
                    {guardando ? (
                      <ActivityIndicator color={tema.ink} size="small" />
                    ) : (
                      <Text style={[styles.botonPrimarioTexto, { color: tema.ink }]}>Guardar</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}

          {/* ── Vitrina ── */}
          {error ? (
            <EmptyStateCard
              sinMargen
              title="No se pudieron cargar los trofeos"
              subtitle="Revisa tu conexión y vuelve a intentarlo"
              actionLabel="Reintentar"
              onAction={load}
            />
          ) : trofeos.length === 0 ? (
            <EmptyStateCard
              sinMargen
              icon={<Trophy color={C.textSecondary} size={18} strokeWidth={2} />}
              title="Todavía no hay trofeos"
              subtitle={soyAdmin ? 'Sube la foto del primero que ganaron' : 'Cuando el club gane uno, va a aparecer acá'}
              variant="solid"
            />
          ) : (
            <View style={styles.grilla}>
              {trofeos.map((t) => (
                <View key={t.id} style={styles.trofeo}>
                  {t.fotoUrl ? (
                    <Image source={{ uri: t.fotoUrl }} style={styles.trofeoFoto} resizeMode="cover" />
                  ) : (
                    <View style={[styles.trofeoFoto, styles.sinFoto]}>
                      <Trophy color={C.textFaint} size={28} />
                    </View>
                  )}
                  <View style={styles.trofeoTexto}>
                    <Text style={styles.trofeoTitulo} numberOfLines={2}>
                      🏆 {t.titulo}
                    </Text>
                    {t.anio ? <Text style={[styles.trofeoAnio, { color: tema.main }]}>{t.anio}</Text> : null}
                    {t.descripcion ? (
                      <Text style={styles.trofeoDescripcion} numberOfLines={2}>
                        {t.descripcion}
                      </Text>
                    ) : null}
                  </View>
                  {soyAdmin ? (
                    <Pressable
                      onPress={() => quitar(t)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Quitar ${t.titulo}`}
                      style={styles.quitar}
                    >
                      <Trash2 color={C.textPrimary} size={14} />
                    </Pressable>
                  ) : miId && t.subidoPor !== miId ? (
                    <Pressable
                      onPress={() => setAReportar(t)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Reportar ${t.titulo}`}
                      style={styles.quitar}
                    >
                      <Flag color={C.textPrimary} size={14} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}
      <ReportPlayerSheet
        visible={aReportar !== null}
        titulo="Reportar trofeo"
        etiqueta="Trofeo"
        queSeReporta="este trofeo del club"
        onClose={() => setAReportar(null)}
        onSubmit={async ({ motivo, descripcion }) => {
          const { error: err } = await reportarContenido({ tipo: 'trofeo', id: aReportar?.id, motivo, descripcion });
          if (!err) setAReportar(null);
          setBanner(
            err
              ? { type: 'error', title: 'No se pudo enviar el reporte', message: err.message }
              : { type: 'success', title: 'Reporte enviado', message: 'Lo revisaremos. No le avisamos a quien lo subió quién lo envió.' }
          );
          return { error: err };
        }}
      />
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
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 40, gap: 12 },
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
  agregar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: R.card,
    paddingVertical: 14,
  },
  agregarTexto: { fontSize: 14.5, fontFamily: F.bold },
  formulario: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 12,
  },
  formFoto: { width: 96, height: 120, borderRadius: R.chip, backgroundColor: C.chip },
  input: {
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.chip,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: C.textPrimary,
    fontSize: 14,
  },
  formBotones: { flexDirection: 'row', gap: 8, marginTop: 2 },
  botonSecundario: {
    flex: 1,
    height: 40,
    borderRadius: R.ctaSecondary,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonSecundarioTexto: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.bold },
  botonPrimario: { flex: 1, height: 40, borderRadius: R.ctaPrimary, alignItems: 'center', justifyContent: 'center' },
  botonPrimarioTexto: { fontSize: 13.5, fontFamily: F.bold },
  grilla: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  trofeo: {
    flexBasis: '47%',
    flexGrow: 1,
    maxWidth: 360,
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    overflow: 'hidden',
  },
  trofeoFoto: { width: '100%', aspectRatio: 4 / 5, backgroundColor: C.chip },
  sinFoto: { alignItems: 'center', justifyContent: 'center' },
  trofeoTexto: { padding: 10, gap: 2 },
  trofeoTitulo: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  trofeoAnio: { fontSize: 12.5, fontFamily: F.bold },
  trofeoDescripcion: { color: C.textSecondary, fontSize: 12.5 },
  quitar: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.scrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
