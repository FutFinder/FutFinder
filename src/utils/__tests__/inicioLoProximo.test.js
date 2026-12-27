/**
 * El Inicio abre con lo que el jugador tiene que hacer pronto.
 *
 * Revisión como jugador (2026-11-30, prioridad media):
 *   - No había «tu próximo partido» ni «tu próxima reserva» en el Inicio,
 *     que es lo primero que alguien busca al abrir la app. `HomeScreen` ya
 *     pedía el próximo partido (`getMisInscripcionesYProximo`) y lo botaba.
 *   - «Tu TrueScore» ocupaba media pantalla repitiendo lo de la etiqueta de
 *     arriba, de Perfil y del historial.
 *   - «Acceso rápido» repetía las pestañas (Buscar partido = Partidos,
 *     Explorar clubes = Clubes).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { loProximo } = require('../loProximo.js');

const partido = { id: 'm1', titulo: 'Pichanga', hora: '2026-12-05T23:00:00Z', cancha_nombre: 'Cancha 2', comuna: 'Ñuñoa' };
const reserva = { id: 'r1', inicio: '2026-12-03T23:00:00Z', complejoNombre: 'Complejo X', canchaNombre: 'Cancha 1' };

test('elige lo que pasa primero, partido o reserva', () => {
  const r = loProximo({ partido, reserva });
  assert.equal(r.tipo, 'reserva');
  assert.equal(r.titulo, 'Complejo X');
  assert.equal(r.lugar, 'Cancha 1');
  assert.deepEqual(r.destino, { screen: 'MisReservas', params: {} });
  assert.match(r.cuando, /^[a-záéíóú]{3} \d{1,2} [a-z]{3} · \d{2}:\d{2}$/);

  const p = loProximo({ partido, reserva: { ...reserva, inicio: '2026-12-09T23:00:00Z' } });
  assert.equal(p.tipo, 'partido');
  assert.equal(p.titulo, 'Pichanga');
  assert.equal(p.lugar, 'Cancha 2 · Ñuñoa');
  assert.deepEqual(p.destino, { screen: 'MatchDetail', params: { matchId: 'm1' } });
});

test('con uno solo, ése; sin nada, null', () => {
  assert.equal(loProximo({ partido }).tipo, 'partido');
  assert.equal(loProximo({ reserva }).tipo, 'reserva');
  assert.equal(loProximo({}), null);
  assert.equal(loProximo({ partido: { id: 'x' } }), null, 'sin hora no se puede ordenar ni mostrar');
});

test('el Inicio muestra «Lo próximo», sin la tarjeta de TrueScore y con accesos que no repiten pestañas', () => {
  const inicio = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'HomeScreen.js'), 'utf8');
  assert.match(inicio, /<SectionHeader title="Lo próximo"/);
  assert.ok(!inicio.includes('<TrustScoreCard'), 'la tarjeta de TrueScore sigue en el Inicio');
  for (const repetido of ["label: 'Buscar partido'", "label: 'Explorar clubes'"]) {
    assert.ok(!inicio.includes(repetido), `«Acceso rápido» repite una pestaña: ${repetido}`);
  }
  // «Desafiar a un club» sólo con club; sin club dice «Únete a un club» (2026-12-01).
  for (const nuevo of ["label: 'Reservar cancha'", "label: 'Publicar partido'", "'Desafiar a un club'"]) {
    assert.ok(inicio.includes(nuevo), `falta el acceso ${nuevo}`);
  }
});

test('el partido que ya empezó dice que se está jugando', () => {
  const r = loProximo({ partido }, new Date('2026-12-05T23:20:00Z'));
  assert.equal(r.cuando, 'Se está jugando ahora');
  assert.notEqual(loProximo({ partido }, new Date('2026-12-05T22:00:00Z')).cuando, 'Se está jugando ahora');
});
