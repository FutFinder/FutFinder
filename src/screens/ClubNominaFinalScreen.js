import React, { useCallback, useState } from 'react';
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
import { ArrowLeft, Check, Crown, Minus, Plus, Star, Wallet } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import Banner from '../components/Banner';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { getClubById } from '../services/clubs';
import { getNominaFinal, guardarNominaFinal } from '../services/nominaFinal';
import {
  ajustarCampo,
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
  TOPES_NOMINA,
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
  }, [clubId, matchId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const tema = temaDeClub(club);
  const editable = Boolean(nomina?.premium && nomina.puedeEditar && nomina.jugado);

  const guardar = async (cerrar) => {
    const problema = validarNomina(filas) || validarCobro(cobro);
    if (problema) {
      setBanner({ type: 'error', title: 'Revisa la nómina', message: problema });
      return;
    }
    setGuardando(true);
    const { data, error: err } = await guardarNominaFinal(matchId, clubId, filas, { cerrar, cobro });
    setGuardando(false);
    if (err) {
      setBanner({ type: 'error', title: 'No se pudo guardar', message: err.message });
      return;
    }
    const yaEstabaCerrada = Boolean(nomina?.cerrada);
    setNomina((n) => (n ? { ...n, cerrada: data.cerrada } : n));
    setBanner({
      type: 'success',
      title: yaEstabaCerrada ? 'Cambios guardados' : cerrar ? 'Nómina cerrada' : 'Nómina guardada',
      message: yaEstabaCerrada
        ? 'Las estadísticas y los cobros quedaron al día.'
        : cerrar
          ? 'Ya cuenta en las estadísticas del club.'
          : 'Queda como borrador hasta que la cierres.',
    });
  };

  const subtitulo = nomina?.premium
    ? [`vs ${nomina.rivalNombre}`, fechaPartido(nomina.hora)].filter(Boolean).join(' · ')
    : club?.nombre || '';
  const marcador = nomina?.premium ? textoMarcador(nomina.golesAFavor, nomina.golesEnContra) : null;

  const elegirPagador = (userId) => {
    setCobro((c) => {
      if (!userId) return { pagadorId: null, monto: c.monto };
      // Al elegir a alguien por primera vez, se propone la cuota del partido.
      return { pagadorId: userId, monto: c.monto ?? nomina?.precioCuota ?? null };
    });
  };
  const textoCobro = resumenCobro(filas, cobro);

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
                    integrantes={nomina.integrantes}
                    tema={tema}
                    onElegir={elegirPagador}
                    onMonto={(t) => setCobro((c) => ({ ...c, monto: montoDesdeTexto(t) }))}
                  />
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <EmptyStateCard
                title="No hay inscritos en este partido"
                subtitle="La nómina se arma con los inscritos de tu club"
                variant="solid"
              />
            }
            renderItem={({ item }) => (
              <FilaJugador
                fila={item}
                editable={editable}
                tema={tema}
                onAsistio={() => setFilas((f) => alternarAsistencia(f, item.userId))}
                onMvp={() => setFilas((f) => alternarMvp(f, item.userId))}
                onAjustar={(campo, delta) => setFilas((f) => ajustarCampo(f, item.userId, campo, delta))}
                pago={pagoDeFila(item, cobro.pagadorId)}
                esPagador={Boolean(cobro.pagadorId) && item.userId === cobro.pagadorId}
                onPago={() => setFilas((f) => alternarPago(f, item.userId, cobro.pagadorId))}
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
                  onPress={() => guardar(true)}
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

function FilaJugador({ fila, editable, tema, onAsistio, onMvp, onAjustar, pago, esPagador, onPago }) {
  const apagado = !fila.asistio;
  return (
    <View style={[styles.fila, apagado && styles.filaApagada]}>
      <View style={styles.filaArriba}>
        <Text style={[styles.nombre, apagado && { color: C.textMuted }]} numberOfLines={1}>
          {fila.username}
        </Text>
        {esPagador ? (
          <View style={[styles.pago, { backgroundColor: tema.soft }]}>
            <Text style={[styles.pagoTexto, { color: tema.main }]}>Pagó por todos</Text>
          </View>
        ) : pago ? (
          <Pressable
            onPress={editable ? onPago : undefined}
            disabled={!editable}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={pago === 'pagado' ? `${fila.username} pagó` : `${fila.username} debe`}
            style={[
              styles.pago,
              pago === 'pagado'
                ? { backgroundColor: tema.soft }
                : { backgroundColor: C.amberSoft, borderColor: C.amberBorder, borderWidth: 1 },
            ]}
          >
            <Text style={[styles.pagoTexto, { color: pago === 'pagado' ? tema.main : C.amber }]}>
              {pago === 'pagado' ? 'Pagó' : 'Debe'}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={editable ? onMvp : undefined}
          disabled={!editable || apagado}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={fila.mvp ? `${fila.username} es el MVP` : `Elegir a ${fila.username} como MVP`}
          accessibilityState={{ selected: fila.mvp }}
          style={[styles.mvp, fila.mvp && { backgroundColor: C.gold }]}
        >
          <Star color={fila.mvp ? C.bg : C.textFaint} fill={fila.mvp ? C.bg : 'transparent'} size={14} strokeWidth={2.2} />
          <Text style={[styles.mvpTexto, fila.mvp && { color: C.bg }]}>MVP</Text>
        </Pressable>
        <Pressable
          onPress={editable ? onAsistio : undefined}
          disabled={!editable}
          hitSlop={8}
          accessibilityRole="checkbox"
          accessibilityLabel={`${fila.username} asistió`}
          accessibilityState={{ checked: fila.asistio }}
          style={[
            styles.asistio,
            fila.asistio ? { backgroundColor: tema.main, borderColor: tema.main } : null,
          ]}
        >
          {fila.asistio ? <Check color={tema.ink} size={14} strokeWidth={3} /> : null}
          <Text style={[styles.asistioTexto, fila.asistio && { color: tema.ink }]}>
            {fila.asistio ? 'Asistió' : 'No fue'}
          </Text>
        </Pressable>
      </View>

      {fila.asistio ? (
        <View style={styles.contadores}>
          <Contador etiqueta="Goles" valor={fila.goles} campo="goles" editable={editable} onAjustar={onAjustar} />
          <Contador etiqueta="Asist." valor={fila.asistencias} campo="asistencias" editable={editable} onAjustar={onAjustar} />
          <Contador etiqueta="Amarilla" valor={fila.amarillas} campo="amarillas" editable={editable} onAjustar={onAjustar} color={C.amber} />
          <Contador etiqueta="Roja" valor={fila.rojas} campo="rojas" editable={editable} onAjustar={onAjustar} color={C.red} />
        </View>
      ) : null}
    </View>
  );
}

function Contador({ etiqueta, valor, campo, editable, onAjustar, color }) {
  const tope = TOPES_NOMINA[campo];
  return (
    <View style={styles.contador}>
      <Text style={[styles.contadorEtiqueta, color && valor > 0 && { color }]}>{etiqueta}</Text>
      <View style={styles.contadorFila}>
        {/* El + a la izquierda y el − a la derecha (pedido de Vicente). */}
        {editable ? (
          <Pressable
            onPress={() => onAjustar(campo, 1)}
            disabled={valor >= tope}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Sumar ${etiqueta.toLowerCase()}`}
            style={[styles.paso, valor >= tope && styles.pasoApagado]}
          >
            <Plus color={C.textPrimary} size={14} strokeWidth={2.4} />
          </Pressable>
        ) : null}
        <Text style={[styles.contadorValor, valor === 0 && { color: C.textGhost }]}>{valor}</Text>
        {editable ? (
          <Pressable
            onPress={() => onAjustar(campo, -1)}
            disabled={valor === 0}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Restar ${etiqueta.toLowerCase()}`}
            style={[styles.paso, valor === 0 && styles.pasoApagado]}
          >
            <Minus color={C.textPrimary} size={14} strokeWidth={2.4} />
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
  ayuda: { color: C.textSecondary, fontSize: 13, lineHeight: 18 },
  fila: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 12,
    gap: 10,
  },
  filaApagada: { backgroundColor: C.bgDeep },
  // Con «Pagó por todos», MVP y Asistió el nombre se cortaba a «vice…»:
  // si no caben, las etiquetas bajan a otra línea y el nombre queda entero.
  filaArriba: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  nombre: { flexGrow: 1, flexShrink: 1, flexBasis: 110, color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  mvp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: R.pill,
    backgroundColor: C.chip,
  },
  mvpTexto: { color: C.textFaint, fontSize: 11.5, fontFamily: F.bold },
  asistio: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.border,
  },
  asistioTexto: { color: C.textSecondary, fontSize: 12, fontFamily: F.semiBold },
  // En un celular caben dos contadores por fila: con cuatro, el − de uno
  // quedaba pegado al + del siguiente y se tocaba el equivocado.
  contadores: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10, columnGap: 8 },
  contador: { flexGrow: 1, flexBasis: '22%', minWidth: 118, alignItems: 'center', gap: 4 },
  contadorEtiqueta: { color: C.textMuted, fontSize: 11, fontFamily: F.semiBold },
  contadorFila: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  contadorValor: {
    minWidth: 18,
    textAlign: 'center',
    color: C.textPrimary,
    fontSize: 16,
    fontFamily: F.extraBold,
  },
  paso: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.chipStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pasoApagado: { opacity: 0.35 },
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
  pago: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: R.pill },
  pagoTexto: { fontSize: 11.5, fontFamily: F.bold },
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
