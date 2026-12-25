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

test('el destino de un enlace compartido sobrevive a una recarga en medio del alta (web)', () => {
  const memoria = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (memoria.has(k) ? memoria.get(k) : null),
    setItem: (k, v) => memoria.set(k, String(v)),
    removeItem: (k) => memoria.delete(k),
  };
  try {
    const { guardarDestinoPendiente, leerDestinoPendiente, olvidarDestinoPendiente } = require('../destinoPendiente.js');
    guardarDestinoPendiente({ name: 'MatchDetail', params: { matchId: 'abc' } });
    assert.deepEqual(leerDestinoPendiente(), { name: 'MatchDetail', params: { matchId: 'abc' } });
    olvidarDestinoPendiente();
    assert.equal(leerDestinoPendiente(), null);
    guardarDestinoPendiente(null);
    assert.equal(leerDestinoPendiente(), null);
  } finally {
    delete globalThis.sessionStorage;
  }
  const ctx = leer('contexts/AuthContext.js');
  assert.match(ctx, /useRef\(leerDestinoPendiente\(\)\)/);
});

test('Partidos sin resultados no afirma que nadie publicó si soltar un filtro trae partidos', () => {
  const src = leer('screens/PartidosScreen.js');
  assert.match(src, /\(activeCount > 0 \|\| hasQuery\) && \(matches\.length > 0 \|\| suggestions\.length > 0\)/);
  assert.match(src, /disponibilidad: 'todos' }/);
});

test('crear cuenta con un correo que ya tenía cuenta no queda en «Reintentar» para siempre', () => {
  const src = leer('screens/VerificationScreen.js');
  // Desde la 238 lo dice `registrar_fecha_nacimiento`, no el 42501 del trigger.
  assert.match(src, /resultado\.cuentaPrevia \|\| \['ya_registrada', 'no_calza'\]\.includes\(resultado\.error\?\.code\)/);
});
