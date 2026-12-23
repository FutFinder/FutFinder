/**
 * Hallazgos de cuenta y social (2026-12-20): onboarding sin red, «borrar
 * todas» con filtro, región de preferencia inválida y las guardas de
 * navegación que sólo se pueden vigilar leyendo el código.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { estadoDeOnboarding } = require('../routing.js');
const { aplicarAlcanceDeAvisos } = require('../consultaDeAvisos.js');
const { filtrosConPreferencia } = require('../filtrosIniciales.js');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '../..', ruta), 'utf8');

test('un error al leer el perfil no manda al onboarding', () => {
  assert.equal(estadoDeOnboarding({ error: { message: 'Failed to fetch' } }), true);
  assert.equal(estadoDeOnboarding({ error: { code: 'PGRST116' } }), false);
  assert.equal(estadoDeOnboarding({ data: { onboarding_completed: false } }), false);
  assert.equal(estadoDeOnboarding({ data: { onboarding_completed: true } }), true);
});

test('el alcance de «borrar» y «leer todo» sigue a la vista', () => {
  const llamadas = [];
  const q = {
    in: (...a) => { llamadas.push(['in', ...a]); return q; },
    or: (a) => { llamadas.push(['or', a]); return q; },
  };
  aplicarAlcanceDeAvisos(q, {});
  assert.equal(llamadas.length, 0);
  aplicarAlcanceDeAvisos(q, { tipos: ['a'], clubId: 'c1' });
  assert.deepEqual(llamadas[0], ['in', 'type', ['a']]);
  assert.match(llamadas[1][1], /c1/);
});

test('una preferencia de región inválida cae a la del perfil, sin comuna', () => {
  const perfil = { pref_region: 'Metropolitana', pref_comuna: 'Santiago', region: 'Valparaíso' };
  assert.deepEqual(filtrosConPreferencia({}, perfil, ['Valparaíso']), {
    region: 'Valparaíso',
    comuna: null,
  });
});

test('el Login tapado no cierra la sesión y baja del paso del código', () => {
  const src = leer('screens/LoginScreen.js');
  assert.match(src, /if \(!navigation\.isFocused\?\.\(\)\) return false;/);
  assert.match(src, /setPaso\(mfaPendiente \? 'codigo' : 'credenciales'\)/);
});

test('recuperar retoma el destino pendiente y la marca de salida no se queda', () => {
  assert.match(leer('screens/RecuperarContrasenaScreen.js'), /rutasTrasEntrar\(consumePendingDestination\(\)\)/);
  const ctx = leer('contexts/AuthContext.js');
  // Al soltarlo tras un «Cerrar sesión» se olvida también la copia de la pestaña.
  assert.match(ctx, /pendingRef\.current = null;\s*\n\s*olvidarDestinoPendiente\(\);\s*\n\s*}/);
  assert.match(ctx, /if \(!session\) olvidarSalidaVoluntaria\(\);/);
});

test('el chat se remonta por hilo y cancelar exige «pending»', () => {
  assert.match(leer('navigation/AppNavigator.js'), /key={props\.route\?\.params\?\.threadKey}/);
  assert.match(leer('services/friends.js'), /\.eq\('status', 'pending'\)/);
});
