/**
 * Captcha al entrar, registrarse y pedir códigos. Con el captcha encendido en
 * Supabase, UNA llamada sin comprobante deja a la gente afuera: por eso acá se
 * vigila también que ninguna vaya directo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..');
const cargar = () => import('../captcha.js');

function authFalso() {
  const llamadas = [];
  const metodo = (n) => async (a) => { llamadas.push([n, a]); return { data: {}, error: null }; };
  return { llamadas, signInWithPassword: metodo('password'), signInWithOtp: metodo('otp') };
}

test('cada llamada lleva un comprobante nuevo y conserva sus opciones', async () => {
  const { authConCaptcha } = await cargar();
  const auth = authFalso();
  let n = 0;
  const c = authConCaptcha(auth, async () => `t${++n}`);
  await c.signInWithOtp({ email: 'a@b.cl', options: { shouldCreateUser: false } });
  await c.signInWithPassword({ email: 'a@b.cl', password: 'x' });
  assert.deepEqual(auth.llamadas, [
    ['otp', { email: 'a@b.cl', options: { shouldCreateUser: false, captchaToken: 't1' } }],
    ['password', { email: 'a@b.cl', password: 'x', options: { captchaToken: 't2' } }],
  ]);
});

test('sin comprobante la llamada se hace igual: decide el servidor', async () => {
  const { authConCaptcha } = await cargar();
  for (const pedir of [async () => null, async () => { throw new Error('x'); }]) {
    const auth = authFalso();
    await authConCaptcha(auth, pedir).signInWithPassword({ email: 'a@b.cl', password: 'x' });
    assert.deepEqual(auth.llamadas, [['password', { email: 'a@b.cl', password: 'x' }]]);
  }
});

test('sin clave configurada no cambia nada, y el marcador de ejemplo no cuenta', async () => {
  const { authConCaptcha, claveDeCaptcha } = await cargar();
  const auth = authFalso();
  assert.equal(authConCaptcha(auth, null), auth);
  assert.equal(claveDeCaptcha(undefined), null);
  assert.equal(claveDeCaptcha('REEMPLAZA_CON_TU_CLAVE_DE_SITIO'), null);
  assert.equal(claveDeCaptcha(' 0x4AAAAAAAabcdefghijklmn '), '0x4AAAAAAAabcdefghijklmn');
});

test('ninguna llamada protegida va directo a Supabase', () => {
  const malas = [];
  const visitar = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '__tests__') visitar(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      const t = fs.readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      if (/\bauth\.(signInWithPassword|signInWithOtp|signUp|resend|resetPasswordForEmail)\(/.test(t)) malas.push(e.name);
      if (/(performLogin|performSignUp|pedirCodigo)\([^;]*,\s*supabase\.auth\)/.test(t)) malas.push(e.name);
    }
  };
  visitar(SRC);
  assert.deepEqual(malas, []);
});

test('el visor del teléfono sólo abre lo suyo', async () => {
  const { direccionDelVisor, paginaDelCaptcha } = await cargar();
  const base = 'https://www.futfinder.cl';
  for (const ok of ['about:blank', base, `${base}/`, 'https://challenges.cloudflare.com/x']) {
    assert.equal(direccionDelVisor(ok, base), true, ok);
  }
  for (const mal of ['https://www.futfinder.cl.malo.cl/', 'https://www.cloudflare.com/privacy', 'javascript:1', undefined]) {
    assert.equal(direccionDelVisor(mal, base), false, String(mal));
  }
  const html = paginaDelCaptcha('1x00000000000000000000AA');
  assert.match(html, /"sitekey":"1x00000000000000000000AA"/);
  // El script del visor tiene que ser JavaScript válido.
  assert.doesNotThrow(() => new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]));
});

test('la web publicada deja cargar Turnstile', () => {
  const csp = fs.readFileSync(path.join(SRC, '..', 'vercel.json'), 'utf8');
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com;/);
});

test('el rechazo del captcha y el de la contraseña actual tienen mensaje propio', async () => {
  const { describeAuthError, MENSAJES } = await import('../../services/authPolicy.js');
  assert.equal(describeAuthError({ code: 'captcha_failed' }), MENSAJES.captcha);
  assert.equal(describeAuthError({ code: 'current_password_invalid' }), MENSAJES.contrasenaActual);
});
