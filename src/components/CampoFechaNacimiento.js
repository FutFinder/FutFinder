import React, { useRef } from 'react';
import { View, TextInput, StyleSheet } from 'react-native';

import { paleta as C } from '../theme/colors';

/**
 * Día, mes y año de nacimiento en tres casillas, como lo pide «Crear cuenta».
 * Lo usan el registro, «¿Dónde juegas?» y Editar perfil. `valor` es
 * `{ dd, mm, yyyy }` en texto; se valida con `validarFechaNacimiento`.
 */
export const FECHA_VACIA = { dd: '', mm: '', yyyy: '' };

export default function CampoFechaNacimiento({ valor, onCambio, inputStyle, style }) {
  const mmRef = useRef(null);
  const yyyyRef = useRef(null);

  const poner = (clave, largo, siguiente) => (texto) => {
    const limpio = texto.replace(/\D/g, '').slice(0, largo);
    onCambio({ ...valor, [clave]: limpio });
    if (limpio.length === largo) siguiente?.current?.focus();
  };
  const comunes = {
    placeholderTextColor: C.textMuted,
    keyboardType: 'number-pad',
    textAlign: 'center',
  };

  return (
    <View style={[styles.fila, style]}>
      <TextInput
        {...comunes}
        style={[inputStyle, styles.casilla]}
        placeholder="DD"
        value={valor.dd}
        onChangeText={poner('dd', 2, mmRef)}
        maxLength={2}
        accessibilityLabel="Día de nacimiento"
      />
      <TextInput
        {...comunes}
        ref={mmRef}
        style={[inputStyle, styles.casilla]}
        placeholder="MM"
        value={valor.mm}
        onChangeText={poner('mm', 2, yyyyRef)}
        maxLength={2}
        accessibilityLabel="Mes de nacimiento"
      />
      <TextInput
        {...comunes}
        ref={yyyyRef}
        style={[inputStyle, styles.anio]}
        placeholder="AAAA"
        value={valor.yyyy}
        onChangeText={poner('yyyy', 4)}
        maxLength={4}
        accessibilityLabel="Año de nacimiento"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fila: { flexDirection: 'row', gap: 8, marginTop: 9 },
  casilla: { width: 66, flexShrink: 0, marginTop: 0 },
  anio: { flex: 1, minWidth: 0, marginTop: 0 },
});
