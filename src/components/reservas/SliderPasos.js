import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, PanResponder } from 'react-native';

import { paleta as C, fuentes as F } from '../../theme/colors';

/**
 * Una barra con un solo tirador que salta entre pasos fijos (distancia en km,
 * precio por hora). Se arrastra o se toca en cualquier punto de la barra.
 *
 * Con pasos y no un número libre a propósito: «hasta 13,4 km» no le sirve a
 * nadie, y en un teléfono es imposible dejar el dedo justo en un valor.
 *
 * @param {Array}    pasos      valores posibles, en orden; `null` = sin límite.
 * @param {*}        valor      el paso elegido.
 * @param {Function} onChange   recibe el paso nuevo.
 * @param {Function} etiqueta   paso → texto (para el lector de pantalla y las puntas).
 * @param {string[]} puntas     textos cortos bajo los extremos, p. ej. ['2 km', 'Sin límite'].
 * @param {string}   accessibilityLabel
 */
export default function SliderPasos({ pasos, valor, onChange, etiqueta, puntas, accessibilityLabel }) {
  const [ancho, setAncho] = useState(0);
  const indice = Math.max(0, pasos.indexOf(valor));
  const ultimo = pasos.length - 1;

  // El PanResponder se arma una vez: lee el estado por referencias.
  const datos = useRef({ ancho: 0, pasos, onChange, inicioX: 0, actual: indice });
  datos.current.ancho = ancho;
  datos.current.pasos = pasos;
  datos.current.onChange = onChange;
  datos.current.actual = indice;

  const irA = (x) => {
    const d = datos.current;
    if (!d.ancho) return;
    const n = d.pasos.length - 1;
    const i = Math.min(n, Math.max(0, Math.round((x / d.ancho) * n)));
    if (i !== d.actual) {
      d.actual = i;
      d.onChange(d.pasos[i]);
    }
  };

  const gesto = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // Que el ScrollView de la hoja no se robe el arrastre horizontal.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          datos.current.inicioX = evt.nativeEvent.locationX;
          irA(evt.nativeEvent.locationX);
        },
        onPanResponderMove: (_evt, g) => irA(datos.current.inicioX + g.dx),
      }),
    []
  );

  const pct = ultimo > 0 ? (indice / ultimo) * 100 : 0;
  const texto = etiqueta ? etiqueta(pasos[indice]) : String(pasos[indice]);

  return (
    <View>
      <View
        style={styles.zona}
        onLayout={(e) => setAncho(e.nativeEvent.layout.width)}
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: texto }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const i = e.nativeEvent.actionName === 'increment' ? Math.min(ultimo, indice + 1) : Math.max(0, indice - 1);
          if (i !== indice) onChange(pasos[i]);
        }}
        {...gesto.panHandlers}
      >
        <View pointerEvents="none" style={styles.track} />
        <View pointerEvents="none" style={[styles.fill, { width: `${pct}%` }]} />
        {pasos.map((_, i) => (
          <View
            key={i}
            pointerEvents="none"
            style={[styles.marca, { left: `${ultimo > 0 ? (i / ultimo) * 100 : 0}%` }, i <= indice && styles.marcaOn]}
          />
        ))}
        <View pointerEvents="none" style={[styles.tirador, { left: `${pct}%` }]} />
      </View>
      {puntas ? (
        <View style={styles.puntas} pointerEvents="none">
          <Text style={styles.punta}>{puntas[0]}</Text>
          <Text style={styles.punta}>{puntas[1]}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // La zona táctil es más alta que la barra: un dedo no apunta a 4 puntos.
  zona: { height: 32, justifyContent: 'center', marginHorizontal: 9 },
  track: { height: 4, borderRadius: 2, backgroundColor: C.surfaceAlt },
  fill: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: C.green },
  marca: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    marginLeft: -2,
    backgroundColor: C.border,
  },
  marcaOn: { backgroundColor: C.green },
  tirador: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    marginLeft: -11,
    backgroundColor: C.green,
    borderWidth: 3,
    borderColor: C.bg,
  },
  puntas: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  punta: { fontFamily: F.semiBold, fontSize: 11, color: C.textMuted },
});
