import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Info, Check, Lock, UserPlus } from 'lucide-react-native';

import { direccionCorta } from '../utils/direccionCorta';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import {
  IconButton, Card, NoticeCard, StickyFooter, Button, Foto, Stepper,
} from '../components/reservas/ui';
import { FieldLabel, TextField, ChoiceCard } from '../components/reservas/recintoUi';
import {
  getComplejoById, cobrosDelComplejo, crearReserva, getMiBalance,
  reservarCanchaDelPartido, cargoServicioDe, autorizarMiParte, confirmarReserva, cancelarMiReserva,
  invitarParticipante,
} from '../services/reservas';
import { useAuth } from '../contexts/AuthContext';
import { claveDeReserva, leerCapitan, olvidarCapitan } from '../utils/capitanElegido';
import { leerContacto, guardarContacto } from '../utils/contactoReserva';
import { estadoPasarela, limitesDeCarga } from '../services/pagos';
import { comoCupo, motivoDeReservaSinCupo } from '../utils/cargaSaldo';
import { contactoQueFalta, totalDeReserva, reservaLista } from '../utils/reservasJugador';
import { telefonoAceptable } from '../utils/recintoPantallas';
import { MAX_JUGADORES, MIN_JUGADORES, motivoLegible, repartoDeCuotas, totalCambio } from '../utils/pagoDividido';
import { alcanzaPara } from '../utils/saldo';
import { calzaConElPartido, leerIntencion, olvidarIntencion } from '../utils/intencionDeReserva';
import { minutosEntre } from '../utils/canchaDelDesafio';
import { formatCLP, MIN_TOPUP_CLP, vueltoPorMinimo } from '../services/reservasRules';
import BarraDelPartido from '../components/reservas/BarraDelPartido';
import { irAPestana, irALaPropuesta } from '../utils/navigation';

/**
 * Resumen antes de pagar (pantalla 8 del handoff, más lo que sumaron las
 * migraciones 67 y 68).
 *
 * EL PRECIO SALE DEL BLOQUE ELEGIDO, no del precio base de la cancha: con
 * tarifas por franja la misma cancha vale distinto según la hora, y cobrar el
 * base sería cobrar de más en las horas baratas.
 *
 * EL TELÉFONO ES OBLIGATORIO. El recinto necesita a quién llamar el día del
 * partido si pasa algo, y solo lo ve durante la ventana de 12 horas alrededor
 * del partido. Se dice acá para que quien lo escribe sepa a dónde va.
 *
 * LOS ADICIONALES SON DEL GRUPO, no por persona: o los toma la reserva
 * completa, o ninguno. Y son siempre opcionales — saltarlos tiene que ser
 * evidente.
 *
 * DE ACÁ SE SALE CREANDO LA RESERVA, NO PAGANDO. `crear_reserva` la deja en
 * `armando`, que es un estado real: existe, es suya y NO ocupa el horario.
 * Recién el pago confirmado lo toma. Esa diferencia es el corazón del
 * vertical y por eso está escrita en la pantalla y no solo en el backend.
 *
 * PAGAR SOLO O DIVIDIR SON DOS CAMINOS DISTINTOS, Y SE ELIGE ACÁ.
 *
 * TODO PAGO PASA POR EL SALDO (2026-12-19, migración 222). «Pago yo todo» ya no
 * es un cobro directo con tarjeta: si el saldo alcanza, se paga con él; si no,
 * la tarjeta CARGA lo que falta y la reserva se paga desde el saldo en el mismo
 * paso (`CargarSaldoScreen` con `reservaId`). Para la persona sigue siendo
 * «pagar con tarjeta». Lo de abajo, sobre elegir entre saldo y tarjeta, es la
 * historia anterior.
 *
 * PAGAR SOLO ADMITE SALDO O TARJETA (2026-12-07). Con saldo, la reserva se
 * crea, se autoriza por `total_jugador` y se confirma en el mismo toque:
 * `confirmar_reserva` descuenta el saldo y toma la hora. Si algo falla en
 * el camino (otro grupo la tomó, no alcanzó), se cancela para no dejar una
 * reserva colgando en «procesando».
 *
 * ENTRE CAPITANES, EL OTRO SE ELIGE ACÁ (2026-12-07). Antes se creaba la
 * reserva y se elegía al rival en «El grupo»; pagar la parte y volver atrás
 * dejaba de nuevo en este formulario, y tocar otra vez creaba OTRA reserva y
 * cobraba otra mitad (tres en producción). Ahora: se elige al capitán, y
 * recién con él elegido el botón crea la reserva, lo invita y cobra la mitad
 * en un toque. Después de crear una reserva dividida la pila se rehace como
 * [Reservas, El grupo]: volver ya no puede caer en este formulario.
 *
 * Dividir es SOLO con Balance, y no por una limitación técnica. Con Balance
 * nadie pone plata hasta que están todos: el cobro ocurre entero, a todos a
 * la vez, o no ocurre. Eso hace que un grupo que no se completa no deje NADA
 * que devolver, y que la hora no tenga que retenerse mientras se arma.
 * Dividir con tarjeta sería lo contrario: cada uno paga de verdad al entrar,
 * y el grupo que se cae deja cinco reembolsos que alguien tiene que hacer a
 * mano. Por eso el servidor lo rechaza desde la migración 55 y acá ni se
 * ofrece.
 *
 * La contracara honesta: cargar saldo todavía no existe (`cargar_balance`
 * quedó revocada en la migración 73 justo porque acreditaba plata sin
 * cobrarla). Así que el camino dividido se puede recorrer entero, pero quien
 * no tenga saldo lo ve apagado y con el motivo escrito.
 *
 * SE PREGUNTA POR LA PASARELA ANTES DE DEJAR APRETAR. Mientras no haya cuenta
 * de comercio conectada, el botón queda apagado y se dice por qué. La
 * alternativa —crear la reserva y descubrir después que no se puede pagar—
 * dejaría reservas muertas dando vueltas por una cuenta que todavía no
 * existe. El día que las credenciales estén cargadas esto se enciende solo,
 * sin tocar una línea.
 */
import { cerrarPagoConSaldo, TEXTO_PAGO_INCIERTO } from '../utils/pagoConSaldo';
import { estadoDePago } from '../services/pagos';

export default function ResumenReservaScreen({ navigation, route }) {
  const { complejoId, canchaId, fechaLabel, horaInicio, horaFin, precioBloque, fecha } = route.params || {};
  // Sin cancha, fecha u hora no hay reserva que resumir (enlace incompleto o
  // recarga sin parámetros): antes salía «undefined» y un botón de pagar.
  const sinDatos = !complejoId || !canchaId || !fecha || !horaInicio;
  const [complejo, setComplejo] = useState(null);
  // Un fallo al leer el recinto no es lo mismo que un recinto que ya no se ve.
  const [errorCarga, setErrorCarga] = useState(null);
  const [cobros, setCobros] = useState([]);
  const [elegidos, setElegidos] = useState([]);
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const scrollRef = useRef(null);
  const contactoY = useRef(0);
  const [loading, setLoading] = useState(true);
  const [pasarela, setPasarela] = useState(null);
  // Los cobros con tarjeta están cortados por un momento (migración 179).
  const [enPausa, setEnPausa] = useState(false);
  const [creando, setCreando] = useState(false);
  const [toast, setToast] = useState(null);
  // «Otro grupo tomó esa hora»: desde ahí esta reserva ya no se puede pagar, y
  // el botón no puede seguir ofreciéndolo (auditoría D13).
  const [horaTomada, setHoraTomada] = useState(false);
  // Guarda de doble toque: `creando` es estado y no frena dos toques seguidos.
  const creandoRef = useRef(false);
  // Si se viene desde un desafío de clubes, la reserva es de ese partido y
  // entre capitanes. Se lee una sola vez para que soltarla no la reviva.
  const [desafio, setDesafio] = useState(() => leerIntencion());
  const [modalidad, setModalidad] = useState(() => (leerIntencion() ? 'capitanes' : 'completa'));
  const [nJugadores, setNJugadores] = useState(null);
  const [saldo, setSaldo] = useState(null);
  // Cuánto se puede cargar hoy (281): lo que no cabe se dice antes de reservar.
  const [cupo, setCupo] = useState(null);
  // El valor de la cancha si cambió desde que se eligió la hora.
  const [precioVigente, setPrecioVigente] = useState(null);
  const { user } = useAuth();
  // El otro capitán, elegido en el selector antes de crear la reserva.
  const claveCapitan = claveDeReserva(canchaId, fecha, horaInicio);
  const [capitan, setCapitan] = useState(() => leerCapitan(claveCapitan));
  useFocusEffect(useCallback(() => { setCapitan(leerCapitan(claveCapitan)); }, [claveCapitan]));
  // El contacto de la reserva anterior, si no se escribió nada todavía.
  useEffect(() => {
    let vivo = true;
    leerContacto(user?.id).then((c) => {
      if (!vivo || !c) return;
      setNombre((n) => n || c.nombre);
      setTelefono((t) => t || c.telefono);
    });
    return () => { vivo = false; };
  }, [user?.id]);
  // El cargo por servicio lo calcula el servidor. `null` = todavía no llega o
  // falló: en ese caso no se muestra un total y el botón queda apagado.
  const [cargo, setCargo] = useState(null);
  const [cobrosError, setCobrosError] = useState(false);
  const [cargoError, setCargoError] = useState(null);
  const [cargoVez, setCargoVez] = useState(0);

  const load = useCallback(async () => {
    if (sinDatos) { setLoading(false); return; }
    setLoading(true);
    const [{ data, error: eComplejo }, { data: cs, error: eCobros }, { data: ps }, { data: sal }, { data: lim }] = await Promise.all([
      getComplejoById(complejoId),
      cobrosDelComplejo(complejoId),
      estadoPasarela(),
      getMiBalance(),
      limitesDeCarga(),
    ]);
    setCupo(comoCupo(lim));
    setComplejo(data);
    setErrorCarga(eComplejo ? (eComplejo.message || 'No pudimos cargar el recinto.') : null);
    setSaldo(sal?.saldo ?? null);
    setCobros(cs || []);
    setCobrosError(!!eCobros);
    // `null` si no se pudo comprobar: no es lo mismo que «no hay». Con `null`
    // el botón queda disponible y el error, si llega, aparece al tocarlo.
    setPasarela(ps ? !!ps.configurada : null);
    setEnPausa(ps?.pausada === true);
    setLoading(false);
  }, [complejoId, sinDatos]);

  useEffect(() => { load(); }, [load]);

  const reintentarCobros = async () => {
    const { data, error } = await cobrosDelComplejo(complejoId);
    if (error) return;
    setCobros(data || []);
    setCobrosError(false);
  };

  // AL VOLVER DE CARGAR SALDO el saldo se vuelve a leer (auditoría D1): antes
  // quedaba el de la primera carga, el aviso «no alcanza» seguía ahí y el
  // botón apagado con el dinero ya cargado. En silencio, sin el spinner, y un
  // fallo de red no borra el saldo que ya se conocía.
  const primerFoco = useRef(true);
  useFocusEffect(useCallback(() => {
    if (primerFoco.current) { primerFoco.current = false; return undefined; }
    if (sinDatos) return undefined;
    let vivo = true;
    getMiBalance().then(({ data: sal }) => {
      if (vivo && sal) setSaldo(sal.saldo ?? null);
    });
    return () => { vivo = false; };
  }, [sinDatos]));

  // El cargo por servicio se calcula sobre el precio de la cancha (sin los
  // adicionales) y lo responde el servidor.
  const baseDelCargo = precioVigente != null
    ? precioVigente
    : precioBloque != null
    ? Number(precioBloque)
    : (complejo?.canchas || []).find((k) => k.id === canchaId)?.base;
  useEffect(() => {
    if (loading || sinDatos) return undefined;
    let vivo = true;
    setCargo(null);
    setCargoError(null);
    cargoServicioDe(baseDelCargo).then(({ data, error }) => {
      if (!vivo) return;
      if (error || data === null || data === undefined) {
        setCargoError(error?.message || 'No pudimos calcular el cargo por servicio. Inténtalo de nuevo.');
        return;
      }
      setCargo(data);
    });
    return () => { vivo = false; };
  }, [loading, sinDatos, baseDelCargo, cargoVez]);

  const alternar = (id) =>
    setElegidos((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  /**
   * Autoriza y confirma una reserva «Pago yo todo» con saldo. Si no se puede
   * cerrar, la cancela: una completa sin confirmar no ocupa la hora y no
   * sirve para nada, salvo para confundir en «Mis reservas».
   */
  const pagarConSaldo = async (reservaId, monto) => {
    const motivoDe = (razon) => {
      if (razon === 'saldo_insuficiente') return 'Tu saldo no alcanza para esta reserva.';
      if (razon === 'cancha_no_disponible') return 'El recinto ya no ofrece esa cancha. Elige otra.';
      if (razon === 'ocupado' || razon === 'Otro grupo tomó esa hora') {
        setHoraTomada(true);
        return 'Otro grupo tomó esa hora recién. Elige otra.';
      }
      return razon || 'No pudimos pagar con tu saldo.';
    };
    const { tipo, razon } = await cerrarPagoConSaldo({
      autorizar: () => autorizarMiParte(reservaId, monto),
      confirmar: () => confirmarReserva(reservaId),
      leerEstado: () => estadoDePago(reservaId),
      cancelar: () => cancelarMiReserva(reservaId, 'No se pudo pagar con saldo'),
      cancelarSiempre: true,
    });
    if (tipo === 'pagada') return true;
    setToast(tipo === 'incierta' ? TEXTO_PAGO_INCIERTO : `${motivoDe(razon)} No se te cobró nada.`);
    const { data: sal } = await getMiBalance();
    setSaldo(sal?.saldo ?? null);
    return false;
  };

  /**
   * Después de crear una reserva dividida (o pagar una completa con saldo)
   * «volver» lleva a Reservas, no a este formulario: desde acá ya no hay
   * nada que hacer con esa reserva salvo crear otra igual sin querer.
   */
  const dejarAtras = (destino) => {
    navigation.reset({
      index: 1,
      routes: [{ name: 'Main', params: { screen: 'ReservasTab' } }, destino],
    });
  };

  const elegirCapitan = () => {
    navigation.navigate('InvitarJugadores', {
      // La dirección web pide un id; todavía no hay reserva.
      reservaId: 'nueva',
      modo: 'elegir',
      para: claveCapitan,
      faltan: 1,
      modalidad: 'capitanes',
      yaEstan: user?.id ? [user.id] : [],
    });
  };

  /**
   * Crea la reserva y manda a pagarla.
   *
   * El orden importa: primero existe la reserva, después el cobro. Cobrar
   * antes de tener la reserva dejaría plata sin a qué asociarla.
   */
  const continuar = async () => {
    if (creandoRef.current) return;
    creandoRef.current = true;
    try {
      await continuarSinGuarda();
    } finally {
      creandoRef.current = false;
    }
  };

  const continuarSinGuarda = async () => {
    setCreando(true);
    setToast(null);
    // OJO: `modalidad` es la elegida, y 'completa' NO divide. Acá había una
    // segunda copia de esta cuenta que solo miraba 'jugadores', así que
    // elegir capitanes creaba una reserva COMPLETA con tarjeta y mandaba a
    // la pasarela. Dos definiciones de lo mismo en el mismo archivo: la de
    // arriba se corrigió y esta se quedó atrás.
    const divide = modalidad !== 'completa';

    // Desde un desafío se usa la puerta que además invita al capitán rival y
    // enlaza el partido. Hacerlo con `crear_reserva` dejaría una reserva de
    // capitanes sin segundo capitán, que no se puede confirmar nunca.
    if (desafio) {
      const r = await reservarCanchaDelPartido({
        matchId: desafio.matchId,
        canchaId, fecha, horaInicio,
        contactoNombre: nombre.trim(),
        contactoTelefono: telefono,
        cobros: elegidos,
      });
      setCreando(false);
      if (r.error || !r.data?.ok) {
        // Los rechazos `{ ok:false, reason }` llegan en `error.message` (ver
        // `comoResultadoRecinto`): mirar sólo `data.reason` no los veía nunca.
        const razon = r.data?.reason || r.error?.message;
        if (razon === 'ocupado' || razon === 'bloqueado') setHoraTomada(true);
        setToast(motivoLegible(razon) || 'No pudimos reservar la cancha del partido.');
        return;
      }
      guardarContacto(user?.id, nombre.trim(), telefono);
      olvidarIntencion();
      dejarAtras({ name: 'ArmarReserva', params: { reservaId: r.data.reserva_id } });
      return;
    }

    const conSaldo = divide || medio === 'saldo';
    const { data, error } = await crearReserva({
      canchaId,
      fecha,
      horaInicio,
      modalidad: divide ? modalidad : 'completa',
      // Siempre por saldo (migración 222): pagar con tarjeta es cargar lo que
      // falta al saldo y pagar desde ahí.
      medioPago: 'balance',
      // `n_jugadores` es solo de la modalidad 'jugadores': en capitanes el
      // servidor calcula la mitad solo, y mandarlo choca con el CHECK de la
      // tabla (`reservas_jugadores_datos`).
      nJugadores: modalidad === 'jugadores' ? reparto.n : null,
      contactoNombre: nombre.trim(),
      contactoTelefono: telefono,
      cobros: elegidos,
    });

    if (error || !data?.ok) {
      setCreando(false);
      const razonCrear = data?.reason || error?.message;
      if (razonCrear === 'ocupado') {
        setHoraTomada(true);
        setToast('Otro grupo tomó esa hora recién. Elige otra. No se te cobró nada.');
        return;
      }
      if (razonCrear === 'bloqueado') setHoraTomada(true);
      setToast(motivoLegible(razonCrear) || 'No pudimos crear la reserva.');
      return;
    }
    // El precio cambió desde que se abrió el resumen: no se paga un monto que
    // nadie vio. Se deshace la recién creada y se muestra el nuevo.
    if (totalCambio(data.total_jugador, dinero.total)) {
      const deshecha = await cancelarMiReserva(data.reserva_id, 'El precio cambió antes de pagar');
      if (deshecha.error || deshecha.data?.ok === false) {
        setCreando(false);
        setToast('El recinto cambió el precio y no pudimos cerrar esta reserva. No se te cobró nada: revísala en «Mis reservas».');
        return;
      }
      const { data: vigentes } = await cobrosDelComplejo(complejoId);
      if (vigentes) setCobros(vigentes);
      const extras = (vigentes || cobros).filter((c) => elegidos.includes(c.id))
        .reduce((suma, c) => suma + Number(c.precio || 0), 0);
      setPrecioVigente(Number(data.total_jugador) - Number(data.cargo_servicio || 0) - extras);
      setCreando(false);
      setToast(`El recinto cambió el precio: ahora el total es ${formatCLP(data.total_jugador)}. No se te cobró nada. Revísalo y vuelve a tocar el botón si estás de acuerdo.`);
      // El aviso va al final de la pantalla: sin bajar no se veía.
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      return;
    }
    guardarContacto(user?.id, nombre.trim(), telefono);
    if (!divide && conSaldo) {
      const pagado = await pagarConSaldo(data.reserva_id, data.total_jugador ?? dinero.total);
      setCreando(false);
      // Con el comprobante arriba (auditoría B10): antes caía en Mis reservas
      // sin decir que el pago había pasado.
      if (pagado) dejarAtras({ name: 'MisReservas', params: { pagada: data.reserva_id } });
      return;
    }
    if (modalidad === 'capitanes') {
      // Invitar y pagar la mitad, en este orden y en el mismo toque. Si algo
      // falla se cancela: una reserva a medio armar sin capitán o sin pago
      // es justo lo que dejaba reservas repetidas.
      const id = data.reserva_id;
      const inv = await invitarParticipante(id, capitan.userId, 'capitan');
      const mitad = Math.ceil(Number(data.total_jugador ?? dinero.total) / 2);
      const pago = inv.error || !inv.data?.ok ? inv : await autorizarMiParte(id, mitad);
      if (pago.error || !pago.data?.ok) {
        await cancelarMiReserva(id, 'No se pudo armar entre capitanes');
        setCreando(false);
        const razon = pago.data?.reason || pago.error?.message;
        if (razon === 'ocupado') setHoraTomada(true);
        // `ocupado` y `cancha_no_disponible` ya dicen en su texto qué pasó con
        // el dinero; el resto va con «No se te cobró nada».
        setToast(razon === 'saldo_insuficiente'
          ? 'Tu saldo no alcanza para tu mitad. No se te cobró nada.'
          : razon === 'ocupado' || razon === 'cancha_no_disponible'
            ? motivoLegible(razon)
            : `${motivoLegible(razon) || 'No pudimos armar la reserva.'} No se te cobró nada.`);
        return;
      }
      setCreando(false);
      olvidarCapitan();
      dejarAtras({ name: 'ArmarReserva', params: { reservaId: id } });
      return;
    }
    setCreando(false);
    if (divide) {
      dejarAtras({ name: 'ArmarReserva', params: { reservaId: data.reserva_id } });
      return;
    }
    // «Pagar con tarjeta»: la reserva ya existe (sin confirmar); la tarjeta carga
    // lo que falta y el servidor la paga al acreditar. «Volver» lleva a Reservas,
    // no a este formulario, para no crear una segunda reserva sin querer.
    dejarAtras({
      name: 'CargarSaldo',
      params: {
        reservaId: data.reserva_id,
        resumen: {
          recinto: complejo?.nombre,
          cancha: cancha ? `${cancha.nombre} · ${cancha.tipo}` : null,
          cuando: `${fechaLabel} · ${horaInicio}–${horaFin}`,
        },
      },
    });
  };

  // Volver a elegir hora: a la grilla de donde se vino (que al enfocarse
  // recarga la disponibilidad) o, abierta por enlace, a la del recinto.
  const elegirOtraHora = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.replace('FechaHora', { complejoId, canchaId, fecha });
  };

  if (sinDatos) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text style={styles.headerTitle}>Resumen de la reserva</Text>
        </View>
        <View style={{ padding: 20, gap: 12 }}>
          <NoticeCard tone="warning">
            No encontramos los datos de esta reserva (la cancha, el día o la hora). Vuelve a
            elegirlos desde el recinto.
          </NoticeCard>
          <Button
            label={complejoId ? 'Elegir fecha y hora' : 'Ir a Reservas'}
            onPress={() => (complejoId
              ? navigation.replace('FechaHora', { complejoId, ...(canchaId ? { canchaId } : {}) })
              : irAPestana(navigation, 'ReservasTab'))}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.center}>
          <ActivityIndicator color={C.green} />
        </View>
      </SafeAreaView>
    );
  }

  const cancha = (complejo?.canchas || []).find((k) => k.id === canchaId) || null;

  // SIN RECINTO O SIN CANCHA TRAS CARGAR (abierto por enlace o desde una
  // pestaña vieja): lo despublicaron o apagaron la cancha, y desde la 230/231
  // ya no se ven. Antes salía el resumen con «—», sin precio y sin una palabra.
  if (errorCarga || !complejo || !cancha) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text style={styles.headerTitle}>Resumen de la reserva</Text>
        </View>
        <View style={{ padding: 20, gap: 12 }}>
          <NoticeCard tone="warning">
            {errorCarga
              ? 'No pudimos cargar el recinto. Revisa tu conexión e inténtalo de nuevo.'
              : !complejo
                ? 'Este recinto ya no está disponible. Elige otro desde Reservas.'
                : 'Esta cancha ya no está disponible. Elige otra del recinto.'}
          </NoticeCard>
          {errorCarga ? (
            <Button label="Reintentar" onPress={load} />
          ) : complejo ? (
            <Button label="Elegir otra cancha" onPress={() => navigation.replace('ElegirCancha', { complejoId, fecha })} />
          ) : (
            <Button label="Ir a Reservas" onPress={() => irAPestana(navigation, 'ReservasTab')} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const detalle = [
    { k: 'Cancha', v: cancha ? `${cancha.nombre} · ${cancha.tipo}` : '—' },
    { k: 'Fecha', v: fechaLabel },
    { k: 'Horario', v: `${horaInicio} – ${horaFin}` },
  ];

  const elegidosDetalle = cobros.filter((c) => elegidos.includes(c.id));
  // El precio del bloque, no el base de la cancha: con tarifas por franja no
  // son lo mismo.
  const dinero = totalDeReserva({ precioBloque: baseDelCargo, cobros: elegidosDetalle, cargo });
  const cargoListo = cargo !== null;
  const telefonoOk = telefonoAceptable(telefono);
  const faltaContacto = contactoQueFalta({ nombre, telefono, telefonoOk });
  const baseLista = telefonoOk && reservaLista({
    canchaId, fecha, hora: horaInicio, contactoNombre: nombre, contactoTelefono: telefono,
  });

  // Los adicionales entran en la división: son del partido, no de quien los
  // marcó. Dividir solo la cancha dejaría al organizador pagando el asado.
  const tope = Math.max(MIN_JUGADORES, cancha?.jugadoresHabitual || MIN_JUGADORES);
  // Capitanes son SIEMPRE dos: con tres la mitad deja de ser una mitad y el
  // reparto se complica sin que nadie gane nada. Para más gente está
  // «dividir entre todos», que reparte entre los que sean.
  const entreCapitanes = modalidad === 'capitanes';
  const cuantos = entreCapitanes ? 2 : (nJugadores ?? tope);
  const reparto = repartoDeCuotas(dinero.total, cuantos) || repartoDeCuotas(dinero.total, MIN_JUGADORES);
  const divide = modalidad !== 'completa';
  const alcanzaElTotal = cargoListo ? alcanzaPara(saldo, dinero.total) : null;
  // Un solo camino: con saldo si alcanza; si no, la tarjeta carga lo que falta.
  const medio = alcanzaElTotal ? 'saldo' : 'tarjeta';
  // Sólo dividir se frena por saldo corto: cada uno paga su parte desde su saldo.
  const saldoCorto = cargoListo && divide && !!reparto && alcanzaPara(saldo, reparto.cuota) === false;
  const porTarjeta = !divide && medio === 'tarjeta';
  // Lo que se cobra con tarjeta (el servidor lo calcula y lo vuelve a decidir).
  const faltante = cargoListo
    ? Math.max(dinero.total - (saldo ?? 0), MIN_TOPUP_CLP)
    : null;
  const noCabe = porTarjeta ? motivoDeReservaSinCupo({ total: dinero.total, faltante, cupo }) : null;
  const vuelto = cargoListo ? vueltoPorMinimo(dinero.total, saldo) : 0;
  const calza = desafio ? calzaConElPartido(desafio.horaPartido, fecha, horaInicio) : null;
  // Entre capitanes (sin desafío) el otro capitán va elegido antes de pagar.
  const faltaCapitan = entreCapitanes && !desafio && !capitan;
  const listo = baseLista && !saldoCorto && cargoListo && !faltaCapitan && !horaTomada;

  // EN NEGOCIACIÓN SÓLO SE ELIGE (migración 202, variante A). La cancha y la
  // hora viajan a la propuesta oficial y nadie paga hasta que el rival
  // apruebe; después, el chat ofrece «Reservar ahora» con todo prellenado.
  if (desafio?.modo === 'elegir') {
    const usarEnLaPropuesta = () => {
      const challengeId = desafio.challengeId;
      olvidarIntencion();
      // Viaja como texto: en la web los parámetros van en la URL, y un
      // objeto ahí queda como «[object Object]» y se pierde al recargar.
      // Vuelve a la propuesta que quedó abierta debajo (B9), no a otra nueva.
      irALaPropuesta(navigation, challengeId, {
        challengeId,
        modo: 'crear',
        canchaFutFinder: JSON.stringify({
          canchaId,
          canchaNombre: cancha ? cancha.nombre : null,
          complejoId,
          complejoNombre: complejo?.nombre || null,
          direccion: complejo?.direccion || null,
          comuna: complejo?.comuna || null,
          region: complejo?.region || null,
          latitud: complejo?.latitud ?? null,
          longitud: complejo?.longitud ?? null,
          fecha,
          hora: String(horaInicio || '').slice(0, 5),
          duracionMin: minutosEntre(horaInicio, horaFin),
          precio: dinero.cancha,
          // Lo que paga el jugador (cancha + cargo por servicio): la propuesta
          // lo muestra como referencia por club.
          totalJugador: dinero.total,
          verificadaAt: new Date().toISOString(),
        }),
      });
    };
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text style={styles.headerTitle}>Cancha para la propuesta</Text>
        </View>
        <BarraDelPartido navigation={navigation} onCambio={() => setDesafio(null)} />
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          <View style={styles.complejoRow}>
            <Foto
              uri={cancha?.fotoUrl || complejo?.fotoUrl}
              style={styles.thumb}
              iconSize={18}
              alt={`Foto de ${complejo?.nombre || 'el recinto'}`}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.complejoNombre}>{complejo?.nombre}</Text>
              <Text style={styles.complejoDireccion} numberOfLines={1}>{direccionCorta(complejo?.direccion, complejo?.nombre)}</Text>
            </View>
          </View>
          <Card style={{ paddingVertical: 6, paddingHorizontal: 16 }}>
            {detalle.map((d, i) => (
              <View key={d.k} style={[styles.detalleRow, i < detalle.length - 1 && styles.detalleDivider]}>
                <Text style={styles.detalleK}>{d.k}</Text>
                <Text style={styles.detalleV}>{d.v}</Text>
              </View>
            ))}
            <View style={[styles.detalleRow, styles.detalleDivider]}>
              <Text style={styles.detalleK}>Valor de la cancha</Text>
              <Text style={styles.detalleV}>{formatCLP(dinero.cancha)}</Text>
            </View>
          </Card>
          <NoticeCard tone="info" icon={Info}>
            Esta cancha y esta hora van a la propuesta oficial de{' '}
            <Text style={{ fontFamily: F.extraBold }}>{desafio.titulo || 'tu desafío'}</Text>. Nadie paga
            todavía: cuando {desafio.clubRival || 'el club rival'} apruebe, reservas con un toque y se
            divide entre los dos capitanes ({cargoListo ? formatCLP(Math.ceil(dinero.total / 2)) : '—'} por club, con el cargo por servicio).
          </NoticeCard>
          <NoticeCard tone="warning">
            El horario no queda tomado mientras tanto: si otro grupo lo reserva antes, al aprobarse
            tendrán que elegir otro.
          </NoticeCard>
        </ScrollView>
        <StickyFooter>
          <Button label="Usar esta cancha en la propuesta" disabled={!cargoListo} onPress={usarEnLaPropuesta} />
        </StickyFooter>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Resumen de la reserva</Text>
      </View>
      <BarraDelPartido
        navigation={navigation}
        onCambio={() => { setDesafio(null); setModalidad('completa'); }}
      />

      <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.complejoRow}>
          <Foto
            uri={cancha?.fotoUrl || complejo?.fotoUrl}
            style={styles.thumb}
            iconSize={18}
            alt={`Foto de ${complejo?.nombre || 'el recinto'}`}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.complejoNombre}>{complejo?.nombre}</Text>
            <Text style={styles.complejoDireccion} numberOfLines={1}>{direccionCorta(complejo?.direccion, complejo?.nombre)}</Text>
          </View>
        </View>

        <Card style={{ paddingVertical: 6, paddingHorizontal: 16 }}>
          {detalle.map((d, i) => (
            <View key={d.k} style={[styles.detalleRow, i < detalle.length - 1 && styles.detalleDivider]}>
              <Text style={styles.detalleK}>{d.k}</Text>
              <Text style={styles.detalleV}>{d.v}</Text>
            </View>
          ))}
          <View style={styles.detalleRow}>
            <Text style={styles.detalleK}>Jugadores</Text>
            <Text style={styles.detalleV}>Hasta {cancha?.jugadoresHabitual ?? '—'}</Text>
          </View>
        </Card>

        {desafio ? (
          <NoticeCard tone="info" icon={Info}>
            Esta reserva es para <Text style={{ fontFamily: F.extraBold }}>{desafio.titulo || 'tu partido de clubes'}</Text>.
            Se divide entre los dos capitanes y {desafio.capitanRival ? `@${desafio.capitanRival}` : 'el capitán del otro club'} queda
            invitado solo. <Text
              style={styles.soltar}
              onPress={() => { olvidarIntencion(); setDesafio(null); setModalidad('completa'); }}
            >Reservar sin el partido</Text>
          </NoticeCard>
        ) : null}

        {desafio && calza === false ? (
          <NoticeCard tone="warning">
            El partido es a otra hora. Puedes reservar igual, pero después tendrás que mover el
            partido o la cancha para que coincidan.
          </NoticeCard>
        ) : null}

        <Card>
          <Text style={styles.seccion}>¿Cómo se paga?</Text>
          <View style={{ gap: 9, marginTop: 12 }}>
            {/* La cancha de un desafío siempre se divide entre los dos
                capitanes: elegir otra forma no cambiaba nada al reservar. */}
            {desafio ? null : (
              <ChoiceCard
                titulo="Pago yo todo"
                descripcion={`${cargoListo ? formatCLP(dinero.total) : '—'}. La hora queda tuya apenas se completa el pago.`}
                seleccionado={!divide}
                onPress={() => setModalidad('completa')}
              />
            )}
            {!divide ? (
              <Text style={styles.seccionAyuda}>
                {saldo == null
                  ? 'Se paga con tu saldo FutFinder o con tarjeta.'
                  : alcanzaElTotal
                    ? `Se paga con tu saldo (tienes ${formatCLP(saldo)}).`
                    : `Tienes ${formatCLP(saldo)} de saldo. Pagas ${faltante != null ? formatCLP(faltante) : 'lo que falta'} con tarjeta y la reserva queda pagada en el mismo paso.${vuelto > 0 ? ` La carga mínima es de ${formatCLP(MIN_TOPUP_CLP)}: los ${formatCLP(vuelto)} que sobran quedan en tu saldo.` : ''}`}
              </Text>
            ) : null}
            {desafio ? null : (
              <ChoiceCard
                titulo="Lo dividimos entre todos"
                descripcion="Cada uno paga su parte al unirse, con su saldo FutFinder. Si el grupo no se completa, se le devuelve."
                seleccionado={modalidad === 'jugadores'}
                onPress={() => setModalidad('jugadores')}
              />
            )}
            <ChoiceCard
              titulo="Entre 2 capitanes"
              descripcion={desafio
                ? 'Cada club paga el 50%. El otro capitán queda invitado solo.'
                : 'Cada equipo paga el 50%. Eliges a un capitán y él pone la otra mitad.'}
              seleccionado={entreCapitanes}
              onPress={() => setModalidad('capitanes')}
            />
          </View>

          {divide ? (
            <View style={{ marginTop: 14, gap: 12 }}>
              {entreCapitanes ? null : (
                <View>
                  <FieldLabel>¿Entre cuántos?</FieldLabel>
                  <Stepper
                    value={cuantos}
                    onChange={setNJugadores}
                    min={MIN_JUGADORES}
                    max={MAX_JUGADORES}
                    unitLabel="jugadores"
                  />
                </View>
              )}
              <View style={styles.cuotaCaja}>
                <Text style={styles.cuotaMonto}>{formatCLP(reparto.cuota)}</Text>
                <Text style={styles.cuotaSub}>
                  {entreCapitanes ? 'cada capitán, incluidos los adicionales' : 'a cada uno, incluidos los adicionales'}
                  {reparto.excedente > 0
                    ? ` (la división no es exacta: entre todos suman ${formatCLP(reparto.suma)})`
                    : ''}
                </Text>
              </View>
              {entreCapitanes && !desafio ? (
                capitan ? (
                  <View style={styles.capitanFila}>
                    <Foto uri={capitan.fotoUrl} style={styles.capitanFoto} iconSize={14} alt={`Foto de ${capitan.nombre}`} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.capitanNombre} numberOfLines={1}>{capitan.nombre}</Text>
                      <Text style={styles.capitanSub}>El otro capitán · paga la otra mitad</Text>
                    </View>
                    <Text style={styles.capitanCambiar} onPress={elegirCapitan}>Cambiar</Text>
                  </View>
                ) : (
                  <Button variant="secondary" icon={UserPlus} label="Agregar al otro capitán" onPress={elegirCapitan} />
                )
              ) : null}
              <Text style={styles.seccionAyuda}>
                {desafio
                  ? 'Cada capitán paga su mitad desde su saldo. Cuando estén las dos, la cancha queda tomada.'
                  : entreCapitanes
                  ? 'Eliges al otro capitán y pagas tu mitad. Cuando él pague la suya, la cancha queda tomada. Mientras no pague, puedes cancelar cuando quieras y tu mitad vuelve a tu saldo.'
                  : 'Creas la reserva, invitas a los demás y cada uno pone su parte. Revisa bien entre cuántos se divide: después no se puede cambiar.'}
              </Text>
            </View>
          ) : null}
        </Card>

        {cobrosError ? (
          <View style={{ gap: 10 }}>
            <NoticeCard tone="warning">No pudimos ver si el recinto ofrece adicionales, como balón o petos.</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={reintentarCobros} />
          </View>
        ) : null}

        {cobros.length > 0 ? (
          <Card>
            <Text style={styles.seccion}>¿Necesitas algo más?</Text>
            <Text style={styles.seccionAyuda}>
              Todo opcional, y es del partido completo: lo toma el grupo entero o nadie. Puedes
              seguir sin elegir ninguno.
            </Text>
            <View style={{ gap: 9, marginTop: 13 }}>
              {cobros.map((c) => {
                const on = elegidos.includes(c.id);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => alternar(c.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    style={({ pressed }) => [styles.cobro, on && styles.cobroOn, pressed && { opacity: 0.9 }]}
                  >
                    <View style={[styles.casilla, on && styles.casillaOn]}>
                      {on ? <Check color={C.textOnGreen} size={13} strokeWidth={3} /> : null}
                    </View>
                    <Text style={[styles.cobroNombre, on && { color: C.textPrimary }]}>{c.nombre}</Text>
                    <Text style={styles.cobroPrecio}>{formatCLP(c.precio)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>
        ) : null}

        <View onLayout={(e) => { contactoY.current = e.nativeEvent.layout.y; }}>
        <Card>
          <Text style={styles.seccion}>¿A quién llamamos si pasa algo?</Text>
          <View style={{ gap: 12, marginTop: 12 }}>
            <View>
              <FieldLabel>Tu nombre</FieldLabel>
              <TextField value={nombre} onChangeText={setNombre} maxLength={60} />
            </View>
            <View>
              <FieldLabel>Teléfono</FieldLabel>
              <TextField
                value={telefono}
                onChangeText={setTelefono}
                placeholder="9 8765 4321"
                keyboardType="phone-pad"
                maxLength={20}
              />
              {!telefonoOk ? (
                <Text style={styles.errorCampo}>Son 9 dígitos y parte con 9.</Text>
              ) : null}
            </View>
          </View>
          <View style={styles.privacidad}>
            <Lock color={C.textSecondary} size={11} strokeWidth={2.2} style={{ marginTop: 2 }} />
            <Text style={styles.privacidadTexto}>
              Solo los ve el recinto donde juegas, y solo hasta 12 horas después del partido. Después
              queda tu @usuario y nada más.
            </Text>
          </View>
        </Card>
        </View>

        <Card>
          <View style={[styles.precioRow, styles.precioDivider]}>
            <Text style={styles.precioK}>
              {cancha?.nombre || 'Cancha'} · {horaInicio}–{horaFin}
            </Text>
            <Text style={styles.precioV}>{formatCLP(dinero.cancha)}</Text>
          </View>
          {elegidosDetalle.map((c) => (
            <View key={c.id} style={[styles.precioRow, styles.precioDivider]}>
              <Text style={styles.precioK}>{c.nombre}</Text>
              <Text style={styles.precioV}>{formatCLP(c.precio)}</Text>
            </View>
          ))}
          <View style={[styles.precioRow, styles.precioDivider]}>
            <Text style={styles.precioK}>Cargo por servicio</Text>
            <Text style={styles.precioV}>{cargoListo ? formatCLP(dinero.cargo) : '—'}</Text>
          </View>
          <View style={styles.totalRow}>
            <Text style={styles.totalK}>Total a pagar</Text>
            <Text style={styles.totalV}>{cargoListo ? formatCLP(dinero.total) : '—'}</Text>
          </View>
          <Text style={styles.totalNota}>
            Precio final, con el cargo por servicio incluido. Sin cargos adicionales al llegar al recinto.
          </Text>
        </Card>

        <NoticeCard tone="info" icon={Info}>
          {divide
            ? 'Reservar no toma la hora todavía: sigue disponible para otros grupos hasta que TODOS pongan su parte. Si el grupo no se completa, a quien ya pagó le vuelve su parte al saldo. Y puedes cancelar con devolución hasta 12 horas antes del partido.'
            : medio === 'saldo'
              ? 'Con saldo la hora queda tuya en el momento: se descuenta de tu saldo FutFinder y la reserva queda confirmada. Puedes cancelar con devolución a tu saldo hasta 12 horas antes del partido.'
              : 'La tarjeta carga lo que falta a tu saldo y la reserva se paga desde ahí, en el mismo paso. Si otro grupo se lleva la hora justo antes, no pierdes nada: el dinero queda en tu saldo. Puedes cancelar con devolución a tu saldo hasta 12 horas antes del partido.'}
        </NoticeCard>

        {porTarjeta && pasarela === false ? (
          <NoticeCard tone="warning">
            Todavía no hay medio de pago conectado, así que esta reserva no se puede completar.
            Es lo único que falta.
          </NoticeCard>
        ) : null}

        {porTarjeta && pasarela !== false && enPausa ? (
          <NoticeCard tone="warning">
            Por un momento no estamos recibiendo pagos con tarjeta. Inténtalo de nuevo más tarde:
            no se te cobró nada.
          </NoticeCard>
        ) : null}

        {noCabe && pasarela !== false && !enPausa ? <NoticeCard tone="warning">{noCabe}</NoticeCard> : null}

        {saldoCorto ? (
          <NoticeCard tone="warning">
            {`Tu parte son ${formatCLP(reparto.cuota)} y tu saldo es ${formatCLP(saldo)}. `}
            {/* Con la pasarela sin comprobar (`null`) se ofrece igual: la pantalla
                de cargar dice si no se puede. Al volver, el foco relee el saldo. */}
            {pasarela !== false && !enPausa ? (
              <>
                {`Carga saldo para ${entreCapitanes ? 'pagar tu mitad' : 'unirte'}: `}
                <Text style={{ fontFamily: F.bold }} onPress={() => navigation.navigate('CargarSaldo')}>Cargar saldo</Text>
              </>
            ) : enPausa
              ? 'Por un momento no estamos recibiendo cargas con tarjeta. Inténtalo de nuevo más tarde.'
              : 'Por ahora no se puede cargar saldo con tarjeta.'}
          </NoticeCard>
        ) : null}

        {cargoError ? (
          <NoticeCard tone="warning">
            {cargoError}{' '}
            <Text style={{ fontFamily: F.bold }} onPress={() => setCargoVez((v) => v + 1)}>Reintentar</Text>
          </NoticeCard>
        ) : null}

        {toast ? <NoticeCard tone="warning">{toast}</NoticeCard> : null}

        {horaTomada ? (
          <Button variant="secondary" label="Elegir otra hora" onPress={elegirOtraHora} />
        ) : null}
      </ScrollView>

      <StickyFooter>
        {faltaContacto && !horaTomada ? (
          <Pressable
            onPress={() => scrollRef.current?.scrollTo({ y: Math.max(contactoY.current - 12, 0), animated: true })}
            accessibilityRole="button"
            accessibilityHint="Baja hasta los datos de contacto"
            style={styles.faltaFila}
          >
            <Text style={styles.falta}>{faltaContacto} <Text style={styles.faltaIr}>Completar</Text></Text>
          </Pressable>
        ) : null}
        <Button
          label={horaTomada ? 'Esa hora ya no está disponible' : divide
            ? (entreCapitanes && !desafio
              ? (faltaCapitan ? 'Agrega al otro capitán' : `Pagar mi mitad${cargoListo ? ` · ${formatCLP(reparto.cuota)}` : ''}`)
              : `${entreCapitanes ? 'Armar la reserva' : 'Armar el grupo'}${cargoListo ? ` · ${formatCLP(reparto.cuota)} c/u` : ''}`)
            : medio === 'saldo'
              ? (listo ? `Pagar con saldo · ${formatCLP(dinero.total)}` : 'Pagar con saldo')
              : (listo && faltante != null ? `Pagar con tarjeta · ${formatCLP(faltante)}` : 'Pagar con tarjeta')}
          disabled={!listo || !!noCabe || (porTarjeta && (pasarela === false || enPausa))}
          loading={creando}
          onPress={continuar}
        />
      </StickyFooter>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  seccion: { fontFamily: F.extraBold, fontSize: 15, color: C.textPrimary },
  medios: { gap: 8, marginLeft: 18 },
  capitanFila: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    padding: 12, borderRadius: R.row, borderWidth: 1, borderColor: C.green, backgroundColor: C.selectedBg,
  },
  capitanFoto: { width: 34, height: 34, borderRadius: 17 },
  capitanNombre: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  capitanSub: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, marginTop: 1 },
  capitanCambiar: { fontFamily: F.bold, fontSize: 13, color: C.green },
  seccionAyuda: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, lineHeight: 17, marginTop: 6 },
  cobro: {
    flexDirection: 'row', alignItems: 'center', gap: 11,
    paddingHorizontal: 13, paddingVertical: 12,
    borderRadius: R.row, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface,
  },
  cobroOn: { borderColor: C.green, backgroundColor: C.selectedBg },
  casilla: {
    width: 20, height: 20, borderRadius: 6,
    borderWidth: 2, borderColor: C.border,
    alignItems: 'center', justifyContent: 'center',
  },
  casillaOn: { backgroundColor: C.green, borderColor: C.green },
  cobroNombre: { flex: 1, fontFamily: F.bold, fontSize: 13.5, color: C.textSecondary },
  cobroPrecio: { fontFamily: F.semiBold, fontSize: 13.5, color: C.textAmber },
  faltaFila: { minHeight: 32, justifyContent: 'center', marginBottom: 6 },
  falta: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textSecondary, textAlign: 'center' },
  faltaIr: { fontFamily: F.bold, color: C.green },
  errorCampo: { fontFamily: F.semiBold, fontSize: 11.5, color: C.red, marginTop: 6 },
  soltar: { fontFamily: F.bold, color: C.green, textDecorationLine: 'underline' },
  cuotaCaja: {
    borderRadius: R.row, borderWidth: 1, borderColor: C.greenDeepBorder,
    backgroundColor: C.shieldBg, paddingHorizontal: 14, paddingVertical: 13,
  },
  cuotaMonto: { fontFamily: F.extraBold, fontSize: 24, color: C.green, letterSpacing: -0.5 },
  cuotaSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, lineHeight: 17, marginTop: 4 },
  privacidad: { flexDirection: 'row', gap: 6, marginTop: 13 },
  privacidadTexto: { flex: 1, fontFamily: F.medium, fontSize: 11, color: C.textSecondary, lineHeight: 15.5 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },

  scroll: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 148, gap: 14 },

  complejoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 13,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 22, padding: 14,
  },
  thumb: {
    width: 64, height: 64, borderRadius: 16, flexShrink: 0, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  complejoNombre: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 16 },
  complejoDireccion: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 4 },

  detalleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 },
  detalleDivider: { borderBottomWidth: 1, borderBottomColor: C.dividerInner },
  detalleK: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13 },
  detalleV: { fontFamily: F.bold, color: C.textPrimary, fontSize: 14 },

  precioRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
  precioDivider: { paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: C.dividerInner, marginBottom: 2 },
  precioK: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13 },
  precioV: { fontFamily: F.bold, color: C.textPrimary, fontSize: 14 },
  totalRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingTop: 16 },
  totalK: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 14 },
  totalV: { fontFamily: F.extraBold, color: C.green, fontSize: 28, letterSpacing: -0.6 },
  totalNota: { fontFamily: F.medium, color: C.textMuted, fontSize: 11.5, lineHeight: 16, marginTop: 12 },
});
