import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Phone, Share2 } from 'lucide-react-native';

import { paleta as C, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Button, Badge, NoticeCard } from '../components/reservas/ui';
import { Skeleton, FieldLabel, TextField } from '../components/reservas/recintoUi';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import useConfirmacion from '../components/useConfirmacion';
import { recintosDeTesoreria, fijarTelefonoDePagos, confirmarCuenta } from '../services/pagosRecinto';
import { formatearRut, nombreTipoCuenta, textoTransferencia } from '../utils/datosDePago';
import { compartirTexto } from '../utils/compartirTexto';

/**
 * Pagos a recintos: la vista de quien paga (padrón `tesoreros`, migración 279).
 *
 * Por ahora confirma cuentas: registrar el teléfono, llamar y confirmar. La
 * confirmación viaja con la versión de la cuenta que se está leyendo; si el
 * dueño la cambió mientras tanto, el servidor la rechaza y se vuelve a leer.
 */
export default function PagosRecintosScreen({ navigation }) {
  const [lista, setLista] = useState(null);
  const [error, setError] = useState(null);
  const [dosPasos, setDosPasos] = useState(false);
  const [refrescando, setRefrescando] = useState(false);
  const [telefonos, setTelefonos] = useState({});
  const [enCurso, setEnCurso] = useState(null);
  const [mensaje, setMensaje] = useState(null); // { id, tono, texto }
  const ocupado = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  const cargar = useCallback(async () => {
    const { data, error: e } = await recintosDeTesoreria();
    setRefrescando(false);
    if (e) {
      setDosPasos(!!e.pideDosPasos);
      setError(e.pideDosPasos ? null : e.message === 'NO_TESORERIA' ? 'Esta sección es sólo para quien paga a los recintos.' : e.message);
      return;
    }
    setDosPasos(false);
    setError(null);
    // Las que ya estaban conservan su lugar: al confirmar una, la tarjeta no
    // salta y su mensaje queda donde se tocó.
    setLista((antes) => {
      const lugar = new Map((antes || []).map((r, i) => [r.id, i]));
      return [...(data || [])].sort((a, b) => (lugar.get(a.id) ?? -1) - (lugar.get(b.id) ?? -1));
    });
  }, []);
  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  const hacer = async (id, accion, exito) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnCurso(id);
    setMensaje(null);
    const { error: e } = await accion();
    await cargar();
    ocupado.current = false;
    setEnCurso(null);
    if (e?.pideDosPasos) return;
    setMensaje(e ? { id, tono: 'warning', texto: e.message } : { id, tono: 'success', texto: exito });
  };

  const guardarTelefono = (r) => hacer(r.id, async () => {
    const res = await fijarTelefonoDePagos(r.id, telefonos[r.id]);
    if (!res.error) setTelefonos((t) => ({ ...t, [r.id]: undefined }));
    return res;
  }, 'Teléfono guardado.');

  const pedirConfirmacion = (r) => confirmar(`¿Confirmaste la cuenta de ${r.nombre}?`,
    `Hazlo sólo si llamaste al ${r.telefono_pagos} y te leyeron el RUT y el número de cuenta que ves acá.`,
    () => hacer(r.id, () => confirmarCuenta(r.id, r.version_cuenta), 'Cuenta confirmada. Ya se le puede pagar.'),
    { confirmar: 'Sí, confirmar', cancelar: 'Todavía no', tono: 'positivo' });

  const compartir = async (r) => {
    const res = await compartirTexto(textoTransferencia(r.datos));
    if (res === 'copiado') setMensaje({ id: r.id, tono: 'success', texto: 'Datos copiados.' });
    if (res === 'error') setMensaje({ id: r.id, tono: 'warning', texto: 'No pudimos copiar los datos.' });
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Pagos a recintos</Text>
      </View>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refrescando} onRefresh={() => { setRefrescando(true); cargar(); }} tintColor={C.green} />}>
        {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} /> : null}
        {!dosPasos && error ? (
          <>
            <NoticeCard tone="warning">{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargar} />
          </>
        ) : null}
        {!dosPasos && !error && !lista ? <Card><Skeleton height={18} width="55%" /><Skeleton height={12} style={{ marginTop: 12 }} /></Card> : null}
        {!dosPasos && lista?.length === 0 ? <NoticeCard>Todavía no hay recintos aprobados ni en revisión.</NoticeCard> : null}

        {!dosPasos && lista ? lista.map((r) => {
          const escrito = telefonos[r.id];
          const editaTelefono = !r.telefono_pagos || escrito !== undefined;
          const ocupada = enCurso === r.id;
          return (
            <Card key={r.id}>
              <View style={styles.fila}>
                <Text style={styles.nombre}>{r.nombre}</Text>
                <Badge tone={r.cuenta_confirmada ? 'green' : 'amber'}
                  label={r.cuenta_confirmada ? 'Confirmada' : r.datos ? 'Por confirmar' : 'Sin cuenta'} />
              </View>
              <Text style={styles.ayuda}>{r.mandato ? 'Acuerdo de pagos aceptado' : 'Todavía no acepta el acuerdo de pagos'}</Text>

              {r.datos ? (
                <View style={styles.datos}>
                  <Text style={styles.dato} selectable>{r.datos.razon_social}</Text>
                  <Text style={styles.dato} selectable>{formatearRut(r.datos.rut)}</Text>
                  <Text style={styles.dato} selectable>{`${r.datos.banco} · ${nombreTipoCuenta(r.datos.tipo_cuenta)}`}</Text>
                  <Text style={styles.dato} selectable>{r.datos.numero_cuenta}</Text>
                  <Text style={styles.dato} selectable>{r.datos.correo}</Text>
                </View>
              ) : null}

              {editaTelefono ? (
                <View style={{ marginTop: 14 }}>
                  <FieldLabel>Teléfono de pagos</FieldLabel>
                  <TextField value={escrito ?? ''} onChangeText={(v) => setTelefonos((t) => ({ ...t, [r.id]: v }))}
                    keyboardType="phone-pad" placeholder="9 1234 5678" maxLength={16} accessibilityLabel={`Teléfono de pagos de ${r.nombre}`} />
                  {r.telefono_solicitud ? (
                    <Text style={styles.ayuda}>{`En su solicitud dejó el ${r.telefono_solicitud}. Verifica que sea del recinto antes de usarlo.`}</Text>
                  ) : null}
                  <Button label="Guardar teléfono" variant="secondary" style={{ marginTop: 10 }}
                    disabled={!String(escrito || '').trim() || !!enCurso} loading={ocupada} onPress={() => guardarTelefono(r)} />
                  {r.telefono_pagos ? (
                    <Text style={[styles.enlace, { textAlign: 'center' }]} accessibilityRole="button"
                      onPress={() => setTelefonos((t) => ({ ...t, [r.id]: undefined }))}>Dejar el que estaba</Text>
                  ) : null}
                </View>
              ) : (
                <View style={[styles.fila, { marginTop: 14 }]}>
                  <Text style={styles.telefono} selectable>{r.telefono_pagos}</Text>
                  <IconButton icon={Phone} accessibilityLabel={`Llamar a ${r.nombre}`} onPress={() => Linking.openURL(`tel:${r.telefono_pagos}`).catch(() => {})} />
                  <Text style={styles.enlace} accessibilityRole="button" onPress={() => setTelefonos((t) => ({ ...t, [r.id]: r.telefono_pagos }))}>Cambiar</Text>
                </View>
              )}

              {mensaje?.id === r.id ? <View style={{ marginTop: 12 }}><NoticeCard tone={mensaje.tono}>{mensaje.texto}</NoticeCard></View> : null}

              {r.datos && !r.cuenta_confirmada ? (
                <Button label="Confirmar cuenta" style={{ marginTop: 14 }} loading={ocupada && !editaTelefono}
                  disabled={editaTelefono || !!enCurso} onPress={() => pedirConfirmacion(r)} />
              ) : null}
              {r.datos && r.cuenta_confirmada ? (
                <Button label="Copiar datos para transferir" icon={Share2} variant="secondary" style={{ marginTop: 14 }} onPress={() => compartir(r)} />
              ) : null}
            </Card>
          );
        }) : null}
      </ScrollView>
      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12 },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 48, gap: 14 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nombre: { flex: 1, fontFamily: F.bold, fontSize: 16, color: C.textPrimary },
  ayuda: { fontFamily: F.medium, fontSize: 12, lineHeight: 17.5, color: C.textSecondary, marginTop: 7 },
  datos: { marginTop: 12, gap: 5 },
  dato: { fontFamily: F.semiBold, fontSize: 13.5, color: C.textPrimary },
  telefono: { flex: 1, fontFamily: F.bold, fontSize: 15, color: C.textPrimary },
  enlace: { fontFamily: F.bold, fontSize: 13, color: C.green, paddingVertical: 10 },
});
