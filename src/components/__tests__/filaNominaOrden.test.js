const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * En los contadores de la nómina (goles, asistencias, tarjetas) el «−» va a
 * la izquierda y el «+» a la derecha: al revés confundía (Vicente,
 * 2026-12-08). Es el mismo orden que el marcador del partido externo.
 */
test('en la nómina el botón de restar va antes que el de sumar', () => {
  const fuente = fs.readFileSync(path.join(__dirname, '..', 'club', 'FilaNomina.js'), 'utf8');
  const restar = fuente.indexOf('onAjustar(campo, -1)');
  const sumar = fuente.indexOf('onAjustar(campo, 1)');
  assert.ok(restar > 0 && sumar > 0, 'no se encontraron los dos botones');
  assert.ok(restar < sumar, 'el «+» quedó a la izquierda del «−»');
});
