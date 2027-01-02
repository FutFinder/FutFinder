/**
 * Traduce tipo + `data` de una notificación en un destino de navegación.
 *
 * Único punto de verdad para "a dónde va cada tipo de aviso" — lo usan tanto
 * NotificationsScreen (tap dentro de la app) como App.js (tap sobre un push),
 * para que agregar o corregir un destino no signifique mantener dos switch
 * idénticos por separado.
 *
 * Devuelve:
 *   - { screen, params, resource? } si hay suficiente información para navegar.
 *     `resource` (opcional) describe qué verificar antes de navegar — ver
 *     `verifyTargetExists`.
 *   - null si el tipo es desconocido o falta el dato necesario en `data`
 *     (p.ej. un aviso viejo sin matchId). Quien llame debe avisar al usuario
 *     en ese caso, no navegar a ciegas ni quedarse en silencio.
 */
export function resolveNotificationTarget(n) {
  const type = n?.type;
  const data = n?.data || {};

  switch (type) {
    case 'message_new':
    case 'chat_mention_all': {
      const threadKey = data.threadKey || data.threadId;
      return threadKey ? { screen: 'ChatThread', params: { threadKey } } : null;
    }

    // Partidos: el detalle ya sabe mostrar "este partido no existe / fue
    // cancelado" si hace falta (MatchDetailScreen), así que no repetimos el
    // chequeo aquí.
    case 'match_join':
    case 'match_reminder':
    case 'match_updated':
    case 'match_slot_free':
    case 'waitlist_turn':
    case 'waitlist_turno_vencido':
    case 'match_left':
    case 'match_attendance':
    case 'join_approved':
    case 'join_rejected':
      return data.matchId ? { screen: 'MatchDetail', params: { matchId: data.matchId } } : null;

    // Al organizador le sirve más caer directo en la pestaña de solicitudes
    // que en el detalle público del partido.
    case 'join_request':
      // En un partido de clubes por selección, quien decide son los
      // administradores del club del postulante y lo hacen en la nómina:
      // «Gestionar partido» es sólo del organizador. `data` no lo distingue
      // (tampoco en los avisos ya guardados), así que se mira el título que
      // escribe `join_club_match` (migración 45).
      if (data.matchId && n.title === 'Nueva postulación para el partido de clubes') {
        return {
          screen: 'ClubMatchRoster',
          params: { matchId: data.matchId },
          resource: { kind: 'match', id: data.matchId },
        };
      }
      return data.matchId
        ? { screen: 'ManageMatch', params: { matchId: data.matchId, tab: 'solicitudes' } }
        : null;

    case 'match_rate':
      return data.matchId ? { screen: 'RateMatch', params: { matchId: data.matchId } } : null;

    case 'match_cancelled':
      return { screen: 'Main', params: { screen: 'SearchTab' } };

    // Clubes: a diferencia del detalle de partido, ClubDetail/ClubChallenges
    // no tienen un estado "este club ya no existe" propio, así que sí
    // verificamos el recurso antes de navegar.
    case 'club_request':
    case 'club_request_accepted':
    case 'club_member_joined':
    case 'club_member_left':
    case 'club_invite_accepted':
      return data.clubId
        ? { screen: 'ClubDetail', params: { clubId: data.clubId }, resource: { kind: 'club', id: data.clubId } }
        : null;

    case 'club_request_rejected':
    // Una invitación (188) se responde en la pestaña Clubes, donde ya está
    // la lista de invitaciones; el detalle del club es para miembros.
    case 'club_invite':
      return { screen: 'Main', params: { screen: 'ClubsTab' } };

    // Tu club quedó sancionado (migración 47). Va al CLUB y no al hilo del
    // desafío que la originó: la sanción es del club, dura 14 días y alcanza a
    // todo lo que intente hacer, no sólo a ese encuentro. El aviso ya trae el
    // motivo y la fecha de término en su cuerpo.
    case 'club_sancionado':
      return data.clubId
        ? {
            screen: 'ClubDetail',
            params: { clubId: data.clubId },
            resource: { kind: 'club', id: data.clubId },
          }
        : null;

    // El partido de clubes quedó publicado (migración 44). El destino es el
    // PARTIDO, no el hilo de negociación: es lo que el aviso anuncia, y lo
    // reciben todos los integrantes de los dos clubes, incluidos los jugadores
    // sin rol, que no tienen nada que hacer en una conversación entre
    // administradores. Se verifica el recurso porque el partido puede haberse
    // cancelado entre el aviso y el toque.
    // La reserva de cupo que un administrador se autorizó al proponer o al
    // aprobar no se pudo aplicar (migración 45): choque de horario,
    // suspensión o Trust Score. Va a la NÓMINA y no al detalle, porque lo
    // único que se puede hacer al respecto es intentar inscribirse cuando el
    // impedimento se resuelva, y eso se hace ahí.
    case 'club_match_reserva_omitida':
      return data.matchId
        ? {
            screen: 'ClubMatchRoster',
            params: { matchId: data.matchId },
            resource: { kind: 'match', id: data.matchId },
          }
        : null;

    // Te nombraron administrador de un recinto (migración 60). El aviso trae
    // `complejoId`, que es justo lo que pide `PanelRecinto` — pero el tipo no
    // estaba acá, así que tocarlo respondía «No pudimos abrir este aviso»
    // sobre el único sitio donde esa persona puede ejercer lo que le dieron.
    case 'complejo_admin_agregado':
      return data.complejoId
        ? { screen: 'PanelRecinto', params: { complejoId: data.complejoId } }
        : null;

    // ── Reservas ──
    // NINGÚN AVISO DE RESERVA TENÍA DESTINO. La invitación a poner tu parte
    // llegaba y, al tocarla, no pasaba nada: el flujo del pago dividido se
    // cortaba justo ahí, en el único paso que la otra persona no puede
    // adivinar sola.
    //
    // Los que tienen algo que HACER van al grupo, que es donde se pone la
    // parte, se ve quién falta y se invita. Los que solo informan van a la
    // lista, porque abrir el grupo de una reserva ya cerrada no ofrece nada.
    case 'reserva_invitacion_jugador':
    case 'reserva_invitacion_capitan':
    case 'reserva_recordatorio_pago':
    case 'reserva_saldo_insuficiente':
    case 'reserva_cuota_recalculada':
    case 'reserva_participante_salio':
      return data.reservaId ? { screen: 'ArmarReserva', params: { reservaId: data.reservaId } } : null;

    // Dinero que volvió o entró al saldo: donde se ve el movimiento.
    // `balance_cargado` es «Saldo cargado» (219/222) y «Ajuste en tu saldo»
    // (56); sin este caso el aviso decía «No pudimos abrir este aviso».
    case 'balance_cargado':
    case 'reserva_parte_devuelta':
      return { screen: 'Saldo' };

    // Datos de pago del recinto (279): al dueño, su pantalla; a tesorería, la suya.
    case 'recinto_pagos':
      if (data.tesoreria) return { screen: 'PagosRecintos' };
      if (data.ingresos && data.complejoId) return { screen: 'IngresosRecinto', params: { complejoId: data.complejoId } };
      return data.complejoId ? { screen: 'DatosPagoRecinto', params: { complejoId: data.complejoId } } : null;

    case 'reserva_confirmada':
    case 'reserva_cancelada':
      // Al recinto (migración 249) le llega el mismo tipo con `paraRecinto`:
      // abre ESA reserva en su panel.
      if (data.paraRecinto && data.reservaId) {
        return { screen: 'ReservaRecinto', params: { reservaId: data.reservaId, complejoId: data.complejoId } };
      }
      return { screen: 'MisReservas' };

    case 'reserva_invitacion_rechazada':
    case 'reserva_participante_quitado':
    case 'reserva_cancelacion_solicitada':
    case 'reserva_cancelacion_rechazada':
      return { screen: 'MisReservas' };

    case 'club_match_published':
      return data.matchId
        ? {
            screen: 'MatchDetail',
            params: { matchId: data.matchId },
            resource: { kind: 'match', id: data.matchId },
          }
        : null;

    case 'club_challenge':
      // Recibido: abre el hilo de ESE desafío, donde se lee qué proponen y se
      // acepta o rechaza. El tablero de desafíos abiertos no lo contiene: por
      // ahí el aviso llevaba a una lista que no hablaba de él. A quien no
      // negocia, el hilo se lo dice y le ofrece ver el club que desafió.
      if (data.challengeId) {
        return { screen: 'ChatThread', params: { threadKey: `challenge:${data.challengeId}` } };
      }
      return data.clubRetadoId
        ? {
            screen: 'ClubChallenges',
            params: { clubId: data.clubRetadoId },
            resource: { kind: 'club', id: data.clubRetadoId },
          }
        : null;

    case 'club_open_challenge_response':
      // Respondieron un desafío abierto de mi club (migración 204): abre las
      // respuestas de ESA publicación, que es donde se elige.
      return data.clubId
        ? {
            screen: 'ClubChallenges',
            params: { clubId: data.clubId, respuestasDe: data.openChallengeId },
            resource: { kind: 'club', id: data.clubId },
          }
        : null;

    case 'club_premium_vencido':
      // Venció el Premium del club (213): a la pantalla Premium, donde el
      // admin ve quiénes quedarían en pausa y elige a quién mantener.
      return data.clubId
        ? { screen: 'ClubPremium', params: { clubId: data.clubId }, resource: { kind: 'club', id: data.clubId } }
        : null;

    case 'club_pausa':
      // Quedó en pausa o volvió (213): al club.
      return data.clubId
        ? { screen: 'ClubDetail', params: { clubId: data.clubId }, resource: { kind: 'club', id: data.clubId } }
        : null;

    case 'club_cobro_recordatorio':
      // Recordatorio de una deuda del club (migración 210): abre «Cobros»,
      // donde el deudor ve a quién le debe y cuánto.
      return data.clubId
        ? {
            screen: 'ClubCobros',
            // `monto` y `partidos` viajan para que, si el club ya no es
            // Premium y `cobros_club` no devuelve la deuda, la pantalla igual
            // pueda decir cuánto se debe (auditoría de flujos, C10).
            params: {
              clubId: data.clubId,
              ...(data.monto != null ? { monto: data.monto } : {}),
              ...(data.partidos != null ? { partidos: data.partidos } : {}),
            },
            resource: { kind: 'club', id: data.clubId },
          }
        : null;

    case 'club_challenge_accepted':
    case 'club_challenge_rejected':
    // Ciclo formal (migración 43): prórroga, cierre sin acuerdo,
    // propuesta oficial y rechazo de propuesta. Todos ocurren dentro de
    // la negociación, así que su destino natural es el mismo hilo.
    case 'club_challenge_extension':
    case 'club_challenge_closed':
    case 'club_challenge_proposal':
    case 'club_challenge_proposal_rejected':
    // Cambios negociados del partido (migración 46). También van al hilo: la
    // solicitud se responde ahí, y el evento del chat es donde se lee «de
    // 17:00 a 18:00» con el valor anterior al lado del propuesto. Llevar al
    // detalle del partido mostraría el valor VIGENTE, que mientras la
    // solicitud está pendiente es justamente el que no cambió.
    case 'club_match_change':
    case 'club_match_change_responded':
    // Se canceló el encuentro (migración 47). También al hilo: ahí está el
    // evento con el club que canceló y el motivo. Al detalle del partido no,
    // porque un partido cancelado no explica quién lo canceló ni por qué.
    case 'club_match_cancelled':
    // La revisión resuelta (migración 47c) también al hilo, y no al club como
    // la sanción: lo que hay que leer es la decisión y la nota de quien la
    // revisó, y eso está en el evento del encuentro que se reclamó. El club
    // llevaría a una pantalla que no menciona la revisión por ninguna parte.
    case 'club_revision_resuelta':
    // El resultado del encuentro (migración 48), también al hilo: ahí está
    // el evento con el marcador propuesto, confirmado o disputado, y es
    // donde se responde mientras está esperando confirmación.
    case 'club_resultado_propuesto':
    case 'club_resultado_confirmado':
    case 'club_resultado_disputado':
      // Aceptado (migración 42): el aviso trae el hilo grupal de
      // negociación y se abre ahí directamente — es donde hay que
      // coordinar, y llevar a la bandeja de desafíos sería un paso de más.
      //
      // Los avisos ANTERIORES a esa migración no traen `threadKey`, los
      // de rechazo tampoco, ni los de un desafío que expiró sin respuesta.
      // Con el `challengeId` basta: el hilo se abre en cualquier estado y
      // muestra de qué desafío se habla, que el tablero no hace.
      if (data.threadKey || data.challengeId) {
        return {
          screen: 'ChatThread',
          params: { threadKey: data.threadKey || `challenge:${data.challengeId}` },
        };
      }
      // Respondido: abre la bandeja de desafíos de mi club (el retador).
      return data.clubRetadorId
        ? {
            screen: 'ClubChallenges',
            params: { clubId: data.clubRetadorId },
            resource: { kind: 'club', id: data.clubRetadorId },
          }
        : null;

    // ProfileScreen ya muestra "Este jugador no existe" si el usuario fue
    // borrado, así que tampoco verificamos el recurso aquí.
    case 'friend_request':
    case 'friend_accept':
      return data.fromUserId ? { screen: 'UserProfile', params: { userId: data.fromUserId } } : null;

    // Moderación (migración 194): a los términos, donde están las reglas de
    // convivencia que explican la decisión. `Terminos` (para leer), NUNCA
    // `Terms`: ése es el paso del registro que marca el onboarding.
    // El aviso diario de salud (migración 274) sí es para quien modera.
    case 'moderacion':
      if (data.motivo === 'salud') return { screen: 'Moderacion', params: {} };
      return { screen: 'Terminos', params: {} };

    // Sobre la propia cuenta (288): cumplió 18 y ya puede aparecer en las búsquedas.
    case 'cuenta':
      return { screen: 'Settings', params: {} };

    default:
      return null;
  }
}

const MISSING_COPY = {
  match: {
    title: 'Este partido ya no existe',
    message: 'Puede que lo hayan borrado o cancelado.',
  },
  club: {
    title: 'Este club ya no existe',
    message: 'Puede que lo hayan eliminado.',
  },
};

/** Copia genérica cuando el aviso no trae los datos necesarios para navegar. */
export const UNRESOLVED_NOTIFICATION_COPY = {
  title: 'No pudimos abrir este aviso',
  message: 'Puedes revisarlo desde la bandeja de Avisos.',
};

/** Estos servicios no lanzan: un corte llega en `error`, y no es «no existe». */
function sigueAhi(res) {
  if (res?.data) return true;
  return !!res?.error && res.error.code !== 'PGRST116';
}

/**
 * Confirma que el recurso al que apunta un destino sigue existiendo.
 * Si el target no trae `resource`, se asume válido (pantallas de pestaña,
 * o destinos cuya propia pantalla ya sabe mostrar el estado "no existe").
 *
 * `getMatchById`/`getClubById` se reciben por parámetro (no se importan acá)
 * a propósito: este archivo no toca Supabase/React Native, así que se puede
 * probar con fakes sin arrastrar ese árbol de imports — ver
 * `utils/__tests__/notificationTargets.test.js`. Los llamadores reales
 * (App.js, NotificationsScreen.js) pasan `getMatchById`/`getClubById` de
 * `services/matches.js` / `services/clubs.js`.
 */
export async function verifyTargetExists(target, { getMatchById, getClubById } = {}) {
  const resource = target?.resource;
  if (!resource) return { ok: true };

  try {
    if (resource.kind === 'match') {
      return { ok: sigueAhi(await getMatchById(resource.id)), copy: MISSING_COPY.match };
    }
    if (resource.kind === 'club') {
      return { ok: sigueAhi(await getClubById(resource.id)), copy: MISSING_COPY.club };
    }
  } catch (e) {
    // Un error de red no significa que el recurso no exista: preferimos
    // dejar pasar la navegación y que la pantalla de destino lo resuelva,
    // en vez de bloquear al usuario por un problema de conectividad.
    console.warn('[FutFinder] verifyTargetExists:', e);
    return { ok: true };
  }
  return { ok: true };
}

/**
 * Resuelve, verifica y navega para una notificación — el flujo completo que
 * comparten el tap dentro de la app y el tap sobre un push.
 *
 * `navigate(screen, params)` es el único punto que difiere entre ambos
 * llamadores (un `navigation` de pantalla vs. el `navigationRef` global).
 * `getMatchById`/`getClubById` son inyectables por la misma razón que en
 * `verifyTargetExists`.
 */
export async function navigateToNotification(
  n,
  { navigate, onMissing, onUnresolved, getMatchById, getClubById }
) {
  const target = resolveNotificationTarget(n);
  if (!target) {
    onUnresolved?.(UNRESOLVED_NOTIFICATION_COPY);
    return false;
  }

  const { ok, copy } = await verifyTargetExists(target, { getMatchById, getClubById });
  if (!ok) {
    onMissing?.(copy);
    return false;
  }

  navigate(target.screen, target.params);
  return true;
}
