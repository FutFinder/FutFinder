/**
 * Los desafíos siempre terminan en algo (migración 285): lo que dice la app.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../../services/clubChallengeRules.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');
const ctx = (estado, extra = {}) => ({
  challenge: { estado, club_retador_id: 'club-a', club_retado_id: 'club-b' },
  myClubId: 'club-b',
  soyAdmin: true,
  online: true,
  propuesta: null,
  sancion: { motivo: 'Cancelación tardía', fin_at: '2027-01-24T12:00:00.000Z' },
  ...extra,
});

test('la sanción frena acordar partidos, no el partido ya publicado', () => {
  for (const e of ['pendiente', 'negociacion', 'esperando_aprobacion']) {
    assert.equal(R.getChallengeCta(ctx(e)).kind, 'sancionado', e);
  }
  assert.equal(R.getChallengeCta(ctx('publicado')).kind, 'ver_partido');
  assert.equal(R.getChallengeCta(ctx('en_juego')).kind, 'ver_partido');
  assert.equal(R.getChallengeCta(ctx('esperando_resultado')).kind, 'proponer_resultado');
  assert.equal(
    R.getChallengeCta(ctx('esperando_resultado', { resultado: { estado: 'propuesto', club_proponente_id: 'club-a' } })).kind,
    'confirmar_resultado'
  );
  assert.equal(R.getChallengeCta(ctx('resultado_en_disputa')).kind, 'en_disputa');
});

test('quien envió la propuesta puede abrirla para retirarla', () => {
  const cta = R.getChallengeCta(ctx('esperando_aprobacion', {
    sancion: null, propuesta: { club_proponente_id: 'club-b' },
  }));
  assert.equal(cta.kind, 'esperar_aprobacion');
  assert.ok(!cta.disabled);
  const hilo = leer('src/screens/ChatThreadScreen.js');
  assert.equal(hilo.match(/'esperar_aprobacion'/g).length, 2);
  assert.match(leer('src/screens/ClubProposalScreen.js'), /onPress=\{handleRetirar\}/);
});

test('la nómina del club explica los rechazos igual que un partido suelto', () => {
  assert.match(leer('src/services/clubRoster.js'), /translateJoinError\(error\.message\) \|\| error\.message/);
});

test('el hilo tiene frase propia para cada cierre nuevo', () => {
  const s = leer('src/components/clubes/ChallengeEventBubble.js');
  for (const t of ['propuesta_retirada', 'aviso_de_cierre', 'sin_resultado']) assert.ok(s.includes(`case '${t}':`), t);
  assert.match(s, /propuesta_vencida/);
});

test('cambiar una publicación con respuestas se confirma antes', () => {
  const s = leer('src/screens/ClubChallengesScreen.js');
  assert.match(s, /pub\?\.respuestasCount > 0[\s\S]{0,900}guardarDraft,/);
});
