import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, ActivityIndicator, AppState, Linking, TextInput, Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, CheckCircle2, Clock, AlertTriangle, ShieldCheck } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { IconButton, Card, Button, StickyFooter, NoticeCard } from '../components/reservas/ui';
import { limitesDeCarga, iniciarCargaSaldo, estadoDeCarga, estadoDePago } from '../services/pagos';
import { sigueEsperando, esperaSiguiente, seAcaboLaEspera } from '../utils/pagosCliente';
import {
  comoCupo, montosRapidos, montoDeTexto, motivoDeMonto, motivoSinCupo, resumenDeLimites,
  faseDeCarga, faseDeCargaParaReserva, textoDeFaseDeCarga, accionDeFaseDeCarga, faseAlFallarLaCarga,
} from '../utils/cargaSaldo';
import { formatCLP } from '../services/reservasRules';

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
  const resumen = route?.params?.resumen || null;
  const [cupo, setCupo] = useState(null);
  const [leyendo, setLeyendo] = useState(true);
  const [texto, setTexto] = useState('');
  const [errorDeMonto, setErrorDeMonto] = useState(null);
  const [iniciando, setIniciando] = useState(false);

  // null = todavía eligiendo el monto; 'preparando'... = ya hay un cobro.
  const [fase, setFase] = useState(paraReserva ? 'preparando' : null);
  const [mensaje, setMensaje] = useState(null);
  const [dePrueba, setDePrueba] = useState(false);
  const [enlace, setEnlace] = useState(null);
  const [abandonada, setAbandonada] = useState(false);

  const timer = useRef(null);
  const intento = useRef(0);
  const desde = useRef(0);
  const vivo = useRef(true);
  const faseRef = useRef(paraReserva ? 'preparando' : null);
  const pagoId = useRef(null);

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
      fijarFase(faseDeCargaParaReserva(pago, rs?.reserva));
      return;
    }
    const { data } = await estadoDeCarga(pagoId.current);
    if (!vivo.current || !data) return;
    fijarFase(faseDeCarga(data));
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
    if (!paraReserva) {
      const motivo = motivoDeMonto(monto, cupo);
      if (motivo) { setErrorDeMonto(motivo); return; }
    }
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
        fijarFase('error');
      } else {
        setErrorDeMonto(error.message);
        leerCupo();
      }
      return;
    }
    pagoId.current = data.pagoId;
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
    try {
      await Linking.openURL(data.url);
    } catch {
      // El cobro EXISTE en el proveedor: no se declara fallido, se deja el
      // enlace a mano.
      setEnlace(data.url);
    }
    programar();
  };

  // Para pagar una reserva no hay monto que elegir: se arma el cobro al abrir.
  useEffect(() => {
    if (paraReserva) cobrar();
    // Una sola vez, al abrir la pantalla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── El cobro en curso ─────────────────────────────────────────
  if (fase) {
    const t = textoDeFaseDeCarga(fase);
    const accion = accionDeFaseDeCarga(fase);
    const esperando = sigueEsperando(fase);
    const exito = fase === 'cargada' || fase === 'confirmada';
    const Icono = exito ? CheckCircle2 : esperando ? Clock : AlertTriangle;
    const color = exito ? C.green : esperando ? C.textSecondary : C.textAmber;
    const ejecutar = () => {
      if (accion?.accion === 'reserva') {
        navigation.navigate('MisReservas');
      } else if (accion?.accion === 'buscar') {
        navigation.navigate('Main', { screen: 'ReservasTab' });
      } else if (accion?.accion === 'reintentar' && !paraReserva) {
        clearTimeout(timer.current);
        pagoId.current = null;
        setEnlace(null);
        fijarFase(null);
        leerCupo();
      } else {
        navigation.goBack();
      }
    };
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          {!esperando ? (
            <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          ) : <View style={{ width: 40 }} />}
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
            {monto ? <Text style={styles.estadoDetalle}>Monto: {formatCLP(monto)}</Text> : null}
          </Card>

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
              No pudimos abrir la ventana de pago. Ábrela desde aquí: {enlace}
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
        ) : null}
      </SafeAreaView>
    );
  }

  // ── Elegir el monto ───────────────────────────────────────────
  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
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
