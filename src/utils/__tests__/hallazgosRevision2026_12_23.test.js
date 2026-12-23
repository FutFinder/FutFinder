// Revisión de fallos del 2026-12-23: lo que se puede fijar sin abrir la app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { textoDeFalloDeCarga } = require('../errorDeCarga.js');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '../..', ruta), 'utf8');

test('sin red no se muestra «TypeError: Failed to fetch»', () => {
  assert.equal(textoDeFalloDeCarga({ message: 'TypeError: Failed to fetch' }), 'Revisa tu conexión e intenta de nuevo.');
  assert.equal(textoDeFalloDeCarga({ message: 'TypeError: Load failed' }, 'Otro'), 'Otro');
  assert.equal(textoDeFalloDeCarga(null), 'Revisa tu conexión e intenta de nuevo.');
  // Lo que escribió la propia base en español sí se muestra.
  assert.equal(textoDeFalloDeCarga({ code: 'P0001', message: 'Ya no puedes editar esto' }), 'Ya no puedes editar esto');
});

test('el chat del partido busca mi fila por `user_id`, que es como la entrega getMatchAttendees', () => {
  const hilo = leer('screens/ChatThreadScreen.js');
  assert.match(hilo, /filas\.find\(\(a\) => a\.user_id === myId\)/);
  assert.doesNotMatch(hilo, /filas\.find\(\(a\) => a\.id_jugador === myId\)/);
  const servicio = leer('services/matches.js');
  assert.match(servicio, /user_id: a\.id_jugador,/);
});

test('las fechas de desafíos, propuestas y cambios usan el validador que rechaza 31/02', () => {
  for (const f of ['ClubProposalScreen', 'ClubMatchChangeScreen', 'ClubChallengeScreen']) {
    const src = leer(`screens/${f}.js`);
    assert.match(src, /const parseDateTime = parseFechaHora;/, f);
    assert.doesNotMatch(src, /function parseDateTime/, f);
  }
});

test('aceptar o rechazar una solicitud ya resuelta no llega en inglés', () => {
  const amigos = leer('services/friends.js');
  const veces = amigos.match(/error\?\.code === 'PGRST116'[\s\S]{0,200}?ya_respondida/g) || [];
  assert.equal(veces.length, 2);
});
