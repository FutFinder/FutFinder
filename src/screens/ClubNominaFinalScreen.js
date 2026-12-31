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
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Crown, UserPlus, Wallet } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import FilaNomina from '../components/club/FilaNomina';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { getClubById } from '../services/clubs';
import { getNominaFinal, guardarNominaFinal } from '../services/nominaFinal';
import {
  ajustarCampo,
  excesoSobreElMarcador,
  integrantesPorSumar,
  opcionesDePagador,
  sumarIntegrante,
  alternarAsistencia,
  alternarMvp,
  alternarPago,
  pagoDeFila,
  validarNomina,
  validarCobro,
  resumenNomina,
  resumenCobro,
  pesos,
  montoDesdeTexto,
  textoMarcador,
  fechaPartido,
} from '../utils/nominaFinal';

/**
 * Nómina final de un partido del club (Premium, migración 209).
 *
 * A la derecha de cada nombre: asistió, MVP, y abajo goles, asistencias y
 * tarjetas con − y +. La completan administradores y capitanes; el resto
 * del club la ve. «Guardar» deja un borrador; «Cerrar nómina» la cuenta en
 * las estadísticas. Se puede seguir corrigiendo después de cerrarla.
 *
 * NO es la asistencia del resultado (`ClubResultScreen`): esa sí toca la
 * reputación. Ésta no.
 *
 * Cobro (migración 210): si alguien puso la plata de la cancha por todos,
 * se elige quién y cuánto le debe cada uno, y cada fila lleva «Debe» o
 * «Pagó». Los «Debe» se suman en «Cobros» a favor de quien pagó.
 */
export default function ClubNominaFinalScreen({ navigation, route }) {
  const { clubId, matchId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [club, setClub] = useState(null);
  const [nomina, setNomina] = useState(null);
  const [filas, setFilas] = useState([]);
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [banner, setBanner] = useState(null);
  const [cobro, setCobro] = useState({ pagadorId: null, monto: null });
  // Cambios sin guardar. Va también en ref porque `useFocusEffect` lo lee
  // al volver de otra pantalla: recargar ahí pisaba lo que se había marcado.
  const [sucio, setSucio] = useState(false);
  const sucioRef = useRef(false);
  const marcarSucio = useCallback((v) => {
    sucioRef.current = v;
    setSucio(v);
    // Al corregir, el aviso rojo anterior ya no dice la verdad.
    if (v) setBanner(null);
  }, []);
  // El estado tarda un render en deshabilitar los botones.
  const guardandoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  const load = useCallback(async () => {
    const [{ data: c }, { data, error: err }] = await Promise.all([
      getClubById(clubId),
      getNominaFinal(matchId, clubId),
    ]);
    setClub(c);
    setNomina(data);
    setFilas(data?.filas || []);
    setCobro(data?.cobro ? { pagadorId: data.cobro.pagadorId, monto: data.cobro.monto } : { pagadorId: null, monto: null });
    setError(err || null);
    setLoading(false);
    marcarSucio(false);
  }, [clubId, matchId, marcarSucio]);

  useFocusEffect(
    useCallback(() => {
      // Con cambios sin guardar no se recarga: se perderían.
      if (sucioRef.current) return;
      load();
    }, [load])
  );

  const tema = temaDeClub(club);
  const editable = Boolean(nomina?.premium && nomina.puedeEditar && nomina.jugado);

  const guardar = async (cerrar) => {
    const problema = validarNomina(filas, nomina?.golesAFavor) || validarCobro(cobro);
    if (problema) {
      setBanner({ type: 'error', title: 'Revisa la nómina', message: problema });
      return false;
    }
    if (guardandoRef.current) return false;
    guardandoRef.current = true;
    setGuardando(true);
    const { data, error: err } = await guardarNominaFinal(matchId, clubId, filas, { cerrar, cobro });
    guardandoRef.current = false;
    setGuardando(false);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo guardar', message: err.message });
      return false;
    }
    marcarSucio(false);
    const yaEstabaCerrada = Boolean(nomina?.cerrada);
    setNomina((n) => (n ? { ...n, cerrada: data.cerrada } : n));
    // Cerrarla es el final del flujo: se vuelve a la pantalla anterior.
    if (cerrar && !yaEstabaCerrada) {
      salirSinPreguntar();
      navigation.goBack();
      return true;
    }
    setBanner({
      type: 'success',
      title: yaEstabaCerrada ? 'Cambios guardados' : cerrar ? 'Nómina cerrada' : 'Nómina guardada',
      message: yaEstabaCerrada
        ? 'Las estadísticas y los cobros quedaron al día.'
        : cerrar
          ? 'Ya cuenta en las estadísticas del club.'
          : 'Queda como borrador hasta que la cierres.',
    });
    return true;
  };

  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: sucio && !guardando,
    confirmar,
    titulo: 'Tienes cambios sin guardar',
    mensaje: 'Si sales ahora, la nómina vuelve a la última guardada.',
    guardar: () => guardar(false),
  });

  // Cerrar la cuenta en las estadísticas y en los cobros del club: se
  // confirma, para que no se haga con un toque suelto.
  const pedirCierre = () => {
    if (nomina?.cerrada) {
      guardar(true);
      return;
    }
    const problema = validarNomina(filas, nomina?.golesAFavor) || validarCobro(cobro);
    if (problema) {
      setBanner({ type: 'error', title: 'Revisa la nómina', message: problema });
      return;
    }
    confirmar(
      '¿Cerrar la nómina?',
      'Pasa a contar en las estadísticas del club y en los cobros. Después igual se puede corregir.',
      () => guardar(true),
      { confirmar: 'Cerrar nómina', cancelar: 'Volver', tono: 'positivo' }
    );
  };

  const subtitulo = nomina?.premium
    ? [`vs ${nomina.rivalNombre}`, fechaPartido(nomina.hora)].filter(Boolean).join(' · ')
    : club?.nombre || '';
  const marcador = nomina?.premium ? textoMarcador(nomina.golesAFavor, nomina.golesEnContra) : null;

  const elegirPagador = (userId) => {
    marcarSucio(true);
    setCobro((c) => {
      if (!userId) return { pagadorId: null, monto: c.monto };
      // Al elegir a alguien por primera vez, se propone la cuota del partido.
      return { pagadorId: userId, monto: c.monto ?? nomina?.precioCuota ?? null };
    });
  };
  const textoCobro = resumenCobro(filas, cobro);
  // El marcador pudo confirmarse después de anotar los goles.
  const exceso = editable ? excesoSobreElMarcador(filas, nomina?.golesAFavor) : null;
  const porSumar = editable ? integrantesPorSumar(nomina.integrantes, filas) : [];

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
            Nómina final
          </Text>
          {subtitulo ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {subtitulo}
            </Text>
          ) : null}
        </View>
        {nomina?.cerrada ? (
          <View style={[styles.chip, { backgroundColor: tema.soft }]}>
            <Text style={[styles.chipTexto, { color: tema.main }]}>Cerrada</Text>
          </View>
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
      ) : error ? (
        <View style={styles.cuerpo}>
          <EmptyStateCard
            title="No se pudo cargar la nómina"
            subtitle={error.message || 'Revisa tu conexión y vuelve a intentarlo'}
            actionLabel="Reintentar"
            onAction={load}
          />
        </View>
      ) : !nomina?.premium ? (
        <View style={styles.cuerpo}>
          <View style={[styles.premiumCard, { borderColor: tema.border }]}>
            <Crown color={tema.main} size={22} strokeWidth={2.2} />
            <Text style={styles.premiumTitulo}>La nómina final es parte de Premium</Text>
            <Text style={styles.premiumTexto}>
              Con Premium marcan quién fue, los goles, las asistencias, las tarjetas y el MVP de cada
              partido. Lo que ya registraron sigue guardado y vuelve al activarlo.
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
            data={filas}
            keyExtractor={(f) => f.userId}
            contentContainerStyle={styles.lista}
            ListHeaderComponent={
              <View style={styles.cabecera}>
                {marcador ? <Text style={[styles.marcador, { color: tema.main }]}>{marcador}</Text> : null}
                {exceso ? <Text style={styles.exceso}>{exceso} Corrígelo para guardar.</Text> : null}
                <Text style={styles.ayuda}>
                  {editable
                    ? 'Marca quién asistió y súmale goles, asistencias y tarjetas. Toca la estrella para elegir al MVP.'
                    : nomina.jugado
                      ? 'Sólo administradores y capitanes pueden editar la nómina.'
                      : 'La nómina se completa cuando el partido ya se jugó.'}
                </Text>
                {editable || cobro.pagadorId ? (
                  <SeccionCobro
                    editable={editable}
                    cobro={cobro}
                    integrantes={opcionesDePagador(nomina)}
                    tema={tema}
                    onElegir={elegirPagador}
                    onMonto={(t) => {
                      marcarSucio(true);
                      setCobro((c) => ({ ...c, monto: montoDesdeTexto(t) }));
                    }}
                  />
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <EmptyStateCard
                title="No hay inscritos en este partido"
                subtitle={editable
                  ? 'Suma abajo a los integrantes que jugaron'
                  : 'La nómina se arma con los inscritos de tu club'}
                variant="solid"
              />
            }
            ListFooterComponent={porSumar.length > 0 ? (
              <View style={styles.cobro}>
                <View style={styles.cobroTituloFila}>
                  <UserPlus color={tema.main} size={16} strokeWidth={2.2} />
                  <Text style={styles.cobroTitulo}>¿Jugó alguien que no se inscribió?</Text>
                </View>
                <View style={styles.chips}>
                  {porSumar.map((i) => (
                    <Pressable
                      key={i.userId}
                      onPress={() => {
                        marcarSucio(true);
                        setFilas((f) => sumarIntegrante(f, i));
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Sumar a ${i.username} a la nómina`}
                      style={({ pressed }) => [styles.chipCobro, pressed && { opacity: 0.7 }]}
                    >
                      <Text style={styles.chipCobroTexto} numberOfLines={1}>+ {i.username}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            renderItem={({ item }) => (
              <FilaNomina
                fila={item}
                editable={editable}
                tema={tema}
                onAsistio={() => {
                  marcarSucio(true);
                  setFilas((f) => alternarAsistencia(f, item.userId));
                }}
                onMvp={() => {
                  marcarSucio(true);
                  setFilas((f) => alternarMvp(f, item.userId));
                }}
                onAjustar={(campo, delta) => {
                  marcarSucio(true);
                  setFilas((f) => ajustarCampo(f, item.userId, campo, delta));
                }}
                pago={pagoDeFila(item, cobro.pagadorId)}
                esPagador={Boolean(cobro.pagadorId) && item.userId === cobro.pagadorId}
                onPago={() => {
                  marcarSucio(true);
                  setFilas((f) => alternarPago(f, item.userId, cobro.pagadorId));
                }}
              />
            )}
          />

          {editable && filas.length > 0 ? (
            <View style={styles.pie}>
              <Text style={styles.resumen} numberOfLines={1}>
                {[resumenNomina(filas), textoCobro].filter(Boolean).join(' · ')}
              </Text>
              <View style={styles.botones}>
                {/* Cerrada, «Guardar» y «Guardar cambios» harían lo mismo:
                    el servidor no la reabre por guardar sin cerrar. */}
                {nomina.cerrada ? null : (
                  <Pressable
                    onPress={() => guardar(false)}
                    disabled={guardando}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.botonSecundario, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.botonSecundarioTexto}>Guardar</Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={pedirCierre}
                  disabled={guardando}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.botonPrimario,
                    { backgroundColor: tema.main },
                    (pressed || guardando) && { opacity: 0.7 },
                  ]}
                >
                  {guardando ? (
                    <ActivityIndicator color={tema.ink} />
                  ) : (
                    <Text style={[styles.botonPrimarioTexto, { color: tema.ink }]}>
                      {nomina.cerrada ? 'Guardar cambios' : 'Cerrar nómina'}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : null}
        </>
      )}
      {dialogo}
    </SafeAreaView>
  );
}

function SeccionCobro({ editable, cobro, integrantes, tema, onElegir, onMonto }) {
  const pagador = integrantes.find((i) => i.userId === cobro.pagadorId);
  if (!editable) {
    return (
      <View style={styles.cobro}>
        <View style={styles.cobroTituloFila}>
          <Wallet color={tema.main} size={16} strokeWidth={2.2} />
          <Text style={styles.cobroTitulo}>
            Pagó {pagador ? pagador.username : 'un integrante'}
            {cobro.monto ? ` · ${pesos(cobro.monto)} por persona` : ''}
          </Text>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.cobro}>
      <View style={styles.cobroTituloFila}>
        <Wallet color={tema.main} size={16} strokeWidth={2.2} />
        <Text style={styles.cobroTitulo}>¿Alguien realizó el pago de la cancha por todos?</Text>
      </View>
      <View style={styles.chips}>
        <Chip activo={!cobro.pagadorId} tema={tema} onPress={() => onElegir(null)} texto="Nadie" />
        {integrantes.map((i) => (
          <Chip
            key={i.userId}
            activo={cobro.pagadorId === i.userId}
            tema={tema}
            onPress={() => onElegir(i.userId)}
            texto={i.username}
          />
        ))}
      </View>
      {cobro.pagadorId ? (
        <View style={styles.montoFila}>
          <Text style={styles.montoEtiqueta}>Cada uno le debe</Text>
          <View style={styles.montoCaja}>
            <Text style={styles.montoSigno}>$</Text>
            <TextInput
              value={cobro.monto ? String(cobro.monto) : ''}
              onChangeText={onMonto}
              keyboardType="number-pad"
              placeholder="4000"
              placeholderTextColor={C.textPlaceholder}
              style={styles.montoInput}
              accessibilityLabel="Monto que le debe cada uno"
              maxLength={7}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Chip({ activo, texto, tema, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: activo }}
      style={[styles.chipCobro, activo && { backgroundColor: tema.main, borderColor: tema.main }]}
    >
      <Text style={[styles.chipCobroTexto, activo && { color: tema.ink }]} numberOfLines={1}>
        {texto}
      </Text>
    </Pressable>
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
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: R.pill },
  chipTexto: { fontSize: 12, fontFamily: F.semiBold },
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
  cabecera: { paddingBottom: 6, gap: 4 },
  marcador: { fontSize: 20, fontFamily: F.extraBold },
  exceso: { color: C.amber, fontSize: 13, lineHeight: 18, fontFamily: F.semiBold },
  ayuda: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  cobro: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 12,
    gap: 10,
    marginTop: 8,
  },
  cobroTituloFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cobroTitulo: { flex: 1, color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chipCobro: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.border,
    maxWidth: 160,
  },
  chipCobroTexto: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.semiBold },
  montoFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  montoEtiqueta: { color: C.textSecondary, fontSize: 13 },
  montoCaja: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.chip,
    paddingHorizontal: 10,
    minWidth: 120,
  },
  montoSigno: { color: C.textMuted, fontSize: 15, fontFamily: F.bold },
  montoInput: { flex: 1, color: C.textPrimary, fontSize: 15, fontFamily: F.bold, paddingVertical: 8 },
  pie: {
    borderTopWidth: 1,
    borderTopColor: C.divider,
    backgroundColor: C.bg,
    paddingHorizontal: S.screenPadding,
    paddingTop: 10,
    paddingBottom: 14,
    gap: 10,
  },
  resumen: { color: C.textSecondary, fontSize: 12.5, textAlign: 'center' },
  botones: { flexDirection: 'row', gap: 10 },
  botonSecundario: {
    flex: 1,
    height: 48,
    borderRadius: R.ctaSecondary,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonSecundarioTexto: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  botonPrimario: {
    flex: 1.4,
    height: 48,
    borderRadius: R.ctaPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonPrimarioTexto: { fontSize: 15, fontFamily: F.bold },
});
