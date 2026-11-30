/**
 * «Rivales cercanos» sólo nombra a los que de verdad están cerca.
 *
 * Encontrado en la revisión como jugador (2026-11-30): SixSiete (Arica)
 * mostraba como «Rivales cercanos» a Los Xupa Rrazo, en Maipú, a 1.673 km.
 * La lista se ordenaba por cercanía, pero no tenía tope: el título prometía
 * algo que la tarjeta desmentía.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { seccionDeRivales, RADIO_RIVALES_KM } = require('../clubsHomeSources.js');

const r = (id, km) => ({ id, distanciaKm: km });

test('con rivales dentro del radio, sólo ésos, bajo «Rivales cercanos»', () => {
  const s = seccionDeRivales([r('a', 3), r('b', 40), r('c', 1673), r('d', null)]);
  assert.equal(s.titulo, 'Rivales cercanos');
  assert.deepEqual(s.rivales.map((x) => x.id), ['a', 'b']);
});

test('sin ninguno cerca, se muestran todos sin llamarlos cercanos', () => {
  const s = seccionDeRivales([r('c', 1673), r('d', null)]);
  assert.equal(s.titulo, 'Otros clubes para desafiar');
  assert.deepEqual(s.rivales.map((x) => x.id), ['c', 'd']);
});

test('sin rivales, la lista viene vacía con el título de siempre', () => {
  assert.deepEqual(seccionDeRivales([]), { titulo: 'Rivales cercanos', rivales: [] });
  assert.deepEqual(seccionDeRivales(null), { titulo: 'Rivales cercanos', rivales: [] });
});

test('el radio es el de una ciudad grande, y la ficha del club lo usa', () => {
  assert.equal(RADIO_RIVALES_KM, 60);
  const pantalla = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'ClubDetailScreen.js'), 'utf8');
  assert.match(pantalla, /seccionDeRivales\(rivals\)/);
  assert.ok(!pantalla.includes('titulo="Rivales cercanos"'), 'el título tiene que salir de seccionDeRivales');
});
