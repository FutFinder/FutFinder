import React from 'react';
import { View, Text, Image, Pressable } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Plus, ChevronRight, Shield } from 'lucide-react-native';
import StatusPill from './StatusPill';
import { modalidadInline } from '../../utils/clubModalidad';
import {
  paleta as C,
} from '../../theme/colors';


export default function MyClubCard({ club, onPressClub, onCreateMatch }) {
  const modLabel = modalidadInline(club.modalidad);

  return (
    <LinearGradient colors={[C.surface, C.surfaceAlt]} className="overflow-hidden rounded-[20px] border border-white/8">
      <Pressable
        accessibilityRole="button"
        onPress={() => onPressClub(club.id)}
        className="flex-row items-center gap-3 px-4 pb-3.5 pt-4 active:opacity-90"
      >
        {club.foto_url ? (
          <Image source={{ uri: club.foto_url }} className="h-14 w-14 rounded-2xl border border-verde/25" />
        ) : (
          <View className="h-14 w-14 items-center justify-center rounded-2xl border border-verde/25 bg-white/5">
            <Shield color={C.green} size={22} strokeWidth={1.8} />
          </View>
        )}
        <View className="flex-1">
          <Text numberOfLines={1} className="text-[19px] font-extrabold tracking-tight text-white">{club.nombre}</Text>
          <View className="mt-1 flex-row items-center gap-2">
            {club.role === 'admin' ? <StatusPill label="ADMIN" tone="neon" /> : null}
            <Text numberOfLines={1} className="flex-1 text-[13px] text-white/55">
              {club.totalMiembros} {club.totalMiembros === 1 ? 'integrante' : 'integrantes'}{modLabel ? ` · ${modLabel}` : ''}
            </Text>
          </View>
        </View>
        <ChevronRight color={C.textSoft} size={18} />
      </Pressable>

      {club.role === 'admin' || club.puedeCrearPartido ? (
        <View className="px-4 pb-4 pt-1">
          <Pressable
            accessibilityRole="button"
            onPress={() => onCreateMatch(club.id)}
            className="h-[46px] flex-row items-center justify-center gap-1.5 rounded-2xl bg-verde active:opacity-80"
            style={{ shadowColor: C.green, shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}
          >
            <Plus size={18} color={C.greenInk} strokeWidth={3} />
            <Text className="text-[14px] font-bold text-verde-ink">Crear partido de club</Text>
          </Pressable>
        </View>
      ) : null}
    </LinearGradient>
  );
}
