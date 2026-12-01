import React from 'react';
import { View, Text } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MapPin, ShieldCheck } from 'lucide-react-native';
import StatusPill from './StatusPill';
import BrandMark from '../BrandMark';
import NotificationBell from '../NotificationBell';
import WalletButton from '../WalletButton';
import ClubHeaderButton from '../club/ClubHeaderButton';
import {
  paleta as C,
} from '../../theme/colors';

export default function TacticalHeader({
  userName, comuna, greeting = 'Buenas noches',
  trustScore, trustLabel = 'TRUST', verified, clubRoleLabel,
}) {
  return (
    <LinearGradient
      colors={C.headerGradient}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 0.9, y: 1 }}
      className="px-5 pb-5 pt-3"
    >
      <View className="mt-2 flex-row items-center">
        <BrandMark />
        <View className="flex-1" />
        <View className="flex-row items-center gap-2">
          <ClubHeaderButton />
          <WalletButton />
          <NotificationBell />
        </View>
      </View>

      <View className="mt-5">
        <Text className="text-[11px] font-bold uppercase tracking-[0.22em] text-verde/75">{greeting}</Text>
        <Text className="mt-1 text-[30px] font-extrabold tracking-tight text-white">¡Hola, {userName}!</Text>
        {/* La cuenta de partidos vive en «Partidos cerca de ti», más abajo:
            repetirla acá decía dos veces «Sin partidos cerca». */}
        {comuna ? (
          <View className="mt-1.5 flex-row items-center gap-1.5">
            <MapPin size={12} color={C.textSecondary} />
            <Text className="text-[14px] text-white/60">{comuna}</Text>
          </View>
        ) : null}
      </View>

      <View className="mt-4 flex-row flex-wrap gap-2">
        {verified ? (
          <View className="flex-row items-center gap-1.5 rounded-full border border-verde/40 bg-verde/14 px-2.5 py-1">
            <ShieldCheck size={13} color={C.green} />
            <Text className="text-[10.5px] font-bold tracking-[0.15em] text-verde">VERIFICADO</Text>
          </View>
        ) : null}
        {/* Sin puntaje no hay chapita: «TRUST undefined» era peor que nada. */}
        {typeof trustScore === 'number' && Number.isFinite(trustScore) ? (
          <StatusPill tone="neutral" label={`${trustLabel} ${trustScore}`} />
        ) : null}
        {clubRoleLabel ? <StatusPill tone="neutral" label={clubRoleLabel} /> : null}
      </View>
    </LinearGradient>
  );
}
