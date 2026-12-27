/**
 * Errores medios de la auditoría profunda: tutorial, registro, inicio de
 * sesión, textos legales, datos locales y vista pública del partido
 * (4, 7, 10-15, 156, 169, 183, 184).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { DOCUMENTOS_LEGALES, VERSION_LEGAL } = require('../../data/legal.js');
const { VERSION_AVISO_COOKIES } = require('../avisoCookies.js');
const { clavesDeLaCuenta } = require('../datosLocales.js');

const leer = (rel) => fs.readFileSync(path.join(__dirname, '../..', rel), 'utf8');

test('4: el tutorial no promete avisar a jugadores cercanos', () => {
  const src = leer('screens/TutorialScreen.js');
  assert.doesNotMatch(src, /Avisamos a jugadores|jugadores cerca/);
});

test('7: el enlace de club manda al alta antes de unirse', () => {
  const src = leer('screens/UnirseClubScreen.js');
  const unirme = src.slice(src.indexOf('const unirme'), src.indexOf('const entrar'));
  const alta = unirme.indexOf('getOnboardingState({ siFalla: null })');
  assert.ok(alta > 0 && alta < unirme.indexOf('unirseAlClubPorEnlace('));
  assert.ok(unirme.includes("navigate('LocationPermission')"));
});

test('10 y 156: cookies declara lo que se guarda antes de entrar y el contacto de reserva', () => {
  const c = DOCUMENTOS_LEGALES.cookies;
  const texto = JSON.stringify(c);
  assert.ok(!texto.includes('no guardamos nada'));
  for (const [archivo, patron] of [
    ['utils/destinoPendiente.js', /const CLAVE = '([^']+)'/],
    ['utils/datosParaVerificar.js', /const CLAVE = '([^']+)'/],
    ['utils/contactoReserva.js', /const PREFIJO = '([^']+)'/],
  ]) {
    const clave = leer(archivo).match(patron)[1];
    assert.ok(texto.includes(clave), `falta ${clave}`);
  }
  assert.equal(c.actualizado, '26 de diciembre de 2026');
  assert.equal(VERSION_AVISO_COOKIES, '2026-12-26');
  // Sin volver a pedir los términos.
  assert.equal(VERSION_LEGAL, '2026-12-25');
});

test('156: el contacto de reserva se borra al cerrar sesión', () => {
  const clave = `${leer('utils/contactoReserva.js').match(/const PREFIJO = '([^']+)'/)[1]}abc`;
  assert.deepEqual(clavesDeLaCuenta([clave, 'futfinder.rememberedAccount']), [clave]);
});

test('11: la privacidad menciona el nombre y apellido', () => {
  assert.match(JSON.stringify(DOCUMENTOS_LEGALES.privacidad), /Nombre y apellido/);
});

test('12: el registro muestra el @usuario que saldrá del nombre', () => {
  const src = leer('screens/RegisterScreen.js');
  assert.match(src, /@usuario/);
  assert.match(src, /@\$\{usernameDesdeNombre\(/);
});

test('13 y 169: la cuenta se guarda sólo al verificar, con el @ del perfil', () => {
  assert.ok(!leer('screens/RegisterScreen.js').includes('saveRememberedAccount'));
  const v = leer('screens/VerificationScreen.js');
  const entrar = v.slice(v.indexOf('const entrar = async'), v.indexOf('useEffect', v.indexOf('const entrar = async')));
  assert.match(entrar, /getCurrentProfile\(\)/);
  assert.match(entrar, /saveRememberedAccount\(\{ email, username: perfil\?\.username/);
  // En Login, sin perfil no se hereda el @ de la cuenta guardada de otro correo.
  assert.ok(!leer('screens/LoginScreen.js').includes('profile?.username || remembered?.username'));
});

test('14: la vista pública muestra el rango de edad', () => {
  const src = leer('screens/PartidoPublicoView.js');
  assert.match(src, /edad_min != null \|\| partido\.edad_max != null/);
  assert.match(src, /edadLabel\(partido\)/);
});

test('15: se lee el error con que vuelve Google', () => {
  const { leerErrorDeOAuth } = require('../errorDeOAuth.js');
  assert.match(leerErrorDeOAuth({ search: '?error=access_denied&error_description=x' }), /Cancelaste/);
  assert.match(leerErrorDeOAuth({ hash: '#error=server_error&error_description=x' }), /no completó/);
  assert.equal(leerErrorDeOAuth({ search: '?error=access_denied&error_code=otp_expired' }), null);
  assert.equal(leerErrorDeOAuth({ search: '?inv=1', hash: '' }), null);
  assert.equal(leerErrorDeOAuth(undefined), null);
  assert.match(leer('screens/SplashScreen.js'), /consumirErrorDeOAuth\(\)/);
});

test('183: el marcador de la contraseña cabe en el campo', () => {
  const src = leer('screens/RegisterScreen.js');
  assert.ok(!src.includes('PISTA_PASSWORD_CORTA'));
  assert.ok(src.includes('placeholder="Crea tu contraseña"'));
});

test('184: el aviso de error del registro se trae a la vista', () => {
  const src = leer('screens/RegisterScreen.js');
  const aviso = src.slice(src.indexOf('const showBanner'), src.indexOf('const googleRef'));
  assert.match(aviso, /scrollRef\.current\?\.scrollTo/);
  assert.match(src, /ref=\{scrollRef\}/);
});
