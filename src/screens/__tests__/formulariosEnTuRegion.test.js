/**
 * «Crear club» y «Publicar partido» abrían siempre en la Región Metropolitana,
 * aunque la persona hubiera elegido otra al registrarse (2026-12-29).
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RM = 'Región Metropolitana de Santiago';
const COQUIMBO = 'Región de Coquimbo';
const BIOBIO = 'Región del Biobío';
const VALIDAS = [RM, COQUIMBO, BIOBIO];
const leer = (n) => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');

test('la región del formulario es la de la persona', async () => {
  const { regionParaFormulario, TODAS_LAS_REGIONES } = await import('../../utils/filtrosIniciales.js');
  assert.equal(regionParaFormulario({ region: COQUIMBO }, VALIDAS, RM), COQUIMBO);
  assert.equal(regionParaFormulario({ region: COQUIMBO, pref_region: BIOBIO }, VALIDAS, RM), BIOBIO);
  assert.equal(regionParaFormulario({ region: COQUIMBO, pref_region: TODAS_LAS_REGIONES }, VALIDAS, RM), COQUIMBO);
  assert.equal(regionParaFormulario({ region: 'IV' }, VALIDAS, RM), RM);
  assert.equal(regionParaFormulario(null, VALIDAS, RM), RM);
});

test('las dos pantallas la usan sin contarla como cambio ni pisar lo escrito', () => {
  const club = leer('CreateClubScreen.js');
  assert.match(club, /setRegionInicial\(regionParaFormulario\(/);
  assert.match(club, /region !== regionInicial \|\|/);
  assert.match(club, /setRegion\(region\);\s+setComuna\(c\);/);
  const partido = leer('PublishMatchScreen.js');
  assert.match(partido, /setDraft\(initialDraft\(regionPropiaRef\.current\)\)/);
  assert.match(partido, /!d\.comuna && !d\.direccion \? \{ \.\.\.d, region: propia \}/);
});

test('el Inicio vacío no afirma que nadie ha publicado', () => {
  const tarjeta = leer('../components/home/EmptyMatchesCard.js');
  assert.match(tarjeta, /: 'No hay partidos con cupo por ahora'/);
  assert.doesNotMatch(tarjeta, /'Todavía no hay partidos|Publica el primero/);
});
