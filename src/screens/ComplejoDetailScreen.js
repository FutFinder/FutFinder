import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, useWindowDimensions, Linking, Platform, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, AlertTriangle, MapPin } from 'lucide-react-native';

import { direccionCorta } from '../utils/direccionCorta';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { Badge, IconButton, NoticeCard, StickyFooter, Button, Foto } from '../components/reservas/ui';
import NotificationBell from '../components/NotificationBell';
import { getComplejoById } from '../services/reservas';
import { formatCLP } from '../services/reservasRules';
import { unidadDePrecio } from '../utils/reservasJugador';
import { PROPORCION_PORTADA } from '../utils/encuadre';
import { enlaceComoLlegar } from '../utils/comoLlegar';
import { urlMapaEstatico } from '../utils/mapaEstatico';
import BarraDelPartido from '../components/reservas/BarraDelPartido';

/** Pantalla 5 del handoff `Reservas.dc.html`: perfil de un complejo. */
export default function ComplejoDetailScreen({ navigation, route }) {
  // El día y la hora elegidos en «¿Cuándo?» siguen hasta la grilla de horarios.
  const { complejoId, fecha = null, cercaDe = null } = route.params || {};
  const dia = { ...(fecha ? { fecha } : {}), ...(cercaDe ? { cercaDe } : {}) };
  const [complejo, setComplejo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await getComplejoById(complejoId);
    setErrorCarga(!!error);
    setComplejo(data);
    setLoading(false);
  }, [complejoId]);

  useEffect(() => { load(); }, [load]);

  /**
   * Tocar «Horarios» EN UNA CANCHA va derecho a los horarios de ESA cancha.
   * Antes pasaba por el selector, o sea que la persona elegía la cancha dos y
   * la pantalla siguiente le pedía elegir cancha otra vez. La pantalla de
   * horarios muestra el nombre en el encabezado, así que no hay duda de en
   * cuál quedó.
   */
  const goHorariosDeCancha = (canchaId) =>
    navigation.navigate('FechaHora', { complejoId, canchaId, ...dia });

  /**
   * El botón de abajo es el general: ahí sí corresponde el selector, porque
   * no se dijo ninguna cancha. Con una sola cancha se salta igual — elegir
   * entre una opción no es elegir.
   */
  const goHorarios = () => {
    const canchas = complejo?.canchas || [];
    if (canchas.length === 1) {
      goHorariosDeCancha(canchas[0].id);
      return;
    }
    navigation.navigate('ElegirCancha', { complejoId, ...dia });
  };

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.center}>
          <ActivityIndicator color={C.green} />
        </View>
      </SafeAreaView>
    );
  }

  if (!complejo) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        </View>
        <View style={styles.center}>
          <AlertTriangle color={C.red} size={28} strokeWidth={1.8} />
          <Text style={styles.errorText}>
            {errorCarga ? 'No pudimos cargar este recinto. Revisa tu conexión.' : 'No encontramos este recinto.'}
          </Text>
          {errorCarga ? <Button label="Reintentar" onPress={load} style={{ marginTop: 14, paddingHorizontal: 24 }} /> : null}
        </View>
      </SafeAreaView>
    );
  }

  const hayCanchas = complejo.canchas.length > 0;
  const mapa = enlaceComoLlegar(complejo, Platform.OS);
  const mapaUrl = urlMapaEstatico(complejo, process.env.EXPO_PUBLIC_MAPBOX_TOKEN);

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={{ paddingTop: 8 }}>
        <BarraDelPartido navigation={navigation} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.scroll, hayCanchas && styles.scrollConBarra]}
        showsVerticalScrollIndicator={false}
      >
        <Galeria fotos={complejo.fotos} nombre={complejo.nombre}>
          <IconButton
            icon={ArrowLeft}
            onPress={() => navigation.goBack()}
            accessibilityLabel="Volver"
            style={styles.photoBack}
          />
          <View style={styles.photoBell}>
            <NotificationBell />
          </View>
        </Galeria>

        <View style={styles.body}>
          <Text style={styles.nombre}>{complejo.nombre}</Text>
          <View style={styles.metaRow}>
            {/* Un recinto recién publicado no tiene calificaciones todavía, y
                sin permiso de ubicación no hay distancia. Se omiten en vez de
                mostrar «★ null». */}
            <Text style={styles.metaText}>
              {complejo.reseñas > 0
                ? `★ ${Number(complejo.rating).toFixed(1)} (${complejo.reseñas})`
                : 'Sin calificaciones todavía'}
            </Text>
            {complejo.sector ? (
              <>
                <Text style={styles.metaDot}>·</Text>
                <Text style={styles.metaText}>{complejo.sector}</Text>
              </>
            ) : null}
            {complejo.distanciaKm != null ? (
              <>
                <Text style={styles.metaDot}>·</Text>
                <Text style={styles.metaText}>{complejo.distanciaKm} km</Text>
              </>
            ) : null}
          </View>
          {complejo.descripcion ? (
            <Text style={styles.descripcion}>{complejo.descripcion}</Text>
          ) : null}

          {complejo.servicios.length > 0 || complejo.tipos.length > 0 ? (
            <>
              <Text style={styles.sectionLabel}>QUÉ HAY</Text>
              <View style={styles.tagsRow}>
                {/* Los tipos de cancha primero: es lo que define si el
                    partido cabe. Después los servicios del recinto. */}
                {complejo.tipos.map((t) => (
                  <Badge key={t} label={t} tone="green" />
                ))}
                {complejo.servicios.map((sv) => (
                  <Badge key={sv} label={sv} tone="neutral" />
                ))}
              </View>
            </>
          ) : null}

          <Text style={styles.sectionLabel}>CANCHAS · {complejo.canchas.length}</Text>
          {hayCanchas ? (
            <View style={{ gap: 11 }}>
              {complejo.canchas.map((k) => (
                <View key={k.id} style={styles.canchaRow}>
                  <Foto
                    uri={k.fotoUrl}
                    style={styles.canchaThumb}
                    iconSize={20}
                    alt={`Foto de ${k.nombre}`}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.canchaNombre}>{k.nombre}</Text>
                    {/* Cuánto dura el bloque lo dice el precio de abajo:
                        repetido acá, la fila pasaba a cuatro líneas. */}
                    <Text style={styles.canchaNota} numberOfLines={1}>{k.tipo}</Text>
                    <Text style={styles.canchaPrecio}>
                      {k.desdeVaria ? 'Desde ' : ''}{formatCLP(k.desde)}<Text style={styles.canchaPrecioSub}> / {unidadDePrecio(k.duracionSlotMin)}</Text>
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => goHorariosDeCancha(k.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Ver horarios de ${k.nombre}`}
                    style={({ pressed }) => [styles.horariosBtn, pressed && { opacity: 0.85 }]}
                  >
                    <Text style={styles.horariosBtnText}>Horarios</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : (
            <NoticeCard tone="info">Este complejo todavía no tiene canchas cargadas.</NoticeCard>
          )}

          <Text style={styles.sectionLabel}>UBICACIÓN</Text>
          <View style={styles.mapCard}>
            {/* Un mapa de verdad: antes era un recuadro negro con un punto. */}
            {mapaUrl ? (
              <Image
                source={{ uri: mapaUrl }}
                style={styles.mapArt}
                resizeMode="cover"
                accessibilityLabel={`Mapa de la ubicación de ${complejo.nombre}`}
              />
            ) : (
              <View style={styles.mapArt}>
                <View style={styles.mapDot} />
              </View>
            )}
            <View style={styles.direccionRow}>
              <Text style={styles.direccionText} numberOfLines={3}>{direccionCorta(complejo.direccion, complejo.nombre)}</Text>
              {/* Apple Maps en iPhone, Google Maps en Android y la web
                  (`utils/comoLlegar.js`). Sin punto ni dirección no se dibuja. */}
              {mapa ? (
                <Pressable
                  onPress={() => Linking.openURL(mapa).catch(() => {})}
                  accessibilityRole="link"
                  accessibilityLabel={`Cómo llegar a ${complejo.nombre}`}
                  style={({ pressed }) => [styles.comoLlegarBtn, pressed && { opacity: 0.85 }]}
                >
                  <MapPin color={C.textPrimary} size={13} strokeWidth={2} />
                  <Text style={styles.comoLlegarText}>Cómo llegar</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

        </View>
      </ScrollView>

      {hayCanchas && (
        <StickyFooter>
          <View style={styles.footerRow}>
            <View>
              <Text style={styles.desdeLabel}>DESDE</Text>
              <Text style={styles.desdePrecio}>
                {complejo.desde != null ? formatCLP(complejo.desde) : '—'}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Ver horarios" onPress={goHorarios} />
            </View>
          </View>
        </StickyFooter>
      )}
    </SafeAreaView>
  );
}

/**
 * Las fotos del recinto, deslizables (migración 80).
 *
 * Con una sola foto —o ninguna— se ve exactamente igual que antes: una
 * imagen a lo ancho, o el hueco gris. El contador solo aparece cuando hay
 * más de una, porque «1/1» no le dice nada a nadie.
 *
 * El ancho sale de `useWindowDimensions` y no de un `flex`, porque
 * `pagingEnabled` necesita que cada página mida exactamente lo mismo que el
 * visor; con flex, la foto queda a medio camino entre dos páginas.
 */
function Galeria({ fotos = [], nombre, children }) {
  const { width } = useWindowDimensions();
  const [indice, setIndice] = useState(0);
  const lista = fotos.length ? fotos : [null];
  // El alto sale del ancho y no es un número fijo: 250 sobre una pantalla de
  // 390 daba 1,56:1, que no es la proporción en la que se recorta la foto al
  // subirla, así que igual se le comía un pedazo.
  const alto = Math.round(width / PROPORCION_PORTADA);

  return (
    <View style={[styles.photo, { height: alto }]}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEnabled={lista.length > 1}
        onMomentumScrollEnd={(e) =>
          setIndice(Math.round(e.nativeEvent.contentOffset.x / Math.max(width, 1)))}
      >
        {lista.map((uri, i) => (
          <Foto
            key={uri || `hueco-${i}`}
            uri={uri}
            style={[styles.photoPagina, { width, height: alto }]}
            iconSize={26}
            alt={`Foto ${i + 1} de ${nombre}`}
          />
        ))}
      </ScrollView>
      {lista.length > 1 ? (
        <View style={styles.photoContador}>
          <Text style={styles.photoContadorTexto}>{indice + 1}/{lista.length}</Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingBottom: 24 },
  // La barra de «Ver horarios» va en absoluto sobre el contenido, así que
  // sin este hueco tapa la última fila para siempre: la DIRECCIÓN del
  // recinto, que es justo lo que la sección «Ubicación» viene a decir. No se
  // podía leer ni bajando del todo. Los 110 son los mismos que ya usan las
  // otras pantallas con barra fija. Solo cuando la barra existe: sin canchas
  // no se dibuja, y el hueco sería un vacío sin motivo.
  scrollConBarra: { paddingBottom: 110 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  errorText: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13 },
  header: { paddingHorizontal: 16, paddingTop: 10 },

  photo: { backgroundColor: C.surfaceAlt },
  photoPagina: { alignItems: 'center', justifyContent: 'center' },
  photoContador: {
    position: 'absolute', right: 16, bottom: 12,
    paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999,
    backgroundColor: 'rgba(8,10,8,0.82)', borderWidth: 1, borderColor: C.border,
  },
  photoContadorTexto: { fontFamily: F.bold, fontSize: 11, color: C.textPrimary },
  photoBack: { position: 'absolute', top: 12, left: 16 },
  photoBell: { position: 'absolute', top: 12, right: 16 },

  body: { paddingHorizontal: 20, paddingTop: 18 },
  nombre: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 24, letterSpacing: -0.4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  metaText: { fontFamily: F.semiBold, color: C.textSecondary, fontSize: 13 },
  metaDot: { color: C.textSecondary, fontSize: 13 },
  descripcion: { fontFamily: F.medium, color: '#B4BAB5', fontSize: 13.5, lineHeight: 21, marginTop: 14 },

  sectionLabel: {
    fontFamily: F.bold, fontSize: 11, letterSpacing: 1.5, color: C.textSecondary, marginTop: 26, marginBottom: 12,
  },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },

  canchaRow: {
    flexDirection: 'row', alignItems: 'center', gap: 13,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: R.row, padding: 13,
  },
  canchaThumb: {
    width: 62, height: 62, borderRadius: 15, flexShrink: 0, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  canchaNombre: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 15.5 },
  canchaNota: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 3 },
  canchaPrecio: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 14, marginTop: 6 },
  canchaPrecioSub: { fontFamily: F.semiBold, color: C.textSecondary, fontSize: 11.5 },
  horariosBtn: {
    height: 38, paddingHorizontal: 13, borderRadius: 13, backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  horariosBtnText: { fontFamily: F.extraBold, color: C.green, fontSize: 12.5 },

  mapCard: { borderRadius: R.row, overflow: 'hidden', borderWidth: 1, borderColor: C.border },
  mapArt: { height: 120, backgroundColor: '#0B0E0B', alignItems: 'center', justifyContent: 'center' },
  mapDot: {
    width: 12, height: 12, borderRadius: 999, backgroundColor: C.green,
    shadowColor: C.green, shadowOpacity: 0.4, shadowRadius: 10, elevation: 4,
  },
  direccionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, backgroundColor: C.surface },
  direccionText: { flex: 1, fontFamily: F.medium, color: C.textSecondary, fontSize: 12.5 },
  comoLlegarBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12,
    borderRadius: 12, borderWidth: 1, borderColor: C.border, backgroundColor: C.surfaceAlt,
  },
  comoLlegarText: { fontFamily: F.bold, color: C.textPrimary, fontSize: 12.5 },

  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  desdeLabel: { fontFamily: F.semiBold, color: C.textMuted, fontSize: 10.5, letterSpacing: 0.6 },
  desdePrecio: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.3, marginTop: 2 },
});
