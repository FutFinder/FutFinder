/**
 * Al revisar solicitudes, quien organiza leía «Sin partidos jugados todavía»
 * de todo el mundo: la tarjeta usaba `partidos_jugados`, que nada incrementa.
 * Y el perfil decía «0 verificados» junto a una tasa del 100 %, porque el
 * contador no suma los partidos entre clubes (2026-12-29).
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { asistenciasVerificadas } = require('../playerMeta.js');

const leer = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('vale la mayor entre el contador y las filas', () => {
  assert.equal(asistenciasVerificadas(0, 2), 2, 'partidos entre clubes: el contador no sube');
  assert.equal(asistenciasVerificadas(5, 3), 5, 'partidos borrados: se pierden las filas');
  assert.equal(asistenciasVerificadas(null, undefined), 0);
});

test('la tarjeta de solicitud y el perfil no usan el contador que nada incrementa', () => {
  assert.doesNotMatch(leer('screens/ManageMatchScreen.js'), /partidos_jugados/);
  assert.match(leer('screens/ManageMatchScreen.js'), /r\.asistencias_confirmadas > 0/);
  assert.doesNotMatch(leer('services/matches.js'), /partidos_jugados/);
  assert.equal(leer('services/profile.js').match(/: asistenciasVerificadas\(profile\.asistencias_confirmadas, confirmados\)/g)?.length, 2);
});

test('el tope por pedir el mismo cupo se explica en vez de un error genérico', () => {
  assert.match(leer('services/matches.js'), /includes\('Ya lo intentaste varias veces'\)\) return msg;/);
});
