/**
 * Publicar un partido en menos pasos y sin decidir dos veces lo mismo.
 *
 * Revisión como jugador (2026-11-30, prioridad media):
 *   - El paso 1 pedía el total de jugadores (14) y la modalidad venía recién
 *     en el paso 2: elegir Fútbol 5 ahí dejaba un partido de 14 y una
 *     sugerencia para arreglarlo. La modalidad va ahora primero y fija el
 *     total típico, salvo que ya se haya puesto un número propio.
 *   - El título era obligatorio. Ahora es opcional: sin título se arma uno
 *     con la modalidad y la comuna («Fútbol 7 en Ñuñoa»).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { totalAlElegirModalidad, tituloDelPartido, validateDraft } = require('../matchRules.js');

test('elegir modalidad pone el total típico, salvo un número propio', () => {
  assert.equal(totalAlElegirModalidad('futbol5', 14), 10);
  assert.equal(totalAlElegirModalidad('futbol11', 14), 22);
  assert.equal(totalAlElegirModalidad('futbol7', 10), 14);
  assert.equal(totalAlElegirModalidad('futbol5', 12), 12, '12 lo puso alguien a propósito');
  assert.equal(totalAlElegirModalidad('otra', 14), 14);
});

test('sin título se arma uno con la modalidad y la comuna', () => {
  assert.equal(tituloDelPartido({ titulo: '  Pichanga del jueves ', modalidad: 'futbol7', comuna: 'Ñuñoa' }), 'Pichanga del jueves');
  assert.equal(tituloDelPartido({ titulo: '', modalidad: 'futbol7', comuna: 'Ñuñoa' }), 'Fútbol 7 en Ñuñoa');
  assert.equal(tituloDelPartido({ titulo: ' ', modalidad: 'futbol5', comuna: '' }), 'Fútbol 5');
});

test('el título ya no es obligatorio', () => {
  const e = validateDraft({ titulo: '', modalidad: 'futbol7', cancha: 'X', region: 'R', comuna: 'C' }, 2);
  assert.equal(e.titulo, undefined);
});

test('la pantalla pone la modalidad en el paso 1 y publica con el título armado', () => {
  const p = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'PublishMatchScreen.js'), 'utf8');
  const paso1 = p.slice(p.indexOf('=============== PASO 1'), p.indexOf('=============== PASO 2'));
  const paso2 = p.slice(p.indexOf('=============== PASO 2'), p.indexOf('=============== PASO 3'));
  assert.ok(paso1.includes('<Field label="Modalidad"'), 'la modalidad no está en el paso 1');
  assert.ok(!paso2.includes('<Field label="Modalidad"'), 'la modalidad sigue también en el paso 2');
  assert.match(p, /totalAlElegirModalidad\(/);
  assert.match(p, /titulo: tituloDelPartido\(draft\)/);
});
