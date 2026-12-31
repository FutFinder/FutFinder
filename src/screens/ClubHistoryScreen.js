import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Trophy } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import MatchHistoryCard from '../components/club/MatchHistoryCard';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { getClubMatchHistory, getClubEstadisticas, ESTADISTICAS_VACIAS } from '../services/clubMatches';
import { getClubById } from '../services/clubs';
import { temaDeClub } from '../theme/clubThemes';
import { resumenEstadisticas, HISTORIAL_LIMITE_MAX } from '../utils/historialClub';

/**
 * Historial completo de encuentros de un club.
 *
 * params: { clubId, clubNombre }
 *
 * POR QUÉ EXISTE. Hasta la Tarea 6.3, «Ver todo» del historial del perfil
 * llevaba a `ClubChallenges` —la bandeja de retos pendientes—, que no es el
 * historial de nada: en cuanto un club pasaba de tres encuentros confirmados,
 * los anteriores no se podían ver desde la aplicación. `historial_club()`
 * (migración 49) ya devolvía hasta 50; lo que faltaba era la pantalla.
 *
 * NO DECIDE NADA NUEVO. Usa el mismo servicio, la misma normalización y la
 * misma tarjeta que el perfil del club: lo único propio es la lista completa y
 * el encabezado. Duplicar acá la inversión del marcador o el cálculo de V/E/D
 * sería garantizar que algún día las dos pantallas muestren cosas distintas del
 * mismo partido.
 *
 * LO QUE SE VE DEPENDE DE QUIÉN MIRA, y eso lo decide el servidor: la hora
 * exacta y la cancha sólo viajan a los integrantes de los dos clubes del
 * encuentro. Acá no hay ningún `if` de permisos — los campos llegan en `null`
 * y la tarjeta no dibuja esa línea.
 */
export default function ClubHistoryScreen({ navigation, route }) {
  const { clubId, clubNombre } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [club, setClub] = useState(null);
  const [partidos, setPartidos] = useState([]);
  const [error, setError] = useState(null);
  // Desde qué partido sigue la lista, o `null` si ya está entera.
  const [siguiente, setSiguiente] = useState(null);
  const [cargandoMas, setCargandoMas] = useState(false);
  const [falloMas, setFalloMas] = useState(false);
  const cargandoMasRef = useRef(false);
  const vueltaRef = useRef(0);
  const [estadisticas, setEstadisticas] = useState(ESTADISTICAS_VACIAS);

  const load = useCallback(async () => {
    vueltaRef.current += 1; // un tramo en camino ya no se suma
    try {
      const [{ data: c }, { data, error: err, siguiente: sig }, { data: stats }] = await Promise.all([
        getClubById(clubId),
        // El tope real de la RPC, no los tres del perfil.
        getClubMatchHistory(clubId, { limit: HISTORIAL_LIMITE_MAX }),
        getClubEstadisticas(clubId),
      ]);
      if (c) setClub(c);
      // «No se pudo leer» y «no hay partidos» son cosas distintas: confundirlas
      // le diría a un club con historial que nunca jugó. Con error se vacía la
      // lista a propósito: así se ve el aviso con «Reintentar» en su lugar.
      setPartidos(err ? [] : data || []);
      setSiguiente(err ? null : sig || null);
      setFalloMas(false);
      setError(err || null);
      setEstadisticas(stats || ESTADISTICAS_VACIAS);
    } catch (e) {
      // Una excepción a media carga dejaba el spinner girando para siempre.
      console.error('[FutFinder] ClubHistory: no se pudo cargar', e);
      setPartidos([]);
      setError(e || { message: 'Error' });
    } finally {
      setLoading(false);
    }
  }, [clubId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const cargarMas = async () => {
    if (!siguiente || cargandoMasRef.current) return;
    cargandoMasRef.current = true;
    setCargandoMas(true);
    const vuelta = vueltaRef.current;
    const { data, error: err, siguiente: sig } = await getClubMatchHistory(clubId, {
      limit: HISTORIAL_LIMITE_MAX, despuesDe: siguiente,
    });
    cargandoMasRef.current = false;
    setCargandoMas(false);
    if (vuelta !== vueltaRef.current) return;
    setFalloMas(!!err);
    if (err) return;
    setPartidos((p) => {
      const vistos = new Set(p.map((x) => x.id));
      return [...p, ...data.filter((x) => !vistos.has(x.id))];
    });
    setSiguiente(sig || null);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const resumen = resumenEstadisticas(estadisticas);

  // Un club que todavía no cargó —o uno anterior a la migración 53— resuelve
  // a verde, igual que en `ClubDetailScreen`: esta pantalla mira un solo
  // club, así que el acento es directo, sin la regla de «solo si es mío».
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
            Historial de partidos
          </Text>
          {clubNombre ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {clubNombre}
            </Text>
          ) : null}
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={tema.main} />
        </View>
      ) : (
        <FlatList
          data={partidos}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={tema.main}
              colors={[tema.main]}
            />
          }
          ListHeaderComponent={
            resumen && !error ? <Text style={styles.resumen}>{resumen}</Text> : null
          }
          onEndReached={falloMas ? undefined : cargarMas}
          onEndReachedThreshold={0.6}
          ListFooterComponent={siguiente ? (
            <Pressable
              onPress={cargarMas}
              disabled={cargandoMas}
              accessibilityRole="button"
              style={styles.verMas}
            >
              {cargandoMas ? <ActivityIndicator color={tema.main} /> : (
                <Text style={[styles.verMasTexto, { color: tema.main }]}>
                  {falloMas ? 'No se pudo cargar. Reintentar' : 'Ver partidos anteriores'}
                </Text>
              )}
            </Pressable>
          ) : null}
          ListEmptyComponent={
            error ? (
              <EmptyStateCard
                icon={<Trophy color={C.textSecondary} size={18} strokeWidth={2} />}
                title="No se pudo cargar el historial"
                subtitle="Revisa tu conexión y vuelve a intentarlo"
                actionLabel="Reintentar"
                onAction={load}
              />
            ) : (
              <EmptyStateCard
                icon={<Trophy color={C.textSecondary} size={18} strokeWidth={2} />}
                title="Aún no hay partidos en el historial"
                subtitle="Los partidos aparecerán acá cuando tengan un resultado confirmado"
                variant="solid"
              />
            )
          }
          renderItem={({ item }) => (
            <View style={styles.fila}>
              <MatchHistoryCard
                miNombre={item.miNombre}
                miLogoUrl={item.miLogoUrl}
                rivalNombre={item.rivalNombre}
                rivalLogoUrl={item.rivalLogoUrl}
                miMarcador={item.miMarcador}
                suMarcador={item.suMarcador}
                resultado={item.resultado}
                resultadoNombre={item.resultadoNombre}
                fechaLabel={item.fechaLabel}
                horaLabel={item.horaLabel}
                localLabel={item.localLabel}
                canchaNombre={item.canchaNombre}
                tipoLabel={item.tipoLabel}
                onPress={
                  item.soyIntegrante
                    ? () => navigation.navigate('MatchDetail', { matchId: item.id })
                    : null
                }
              />
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  verMas: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  verMasTexto: { fontFamily: F.bold, fontSize: 13.5 },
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
  headerTitle: {
    color: C.textPrimary,
    fontSize: 18,
    fontFamily: F.extraBold,
    letterSpacing: -0.3,
  },
  headerSubtitle: { color: C.textMuted, fontSize: 12, marginTop: 2 },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingBottom: 40, paddingTop: 4 },
  fila: { paddingHorizontal: S.screenPadding, paddingBottom: 8 },
  resumen: {
    color: C.textFaint,
    fontSize: 11.5,
    textAlign: 'center',
    paddingHorizontal: S.screenPadding,
    paddingBottom: 12,
  },
});
