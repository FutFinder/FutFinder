import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { ChartColumn, ChevronRight, Goal, Handshake, Plus, Star } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../../theme/colors';
import { getEstadisticasPremium } from '../../services/nominaFinal';
import { lideresDelClub, nombresDeLider } from '../../utils/nominaFinal';
import { jugadoresSegunVista } from '../../utils/partidosExternos';

/**
 * Acceso rápido a las estadísticas del club (Premium), en la ficha y en la
 * portada de la pestaña Clubes: goleador, asistidor y MVP de un vistazo, y
 * —para administradores y capitanes— «Registrar partido» para anotar uno
 * jugado fuera de la app (218).
 *
 * Cuenta todo junto (app + fuera de la app), igual que la vista «Todo» de
 * `ClubEstadisticasScreen`. Si no carga, no ocupa lugar con un error: el
 * enlace a la pantalla completa sigue ahí.
 */
export default function AccesoEstadisticas({ clubId, navigation, tema, puedeRegistrar }) {
  const [lideres, setLideres] = useState(null);

  useFocusEffect(
    useCallback(() => {
      let vivo = true;
      getEstadisticasPremium(clubId).then(({ data }) => {
        if (!vivo) return;
        setLideres(data?.premium ? lideresDelClub(jugadoresSegunVista(data.jugadores, 'todo')) : null);
      });
      return () => {
        vivo = false;
      };
    }, [clubId])
  );

  const abrir = () => navigation.navigate('ClubEstadisticas', { clubId });

  return (
    <View style={styles.tarjeta}>
      <Pressable
        onPress={abrir}
        accessibilityRole="button"
        accessibilityLabel="Ver las estadísticas del club"
        style={({ pressed }) => [styles.cabecera, pressed && { opacity: 0.7 }]}
      >
        <View style={[styles.icono, { backgroundColor: tema.soft }]}>
          <ChartColumn color={tema.main} size={16} strokeWidth={2.2} />
        </View>
        <Text style={styles.titulo}>Estadísticas</Text>
        <Text style={[styles.verTodo, { color: tema.main }]}>Ver todo</Text>
        <ChevronRight color={tema.main} size={16} strokeWidth={2.4} />
      </Pressable>

      <View style={styles.lideres}>
        <Mini Icono={Goal} titulo="Goleador" lider={lideres?.goleador} tema={tema} />
        <Mini Icono={Handshake} titulo="Asistidor" lider={lideres?.asistidor} tema={tema} />
        <Mini Icono={Star} titulo="MVP" lider={lideres?.mvp} tema={tema} />
      </View>

      {puedeRegistrar ? (
        <Pressable
          onPress={() => navigation.navigate('ClubPartidoExterno', { clubId })}
          accessibilityRole="button"
          accessibilityLabel="Registrar un partido jugado fuera de la app"
          style={({ pressed }) => [styles.registrar, { borderColor: tema.border }, pressed && { opacity: 0.7 }]}
        >
          <Plus color={tema.main} size={16} strokeWidth={2.6} />
          <Text style={[styles.registrarTexto, { color: tema.main }]}>Registrar partido fuera de la app</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Mini({ Icono, titulo, lider, tema }) {
  return (
    <View style={styles.mini}>
      <Icono color={lider ? tema.main : C.textFaint} size={15} strokeWidth={2.2} />
      <Text style={styles.miniTitulo}>{titulo}</Text>
      {lider ? (
        <>
          <Text style={styles.miniNombre} numberOfLines={1}>
            {nombresDeLider(lider)}
          </Text>
          <Text style={[styles.miniValor, { color: tema.main }]}>{lider.valor}</Text>
        </>
      ) : (
        <Text style={styles.miniVacio}>—</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tarjeta: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 14,
    gap: 12,
  },
  cabecera: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icono: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  titulo: { flex: 1, color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  verTodo: { fontSize: 13, fontFamily: F.semiBold },
  lideres: { flexDirection: 'row', gap: 8 },
  mini: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: R.chip,
    backgroundColor: C.bgDeep,
  },
  miniTitulo: { color: C.textMuted, fontSize: 10.5, fontFamily: F.semiBold, textTransform: 'uppercase' },
  miniNombre: { color: C.textPrimary, fontSize: 13, fontFamily: F.bold, maxWidth: '100%' },
  miniValor: { fontSize: 18, fontFamily: F.extraBold },
  miniVacio: { color: C.textGhost, fontSize: 18, fontFamily: F.extraBold },
  registrar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: R.pill,
    borderWidth: 1,
  },
  registrarTexto: { fontSize: 13.5, fontFamily: F.bold },
});
