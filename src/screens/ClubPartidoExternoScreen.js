import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
  TextInput,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, ChevronLeft, ChevronRight, Crown, Info, Minus, Plus, Trash2 } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import FilaNomina from '../components/club/FilaNomina';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { getClubById } from '../services/clubs';
import {
  getPartidoExterno,
  guardarPartidoExterno,
  borrarPartidoExterno,
} from '../services/partidosExternos';
import { ajustarCampo, alternarAsistencia, alternarMvp } from '../utils/nominaFinal';
import {
  LIMITES_EXTERNO,
  ajustarMarcador,
  etiquetaFecha,
  moverDia,
  puedeMoverDia,
  sumasDeNomina,
  textoCupoSemanal,
  validarPartidoExterno,
} from '../utils/partidosExternos';

/**
 * Registrar (o ver y editar) un partido jugado FUERA de FutFinder
 * (Premium, migración 218): contra quién, cuándo, cómo quedó y la
 * estadística de cada jugador del club.
 *
 * Suma a las estadísticas del club, siempre aparte («Fuera de la app»), y
 * nunca al registro público de ganados, empatados y perdidos ni al
 * TrueScore. Sólo administradores y capitanes lo guardan; cualquier
 * integrante lo ve, con quién lo cargó.
 */
export default function ClubPartidoExternoScreen({ navigation, route }) {
  const { clubId, partidoId = null } = route.params || {};
  const insets = useSafeAreaInsets();
  const { confirmar, dialogo } = useConfirmacion();

  const [loading, setLoading] = useState(true);
  const [club, setClub] = useState(null);
  const [form, setForm] = useState(null);
  const [datos, setDatos] = useState(null);
  const [filas, setFilas] = useState([]);
  const [error, setError] = useState(null);
  const [banner, setBanner] = useState(null);
  const [guardando, setGuardando] = useState(false);
  // Cambios sin guardar. En ref también porque `useFocusEffect` lo lee al
  // volver de otra pantalla: recargar ahí pisaba lo que se había escrito.
  const [sucio, setSucio] = useState(false);
  const sucioRef = useRef(false);
  const marcarSucio = useCallback((v) => {
    sucioRef.current = v;
    setSucio(v);
    // Al corregir, el aviso rojo anterior ya no dice la verdad.
    if (v) setBanner(null);
  }, []);
  const guardandoRef = useRef(false);

  const load = useCallback(async () => {
    const [{ data: c }, { data, error: err }] = await Promise.all([
      getClubById(clubId),
      getPartidoExterno(clubId, partidoId),
    ]);
    setClub(c);
    setError(err || null);
    if (data) {
      setForm(data);
      setDatos(data.datos || null);
      setFilas(data.filas || []);
    }
    setLoading(false);
    marcarSucio(false);
  }, [clubId, partidoId, marcarSucio]);

  useFocusEffect(
    useCallback(() => {
      // Con cambios sin guardar no se recarga: se perderían.
      if (sucioRef.current) return;
      load();
    }, [load])
  );

  const tema = temaDeClub(club);
  const editable = !!form?.puedeEditar;
  const esNuevo = !partidoId;
  const sinCupo = esNuevo && form && form.creadosSemana >= form.topeSemanal;
  const sumas = sumasDeNomina(filas);

  const set = (patch) => {
    marcarSucio(true);
    setDatos((d) => ({ ...d, ...patch }));
  };
  const editarFilas = (fn) => {
    marcarSucio(true);
    setFilas(fn);
  };

  const guardar = async () => {
    const problema = validarPartidoExterno(datos, filas, {
      hoy: form.hoy, diasAtras: form.diasAtras, fechaGuardada: form.partidoId ? form.datos.jugadoEl : null,
    });
    if (problema) {
      setBanner({ type: 'error', title: 'Revisa el partido', message: problema });
      return false;
    }
    // El estado tarda un render en deshabilitar: dos toques registraban dos.
    if (guardandoRef.current) return false;
    guardandoRef.current = true;
    setGuardando(true);
    const { error: err } = await guardarPartidoExterno(clubId, partidoId, datos, filas);
    guardandoRef.current = false;
    setGuardando(false);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo guardar', message: err.message || '' });
      return false;
    }
    salirSinPreguntar();
    navigation.goBack();
    return true;
  };

  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: sucio && editable && !guardando,
    confirmar,
    titulo: 'Tienes cambios sin guardar',
    mensaje: esNuevo
      ? 'Si sales ahora, el partido no se registra y se pierde lo que anotaste.'
      : 'Si sales ahora, el partido queda como estaba.',
  });

  const borrar = () =>
    confirmar(
      '¿Borrar este partido?',
      'Se quitan sus goles, asistencias y tarjetas de las estadísticas del club. No se puede deshacer.',
      async () => {
        const { error: err } = await borrarPartidoExterno(partidoId);
        if (err) {
          setBanner({ type: 'error', title: 'No se pudo borrar', message: err.message || '' });
          return;
        }
        salirSinPreguntar();
        navigation.goBack();
      },
      { confirmar: 'Borrar partido' }
    );

  const titulo = esNuevo ? 'Registrar partido' : editable ? 'Editar partido' : 'Partido';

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
            {titulo}
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {['Fuera de la app', club?.nombre].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {!esNuevo && editable ? (
          <Pressable
            onPress={borrar}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Borrar este partido"
            style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
          >
            <Trash2 color={C.red} size={18} strokeWidth={2.2} />
          </Pressable>
        ) : null}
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
      ) : error || !form ? (
        <View style={styles.cuerpo}>
          <EmptyStateCard
            title="No se pudo cargar el partido"
            subtitle={error?.message || 'Revisa tu conexión y vuelve a intentarlo'}
            actionLabel="Reintentar"
            onAction={load}
          />
        </View>
      ) : !form.premium ? (
        <View style={styles.cuerpo}>
          <View style={[styles.premiumCard, { borderColor: tema.border }]}>
            <Crown color={tema.main} size={22} strokeWidth={2.2} />
            <Text style={styles.premiumTitulo}>Registrar partidos es parte de Premium</Text>
            <Text style={styles.premiumTexto}>
              Con Premium pueden anotar los partidos que juegan fuera de FutFinder, con los goles,
              asistencias y tarjetas de cada uno, y suman a las estadísticas del club.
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
        <>
          <FlatList
            data={editable ? filas : filas.filter((f) => f.asistio)}
            keyExtractor={(f) => f.userId}
            contentContainerStyle={[styles.lista, !editable && { paddingBottom: 24 + insets.bottom }]}
            keyboardShouldPersistTaps="handled"
            ListHeaderComponent={
              <Cabecera
                datos={datos}
                form={form}
                editable={editable}
                esNuevo={esNuevo}
                sinCupo={sinCupo}
                sumas={sumas}
                tema={tema}
                set={set}
                onMarcador={(campo, delta) => {
                  marcarSucio(true);
                  setDatos((d) => ajustarMarcador(d, campo, delta));
                }}
              />
            }
            renderItem={({ item }) => (
              <FilaNomina
                fila={item}
                editable={editable}
                tema={tema}
                textoSi="Jugó"
                textoNo="No jugó"
                onAsistio={() => editarFilas((f) => alternarAsistencia(f, item.userId))}
                onMvp={() => editarFilas((f) => alternarMvp(f, item.userId))}
                onAjustar={(campo, delta) => editarFilas((f) => ajustarCampo(f, item.userId, campo, delta))}
              />
            )}
          />

          {editable ? (
            <View style={[styles.pie, { paddingBottom: 14 + insets.bottom }]}>
              <Text style={styles.resumen} numberOfLines={1}>
                {sumas.jugaron === 1 ? '1 jugó' : `${sumas.jugaron} jugaron`} · {sumas.goles} de{' '}
                {datos.golesAFavor} {datos.golesAFavor === 1 ? 'gol asignado' : 'goles asignados'}
              </Text>
              <Pressable
                onPress={guardar}
                disabled={guardando || sinCupo}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.botonPrimario,
                  { backgroundColor: tema.main },
                  (pressed || guardando || sinCupo) && { opacity: 0.6 },
                ]}
              >
                {guardando ? (
                  <ActivityIndicator color={tema.ink} />
                ) : (
                  <Text style={[styles.botonPrimarioTexto, { color: tema.ink }]}>
                    {esNuevo ? 'Registrar partido' : 'Guardar cambios'}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}
        </>
      )}
      {dialogo}
    </SafeAreaView>
  );
}

function Cabecera({ datos, form, editable, esNuevo, sinCupo, sumas, tema, set, onMarcador }) {
  const hoy = form.hoy;
  const puedeAtras = editable && puedeMoverDia(datos.jugadoEl, -1, hoy, form.diasAtras);
  const puedeAdelante = editable && puedeMoverDia(datos.jugadoEl, 1, hoy, form.diasAtras);

  return (
    <View style={styles.cabecera}>
      <View style={[styles.aviso, { borderColor: tema.border, backgroundColor: tema.soft }]}>
        <Info color={tema.main} size={16} strokeWidth={2.2} />
        <Text style={styles.avisoTexto}>
          Suma a las estadísticas del club como «Fuera de la app». No cuenta en ganados, empatados y
          perdidos ni en el TrueScore.
        </Text>
      </View>

      {esNuevo && editable ? (
        <Text style={[styles.cupo, sinCupo && { color: C.amber }]}>
          {textoCupoSemanal(form.creadosSemana, form.topeSemanal)}
        </Text>
      ) : null}

      {/* ── Rival ── */}
      <Text style={styles.etiqueta}>Rival</Text>
      {editable ? (
        <TextInput
          value={datos.rivalNombre}
          onChangeText={(t) => set({ rivalNombre: t.slice(0, LIMITES_EXTERNO.rivalMax) })}
          placeholder="Contra quién jugaron"
          placeholderTextColor={C.textFaint}
          style={styles.input}
          accessibilityLabel="Rival"
          maxLength={LIMITES_EXTERNO.rivalMax}
        />
      ) : (
        <Text style={styles.valorLectura}>{datos.rivalNombre}</Text>
      )}

      {/* ── Fecha ── */}
      <Text style={styles.etiqueta}>Fecha</Text>
      <View style={styles.fecha}>
        {editable ? (
          <Pressable
            onPress={() => set({ jugadoEl: moverDia(datos.jugadoEl, -1) })}
            disabled={!puedeAtras}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Un día antes"
            style={[styles.flecha, !puedeAtras && styles.apagado]}
          >
            <ChevronLeft color={C.textPrimary} size={18} strokeWidth={2.4} />
          </Pressable>
        ) : null}
        <Text style={styles.fechaTexto}>{etiquetaFecha(datos.jugadoEl, hoy)}</Text>
        {editable ? (
          <Pressable
            onPress={() => set({ jugadoEl: moverDia(datos.jugadoEl, 1) })}
            disabled={!puedeAdelante}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Un día después"
            style={[styles.flecha, !puedeAdelante && styles.apagado]}
          >
            <ChevronRight color={C.textPrimary} size={18} strokeWidth={2.4} />
          </Pressable>
        ) : null}
      </View>
      {editable ? (
        <View style={styles.atajos}>
          {[
            ['Hoy', hoy],
            ['Ayer', moverDia(hoy, -1)],
            ['Hace una semana', moverDia(hoy, -7)],
          ].map(([label, iso]) => {
            const activo = datos.jugadoEl === iso;
            return (
              <Pressable
                key={label}
                onPress={() => set({ jugadoEl: iso })}
                accessibilityRole="button"
                accessibilityState={{ selected: activo }}
                style={[styles.atajo, activo && { backgroundColor: tema.soft, borderColor: tema.border }]}
              >
                <Text style={[styles.atajoTexto, activo && { color: tema.main }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* ── Marcador ── */}
      <Text style={styles.etiqueta}>Resultado</Text>
      <View style={styles.marcador}>
        <Lado titulo="Nosotros" valor={datos.golesAFavor} campo="golesAFavor" editable={editable} tema={tema} onMarcador={onMarcador} />
        <Text style={styles.guion}>–</Text>
        <Lado titulo="Ellos" valor={datos.golesEnContra} campo="golesEnContra" editable={editable} tema={tema} onMarcador={onMarcador} />
      </View>

      {/* ── Lugar ── */}
      {editable || datos.lugar ? <Text style={styles.etiqueta}>Lugar (opcional)</Text> : null}
      {editable ? (
        <TextInput
          value={datos.lugar}
          onChangeText={(t) => set({ lugar: t.slice(0, LIMITES_EXTERNO.lugarMax) })}
          placeholder="Cancha o recinto"
          placeholderTextColor={C.textFaint}
          style={styles.input}
          accessibilityLabel="Lugar"
          maxLength={LIMITES_EXTERNO.lugarMax}
        />
      ) : datos.lugar ? (
        <Text style={styles.valorLectura}>{datos.lugar}</Text>
      ) : null}

      {form.creadoPor ? (
        <Text style={styles.autoria}>
          Lo registró @{form.creadoPor}
          {form.editadoPor && form.editadoPor !== form.creadoPor ? ` · lo editó @${form.editadoPor}` : ''}
        </Text>
      ) : null}

      <Text style={[styles.etiqueta, styles.tituloNomina]}>
        {editable ? 'Quién jugó' : `Jugaron ${sumas.jugaron}`}
      </Text>
      {editable ? (
        <Text style={styles.ayuda}>
          Marca a quienes jugaron y súmales goles, asistencias y tarjetas. Toca la estrella para elegir
          al MVP. Los goles de los jugadores no pueden pasar del resultado.
        </Text>
      ) : null}
    </View>
  );
}

function Lado({ titulo, valor, campo, editable, tema, onMarcador }) {
  return (
    <View style={styles.lado}>
      <Text style={styles.ladoTitulo}>{titulo}</Text>
      <View style={styles.ladoFila}>
        {editable ? (
          <Pressable
            onPress={() => onMarcador(campo, -1)}
            disabled={valor === 0}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Restar un gol a ${titulo.toLowerCase()}`}
            style={[styles.paso, valor === 0 && styles.apagado]}
          >
            <Minus color={C.textPrimary} size={16} strokeWidth={2.4} />
          </Pressable>
        ) : null}
        <Text style={[styles.goles, campo === 'golesAFavor' && { color: tema.main }]}>{valor}</Text>
        {editable ? (
          <Pressable
            onPress={() => onMarcador(campo, 1)}
            disabled={valor >= LIMITES_EXTERNO.golesMax}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Sumar un gol a ${titulo.toLowerCase()}`}
            style={[styles.paso, valor >= LIMITES_EXTERNO.golesMax && styles.apagado]}
          >
            <Plus color={C.textPrimary} size={16} strokeWidth={2.4} />
          </Pressable>
        ) : null}
      </View>
    </View>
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
  lista: { paddingHorizontal: S.screenPadding, paddingBottom: 24, gap: 8 },
  cabecera: { paddingBottom: 4 },
  aviso: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    borderWidth: 1,
    borderRadius: R.card,
    padding: 12,
  },
  avisoTexto: { flex: 1, color: C.textSecondary, fontSize: 12.5, lineHeight: 17 },
  cupo: { color: C.textMuted, fontSize: 12, fontFamily: F.semiBold, marginTop: 8 },
  etiqueta: { color: C.textMuted, fontSize: 12, fontFamily: F.semiBold, marginTop: 16, marginBottom: 6 },
  input: {
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.chip,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: C.textPrimary,
    fontSize: 15,
    fontFamily: F.semiBold,
  },
  valorLectura: { color: C.textPrimary, fontSize: 16, fontFamily: F.bold },
  fecha: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderRadius: R.card,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  flecha: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.chipStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fechaTexto: { flex: 1, textAlign: 'center', color: C.textPrimary, fontSize: 16, fontFamily: F.bold },
  apagado: { opacity: 0.3 },
  atajos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  atajo: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.border,
  },
  atajoTexto: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.semiBold },
  marcador: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderRadius: R.card,
    paddingVertical: 12,
  },
  lado: { flex: 1, alignItems: 'center', gap: 6 },
  ladoTitulo: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold, textTransform: 'uppercase' },
  ladoFila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  goles: { minWidth: 34, textAlign: 'center', color: C.textPrimary, fontSize: 32, fontFamily: F.extraBold },
  guion: { color: C.textFaint, fontSize: 24, fontFamily: F.bold },
  paso: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.chipStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoria: { color: C.textFaint, fontSize: 12, marginTop: 12 },
  tituloNomina: { fontSize: 14, color: C.textPrimary, fontFamily: F.bold, marginTop: 20 },
  ayuda: { color: C.textSecondary, fontSize: 12.5, lineHeight: 17, marginBottom: 6 },
  pie: {
    borderTopWidth: 1,
    borderTopColor: C.divider,
    backgroundColor: C.bg,
    paddingHorizontal: S.screenPadding,
    paddingTop: 10,
    gap: 10,
  },
  resumen: { color: C.textSecondary, fontSize: 12.5, textAlign: 'center' },
  botonPrimario: {
    height: 50,
    borderRadius: R.ctaPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonPrimarioTexto: { fontSize: 15.5, fontFamily: F.bold },
});
