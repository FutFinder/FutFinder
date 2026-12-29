/**
 * Recorrido del ciclo de un partido y Configuración (2026-12-29): cuota
 * desmedida, lo que ve quien canceló, repetir la contraseña y la sesión de una
 * cuenta que ya no existe.
 *
 * Se ejecuta con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', ...p), 'utf8');

test('la cuota por jugador tiene tope, y vacía es gratis', async () => {
  const { validarCuota, validateDraft, CUOTA_MAX } = await import('../../services/matchRules.js');
  assert.equal(validarCuota(''), null);
  assert.equal(validarCuota('3500'), null);
  assert.equal(validarCuota(CUOTA_MAX), null);
  assert.match(validarCuota('9999999'), /\$100\.000/);
  assert.match(validarCuota(-1), /negativa/);
  assert.match(validateDraft({ cuota: '9999999' }, 1).cuota, /máximo por jugador/);
});

test('a quien canceló su partido se le habla de tú', async () => {
  const { tituloDeCancelado } = await import('../../services/matchRules.js');
  assert.equal(tituloDeCancelado({}, { organizo: true }), 'Cancelaste este partido');
  assert.equal(tituloDeCancelado({}), 'El organizador canceló este partido');
});

test('repetir la contraseña actual se explica', async () => {
  const { describeAuthError } = await import('../../services/authPolicy.js');
  assert.match(describeAuthError({ code: 'same_password' }), /distinta/);
});

test('sólo «la cuenta no existe» cierra la sesión guardada', async () => {
  const { cuentaEliminada } = await import('../routing.js');
  assert.equal(cuentaEliminada({ code: 'user_not_found' }), true);
  assert.equal(cuentaEliminada(null), false);
  assert.equal(cuentaEliminada({ name: 'AuthRetryableFetchError', status: 503 }), false);
  assert.equal(cuentaEliminada({ code: 'session_not_found', status: 403 }), false);
});

// `String(['Detalle', ' · opcional'])` mete una coma: «DETALLE, · OPCIONAL».
test('los rótulos de sección no juntan sus partes con comas', () => {
  for (const dir of ['partidos', 'reservas']) {
    assert.ok(!leer('components', dir, 'ui.js').includes('String(children)'), dir);
  }
});
