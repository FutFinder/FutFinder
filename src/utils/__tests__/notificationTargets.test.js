/**
 * Pruebas de a dónde navega cada tipo de aviso (`resolveNotificationTarget`),
 * de la verificación de que el recurso destino sigue existiendo
 * (`verifyTargetExists`) y del flujo completo resolver→verificar→navegar
 * (`navigateToNotification`).
 *
 * `getMatchById`/`getClubById` son inyectados con fakes — el módulo real no
 * los importa (ver notificationTargets.js), así que no hay que tocar
 * Supabase/React Native para probar esta lógica.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  resolveNotificationTarget,
  verifyTargetExists,
  navigateToNotification,
  UNRESOLVED_NOTIFICATION_COPY,
} = require('../notificationTargets.js');

const { NOTIF_TYPE_TO_PREFERENCE } = require('../notificationPreferences.js');

// ---------------------------------------------------------------------------
// Un payload de `data` plausible para cada tipo — lo mínimo que necesita
// para resolver a un destino real (no null).
// ---------------------------------------------------------------------------
const SAMPLE_DATA_BY_TYPE = {
  match_join: { matchId: 'm1' },
  match_reminder: { matchId: 'm1' },
  match_rate: { matchId: 'm1' },
  join_request: { matchId: 'm1' },
  join_approved: { matchId: 'm1' },
  join_rejected: { matchId: 'm1' },
  match_cancelled: {},
  match_updated: { matchId: 'm1' },
  match_slot_free: { matchId: 'm1' },
  waitlist_turn: { matchId: 'm1' },
  match_left: { matchId: 'm1' },
  match_attendance: { matchId: 'm1' },
  club_request: { clubId: 'c1' },
  club_request_accepted: { clubId: 'c1' },
  club_request_rejected: {},
  club_member_joined: { clubId: 'c1' },
  club_member_left: { clubId: 'c1' },
  club_invite_accepted: { clubId: 'c1' },
  club_invite: { clubId: 'c1', requestId: 'r1' },
  club_challenge: { clubRetadoId: 'c1', clubRetadorId: 'c2' },
  club_open_challenge_response: { clubId: 'c1', openChallengeId: 'o1', responseId: 'r1', clubRespondedorId: 'c2' },
  club_cobro_recordatorio: { clubId: 'c1', pagadorId: 'u1', monto: 5000, partidos: 1 },
  club_premium_vencido: { clubId: 'c1', graciaHasta: '2026-12-08T00:00:00Z' },
  club_pausa: { clubId: 'c1', estado: 'pausa' },
  club_challenge_accepted: { clubRetadorId: 'c1', clubRetadoId: 'c2' },
  club_challenge_rejected: { clubRetadorId: 'c1', clubRetadoId: 'c2' },
  // Ciclo formal (migración 43): los tres primeros ocurren dentro de la
  // negociación y siempre traen el hilo. El cierre es el único que puede
  // llegar sin él (un desafío que expiró sin que nadie lo aceptara), y esa
  // rama tiene su propia prueba más abajo.
  club_challenge_extension: { challengeId: 'ch1', threadKey: 'challenge:ch1' },
  club_challenge_closed: { challengeId: 'ch1', threadKey: 'challenge:ch1' },
  club_challenge_proposal: { challengeId: 'ch1', threadKey: 'challenge:ch1' },
  club_challenge_proposal_rejected: { challengeId: 'ch1', threadKey: 'challenge:ch1' },
  // Publicado (migración 44): el destino NO es el hilo sino el partido. Es lo
  // que el aviso anuncia, y lo reciben también los jugadores sin rol, que no
  // tienen nada que hacer en la negociación entre administradores.
  club_match_published: { challengeId: 'ch1', matchId: 'm1', threadKey: 'challenge:ch1' },
  club_match_reserva_omitida: { matchId: 'm1', challengeId: 'ch1', motivo: 'ya tienes otro partido en ese horario' },
  // Cambios negociados (migración 46): al HILO, porque ahí se responde y ahí
  // está el evento con el valor anterior al lado del propuesto. El detalle del
  // partido mostraría el valor vigente, que es el que todavía no cambió.
  club_match_change: { challengeId: 'ch1', matchId: 'm1', changeId: 'cb1', threadKey: 'challenge:ch1' },
  club_match_change_responded: { challengeId: 'ch1', matchId: 'm1', changeId: 'cb1', aceptado: true, threadKey: 'challenge:ch1' },
  // Cancelación y sanción (migración 47). La cancelación va al HILO, donde
  // está el evento con el club que canceló y el motivo. La sanción va al
  // CLUB: dura 14 días y alcanza a todo, no sólo a ese encuentro, así que
  // llevar al hilo de un desafío ya cerrado sería llevar al lugar equivocado.
  club_match_cancelled: { challengeId: 'ch1', matchId: 'm1', clubCancelaId: 'c1', motivo: 'lluvia', sanciona: true, threadKey: 'challenge:ch1' },
  club_sancionado: { sancionId: 's1', clubId: 'c1', challengeId: 'ch1', matchId: 'm1', dias: 14, finAt: '2026-08-28T12:00:00.000Z' },
  // Revisión resuelta (migración 47c): al HILO, y no al club como la sanción.
  // Lo que hay que leer es la decisión y la nota de quien revisó, y eso está
  // en el evento del encuentro que se reclamó.
  club_revision_resuelta: { reviewId: 'rev1', sancionId: 's1', clubId: 'c1', challengeId: 'ch1', decision: 'retirada', threadKey: 'challenge:ch1' },
  // Resultado del encuentro (migración 48): al HILO, igual que los cambios
  // negociados — ahí está el evento con el marcador y ahí se confirma o se
  // rechaza mientras está pendiente.
  club_resultado_propuesto: { matchId: 'm1', resultId: 'r1', golesLocal: 3, golesVisitante: 1, threadKey: 'challenge:ch1' },
  club_resultado_confirmado: { matchId: 'm1', resultId: 'r1', threadKey: 'challenge:ch1' },
  club_resultado_disputado: { matchId: 'm1', resultId: 'r1', threadKey: 'challenge:ch1' },
  message_new: { threadKey: 'dm:u1' },
  chat_mention_all: { threadKey: 'club:c1' },
  friend_request: { fromUserId: 'u1' },
  friend_accept: { fromUserId: 'u1' },
};

const EXPECTED_SCREEN_BY_TYPE = {
  match_join: 'MatchDetail',
  match_reminder: 'MatchDetail',
  match_rate: 'RateMatch',
  join_request: 'ManageMatch',
  join_approved: 'MatchDetail',
  join_rejected: 'MatchDetail',
  match_cancelled: 'Main',
  match_updated: 'MatchDetail',
  match_slot_free: 'MatchDetail',
  waitlist_turn: 'MatchDetail',
  match_left: 'MatchDetail',
  match_attendance: 'MatchDetail',
  club_request: 'ClubDetail',
  club_request_accepted: 'ClubDetail',
  club_request_rejected: 'Main',
  club_member_joined: 'ClubDetail',
  club_member_left: 'ClubDetail',
  club_invite_accepted: 'ClubDetail',
  club_invite: 'Main',
  club_challenge: 'ClubChallenges',
  club_open_challenge_response: 'ClubChallenges',
  club_cobro_recordatorio: 'ClubCobros',
  club_premium_vencido: 'ClubPremium',
  club_pausa: 'ClubDetail',
  club_challenge_accepted: 'ClubChallenges',
  club_challenge_rejected: 'ClubChallenges',
  club_challenge_extension: 'ChatThread',
  club_challenge_closed: 'ChatThread',
  club_challenge_proposal: 'ChatThread',
  club_challenge_proposal_rejected: 'ChatThread',
  club_match_published: 'MatchDetail',
  // A la NÓMINA, no al detalle: lo único que se puede hacer con este aviso
  // es inscribirse cuando el impedimento se resuelva, y eso se hace ahí.
  club_match_reserva_omitida: 'ClubMatchRoster',
  club_match_change: 'ChatThread',
  club_match_change_responded: 'ChatThread',
  club_match_cancelled: 'ChatThread',
  club_sancionado: 'ClubDetail',
  club_revision_resuelta: 'ChatThread',
  club_resultado_propuesto: 'ChatThread',
  club_resultado_confirmado: 'ChatThread',
  club_resultado_disputado: 'ChatThread',
  message_new: 'ChatThread',
  chat_mention_all: 'ChatThread',
  friend_request: 'UserProfile',
  friend_accept: 'UserProfile',
};

// ---------------------------------------------------------------------------
// resolveNotificationTarget — cada tipo conocido llega a un destino real
// ---------------------------------------------------------------------------

test('resolveNotificationTarget: todos los tipos mapeados en NOTIF_TYPE_TO_PREFERENCE resuelven a un destino', () => {
  const knownTypes = Object.keys(NOTIF_TYPE_TO_PREFERENCE);
  assert.ok(knownTypes.length > 0, 'la lista de tipos conocidos no debería estar vacía');

  for (const type of knownTypes) {
    const data = SAMPLE_DATA_BY_TYPE[type];
    assert.notEqual(data, undefined, `falta un payload de ejemplo para el tipo "${type}"`);

    const target = resolveNotificationTarget({ type, data });
    assert.ok(target, `"${type}" con datos completos debería resolver a un destino, no null`);
    assert.equal(
      target.screen,
      EXPECTED_SCREEN_BY_TYPE[type],
      `"${type}" debería ir a la pantalla "${EXPECTED_SCREEN_BY_TYPE[type]}"`
    );
  }
});

test('resolveNotificationTarget: no queda ningún tipo de NOTIF_TYPE_TO_PREFERENCE sin destino esperado en la prueba', () => {
  const knownTypes = Object.keys(NOTIF_TYPE_TO_PREFERENCE);
  const testedTypes = Object.keys(EXPECTED_SCREEN_BY_TYPE);
  assert.deepEqual(
    [...knownTypes].sort(),
    [...testedTypes].sort(),
    'esta prueba debe cubrir exactamente los mismos tipos que notificationPreferences.js — si se agrega un tipo ahí, hay que agregarlo aquí también'
  );
});

test('resolveNotificationTarget: un aviso de moderación lleva a las reglas de convivencia', () => {
  assert.equal(resolveNotificationTarget({ type: 'moderacion', data: { decision: 'suspender' } }).screen, 'Terminos');
  assert.equal(resolveNotificationTarget({ type: 'moderacion', data: { motivo: 'salud' } }).screen, 'Moderacion');
});

test('resolveNotificationTarget: un tipo desconocido no inventa un destino', () => {
  assert.equal(resolveNotificationTarget({ type: 'tipo_que_no_existe', data: {} }), null);
});

test('resolveNotificationTarget: sin objeto de notificación no rompe, devuelve null', () => {
  assert.equal(resolveNotificationTarget(null), null);
  assert.equal(resolveNotificationTarget(undefined), null);
});

test('resolveNotificationTarget: match_join sin matchId no navega a ciegas', () => {
  assert.equal(resolveNotificationTarget({ type: 'match_join', data: {} }), null);
});

test('resolveNotificationTarget: club_request sin clubId no navega a ciegas', () => {
  assert.equal(resolveNotificationTarget({ type: 'club_request', data: {} }), null);
});

test('resolveNotificationTarget: message_new sin threadKey (aviso viejo) no navega a ciegas', () => {
  assert.equal(resolveNotificationTarget({ type: 'message_new', data: {} }), null);
});

test('resolveNotificationTarget: friend_request sin fromUserId no navega a ciegas', () => {
  assert.equal(resolveNotificationTarget({ type: 'friend_request', data: {} }), null);
});

test('resolveNotificationTarget: message_new acepta threadId como alias legacy de threadKey', () => {
  const target = resolveNotificationTarget({ type: 'message_new', data: { threadId: 'dm:u1' } });
  assert.deepEqual(target, { screen: 'ChatThread', params: { threadKey: 'dm:u1' } });
});

test('resolveNotificationTarget: join_request lleva al organizador a la pestaña de solicitudes, no al detalle público', () => {
  const target = resolveNotificationTarget({ type: 'join_request', data: { matchId: 'm1' } });
  assert.deepEqual(target, { screen: 'ManageMatch', params: { matchId: 'm1', tab: 'solicitudes' } });
});

test('resolveNotificationTarget: club_challenge (recibido) usa clubRetadoId, no clubRetadorId', () => {
  const target = resolveNotificationTarget({
    type: 'club_challenge',
    data: { clubRetadoId: 'yo', clubRetadorId: 'otro' },
  });
  assert.equal(target.params.clubId, 'yo');
});

test('resolveNotificationTarget: club_challenge_accepted (respondido) usa clubRetadorId, no clubRetadoId', () => {
  const target = resolveNotificationTarget({
    type: 'club_challenge_accepted',
    data: { clubRetadorId: 'yo', clubRetadoId: 'otro' },
  });
  assert.equal(target.params.clubId, 'yo');
});

test('resolveNotificationTarget: los destinos de club llevan `resource` para verificar que el club siga existiendo', () => {
  const target = resolveNotificationTarget({ type: 'club_request', data: { clubId: 'c1' } });
  assert.deepEqual(target.resource, { kind: 'club', id: 'c1' });
});

test('resolveNotificationTarget: los destinos de partido NO llevan `resource` (la propia pantalla ya maneja "no existe")', () => {
  const target = resolveNotificationTarget({ type: 'match_join', data: { matchId: 'm1' } });
  assert.equal(target.resource, undefined);
});

// ---------------------------------------------------------------------------
// verifyTargetExists — confirma o descarta el recurso antes de navegar
// ---------------------------------------------------------------------------

test('verifyTargetExists: un destino sin `resource` se asume válido sin llamar a nada', async () => {
  let called = false;
  const result = await verifyTargetExists(
    { screen: 'Main', params: {} },
    { getMatchById: async () => { called = true; }, getClubById: async () => { called = true; } }
  );
  assert.deepEqual(result, { ok: true });
  assert.equal(called, false);
});

test('verifyTargetExists: partido que existe → ok', async () => {
  const result = await verifyTargetExists(
    { resource: { kind: 'match', id: 'm1' } },
    { getMatchById: async () => ({ data: { id: 'm1' } }) }
  );
  assert.equal(result.ok, true);
});

test('verifyTargetExists: partido que ya no existe → not ok, con copy de "partido no existe"', async () => {
  const result = await verifyTargetExists(
    { resource: { kind: 'match', id: 'm1' } },
    { getMatchById: async () => ({ data: null }) }
  );
  assert.equal(result.ok, false);
  assert.match(result.copy.title, /partido/i);
});

test('verifyTargetExists: club que existe → ok', async () => {
  const result = await verifyTargetExists(
    { resource: { kind: 'club', id: 'c1' } },
    { getClubById: async () => ({ data: { id: 'c1' } }) }
  );
  assert.equal(result.ok, true);
});

test('verifyTargetExists: club que ya no existe → not ok, con copy de "club no existe"', async () => {
  const result = await verifyTargetExists(
    { resource: { kind: 'club', id: 'c1' } },
    { getClubById: async () => ({ data: null }) }
  );
  assert.equal(result.ok, false);
  assert.match(result.copy.title, /club/i);
});

test('verifyTargetExists: un error de red al verificar falla abierto (deja navegar)', async () => {
  const result = await verifyTargetExists(
    { resource: { kind: 'match', id: 'm1' } },
    { getMatchById: async () => { throw new Error('sin conexión'); } }
  );
  assert.deepEqual(result, { ok: true });
});

// ---------------------------------------------------------------------------
// navigateToNotification — el flujo completo, con los callbacks que usan
// App.js (push) y NotificationsScreen.js (tap dentro de la app)
// ---------------------------------------------------------------------------

test('navigateToNotification: tipo desconocido → onUnresolved, nunca navega', async () => {
  let navigated = false;
  let unresolved = null;
  const ok = await navigateToNotification(
    { type: 'tipo_raro', data: {} },
    {
      navigate: () => { navigated = true; },
      onUnresolved: (copy) => { unresolved = copy; },
      onMissing: () => {},
    }
  );
  assert.equal(ok, false);
  assert.equal(navigated, false);
  assert.deepEqual(unresolved, UNRESOLVED_NOTIFICATION_COPY);
});

test('navigateToNotification: recurso ya no existe → onMissing, nunca navega', async () => {
  let navigated = false;
  let missing = null;
  const ok = await navigateToNotification(
    { type: 'club_request', data: { clubId: 'c1' } },
    {
      navigate: () => { navigated = true; },
      onMissing: (copy) => { missing = copy; },
      onUnresolved: () => {},
      getClubById: async () => ({ data: null }),
    }
  );
  assert.equal(ok, false);
  assert.equal(navigated, false);
  assert.ok(missing);
});

test('navigateToNotification: destino resuelto y recurso vigente → navega con los params correctos', async () => {
  let navigatedTo = null;
  const ok = await navigateToNotification(
    { type: 'club_request', data: { clubId: 'c1' } },
    {
      navigate: (screen, params) => { navigatedTo = { screen, params }; },
      onMissing: () => {},
      onUnresolved: () => {},
      getClubById: async () => ({ data: { id: 'c1' } }),
    }
  );
  assert.equal(ok, true);
  assert.deepEqual(navigatedTo, { screen: 'ClubDetail', params: { clubId: 'c1' } });
});

test('navigateToNotification: destino sin `resource` navega directo, sin necesitar getMatchById/getClubById', async () => {
  let navigatedTo = null;
  const ok = await navigateToNotification(
    { type: 'match_cancelled', data: {} },
    {
      navigate: (screen, params) => { navigatedTo = { screen, params }; },
      onMissing: () => {},
      onUnresolved: () => {},
    }
  );
  assert.equal(ok, true);
  assert.deepEqual(navigatedTo, { screen: 'Main', params: { screen: 'SearchTab' } });
});

// ════════════════════════════════════════════════════════════════
// CTA «IR AHORA»: el aviso de desafío aceptado abre el hilo grupal
// ════════════════════════════════════════════════════════════════
// Desde la migración 42, `aceptar_desafio()` mete `threadKey` en el
// `data` del aviso. Las dos ramas importan: los avisos viejos (los que
// escribió el trigger anterior) no lo traen y tienen que seguir yendo
// a donde iban, o un usuario con la bandeja llena se queda sin destino.

test('resolveNotificationTarget: con threadKey, el desafío aceptado abre la conversación', () => {
  assert.deepEqual(
    resolveNotificationTarget({
      type: 'club_challenge_accepted',
      data: {
        challengeId: 'ch-1',
        clubRetadorId: 'c1',
        clubRetadoId: 'c2',
        threadKey: 'challenge:ch-1',
      },
    }),
    { screen: 'ChatThread', params: { threadKey: 'challenge:ch-1' } }
  );
});

test('resolveNotificationTarget: sin threadKey basta el challengeId para abrir el hilo', () => {
  assert.deepEqual(
    resolveNotificationTarget({
      type: 'club_challenge_accepted',
      data: { challengeId: 'ch-1', clubRetadorId: 'c1', clubRetadoId: 'c2' },
    }),
    { screen: 'ChatThread', params: { threadKey: 'challenge:ch-1' } }
  );
});

test('resolveNotificationTarget: sin hilo ni desafío conserva la bandeja del club', () => {
  assert.deepEqual(
    resolveNotificationTarget({
      type: 'club_challenge_accepted',
      data: { clubRetadorId: 'c1', clubRetadoId: 'c2' },
    }),
    {
      screen: 'ClubChallenges',
      params: { clubId: 'c1' },
      resource: { kind: 'club', id: 'c1' },
    }
  );
});

// Migración 43: los cuatro avisos del ciclo formal. Los tres que nacen
// dentro de la negociación siempre traen `threadKey`; el de expiración
// no, y se abre con su `challengeId`.
for (const type of [
  'club_challenge_extension',
  'club_challenge_proposal',
  'club_challenge_proposal_rejected',
  'club_challenge_closed',
]) {
  test(`resolveNotificationTarget: ${type} con threadKey abre el hilo de negociación`, () => {
    assert.deepEqual(
      resolveNotificationTarget({
        type,
        data: {
          challengeId: 'ch-9',
          clubRetadorId: 'c1',
          clubRetadoId: 'c2',
          threadKey: 'challenge:ch-9',
        },
      }),
      { screen: 'ChatThread', params: { threadKey: 'challenge:ch-9' } }
    );
  });
}

test('resolveNotificationTarget: el desafío que expiró sin respuesta abre su hilo', () => {
  assert.deepEqual(
    resolveNotificationTarget({
      type: 'club_challenge_closed',
      data: { challengeId: 'ch-9', clubRetadorId: 'c1', clubRetadoId: 'c2' },
    }),
    { screen: 'ChatThread', params: { threadKey: 'challenge:ch-9' } }
  );
});

test('resolveNotificationTarget: el rechazo sin challengeId sigue yendo a la bandeja', () => {
  const target = resolveNotificationTarget({
    type: 'club_challenge_rejected',
    data: { clubRetadorId: 'c1', clubRetadoId: 'c2' },
  });
  assert.equal(target.screen, 'ClubChallenges');
});

test('resolveNotificationTarget: el destino del hilo no necesita verificar el club', () => {
  // Va a una conversación, y ChatThreadScreen ya sabe decir «este desafío
  // ya no existe» por su cuenta (getThreadAccess). Pedir además el club
  // sería una consulta de más antes de navegar.
  const target = resolveNotificationTarget({
    type: 'club_challenge_accepted',
    data: { threadKey: 'challenge:ch-1', clubRetadorId: 'c1' },
  });
  assert.equal(target.resource, undefined);
});

// La reserva omitida (migración 45) le llega SÓLO a quien pidió el cupo y no
// lo obtuvo. Sin `matchId` no hay adónde ir, y un destino inventado sería peor
// que ninguno.
test('club_match_reserva_omitida sin matchId no resuelve a ninguna pantalla', () => {
  assert.equal(resolveNotificationTarget({ type: 'club_match_reserva_omitida', data: {} }), null);
});

test('club_match_reserva_omitida verifica que el partido siga existiendo', () => {
  const t = resolveNotificationTarget({
    type: 'club_match_reserva_omitida',
    data: { matchId: 'm1' },
  });
  assert.deepEqual(t.resource, { kind: 'match', id: 'm1' });
});

/* ── Reservas (migración 90) ────────────────────────────────────── */

test('LA INVITACIÓN A PONER TU PARTE TIENE QUE LLEVAR A ALGÚN LADO', () => {
  // Antes ninguna notificación de reserva tenía destino: el aviso llegaba y
  // al tocarlo no pasaba nada. Es justo el paso que la otra persona no puede
  // adivinar sola, así que sin esto el pago dividido no se completa nunca.
  for (const type of ['reserva_invitacion_jugador', 'reserva_invitacion_capitan',
    'reserva_recordatorio_pago', 'reserva_saldo_insuficiente', 'reserva_cuota_recalculada']) {
    assert.deepEqual(
      resolveNotificationTarget({ type, data: { reservaId: 'r1' } }),
      { screen: 'ArmarReserva', params: { reservaId: 'r1' } },
      type,
    );
  }
});

test('un aviso viejo sin reservaId no navega a ciegas', () => {
  assert.equal(resolveNotificationTarget({ type: 'reserva_invitacion_jugador', data: {} }), null);
});

test('los avisos que solo informan van a la lista, no al grupo', () => {
  // Abrir el grupo de una reserva ya confirmada o cancelada no ofrece nada
  // que hacer.
  for (const type of ['reserva_confirmada', 'reserva_cancelada',
    'reserva_invitacion_rechazada', 'reserva_participante_quitado']) {
    assert.deepEqual(
      resolveNotificationTarget({ type, data: { reservaId: 'r1' } }),
      { screen: 'MisReservas' },
      type,
    );
  }
});

test('resolveNotificationTarget: el turno de la lista que se venció abre el partido', () => {
  const t = resolveNotificationTarget({
    type: 'waitlist_turno_vencido',
    data: { matchId: 'm-9' },
  });
  assert.deepEqual(t, { screen: 'MatchDetail', params: { matchId: 'm-9' } });
});

test('una respuesta a un desafío abierto abre las respuestas de esa publicación', () => {
  // Migración 204: el aviso existe para que el club que publicó elija. Abrir
  // sólo la bandeja obligaba a buscar cuál de sus publicaciones tenía la
  // respuesta nueva.
  const destino = resolveNotificationTarget({
    type: 'club_open_challenge_response',
    data: { clubId: 'c1', openChallengeId: 'o1', responseId: 'r1', clubRespondedorId: 'c2' },
  });
  assert.equal(destino.screen, 'ClubChallenges');
  assert.deepEqual(destino.params, { clubId: 'c1', respuestasDe: 'o1' });
  assert.deepEqual(destino.resource, { kind: 'club', id: 'c1' });
  // Sin el club no hay a dónde ir.
  assert.equal(resolveNotificationTarget({ type: 'club_open_challenge_response', data: {} }), null);
  // Y la pantalla sabe abrir las respuestas con ese parámetro.
  const fs = require('node:fs');
  const path = require('node:path');
  const pantalla = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'ClubChallengesScreen.js'), 'utf8');
  assert.match(pantalla, /respuestasDe/);
  assert.match(pantalla, /abrirRespuestas\(\{ id: respuestasDeAviso \}\)/);
});

test('el aviso de reserva al recinto abre esa reserva en el panel', () => {
  // Mismo tipo que el del jugador (una app vieja cae en «Mis reservas»), y
  // `paraRecinto` dice que quien lo lee administra la cancha.
  for (const type of ['reserva_confirmada', 'reserva_cancelada']) {
    assert.deepEqual(
      resolveNotificationTarget({ type, data: { paraRecinto: true, reservaId: 'r1', complejoId: 'k1' } }),
      { screen: 'ReservaRecinto', params: { reservaId: 'r1', complejoId: 'k1' } },
      type,
    );
  }
});

// Auditoría profunda #91: la postulación a un partido de clubes se confirma en
// la nómina, no en «Gestionar partido», que es sólo del organizador. Los avisos
// ya guardados no traen ninguna marca en `data`: se reconocen por el título.
test('join_request de un partido de clubes abre la nómina, también en avisos antiguos', () => {
  const target = resolveNotificationTarget({
    type: 'join_request',
    title: 'Nueva postulación para el partido de clubes',
    data: { matchId: 'm1', playerId: 'u1' },
  });
  assert.deepEqual(target, {
    screen: 'ClubMatchRoster',
    params: { matchId: 'm1' },
    resource: { kind: 'match', id: 'm1' },
  });
});

test('el título que reconoce el resolver es el que escribe el servidor', () => {
  const sql = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../../supabase/migrations/45_inscripcion_por_club.sql'),
    'utf8'
  );
  assert.ok(sql.includes("'Nueva postulación para el partido de clubes'"));
});

// El push tocado desde fuera no trae título: lo ataja «Gestionar partido».
test('Gestionar partido manda a la nómina una postulación de clubes', () => {
  const src = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '../../screens/ManageMatchScreen.js'),
    'utf8'
  );
  assert.match(src, /navigation\.replace\('ClubMatchRoster', \{ matchId \}\)/);
  assert.match(src, /challenge_proposal_id/);
});

test('recinto_pagos: tesorería, ingresos y datos de pago van a pantallas distintas', () => {
  const ir = (data) => resolveNotificationTarget({ type: 'recinto_pagos', data });
  assert.equal(ir({ tesoreria: true }).screen, 'PagosRecintos');
  assert.deepEqual(ir({ complejoId: 'c1', ingresos: true }), { screen: 'IngresosRecinto', params: { complejoId: 'c1' } });
  assert.equal(ir({ complejoId: 'c1' }).screen, 'DatosPagoRecinto');
});
