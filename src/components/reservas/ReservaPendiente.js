import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

import { paleta as C, fuentes as F } from '../../theme/colors';
import { Card, Button, Badge } from './ui';
import { fechaRelativa } from '../../utils/recintoPantallas';
import { textoDePendiente, puedeRetomarPago } from '../../utils/misReservas';
import { formatCLP } from '../../services/reservasRules';

/**
 * Una reserva que se está armando, arriba en el inicio de Reservas
 * (2026-12-07). Dice qué falta, lleva a «El grupo» y deja cancelar.
 *
 * CANCELAR UNA PENDIENTE NO TIENE PLAZO: mientras no está confirmada, la
 * hora no es de nadie y lo pagado vuelve entero al saldo en el momento
 * (`cancelar_reserva`). La ventana de 12 horas es solo para las confirmadas.
 * Solo el organizador la cancela; el otro capitán o un jugador se sale desde
 * «El grupo».
 */
export default function ReservaPendiente({ reserva, onVer, onCancelar }) {
  const r = reserva;
  const cupos = Number(r.cupos) || 1;
  const listos = Number(r.listos) || 0;

  return (
    <Card style={styles.card}>
      <View style={styles.fila}>
        <View style={{ flex: 1 }}>
          <Text style={styles.rotulo}>
            {r.modalidad === 'capitanes' ? 'RESERVA ENTRE CAPITANES' : 'RESERVA PENDIENTE'}
          </Text>
          <Text style={styles.nombre} numberOfLines={1}>{r.complejoNombre}</Text>
          <Text style={styles.cuando} numberOfLines={1}>
            {[r.canchaNombre, `${fechaRelativa(r.fecha)} · ${r.horaInicio}–${r.horaFin}`].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {cupos > 1 ? <Badge label={`${listos}/${cupos}`} tone="amber" /> : null}
      </View>
      <Text style={styles.estado}>{textoDePendiente(r)}</Text>
      {r.cuota ? (
        <Text style={styles.monto}>
          {cupos <= 1 ? 'Total' : r.modalidad === 'capitanes' ? 'Cada capitán' : 'Cada uno'}: {formatCLP(r.cuota)}
        </Text>
      ) : null}
      <View style={styles.botones}>
        {/* Una «Pago yo todo» a medias se retoma pagando; una dividida abre
            «El grupo». El nombre del botón dice cuál de las dos pasa. */}
        <Button
          variant={puedeRetomarPago(r) ? 'primary' : 'secondary'}
          label={puedeRetomarPago(r) ? 'Ir a pagar' : cupos > 1 ? 'Ver el grupo' : 'Ver'}
          onPress={() => onVer(r)}
          style={{ flex: 1 }}
        />
        {r.soyOrganizador && r.puedeCancelar ? (
          <Button
            variant="secondary"
            label="Cancelar"
            onPress={() => onCancelar(r)}
            style={{ flex: 1 }}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 12, borderColor: C.amberBorder },
  fila: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  rotulo: { fontFamily: F.bold, fontSize: 10, letterSpacing: 1.3, color: C.amber, marginBottom: 4 },
  nombre: { fontFamily: F.extraBold, fontSize: 15.5, color: C.textPrimary },
  cuando: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, marginTop: 2 },
  estado: { fontFamily: F.bold, fontSize: 13, color: C.textPrimary, marginTop: 10 },
  monto: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 3 },
  botones: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
});
