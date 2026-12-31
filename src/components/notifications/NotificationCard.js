import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import {
  UserPlus, CheckCheck, Swords, Shield, CalendarDays, MessageCircle, Star, Bell, Users, Trash2,
  RefreshCw, LockOpen, ListOrdered, LogOut, UserX, Megaphone, CalendarX, ShieldAlert, Scale, X, Clock, Trophy, Wallet, Hourglass, CirclePause,
} from 'lucide-react-native';

import { paleta as C, alfa } from '../../theme/colors';

/**
 * A qué chip de filtro (CLUBES/PARTIDOS/SOCIAL) pertenece cada tipo real de
 * notificación.
 *
 * UN TIPO QUE FALTA ACÁ NO SE VE AL FILTRAR. `NotificationsScreen` filtra con
 * `CATEGORY[n.type] === filtro`, así que un tipo sin entrada desaparece de
 * TODOS los chips menos «Todos», y tampoco suma en sus contadores. Faltaban
 * 21 de los 53 que admite `notifications_type_check` —entre ellos toda la
 * familia `club_challenge_proposal*`, `club_resultado_*` y las reservas—, con
 * 22 avisos reales ya emitidos en producción invisibles.
 *
 * Y NO ES UN FILTRO QUE EL USUARIO ELIJA SIEMPRE: la portada de Clubes entra
 * a Avisos con `filter: 'clubes'` y un `clubId`, y en ese caso la categoría
 * queda FIJA en «clubes». Un aviso de club sin entrada acá no se puede ver
 * por ninguna vía desde la portada.
 *
 * Las reservas y el saldo caen en «partidos»: no tienen chip propio —los
 * cuatro son Todos/Clubes/Partidos/Social— y una cancha reservada es lo más
 * cercano a un partido. Antes de inventar un quinto chip hay que decidir el
 * producto; mientras tanto, mejor visibles ahí que invisibles.
 */
export const CATEGORY = {
  friend_request: 'social',
  friend_accept: 'social',
  message_new: 'social',
  chat_mention_all: 'social',
  match_join: 'partidos',
  match_reminder: 'partidos',
  match_rate: 'partidos',
  match_cancelled: 'partidos',
  join_request: 'partidos',
  join_approved: 'partidos',
  join_rejected: 'partidos',
  match_updated: 'partidos',
  match_slot_free: 'partidos',
  waitlist_turn: 'partidos',
  match_left: 'partidos',
  match_attendance: 'partidos',
  club_request: 'clubes',
  club_invite: 'clubes',
  club_request_accepted: 'clubes',
  club_request_rejected: 'clubes',
  club_member_joined: 'clubes',
  club_member_left: 'clubes',
  club_invite_accepted: 'clubes',
  club_challenge: 'clubes',
  club_open_challenge_response: 'clubes',
  club_cobro_recordatorio: 'clubes',
  club_premium_vencido: 'clubes',
  club_pausa: 'clubes',
  club_challenge_accepted: 'clubes',
  club_challenge_rejected: 'clubes',
  club_match_published: 'clubes',
  club_match_reserva_omitida: 'clubes',
  club_match_change: 'clubes',
  club_match_change_responded: 'clubes',
  club_match_cancelled: 'clubes',
  club_sancionado: 'clubes',
  club_revision_resuelta: 'clubes',

  // ── Los que faltaban ────────────────────────────────────────────
  // Desafíos: el ciclo formal completo (migraciones 42 y 43).
  club_challenge_extension: 'clubes',
  club_challenge_closed: 'clubes',
  club_challenge_proposal: 'clubes',
  club_challenge_proposal_rejected: 'clubes',
  club_resultado_propuesto: 'clubes',
  club_resultado_confirmado: 'clubes',
  club_resultado_disputado: 'clubes',

  // Reservas y saldo. Ver la nota de arriba sobre por qué «partidos».
  recinto_pagos: 'partidos',
  reserva_confirmada: 'partidos',
  reserva_cancelada: 'partidos',
  reserva_invitacion_capitan: 'partidos',
  reserva_invitacion_jugador: 'partidos',
  reserva_invitacion_rechazada: 'partidos',
  reserva_cuota_recalculada: 'partidos',
  reserva_saldo_insuficiente: 'partidos',
  reserva_recordatorio_pago: 'partidos',
  reserva_participante_quitado: 'partidos',
  reserva_parte_devuelta: 'partidos',
  reserva_participante_salio: 'partidos',
  reserva_cancelacion_solicitada: 'partidos',
  reserva_cancelacion_rechazada: 'partidos',
  balance_cargado: 'partidos',
  complejo_admin_agregado: 'partidos',

  // Lista de espera: el turno que se dejó pasar (migración 105).
  waitlist_turno_vencido: 'partidos',

  // Moderación (migración 194): es sobre la cuenta, no sobre un partido ni
  // un club.
  moderacion: 'social',
  cuenta: 'social',
};

export const ICON = {
  friend_request: UserPlus,
  friend_accept: CheckCheck,
  message_new: MessageCircle,
  chat_mention_all: Megaphone,
  match_join: Users,
  match_reminder: CalendarDays,
  match_rate: Star,
  match_cancelled: CalendarDays,
  join_request: UserPlus,
  join_approved: CheckCheck,
  join_rejected: Bell,
  match_updated: RefreshCw,
  match_slot_free: LockOpen,
  waitlist_turn: ListOrdered,
  match_left: LogOut,
  match_attendance: UserX,
  club_request: Shield,
  club_invite: Shield,
  club_request_accepted: CheckCheck,
  club_request_rejected: Shield,
  club_member_joined: Users,
  club_member_left: Shield,
  club_invite_accepted: CheckCheck,
  club_challenge: Swords,
  club_open_challenge_response: Swords,
  club_cobro_recordatorio: Wallet,
  club_premium_vencido: Hourglass,
  club_pausa: CirclePause,
  club_challenge_accepted: CheckCheck,
  club_challenge_rejected: Swords,
  club_match_published: Swords,
  club_match_reserva_omitida: UserX,
  club_match_change: RefreshCw,
  club_match_change_responded: CheckCheck,
  club_match_cancelled: CalendarX,
  club_sancionado: ShieldAlert,
  club_revision_resuelta: Scale,
  club_challenge_extension: Hourglass,
  club_challenge_closed: CalendarX,
  club_challenge_proposal: Swords,
  club_challenge_proposal_rejected: RefreshCw,
  club_resultado_propuesto: Trophy,
  club_resultado_confirmado: CheckCheck,
  club_resultado_disputado: Scale,
  recinto_pagos: Wallet,
  reserva_confirmada: CheckCheck,
  reserva_cancelada: CalendarX,
  reserva_invitacion_capitan: UserPlus,
  reserva_invitacion_jugador: UserPlus,
  reserva_invitacion_rechazada: UserX,
  reserva_cuota_recalculada: RefreshCw,
  reserva_saldo_insuficiente: Wallet,
  reserva_recordatorio_pago: Wallet,
  reserva_participante_quitado: UserX,
  reserva_parte_devuelta: Wallet,
  reserva_participante_salio: LogOut,
  reserva_cancelacion_solicitada: CalendarX,
  reserva_cancelacion_rechazada: CalendarDays,
  balance_cargado: Wallet,
  complejo_admin_agregado: Shield,
  waitlist_turno_vencido: ListOrdered,
  moderacion: ShieldAlert,
  cuenta: UserPlus,
};

/**
 * Los cuatro tonos de la tabla, definidos una vez.
 *
 * Antes cada fila repetía su color, su fondo y su borde en hexadecimal: 40
 * literales para cuatro tonos, y tres ámbares distintos (#F5C451, #FFB347 y
 * el de la paleta) haciendo el mismo trabajo. Ahora salen del token, así que
 * cambiar el verde de la app cambia también el de los avisos.
 *
 * Los tres de CATEGORÍA —social, mensajes, clubes— no son tonos semánticos
 * sino identidad de sección, y por eso conservan su hue propio: lo que
 * distingue un aviso de amistad de uno de club no es la urgencia.
 */
const VERDE = { color: C.green, bg: C.greenSoft, border: C.greenBorder };
const ROJO = { color: C.red, bg: C.redSoft, border: C.redBorder };
const AMBAR = { color: C.amber, bg: C.amberSoft, border: C.amberBorder };
const SOCIAL = { color: '#7DD3FC', bg: 'rgba(125,211,252,0.10)', border: 'rgba(125,211,252,0.26)' };
const MENSAJES = { color: '#C4B5FD', bg: 'rgba(196,181,253,0.10)', border: 'rgba(196,181,253,0.26)' };
const CLUBES = { color: '#F472B6', bg: 'rgba(244,114,182,0.10)', border: 'rgba(244,114,182,0.28)' };

export const TAG = {
  friend_request: { label: 'SOCIAL', ...SOCIAL },
  friend_accept: { label: 'SOCIAL', ...SOCIAL },
  message_new: { label: 'MENSAJES', ...MENSAJES },
  chat_mention_all: { label: 'MENCIÓN', ...MENSAJES },
  match_join: { label: 'PARTIDO', ...VERDE },
  match_reminder: { label: 'PARTIDO', ...VERDE },
  match_rate: { label: 'PARTIDO', ...VERDE },
  match_cancelled: { label: 'PARTIDO', ...ROJO },
  join_request: { label: 'PARTIDO', ...VERDE },
  join_approved: { label: 'PARTIDO', ...VERDE },
  join_rejected: { label: 'PARTIDO', ...ROJO },
  match_updated: { label: 'PARTIDO', ...VERDE },
  match_slot_free: { label: 'PARTIDO', ...VERDE },
  waitlist_turn: { label: 'PARTIDO', ...VERDE },
  match_left: { label: 'PARTIDO', ...VERDE },
  match_attendance: { label: 'PARTIDO', ...ROJO },
  club_request: { label: 'CLUBES', ...CLUBES },
  club_invite: { label: 'CLUBES', ...CLUBES },
  club_request_accepted: { label: 'CLUBES', ...CLUBES },
  club_request_rejected: { label: 'CLUBES', ...ROJO },
  club_member_joined: { label: 'CLUBES', ...CLUBES },
  club_member_left: { label: 'CLUBES', ...CLUBES },
  club_invite_accepted: { label: 'CLUBES', ...CLUBES },
  club_challenge: { label: 'DESAFÍO', ...AMBAR },
  club_open_challenge_response: { label: 'DESAFÍO', ...AMBAR },
  club_cobro_recordatorio: { label: 'COBRO', ...AMBAR },
  club_premium_vencido: { label: 'PREMIUM', ...AMBAR },
  club_pausa: { label: 'CLUB', ...AMBAR },
  club_challenge_accepted: { label: 'DESAFÍO', ...VERDE },
  club_challenge_rejected: { label: 'DESAFÍO', ...ROJO },
  // Verde, no rojo: el rojo está reservado a lo que necesita atención
  // (una negociación trabada), y un partido publicado es una buena noticia.
  club_match_published: { label: 'PARTIDO DE CLUBES', ...VERDE },
  // Ámbar y no rojo: el partido salió bien, lo que no se pudo aplicar es
  // sólo el cupo de quien lo pidió. Es un «revisa esto», no una alarma.
  club_match_reserva_omitida: { label: 'TU CUPO', ...AMBAR },
  // Ámbar: pedir un cambio no es una alarma, pero SÍ espera algo del club que
  // lo recibe —mientras nadie responda, el partido sigue como estaba—.
  club_match_change: { label: 'CAMBIO PEDIDO', ...AMBAR },
  // La respuesta ya no espera nada de nadie, así que vuelve al verde del
  // partido de clubes. Que fuera un rechazo no lo convierte en un problema:
  // el partido simplemente se queda como estaba.
  club_match_change_responded: { label: 'PARTIDO DE CLUBES', ...VERDE },
  // Rojo, y es de las pocas veces que corresponde: el encuentro se terminó y
  // quien lee esto tiene que reorganizar a su gente.
  club_match_cancelled: { label: 'ENCUENTRO CANCELADO', ...ROJO },
  club_sancionado: { label: 'CLUB SANCIONADO', ...ROJO },
  // Ni rojo ni verde: la revisión puede terminar de las dos formas y el color
  // no puede adelantar cuál, porque la misma etiqueta sirve para las dos.
  club_revision_resuelta: { label: 'REVISIÓN RESUELTA', ...AMBAR },
  // Ámbar lo que espera una respuesta del club; el resto informa.
  club_challenge_extension: { label: 'PRÓRROGA', ...AMBAR },
  club_challenge_closed: { label: 'DESAFÍO', ...ROJO },
  club_challenge_proposal: { label: 'PROPUESTA', ...AMBAR },
  club_challenge_proposal_rejected: { label: 'PROPUESTA', ...AMBAR },
  club_resultado_propuesto: { label: 'RESULTADO', ...AMBAR },
  club_resultado_confirmado: { label: 'RESULTADO', ...VERDE },
  club_resultado_disputado: { label: 'RESULTADO', ...ROJO },
  recinto_pagos: { label: 'PAGOS', ...AMBAR },
  reserva_confirmada: { label: 'RESERVA', ...VERDE },
  reserva_cancelada: { label: 'RESERVA', ...ROJO },
  reserva_invitacion_capitan: { label: 'RESERVA', ...AMBAR },
  reserva_invitacion_jugador: { label: 'RESERVA', ...AMBAR },
  reserva_invitacion_rechazada: { label: 'RESERVA', ...ROJO },
  reserva_cuota_recalculada: { label: 'RESERVA', ...AMBAR },
  reserva_saldo_insuficiente: { label: 'RESERVA', ...ROJO },
  reserva_recordatorio_pago: { label: 'RESERVA', ...AMBAR },
  reserva_participante_quitado: { label: 'RESERVA', ...ROJO },
  reserva_parte_devuelta: { label: 'SALDO', ...VERDE },
  reserva_participante_salio: { label: 'RESERVA', ...AMBAR },
  reserva_cancelacion_solicitada: { label: 'RESERVA', ...AMBAR },
  reserva_cancelacion_rechazada: { label: 'RESERVA', ...ROJO },
  balance_cargado: { label: 'SALDO', ...VERDE },
  complejo_admin_agregado: { label: 'RECINTO', ...VERDE },
  waitlist_turno_vencido: { label: 'PARTIDO', ...AMBAR },
  moderacion: { label: 'MODERACIÓN', ...ROJO },
  cuenta: { label: 'TU CUENTA', ...VERDE },
};

export const FALLBACK_TAG = { label: 'AVISO', color: C.textDim, bg: alfa(C.tinta, 0.06), border: alfa(C.tinta, 0.12) };

/**
 * Avisos que ofrecen un atajo visible además de la tarjeta entera.
 *
 * El atajo se ofrece SOLO si el aviso trae el dato al que lleva: los avisos
 * anteriores a la migración 42 no traen `threadKey` y siguen abriendo la
 * bandeja de desafíos al tocar la tarjeta. Cada entrada declara qué dato
 * necesita y qué dice el botón; el `onPress` es el mismo de la tarjeta, así
 * que no hay dos caminos de navegación que mantener.
 */
const ATAJOS = {
  club_challenge_accepted: {
    dato: 'threadKey',
    label: 'IR AHORA',
    accesible: 'Ir ahora al chat de negociación del desafío',
  },
  club_match_published: {
    dato: 'matchId',
    label: 'VER PARTIDO',
    accesible: 'Ver el partido de clubes recién publicado',
  },
  club_match_reserva_omitida: {
    dato: 'matchId',
    label: 'VER NÓMINA',
    accesible: 'Ver la nómina del partido para inscribirte cuando se resuelva',
  },
  // El único aviso del ciclo que espera una acción concreta del que lo
  // recibe: mientras no responda, el partido no se mueve.
  club_match_change: {
    dato: 'threadKey',
    label: 'RESPONDER',
    accesible: 'Ir al chat de negociación para aceptar o rechazar el cambio',
  },
  club_challenge_proposal: {
    dato: 'threadKey',
    label: 'VER PROPUESTA',
    accesible: 'Ir al chat del desafío para revisar la propuesta oficial',
  },
  // `resultId` y no `threadKey`: el aviso de «terminó, registren el marcador»
  // usa este mismo tipo y todavía no trae un resultado que revisar.
  club_resultado_propuesto: {
    dato: 'resultId',
    label: 'REVISAR RESULTADO',
    accesible: 'Ir al chat del encuentro para confirmar o rechazar el resultado',
  },
  // No hay nada que responder, pero sí que leer: el motivo entero y quién
  // canceló están en el evento del hilo.
  club_match_cancelled: {
    dato: 'threadKey',
    label: 'VER MOTIVO',
    accesible: 'Ir al chat de negociación para leer por qué se canceló el encuentro',
  },
  // La decisión y la nota de quien revisó están en el evento del hilo, que es
  // lo único que hay que leer acá.
  club_revision_resuelta: {
    dato: 'threadKey',
    label: 'VER DECISIÓN',
    accesible: 'Ir al chat del encuentro para leer cómo terminó la revisión',
  },
};

function atajoDe(n) {
  const atajo = ATAJOS[n?.type];
  return atajo && n?.data?.[atajo.dato] ? atajo : null;
}

export default function NotificationCard({ notification: n, onPress, onDelete, onPrimary, onSecondary, busy }) {
  // Mismo tipo para el sí y el no: un «Rechazaron el cambio» en verde y con
  // el doble visto se leía como que lo habían aceptado.
  const cambioRechazado = n.type === 'club_match_change_responded' && n.data?.aceptado === false;
  const Icon = cambioRechazado ? X : ICON[n.type] || Bell;
  const tag = cambioRechazado
    ? { label: 'CAMBIO RECHAZADO', ...ROJO }
    : TAG[n.type] || FALLBACK_TAG;
  const unread = !n.read;
  // «IR AHORA» no es una acción distinta de tocar la tarjeta: es la misma
  // navegación, hecha evidente. Así no hay dos caminos que mantener.
  const atajo = !n.actions && !n.resolucion ? atajoDe(n) : null;
  // Una solicitud ya respondida dice cómo terminó donde estaban los botones.
  const aceptada = n._resolucion === 'aceptada';
  const ResolucionIcon = aceptada ? CheckCheck : n._resolucion === 'rechazada' ? X : Clock;

  return (
    <Pressable
      onPress={() => !busy && onPress(n)}
      className="flex-row items-start gap-3 overflow-hidden rounded-[18px] border p-3.5 active:opacity-80"
      style={{
        borderColor: unread ? tag.border : alfa(C.tinta, 0.07),
        backgroundColor: unread ? tag.bg : alfa(C.tinta, 0.03),
        opacity: busy ? 0.6 : 1,
      }}
    >
      {unread ? <View className="absolute bottom-0 left-0 top-0 w-[3px]" style={{ backgroundColor: tag.color }} /> : null}

      <View
        className="h-[38px] w-[38px] items-center justify-center rounded-[13px] border"
        style={{
          borderColor: unread ? tag.border : alfa(C.tinta, 0.10),
          backgroundColor: unread ? tag.bg : alfa(C.tinta, 0.05),
        }}
      >
        <Icon size={18} color={unread ? tag.color : C.textSecondary} strokeWidth={1.9} />
      </View>

      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={2} className={`flex-1 text-[15px] font-bold leading-5 ${unread ? 'text-white' : 'text-white/80'}`}>
            {n.title}
          </Text>
          {unread ? <View className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: tag.color }} /> : null}
        </View>

        {n.body ? (
          <Text numberOfLines={3} className="mt-0.5 text-[13.5px] leading-[18px] text-white/50">{n.body}</Text>
        ) : null}

        <View className="mt-2 flex-row items-center gap-2">
          <View className="rounded-full border px-2 py-0.5" style={{ backgroundColor: tag.bg, borderColor: tag.border }}>
            <Text className="text-[9.5px] font-bold tracking-[0.15em]" style={{ color: tag.color }}>{tag.label}</Text>
          </View>
          <Text className="text-[11.5px] font-semibold text-white/35">{n.timeLabel}</Text>
        </View>

        {atajo ? (
          <View className="mt-2.5 flex-row">
            <Pressable
              onPress={() => !busy && onPress(n)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={atajo.accesible}
              className="h-[38px] flex-1 items-center justify-center rounded-xl bg-verde active:opacity-80"
              style={busy ? { opacity: 0.6 } : null}
            >
              <Text className="text-[13px] font-bold text-verde-ink">{atajo.label}</Text>
            </Pressable>
          </View>
        ) : null}

        {n.resolucion ? (
          <View
            className="mt-2.5 h-[38px] flex-row items-center justify-center gap-2 rounded-xl border"
            style={{
              borderColor: aceptada ? alfa(C.green, 0.35) : alfa(C.tinta, 0.12),
              backgroundColor: aceptada ? alfa(C.green, 0.10) : alfa(C.tinta, 0.05),
            }}
            accessibilityRole="text"
            accessibilityLabel={n.resolucion}
          >
            <ResolucionIcon size={15} color={aceptada ? C.green : C.textSecondary} strokeWidth={2.2} />
            <Text className="text-[13px] font-bold" style={{ color: aceptada ? C.green : C.textSecondary }}>
              {n.resolucion}
            </Text>
          </View>
        ) : null}

        {n.actions ? (
          <View className="mt-2.5 flex-row gap-2">
            <Pressable
              accessibilityRole="button"
              onPress={() => onPrimary?.(n)}
              disabled={busy}
              className="h-[38px] flex-1 items-center justify-center rounded-xl bg-verde active:opacity-80"
              style={busy ? { opacity: 0.6 } : null}
            >
              {busy ? (
                <ActivityIndicator size="small" color={C.greenInk} />
              ) : (
                <Text className="text-[13px] font-bold text-verde-ink">{n.actions[0]}</Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => onSecondary?.(n)}
              disabled={busy}
              className="h-[38px] flex-1 items-center justify-center rounded-xl border border-white/12 bg-white/5 active:opacity-70"
              style={busy ? { opacity: 0.6 } : null}
            >
              <Text className="text-[13px] font-bold text-white/75">{n.actions[1]}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Pressable
        onPress={() => !busy && onDelete(n.id)}
        accessibilityRole="button"
        accessibilityLabel="Borrar este aviso"
        disabled={busy}
        hitSlop={8}
        className="h-[30px] w-[30px] items-center justify-center rounded-[10px] active:bg-rojo/14"
      >
        <Trash2 size={14} color={C.textMuted} strokeWidth={1.9} />
      </Pressable>
    </Pressable>
  );
}
