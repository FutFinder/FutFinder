import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, Share, Linking, Platform } from 'react-native';
import {
  MessageCircle,
  Instagram,
  Link2,
  Share2,
  Send,
  Check,
  Trophy,
} from 'lucide-react-native';

import Sheet from './Sheet';
import { GhostButton, Note } from './ui';
import {
  paleta as C,
  radios as R,
  fuentes as F,
} from '../../theme/colors';
import { formatFechaCorta } from './DateTimeSheets';
import { cuotaLabel, hasFinished } from '../../services/matchRules';
import { resumenDeJugadores } from '../../utils/asientos.js';
import { URL_PUBLICA } from '../../utils/direccionPublica';

/**
 * Hoja de compartir del partido.
 *
 * Comparte solo el enlace público: título, cancha, comuna, fecha y cupos.
 * Nunca la ubicación del usuario ni datos personales de los jugadores.
 */

// La dirección sale de `utils/direccionPublica.js` (hoy `www.futfinder.cl`).
const BASE_URL = `${URL_PUBLICA}/p/`;

export function matchShareUrl(match) {
  return BASE_URL + (match?.id || '');
}

export function matchShareText(match) {
  if (!match) return '';
  const when = match.hora
    ? `${formatFechaCorta(match.hora)} ${new Date(match.hora)
        .toTimeString()
        .slice(0, 5)}`
    : '';
  const cupos =
    resumenDeJugadores(match) ||
    (match.cupos_disponibles != null
      ? `${match.cupos_disponibles} ${match.cupos_disponibles === 1 ? 'cupo' : 'cupos'}`
      : '');
  // Cancelado o ya jugado no se comparte como invitación: sin cupos ni cuota.
  const cierre = match.estado === 'cancelado'
    ? 'Partido cancelado'
    : match.estado === 'finalizado' || hasFinished(match) ? 'Este partido ya se jugó' : null;
  const partes = [
    `${match.titulo}`,
    cierre,
    when,
    [match.cancha_nombre, match.comuna].filter(Boolean).join(' · '),
    cierre ? null : [cupos, cuotaLabel(match.precio_cuota)].filter(Boolean).join(' · '),
    matchShareUrl(match),
  ].filter(Boolean);
  return partes.join('\n');
}

export default function ShareSheet({ visible, onClose, match, onShareInApp }) {
  const [copied, setCopied] = useState(false);
  const url = matchShareUrl(match);
  const text = matchShareText(match);

  const nativeShare = async () => {
    try {
      await Share.share(Platform.OS === 'ios' ? { message: text, url } : { message: text });
    } catch {}
  };

  // Sin `canOpenURL`: en iOS devuelve `false` para todo esquema que no esté en
  // LSApplicationQueriesSchemes, y en Android 11+ sin `<queries>`, así que los
  // botones no hacían nada. Se intenta abrir y, si no se puede, se cae a la
  // hoja del sistema, que siempre comparte.
  const openUrl = async (target) => {
    try {
      await Linking.openURL(target);
    } catch {
      nativeShare();
    }
  };

  const copy = async () => {
    // Sin `expo-clipboard` en el proyecto: en web usamos la API del navegador y
    // en nativo caemos a la hoja del sistema, que también permite copiar.
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
        return;
      }
    } catch {}
    nativeShare();
  };

  const options = [
    {
      key: 'wa',
      label: 'WhatsApp',
      icon: MessageCircle,
      // `wa.me` abre la app si está y la web si no: no depende de un esquema.
      onPress: () => openUrl(`https://wa.me/?text=${encodeURIComponent(text)}`),
    },
    {
      key: 'ig',
      label: 'Instagram',
      icon: Instagram,
      // Instagram no tiene un enlace para compartir texto: `instagram://app`
      // sólo abría la app, sin el partido. La hoja del sistema sí ofrece
      // Instagram (historias o mensaje) con el texto listo.
      onPress: nativeShare,
    },
    {
      key: 'copy',
      label: copied ? 'Copiado' : 'Copiar enlace',
      icon: copied ? Check : Link2,
      onPress: copy,
    },
    // Abre el chat del partido para pegar el enlace ahí: sólo si quien
    // comparte está en el partido (si no, `onShareInApp` no llega y no se
    // ofrece). Antes «En FutFinder» y «Amigos» llevaban a «No estás inscrito».
    onShareInApp && {
      key: 'app',
      label: 'Chat del partido',
      icon: Trophy,
      onPress: () => {
        onClose();
        onShareInApp?.();
      },
    },
    {
      key: 'sms',
      label: 'Mensaje',
      icon: Send,
      onPress: () => openUrl(`sms:?body=${encodeURIComponent(text)}`),
    },
    { key: 'more', label: 'Más apps', icon: Share2, onPress: nativeShare },
  ].filter(Boolean);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Compartir partido"
      maxHeightRatio={0.8}
      footer={<GhostButton label="Cancelar" onPress={onClose} height={48} style={{ flex: 1 }} />}
    >
      <View style={styles.preview}>
        <View style={styles.previewIcon}>
          <Trophy color={C.green} size={18} strokeWidth={2} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.previewTitle}>
            {match?.titulo || 'Partido'}
          </Text>
          <Text numberOfLines={1} style={styles.previewUrl}>
            {url.replace(/^https:\/\//, '')}
          </Text>
        </View>
      </View>

      <View style={styles.grid}>
        {options.map((o) => (
          <Pressable
            key={o.key}
            onPress={o.onPress}
            accessibilityRole="button"
            accessibilityLabel={o.label}
            style={({ pressed }) => [styles.opt, pressed && { opacity: 0.75 }]}
          >
            <View style={styles.optIcon}>
              <o.icon color={C.green} size={20} strokeWidth={2} />
            </View>
            <Text numberOfLines={1} style={styles.optLabel}>
              {o.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <Note>
        Compartimos el enlace público del partido: título, cancha, comuna, fecha y
        cupos. Nunca tu ubicación ni tus datos personales.
      </Note>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: R.cardSm,
    padding: 12,
    marginBottom: 14,
  },
  previewIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: C.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewTitle: { fontSize: 13, fontFamily: F.bold, color: C.textPrimary },
  previewUrl: { fontSize: 11, color: C.textFaint, marginTop: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  opt: { width: '22.5%', alignItems: 'center', gap: 6 },
  optIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: C.chip,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optLabel: { fontSize: 10.5, fontFamily: F.semiBold, color: C.textDim, textAlign: 'center' },
});
