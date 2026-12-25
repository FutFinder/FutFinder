/**
 * Lo que apareció al abrir la app el 2026-12-25: el aviso de cookies tapaba
 * los botones de Bienvenida, pegar el código en Ajustes llenaba una sola
 * casilla y Enter no enviaba el inicio de sesión.
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (f) => fs.readFileSync(path.resolve(__dirname, '../..', f), 'utf8');

test('el aviso de cookies ocupa su lugar y no flota sobre la pantalla', () => {
  assert.doesNotMatch(leer('components/AvisoCookies.js'), /position: 'absolute'/);
});

test('Ajustes reparte el código pegado en las seis casillas', () => {
  const src = leer('screens/SettingsScreen.js');
  assert.match(src, /repartirCodigo\(digits, idx, val, OTP_LENGTH\)/);
  assert.match(src, /maxLength=\{OTP_LENGTH\}/);
});

test('Enter en la contraseña inicia sesión', () => {
  assert.match(leer('screens/LoginScreen.js'), /onSubmitEditing=\{handleLogin\}/);
});
