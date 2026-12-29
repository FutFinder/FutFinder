import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';

import { Sheet, Chip, Button } from './ui';
import { paleta as C, fuentes as F } from '../../theme/colors';
import { diasParaElegir, horasParaElegir } from '../../utils/cuandoReservar';

/**
 * «¿Cuándo?» de la portada de Reservas: un día (hoy y los trece siguientes) y,
 * si se quiere, una hora. Lo elegido se aplica al tocar «Ver canchas libres»;
 * cerrar la hoja sin aplicarlo no cambia nada.
 */
export default function CuandoSheet({ visible, onClose, hoy, cuando, onAplicar }) {
  const dias = diasParaElegir(hoy);
  const [fecha, setFecha] = useState(cuando?.fecha || hoy);
  const [hora, setHora] = useState(cuando?.hora || null);

  const horas = horasParaElegir(fecha);
  // Una hora elegida para otro día, o que ya pasó, vale «cualquier hora».
  const horaVigente = horas.includes(hora) ? hora : null;

  // Al abrirla parte de lo que ya estaba elegido.
  useEffect(() => {
    if (visible) {
      setFecha(cuando?.fecha || hoy);
      setHora(cuando?.hora || null);
    }
  }, [visible, cuando, hoy]);

  return (
    <Sheet visible={visible} onClose={onClose} title="¿Cuándo quieres jugar?">
      <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
        <Text style={styles.sectionLabel}>DÍA</Text>
        <View style={styles.chipRow}>
          {dias.map((d) => (
            <Chip key={d.fecha} label={d.label} active={fecha === d.fecha} onPress={() => setFecha(d.fecha)} />
          ))}
        </View>

        <Text style={[styles.sectionLabel, { marginTop: 22 }]}>HORA</Text>
        <View style={styles.chipRow}>
          <Chip label="Cualquier hora" active={!horaVigente} onPress={() => setHora(null)} />
          {horas.map((h) => (
            <Chip key={h} label={h} active={horaVigente === h} onPress={() => setHora(h)} />
          ))}
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Text
          onPress={() => {
            onAplicar(null);
            onClose();
          }}
          style={styles.limpiar}
        >
          Limpiar
        </Text>
        <View style={{ flex: 1 }}>
          <Button
            label="Ver canchas libres"
            onPress={() => {
              onAplicar({ fecha, hora: horaVigente });
              onClose();
            }}
          />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    fontFamily: F.bold,
    fontSize: 10.5,
    letterSpacing: 1.5,
    color: C.textSecondary,
    marginBottom: 10,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 14 },
  limpiar: { fontFamily: F.bold, fontSize: 14, color: C.textSecondary },
});
