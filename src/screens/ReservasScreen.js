import React, { useMemo, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  Search,
  MapPin,
  Star,
  SlidersHorizontal,
  CalendarDays,
  CalendarClock,
  ShieldCheck,
  Building2,
  ChevronRight,
  Handshake,
} from 'lucide-react-native';

import BrandMark from '../components/BrandMark';
import NotificationBell from '../components/NotificationBell';
import WalletButton from '../components/WalletButton';
import ClubHeaderButton from '../components/club/ClubHeaderButton';
import FiltrosSheet from '../components/reservas/FiltrosSheet';
import CuandoSheet from '../components/reservas/CuandoSheet';
import { Card, Button, Chip, Badge, Foto } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { listComplejosCerca, listComplejosLibresEn } from '../services/reservas';
import { etiquetaCuando } from '../utils/cuandoReservar';
import { formatCLP } from '../services/reservasRules';
import { misRecintos, agendaDelDia, miAutorizacionRecinto } from '../services/recinto';
import { misReservas } from '../services/reservas';
import { separaReservas } from '../utils/misReservas';
import { horasLibresDeHoy } from '../utils/reservasJugador';
import { miSolicitudPendiente } from '../services/solicitudRecinto';
import { resumenDelPanel } from '../utils/recintoAgenda';
import { hoyISO } from '../utils/recintoPantallas';
import { PROPORCION_PORTADA } from '../utils/encuadre';
import BarraDelPartido from '../components/reservas/BarraDelPartido';
import { getCurrentLocation } from '../services/location';
import {
  FILTROS_INICIALES,
  aplicarFiltros,
  contarFiltrosActivos,
  conteoPorZona,
} from '../utils/filtrosReservas';

// Búsqueda sin distinguir tilde/mayúscula ("maipu" debe encontrar "Maipú") —
// mismo patrón que ya usa PickerSheet en el módulo Partidos.
const normalizar = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Pantalla «Reservas» (pantallas 2, 3 y 4 del handoff `Reservas.dc.html`):
 * lista de complejos + hoy con horas libres, su hoja de filtros, y la vista
 * de mapa con dos pines destacados que abren una vista previa. El mapa es
 * esquemático a propósito (igual que el prototipo): no es un `MapView` real,
 * así que no hereda el hueco pendiente de mapa real en web
 * (`docs/memoria/operacion/pendientes.md`).
 *
 * `mostrarJuegaHoy`/`mostrarAccesoComplejos` en el prototipo son props del
 * editor de diseño; acá van fijas en `true` (son las que trae el handoff
 * por defecto) hasta que exista una razón real para apagarlas.
 */
export default function ReservasScreen({ navigation }) {
  // La barra de pestañas mide 88 más el área segura del teléfono y FLOTA por
  // encima del contenido. Sin este hueco al final, la última tarjeta —la
  // invitación al recinto— queda cortada y su botón no se alcanza a tocar.
  // Un número fijo no sirve: en un teléfono con muesca el área segura son 34
  // puntos más y volvería a taparse.
  const insets = useSafeAreaInsets();
  const [vista, setVista] = useState('lista');
  const [query, setQuery] = useState('');
  // «¿Cuándo?»: { fecha, hora } o null. Con algo elegido, la lista la arma el
  // servidor sólo con los recintos que tienen esa hora libre (migración 207).
  const [cuando, setCuando] = useState(null);
  const [cuandoOpen, setCuandoOpen] = useState(false);
  const [soloFutbol7, setSoloFutbol7] = useState(false);
  const [hasta30k, setHasta30k] = useState(false);
  const [filtrosOpen, setFiltrosOpen] = useState(false);
  // Lo de la hoja de filtros (ubicación, tipo, precio): ver `filtrosReservas`.
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);
  // Dónde está quien busca, sólo si eligió una distancia: no se pide la
  // ubicación al entrar a la pestaña.
  const [posicion, setPosicion] = useState(null);
  const [estadoUbicacion, setEstadoUbicacion] = useState('sin_pedir');
  const pedirUbicacion = useCallback(async () => {
    setEstadoUbicacion('pidiendo');
    const r = await getCurrentLocation();
    if (r?.ok) {
      setPosicion({ lat: r.latitude, lng: r.longitude });
      setEstadoUbicacion('ok');
    } else {
      setEstadoUbicacion('denegada');
    }
  }, []);

  const [complejos, setComplejos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [mapSel, setMapSel] = useState(null); // índice del pin elegido en la vista de mapa

  // SE VUELVE A PEDIR AL VOLVER A LA PESTAÑA, no solo al montar. En un
  // navegador de pestañas esta pantalla queda montada toda la sesión, así
  // que pidiéndola solo al montar la lista envejecía en pantalla: «juega
  // hoy» seguía ofreciendo las 14:00 a las 19:00, y una hora que otro
  // acababa de reservar se seguía ofreciendo hasta que alguien recargaba la
  // app entera. Un recinto recién publicado tampoco aparecía nunca.
  //
  // Es UNA sola llamada: «juega hoy» es un filtro sobre la misma lista, y
  // antes se pedía la misma RPC dos veces para pintar dos vistas de lo mismo.
  useFocusEffect(
    useCallback(() => {
      let vivo = true;
      (async () => {
        setLoading(true);
        // Con la posición, el servidor devuelve la distancia de cada uno.
        const coords = posicion ? { lat: posicion.lat, lng: posicion.lng } : {};
        const { data: cs } = cuando
          ? await listComplejosLibresEn({ fecha: cuando.fecha, hora: cuando.hora, ...coords })
          : await listComplejosCerca(coords);
        if (!vivo) return;
        setComplejos(cs || []);
        setLoading(false);
      })();
      return () => { vivo = false; };
    }, [cuando, posicion]),
  );

  // Acceso de administración (artboards 1a y 1b): solo aparece si de verdad
  // administras algún recinto. Con uno se entra directo al panel; con dos o
  // más, a la lista. Es una llamada de más solo para quien administra.
  const [recintos, setRecintos] = useState([]);
  const [misProximas, setMisProximas] = useState(0);
  const [reservasHoy, setReservasHoy] = useState(null);
  // La solicitud sin atender de quien mira, si tiene una: la invitación de
  // abajo cambia de texto en vez de invitar de nuevo a alguien que ya escribió.
  const [solicitud, setSolicitud] = useState(null);
  // La autorización de un solo uso para abrir un recinto (migración 82).
  const [autorizacion, setAutorizacion] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let vivo = true;
      (async () => {
        const { data: reservasMias } = await misReservas(60);
        if (vivo) setMisProximas(separaReservas(reservasMias || []).proximas.length);
        const { data } = await misRecintos();
        if (!vivo) return;
        setRecintos(data || []);
        if ((data || []).length === 1) {
          const { data: agenda } = await agendaDelDia(data[0].id, hoyISO());
          if (vivo) setReservasHoy(resumenDelPanel(agenda?.resumen)?.reservasConfirmadas ?? null);
        } else {
          setReservasHoy(null);
        }
        // La autorización manda sobre la invitación: quien ya la tiene no
        // necesita que le expliquen cómo pedir una.
        const { data: permiso } = await miAutorizacionRecinto();
        if (!vivo) return;
        setAutorizacion(permiso || null);

        // Solo para quien no administra ninguno NI tiene autorización: al
        // resto no se le muestra la invitación, así que preguntarlo sería
        // una consulta para nada.
        if ((data || []).length === 0 && !permiso) {
          const { data: pendiente } = await miSolicitudPendiente();
          if (vivo) setSolicitud(pendiente);
        }
      })();
      return () => { vivo = false; };
    }, []),
  );

  const irAlRecinto = useCallback(() => {
    // CON UNA AUTORIZACIÓN SIN USAR SIEMPRE SE VA A LA LISTA, aunque haya un
    // solo recinto: «Crear mi recinto» vive ahí y en ningún otro lado. Sin
    // esto, el permiso para abrir un recinto —que es de un solo uso y se
    // entrega a mano— era INALCANZABLE justo para quien más lo necesita: el
    // dueño recién aprobado, que tiene cero recintos y ninguna tarjeta que
    // tocar. Funcionaba de casualidad solo para quien ya administraba dos.
    if (recintos.length === 1 && !autorizacion) {
      navigation.navigate('PanelRecinto', { complejoId: recintos[0].id, nombre: recintos[0].nombre });
    } else {
      navigation.navigate('MisRecintos');
    }
  }, [navigation, recintos, autorizacion]);

  const goComplejo = useCallback(
    (complejoId) => navigation.navigate('ComplejoDetail', { complejoId }),
    [navigation]
  );

  // Los dos pines destacados del mapa (pantalla 4 del handoff) muestran
  // complejos reales, no datos aparte: A es el más cercano, B el segundo.
  const mapPins = useMemo(() => [complejos[0], complejos[1]].filter(Boolean), [complejos]);
  const mapCard = mapSel != null ? mapPins[mapSel] : null;

  const complejosFiltrados = useMemo(() => {
    const q = normalizar(query);
    const rapidos = complejos.filter((c) => {
      if (q && !normalizar(c.nombre).includes(q)) return false;
      if (soloFutbol7 && !c.tipos.includes('Fútbol 7')) return false;
      if (hasta30k && (c.desde == null || c.desde > 30000)) return false;
      return true;
    });
    return aplicarFiltros(rapidos, filtros, posicion);
  }, [complejos, query, soloFutbol7, hasta30k, filtros, posicion]);
  const filtrosActivos = contarFiltrosActivos(filtros);
  const conteoZonas = useMemo(() => conteoPorZona(complejos), [complejos]);

  // «Juega hoy» sale de los MISMOS recintos que la lista: antes ignoraba los
  // filtros y con «Hasta $30.000» seguía ofreciendo una hora de $45.000.
  const horasHoy = useMemo(() => horasLibresDeHoy(complejosFiltrados), [complejosFiltrados]);

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={{ paddingTop: 8 }}>
        <BarraDelPartido navigation={navigation} />
      </View>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: 112 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <BrandMark />
          <View style={styles.headerAcciones}>
            <ClubHeaderButton />
            <WalletButton />
            <NotificationBell />
          </View>
        </View>

        {recintos.length > 0 || autorizacion ? (
          <Card onPress={irAlRecinto} style={styles.recintoCard}>
            <View style={styles.recintoFila}>
              <View style={styles.recintoIcono}>
                <Building2 color={C.green} size={18} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.recintoNombre} numberOfLines={1}>
                  {recintos.length === 0
                    ? 'Crear mi recinto'
                    : recintos.length === 1 ? recintos[0].nombre : `${recintos.length} recintos`}
                </Text>
                <Text style={styles.recintoSub} numberOfLines={1}>
                  {recintos.length === 0
                    ? 'Tu autorización está lista'
                    : recintos.length === 1
                    ? [
                        reservasHoy === null
                          ? null
                          : reservasHoy === 1 ? '1 reserva hoy' : `${reservasHoy} reservas hoy`,
                        recintos[0].rol === 'dueño' ? 'eres dueño' : 'eres administrador',
                      ].filter(Boolean).join(' · ')
                    : 'Administras más de un recinto'}
                </Text>
              </View>
              <ChevronRight color={C.textSecondary} size={18} strokeWidth={2.2} />
            </View>
          </Card>
        ) : null}

        {/* La forma de volver a lo que uno ya reservó. Va arriba del
            buscador porque quien entra con una reserva hecha viene a mirarla,
            no a buscar otra. */}
        <Card onPress={() => navigation.navigate('MisReservas')} style={styles.recintoCard}>
          <View style={styles.recintoFila}>
            <View style={styles.recintoIcono}>
              <CalendarDays color={C.green} size={18} strokeWidth={2.2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.recintoNombre}>Mis reservas</Text>
              <Text style={styles.recintoSub} numberOfLines={1}>
                {misProximas > 0
                  ? `${misProximas} por jugar`
                  : 'Lo que reservaste, con la hora y cómo llegar'}
              </Text>
            </View>
            <ChevronRight color={C.textSecondary} size={18} strokeWidth={2.2} />
          </View>
        </Card>

        <Text style={styles.h1}>Reserva una cancha</Text>

        {/* Aquí había una fila «Ñuñoa, Santiago · cambiar» escrita a mano para
            todos, con un «cambiar» que sólo decía «Muy pronto». Se quitó el
            2026-11-18: una ubicación falsa y una función de relleno (Apple,
            guía 2.1). Volverá cuando exista la ubicación habitual de verdad. */}

        <View style={styles.searchRow}>
          <Search color={C.textMuted} size={17} strokeWidth={2} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar complejo o cancha…"
            placeholderTextColor={C.textMuted}
            style={styles.searchInput}
          />
        </View>

        <View style={styles.chipsRow}>
          {/* Un día y, si se quiere, una hora: el servidor deja sólo los
              recintos con esa hora libre (reemplaza el chip fijo «Libre hoy»). */}
          <Chip
            label={etiquetaCuando(cuando, hoyISO())}
            icon={CalendarClock}
            active={!!cuando}
            onPress={() => setCuandoOpen(true)}
          />
          <Chip label="Fútbol 7" active={soloFutbol7} onPress={() => setSoloFutbol7((v) => !v)} />
          <Chip label="Hasta $30.000" active={hasta30k} onPress={() => setHasta30k((v) => !v)} />
          <Chip
            label={filtrosActivos ? `Filtros · ${filtrosActivos}` : 'Filtros'}
            icon={SlidersHorizontal}
            active={filtrosActivos > 0}
            onPress={() => setFiltrosOpen(true)}
          />
        </View>

        <View style={styles.segmented}>
          <Pressable
            onPress={() => setVista('lista')}
            style={[styles.segmentBtn, vista === 'lista' && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentLabel, vista === 'lista' && styles.segmentLabelActive]}>Lista</Text>
          </Pressable>
          <Pressable
            onPress={() => setVista('mapa')}
            style={[styles.segmentBtn, vista === 'mapa' && styles.segmentBtnActive]}
          >
            <Text style={[styles.segmentLabel, vista === 'mapa' && styles.segmentLabelActive]}>Mapa</Text>
          </Pressable>
        </View>


        {vista === 'mapa' ? (
          <View style={styles.mapWrap}>
            <View style={styles.mapArt}>
              <View style={styles.mapStreetH} />
              <View style={styles.mapStreetV} />
              <View style={styles.mapUserDot} />

              {mapPins.map((c, i) => {
                const on = mapSel === i;
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => setMapSel(i)}
                    style={[
                      styles.mapPin,
                      i === 0 ? styles.mapPinA : styles.mapPinB,
                      on && styles.mapPinOn,
                    ]}
                  >
                    <View style={styles.mapPinIcon}>
                      <MapPin color={C.green} size={i === 0 ? 18 : 17} strokeWidth={1.9} />
                    </View>
                    <View>
                      <Text style={[styles.mapPinPrecio, i !== 0 && { fontSize: 13.5 }]}>
                        {formatCLP(c.desde)}
                      </Text>
                      <Text style={styles.mapPinMeta}>
                        {[c.reseñas > 0 ? `★ ${Number(c.rating).toFixed(1)}` : null, c.proximaHoraLibre]
                          .filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {mapCard ? (
              <View style={styles.mapPreview}>
                <Foto
                  uri={mapCard.fotoUrl}
                  style={styles.mapPreviewPhoto}
                  iconSize={20}
                  alt={`Foto de ${mapCard.nombre}`}
                >
                  <View style={styles.mapPreviewRating}>
                    <Text style={styles.mapPreviewRatingText}>
                      {mapCard.reseñas > 0 ? `★ ${Number(mapCard.rating).toFixed(1)}` : 'nuevo'}
                    </Text>
                  </View>
                </Foto>
                <View style={styles.mapPreviewBody}>
                  <Pressable onPress={() => goComplejo(mapCard.id)} style={styles.mapPreviewTitleRow}>
                    <Text style={styles.mapPreviewNombre} numberOfLines={1}>{mapCard.nombre}</Text>
                    <ShieldCheck color={C.green} size={15} strokeWidth={2.1} />
                    <Text style={styles.mapPreviewPrecioBig}>{formatCLP(mapCard.desde)}</Text>
                  </Pressable>
                  <Text style={styles.mapPreviewMeta} numberOfLines={1}>
                    {[mapCard.sector,
                      mapCard.distanciaKm != null ? `${mapCard.distanciaKm} km` : null,
                      mapCard.tipos.join(' y ')].filter(Boolean).join(' · ')}
                  </Text>
                  <View style={styles.mapPreviewTags}>
                    {mapCard.tipos.slice(0, 3).map((t) => (
                      <Badge key={t} label={t} tone="neutral" />
                    ))}
                  </View>
                  {mapCard.proximaHoraLibre ? (
                    <>
                      <Text style={styles.mapPreviewLabel}>HOY, ÚLTIMAS HORAS LIBRES</Text>
                      <View style={styles.mapPreviewHoraChip}>
                        <Text style={styles.mapPreviewHoraChipText}>{mapCard.proximaHoraLibre}</Text>
                      </View>
                    </>
                  ) : null}
                  <Pressable
                    onPress={() => goComplejo(mapCard.id)}
                    style={({ pressed }) => [styles.mapPreviewCta, pressed && { opacity: 0.9 }]}
                  >
                    <Text style={styles.mapPreviewCtaText}>Ver disponibilidad</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.mapEmptyCard}>
                <MapPin color={C.green} size={18} strokeWidth={1.9} />
                <Text style={styles.mapEmptyText}>
                  Toca un complejo del mapa para ver sus fotos, servicios y horas libres antes de entrar.
                </Text>
              </View>
            )}
          </View>
        ) : (
          <>
            {/* «Juega hoy» es de hoy: con otro día elegido, la lista ya trae esa hora. */}
            {!cuando && horasHoy.length > 0 ? (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionLabel}>JUEGA HOY · HORAS LIBRES</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horasScroll}>
                  {horasHoy.map((h) => (
                    <Card key={h.id} style={styles.horaCard}>
                      <View style={styles.horaTopRow}>
                        <Text style={styles.horaTime}>{h.hora}</Text>
                        <Text style={styles.horaHoy}>· hoy</Text>
                      </View>
                      <Text style={styles.horaNombre} numberOfLines={1}>{h.nombre}</Text>
                      <Text style={styles.horaMeta} numberOfLines={1}>{h.meta}</Text>
                      <View style={styles.horaBottomRow}>
                        <Text style={styles.horaPrecio}>{formatCLP(h.precio)}</Text>
                        <Pressable
                          onPress={() => goComplejo(h.complejoId)}
                          style={({ pressed }) => [styles.horaReservarBtn, pressed && { opacity: 0.85 }]}
                        >
                          <Text style={styles.horaReservarText}>Reservar</Text>
                        </Pressable>
                      </View>
                    </Card>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionLabel}>COMPLEJOS CERCA DE TI</Text>
              </View>

              {loading ? (
                <Text style={styles.loadingText}>Buscando complejos…</Text>
              ) : complejosFiltrados.length === 0 ? (
                <Text style={styles.loadingText}>
                  {cuando && complejos.length === 0
                    ? 'Ningún recinto tiene esa hora libre. Prueba otra hora u otro día.'
                    : 'Ningún complejo calza con estos filtros.'}
                </Text>
              ) : (
                <View style={{ gap: 11 }}>
                  {complejosFiltrados.map((c) => (
                    <ComplejoCard key={c.id} complejo={c} conHoraElegida={!!cuando?.hora} onPress={() => goComplejo(c.id)} />
                  ))}
                </View>
              )}
            </View>

            {recintos.length === 0 ? <InvitacionRecinto solicitud={solicitud} navigation={navigation} /> : null}
          </>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      <CuandoSheet
        visible={cuandoOpen}
        onClose={() => setCuandoOpen(false)}
        hoy={hoyISO()}
        cuando={cuando}
        onAplicar={setCuando}
      />

      <FiltrosSheet
        visible={filtrosOpen}
        onClose={() => setFiltrosOpen(false)}
        filtros={filtros}
        onFiltros={setFiltros}
        estadoUbicacion={estadoUbicacion}
        onPedirUbicacion={pedirUbicacion}
        conteo={conteoZonas}
        onLimpiar={() => setFiltros(FILTROS_INICIALES)}
        resultCount={complejosFiltrados.length}
      />
    </SafeAreaView>
  );
}

/**
 * La invitación del final de la lista (reemplaza el aviso muerto que estaba
 * acá antes: decía «¿Administras un complejo?» y no llevaba a ninguna parte).
 *
 * SOLO PARA QUIEN NO ADMINISTRA NINGUNO. A quien ya tiene su recinto se le
 * muestra arriba el acceso a su panel; invitarlo a sumarlo otra vez sería
 * ofrecerle algo que ya hizo.
 *
 * CON UNA SOLICITUD PENDIENTE HAY DOS BOTONES, NO UNO. Antes había uno solo
 * que decía «mandar otra solicitud» para las dos cosas, y eran cosas
 * distintas: CORREGIR la que ya mandó y SUMAR otro recinto. Peor, sólo una de
 * las dos funcionaba — volver a mandar el mismo recinto devolvía la solicitud
 * vieja sin pisar ningún dato, así que la corrección se perdía en silencio
 * después de llenar el formulario entero. La migración 120 abrió la puerta
 * que faltaba; acá se separan para que nadie tenga que adivinar cuál es cuál.
 *
 * «Corregir» va PRIMERO porque es lo que quiere casi todo el mundo que está
 * esperando respuesta: tener dos recintos es la excepción.
 */
function InvitacionRecinto({ solicitud, navigation }) {
  const pendiente = !!solicitud;
  return (
    <Card style={styles.invitacionCard}>
      <View style={styles.invitacionFila}>
        <View style={styles.invitacionIcono}>
          <Handshake color={C.green} size={19} strokeWidth={2.1} />
        </View>
        <Text style={styles.invitacionTitulo}>
          {pendiente ? 'Tu solicitud está con nosotros' : '¿Tienes un recinto?'}
        </Text>
      </View>
      <Text style={styles.invitacionTexto}>
        {pendiente
          ? `Recibimos ${solicitud.nombre_recinto} y la estamos revisando. Te vamos a llamar al número que `
            + 'dejaste para ver horarios, precios y canchas.'
          : 'Súmalo a FutFinder y aparece en este buscador. Recibes las reservas pagadas por la app, con '
            + 'tu agenda, tus horarios y tus precios en un panel propio. Publicar tu recinto no te cuesta '
            + 'nada ni tiene mensualidad: recibes el precio completo y el cargo por servicio lo paga el jugador.'}
      </Text>
      {pendiente ? (
        <View style={{ gap: 10, marginTop: 14 }}>
          {/* Cada botón dice qué hace con la solicitud que YA está esperando:
              uno la cambia, el otro no la toca. */}
          <Button
            label="Corregir mi solicitud"
            variant="secondary"
            onPress={() => navigation.navigate('SolicitudRecinto', { corregir: solicitud })}
          />
          <Button
            label="Sumar otro recinto"
            variant="secondary"
            onPress={() => navigation.navigate('SolicitudRecinto')}
          />
          <Text style={styles.invitacionAyuda}>
            Corregir cambia los datos de {solicitud.nombre_recinto}. Sumar otro deja esa solicitud
            como está y empieza una nueva.
          </Text>
        </View>
      ) : (
        <Button
          label="Quiero sumar mi recinto"
          variant="secondary"
          style={{ marginTop: 14 }}
          onPress={() => navigation.navigate('SolicitudRecinto')}
        />
      )}
    </Card>
  );
}

function ComplejoCard({ complejo, onPress, conHoraElegida = false }) {
  return (
    <Card padded={false} onPress={onPress} radius={R.hero}>
      <Foto
        uri={complejo.fotoUrl}
        style={styles.photoPlaceholder}
        alt={`Foto de ${complejo.nombre}`}
      >
        {complejo.desde != null ? (
          // Abajo a la izquierda y no centrada: con foto, una insignia en el
          // medio parece un error de maquetación; sin foto, acompaña al ícono.
          <View style={styles.photoBadge}>
            <Badge label={`Desde ${formatCLP(complejo.desde)}`} tone="neutral" />
          </View>
        ) : null}
      </Foto>
      <View style={styles.complejoBody}>
        <View style={styles.complejoTopRow}>
          {/* Un recinto recién publicado no tiene calificaciones, y sin
              permiso de ubicación no hay distancia. Se omiten en vez de
              mostrar «★ null» o «null km». */}
          {complejo.reseñas > 0 ? (
            <View style={styles.ratingRow}>
              <Star color={C.amber} size={13} strokeWidth={0} fill={C.amber} />
              <Text style={styles.ratingText}>{Number(complejo.rating).toFixed(1)}</Text>
            </View>
          ) : (
            <Text style={styles.distText}>Sin calificaciones</Text>
          )}
          {complejo.distanciaKm != null ? (
            <Text style={styles.distText}>{complejo.distanciaKm} km</Text>
          ) : null}
        </View>
        <Text style={styles.complejoNombre}>{complejo.nombre}</Text>
        <Text style={styles.complejoSector}>{complejo.sector}</Text>
        <View style={styles.tiposRow}>
          {complejo.tipos.map((t) => (
            <Badge key={t} label={t} tone="neutral" />
          ))}
        </View>
        {complejo.proximaHoraLibre ? (
          <Text style={styles.proximaHora}>{conHoraElegida ? 'libre' : 'próxima'} {complejo.proximaHoraLibre}</Text>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  recintoCard: { marginBottom: 16, borderColor: C.greenDeepBorder },
  recintoFila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  recintoIcono: {
    width: 38, height: 38, borderRadius: 13,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  recintoNombre: { fontFamily: F.bold, fontSize: 14.5, color: C.textPrimary },
  recintoSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },

  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingTop: 4 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  headerAcciones: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  h1: { fontFamily: F.extraBold, fontSize: 25, color: C.textPrimary, marginTop: 4, letterSpacing: -0.4 },


  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    borderRadius: R.row,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    marginTop: 14,
  },
  searchInput: { flex: 1, fontFamily: F.medium, fontSize: 14, color: C.textPrimary, padding: 0 },

  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },

  segmented: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    padding: 3,
    marginTop: 16,
  },
  segmentBtn: { flex: 1, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: R.row - 3 },
  segmentBtnActive: { backgroundColor: C.surfaceAlt },
  segmentLabel: { fontFamily: F.bold, fontSize: 13, color: C.textSecondary },
  segmentLabelActive: { color: C.textPrimary },


  mapWrap: { marginTop: 16 },
  mapArt: {
    height: 260,
    borderRadius: 24,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: '#0B0E0B',
    overflow: 'hidden',
  },
  mapStreetH: {
    position: 'absolute', left: -20, top: 100, width: 430, height: 10,
    backgroundColor: '#101510', transform: [{ rotate: '-8deg' }],
  },
  mapStreetV: {
    position: 'absolute', left: 90, top: -20, width: 10, height: 300,
    backgroundColor: '#101510', transform: [{ rotate: '6deg' }],
  },
  mapUserDot: {
    position: 'absolute', left: 46, top: 170, width: 12, height: 12, borderRadius: 999,
    backgroundColor: '#7FA9FF', shadowColor: '#7FA9FF', shadowOpacity: 0.5, shadowRadius: 10, elevation: 3,
  },
  mapPin: {
    position: 'absolute',
    flexDirection: 'row', alignItems: 'center', gap: 8,
    height: 42, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.green,
    shadowColor: C.green, shadowOpacity: 0.35, shadowRadius: 12, elevation: 4,
  },
  mapPinA: { left: 16, top: 54 },
  mapPinB: { left: 150, top: 150, height: 40 },
  mapPinOn: { borderWidth: 2, borderColor: C.textPrimary },
  mapPinIcon: {
    width: 26, height: 26, borderRadius: 999, backgroundColor: C.textOnGreen,
    alignItems: 'center', justifyContent: 'center',
  },
  mapPinPrecio: { fontFamily: F.extraBold, fontSize: 14, color: C.textOnGreen },
  mapPinMeta: { fontFamily: F.bold, fontSize: 9.5, color: 'rgba(6,19,10,0.66)', marginTop: 2 },

  mapPreview: {
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
    borderBottomLeftRadius: 24, borderBottomRightRadius: 24, overflow: 'hidden',
  },
  mapPreviewPhoto: {
    // Igual que la del listado: 110 de alto daba 3,18:1, todavía peor.
    aspectRatio: PROPORCION_PORTADA, backgroundColor: C.surfaceAlt, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  mapPreviewRating: {
    position: 'absolute', left: 12, top: 12, height: 24, paddingHorizontal: 9, borderRadius: 999,
    backgroundColor: 'rgba(8,10,8,0.82)', borderWidth: 1, borderColor: C.border, justifyContent: 'center',
  },
  mapPreviewRatingText: { fontFamily: F.bold, fontSize: 11, color: C.textPrimary },
  mapPreviewBody: { padding: 14 },
  mapPreviewTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  mapPreviewNombre: { flex: 1, fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  mapPreviewPrecioBig: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  mapPreviewMeta: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 5 },
  mapPreviewTags: { flexDirection: 'row', gap: 6, marginTop: 11, flexWrap: 'wrap' },
  mapPreviewLabel: { fontFamily: F.bold, fontSize: 10, letterSpacing: 1.4, color: C.textSecondary, marginTop: 14, marginBottom: 9 },
  mapPreviewHoraChip: {
    height: 42, borderRadius: 13, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16,
  },
  mapPreviewHoraChipText: { fontFamily: F.extraBold, fontSize: 13.5, color: C.textOnGreen },
  mapPreviewCta: {
    height: 46, borderRadius: 15, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center', marginTop: 12,
  },
  mapPreviewCtaText: { fontFamily: F.extraBold, fontSize: 13.5, color: C.textOnGreen },

  mapEmptyCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 20,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
    borderBottomLeftRadius: 24, borderBottomRightRadius: 24,
  },
  mapEmptyText: { flex: 1, fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary },

  section: { marginTop: 24 },
  sectionHeader: { marginBottom: 12 },
  sectionLabel: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 1.5, color: C.textSecondary },
  loadingText: { fontFamily: F.medium, fontSize: 13, color: C.textMuted },

  horasScroll: { gap: 10, paddingRight: 4 },
  horaCard: { width: 196 },
  horaTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  horaTime: { fontFamily: F.extraBold, fontSize: 15, color: C.green },
  horaHoy: { fontFamily: F.semiBold, fontSize: 12, color: C.textSecondary },
  horaNombre: { fontFamily: F.bold, fontSize: 14.5, color: C.textPrimary, marginTop: 10, letterSpacing: -0.1 },
  horaMeta: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 3 },
  horaBottomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  horaPrecio: { fontFamily: F.extraBold, fontSize: 13.5, color: C.textPrimary },
  horaReservarBtn: {
    height: 34, paddingHorizontal: 14, borderRadius: 12,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  horaReservarText: { fontFamily: F.extraBold, fontSize: 12.5, color: C.green },

  photoPlaceholder: {
    // 16:9 y no una altura fija. Con `height: 130` la caja quedaba en 2,69:1
    // sobre una tarjeta de 350 de ancho, y ninguna cámara de teléfono da algo
    // parecido: de una foto 4:3 se veía la mitad del alto, y de una sacada de
    // pie, un 28 %. Es la misma proporción en la que se recorta al subir, así
    // que ahora se ve la foto completa.
    aspectRatio: PROPORCION_PORTADA,
    backgroundColor: C.surfaceAlt,
    borderTopLeftRadius: R.hero,
    borderTopRightRadius: R.hero,
    // Sin esto la foto se sale por las esquinas redondeadas.
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  photoBadge: { position: 'absolute', left: 12, bottom: 12 },
  complejoBody: { padding: 16 },
  complejoTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  ratingText: { fontFamily: F.bold, fontSize: 12.5, color: C.textPrimary },
  distText: { fontFamily: F.medium, fontSize: 12, color: C.textMuted },
  complejoNombre: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary, marginTop: 6 },
  complejoSector: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, marginTop: 2 },
  tiposRow: { flexDirection: 'row', gap: 6, marginTop: 10 },
  proximaHora: { fontFamily: F.semiBold, fontSize: 12, color: C.textMuted, marginTop: 10 },

  invitacionCard: { marginTop: 18 },
  invitacionFila: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  invitacionIcono: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  invitacionTitulo: { flex: 1, fontFamily: F.extraBold, fontSize: 15.5, color: C.textPrimary },
  invitacionTexto: {
    fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary,
    lineHeight: 18.5, marginTop: 11,
  },
  // Debajo de los dos botones y más chica: explica la diferencia a quien
  // dudó, sin repetírsela a quien ya sabe cuál quiere.
  invitacionAyuda: {
    fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary,
    lineHeight: 16.5, marginTop: 2,
  },
});
