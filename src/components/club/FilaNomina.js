import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Check, Minus, Plus, Star } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../../theme/colors';
import { TOPES_NOMINA } from '../../utils/nominaFinal';

/**
 * Una fila de la nómina: nombre, «asistió», MVP y los contadores de goles,
 * asistencias y tarjetas. La usan la nómina final de un partido de la app
 * (`ClubNominaFinalScreen`, 209) y la de un partido fuera de la app
 * (`ClubPartidoExternoScreen`, 218), que la rotula «Jugó / No jugó».
 */
export default function FilaNomina({
  fila,
  editable,
  tema,
  onAsistio,
  onMvp,
  onAjustar,
  pago = null,
  esPagador = false,
  onPago,
  textoSi = 'Asistió',
  textoNo = 'No fue',
}) {
  const apagado = !fila.asistio;
  return (
    <View style={[styles.fila, apagado && styles.filaApagada]}>
      <View style={styles.filaArriba}>
        <Text style={[styles.nombre, apagado && { color: C.textMuted }]} numberOfLines={1}>
          {fila.username}
        </Text>
        {esPagador ? (
          <View style={[styles.pago, { backgroundColor: tema.soft }]}>
            <Text style={[styles.pagoTexto, { color: tema.main }]}>Pagó por todos</Text>
          </View>
        ) : pago ? (
          <Pressable
            onPress={editable ? onPago : undefined}
            disabled={!editable}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={pago === 'pagado' ? `${fila.username} pagó` : `${fila.username} debe`}
            style={[
              styles.pago,
              pago === 'pagado'
                ? { backgroundColor: tema.soft }
                : { backgroundColor: C.amberSoft, borderColor: C.amberBorder, borderWidth: 1 },
            ]}
          >
            <Text style={[styles.pagoTexto, { color: pago === 'pagado' ? tema.main : C.amber }]}>
              {pago === 'pagado' ? 'Pagó' : 'Debe'}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={editable ? onMvp : undefined}
          disabled={!editable || apagado}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={fila.mvp ? `${fila.username} es el MVP` : `Elegir a ${fila.username} como MVP`}
          accessibilityState={{ selected: fila.mvp }}
          style={[styles.mvp, fila.mvp && { backgroundColor: C.gold }]}
        >
          <Star color={fila.mvp ? C.bg : C.textFaint} fill={fila.mvp ? C.bg : 'transparent'} size={14} strokeWidth={2.2} />
          <Text style={[styles.mvpTexto, fila.mvp && { color: C.bg }]}>MVP</Text>
        </Pressable>
        <Pressable
          onPress={editable ? onAsistio : undefined}
          disabled={!editable}
          hitSlop={8}
          accessibilityRole="checkbox"
          accessibilityLabel={`${fila.username}: ${textoSi.toLowerCase()}`}
          accessibilityState={{ checked: fila.asistio }}
          style={[
            styles.asistio,
            fila.asistio ? { backgroundColor: tema.main, borderColor: tema.main } : null,
          ]}
        >
          {fila.asistio ? <Check color={tema.ink} size={14} strokeWidth={3} /> : null}
          <Text style={[styles.asistioTexto, fila.asistio && { color: tema.ink }]}>
            {fila.asistio ? textoSi : textoNo}
          </Text>
        </Pressable>
      </View>

      {fila.asistio ? (
        <View style={styles.contadores}>
          <Contador etiqueta="Goles" valor={fila.goles} campo="goles" editable={editable} onAjustar={onAjustar} jugador={fila.username} />
          <Contador etiqueta="Asist." valor={fila.asistencias} campo="asistencias" editable={editable} onAjustar={onAjustar} jugador={fila.username} />
          <Contador etiqueta="Amarilla" valor={fila.amarillas} campo="amarillas" editable={editable} onAjustar={onAjustar} jugador={fila.username} color={C.amber} />
          <Contador etiqueta="Roja" valor={fila.rojas} campo="rojas" editable={editable} onAjustar={onAjustar} jugador={fila.username} color={C.red} />
        </View>
      ) : null}
    </View>
  );
}

function Contador({ etiqueta, valor, campo, editable, onAjustar, color, jugador }) {
  const tope = TOPES_NOMINA[campo];
  return (
    <View style={styles.contador}>
      <Text style={[styles.contadorEtiqueta, color && valor > 0 && { color }]}>{etiqueta}</Text>
      <View style={styles.contadorFila}>
        {/* El − a la izquierda y el + a la derecha (Vicente, 2026-12-08: al
            revés lo confundía). Igual que el marcador del partido externo. */}
        {editable ? (
          <Pressable
            onPress={() => onAjustar(campo, -1)}
            disabled={valor === 0}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Restar ${etiqueta.toLowerCase()} a ${jugador}`}
            style={[styles.paso, valor === 0 && styles.pasoApagado]}
          >
            <Minus color={C.textPrimary} size={14} strokeWidth={2.4} />
          </Pressable>
        ) : null}
        <Text style={[styles.contadorValor, valor === 0 && { color: C.textGhost }]}>{valor}</Text>
        {editable ? (
          <Pressable
            onPress={() => onAjustar(campo, 1)}
            disabled={valor >= tope}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={`Sumar ${etiqueta.toLowerCase()} a ${jugador}`}
            style={[styles.paso, valor >= tope && styles.pasoApagado]}
          >
            <Plus color={C.textPrimary} size={14} strokeWidth={2.4} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fila: {
    backgroundColor: C.surface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSoft,
    padding: 12,
    gap: 10,
  },
  filaApagada: { backgroundColor: C.bgDeep },
  // Con «Pagó por todos», MVP y Asistió el nombre se cortaba a «vice…»:
  // si no caben, las etiquetas bajan a otra línea y el nombre queda entero.
  filaArriba: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  nombre: { flexGrow: 1, flexShrink: 1, flexBasis: 110, color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  mvp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: R.pill,
    backgroundColor: C.chip,
  },
  mvpTexto: { color: C.textFaint, fontSize: 11.5, fontFamily: F.bold },
  asistio: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.border,
  },
  asistioTexto: { color: C.textSecondary, fontSize: 12, fontFamily: F.semiBold },
  // En un celular caben dos contadores por fila: con cuatro, el − de uno
  // quedaba pegado al + del siguiente y se tocaba el equivocado.
  contadores: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10, columnGap: 8 },
  contador: { flexGrow: 1, flexBasis: '22%', minWidth: 118, alignItems: 'center', gap: 4 },
  contadorEtiqueta: { color: C.textMuted, fontSize: 11, fontFamily: F.semiBold },
  contadorFila: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  contadorValor: {
    minWidth: 18,
    textAlign: 'center',
    color: C.textPrimary,
    fontSize: 16,
    fontFamily: F.extraBold,
  },
  paso: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.chipStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pasoApagado: { opacity: 0.35 },
  pago: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: R.pill },
  pagoTexto: { fontSize: 11.5, fontFamily: F.bold },
});
