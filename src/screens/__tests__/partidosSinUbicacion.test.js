/**
 * Sin ubicación, Partidos no culpa a la ubicación.
 *
 * Encontrado en la revisión como jugador (2026-11-30): con el GPS apagado y
 * ningún partido publicado, la pantalla decía «Ubicación desactivada» y
 * pedía activarla. Pero la lista NO depende de la ubicación (G01: trae todos
 * los partidos según los filtros); sólo la distancia la necesita. El jugador
 * creía que encendiendo el GPS iban a aparecer partidos que no existen.
 *
 * Y en las listas de regiones, la Metropolitana —donde está casi todo—
 * quedaba a media lista por el orden alfabético.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'PartidosScreen.js'), 'utf8');

test('sin partidos, el vacío es «no hay partidos», no «activa la ubicación»', () => {
  assert.ok(!/locationDenied && !filters\.region && matches\.length === 0 \?/.test(fuente),
    'el vacío sigue dependiendo de la ubicación');
  assert.ok(!fuente.includes('<NoLocationState'), 'NoLocationState todavía se dibuja');
});

test('la pista de la ubicación sigue, como línea aparte y no como pantalla', () => {
  assert.match(fuente, /Sin ubicación no calculamos la distancia/);
});

test('la Región Metropolitana va primera en las listas de regiones', () => {
  const { REGIONES } = require('../../data/regiones-chile.js');
  assert.equal(REGIONES[0].nombre, 'Región Metropolitana de Santiago');
  const resto = REGIONES.slice(1).map((r) => r.nombre);
  assert.deepEqual(resto, [...resto].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })),
    'el resto sigue en orden alfabético');
});
