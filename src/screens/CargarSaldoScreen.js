import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator, AppState, Linking, TextInput, Pressable, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CommonActions, useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, CheckCircle2, Clock, AlertTriangle, ShieldCheck } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { IconButton, Card, Button, StickyFooter, NoticeCard } from '../components/reservas/ui';
import { limitesDeCarga, iniciarCargaSaldo, estadoDeCarga, estadoDePago } from '../services/pagos';
import { sigueEsperando, esperaSiguiente, seAcaboLaEspera } from '../utils/pagosCliente';
import {
  comoCupo, montosRapidos, montoDeTexto, motivoDeMonto, motivoSinCupo, resumenDeLimites,
  faseDeCarga, faseDeCargaParaReserva, textoDeFaseDeCarga, accionDeFaseDeCarga, faseAlFallarLaCarga,
  siguienteFaseDeCarga,
} from '../utils/cargaSaldo';
import { formatCLP } from '../services/reservasRules';
import { irAPestana } from '../utils/navigation';

/**
 * Abre la ventana de Flow. Devuelve `false` si no se pudo.
 *
 * EN LA WEB SE ABRE A MANO. `Linking.openURL` de react-native-web llama a
 * `window.open(…, 'noopener')`, que devuelve `null` SIEMPRE, y nunca falla:
 * un popup bloqueado (Safari en iPhone bloquea todo `window.open` que no sale
 * directo de un toque, y acá va después de esperar al servidor) pasaba por
 * abierto y la persona quedaba esperando una ventana que no existía. Sin
 * `noopener` el `null` sí significa «bloqueado», y se corta el `opener` a mano.
 */
async function abrirPago(url) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const ventana = window.open(url, '_blank');
    if (!ventana) return false;
    try { ventana.opener = null; } catch { /* da lo mismo */ }
    return true;
  }
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** Un id de pago que vino en la ruta (de «Mi saldo» o de `flow-retorno`). */
function pagoDeLaRuta(params) {
  const id = params?.pagoId;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/**
 * Cargar saldo con tarjeta.
 *
 * DOS PASOS: elegir el monto, y después el cobro (igual que el pago de una
 * reserva). La pantalla no acredita nada ni sabe si se pagó: abre la ventana
 * de Flow y después pregunta cómo quedó la fila del pago, que la escribe el
 * aviso firmado del proveedor. El saldo lo suma el servidor y se lee del
 * libro en la pantalla anterior.
 *
 * TAMBIÉN ES EL «PAGAR CON TARJETA» DE UNA RESERVA (migración 222). Con
 * `route.params.reservaId` no se elige monto: el servidor calcula lo que falta
 * para pagar esa reserva, la tarjeta lo carga al saldo y la reserva se paga
 * desde el saldo en el mismo paso. Si la hora ya no está, el dinero queda en el
 * saldo y se dice así; no hay nada que devolver.
 *
 * LOS LÍMITES SE LEEN, NO SE DECIDEN. Mínimo, máximo, tope de saldo y tope
 * del día salen de la base (migración 219). Lo que acá se valida sólo evita
 * mandar a alguien a pagar algo que el servidor va a rechazar.
 */
export default function CargarSaldoScreen({ navigation, route }) {
  const paraReserva = route?.params?.reservaId || null;
  // Sin `resumen` también vive: en la web no viaja en la URL (direcciones.js)
  // y al recargar la tarjeta del recinto simplemente no se muestra.
  const resumen = route?.params?.resumen || null;
  // MODO SEGUIMIENTO. Con `pagoId` la pantalla sólo consulta cómo quedó ESE
  // cobro y nunca arma otro: así llegan «Mi saldo» (carga en proceso),
  // `flow-retorno` y una recarga de la web (auditoría 2026-12-20, D7/D8/D11).
  const pagoInicial = pagoDeLaRuta(route?.params);
  const [cupo, setCupo] = useState(null);
  const [leyendo, setLeyendo] = useState(true);
  const [texto, setTexto] = useState('');
  const [errorDeMonto, setErrorDeMonto] = useState(null);
  const [iniciando, setIniciando] = useState(false);

  // null = todavía eligiendo el monto; 'preparando'... = ya hay un cobro.
  const faseInicial = pagoInicial ? 'esperando' : (paraReserva ? 'preparando' : null);
  const [fase, setFase] = useState(faseInicial);
  const [mensaje, setMensaje] = useState(null);
  const [dePrueba, setDePrueba] = useState(false);
  // `urlPago`: la ventana de Flow de este cobro, para volver a abrirla.
  // `enlace`: la misma, cuando abrirla sola falló (popup bloqueado).
  const [urlPago, setUrlPago] = useState(null);
  const [enlace, setEnlace] = useState(null);
  const [abandonada, setAbandonada] = useState(false);
  // El monto del cobro según el servidor (con reserva no hay monto escrito).
  const [montoCobro, setMontoCobro] = useState(null);
  // El pago salió pero la reserva no se pudo leer: no se afirma nada de ella.
  const [sinReintento, setSinReintento] = useState(false);
  const [sinReserva, setSinReserva] = useState(false);

  const timer = useRef(null);
  const intento = useRef(0);
  const desde = useRef(pagoInicial ? Date.now() : 0);
  const vivo = useRef(true);
  const faseRef = useRef(faseInicial);
  const pagoId = useRef(pagoInicial);
  // Doble toque: un estado no alcanza a bloquear dos toques en el mismo
  // frame, y cada uno abría su ventana de Flow (D12).
  const cobrando = useRef(false);

  const fijarFase = useCallback((f) => { faseRef.current = f; setFase(f); }, []);

  const leerCupo = useCallback(async () => {
    const { data } = await limitesDeCarga();
    if (!vivo.current) return;
    setCupo(comoCupo(data));
    setLeyendo(false);
  }, []);

  useEffect(() => {
    vivo.current = true;
    if (!paraReserva) leerCupo();
    return () => { vivo.current = false; clearTimeout(timer.current); };
  }, [leerCupo, paraReserva]);

  const consultar = useCallback(async () => {
    if (!pagoId.current) return;
    if (paraReserva) {
      // La carga y la reserva se leen juntas: al acreditar, el servidor paga la
      // reserva en la misma transacción, así que no hay estado intermedio.
      const [{ data: pago }, { data: rs }] = await Promise.all([estadoDeCarga(pagoId.current), estadoDePago(paraReserva)]);
      if (!vivo.current || !pago) return;
      if (Number(pago.monto) > 0) setMontoCobro(Number(pago.monto));
      // Pagó y la reserva no se pudo leer: se dice eso, sin inventar que otro
      // grupo se llevó la hora, y se sigue preguntando (D9).
      setSinReserva(pago.estado === 'pagado' && !rs?.reserva?.estado);
      fijarFase(siguienteFaseDeCarga(faseRef.current, faseDeCargaParaReserva(pago, rs?.reserva)));
      return;
    }
    const { data } = await estadoDeCarga(pagoId.current);
    if (!vivo.current || !data) return;
    if (Number(data.monto) > 0) setMontoCobro(Number(data.monto));
    // De «Confirmando con el banco» no se vuelve a «Te llevamos a pagar» (D10).
    fijarFase(siguienteFaseDeCarga(faseRef.current, faseDeCarga(data)));
  }, [fijarFase, paraReserva]);

  /** Vuelve a preguntar hasta que la respuesta deje de poder cambiar. */
  const programar = useCallback(() => {
    clearTimeout(timer.current);
    if (!sigueEsperando(faseRef.current)) return;
    if (seAcaboLaEspera(Date.now() - desde.current)) { setAbandonada(true); return; }
    timer.current = setTimeout(async () => {
      intento.current += 1;
      await consultar();
      programar();
    }, esperaSiguiente(intento.current));
  }, [consultar]);

  /**
   * Empieza a preguntar de nuevo desde cero. A los 5 minutos el sondeo se
   * detiene, y un pago con 3-D Secure puede tardar más: esto lo retoma a mano
   * («Volver a consultar») o al volver a la pantalla (D6).
   */
  const volverAConsultar = useCallback(() => {
    if (!pagoId.current) return;
    clearTimeout(timer.current);
    intento.current = 0;
    desde.current = Date.now();
    setAbandonada(false);
    consultar().then(programar);
  }, [consultar, programar]);

  // Al enfocar (y al abrir en modo seguimiento), si el cobro sigue en el aire.
  useFocusEffect(useCallback(() => {
    if (pagoId.current && sigueEsperando(faseRef.current)) volverAConsultar();
  }, [volverAConsultar]));

  // Un enlace (p. ej. `flow-retorno`) puede traer OTRO pago a esta misma
  // pantalla: se sigue ese.
  useEffect(() => {
    if (!pagoInicial || pagoInicial === pagoId.current) return;
    pagoId.current = pagoInicial;
    setEnlace(null);
    setUrlPago(null);
    fijarFase('esperando');
    volverAConsultar();
  }, [pagoInicial, fijarFase, volverAConsultar]);

  // Volver a la app es la mejor señal que hay de que el pago terminó.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (estado) => {
      if (estado !== 'active' || !sigueEsperando(faseRef.current)) return;
      if (faseRef.current === 'pagando') fijarFase('esperando');
      intento.current = 0;
      setAbandonada(false);
      if (!desde.current) desde.current = Date.now();
      consultar().then(programar);
    });
    return () => sub.remove();
  }, [consultar, programar, fijarFase]);

  const monto = montoDeTexto(texto);
  const rapidos = montosRapidos(cupo);
  const sinCupo = cupo && cupo.puedeCargarHasta < cupo.minimo;

  const elegir = (m) => { setTexto(String(m)); setErrorDeMonto(null); };

  const cobrar = async () => {
    if (cobrando.current) return;
    if (!paraReserva) {
      const motivo = motivoDeMonto(monto, cupo);
      if (motivo) { setErrorDeMonto(motivo); return; }
    }
    cobrando.current = true;
    try {
      await armarCobro();
    } finally {
      cobrando.current = false;
    }
  };

  const armarCobro = async () => {
    setIniciando(true);
    setErrorDeMonto(null);
    setMensaje(null);
    const { data, error } = await iniciarCargaSaldo(monto, paraReserva);
    if (!vivo.current) return;
    setIniciando(false);
    if (error) {
      // «No hay pasarela» y «está en pausa» son pantallas aparte; lo demás
      // (un tope, un monto) se dice junto al monto, donde se puede corregir.
      if (data?.configurada === false || data?.pausada === true) {
        fijarFase(faseAlFallarLaCarga(data));
      } else if (paraReserva) {
        // Sin pantalla de monto donde corregir: se dice el motivo y se vuelve.
        setMensaje(error.message);
        // El saldo ya alcanza o ya está pagada: reintentar contestaría lo
        // mismo para siempre. Se ofrece ir a la reserva (segunda inspección, R4).
        // Igual si el recinto apagó la cancha (migración 229).
        setSinReintento(data?.codigo === 'saldo_alcanza' || data?.codigo === 'cancha_no_disponible'
          || /ya est[aá] pagada/i.test(error.message));
        fijarFase('error');
      } else {
        setErrorDeMonto(error.message);
        leerCupo();
      }
      return;
    }
    pagoId.current = data.pagoId;
    if (Number(data?.monto) > 0) setMontoCobro(Number(data.monto));
    // El pago queda en la ruta: en la web va a la URL, y recargar retoma este
    // cobro en vez de pedir otro (D11).
    navigation.setParams({ pagoId: data.pagoId });
    setDePrueba(data?.ambiente === 'sandbox');
    desde.current = Date.now();
    intento.current = 0;
    setAbandonada(false);
    // El intento anterior ya se había cobrado y el aviso todavía no llegaba:
    // no hay a dónde mandar a pagar; se espera a que el saldo se vea.
    if (data?.yaPagado) {
      fijarFase('esperando');
      consultar().then(programar);
      return;
    }
    fijarFase('pagando');
    setUrlPago(data.url);
    // El cobro EXISTE en el proveedor: si la ventana no abrió no se declara
    // fallido, se deja el botón para abrirla con un toque.
    setEnlace((await abrirPago(data.url)) ? null : data.url);
    programar();
  };

  /** Desde un toque directo, que el navegador no bloquea. */
  const abrirDeNuevo = async () => {
    if (!urlPago) return;
    setEnlace((await abrirPago(urlPago)) ? null : urlPago);
  };

  // Para pagar una reserva no hay monto que elegir: se arma el cobro al abrir.
  // Con `pagoId` ya hay uno (se recargó la web o se volvió de Flow): se sigue.
  useEffect(() => {
    if (paraReserva && !pagoInicial) cobrar();
    // Una sola vez, al abrir la pantalla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sin pila debajo (se llegó por enlace o se recargó la web) «atrás» no
  // tiene adónde ir: se cae en «Mi saldo».
  const salir = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace('Saldo');
  };

  // «Ver mi reserva» reemplaza el pago ya cerrado: apilar Mis reservas encima
  // dejaba «atrás» en «La cancha es tuya» (B4). Se conserva la `Main` de abajo.
  const verMiReserva = () => {
    navigation.dispatch((state) => {
      const i = state.routes.findIndex((r) => r.name === 'Main');
      const routes = [...(i >= 0 ? state.routes.slice(0, i + 1) : []), { name: 'MisReservas' }];
      return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
    });
  };

  // ── El cobro en curso ─────────────────────────────────────────
  if (fase) {
    const t = textoDeFaseDeCarga(fase);
    const accion = sinReintento && fase === 'error'
      ? { accion: 'reserva', label: 'Ir a Mis reservas' }
      : accionDeFaseDeCarga(fase);
    const esperando = sigueEsperando(fase);
    const exito = fase === 'cargada' || fase === 'confirmada';
    const Icono = exito ? CheckCircle2 : esperando ? Clock : AlertTriangle;
    const color = exito ? C.green : esperando ? C.textSecondary : C.textAmber;
    const montoVisible = montoCobro || monto;
    const ejecutar = () => {
      if (accion?.accion === 'reserva') {
        verMiReserva();
      } else if (accion?.accion === 'buscar') {
        irAPestana(navigation, 'ReservasTab');
      } else if (accion?.accion === 'reintentar') {
        // Con reserva no hay monto que elegir: se vuelve a armar el cobro
        // (antes caía en `goBack` y «Intentar de nuevo» no reintentaba, D2).
        clearTimeout(timer.current);
        pagoId.current = null;
        navigation.setParams({ pagoId: undefined });
        setEnlace(null);
        setUrlPago(null);
        setMontoCobro(null);
        setSinReserva(false);
        setAbandonada(false);
        setMensaje(null);
        if (paraReserva) {
          fijarFase('preparando');
          cobrar();
        } else {
          fijarFase(null);
          leerCupo();
        }
      } else {
        salir();
      }
    };
    const yaPague = () => {
      fijarFase('esperando');
      volverAConsultar();
    };
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          {/* Siempre hay salida, también mientras se espera al banco: el cobro
              se sigue desde «Mi saldo» (D5). */}
          <IconButton icon={ArrowLeft} onPress={salir} accessibilityLabel="Volver" />
          <Text style={styles.headerTitle}>{paraReserva ? 'Pago de la reserva' : 'Cargar saldo'}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <Card>
            <View style={styles.estadoFila}>
              {esperando
                ? <ActivityIndicator color={C.green} />
                : <Icono color={color} size={26} strokeWidth={2.2} />}
              <Text style={[styles.estadoTitulo, { color }]}>{t.titulo}</Text>
            </View>
            <Text style={styles.estadoCuerpo}>{t.cuerpo}</Text>
            {mensaje ? <Text style={styles.estadoDetalle}>{mensaje}</Text> : null}
            {montoVisible ? <Text style={styles.estadoDetalle}>Monto: {formatCLP(montoVisible)}</Text> : null}
          </Card>

          {sinReserva ? (
            <NoticeCard tone="warning">
              Tu pago salió, pero no pudimos revisar cómo quedó la reserva. Seguimos intentando; también
              puedes verla en «Mis reservas».
            </NoticeCard>
          ) : null}

          {paraReserva && resumen ? (
            <Card style={{ paddingVertical: 6, paddingHorizontal: 16 }}>
              {[['Recinto', resumen.recinto], ['Cancha', resumen.cancha], ['Cuándo', resumen.cuando]]
                .filter(([, v]) => !!v).map(([k, v]) => (
                  <View key={k} style={styles.resumenFila}>
                    <Text style={styles.resumenK}>{k}</Text>
                    <Text style={styles.resumenV} numberOfLines={1}>{v}</Text>
                  </View>
                ))}
            </Card>
          ) : null}

          {enlace ? (
            <NoticeCard tone="warning">
              Tu navegador no dejó abrir la ventana de pago. Tócala abajo, en «Abrir la ventana de pago».
            </NoticeCard>
          ) : null}
          {dePrueba ? (
            <NoticeCard tone="warning">
              Pagos en modo de prueba: no se cobra dinero real y el saldo cargado no vale.
            </NoticeCard>
          ) : null}
          {abandonada ? (
            <NoticeCard tone="warning">
              Llevamos varios minutos sin novedades del banco. Eso no quiere decir que el pago haya
              fallado: si salió, tu saldo se va a ver igual y te avisamos. Puedes revisarlo en «Mi saldo».
            </NoticeCard>
          ) : null}
        </ScrollView>
        {accion ? (
          <StickyFooter>
            <Button label={accion.label} onPress={ejecutar} />
          </StickyFooter>
        ) : fase === 'pagando' ? (
          <StickyFooter>
            {urlPago ? <Button label="Abrir la ventana de pago" onPress={abrirDeNuevo} /> : null}
            <View style={urlPago ? { marginTop: 10 } : null}>
              <Button label="Ya terminé de pagar" variant="secondary" onPress={yaPague} />
            </View>
          </StickyFooter>
        ) : fase === 'esperando' ? (
          <StickyFooter>
            {/* Volver de Flow sin pagar dejaba la pantalla sin cómo reabrir el
                cobro (segunda inspección, R3). */}
            {urlPago ? <Button label="Abrir la ventana de pago" onPress={abrirDeNuevo} /> : null}
            <View style={urlPago ? { marginTop: 10 } : null}>
              <Button label="Volver a consultar" variant="secondary" onPress={volverAConsultar} />
            </View>
          </StickyFooter>
        ) : null}
      </SafeAreaView>
    );
  }

  // ── Elegir el monto ───────────────────────────────────────────
  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={salir} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Cargar saldo</Text>
      </View>

      {leyendo ? (
        <View style={styles.center}><ActivityIndicator color={C.green} /></View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Card>
            <Text style={styles.k}>¿Cuánto quieres cargar?</Text>
            <TextInput
              value={texto}
              onChangeText={(t) => { setTexto(t); setErrorDeMonto(null); }}
              placeholder="$0"
              placeholderTextColor={C.textMuted}
              keyboardType="number-pad"
              inputMode="numeric"
              maxLength={9}
              style={styles.input}
              accessibilityLabel="Monto a cargar"
              editable={!sinCupo}
            />
            {rapidos.length ? (
              <View style={styles.chips}>
                {rapidos.map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => elegir(m)}
                    style={[styles.chip, monto === m && styles.chipOn]}
                    accessibilityRole="button"
                    accessibilityLabel={`Cargar ${formatCLP(m)}`}
                  >
                    <Text style={[styles.chipTxt, monto === m && styles.chipTxtOn]}>{formatCLP(m)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {cupo && !sinCupo ? (
              <Text style={styles.nota}>Hoy puedes cargar hasta {formatCLP(cupo.puedeCargarHasta)}.</Text>
            ) : null}
          </Card>

          {sinCupo ? <NoticeCard tone="warning">{motivoSinCupo(cupo)}</NoticeCard> : null}
          {errorDeMonto ? <NoticeCard tone="warning">{errorDeMonto}</NoticeCard> : null}

          <NoticeCard tone="info" icon={ShieldCheck}>
            {cupo
              ? resumenDeLimites(cupo)
              : 'El saldo se usa para pagar reservas y no se retira en dinero.'}
          </NoticeCard>
        </ScrollView>
      )}

      {!leyendo ? (
        <StickyFooter>
          <Button
            label={iniciando ? 'Preparando…' : (monto ? `Pagar ${formatCLP(monto)} con tarjeta` : 'Elige un monto')}
            onPress={cobrar}
            disabled={iniciando || sinCupo || !monto}
          />
        </StickyFooter>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },
  scroll: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 120, gap: 14 },

  k: { fontFamily: F.bold, fontSize: 12.5, color: C.textSecondary, letterSpacing: 0.3 },
  input: {
    fontFamily: F.extraBold, fontSize: 34, color: C.textPrimary, letterSpacing: -0.8,
    marginTop: 8, paddingVertical: 6,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999,
    borderWidth: 1, borderColor: C.dividerInner, backgroundColor: C.bg,
  },
  chipOn: { borderColor: C.green, backgroundColor: C.green },
  chipTxt: { fontFamily: F.bold, fontSize: 13, color: C.textPrimary },
  chipTxtOn: { color: C.bg },
  nota: { fontFamily: F.medium, fontSize: 12, color: C.textMuted, marginTop: 12 },

  estadoFila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  estadoTitulo: { flex: 1, fontFamily: F.extraBold, fontSize: 17, letterSpacing: -0.2 },
  estadoCuerpo: { fontFamily: F.medium, fontSize: 13, lineHeight: 19.5, color: C.textSecondary, marginTop: 11 },
  resumenFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, paddingVertical: 11 },
  resumenK: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13 },
  resumenV: { flexShrink: 1, fontFamily: F.bold, color: C.textPrimary, fontSize: 14, textAlign: 'right' },
  estadoDetalle: { fontFamily: F.semiBold, fontSize: 12, lineHeight: 17, color: C.textMuted, marginTop: 9 },
});
