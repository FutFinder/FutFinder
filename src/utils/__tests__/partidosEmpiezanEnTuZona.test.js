/**
 * La región y comuna de Ajustes sirven para algo: Partidos parte ahí.
 *
 * Encontrado en la revisión como jugador (2026-11-30): «Región y comuna» de
 * Ajustes se guardaba en `pref_region`/`pref_comuna`, pero ninguna pantalla
 * lo leía. Partidos partía siempre en «Cualquier región».
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { filtrosConPreferencia } = require('../filtrosIniciales.js');

const VACIOS = { region: null, comuna: null, fecha: 'todos' };
const RM = 'Región Metropolitana de Santiago';
const VALIDAS = [RM, 'Región de Valparaíso'];

test('con la zona elegida en Ajustes, Partidos parte en ella', () => {
  const f = filtrosConPreferencia(VACIOS, { pref_region: RM, pref_comuna: 'Ñuñoa' }, VALIDAS);
  assert.deepEqual(f, { region: RM, comuna: 'Ñuñoa', fecha: 'todos' });
});

test('sin preferencia usa la región del perfil, pero no su comuna', () => {
  // La comuna donde vive dejaría fuera los partidos de la comuna de al lado.
  const f = filtrosConPreferencia(VACIOS, { region: RM, comuna: 'Maipú' }, VALIDAS);
  assert.deepEqual(f, { region: RM, comuna: null, fecha: 'todos' });
});

test('no pisa una región ya elegida, ni usa una que no está en la lista', () => {
  const elegida = { ...VACIOS, region: 'Región de Valparaíso' };
  assert.equal(filtrosConPreferencia(elegida, { pref_region: RM }, VALIDAS), elegida);
  assert.equal(filtrosConPreferencia(VACIOS, { pref_region: 'Metropolitana' }, VALIDAS), VACIOS);
  assert.equal(filtrosConPreferencia(VACIOS, null, VALIDAS), VACIOS);
});

test('Partidos la aplica al abrir', () => {
  const pantalla = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'PartidosScreen.js'), 'utf8');
  assert.match(pantalla, /filtrosTrasReleerPreferencia\(f, perfil, anterior, NOMBRES_DE_REGION\)/);
  assert.match(pantalla, /setFilters\(\(f\) => siguiente\(f\)\.filtros\)/);
});
