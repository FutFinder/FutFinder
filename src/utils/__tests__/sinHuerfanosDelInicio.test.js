/**
 * Lo que quedó sin uso al quitar la tarjeta de TrueScore del Inicio
 * (2026-11-30, commit 8c4c875) y el estado «Ubicación desactivada» de
 * Partidos se borró, no se dejó tirado.
 *
 *   - `lineaDeReputacion` (playerMeta): la línea de esa tarjeta.
 *   - `etiquetaTier` (trueScore): la etiqueta «CONFIABLE»/«SÓLIDO» de esa
 *     tarjeta; los niveles del servidor siguen en `nivelTrueScore`.
 *   - `NoLocationState` (StateViews): ya no se dibuja en ninguna parte.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('no quedan las funciones de la tarjeta de TrueScore del Inicio', () => {
  assert.doesNotMatch(leer('utils/playerMeta.js'), /export function lineaDeReputacion/);
  assert.doesNotMatch(leer('utils/trueScore.js'), /export function etiquetaTier/);
  assert.match(leer('utils/trueScore.js'), /export function nivelTrueScore/, 'los niveles del servidor se siguen usando');
});

test('no queda el estado «Ubicación desactivada» que ya no se dibuja', () => {
  const vistas = leer('components/partidos/StateViews.js');
  assert.doesNotMatch(vistas, /NoLocationState/);
  assert.doesNotMatch(vistas, /MapPinOff/);
});
