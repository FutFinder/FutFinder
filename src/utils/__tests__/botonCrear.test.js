/**
 * El botón «+» del centro ofrece las tres cosas que se crean en la app.
 *
 * Revisión como jugador (2026-11-30, prioridad media): el «+» llevaba
 * directo a «Publicar partido abierto». Reservar una cancha y desafiar a un
 * club —las otras dos cosas que se arman— quedaban escondidas en sus
 * pestañas.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { opcionesDelBotonCrear } = require('../botonCrear.js');

test('tres opciones: publicar, reservar, desafiar', () => {
  const ops = opcionesDelBotonCrear(null);
  assert.deepEqual(ops.map((o) => o.titulo), ['Publicar partido', 'Reservar cancha', 'Desafiar a un club']);
  assert.deepEqual(ops[0].destino, { screen: 'CreateMatch', params: {} });
  assert.deepEqual(ops[1].destino, { screen: 'Main', params: { screen: 'ReservasTab' } });
  assert.deepEqual(ops[2].destino, { screen: 'ExploreClubs', params: {} });
});

test('si administras el club activo, desafiar ya parte con tu club como retador', () => {
  const ops = opcionesDelBotonCrear({ id: 'c1', nombre: 'SixSiete', role: 'admin' });
  assert.deepEqual(ops[2].destino, { screen: 'ExploreClubs', params: { modoRival: true, retadorClubId: 'c1' } });
  assert.match(ops[2].detalle, /SixSiete/);
  // Sin ser admin no se puede desafiar en nombre del club.
  assert.deepEqual(opcionesDelBotonCrear({ id: 'c1', nombre: 'X', role: 'member' })[2].destino.params, {});
});

test('la barra abre la hoja en vez de ir directo a publicar', () => {
  const barra = fs.readFileSync(path.join(__dirname, '..', '..', 'navigation', 'MainTabs.js'), 'utf8');
  assert.ok(!/onPress=\{\(\) => navigation\.getParent\(\)\?\.navigate\('CreateMatch'\)\}/.test(barra),
    'el «+» sigue yendo directo a publicar');
  assert.match(barra, /opcionesDelBotonCrear\(/);
  assert.match(barra, /<Sheet/);
});
