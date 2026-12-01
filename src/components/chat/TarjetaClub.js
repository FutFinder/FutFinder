import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

import { paleta as C, radios as R, fuentes as F } from '../../theme/colors';

/**
 * Tarjeta del club en el chat (migración 211): el resumen de un partido o
 * un logro nuevo. Va centrada y sin avatar, como un aviso del club y no
 * como la burbuja de una persona. Recibe la tarjeta ya normalizada
 * (`normalizarTarjeta` en utils/tarjetasClub.js).
 */
export default function TarjetaClub({ tarjeta, firmadoPor }) {
  if (!tarjeta) return null;

  if (tarjeta.tipo === 'logro') {
    return (
      <View style={styles.fila}>
        <View style={[styles.tarjeta, styles.logro]} accessibilityRole="summary">
          <Text style={styles.logroEmoji}>{tarjeta.emoji}</Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.etiqueta}>LOGRO DEL CLUB</Text>
            <Text style={styles.logroTitulo}>{tarjeta.titulo}</Text>
            {tarjeta.detalle ? <Text style={styles.detalle}>{tarjeta.detalle}</Text> : null}
          </View>
        </View>
      </View>
    );
  }

  const colorDesenlace =
    tarjeta.desenlace === 'V' ? C.green : tarjeta.desenlace === 'D' ? C.red : tarjeta.desenlace === 'E' ? C.amber : C.textSecondary;

  return (
    <View style={styles.fila}>
      <View style={styles.tarjeta} accessibilityRole="summary">
        <Text style={styles.etiqueta}>RESUMEN DEL PARTIDO · VS {String(tarjeta.rivalNombre).toUpperCase()}</Text>
        <Text style={[styles.titular, { color: colorDesenlace }]}>{tarjeta.titular}</Text>
        {tarjeta.goles ? <Linea icono="⚽" rotulo="Goles" texto={tarjeta.goles} /> : null}
        {tarjeta.asistencias ? <Linea icono="🅰️" rotulo="Asistencias" texto={tarjeta.asistencias} /> : null}
        {tarjeta.mvp ? <Linea icono="⭐" rotulo="MVP" texto={tarjeta.mvp} /> : null}
        {tarjeta.racha ? <Text style={styles.racha}>{tarjeta.racha}</Text> : null}
        {firmadoPor ? <Text style={styles.firma}>Cerró la nómina {firmadoPor}</Text> : null}
      </View>
    </View>
  );
}

function Linea({ icono, rotulo, texto }) {
  return (
    <Text style={styles.linea}>
      {`${icono}  `}
      <Text style={styles.lineaRotulo}>{rotulo}: </Text>
      {texto}
    </Text>
  );
}

const styles = StyleSheet.create({
  fila: { alignItems: 'center', paddingVertical: 6, paddingHorizontal: 12 },
  tarjeta: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 14,
    gap: 6,
  },
  logro: { flexDirection: 'row', alignItems: 'center', gap: 12, borderColor: C.greenBorder },
  logroEmoji: { fontSize: 30 },
  logroTitulo: { color: C.textPrimary, fontSize: 16, fontFamily: F.extraBold },
  etiqueta: { color: C.textMuted, fontSize: 10.5, fontFamily: F.bold, letterSpacing: 0.6 },
  titular: { fontSize: 22, fontFamily: F.extraBold, letterSpacing: -0.3 },
  linea: { color: C.textPrimary, fontSize: 13.5, lineHeight: 19 },
  lineaRotulo: { color: C.textSecondary, fontFamily: F.semiBold },
  detalle: { color: C.textSecondary, fontSize: 12.5, marginTop: 2 },
  racha: { color: C.amber, fontSize: 13.5, fontFamily: F.bold, marginTop: 2 },
  firma: { color: C.textFaint, fontSize: 11, marginTop: 4 },
});
