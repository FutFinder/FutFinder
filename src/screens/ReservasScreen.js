import React, { useMemo, useState, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  Search,
  Star,
  SlidersHorizontal,
  CalendarDays,
  CalendarClock,
  Building2,
  ChevronRight,
  Handshake,
  ArrowLeft,
} from 'lucide-react-native';

import BrandMark from '../components/BrandMark';
import NotificationBell from '../components/NotificationBell';
import WalletButton from '../components/WalletButton';
import FiltrosSheet from '../components/reservas/FiltrosSheet';
import CuandoSheet from '../components/reservas/CuandoSheet';
import { Card, Button, Chip, Badge, Foto, NoticeCard, IconButton } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { listComplejosCerca, listComplejosLibresEn } from '../services/reservas';
import { etiquetaCuando } from '../utils/cuandoReservar';
import { formatCLP } from '../services/reservasRules';
import { misRecintos, agendaDelDia, miAutorizacionRecinto } from '../services/recinto';
import { misReservas, cancelarMiReserva } from '../services/reservas';
import { separaReservas, pendientesDeArmar, puedeRetomarPago } from '../utils/misReservas';
import ReservaPendiente from '../components/reservas/ReservaPendiente';
import useConfirmacion from '../components/useConfirmacion';
import useRetomarPago from '../components/reservas/useRetomarPago';
import { useSaldo } from '../contexts/SaldoContext';
import { horasLibresDeHoy } from '../utils/reservasJugador';
import { miSolicitudPendiente } from '../services/solicitudRecinto';
import { resumenDelPanel } from '../utils/recintoAgenda';
import { hoyISO } from '../utils/recintoPantallas';
import { PROPORCION_PORTADA } from '../utils/encuadre';
import BarraDelPartido from '../components/reservas/BarraDelPartido';
import { guardarIntencion, leerIntencion } from '../utils/intencionDeReserva';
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
 * lista de complejos + hoy con horas libres y su hoja de filtros.
 *
 * La vista «Mapa» (pantalla 4) se quitó el 2026-12-07: era una ilustración
 * con dos pines fijos, no un mapa, y no aportaba nada que la lista no diera.
 * Vuelve cuando haya un mapa real (está en el historial de git).
 *
 * `mostrarJuegaHoy`/`mostrarAccesoComplejos` en el prototipo son props del
 * editor de diseño; acá van fijas en `true` (son las que trae el handoff
 * por defecto) hasta que exista una razón real para apagarlas.
 */
export default function ReservasScreen({ navigation, route }) {
  // APILADA (`BuscarRecinto`): la misma búsqueda, abierta encima de la
  // propuesta o del chat de un desafío para elegir cancha (auditoría de
  // flujos, B9). Antes se iba a la pestaña, y llegar a ella cerraba la
  // propuesta y el chat. Apilada sólo busca: lleva «volver» y no muestra lo
  // de la pestaña (reservas pendientes, Mis reservas, el recinto propio).
  const apilada = route?.name === 'BuscarRecinto';
  // Recargar (F5) o abrir el enlace en frío borra la intención, que vive en
  // memoria, y la búsqueda dejaba de saber que era para la propuesta: se
  // reservaba la cancha «normal» y no salía «Usar en la propuesta». La ruta
  // sí trae el desafío (y la modalidad, que viaja en la dirección como
  // `?modalidad=`), así que se reconstruye. Sin título: el aviso cae al
  // texto genérico.
  const desafioDeLaRuta = apilada ? route?.params?.challengeId : null;
  // UNA sola vez al montar: si después la suelta («Soltar el partido»), no
  // se la vuelve a poner en un re-render.
  const intencionRehecha = useRef(false);
  if (desafioDeLaRuta && !intencionRehecha.current) {
    intencionRehecha.current = true;
    if (leerIntencion()?.challengeId !== desafioDeLaRuta) guardarIntencion({
      challengeId: desafioDeLaRuta,
      modalidad: route?.params?.modalidad || null,
    });
  }
  // La barra de pestañas mide 88 más el área segura del teléfono y FLOTA por
  // encima del contenido. Sin este hueco al final, la última tarjeta —la
  // invitación al recinto— queda cortada y su botón no se alcanza a tocar.
  // Un número fijo no sirve: en un teléfono con muesca el área segura son 34
  // puntos más y volvería a taparse.
  const insets = useSafeAreaInsets();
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
  const complejosRef = useRef(complejos);
  complejosRef.current = complejos;
  const claveListaRef = useRef(null);
  const [loading, setLoading] = useState(true);
  // Si la lista no se pudo pedir, se dice eso y se ofrece reintentar: antes
  // un corte de red se leía «Ningún complejo calza con estos filtros».
  const [errorLista, setErrorLista] = useState(false);
  const [intento, setIntento] = useState(0);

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
        // Al volver a la pestaña con la lista ya a la vista se refresca en
        // silencio: antes cada vuelta la cambiaba por «Buscando complejos…».
        // Con otra hora u otra posición sí: es otra lista.
        const clave = JSON.stringify([cuando, posicion]);
        if (complejosRef.current.length === 0 || claveListaRef.current !== clave) setLoading(true);
        claveListaRef.current = clave;
        // Con la posición, el servidor devuelve la distancia de cada uno.
        const coords = posicion ? { lat: posicion.lat, lng: posicion.lng } : {};
        const { data: cs, error: e } = cuando
          ? await listComplejosLibresEn({ fecha: cuando.fecha, hora: cuando.hora, ...coords })
          : await listComplejosCerca(coords);
        if (!vivo) return;
        setErrorLista(!!e);
        // Con error se conserva lo que ya había: una lista vieja sirve más
        // que una vacía mientras vuelve la señal.
        if (!e) setComplejos(cs || []);
        setLoading(false);
      })();
      return () => { vivo = false; };
    // `intento` va a propósito: «Reintentar» lo sube para volver a pedir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cuando, posicion, intento]),
  );

  // Acceso de administración (artboards 1a y 1b): solo aparece si de verdad
  // administras algún recinto. Con uno se entra directo al panel; con dos o
  // más, a la lista. Es una llamada de más solo para quien administra.
  const [recintos, setRecintos] = useState([]);
  const [misProximas, setMisProximas] = useState(0);
  // Las reservas que se están armando: van arriba, con qué falta y cancelar.
  const [pendientes, setPendientes] = useState([]);
  const [errorPendiente, setErrorPendiente] = useState(null);
  const cancelandoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();
  const { refresh: refrescarSaldo } = useSaldo();
  const [reservasHoy, setReservasHoy] = useState(null);
  // La solicitud sin atender de quien mira, si tiene una: la invitación de
  // abajo cambia de texto en vez de invitar de nuevo a alguien que ya escribió.
  const [solicitud, setSolicitud] = useState(null);
  // La autorización de un solo uso para abrir un recinto (migración 82).
  const [autorizacion, setAutorizacion] = useState(null);
  // Administra, pero el servidor pide los dos pasos: la lista no llega.
  const [recintoPideCodigo, setRecintoPideCodigo] = useState(false);

  useFocusEffect(
    useCallback(() => {
      // Apilada no muestra nada de esto: no se pide.
      if (apilada) return undefined;
      let vivo = true;
      (async () => {
        // Las tres en paralelo: antes iban una tras otra y la tarjeta del
        // recinto aparecía recién cuando terminaba «Mis reservas».
        const [{ data: reservasMias, error: e1 }, { data, error: e2 }, { data: permiso, error: e3 }] = await Promise.all([
          misReservas(60),
          misRecintos(),
          // La autorización manda sobre la invitación: quien ya la tiene no
          // necesita que le expliquen cómo pedir una.
          miAutorizacionRecinto(),
        ]);
        if (!vivo) return;
        // Con un corte de red se conserva lo anterior: antes desaparecían las
        // pendientes y al dueño se le ofrecía registrar su recinto (R8).
        if (!e1) {
          setMisProximas(separaReservas(reservasMias || []).proximas.length);
          setPendientes(pendientesDeArmar(reservasMias || []));
        }
        if (!e3) setAutorizacion(permiso || null);
        setRecintoPideCodigo(!!e2?.pideDosPasos);
        if (e2) return;
        setRecintos(data || []);

        if ((data || []).length === 1) {
          const { data: agenda } = await agendaDelDia(data[0].id, hoyISO());
          if (vivo) setReservasHoy(resumenDelPanel(agenda?.resumen)?.reservasConfirmadas ?? null);
        } else {
          setReservasHoy(null);
        }

        // Solo para quien no administra ninguno NI tiene autorización: al
        // resto no se le muestra la invitación, así que preguntarlo sería
        // una consulta para nada.
        if ((data || []).length === 0 && !permiso) {
          const { data: pendiente } = await miSolicitudPendiente();
          if (vivo) setSolicitud(pendiente);
        }
      })();
      return () => { vivo = false; };
    }, [apilada]),
  );

  // Tras pagar una pendiente con saldo, las tarjetas de arriba y el saldo
  // de la cabecera se ponen al día.
  const alPagarPendiente = useCallback(async () => {
    refrescarSaldo();
    const { data: mias, error } = await misReservas(60);
    if (error) return;
    setPendientes(pendientesDeArmar(mias || []));
    setMisProximas(separaReservas(mias || []).proximas.length);
  }, [refrescarSaldo]);
  const {
    retomar, dialogo: dialogoPago, aviso: avisoPago, setAviso: setAvisoPago,
  } = useRetomarPago(navigation, { alTerminar: alPagarPendiente });

  // «El grupo» es sólo para las divididas. Una «Pago yo todo» a medias se
  // retoma pagando (saldo o cargar lo que falta), y lo demás (una vieja con
  // tarjeta, que ya no se cobra) se ve en Mis reservas, donde se cancela.
  const verPendiente = useCallback((r) => {
    setErrorPendiente(null);
    setAvisoPago(null);
    if ((Number(r.cupos) || 1) > 1) navigation.navigate('ArmarReserva', { reservaId: r.id });
    else if (puedeRetomarPago(r)) retomar(r);
    else navigation.navigate('MisReservas');
  }, [navigation, retomar, setAvisoPago]);

  // Una pendiente se cancela sin plazo: no está confirmada, así que lo que
  // se pagó vuelve entero al saldo en el momento.
  const cancelarPendiente = useCallback((r) => {
    confirmar(
      r.esDesafioClub ? '¿Pedir la cancelación?' : '¿Cancelar esta reserva?',
      r.esDesafioClub
        ? 'Es la cancha de un desafío: le pedimos la cancelación al otro club. La reserva sigue en pie hasta que acepte, y ahí se devuelve lo pagado.'
        : r.listos > 0
        ? 'Lo que se pagó vuelve al saldo de cada uno en el momento, y le avisamos al resto.'
        : 'Nadie pagó todavía, así que no hay nada que devolver.',
      async () => {
        // Guarda de doble toque, y el error a la vista: antes un fallo se
        // tragaba y la tarjeta seguía ahí como si nada.
        if (cancelandoRef.current) return;
        cancelandoRef.current = true;
        setErrorPendiente(null);
        const { data, error } = await cancelarMiReserva(r.id, 'Cancelada por el organizador antes de confirmarse');
        cancelandoRef.current = false;
        if (!data?.ok) {
          setErrorPendiente(data?.reason || error?.message || 'No pudimos cancelar la reserva. Inténtalo de nuevo.');
          return;
        }
        if (data.cancelacion_estado === 'solicitada') {
          setAvisoPago({ tono: 'info', texto: 'Pedimos la cancelación al otro club. Te avisamos en cuanto responda.' });
        }
        // Lo devuelto se ve al tiro en la cabecera, y el conteo de «Mis
        // reservas» deja de contar la cancelada.
        refrescarSaldo();
        const { data: mias } = await misReservas(60);
        setPendientes(pendientesDeArmar(mias || []));
        setMisProximas(separaReservas(mias || []).proximas.length);
      },
      { confirmar: r.esDesafioClub ? 'Pedirla' : 'Cancelar reserva', cancelar: 'No' },
    );
  }, [confirmar, refrescarSaldo, setAvisoPago]);

  const irAlRecinto = useCallback(() => {
    // CON UNA AUTORIZACIÓN SIN USAR SIEMPRE SE VA A LA LISTA, aunque haya un
    // solo recinto: «Crear mi recinto» vive ahí y en ningún otro lado. Sin
    // esto, el permiso para abrir un recinto —que es de un solo uso y se
    // entrega a mano— era INALCANZABLE justo para quien más lo necesita: el
    // dueño recién aprobado, que tiene cero recintos y ninguna tarjeta que
    // tocar. Funcionaba de casualidad solo para quien ya administraba dos.
    if (recintos.length === 1 && !autorizacion && !recintoPideCodigo) {
      navigation.navigate('PanelRecinto', { complejoId: recintos[0].id, nombre: recintos[0].nombre });
    } else {
      navigation.navigate('MisRecintos');
    }
  }, [navigation, recintos, autorizacion, recintoPideCodigo]);

  const goComplejo = useCallback(
    (complejoId, dia = null) => navigation.navigate('ComplejoDetail', {
      complejoId,
      ...(dia?.fecha ? { fecha: dia.fecha } : {}),
      ...(dia?.hora ? { cercaDe: dia.hora } : {}),
    }),
    [navigation]
  );

  const complejosFiltrados = useMemo(() => {
    const q = normalizar(query);
    const rapidos = complejos.filter((c) => {
      if (q && !normalizar(`${c.nombre} ${c.sector || ''}`).includes(q)) return false;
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
        // Apilada no hay barra de pestañas flotando encima.
        contentContainerStyle={[styles.scroll, { paddingBottom: (apilada ? 24 : 112) + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        {apilada ? (
          <View style={styles.headerApilada}>
            <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
            <Text style={styles.headerTitulo}>Elige la cancha</Text>
          </View>
        ) : (
          <View style={styles.header}>
            <BrandMark />
            <View style={styles.headerAcciones}>
              <WalletButton />
              <NotificationBell />
            </View>
          </View>
        )}

        {errorPendiente ? (
          <View style={{ marginBottom: 12 }}>
            <NoticeCard tone="warning">{errorPendiente}</NoticeCard>
          </View>
        ) : avisoPago ? (
          <View style={{ marginBottom: 12 }}>
            <NoticeCard tone={avisoPago.tono}>{avisoPago.texto}</NoticeCard>
          </View>
        ) : null}
        {!apilada && pendientes.map((r) => (
          <ReservaPendiente key={r.id} reserva={r} onVer={verPendiente} onCancelar={cancelarPendiente} />
        ))}

        {!apilada && (recintos.length > 0 || autorizacion || recintoPideCodigo) ? (
          <Card onPress={irAlRecinto} style={styles.recintoCard}>
            <View style={styles.recintoFila}>
              <View style={styles.recintoIcono}>
                <Building2 color={C.green} size={18} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.recintoNombre} numberOfLines={2}>
                  {recintoPideCodigo
                    ? 'Mis recintos'
                    : recintos.length === 0
                    ? 'Crear mi recinto'
                    : recintos.length === 1 ? recintos[0].nombre : `${recintos.length} recintos`}
                </Text>
                <Text style={styles.recintoSub} numberOfLines={1}>
                  {recintoPideCodigo
                    ? 'Confirma que eres tú para entrar'
                    : recintos.length === 0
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
        {apilada ? null : (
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
                  : 'Tus horas y cómo llegar'}
              </Text>
            </View>
            <ChevronRight color={C.textSecondary} size={18} strokeWidth={2.2} />
          </View>
        </Card>
        )}

        {apilada ? null : <Text style={styles.h1}>Reserva una cancha</Text>}

        {/* Aquí había una fila «Ñuñoa, Santiago · cambiar» escrita a mano para
            todos, con un «cambiar» que sólo decía «Muy pronto». Se quitó el
            2026-11-18: una ubicación falsa y una función de relleno (Apple,
            guía 2.1). Volverá cuando exista la ubicación habitual de verdad. */}

        <View style={styles.searchRow}>
          <Search color={C.textMuted} size={17} strokeWidth={2} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar recinto o comuna…"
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
                  <Text style={styles.horaNombre} numberOfLines={2}>{h.nombre}</Text>
                  <Text style={styles.horaMeta} numberOfLines={1}>{h.meta}</Text>
                  <View style={styles.horaBottomRow}>
                    {/* Es lo más barato del recinto, no el precio de esa hora: con
                        tarifas por franja la noche cuesta más que la mañana. */}
                    <View>
                      <Text style={styles.horaDesde}>desde</Text>
                      <Text style={styles.horaPrecio}>{formatCLP(h.precio)}</Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => goComplejo(h.complejoId, { fecha: hoyISO(), hora: h.hora })}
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
            <Text style={styles.sectionLabel}>{posicion ? 'COMPLEJOS CERCA DE TI' : 'COMPLEJOS'}</Text>
          </View>

          {loading ? (
            <Text style={styles.loadingText}>Buscando complejos…</Text>
          ) : errorLista && complejosFiltrados.length === 0 ? (
            <Text style={styles.loadingText}>
              No pudimos cargar los complejos. Revisa tu conexión.{' '}
              <Text style={styles.reintentar} onPress={() => setIntento((n) => n + 1)}>Reintentar</Text>
            </Text>
          ) : complejosFiltrados.length === 0 ? (
            <Text style={styles.loadingText}>
              {cuando && complejos.length === 0
                ? 'Ningún recinto tiene esa hora libre. Prueba otra hora u otro día.'
                : complejos.length === 0
                  // Sin ningún recinto no hay filtro que culpar.
                  ? 'Todavía no hay recintos para reservar en FutFinder.'
                  : 'Ningún complejo calza con estos filtros.'}
            </Text>
          ) : (
            <View style={{ gap: 11 }}>
              {complejosFiltrados.map((c) => (
                <ComplejoCard key={c.id} complejo={c} conHoraElegida={!!cuando?.hora} onPress={() => goComplejo(c.id, cuando)} />
              ))}
            </View>
          )}
        </View>

        {!apilada && recintos.length === 0 && !recintoPideCodigo ? <InvitacionRecinto solicitud={solicitud} navigation={navigation} /> : null}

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
        onLimpiar={() => {
          setFiltros(FILTROS_INICIALES);
          setSoloFutbol7(false);
          setHasta30k(false);
        }}
        resultCount={complejosFiltrados.length}
      />
      {dialogo}
      {dialogoPago}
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
  // Ya hablaron: los datos se corrigen por teléfono, no con el formulario.
  const contactada = solicitud?.estado === 'contactada';
  return (
    <Card style={styles.invitacionCard}>
      <View style={styles.invitacionFila}>
        <View style={styles.invitacionIcono}>
          <Handshake color={C.green} size={19} strokeWidth={2.1} />
        </View>
        <Text style={styles.invitacionTitulo}>
          {contactada ? 'Ya hablamos contigo' : pendiente ? 'Tu solicitud está con nosotros' : '¿Tienes un recinto?'}
        </Text>
      </View>
      <Text style={styles.invitacionTexto}>
        {contactada
          ? `Estamos viendo ${solicitud.nombre_recinto} contigo. Cuando quede lista, te habilitamos para `
            + 'crear tu recinto desde «Mis recintos».'
          : pendiente
          ? `Recibimos ${solicitud.nombre_recinto} y la estamos revisando. Te vamos a llamar al número que `
            + 'dejaste para ver horarios, precios y canchas.'
          : 'Súmalo a FutFinder y aparece en este buscador. Recibes las reservas pagadas por la app, con '
            + 'tu agenda, tus horarios y tus precios en un panel propio. Publicar tu recinto no te cuesta '
            + 'nada ni tiene mensualidad: recibes tu precio menos el costo de la pasarela de pago, y el cargo por servicio lo paga el jugador.'}
      </Text>
      {pendiente ? (
        <View style={{ gap: 10, marginTop: 14 }}>
          {/* Cada botón dice qué hace con la solicitud que YA está esperando:
              uno la cambia, el otro no la toca. */}
          {!contactada ? (
            <Button
              label="Corregir mi solicitud"
              variant="secondary"
              onPress={() => navigation.navigate('SolicitudRecinto', { corregir: solicitud })}
            />
          ) : null}
          <Button
            label="Sumar otro recinto"
            variant="secondary"
            onPress={() => navigation.navigate('SolicitudRecinto')}
          />
          <Text style={styles.invitacionAyuda}>
            {contactada ? '' : `Corregir cambia los datos de ${solicitud.nombre_recinto}. `}Sumar otro deja esa
            solicitud como está y empieza una nueva.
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
  headerApilada: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  headerTitulo: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },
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


  section: { marginTop: 24 },
  sectionHeader: { marginBottom: 12 },
  sectionLabel: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 1.5, color: C.textSecondary },
  reintentar: { fontFamily: F.bold, color: C.green },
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
  horaDesde: { fontFamily: F.medium, fontSize: 10.5, color: C.textSecondary },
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
