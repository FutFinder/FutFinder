import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

import {
  paleta as C,
  radios as R,
  fuentes as F,
} from '../../theme/colors';
import { hourLabel } from '../../utils/chatMeta';
import { textoDeApertura } from '../../utils/challengeThread';
import { textoCambioPropuesto, textoCambioRespondido } from '../../utils/cambioPartido';
import {
  textoEncuentroCancelado,
  textoSancionAplicada,
} from '../../utils/cancelacionEncuentro';
import {
  textoIncomparecenciaReportada,
  textoRevisionSolicitada,
  textoRevisionResuelta,
} from '../../utils/revisionSancion';
import {
  textoResultadoPropuesto,
  textoResultadoConfirmado,
  textoResultadoDisputado,
} from '../../utils/resultadoRpc';

/**
 * Burbuja de sistema dentro del hilo de negociación.
 *
 * Un evento de `club_challenge_events` no es de nadie: no lleva avatar ni
 * nombre, va centrado y no se puede responder ni borrar. Se distingue así
 * de los mensajes que se escriben entre administradores, que siguen
 * ocupando su lado de la conversación sin desplazarse.
 *
 * El texto se arma acá y no en la base a propósito: la fila guarda `tipo` y
 * `payload` (datos), no una frase. Así se puede corregir la redacción sin
 * migrar filas, y el mismo evento puede leerse distinto en otro contexto.
 */
export default function ChallengeEventBubble({ event, clubes }) {
  if (!event) return null;

  return (
    <View style={styles.wrap}>
      <View style={styles.bubble}>
        <Text style={styles.text}>{textoDelEvento(event, clubes)}</Text>
        {!!event.created_at && (
          <Text style={styles.hora}>{hourLabel(event.created_at)}</Text>
        )}
      </View>
    </View>
  );
}

/**
 * Frase en español de cada tipo de evento del ciclo.
 *
 * `clubes` (id → {nombre}) dice QUIÉN: con dos clubes en el hilo, «un club
 * confirmó» o «se envió una propuesta» obligaba a adivinar cuál. Sin el dato
 * la frase queda como estaba.
 */
export function textoDelEvento(event, clubes) {
  const p = event?.payload || {};
  const club = clubes?.[event?.club_id]?.nombre || null;

  // No es de la bitácora: lo arma `eventoDeApertura` con la fila del desafío.
  if (event?.tipo === 'desafio_enviado') return textoDeApertura(p);

  switch (event?.tipo) {
    case 'aceptado':
      return p.horas
        ? `Desafío aceptado. Quedan ${p.horas} horas para acordar los detalles.`
        : 'Desafío aceptado.';
    case 'rechazado':
      return 'El desafío fue rechazado.';
    case 'cancelado':
      return p.motivo ? `Desafío cancelado: ${p.motivo}` : 'El desafío fue cancelado.';
    case 'expirado':
      return 'El desafío expiró sin respuesta.';
    case 'prorroga_abierta':
      return 'Se abrió una prórroga de 24 horas. ¿Este partido se disputará?';
    case 'prorroga_respondida':
      // El tercer evento de la prórroga no es de un club: los dos dijeron que
      // sí y el servidor vuelve a abrir el plazo.
      if (p.reabierta) return 'Los dos clubes quieren jugar: se reabrió la negociación.';
      return p.respuesta === false
        ? `${club || 'Un club'} respondió que el partido no se disputará.`
        : `${club || 'Un club'} confirmó que el partido se disputará.`;
    case 'sin_acuerdo':
      return p.motivo === 'propuesta_vencida'
        ? 'Pasó la fecha de la propuesta sin respuesta y el desafío se cerró.'
        : 'La negociación se cerró sin acuerdo.';
    // Migración 285.
    case 'propuesta_retirada':
      return `${club || 'El club que la envió'} retiró su propuesta. El desafío vuelve a la negociación.`;
    case 'aviso_de_cierre':
      return 'Quedan 2 días para confirmar el marcador. Si no, el desafío se cierra sin resultado.';
    case 'sin_resultado':
      return p.motivo === 'incomparecencia'
        ? 'Se confirmó que uno de los clubes no se presentó. El desafío se cerró sin resultado.'
        : 'Nadie confirmó el marcador a tiempo. El desafío se cerró sin resultado.';
    case 'propuesta_creada':
      return club ? `${club} envió una propuesta oficial.` : 'Se envió una propuesta oficial.';
    case 'propuesta_aprobada':
      return club ? `${club} aprobó la propuesta oficial.` : 'La propuesta oficial fue aprobada.';
    case 'propuesta_rechazada':
      return `${club ? `${club} pidió` : 'Pidieron'} cambios en la propuesta${p.motivo ? `: ${p.motivo}` : ' oficial.'}`;
    case 'partido_publicado':
      return 'El partido quedó publicado.';
    // Migración 46. El texto sale de `cambios` —campo, valor anterior y valor
    // propuesto— y se arma en `utils/cambioPartido.js`, que es puro y está
    // probado: «Deportivo propone cambiar la hora de 17:00 a 18:00». El
    // servidor guarda datos, no frases, así que la redacción se corrige acá
    // sin migrar ninguna fila.
    case 'cambio_propuesto':
      return textoCambioPropuesto(p);
    case 'cambio_respondido':
      return textoCambioRespondido(p);
    // Migración 47. Igual que los cambios: el servidor guarda quién canceló,
    // con qué motivo y si hubo sanción, y la frase se arma en
    // `utils/cancelacionEncuentro.js`, que es puro y está probado.
    case 'encuentro_cancelado':
      return textoEncuentroCancelado(p);
    case 'sancion_aplicada':
      return textoSancionAplicada(p);
    case 'sancion_retirada':
      return 'Se retiró la sanción.';
    // Migración 47c. El informe nombra a los dos clubes y el motivo; la
    // solicitud, sólo quién la pidió —lo que se le dijo a quien modera no es
    // del hilo—; y la resolución, en qué terminó.
    case 'incomparecencia_reportada':
      return textoIncomparecenciaReportada(p);
    case 'revision_solicitada':
      return textoRevisionSolicitada(p);
    case 'revision_resuelta':
      return textoRevisionResuelta(p);
    // Migraciones 48 y 48b. Como los cambios y las sanciones: el club, el
    // `username` y el MARCADOR salen del payload y la frase se arma en
    // `utils/resultadoRpc.js`. Antes las tres decían sólo que «hubo un
    // resultado», mientras el push del mismo evento sí traía el 3-1.
    case 'resultado_propuesto':
      return textoResultadoPropuesto(p);
    case 'resultado_confirmado':
      return textoResultadoConfirmado(p);
    case 'resultado_disputado':
      return textoResultadoDisputado(p);
    // Migración 43. LOS DOS PASOS QUE DA EL RELOJ, y que durante un tiempo
    // cayeron en el «Hubo una novedad» de abajo: son tipos que este mismo
    // servidor emite desde la 43, no de una versión más nueva. Salían dos
    // burbujas idénticas y mudas seguidas —el partido empezó y el partido
    // terminó— justo en los dos momentos que más le importan al hilo.
    case 'partido_en_juego': {
      const h = hourLabel(p.inicio);
      return h ? `Empezó el partido (${h}).` : 'Empezó el partido.';
    }
    case 'esperando_resultado':
      return 'Terminó el partido. Un administrador de cualquiera de los dos '
        + 'clubes puede registrar el marcador; lo confirma el club contrario.';
    // Migración 151. Lo único que se dice es que el resultado volvió a
    // estar abierto: la nota de quien moderó es para el expediente, no
    // para el hilo, igual que en `revision_solicitada`.
    case 'resultado_reabierto':
      return 'La moderación reabrió el resultado. Pueden proponerlo otra vez.';
    // La cancha del partido (migración 202). El payload trae recinto, cancha,
    // fecha y hora; si falta algo se dice igual, sin inventarlo.
    case 'cancha_reservada':
      return p.recinto ? `Se reservó la cancha en ${p.recinto}.` : 'Se reservó la cancha.';
    case 'mitad_pagada':
      return p.club ? `${p.club} pagó su mitad.` : 'Un club pagó su mitad de la cancha.';
    case 'reserva_confirmada':
      return 'La reserva de la cancha quedó confirmada.';
    case 'cancha_soltada':
      if (p.motivo === 'plazo') {
        return 'Pasaron los 15 minutos sin las dos mitades pagadas: se soltó la cancha y no se le cobró nada a nadie.';
      }
      if (p.motivo === 'vencida') return 'La reserva de la cancha venció sin completarse.';
      return p.estaba_confirmada
        ? 'Se soltó la cancha y los pagos se devuelven a cada capitán.'
        : 'Se soltó la cancha.';
    default:
      // Un tipo que este cliente todavía no conoce (una migración más nueva
      // en el servidor) no debe romper la conversación ni mostrar el valor
      // crudo de la columna.
      return 'Hubo una novedad en el desafío.';
  }
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', paddingHorizontal: 24, paddingVertical: 6 },
  bubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '92%',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: R.chip,
    backgroundColor: C.neonSoft,
    borderWidth: 1,
    borderColor: C.challengeBorder,
  },
  text: {
    flexShrink: 1,
    color: C.textSoft,
    fontSize: 12,
    lineHeight: 16,
    fontFamily: F.semiBold,
    textAlign: 'center',
  },
  hora: {
    color: C.textMuted,
    fontSize: 10,
    fontFamily: F.bold,
    includeFontPadding: false,
  },
});
