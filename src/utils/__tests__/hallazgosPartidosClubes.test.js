const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { esIntentoDeVolver, hayMarcasSinGuardar, formularioCambiado } = require('../salidaDePantalla.js');
const { fraseCostoCambio } = require('../costoDeCambio.js');
const { noSePudoCargar } = require('../errorDeCarga.js');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '../..', ruta), 'utf8');

test('P20: sólo GO_BACK y POP son «volver»; un push a una pestaña no se intercepta', () => {
  assert.equal(esIntentoDeVolver({ type: 'GO_BACK' }), true);
  assert.equal(esIntentoDeVolver({ type: 'POP' }), true);
  for (const type of ['NAVIGATE', 'REPLACE', 'RESET', 'PUSH']) {
    assert.equal(esIntentoDeVolver({ type }), false, type);
  }
  assert.equal(esIntentoDeVolver(undefined), false);
  for (const pantalla of ['screens/PublishMatchScreen.js', 'screens/ClubChallengesScreen.js']) {
    assert.match(leer(pantalla), /if \(!esIntentoDeVolver\(e\?\.data\?\.action\)\) return false;/);
  }
});

test('P4: el conteo de partidos pide `count` en el primer select', () => {
  const src = leer('services/matches.js');
  assert.match(src, /consultaDePartidos\(\{ filtros, texto, estados \}, 'id', \{\s*count: 'exact',\s*head: true,/);
  assert.match(src, /from\('matches'\)\.select\(columnas, opciones\)/);
});

test('P6: un fallo al leer el partido se devuelve como error', () => {
  const src = leer('services/matches.js');
  assert.match(src, /if \(mErr\) \{[^}]*return \{ data: \[\], error: mErr \};/);
});

test('P1: el costo de cambiarse de partido se dice con sus puntos', () => {
  assert.equal(fraseCostoCambio(3, 'Trust Score'), 'Tu Trust Score baja 3 puntos.');
  assert.equal(fraseCostoCambio(-1, 'TrueScore'), 'Tu TrueScore baja 1 punto.');
  assert.equal(fraseCostoCambio(0, 'TrueScore'), 'No afecta tu TrueScore.');
});

test('P7 y P19: sólo hay algo que perder si difiere de lo guardado', () => {
  assert.equal(hayMarcasSinGuardar({ a: 'presente' }, { a: 'presente' }), false);
  assert.equal(hayMarcasSinGuardar({ a: 'ausente' }, { a: 'presente' }), true);
  assert.equal(hayMarcasSinGuardar({ a: 'presente' }, {}), true);
  const base = { cuota: '0', lugar: { d: '' } };
  assert.equal(formularioCambiado({ cuota: ' 0 ', lugar: { d: '' } }, base), false);
  assert.equal(formularioCambiado({ cuota: '0', lugar: { d: 'Calle 1' } }, base), true);
  assert.equal(formularioCambiado(base, null), false);
});

test('P16: «no existe» no es lo mismo que «no se pudo leer»', () => {
  assert.equal(noSePudoCargar(null, undefined), false);
  assert.equal(noSePudoCargar({ code: 'PGRST116' }), false);
  assert.equal(noSePudoCargar({ code: 'P0002' }), false);
  assert.equal(noSePudoCargar({ message: 'TypeError: Failed to fetch' }), true);
});

test('P15: volver al hilo usa pop para no apilar otro chat', () => {
  for (const p of ['ClubResult', 'ClubMatchChange', 'ClubProposal']) {
    assert.match(leer(`screens/${p}Screen.js`), /merge: true,(\s*\/\/[^\n]*\n)?\s*pop: true/, p);
  }
});
