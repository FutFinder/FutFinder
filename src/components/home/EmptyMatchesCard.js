import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Plus } from 'lucide-react-native';
import {
  paleta as C,
} from '../../theme/colors';

/**
 * El vacío de «Partidos cerca de ti». Con `soloDestacados` (I07) el único
 * partido cercano ya está arriba, en «Tu club juega»: decir «Sin partidos en
 * tu radio» contradecía al resumen («1 partido cerca de ti»).
 *
 * La lista trae sólo partidos ajenos con cupo: «Todavía no hay partidos
 * publicados» salía debajo del propio partido publicado (2026-12-29).
 */
export default function EmptyMatchesCard({
  comuna, onCreate, soloDestacados = false, conUbicacion = true, radioKm = null, onCambiarRadio = null,
}) {
  return (
    <View className="items-center gap-3 rounded-[20px] border border-dashed border-verde/28 bg-verde/5 px-5 py-6">
      <View className="h-[46px] w-[46px] items-center justify-center rounded-2xl border border-verde/30 bg-verde/8">
        <Plus size={22} color={C.green} strokeWidth={2.6} />
      </View>
      <View className="items-center">
        <Text className="text-[16px] font-bold text-white">
          {soloDestacados
            ? (conUbicacion ? 'No hay otros partidos cerca' : 'No hay otros partidos')
            : conUbicacion ? (radioKm ? `Sin partidos a menos de ${radioKm} km` : 'Sin partidos en tu radio') : 'No hay partidos con cupo por ahora'}
        </Text>
        <Text className="mt-0.5 text-center text-[13.5px] leading-5 text-white/45">
          {soloDestacados
            ? 'El que hay es de tu club y está arriba. Publica otro si te falta gente.'
            : comuna
            ? `Publica uno y deja que los jugadores de ${comuna} se sumen.`
            : 'Publica uno y deja que se sumen jugadores de tu zona.'}
        </Text>
      </View>
      <Pressable accessibilityRole="button" onPress={onCreate} className="h-11 w-full items-center justify-center rounded-[13px] bg-verde active:opacity-80">
        <Text className="text-[14px] font-bold text-verde-ink">Publicar partido</Text>
      </Pressable>
      {conUbicacion && onCambiarRadio ? (
        <Pressable onPress={onCambiarRadio} accessibilityRole="button" className="h-9 items-center justify-center px-3 active:opacity-70">
          <Text className="text-[13px] font-bold text-verde">Buscar más lejos</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
