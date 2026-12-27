const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Con otro partido a la misma hora, unirse directo lo rechaza el servidor
// (CHOQUE_HORARIO): el turno de la lista tiene que ofrecer el cambio.
const pantalla = fs.readFileSync(path.join(__dirname, '..', 'MatchDetailScreen.js'), 'utf8');

test('«Tomar mi cupo» ofrece cambiarse cuando hay otro partido a esa hora', () => {
  const caso = pantalla.slice(pantalla.indexOf("case 'tomar_cupo':"), pantalla.indexOf("case 'en_espera':"));
  assert.match(caso, /if \(conflict\) \{\s*pedirCambio\(\);/);
});

test('si el cambio no se puede, el botón queda apagado y dice por qué', () => {
  const desde = pantalla.indexOf("cta?.kind === 'tomar_cupo' ? (");
  const bloque = pantalla.slice(desde, pantalla.indexOf('Salir de la lista de espera', desde));
  assert.match(bloque, /disabled=\{cta\.disabled \|\| busy \|\| !!sinCambio\}/);
  assert.match(bloque, /\{sinCambio \? <Note>\{sinCambio\}<\/Note> : null\}/);
});
