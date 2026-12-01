import React from 'react';
import Svg, { Path, Circle, G } from 'react-native-svg';

/**
 * Ícono de balón de fútbol, con el mismo dibujo que el lente de
 * `SearchFootballIcon` (pentágono central + cinco costuras), sin la lupa.
 *
 * Existe porque Lucide no trae balón, y los chats de partido usaban una
 * cámara de video (`Video`): parecía una videollamada (revisión como
 * jugador, 2026-11-30).
 *
 * Props compatibles con Lucide: color, size, strokeWidth.
 */
export default function FootballIcon({ color = '#FFFFFF', size = 24, strokeWidth = 2 }) {
  const costura = strokeWidth * 0.65;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <G transform="translate(12 12) scale(1.25) translate(-10.5 -10.5)">
        <Circle cx={10.5} cy={10.5} r={7} stroke={color} strokeWidth={strokeWidth / 1.25} />
        <Path d="M10.5 7.6 L13 9.4 L12.05 12.3 L8.95 12.3 L8 9.4 Z" fill={color} />
        <Path d="M10.5 7.6 L10.5 5.6" stroke={color} strokeWidth={costura / 1.25} strokeLinecap="round" />
        <Path d="M13 9.4 L14.9 8.7" stroke={color} strokeWidth={costura / 1.25} strokeLinecap="round" />
        <Path d="M12.05 12.3 L13.2 14.2" stroke={color} strokeWidth={costura / 1.25} strokeLinecap="round" />
        <Path d="M8.95 12.3 L7.8 14.2" stroke={color} strokeWidth={costura / 1.25} strokeLinecap="round" />
        <Path d="M8 9.4 L6.1 8.7" stroke={color} strokeWidth={costura / 1.25} strokeLinecap="round" />
      </G>
    </Svg>
  );
}
