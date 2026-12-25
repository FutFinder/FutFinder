/**
 * El registro, más corto y sin promesas falsas (revisión como jugador nuevo,
 * 2026-12-01, en el stack local con una cuenta desechable).
 *
 * Antes: bienvenida (sin botones a la vista) → tutorial (Saltar llevaba a
 * «Qué bueno verte de vuelta») → registro → código (con un «SMS» que no
 * hacía nada) → permiso de ubicación «de forma permanente» → términos otra
 * vez (con una casilla de avisos que no guardaba nada) → «¡Todo listo!» →
 * Inicio sin comuna.
 *
 * Ahora: bienvenida (Crear cuenta / Ya tengo cuenta) → registro → código (se
 * envía solo con el 6.º dígito) → «¿Dónde juegas?» (región y comuna, y la
 * ubicación opcional) → Inicio.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const sinComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

test('bienvenida: «Crear cuenta» y «Ya tengo cuenta» a la vista, sin recintos inventados', () => {
  const src = leer('src/screens/WelcomeScreen.js');
  assert.match(src, /label="Crear cuenta"/);
  assert.match(src, /label="Ya tengo cuenta"/);
  assert.match(src, /navigation\.navigate\('Register'\)/);
  assert.match(src, /navigation\.navigate\('Login', \{ porEnlace: false \}\)/);
  assert.doesNotMatch(src, /Estadio Central|Cancha Los Álamos|Complejo Norte/);
});

test('tutorial: «Saltar» lleva a crear la cuenta, y habla de TrueScore con usuarios de ejemplo', () => {
  const src = leer('src/screens/TutorialScreen.js');
  assert.match(src, /const skip = \(\) => navigation\.navigate\('Register'\);/);
  assert.doesNotMatch(src, /Tu Trust|>TRUST</);
  assert.doesNotMatch(src, /@vicente22|@johansedini0/);
  assert.doesNotMatch(src, /quedas confirmado al instante/);
});

test('código: sin el «SMS» que no hacía nada, y se envía solo al completar los 6 dígitos', () => {
  const src = leer('src/screens/VerificationScreen.js');
  assert.doesNotMatch(src, /'SMS'/);
  assert.doesNotMatch(src, /setChannel/);
  assert.match(src, /codigoCompleto/);
});

test('«¿Dónde juegas?» reemplaza el permiso «permanente», los términos repetidos y «¡Todo listo!»', () => {
  const src = leer('src/screens/LocationPermissionScreen.js');
  assert.doesNotMatch(sinComentarios(src), /permanente/);
  assert.match(src, /¿Dónde juegas\?/);
  assert.match(src, /getComunasOfRegion/);
  assert.match(src, /updateMyProfile\(\{ region, comuna/);
  const codigo = sinComentarios(src);
  const i = codigo.indexOf('await registrarAceptacionLegal()');
  const j = codigo.indexOf('await completeOnboarding()');
  assert.ok(i > 0 && j > i, 'la aceptación se registra antes de dar el alta por terminada');
  assert.match(src, /rutasTrasEntrar\(consumePendingDestination\(\)\)/);

  const nav = leer('src/navigation/AppNavigator.js');
  assert.doesNotMatch(nav, /name="Terms"/);
  assert.doesNotMatch(nav, /name="Success"/);
  assert.ok(!fs.existsSync(path.join(RAIZ, 'src/screens/TermsScreen.js')));
  assert.ok(!fs.existsSync(path.join(RAIZ, 'src/screens/SuccessScreen.js')));
});

test('Inicio: a quien no tiene club no se le ofrece desafiar, sino unirse', () => {
  const src = leer('src/screens/HomeScreen.js');
  // Sin club: unirse. Con club, desafiar sólo quien puede (admin o permiso
  // delegado); el resto ve su club en vez del catálogo entero.
  assert.match(src, /!club\s*\?\s*\{ label: 'Únete a un club'/);
  assert.match(src, /club\.role === 'admin' \|\| club\.puedeDesafiar\s*\?\s*\{ label: 'Desafiar a un club'/);
});
