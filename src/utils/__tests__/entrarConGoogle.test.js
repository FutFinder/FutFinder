/**
 * «Continuar con Google» (2026-12-23): sólo en web, con la misma regla de
 * edad y términos que el registro por correo.
 *
 * Quien entra con Google nunca pasa por «Crear cuenta»: no da su fecha de
 * nacimiento (la cuenta exige 14 años) ni marca la casilla de los términos.
 * «¿Dónde juegas?» se los pide si `profiles.edad` está vacía.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  iniciarConGoogle,
  describeGoogleError,
  MENSAJES_GOOGLE,
} = require('../../services/authPolicy.js');

const raiz = path.join(__dirname, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8');
const sinComentarios = (fuente) =>
  fuente.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

function authFalso(respuesta) {
  const llamadas = [];
  return {
    llamadas,
    signInWithOAuth: async (args) => {
      llamadas.push(args);
      return respuesta;
    },
  };
}

test('iniciarConGoogle pide el proveedor google y vuelve al mismo origen', async () => {
  const auth = authFalso({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=google' }, error: null });
  const visitadas = [];
  const r = await iniciarConGoogle(auth, {
    origen: 'https://www.futfinder.cl',
    sondear: async () => null,
    irA: (u) => visitadas.push(u),
  });
  assert.equal(r.error, null);
  assert.equal(auth.llamadas.length, 1);
  assert.equal(auth.llamadas[0].provider, 'google');
  assert.equal(auth.llamadas[0].options.redirectTo, 'https://www.futfinder.cl');
  assert.deepEqual(visitadas, ['https://x.supabase.co/auth/v1/authorize?provider=google']);
});

test('con el proveedor apagado no sale a la página cruda de Supabase: lo dice en español', async () => {
  const auth = authFalso({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=google' }, error: null });
  const visitadas = [];
  const r = await iniciarConGoogle(auth, {
    origen: 'https://www.futfinder.cl',
    // Lo que contesta /authorize hoy en producción.
    sondear: async () => ({ message: 'Unsupported provider: provider is not enabled', code: 'validation_failed' }),
    irA: (u) => visitadas.push(u),
  });
  assert.equal(r.error.message, MENSAJES_GOOGLE.noActivado);
  assert.equal(r.error.message, 'El ingreso con Google todavía no está activado.');
  assert.deepEqual(visitadas, []);
});

test('si el sondeo falla o no se puede hacer, igual se sale a Google', async () => {
  const auth = authFalso({ data: { url: 'https://g' }, error: null });
  const visitadas = [];
  const r = await iniciarConGoogle(auth, {
    origen: 'https://www.futfinder.cl',
    sondear: async () => { throw new Error('CORS'); },
    irA: (u) => visitadas.push(u),
  });
  assert.equal(r.error, null);
  assert.deepEqual(visitadas, ['https://g']);
});

test('un error de signInWithOAuth se traduce y no navega', async () => {
  const auth = authFalso({ data: null, error: { message: 'Unsupported provider: provider is not enabled' } });
  const visitadas = [];
  const r = await iniciarConGoogle(auth, { origen: 'https://www.futfinder.cl', irA: (u) => visitadas.push(u) });
  assert.equal(r.error.message, MENSAJES_GOOGLE.noActivado);
  assert.deepEqual(visitadas, []);
  assert.doesNotMatch(describeGoogleError({ message: 'boom' }), /boom/);
});

test('la web no acepta una sesión que venga en la dirección', () => {
  const cliente = sinComentarios(leer('services/supabase.js'));
  assert.match(cliente, /flowType: Platform\.OS === 'web' \? 'pkce' : 'implicit'/);
  assert.match(cliente, /detectSessionInUrl: Platform\.OS === 'web' \? \(\) => false : false/);
  // Preguntar si Google está encendido no puede pisar el código de un ingreso.
  const auth = sinComentarios(leer('services/auth.js'));
  // ni dejar un error 400 en el registro por cada visita.
  assert.match(auth, /googleActivoPromesa = proveedorEncendido\('google'\)/);
  assert.match(cliente, /\/auth\/v1\/settings`[\s\S]*?external\?\.\[nombre\] === true/);
  assert.equal((auth.match(/signInWithOAuth/g) || []).length, 0);
});

test('signInWithGoogle usa signInWithOAuth con google y no se intenta fuera de la web', () => {
  const auth = sinComentarios(leer('services/auth.js'));
  assert.match(auth, /export async function signInWithGoogle/);
  assert.match(auth, /disponible:\s*Platform\.OS === 'web'/);
  assert.match(auth, /if \(!GOOGLE\.disponible\) return/);
  assert.match(auth, /location\?\.origin/);
  const politica = sinComentarios(leer('services/authPolicy.js'));
  assert.match(politica, /signInWithOAuth\(\{\s*provider: 'google'/);
});

test('el botón de Google sólo se dibuja en web, en Login, Registro y Portada', () => {
  for (const pantalla of ['screens/LoginScreen.js', 'screens/RegisterScreen.js', 'screens/WelcomeScreen.js']) {
    const fuente = sinComentarios(leer(pantalla));
    assert.match(fuente, /signInWithGoogle\(\)/, `${pantalla} no llama a signInWithGoogle`);
    assert.match(fuente, /label=\{GOOGLE\.etiqueta\}/, `${pantalla} no muestra el botón`);
    // Cada botón va detrás de GOOGLE.disponible (web) Y de que Google esté
    // encendido en Supabase: un botón que dice «no está activado» es relleno.
    const usos = fuente.split('label={GOOGLE.etiqueta}').length - 1;
    const guardas = (fuente.match(/GOOGLE\.disponible && googleActivo \?/g) || []).length;
    assert.ok(guardas >= usos, `${pantalla}: un botón de Google no depende de GOOGLE.disponible y googleActivo`);
    assert.match(fuente, /const googleActivo = useGoogleActivo\(\);/, `${pantalla} no pregunta si Google está activo`);
    // Doble toque: guarda con ref.
    assert.match(fuente, /if \(googleRef\.current[^)]*\) return;/, `${pantalla} sin guarda de doble toque`);
  }
});

test('«¿Dónde juegas?» pide fecha de nacimiento y términos sólo si falta la edad', () => {
  const fuente = sinComentarios(leer('screens/LocationPermissionScreen.js'));
  assert.match(fuente, /miEdadRegistrada\(\)/);
  assert.match(fuente, /setPedirEdad\(errEdad \? 'desconocida' : edad == null\)/);
  // Los campos y la casilla sólo aparecen con la edad vacía.
  const campos = fuente.indexOf('<CampoFechaNacimiento');
  const casilla = fuente.indexOf('accessibilityRole="checkbox"');
  assert.ok(campos > 0 && casilla > 0);
  const guarda = /\{pedirEdad === true \? \(/g;
  const posiciones = [];
  let m;
  while ((m = guarda.exec(fuente))) posiciones.push(m.index);
  assert.ok(posiciones.some((p) => p < campos), 'los campos DD/MM/AAAA no dependen de pedirEdad');
  assert.ok(posiciones.some((p) => p < casilla && p > campos), 'la casilla de términos no depende de pedirEdad');
  // Valida con la misma regla del registro y guarda la edad ANTES de la
  // aceptación y del alta.
  assert.match(fuente, /validarFechaNacimiento\(nacimiento\.dd, nacimiento\.mm, nacimiento\.yyyy\)/);
  const guardaEdad = fuente.indexOf('guardarFechaNacimiento(fecha.fecha)');
  const acepta = fuente.indexOf('registrarAceptacionLegal()');
  const alta = fuente.indexOf('completeOnboarding()');
  assert.ok(guardaEdad > 0, 'no guarda la edad');
  assert.ok(guardaEdad < acepta && acepta < alta, 'la edad tiene que guardarse antes de la aceptación y del alta');
  // Sin términos no se sigue.
  assert.match(fuente, /if \(!acceptTerms\) \{/);
});
