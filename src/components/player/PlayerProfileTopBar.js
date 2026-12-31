import React from 'react';
import { View, Text, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { MapPin, ArrowLeft, Share2, Pencil, Settings, Flag } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../../theme/colors';
import NotificationBell from '../NotificationBell';

/**
 * Barra superior del perfil.
 *
 * Perfil propio  → pin + "Mi perfil" · compartir · Editar · configuración
 * Perfil propio abierto encima de otra pantalla (`showBack`, ruta
 *                  `UserProfile`: p. ej. tocarte en un partido) → volver en
 *                  vez del pin, y sin la campana, que vive en las pestañas.
 *                  Así no se pierde espacio a 375 px y siempre hay salida.
 * Perfil ajeno   → volver · @username · compartir · reportar
 *
 * Los botones miden 44 px, así que ya cumplen el mínimo táctil sin hitSlop.
 */
export default function PlayerProfileTopBar({
  isOwnProfile,
  showBack = false,
  title,
  onBack,
  onShare,
  onEdit,
  onSettings,
  onReport,
}) {
  // En un celular de 360 el pin (que es adorno) se lleva justo lo que le falta
  // a «Mi perfil», que quedaba en «Mi per…».
  const angosto = useWindowDimensions().width < 375;
  return (
    <View style={styles.bar}>
      {isOwnProfile ? (
        <View style={styles.titleWrap}>
          {showBack ? (
            <Pressable
              onPress={onBack}
              accessibilityRole="button"
              accessibilityLabel="Volver"
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
            </Pressable>
          ) : angosto ? null : (
            <MapPin color={C.green} size={20} strokeWidth={1.8} />
          )}
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        </View>
      ) : (
        <>
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Volver"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          >
            <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
          </Pressable>
          <Text style={[styles.title, styles.titleOther]} numberOfLines={1}>
            {title}
          </Text>
        </>
      )}

      {/* AQUÍ NO VA EL SELECTOR DE CLUB, y no es un olvido. Esta barra no es
          una cabecera de pestaña raíz como las otras cinco: es la barra de un
          detalle —volver, compartir, editar, ajustes— reutilizada para el
          perfil propio y para el de otro jugador. A 375 px sus cinco
          controles ya dejan 63 px para el título y «Mi perfil» necesita 66,
          así que estaba a tres píxeles de recortarse; con un sexto control de
          40 px el título quedaba en «M…». Medido en el navegador, no
          estimado. Meterlo acá exige darle dos filas a esta barra, como ya
          tienen Clubes y Chat, y eso es un cambio de diseño aparte. */}
      {onShare ? (
        <Pressable
          onPress={onShare}
          accessibilityRole="button"
          accessibilityLabel={isOwnProfile ? 'Compartir mi perfil' : `Compartir el perfil de ${title}`}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <Share2 color={C.textPrimary} size={17} strokeWidth={2} />
        </Pressable>
      ) : null}

      {isOwnProfile ? (
        <>
          {/* Sin sesión activa no hay nada que editar ni configurar. */}
          {onEdit && (
            <Pressable
              onPress={onEdit}
              accessibilityRole="button"
              accessibilityLabel="Editar mi perfil"
              style={({ pressed }) => [styles.editBtn, pressed && styles.pressed]}
            >
              <Pencil color={C.textPrimary} size={15} strokeWidth={2} />
              <Text style={styles.editLabel}>Editar</Text>
            </Pressable>
          )}
          {onSettings && (
            <Pressable
              onPress={onSettings}
              accessibilityRole="button"
              accessibilityLabel="Configuración"
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            >
              <Settings color={C.textPrimary} size={17} strokeWidth={1.9} />
            </Pressable>
          )}
          {showBack ? null : <NotificationBell />}
        </>
      ) : !onReport ? null : (
        <Pressable
          onPress={onReport}
          accessibilityRole="button"
          accessibilityLabel={`Reportar a ${title}`}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <Flag color={C.textPrimary} size={17} strokeWidth={2} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    // 6 y no 8: con 8, «Mi perfil» se cortaba a 375 px.
    gap: 6,
    paddingHorizontal: S.screenPadding,
    paddingTop: 4,
    paddingBottom: 12,
  },
  titleWrap: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: {
    color: C.textPrimary,
    fontSize: 17,
    fontFamily: F.bold,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  titleOther: { flex: 1, minWidth: 0, fontSize: 16 },
  iconBtn: {
    width: S.tapBtn,
    height: S.tapBtn,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: C.chipStrong },
  editBtn: {
    height: S.tapBtn,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
  },
  editLabel: { color: C.textPrimary, fontSize: 13, fontFamily: F.semiBold },
});
