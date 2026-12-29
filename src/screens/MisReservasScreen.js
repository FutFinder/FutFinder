import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, AlertTriangle, MapPin, CalendarDays } from 'lucide-react-native';

import {
  paleta as C, medidas as S, fuentes as F, radios as R,
} from '../theme/colors';
import { Card, IconButton, Button, Badge, NoticeCard, Sheet, Foto } from '../components/reservas/ui';
import { Skeleton } from '../components/reservas/recintoUi';
import { misReservas, cancelarMiReserva, responderCancelacionDesafio } from '../services/reservas';
import { estaCerrada, textoTrasCancelar, yaHayPartesPagadas,
  accionesDeReserva, enlaceDeMapa, etiquetaDeEstado, lineaDePrecio, separaReservas,
  solicitudDeCancelacion, textoDeCancelacion,
} from '../utils/misReservas';
import { formatCLP } from '../services/reservasRules';
import { fechaLarga } from '../utils/recintoPantallas';
import { irAPestana } from '../utils/navigation';
import useRetomarPago from '../components/reservas/useRetomarPago';

/**
 * Mis reservas (migración 86).
 *
 * ES EL HUECO MÁS GRANDE QUE TENÍA EL FLUJO: se podía buscar, elegir, pagar
 * — y después no había ninguna pantalla donde ver lo que uno había comprado.
 *
 * DOS LISTAS Y NO UNA. «Próximas» es lo que todavía va a pasar: a eso hay
 * que ir. El historial es todo lo demás, incluida una cancelada de la semana
 * que viene — no es una próxima, y ponerla ahí haría que alguien cuente con
 * una cancha que no tiene.
 *
 * LO QUE SE PUEDE HACER LO DICE EL SERVIDOR. `puede_cancelar` llega
 * calculado y no se vuelve a derivar acá: la ventana de 12 horas es una
 * regla de plata que ya se movió de lugar una vez por un error de huso
 * (migración 70), y dos copias es garantizar que un día digan cosas
 * distintas.
 */
export default function MisReservasScreen({ navigation, route }) {
  const [lista, setLista] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [porCancelar, setPorCancelar] = useState(null);
  const [cancelando, setCancelando] = useState(false);
  // { tono, texto }: el resultado de la última acción, encima de la lista.
  const [aviso, setAviso] = useState(null);
  // Guarda de doble toque: un estado no alcanza a frenar dos toques en el
  // mismo frame (cancelar, aceptar o rechazar la cancelación de un desafío).
  const ocupadoRef = useRef(false);

  const cargar = useCallback(async () => {
    const { data, error: err } = await misReservas();
    // Un fallo al recargar NO borra lo que ya se veía: antes la lista se
    // vaciaba y el error ocupaba la pantalla entera.
    if (!err) setLista(data || []);
    setError(err?.message || null);
    setCargando(false);
  }, []);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  const { retomar, dialogo, aviso: avisoPago, setAviso: setAvisoPago } = useRetomarPago(navigation, { alTerminar: cargar });

  // Recién pagada desde el Resumen: el comprobante va arriba, con la reserva
  // a la vista (auditoría B10). Se limpia el parámetro para que volver a
  // enfocar o recargar no lo repita.
  const pagada = route?.params?.pagada || null;
  useEffect(() => {
    if (!pagada) return;
    setAviso({ tono: 'success', texto: '¡Listo! Pagaste con tu saldo y la cancha quedó reservada a tu nombre. Aquí está, en tus próximas.' });
    navigation.setParams({ pagada: undefined });
  }, [pagada, navigation]);

  // La cancha de un desafío no la cancela uno solo: decide el otro club.
  const pideAlOtroClub = !!porCancelar?.esDesafioClub;
  const { proximas, historial } = separaReservas(lista);

  const confirmarCancelar = async () => {
    if (ocupadoRef.current || !porCancelar) return;
    ocupadoRef.current = true;
    setCancelando(true);
    setAvisoPago(null);
    const { data, error: err } = await cancelarMiReserva(porCancelar.id, null);
    ocupadoRef.current = false;
    setCancelando(false);
    setPorCancelar(null);
    if (err || !data?.ok) {
      // Como aviso sobre la lista, no como error de carga: la lista sigue ahí.
      setAviso({ tono: 'warning', texto: data?.reason || err?.message || 'No pudimos cancelar la reserva. Inténtalo de nuevo.' });
      return;
    }
    setAviso({
      tono: 'info',
      texto: data.cancelacion_estado === 'solicitada'
        ? 'Pedimos la cancelación al otro club. Te avisamos en cuanto responda.'
        : textoTrasCancelar(porCancelar),
    });
    cargar();
  };

  const responderCancelacion = async (reserva, acepta) => {
    if (ocupadoRef.current) return;
    ocupadoRef.current = true;
    setCancelando(true);
    const { data, error: err } = await responderCancelacionDesafio(reserva.id, acepta);
    ocupadoRef.current = false;
    setCancelando(false);
    if (err || !data?.ok) {
      setAviso({ tono: 'warning', texto: data?.reason || err?.message || 'No pudimos responder.' });
      return;
    }
    setAviso({
      tono: 'info',
      texto: acepta
        ? 'Cancha liberada. Si habían puesto su parte, se la devolvimos a los dos.'
        : 'Le avisamos al otro club que la cancha sigue en pie.',
    });
    cargar();
  };

  const ejecutar = (reserva, clave) => {
    if (clave === 'cancelar') { setPorCancelar(reserva); return; }
    // La única acción que también es del invitado: sin esto, a quien lo
    // sumaron a una reserva dividida le aparece en la lista y no tiene por
    // dónde poner su parte.
    if (clave === 'grupo') { navigation.navigate('ArmarReserva', { reservaId: reserva.id }); return; }
    // Retomar el pago por el camino vigente (saldo o cargar lo que falta):
    // `PagoReserva` era el cobro directo con tarjeta, que ya no existe.
    if (clave === 'pagar') { setAviso(null); retomar(reserva); }
  };

  const avisoVisible = avisoPago || aviso;

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Mis reservas</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={cargar} tintColor={C.green} />}
      >
        {cargando ? (
          <View style={{ gap: 12 }}>
            {[0, 1].map((i) => <Skeleton key={i} height={120} radius={20} />)}
          </View>
        ) : error && lista.length === 0 ? (
          <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard>
        ) : lista.length === 0 ? (
          <Vacio navigation={navigation} />
        ) : (
          <View style={{ gap: 20 }}>
            {error ? <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard> : null}
            {avisoVisible ? <NoticeCard tone={avisoVisible.tono}>{avisoVisible.texto}</NoticeCard> : null}

            {proximas.length ? (
              <View style={{ gap: 12 }}>
                <Text style={styles.seccion}>PRÓXIMAS · {proximas.length}</Text>
                {proximas.map((r) => (
                  <Tarjeta key={r.id} reserva={r} onAccion={ejecutar} onResponder={responderCancelacion} ocupado={cancelando} />
                ))}
              </View>
            ) : (
              <NoticeCard tone="info" icon={CalendarDays}>
                No tienes reservas por jugar. Las que hiciste antes están más abajo.
              </NoticeCard>
            )}

            {historial.length ? (
              <View style={{ gap: 12 }}>
                <Text style={styles.seccion}>ANTES · {historial.length}</Text>
                {historial.map((r) => (
                  <Tarjeta key={r.id} reserva={r} onAccion={ejecutar} onResponder={responderCancelacion} ocupado={cancelando} />
                ))}
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>

      <Sheet
        visible={!!porCancelar}
        onClose={() => setPorCancelar(null)}
        title={pideAlOtroClub ? '¿Pedir la cancelación?' : '¿Cancelar la reserva?'}
      >
        <Text style={styles.hojaTexto}>
          {pideAlOtroClub
            ? porCancelar?.estado === 'confirmada' || yaHayPartesPagadas(porCancelar)
              ? 'Es la cancha de un desafío: le pedimos la cancelación al otro club. La reserva sigue en pie hasta que acepte, y ahí se devuelve lo pagado.'
              : 'Es la cancha de un desafío: le pedimos la cancelación al otro club. La reserva sigue en pie hasta que acepte. Todavía no hay pagos que devolver.'
            : porCancelar?.estado === 'confirmada'
            ? 'Te devolvemos lo que pagaste y la hora vuelve a quedar disponible para otros grupos.'
            : yaHayPartesPagadas(porCancelar)
              ? 'Lo que se pagó vuelve al saldo de cada uno en el momento, y le avisamos al resto.'
              : 'Todavía no pagaste nada, así que no se devuelve ni se cobra nada.'}
        </Text>
        <Button
          label={pideAlOtroClub ? 'Sí, pedirla' : 'Sí, cancelar'}
          variant="destructive"
          style={{ marginTop: 16 }}
          loading={cancelando}
          onPress={confirmarCancelar}
        />
        <Button
          label="Mejor no"
          variant="secondary"
          style={{ marginTop: 9 }}
          disabled={cancelando}
          onPress={() => setPorCancelar(null)}
        />
      </Sheet>
      {dialogo}
    </SafeAreaView>
  );
}

/** Una reserva. Todo lo que hace falta saber sin abrir otra pantalla. */
function Tarjeta({ reserva, onAccion, onResponder, ocupado }) {
  const etiqueta = etiquetaDeEstado(reserva);
  const acciones = accionesDeReserva(reserva);
  const nota = textoDeCancelacion(reserva);
  // A una cancha que ya no es tuya no hay que llegar: ni el botón, ni la hora
  // en verde como si siguiera en pie.
  const cerrada = estaCerrada(reserva);
  const mapa = cerrada ? null : enlaceDeMapa(reserva, Platform.OS);
  const precio = lineaDePrecio(reserva);
  const solicitud = solicitudDeCancelacion(reserva);

  return (
    <Card padded={false} style={{ overflow: 'hidden' }}>
      <Foto uri={reserva.fotoUrl} style={styles.foto} alt={`Foto de ${reserva.complejoNombre}`}>
        <View style={styles.fotoBadge}>
          <Badge label={etiqueta.texto} tone={etiqueta.tono} />
        </View>
      </Foto>

      <View style={styles.cuerpo}>
        <Text style={styles.complejo} numberOfLines={1}>{reserva.complejoNombre}</Text>
        <Text style={styles.cancha} numberOfLines={1}>
          {[reserva.canchaNombre, reserva.canchaTipo].filter(Boolean).join(' · ')}
        </Text>

        <Text style={[styles.cuando, cerrada && { color: C.textSecondary }]}>
          {fechaLarga(reserva.fecha)} · {reserva.horaInicio}–{reserva.horaFin}
        </Text>

        {reserva.cobros.length ? (
          <Text style={styles.cobros}>
            Con {reserva.cobros.map((c) => c.nombre.toLowerCase()).join(', ')}
          </Text>
        ) : null}

        <View style={styles.totalFila}>
          <Text style={styles.totalK}>{precio.etiqueta}</Text>
          <Text style={styles.totalV}>{formatCLP(precio.monto)}</Text>
        </View>
        {precio.total ? (
          <Text style={styles.reparto}>
            {formatCLP(precio.total)} el partido, entre {precio.cupos}
          </Text>
        ) : null}

        {!reserva.soyOrganizador && !reserva.esDesafioClub ? (
          <Text style={styles.nota}>Te invitaron a este partido: lo organiza otra persona.</Text>
        ) : nota ? (
          <Text style={styles.nota}>{nota}</Text>
        ) : null}

        {/* LA SALIDA QUE NO EXISTÍA. La cancha de un desafío no la cancela un
            club solo: se le pide al otro. El aviso llegaba y no había dónde
            responder, así que una reserva confirmada quedaba cobrada y sin
            forma de cancelarse. */}
        {solicitud ? (
          <View style={styles.solicitud}>
            <Text style={styles.solicitudTitulo}>{solicitud.titulo}</Text>
            <Text style={styles.solicitudTexto}>{solicitud.texto}</Text>
            <View style={styles.solicitudBotones}>
              <Button
                label={solicitud.rechazar}
                variant="secondary"
                style={{ flex: 1 }}
                disabled={ocupado}
                onPress={() => onResponder(reserva, false)}
              />
              <Button
                label={solicitud.aceptar}
                style={{ flex: 1 }}
                disabled={ocupado}
                onPress={() => onResponder(reserva, true)}
              />
            </View>
          </View>
        ) : null}

        {mapa || acciones.length ? (
          <View style={styles.acciones}>
            {acciones.filter((a) => a.clave !== 'cancelar').map((a) => (
              <Button
                key={a.clave}
                label={a.label}
                style={styles.accionPrincipal}
                onPress={() => onAccion(reserva, a.clave)}
              />
            ))}
            {mapa ? (
              <Button
                label="Cómo llegar"
                variant="secondary"
                icon={MapPin}
                style={styles.accion}
                onPress={() => Linking.openURL(mapa).catch(() => {})}
              />
            ) : null}
            {acciones.filter((a) => a.clave === 'cancelar').map((a) => (
              <Button
                key={a.clave}
                label={a.label}
                variant="secondary"
                style={styles.accion}
                onPress={() => onAccion(reserva, a.clave)}
              />
            ))}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

function Vacio({ navigation }) {
  return (
    <View style={{ gap: 16 }}>
      <Card>
        <Text style={styles.vacioTitulo}>Todavía no has reservado nada</Text>
        <Text style={styles.vacioTexto}>
          Cuando reserves una cancha va a aparecer acá: a qué hora, dónde queda y cuánto pagaste.
        </Text>
      </Card>
      {/* A la pestaña de Reservas, no `goBack`: abierta desde un aviso, un
          enlace o el perfil, «atrás» no lleva a buscar canchas. */}
      <Button label="Buscar una cancha" onPress={() => irAPestana(navigation, 'ReservasTab')} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12,
  },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },

  seccion: { fontFamily: F.extraBold, fontSize: 11.5, letterSpacing: 0.8, color: C.textMuted },

  foto: {
    width: '100%', aspectRatio: 16 / 9, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.surfaceAlt,
  },
  fotoBadge: { position: 'absolute', left: 12, top: 12 },

  cuerpo: { padding: 16 },
  complejo: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  cancha: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, marginTop: 3 },
  cuando: { fontFamily: F.bold, fontSize: 13.5, color: C.green, marginTop: 10 },
  cobros: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 5 },

  totalFila: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 13, paddingTop: 13, borderTopWidth: 1, borderTopColor: C.dividerInner,
  },
  totalK: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary },
  totalV: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary },
  reparto: { fontFamily: F.medium, fontSize: 11.5, color: C.textMuted, marginTop: 4 },

  solicitud: {
    marginTop: 14,
    padding: 13,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.amberBorder,
    backgroundColor: C.amberSoft,
    gap: 4,
  },
  solicitudTitulo: { fontFamily: F.extraBold, fontSize: 14, color: C.textAmber },
  solicitudTexto: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textAmber },
  solicitudBotones: { flexDirection: 'row', gap: 9, marginTop: 10 },

  nota: { fontFamily: F.medium, fontSize: 11.5, lineHeight: 16.5, color: C.textMuted, marginTop: 11 },
  // La principal va sola en su fila: con tres en una, en un celular de 360
  // todos los textos se partían en dos líneas.
  acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 13 },
  accion: { flexGrow: 1 },
  accionPrincipal: { flexBasis: '100%' },

  hojaTexto: { fontFamily: F.medium, fontSize: 13, lineHeight: 19.5, color: C.textSecondary },
  vacioTitulo: { fontFamily: F.extraBold, fontSize: 17, color: C.textPrimary },
  vacioTexto: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 19.5, color: C.textSecondary, marginTop: 8 },
});
