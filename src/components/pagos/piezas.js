import React from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';

import { paleta as C, medidas as S, fuentes as F } from '../../theme/colors';
import { Card, IconButton, Button, NoticeCard } from '../reservas/ui';
import { Skeleton } from '../reservas/recintoUi';
import { pesos, textoDeLinea } from '../../utils/liquidaciones';

/** El marco de las pantallas de pagos: cabecera, recarga, error y espera. */
export function MarcoDePagos({ navigation, titulo, onRecargar, refrescando, error, cargando, debajo, children }) {
  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <Text style={styles.headerTitle} numberOfLines={1}>{titulo}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={!!refrescando} onRefresh={onRecargar} tintColor={C.green} />}>
        {error ? (
          <>
            <NoticeCard tone="warning">{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={onRecargar} />
          </>
        ) : null}
        {cargando && !error ? <Card><Skeleton height={18} width="55%" /><Skeleton height={12} style={{ marginTop: 12 }} /></Card> : null}
        {children}
      </ScrollView>
      {debajo}
    </SafeAreaView>
  );
}

export function TituloDeSeccion({ children }) {
  return <Text style={styles.seccion} accessibilityRole="header">{children}</Text>;
}

/** Texto a la izquierda y monto a la derecha. Tocable sólo si trae `onPress`. */
export function FilaDeDinero({ titulo, detalle, monto, onPress }) {
  const contenido = (
    <>
      <View style={{ flex: 1 }}>
        <Text style={styles.filaTitulo}>{titulo}</Text>
        {detalle ? <Text style={styles.filaDetalle}>{detalle}</Text> : null}
      </View>
      {monto !== undefined ? (
        <Text style={[styles.filaMonto, monto < 0 && { color: C.textAmber }]}>{pesos(monto)}</Text>
      ) : null}
      {onPress ? <ChevronRight color={C.textSecondary} size={16} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.fila}>{contenido}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      accessibilityLabel={[titulo, detalle, monto !== undefined ? pesos(monto) : null].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.fila, pressed && { opacity: 0.8 }]}>
      {contenido}
    </Pressable>
  );
}

/** Las reservas y ajustes de un pago. `onLinea` sólo en tesorería. */
export function LineasDePago({ lineas = [], onLinea }) {
  return lineas.map((l) => {
    const t = textoDeLinea(l);
    return (
      <FilaDeDinero key={`${l.tipo}-${l.reserva_id}`} titulo={t.titulo}
        detalle={l.tipo === 'reserva' && l.anulada ? `${t.detalle} · Anulada después` : t.detalle} monto={l.monto}
        onPress={onLinea && l.tipo === 'reserva' && !l.anulada ? () => onLinea(l) : undefined} />
    );
  });
}

export function TotalesDePago({ base, descuento, neto, etiqueta = 'Total a transferir' }) {
  return (
    <View style={styles.totales}>
      <View style={styles.totalFila}><Text style={styles.filaDetalle}>Precio de las canchas</Text><Text style={styles.filaMonto}>{pesos(base)}</Text></View>
      <View style={styles.totalFila}><Text style={styles.filaDetalle}>Pasarela de pago</Text><Text style={[styles.filaMonto, { color: C.textAmber }]}>{pesos(-descuento)}</Text></View>
      <View style={styles.totalFila}><Text style={styles.filaTitulo}>{etiqueta}</Text><Text style={[styles.total, { color: C.green }]}>{pesos(neto)}</Text></View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12 },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 48, gap: 14 },
  seccion: { fontFamily: F.bold, fontSize: 15, color: C.textPrimary, marginTop: 10 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 8 },
  filaTitulo: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  filaDetalle: { fontFamily: F.medium, fontSize: 12.5, lineHeight: 18, color: C.textSecondary },
  filaMonto: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  totales: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12, marginTop: 6, gap: 8 },
  totalFila: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  total: { fontFamily: F.extraBold, fontSize: 18 },
});
