import React, { useCallback, useState } from 'react';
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
import { ArrowLeft, Crown, ChevronRight, Goal, Handshake, Star, CalendarCheck, Plus } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { getClubById } from '../services/clubs';
import { getEstadisticasPremium } from '../services/nominaFinal';
import {
  lideresDelClub,
  nombresDeLider,
  estadoNomina,
  textoMarcador,
  fechaPartido,
} from '../utils/nominaFinal';
import { grillaDeLogros, textoRacha } from '../utils/tarjetasClub';
import {
  VISTAS_ESTADISTICAS,
  jugadoresSegunVista,
  etiquetaFecha,
  hoyEnChile,
} from '../utils/partidosExternos';

/**
 * Estadísticas del club (Premium, migración 209): líderes, tabla por
 * jugador y los últimos partidos con el estado de su nómina final. Desde
 * acá un administrador o capitán abre la nómina de cada partido.
 *
 * Sólo cuentan las nóminas CERRADAS. Un club sin Premium ve por qué no hay
 * datos, y que lo guardado no se perdió.
 */
export default function ClubEstadisticasScreen({ navigation, route }) {
  const { clubId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [club, setClub] = useState(null);
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  // 218: «Todo» suma lo de la app y lo de afuera; las otras dos los separan.
  const [vista, setVista] = useState('todo');

  const load = useCallback(async () => {
    const [{ data: c }, { data, error: err }] = await Promise.all([
      getClubById(clubId),
      getEstadisticasPremium(clubId),
    ]);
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

  const tema = temaDeClub(club);
  const jugadores = datos?.premium ? jugadoresSegunVista(datos.jugadores, vista) : [];
  const lideres = datos?.premium ? lideresDelClub(jugadores) : null;
  const hoy = hoyEnChile();
  const registrarPartido = () => navigation.navigate('ClubPartidoExterno', { clubId });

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
            Estadísticas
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
      ) : error ? (
        <View style={styles.cuerpo}>
          <EmptyStateCard
            title="No se pudieron cargar las estadísticas"
            subtitle="Revisa tu conexión y vuelve a intentarlo"
            actionLabel="Reintentar"
            onAction={load}
          />
        </View>
      ) : !datos?.premium ? (
        <View style={styles.cuerpo}>
          <View style={[styles.premiumCard, { borderColor: tema.border }]}>
            <Crown color={tema.main} size={22} strokeWidth={2.2} />
            <Text style={styles.premiumTitulo}>Las estadísticas son parte de Premium</Text>
            <Text style={styles.premiumTexto}>
              Con Premium, después de cada partido marcan quién fue, los goles, las asistencias, las
              tarjetas y el MVP, y acá se arma el ranking del club. Si el club ya tuvo Premium, lo que
              registraron sigue guardado y vuelve al activarlo.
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
          {/* ── Racha (211): el fueguito desde 3 victorias seguidas ── */}
          {textoRacha(datos.racha) ? (
            <View style={styles.racha}>
              <Text style={styles.rachaTexto}>{textoRacha(datos.racha)}</Text>
            </View>
          ) : null}

          {/* ── Vista (218): lo de la app y lo de afuera, juntos o aparte ── */}
          <View style={styles.vistas} accessibilityRole="tablist">
            {VISTAS_ESTADISTICAS.map((v) => {
              const activa = vista === v.clave;
              return (
                <Pressable
                  key={v.clave}
                  onPress={() => setVista(v.clave)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activa }}
                  style={[styles.vista, activa && { backgroundColor: tema.main }]}
                >
                  <Text style={[styles.vistaTexto, activa && { color: tema.ink }]} numberOfLines={1}>
                    {v.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* ── Líderes ── */}
          <Text style={styles.tituloSeccion}>Líderes</Text>
          <View style={styles.lideres}>
            <Lider Icono={Goal} titulo="Goleador" lider={lideres.goleador} unidad={['gol', 'goles']} tema={tema} />
            <Lider Icono={Handshake} titulo="Asistidor" lider={lideres.asistidor} unidad={['asistencia', 'asistencias']} tema={tema} />
            <Lider Icono={Star} titulo="Más MVP" lider={lideres.mvp} unidad={['vez MVP', 'veces MVP']} tema={tema} />
            <Lider Icono={CalendarCheck} titulo="Más presente" lider={lideres.presente} unidad={['partido', 'partidos']} tema={tema} />
          </View>

          {/* ── Tabla ── */}
          <Text style={styles.tituloSeccion}>Jugadores</Text>
          <View style={styles.tabla}>
            <View style={[styles.filaTabla, styles.cabeceraTabla]}>
              <Text style={[styles.celdaNombre, styles.textoCabecera]}>Jugador</Text>
              {['PJ', 'G', 'A', 'MVP', 'TA', 'TR'].map((t) => (
                <Text key={t} style={[styles.celda, styles.textoCabecera]}>
                  {t}
                </Text>
              ))}
            </View>
            {jugadores.map((j) => (
              <View key={j.userId} style={styles.filaTabla}>
                <Text style={styles.celdaNombre} numberOfLines={1}>
                  {j.username}
                </Text>
                {[j.partidos, j.goles, j.asistencias, j.mvps, j.amarillas, j.rojas].map((v, i) => (
                  <Text key={i} style={[styles.celda, v === 0 && styles.celdaCero]}>
                    {v}
                  </Text>
                ))}
              </View>
            ))}
            <Text style={styles.leyenda}>
              PJ partidos jugados · G goles · A asistencias · TA amarillas · TR rojas.{' '}
              {vista === 'fuera'
                ? 'Sólo partidos registrados fuera de la app.'
                : vista === 'app'
                  ? 'Sólo nóminas cerradas de partidos en la app.'
                  : 'Nóminas cerradas de la app más los partidos registrados fuera de ella.'}
            </Text>
          </View>

          {/* ── Logros (211) ── */}
          <Text style={styles.tituloSeccion}>
            Logros · {datos.logros.length} de {grillaDeLogros().length}
          </Text>
          <View style={styles.logros}>
            {grillaDeLogros(datos.logros.map((l) => ({ codigo: l.codigo, obtenido_at: l.obtenidoAt }))).map((l) => (
              <View
                key={l.codigo}
                style={[styles.logro, l.obtenido ? { borderColor: tema.border } : styles.logroBloqueado]}
                accessibilityLabel={`${l.titulo}: ${l.obtenido ? 'obtenido' : 'por obtener'}. ${l.detalle}`}
              >
                <Text style={[styles.logroEmoji, !l.obtenido && { opacity: 0.3 }]}>{l.emoji}</Text>
                <Text style={[styles.logroTitulo, !l.obtenido && { color: C.textMuted }]} numberOfLines={1}>
                  {l.titulo}
                </Text>
                <Text style={styles.logroDetalle} numberOfLines={2}>
                  {l.detalle}
                </Text>
              </View>
            ))}
          </View>

          {/* ── Partidos ── */}
          <Text style={styles.tituloSeccion}>Partidos</Text>
          {datos.partidos.length === 0 ? (
            <EmptyStateCard
              title="Todavía no hay partidos jugados"
              subtitle="Cuando el club juegue, la nómina de cada partido aparece acá"
              variant="solid"
            />
          ) : (
            <View style={styles.lista}>
              {datos.partidos.map((p, i) => {
                const estado = estadoNomina(p.nomina);
                const marcador = textoMarcador(p.golesAFavor, p.golesEnContra);
                const accion =
                  datos.puedeEditar && p.nomina !== 'cerrada' ? 'Completar nómina' : 'Ver nómina';
                return (
                  <Pressable
                    key={p.matchId}
                    onPress={() =>
                      navigation.navigate('ClubNominaFinal', { clubId, matchId: p.matchId })
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`${accion} del partido contra ${p.rivalNombre}`}
                    style={({ pressed }) => [
                      styles.partido,
                      i > 0 && styles.partidoDivisor,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.partidoTitulo} numberOfLines={1}>
                        vs {p.rivalNombre}
                      </Text>
                      <Text style={styles.partidoMeta} numberOfLines={1}>
                        {[fechaPartido(p.hora), marcador].filter(Boolean).join(' · ')}
                      </Text>
                      <Text
                        style={[
                          styles.partidoEstado,
                          estado.tono === 'ok' && { color: tema.main },
                          estado.tono === 'aviso' && { color: C.amber },
                        ]}
                      >
                        {estado.label}
                      </Text>
                    </View>
                    <Text style={[styles.partidoAccion, { color: tema.main }]}>{accion}</Text>
                    <ChevronRight color={C.textFaint} size={18} />
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* ── Fuera de la app (218) ── */}
          <View style={styles.cabeceraExternos}>
            <Text style={[styles.tituloSeccion, styles.sinMargenAbajo]}>Fuera de la app</Text>
            {datos.puedeEditar ? (
              <Pressable
                onPress={registrarPartido}
                accessibilityRole="button"
                accessibilityLabel="Registrar un partido jugado fuera de la app"
                style={({ pressed }) => [styles.registrar, { borderColor: tema.border }, pressed && { opacity: 0.7 }]}
              >
                <Plus color={tema.main} size={14} strokeWidth={2.6} />
                <Text style={[styles.registrarTexto, { color: tema.main }]}>Registrar</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.notaExternos}>
            Suman a estas estadísticas, pero no a ganados, empatados y perdidos ni al TrueScore.
          </Text>
          {datos.externos.length === 0 ? (
            <EmptyStateCard
              title="Sin partidos fuera de la app"
              subtitle={
                datos.puedeEditar
                  ? 'Si jugaron por fuera de FutFinder, regístrenlo para que sume a las estadísticas'
                  : 'Un administrador o capitán puede registrar los que jueguen por fuera'
              }
              variant="solid"
            />
          ) : (
            <View style={styles.lista}>
              {datos.externos.map((p, i) => (
                <Pressable
                  key={p.id}
                  onPress={() => navigation.navigate('ClubPartidoExterno', { clubId, partidoId: p.id })}
                  accessibilityRole="button"
                  accessibilityLabel={`${datos.puedeEditar ? 'Editar' : 'Ver'} el partido contra ${p.rivalNombre}`}
                  style={({ pressed }) => [
                    styles.partido,
                    i > 0 && styles.partidoDivisor,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.partidoTitulo} numberOfLines={1}>
                      vs {p.rivalNombre}
                    </Text>
                    <Text style={styles.partidoMeta} numberOfLines={1}>
                      {[etiquetaFecha(p.jugadoEl, hoy), textoMarcador(p.golesAFavor, p.golesEnContra), p.lugar]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <Text style={styles.partidoEstado} numberOfLines={1}>
                      {p.jugadores === 1 ? '1 jugador' : `${p.jugadores} jugadores`}
                      {p.creadoPor ? ` · lo registró @${p.creadoPor}` : ''}
                    </Text>
                  </View>
                  <Text style={[styles.partidoAccion, { color: tema.main }]}>
                    {datos.puedeEditar ? 'Editar' : 'Ver'}
                  </Text>
                  <ChevronRight color={C.textFaint} size={18} />
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Lider({ Icono, titulo, lider, unidad, tema }) {
  return (
    <View style={styles.lider}>
      <View style={[styles.liderIcono, { backgroundColor: tema.soft }]}>
        <Icono color={tema.main} size={16} strokeWidth={2.2} />
      </View>
      <Text style={styles.liderTitulo}>{titulo}</Text>
      {lider ? (
        <>
          <Text style={styles.liderNombre} numberOfLines={2}>
            {nombresDeLider(lider)}
          </Text>
          <Text style={[styles.liderValor, { color: tema.main }]}>
            {lider.valor} {lider.valor === 1 ? unidad[0] : unidad[1]}
          </Text>
        </>
      ) : (
        <Text style={styles.liderVacio}>Sin datos todavía</Text>
      )}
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
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cuerpo: { paddingHorizontal: S.screenPadding, paddingTop: 8 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },
  premiumCard: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    padding: 18,
    gap: 8,
  },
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
  tituloSeccion: {
    color: C.textPrimary,
    fontSize: 15,
    fontFamily: F.bold,
    marginTop: 18,
    marginBottom: 10,
  },
  lideres: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  lider: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 12,
    gap: 4,
  },
  liderIcono: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  liderTitulo: { color: C.textMuted, fontSize: 11.5, fontFamily: F.semiBold, textTransform: 'uppercase' },
  liderNombre: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  liderValor: { fontSize: 12.5, fontFamily: F.semiBold },
  liderVacio: { color: C.textFaint, fontSize: 12.5 },
  tabla: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    paddingVertical: 4,
  },
  filaTabla: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  cabeceraTabla: { borderBottomWidth: 1, borderBottomColor: C.divider },
  textoCabecera: { color: C.textMuted, fontSize: 11, fontFamily: F.semiBold },
  celdaNombre: { flex: 1, minWidth: 0, color: C.textPrimary, fontSize: 13.5, fontFamily: F.semiBold },
  celda: { width: 34, textAlign: 'center', color: C.textPrimary, fontSize: 13, fontFamily: F.semiBold },
  celdaCero: { color: C.textGhost },
  leyenda: { color: C.textFaint, fontSize: 11, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 8 },
  lista: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  partido: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14 },
  partidoDivisor: { borderTopWidth: 1, borderTopColor: C.divider },
  partidoTitulo: { color: C.textPrimary, fontSize: 14.5, fontFamily: F.bold },
  partidoMeta: { color: C.textSecondary, fontSize: 12.5, marginTop: 2 },
  partidoEstado: { color: C.textMuted, fontSize: 12, marginTop: 4, fontFamily: F.semiBold },
  partidoAccion: { fontSize: 12.5, fontFamily: F.semiBold },
  racha: {
    marginTop: 14,
    borderRadius: R.card,
    backgroundColor: C.amberSoft,
    borderWidth: 1,
    borderColor: C.amberBorder,
    paddingVertical: 12,
    alignItems: 'center',
  },
  rachaTexto: { color: C.amber, fontSize: 16, fontFamily: F.extraBold },
  logros: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  logro: {
    flexBasis: '30%',
    flexGrow: 1,
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 10,
    gap: 2,
    alignItems: 'center',
  },
  logroBloqueado: { backgroundColor: C.bgDeep },
  logroEmoji: { fontSize: 24 },
  logroTitulo: { color: C.textPrimary, fontSize: 12.5, fontFamily: F.bold, textAlign: 'center' },
  logroDetalle: { color: C.textFaint, fontSize: 10.5, textAlign: 'center' },
  vistas: {
    flexDirection: 'row',
    marginTop: 14,
    padding: 3,
    gap: 3,
    borderRadius: R.pill,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  vista: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: R.pill },
  vistaTexto: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.bold },
  cabeceraExternos: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    marginBottom: 4,
  },
  sinMargenAbajo: { marginTop: 0, marginBottom: 0 },
  registrar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
  },
  registrarTexto: { fontSize: 13, fontFamily: F.bold },
  notaExternos: { color: C.textFaint, fontSize: 12, marginBottom: 10 },
});
