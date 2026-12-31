/**
 * Cuenta, sesión y perfil (lote de la migración 288).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { leerRespuestaDeSesion, olvidarFalloDeRenovacion } = require('../sesionAlEntrar.js');
const { commitProfileSave } = require('../profileEdit.js');
const { verificarCodigo } = require('../../services/recuperacionPolicy.js');
const { MENSAJES } = require('../../services/authPolicy.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');
const cuerpo = (src, desde) => src.slice(src.indexOf(desde), src.indexOf('\n}\n', src.indexOf(desde)));

test('sin señal y con el token vencido no es «sin sesión»', () => {
  const red = { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } };
  assert.deepEqual(leerRespuestaDeSesion(red), { session: null, sinConexion: true });
  assert.equal(leerRespuestaDeSesion({ data: { session: null }, error: null }).sinConexion, false);
  // La sesión venció de verdad: a entrar de nuevo.
  assert.equal(leerRespuestaDeSesion({ data: { session: null }, error: { message: 'Invalid Refresh Token' } }).sinConexion, false);
  assert.deepEqual(leerRespuestaDeSesion({ data: { session: { a: 1 } } }), { session: { a: 1 }, sinConexion: false });
  assert.match(leer('src/navigation/AppNavigator.js'), /if \(sinConexion\) return <SinConexionScreen/);
});

test('la misma contraseña al terminar el alta es un éxito', () => {
  const f = cuerpo(leer('src/services/auth.js'), 'export async function completeSignUpPassword');
  assert.match(f, /same_password[\s\S]*?olvidarPasswordPendiente\(\);\s*return \{ error: null, applied: true \}/);
});

test('con dos pasos, «Crear cuenta» sigue en el código y no toca la contraseña', () => {
  const v = leer('src/screens/VerificationScreen.js');
  const i = v.indexOf('if (necesitaSegundoPaso(nivelDesdeSesion(session)))');
  assert.ok(i > 0 && i < v.indexOf('setVerificado(true)'));
  assert.match(v.slice(i, i + 500), /terminadoRef\.current = true;[\s\S]*name: 'Login'/);
});

test('sólo «en todos los equipos» cierra las otras sesiones', () => {
  const f = cuerpo(leer('src/services/auth.js'), 'export async function signOut(');
  assert.match(f, /scope: enTodos \? 'global' : 'local'/);
  assert.match(f, /enTodos \? borrarTodosMisTokens\(uid\) : unregisterPushToken\(uid\)/);
  for (const p of ['Login', 'Verification', 'RecuperarContrasena', 'LocationPermission', 'TerminosActualizados']) {
    assert.doesNotMatch(leer(`src/screens/${p}Screen.js`), /signOut\([^)]/, p);
  }
});

test('un corte de red al recuperar no se llama código incorrecto', async () => {
  const conError = (error) => verificarCodigo({ email: 'a@b.cl', codigo: '123456' }, { verifyOtp: async () => ({ data: {}, error }) });
  assert.equal((await conError({ message: 'Failed to fetch' })).error.message, MENSAJES.sinConexion);
  assert.equal((await conError({ code: 'over_request_rate_limit' })).error.message, MENSAJES.demasiadosIntentos);
  assert.equal((await conError({ code: 'otp_expired' })).error.message, MENSAJES.codigoInvalido);
  assert.match(leer('src/screens/RecuperarContrasenaScreen.js'), /if \(error\.message === MENSAJES\.codigoInvalido\) setCodigo\(''\)/);
});

const guardar = async (extra, falla = null) => {
  const visto = { borrados: [] };
  visto.r = await commitProfileSave({
    oldAvatarPath: 'u/a.jpg', oldBannerPath: 'u/b.jpg',
    uploadAvatarFile: async () => ({ url: 'nueva', path: 'u/n.jpg' }),
    updateProfile: async (x) => { visto.patch = x; return { error: falla }; },
    removeFile: async (p) => { visto.borrados.push(p); },
    ...extra,
  });
  return visto;
};

test('quitar la foto la deja vacía y borra el archivo recién al guardar', async () => {
  const a = await guardar({ quitarAvatar: true });
  assert.deepEqual(a.patch, { foto_url: null, banner_url: undefined });
  assert.deepEqual(a.borrados, ['u/a.jpg']);
  assert.deepEqual((await guardar({ quitarBanner: true })).borrados, ['u/b.jpg']);
  assert.deepEqual((await guardar({ quitarAvatar: true }, { message: 'x' })).borrados, []);
  assert.deepEqual((await guardar({})).borrados, []);
  assert.equal((await guardar({ quitarAvatar: true, pendingAvatar: {} })).patch.foto_url, 'nueva');
});

test('Editar perfil no inventa el flanco ni valida un @ que no cambió', () => {
  const e = leer('src/screens/EditProfileScreen.js');
  assert.doesNotMatch(e, /\|\| 'derecho'|useState\('derecho'\)/);
  assert.match(e, /flanco: flanco \|\| null/);
  assert.match(e, /username\.trim\(\) !== \(initialProfile\?\.username \|\| ''\)\) \{\s*if \(!username\.trim\(\)\)/);
});

test('compartir un perfil oculto avisa, y uno de menor no se ofrece', () => {
  const p = leer('src/screens/ProfileScreen.js');
  assert.match(p, /if \(!perfilOculto\) return compartirPerfil\(\)/);
  assert.match(p, /onShare=\{isOwnProfile && esMenor \? undefined : handleShare\}/);
});

test('el asunto tiene tope y el error de la base no se muestra crudo', () => {
  assert.match(leer('src/screens/ReportarProblemaScreen.js'), /onChangeText=\{setTitle\}\s*maxLength=\{200\}/);
  assert.doesNotMatch(cuerpo(leer('src/services/supportTickets.js'), 'export async function submitSupportTicket'), /return \{ data: null, error \};/);
});

test('la página de eliminar la cuenta nombra primero al capitán', () => {
  assert.match(leer('src/data/legal.js'), /pasa a un capitán y, si no hay, a quien lleva más tiempo/);
});

test('«Reintentar» vuelve a pedir la sesión y no recibe el fallo guardado', async () => {
  const { GoTrueClient } = require('@supabase/auth-js');
  let pedidos = 0;
  const guardado = {
    access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) - 100, user: { id: 'u' },
  };
  const auth = new GoTrueClient({
    url: 'http://local.test', storageKey: 'k', autoRefreshToken: false, detectSessionInUrl: false, persistSession: true,
    storage: { getItem: () => JSON.stringify(guardado), setItem() {}, removeItem() {} },
    // Un 400 no reintenta por dentro: el conteo queda exacto.
    fetch: async () => { pedidos += 1; return new Response('{}', { status: 400 }); },
  });
  await auth.initialize();
  await auth.getSession();
  assert.ok('lastRefreshFailure' in auth, 'auth-js cambió: revisar olvidarFalloDeRenovacion');
  const antes = pedidos;
  await auth.getSession();
  assert.equal(pedidos, antes, 'con el fallo guardado no se pide nada');
  olvidarFalloDeRenovacion(auth);
  await auth.getSession();
  assert.equal(pedidos, antes + 1);
});
