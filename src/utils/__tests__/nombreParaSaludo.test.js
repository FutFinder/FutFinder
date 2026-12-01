/**
 * El Inicio saluda con el nombre de pila, y el nombre es privado.
 *
 * Revisión como jugador nuevo (2026-12-01): «Crear cuenta» pedía «Nombre y
 * apellido» y lo descartaba —sólo servía para inventar el @usuario—, así que
 * el Inicio decía «¡Hola, diego_soto!». Decisión de Vicente: el nombre lo ve
 * SÓLO su dueño.
 *
 * Dónde se guarda: en los metadatos de la cuenta (`user_metadata.nombre`), al
 * lado del `username` que el registro ya mandaba. No en `profiles`: ahí,
 * hasta aplicar la 149, cualquier cuenta con sesión lee todas las columnas.
 * Los metadatos sólo los lee su dueño y se borran con la cuenta.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { nombreParaSaludo, limpiarNombre } = require('../saludo.js');
const { performSignUp } = require('../../services/authPolicy.js');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('saluda con el primer nombre, en mayúscula inicial', () => {
  assert.equal(nombreParaSaludo({ user_metadata: { nombre: 'Diego Soto' } }, 'diego_soto'), 'Diego');
  assert.equal(nombreParaSaludo({ user_metadata: { nombre: '  maría josé  pérez' } }, 'mj'), 'María');
  assert.equal(nombreParaSaludo({ user_metadata: { nombre: 'ÁLVARO' } }, 'x'), 'Álvaro');
});

test('sin nombre guardado vuelve al @usuario, y sin nada dice «jugador»', () => {
  assert.equal(nombreParaSaludo({ user_metadata: {} }, 'diego_soto'), 'diego_soto');
  assert.equal(nombreParaSaludo(null, 'diego_soto'), 'diego_soto');
  assert.equal(nombreParaSaludo({ user_metadata: { nombre: '   ' } }, ''), 'jugador');
});

test('el nombre se guarda limpio y con tope', () => {
  assert.equal(limpiarNombre('  Diego   Soto '), 'Diego Soto');
  assert.equal(limpiarNombre(''), null);
  assert.equal(limpiarNombre(null), null);
  assert.equal(limpiarNombre('a'.repeat(80)).length, 60);
});

test('el registro manda el nombre en los metadatos de la cuenta, junto al @usuario', async () => {
  const calls = [];
  const client = { signInWithOtp: async (args) => { calls.push(args); return { data: {}, error: null }; } };
  await performSignUp({ email: 'nuevo@futfinder.cl', password: 'Contrasena-123', username: 'diego_soto', nombre: ' Diego Soto ' }, client);
  assert.deepEqual(calls[0].options.data, { username: 'diego_soto', nombre: 'Diego Soto' });
});

test('«Crear cuenta» pasa el nombre, y el Inicio saluda con él', () => {
  assert.match(leer('src/screens/RegisterScreen.js'), /registerWithEmail\(\{ email: emailTrim, password, username, nombre: nombreTrim \}\)/);
  assert.match(leer('src/services/auth.js'), /performSignUp\(\{ email, password, username, nombre \}/);
  const inicio = leer('src/screens/HomeScreen.js');
  assert.match(inicio, /nombreParaSaludo\(user, profile\?\.username\)/);
});

test('Editar perfil deja cambiar el nombre y dice que sólo lo ve su dueño', () => {
  const pantalla = leer('src/screens/EditProfileScreen.js');
  assert.match(pantalla, /guardarMiNombre\(/);
  assert.match(pantalla, /Sólo lo ves tú/);
  assert.match(leer('src/services/auth.js'), /export async function guardarMiNombre\(/);
  // Nunca a `profiles`: ahí lo leería cualquier cuenta con sesión.
  assert.doesNotMatch(pantalla, /nombre: nombre/);
});
