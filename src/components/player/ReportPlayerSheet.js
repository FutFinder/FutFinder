import React, { useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  TextInput,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { Flag, Check, ArrowLeft } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
  alfa,
} from '../../theme/colors';
import { MOTIVOS_REPORTE } from '../../services/reports';
import { cierraLaHoja } from '../../utils/reporteDeContenido';

const MAX_DESC = 600;

/**
 * Hoja inferior para reportar a otro jugador.
 *
 * Flujo en dos pasos, para que nunca se envíe un reporte de un solo toque:
 *   1. 'form'    → elegir motivo + descripción opcional
 *   2. 'confirm' → resumen y confirmación explícita
 *
 * El resultado (éxito/error) lo comunica la pantalla con el Banner, que es el
 * patrón de feedback de la app. Esta hoja solo informa hacia arriba vía
 * `onSubmit`, que debe devolver `{ error }`.
 *
 * @param {string} username        A quién se reporta (solo para mostrar).
 * @param {Function} onSubmit      async ({ motivo, descripcion }) => { error }
 *
 * Sirve también para reportar contenido (un club, una foto de club, un
 * partido; migración 186): `titulo`, `queSeReporta` y `etiqueta` cambian
 * los textos; sin ellos dice lo de siempre, «Reportar esta cuenta».
 */
export default function ReportPlayerSheet({
  visible,
  username,
  onClose,
  onSubmit,
  titulo = 'Reportar esta cuenta',
  queSeReporta = null,
  etiqueta = 'Cuenta',
}) {
  const nombre = queSeReporta ?? `@${username}`;
  const [paso, setPaso] = useState('form');
  const [motivo, setMotivo] = useState(null);
  const [descripcion, setDescripcion] = useState('');
  const [enviando, setEnviando] = useState(false);

  const motivoLabel = MOTIVOS_REPORTE.find((m) => m.value === motivo)?.label || '';

  const cerrar = () => {
    if (enviando) return;
    setPaso('form');
    setMotivo(null);
    setDescripcion('');
    onClose?.();
  };

  const enviar = async () => {
    setEnviando(true);
    const { error } = (await onSubmit?.({ motivo, descripcion })) || {};
    setEnviando(false);
    // La pantalla muestra el resultado con su Banner. La hoja se limpia y se
    // cierra si salió bien o si el servidor lo rechazó para siempre («ya
    // reportaste esto»); con un fallo de red queda abierta para reintentar.
    if (cierraLaHoja(error)) {
      setPaso('form');
      setMotivo(null);
      setDescripcion('');
      if (error) onClose?.();
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={cerrar}
    >
      <Pressable style={styles.backdrop} onPress={cerrar}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.handle} />

          {paso === 'form' ? (
            <>
              <View style={styles.titleRow}>
                <Flag color={C.loss} size={18} strokeWidth={2} />
                <Text style={styles.title}>{titulo}</Text>
              </View>
              <Text style={styles.subtitle} numberOfLines={2}>
                Cuéntanos qué ocurre con {nombre}. {queSeReporta ? 'Quien lo publicó no sabrá que fuiste tú.' : 'No sabrá que fuiste tú.'}
              </Text>

              <ScrollView
                style={styles.reasons}
                contentContainerStyle={styles.reasonsContent}
                keyboardShouldPersistTaps="handled"
              >
                {MOTIVOS_REPORTE.map((m) => {
                  const activo = motivo === m.value;
                  return (
                    <Pressable
                      key={m.value}
                      onPress={() => setMotivo(m.value)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: activo }}
                      accessibilityLabel={`Motivo: ${m.label}`}
                      style={({ pressed }) => [
                        styles.reason,
                        activo && styles.reasonActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.reasonText, activo && styles.reasonTextActive]}>
                        {m.label}
                      </Text>
                      {activo && <Check color={C.green} size={16} strokeWidth={2.6} />}
                    </Pressable>
                  );
                })}

                <Text style={styles.descLabel}>Descripción (opcional)</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Cuenta brevemente qué pasó…"
                  placeholderTextColor={C.textMuted}
                  value={descripcion}
                  onChangeText={setDescripcion}
                  multiline
                  maxLength={MAX_DESC}
                  accessibilityLabel="Descripción del reporte, opcional"
                />
                <Text style={styles.counter}>
                  {descripcion.length} / {MAX_DESC}
                </Text>
              </ScrollView>

              <Pressable
                onPress={() => setPaso('confirm')}
                disabled={!motivo}
                accessibilityRole="button"
                accessibilityLabel="Continuar al resumen del reporte"
                style={({ pressed }) => [
                  styles.primary,
                  !motivo && styles.disabled,
                  pressed && motivo && { opacity: 0.85 },
                ]}
              >
                <Text style={styles.primaryText}>Continuar</Text>
              </Pressable>
              <Pressable
                onPress={cerrar}
                accessibilityRole="button"
                accessibilityLabel="Cancelar el reporte"
                style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.secondaryText}>Cancelar</Text>
              </Pressable>
            </>
          ) : (
            <>
              <View style={styles.titleRow}>
                <Pressable
                  onPress={() => !enviando && setPaso('form')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Volver a editar el reporte"
                >
                  <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
                </Pressable>
                <Text style={styles.title}>¿Enviar el reporte?</Text>
              </View>

              <View style={styles.summary}>
                <SummaryRow label={etiqueta} value={nombre} />
                <SummaryRow label="Motivo" value={motivoLabel} />
                {descripcion.trim() ? (
                  <SummaryRow label="Descripción" value={descripcion.trim()} multiline />
                ) : null}
              </View>

              <Text style={styles.warning}>
                El equipo de FutFinder revisará el reporte.{' '}
                {queSeReporta ? 'No se le avisa a quien lo publicó quién lo envió.' : 'No se le avisa quién lo envió.'}
              </Text>

              <Pressable
                onPress={enviar}
                disabled={enviando}
                accessibilityRole="button"
                accessibilityLabel="Confirmar y enviar el reporte"
                style={({ pressed }) => [
                  styles.danger,
                  enviando && styles.disabled,
                  pressed && !enviando && { opacity: 0.85 },
                ]}
              >
                {enviando ? (
                  <ActivityIndicator color={C.loss} />
                ) : (
                  <Text style={styles.dangerText}>Enviar reporte</Text>
                )}
              </Pressable>
              <Pressable
                onPress={cerrar}
                disabled={enviando}
                accessibilityRole="button"
                accessibilityLabel="Cancelar el reporte"
                style={({ pressed }) => [styles.secondary, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.secondaryText}>Cancelar</Text>
              </Pressable>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function SummaryRow({ label, value, multiline }) {
  return (
    <View style={[styles.sumRow, multiline && styles.sumRowColumn]}>
      <Text style={styles.sumLabel}>{label}</Text>
      <Text style={[styles.sumValue, multiline && styles.sumValueBlock]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: R.hero,
    borderTopRightRadius: R.hero,
    borderTopWidth: 1,
    borderColor: C.border,
    paddingHorizontal: S.screenPadding,
    paddingTop: 14,
    paddingBottom: 30,
    maxHeight: '88%',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 3,
    backgroundColor: alfa(C.tinta, 0.2),
    alignSelf: 'center',
    marginBottom: 14,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  title: {
    color: C.textPrimary,
    fontSize: 18,
    fontFamily: F.extraBold,
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  subtitle: { color: C.textSecondary, fontSize: 12.5, marginTop: 6, lineHeight: 18 },

  reasons: { marginTop: 14 },
  reasonsContent: { gap: 6, paddingBottom: 4 },
  reason: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 13,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.chip,
  },
  reasonActive: {
    borderColor: alfa(C.green, 0.4),
    backgroundColor: alfa(C.green, 0.10),
  },
  reasonText: { color: C.textPrimary, fontSize: 13.5, fontFamily: F.semiBold, flexShrink: 1 },
  reasonTextActive: { color: C.green, fontFamily: F.bold },

  descLabel: {
    color: C.textSecondary,
    fontSize: 12.5,
    fontFamily: F.bold,
    marginTop: 10,
  },
  input: {
    minHeight: 88,
    marginTop: 6,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceAlt,
    color: C.textPrimary,
    fontSize: 13.5,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    textAlignVertical: 'top',
  },
  counter: { color: C.textMuted, fontSize: 11, marginTop: 4, textAlign: 'right' },

  summary: {
    marginTop: 14,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceAlt,
    paddingHorizontal: 13,
    paddingVertical: 4,
  },
  sumRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
  },
  sumRowColumn: { flexDirection: 'column', alignItems: 'flex-start', gap: 4 },
  sumLabel: { color: C.textMuted, fontSize: 12 },
  sumValue: {
    color: C.textPrimary,
    fontSize: 13,
    fontFamily: F.bold,
    flexShrink: 1,
    textAlign: 'right',
  },
  sumValueBlock: { textAlign: 'left', fontFamily: F.medium, lineHeight: 18 },
  warning: {
    color: C.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 10,
  },

  primary: {
    minHeight: 52,
    marginTop: 14,
    borderRadius: R.iconBtn,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: C.greenInk, fontSize: 15, fontFamily: F.extraBold },
  danger: {
    minHeight: 52,
    marginTop: 14,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: alfa(C.red, 0.35),
    backgroundColor: alfa(C.red, 0.10),
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerText: { color: C.loss, fontSize: 15, fontFamily: F.bold },
  secondary: {
    minHeight: 46,
    marginTop: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: C.textSecondary, fontSize: 14, fontFamily: F.semiBold },
  disabled: { opacity: 0.45 },
});
