import React from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { ChevronRight, MessageSquare, UserPlus } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
  alfa,
} from '../../theme/colors';

/**
 * Piezas sueltas de la conversación y de la bandeja: separador de día,
 * píldora de contexto, cargador de mensajes anteriores, estado vacío del
 * hilo y la tarjeta de solicitudes de amistad.
 */

/** Separador HOY / AYER / MAR 12 AGO. */
export function DayDivider({ label }) {
  return (
    <View style={styles.day} accessibilityRole="header">
      <View style={styles.dayLine} />
      <Text style={styles.dayText}>{label}</Text>
      <View style={styles.dayLine} />
    </View>
  );
}

/** Píldora centrada con el contexto del grupo ('Chat del partido · 10 confirmados'). */
export function ContextPill({ icon, label }) {
  return (
    <View style={styles.pill}>
      {icon}
      <Text style={styles.pillText}>{label}</Text>
    </View>
  );
}

/** Cabecera de la lista: cargar mensajes anteriores. */
export function LoadEarlier({ loading, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      accessibilityRole="button"
      accessibilityLabel="Cargar mensajes anteriores"
      style={({ pressed }) => [styles.earlier, pressed && { opacity: 0.7 }]}
    >
      {loading ? (
        <ActivityIndicator color={C.green} size="small" />
      ) : (
        <Text style={styles.earlierText}>Cargar mensajes anteriores</Text>
      )}
    </Pressable>
  );
}

/** Conversación sin mensajes. */
export function ThreadEmpty({ title, message }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <MessageSquare color={alfa(C.green, 0.75)} size={26} strokeWidth={1.6} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyText}>{message}</Text> : null}
    </View>
  );
}

/** Acceso denegado a una conversación (no eres miembro / no estás inscrito). */
export function ThreadDenied({ title, message, onBack, onRetry, accion = null }) {
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, styles.emptyIconMuted]}>
        <MessageSquare color={C.textFaint} size={26} strokeWidth={1.6} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {!!message && <Text style={styles.emptyText}>{message}</Text>}
      {!!onRetry && (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Reintentar"
          style={({ pressed }) => [styles.deniedBtn, pressed && { opacity: 0.8 }]}
        >
          <Text style={styles.deniedBtnText}>Reintentar</Text>
        </Pressable>
      )}
      {!!accion && (
        <Pressable
          onPress={accion.onPress}
          accessibilityRole="button"
          accessibilityLabel={accion.label}
          style={({ pressed }) => [styles.deniedBtn, pressed && { opacity: 0.8 }]}
        >
          <Text style={styles.deniedBtnText}>{accion.label}</Text>
        </Pressable>
      )}
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Volver"
        style={({ pressed }) => [styles.deniedBtn, pressed && { opacity: 0.8 }]}
      >
        <Text style={styles.deniedBtnText}>Volver</Text>
      </Pressable>
    </View>
  );
}

/** Tarjeta de la bandeja: «N solicitudes de amistad». */
export function FriendRequestsCard({ requests, onPress }) {
  const n = requests.length;
  if (n === 0) return null;
  const names = requests
    .slice(0, 2)
    .map((r) => '@' + r.username)
    .join(' y ');

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${n} ${n === 1 ? 'solicitud' : 'solicitudes'} de amistad de ${names}`}
      style={({ pressed }) => [styles.reqCard, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.reqIcon}>
        <UserPlus color={C.green} size={19} strokeWidth={1.9} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.reqTitle}>
          {n} {n === 1 ? 'solicitud de amistad' : 'solicitudes de amistad'}
        </Text>
        <Text style={styles.reqNames} numberOfLines={1}>
          {names}
          {n > 2 ? ` y ${n - 2} más` : ''}
        </Text>
      </View>
      <ChevronRight color={C.green} size={18} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  day: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 10 },
  dayLine: { flex: 1, height: 1, backgroundColor: alfa(C.tinta, 0.07) },
  dayText: {
    color: C.textMuted,
    fontSize: 10,
    fontFamily: F.extraBold,
    letterSpacing: 1.2,
  },

  pill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 16,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.hairline,
  },
  pillText: { color: C.textSecondary, fontSize: 11, fontFamily: F.bold },

  earlier: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  earlierText: { color: C.green, fontSize: 12.5, fontFamily: F.extraBold },

  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 30,
    paddingVertical: 40,
  },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyIconMuted: { borderColor: C.borderSoft },
  emptyTitle: {
    color: C.textPrimary,
    fontSize: 17,
    fontFamily: F.extraBold,
    textAlign: 'center',
  },
  emptyText: {
    marginTop: 7,
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 21,
    textAlign: 'center',
  },
  deniedBtn: {
    marginTop: 22,
    minHeight: 46,
    justifyContent: 'center',
    paddingHorizontal: 22,
    borderRadius: 23,
    borderWidth: 1,
    borderColor: alfa(C.green, 0.45),
  },
  deniedBtnText: { color: C.green, fontSize: 13.5, fontFamily: F.extraBold },

  reqCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: R.cardSm,
    backgroundColor: alfa(C.green, 0.08),
    borderWidth: 1,
    borderColor: alfa(C.green, 0.3),
  },
  reqIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: alfa(C.green, 0.16),
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqTitle: { color: C.textPrimary, fontSize: 14, fontFamily: F.extraBold },
  reqNames: {
    marginTop: 2,
    color: C.textSecondary,
    fontSize: 12,
    fontFamily: F.medium,
  },
});

export const CHAT_GUTTER = S.screenPadding;
