const test = require('node:test');
const assert = require('node:assert/strict');

const P = require('../pasosDeGuardado.js');

/**
 * «Guardar cambios» del club se quedó cargando más de un minuto en un
 * iPhone (2026-12-08) sin mandar nada al servidor. La pantalla esperaba
 * cada paso sin tiempo límite y sin try/catch: un paso que lanza o que
 * nunca responde dejaba el botón girando para siempre.
 */

const nunca = () => new Promise(() => {});

test('un paso que lanza no deja el guardado colgado: vuelve el error con el paso', async () => {
  const r = await P.correrPasos([
    { nombre: 'subir el banner', fn: async () => { throw new Error('Load failed'); } },
  ]);
  assert.equal(r.paso, 'subir el banner');
  assert.match(r.error.message, /Load failed/);
});

test('un paso que nunca responde se corta en el tiempo límite', async () => {
  const inicio = Date.now();
  const r = await P.correrPasos([{ nombre: 'subir el logo', fn: nunca }], { limiteMs: 50 });
  assert.ok(Date.now() - inicio < 1000);
  assert.equal(r.paso, 'subir el logo');
  assert.equal(r.error.tiempoAgotado, true);
});

test('un paso que devuelve { error } corta ahí y no corre los siguientes', async () => {
  let corrio = false;
  const r = await P.correrPasos([
    { nombre: 'subir el logo', fn: async () => ({ error: { message: 'Payload too large' } }) },
    { nombre: 'guardar los datos', fn: async () => { corrio = true; return {}; } },
  ]);
  assert.equal(r.paso, 'subir el logo');
  assert.equal(corrio, false);
});

test('si todo sale bien devuelve lo del último paso', async () => {
  const r = await P.correrPasos([
    { nombre: 'subir el logo', fn: async () => ({}) },
    { nombre: 'guardar los datos', fn: async () => ({ temaOmitido: true }) },
  ]);
  assert.equal(r.error, null);
  assert.equal(r.resultado.temaOmitido, true);
});

test('el mensaje para la persona nombra el paso y no muestra jerga', () => {
  assert.equal(
    P.mensajeDePaso('subir el banner', { tiempoAgotado: true }),
    'No se pudo subir el banner: no respondió a tiempo. Revisa tu conexión e inténtalo de nuevo.'
  );
  assert.equal(
    P.mensajeDePaso('subir el logo', { message: 'The object exceeded the maximum allowed size' }),
    'No se pudo subir el logo: The object exceeded the maximum allowed size'
  );
});

test('Editar club guarda con correrPasos y no espera las subidas sueltas', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const fuente = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'EditClubScreen.js'), 'utf8');
  assert.match(fuente, /await correrPasos\(pasos\)/);
  assert.doesNotMatch(fuente, /await uploadClub(Logo|Banner)\(/, 'una subida suelta vuelve a poder colgar el guardado');
});

test('TEMPORAL: si el error trae diagnóstico, el mensaje lo muestra', () => {
  assert.equal(
    P.mensajeDePaso('subir el logo', { message: 'Load failed', diagnostico: 'etapa enviar' }),
    'No se pudo subir el logo: Load failed (diagnóstico: etapa enviar)'
  );
});
