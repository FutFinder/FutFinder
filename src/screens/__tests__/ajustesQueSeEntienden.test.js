/**
 * Ajustes no esconde por qué falta algo, ni para qué sirve lo que se guarda.
 *
 * Encontrado en la revisión como jugador (2026-11-30):
 *   - En Notificaciones no hay interruptor de Reservas, y no se decía por qué.
 *     Es a propósito (`PUSH_SIEMPRE`): esos avisos tienen plazo y plata de
 *     por medio. Ahora se dice en la pantalla.
 *   - «Región y comuna» decía «No definida» aunque hubiera región, y no decía
 *     para qué sirve (ahora Partidos parte ahí).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'SettingsScreen.js'), 'utf8');

test('se explica que los avisos de reservas y pagos siempre llegan', () => {
  assert.match(fuente, /Los avisos de reservas y pagos siempre llegan/);
});

test('la región sola cuenta como definida, y se dice para qué sirve', () => {
  assert.match(fuente, /const regionDefinida = Boolean\(profile\?\.pref_region \|\| profile\?\.region \|\| profile\?\.pref_comuna \|\| profile\?\.comuna\)/);
  assert.match(fuente, /Elige dónde buscar partidos/);
});
