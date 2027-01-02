import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft } from 'lucide-react-native';

import { paleta as C, medidas as S, fuentes as F } from '../theme/colors';
import { Card, Chip, IconButton, Button, NoticeCard } from '../components/reservas/ui';
import { Skeleton } from '../components/reservas/recintoUi';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import CuentasDeRecintos from '../components/pagos/CuentasDeRecintos';
import HojaDeReserva from '../components/pagos/HojaDeReserva';
import PagosDeLaSemana from '../components/pagos/PagosDeLaSemana';
import usePagos from '../components/pagos/usePagos';
import { pagosDeTesoreria } from '../services/pagosRecinto';

/** Pagos a recintos, para quien está en `tesoreros`: qué transferir y a qué cuentas. */
export default function PagosRecintosScreen({ navigation }) {
  const [vista, setVista] = useState('pagos');
  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle}>Pagos a recintos</Text>
      </View>
      <View style={styles.vistas}>
        <Chip label="Pagos" active={vista === 'pagos'} onPress={() => setVista('pagos')} />
        <Chip label="Cuentas" active={vista === 'cuentas'} onPress={() => setVista('cuentas')} />
      </View>
      {vista === 'pagos' ? <Pagos navigation={navigation} /> : <CuentasDeRecintos navigation={navigation} />}
    </SafeAreaView>
  );
}

function Pagos({ navigation }) {
  const { info, error, dosPasos, refrescando, cargar, recargar, cargando } = usePagos(pagosDeTesoreria);
  const [retenida, setRetenida] = useState(null);
  const [aviso, setAviso] = useState(null);
  return (
    <>
      <ScrollView contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refrescando} onRefresh={recargar} tintColor={C.green} />}>
        {dosPasos ? <PuertaDosPasos navigation={navigation} onListo={cargar} /> : null}
        {error ? (
          <>
            <NoticeCard tone="warning">{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargar} />
          </>
        ) : null}
        {cargando ? <Card><Skeleton height={18} width="55%" /><Skeleton height={12} style={{ marginTop: 12 }} /></Card> : null}
        {aviso ? <NoticeCard tone="success">{aviso}</NoticeCard> : null}
        {info ? <PagosDeLaSemana info={info} navigation={navigation} onRetenida={(r) => { setAviso(null); setRetenida(r); }} /> : null}
      </ScrollView>
      <HojaDeReserva reserva={retenida} retenida onCerrar={() => setRetenida(null)}
        onHecho={(texto) => { setRetenida(null); setAviso(texto); cargar(); }} />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12 },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  vistas: { flexDirection: 'row', gap: 8, paddingHorizontal: S.screenPadding, paddingBottom: 14 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 48, gap: 14 },
});
