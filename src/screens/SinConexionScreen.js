import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WifiOff } from 'lucide-react-native';

import { Button } from '../components/reservas/ui';
import { paleta as C, fuentes as F } from '../theme/colors';

/** Cuánto se espera en blanco antes de decir que se está conectando. */
const PACIENCIA_MS = 2500;

/**
 * Lo que se ve al abrir la app mientras la sesión no está resuelta. Sin señal
 * la renovación puede tardar medio minuto: antes ese rato era una pantalla
 * vacía. No usa la navegación, que todavía no existe.
 */
export default function SinConexionScreen({ conectando = false, onReintentar }) {
  const [mostrar, setMostrar] = useState(!conectando);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!conectando) { setMostrar(true); return undefined; }
    const t = setTimeout(() => setMostrar(true), PACIENCIA_MS);
    return () => clearTimeout(t);
  }, [conectando]);

  const reintentar = async () => {
    if (ocupado) return;
    setOcupado(true);
    await onReintentar?.();
    setOcupado(false);
  };

  if (!mostrar) return <View style={styles.root} />;
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.centro}>
        {conectando ? (
          <>
            <ActivityIndicator color={C.green} />
            <Text style={styles.texto}>Conectando…</Text>
          </>
        ) : (
          <>
            <WifiOff color={C.textSecondary} size={34} strokeWidth={1.8} />
            <Text style={styles.titulo}>Sin conexión</Text>
            <Text style={styles.texto}>
              Tu sesión sigue abierta. Cuando vuelva tu internet entras sin escribir nada.
            </Text>
            <Button
              label={ocupado ? 'Conectando…' : 'Reintentar'}
              loading={ocupado}
              onPress={reintentar}
              style={{ alignSelf: 'stretch', marginTop: 10 }}
            />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  centro: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 28,
    width: '100%', maxWidth: 420, alignSelf: 'center',
  },
  titulo: { fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  texto: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.textSecondary, textAlign: 'center' },
});
