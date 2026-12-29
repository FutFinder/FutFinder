import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ShieldCheck } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../../theme/colors';
import { Card, Button } from './ui';
import { FieldLabel, TextField } from './recintoUi';
import { misFactoresTotp, verificarCodigo } from '../../services/mfa';
import { codigoCompleto, normalizarCodigo } from '../../services/mfaPolicy';

/**
 * Lo que se ve cuando el servidor pide la verificación en dos pasos y la
 * sesión no la tiene: antes de los datos bancarios, y en el panel.
 *
 * Son DOS casos: quien nunca la activó va a activarla; quien ya la tiene (la
 * activó en otro teléfono con esta sesión abierta) sólo escribe el código acá.
 * Mandar al segundo a la pantalla de activar era un callejón: ahí dice «Está
 * activada» y no hay nada que hacer.
 */
export default function PuertaDosPasos({
  navigation,
  onListo,
  titulo = 'Protege tus datos de pago',
  motivo = 'Acá se ven cuentas bancarias. Para entrar necesitas',
}) {
  const [factor, setFactor] = useState(undefined); // undefined = averiguando; null = no tiene
  const [error, setError] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [enviando, setEnviando] = useState(false);

  const averiguar = useCallback(async () => {
    const { data, error: e } = await misFactoresTotp();
    if (e) { setError(e.message); return; }
    setError(null);
    setFactor(data[0] || null);
  }, []);
  useFocusEffect(useCallback(() => { averiguar(); }, [averiguar]));

  const verificar = async () => {
    if (enviando || !codigoCompleto(codigo)) return;
    setEnviando(true);
    const { error: e } = await verificarCodigo({ factorId: factor.id, codigo });
    setEnviando(false);
    if (e) { setCodigo(''); setError(e.message); return; }
    setError(null);
    onListo();
  };

  return (
    <Card>
      <View style={styles.fila}>
        <ShieldCheck color={C.green} size={26} strokeWidth={2} />
        <Text style={styles.titulo}>{titulo}</Text>
      </View>
      <Text style={styles.texto}>
        {factor
          ? 'Escribe el código de 6 dígitos que muestra tu app de autenticación.'
          : `${motivo} la verificación en dos pasos: un código de una app en tu teléfono, además de tu contraseña. Se activa en un par de minutos.`}
      </Text>
      {factor ? (
        <View style={{ marginTop: 14 }}>
          <FieldLabel>Código</FieldLabel>
          <TextField
            value={codigo}
            onChangeText={(t) => setCodigo(normalizarCodigo(t))}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="123456"
            accessibilityLabel="Código de 6 dígitos"
            onSubmitEditing={verificar}
          />
        </View>
      ) : null}
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
      <View style={{ marginTop: 14 }}>
        {factor ? (
          <Button label="Entrar" onPress={verificar} loading={enviando} disabled={!codigoCompleto(codigo)} />
        ) : factor === null ? (
          <Button label="Activar verificación en dos pasos" onPress={() => navigation.navigate('MfaSetup', { alTerminar: 'volver' })} />
        ) : error ? (
          <Button label="Reintentar" variant="secondary" onPress={averiguar} />
        ) : <Button label="Cargando…" disabled loading onPress={() => {}} />}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titulo: { flex: 1, color: C.textPrimary, fontFamily: F.bold, fontSize: 16 },
  texto: { color: C.textSecondary, fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, marginTop: 10 },
  error: { color: C.red, fontFamily: F.medium, fontSize: 13, marginTop: 10 },
});
