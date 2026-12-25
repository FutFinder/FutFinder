/**
 * Las 17 bajas del jugador casual (2026-12-25):
 * textos que se contradecían entre pantallas y horas pasadas que se podían elegir.
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (f) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');
const { horaYaPaso } = require('../../services/matchRules.js');
const { etiquetaPosiciones } = require('../../utils/playerMeta.js');
const { playerLine } = require('../../utils/chatMeta.js');
const { fijarNombrePuntaje } = require('../../utils/trueScore.js');

test('47: a las 22:00, hoy a las 19:00 ya pasó y mañana no', () => {
  const hoy = new Date(2026, 11, 25);
  const manana = new Date(2026, 11, 26);
  const ahora = new Date(2026, 11, 25, 22, 0).getTime();
  assert.equal(horaYaPaso(hoy, '19:00', ahora), true);
  assert.equal(horaYaPaso(hoy, '22:00', ahora), true);
  assert.equal(horaYaPaso(hoy, '22:30', ahora), false);
  assert.equal(horaYaPaso(manana, '19:00', ahora), false);
  assert.equal(horaYaPaso(hoy, null, ahora), false);
  assert.equal(horaYaPaso(null, '19:00', ahora), false);
});

test('47: los accesos rápidos de hora se apagan y cambiar el día revisa la hora', () => {
  const src = leer('screens/PublishMatchScreen.js');
  assert.match(src, /disabled=\{horaYaPaso\(draft\.fecha, h\)\}/);
  assert.doesNotMatch(src, /set\(\{ fecha: (startOfDay|addDays|nextWeekday|v )/);
});

test('32: pedir un cupo se llama igual en todas partes', () => {
  for (const f of ['components/home/MatchCard.js', 'components/partidos/PartidoCard.js',
    'components/MatchPreviewSheet.js', 'screens/MatchDetailScreen.js', 'services/matchRules.js']) {
    assert.match(leer(f), /'Solicitar cupo'/, f);
    assert.doesNotMatch(leer(f), /'Solicitar( unirme| entrada)?'/, f);
  }
});

test('33: la vista previa escribe las posiciones en español', () => {
  assert.equal(etiquetaPosiciones(['medio', 'delantero']), 'Mediocampista · Delantero');
  assert.equal(etiquetaPosiciones(['sin_definir']), '');
  assert.equal(etiquetaPosiciones(null), '');
  assert.match(leer('components/MatchPreviewSheet.js'), /etiquetaPosiciones\(a\.posicion_preferida\)/);
});

test('70: el chat nombra el puntaje como el resto de la app', () => {
  fijarNombrePuntaje(true);
  try {
    assert.match(playerLine({ trust_score: 92, asistencias_confirmadas: 4 }), / · TrueScore 92$/);
  } finally {
    fijarNombrePuntaje(false);
  }
  assert.doesNotMatch(leer('data/legal.js'), /Trust Score|Balance/);
});

test('textos que no vuelven', () => {
  const fuera = [
    ['screens/VerificationScreen.js', /Intente de nuevo/],
    ['screens/ClubChallengesScreen.js', /Contales/],
    ['screens/RateMatchScreen.js', /evaluación\s*\{/],
    ['services/supportTickets.js', /no-show/],
    ['components/player/ReportPlayerSheet.js', /anónimo para quien/],
    ['screens/MatchDetailScreen.js', /Escribir al organizador"/],
    ['screens/SettingsScreen.js', /'[^'\n]*(Cambiar|nuevo|un) email|un link/],
  ];
  for (const [f, re] of fuera) assert.doesNotMatch(leer(f), re, f);
  assert.match(leer('screens/PartidoPublicoView.js'), /hour12: false/);
});
