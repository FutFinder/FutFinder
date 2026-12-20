/**
 * Ajustes > Cuenta: comprobar identidad sin tocar la sesión de la app, y
 * confirmar el borrado de la cuenta con un segundo paso escrito.
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { conClienteAparte, confirmaBorrado } = require('../seguridadDeLaCuenta.js');

function clienteFalso({ fallaSignOut = false } = {}) {
  const llamadas = [];
  const cliente = {
    auth: {
      verifyOtp: async (args) => { llamadas.push(['verifyOtp', args]); return { data: { session: { x: 1 } }, error: null }; },
      signOut: async (opts) => {
        llamadas.push(['signOut', opts]);
        if (fallaSignOut) throw new Error('sin red');
        return { error: null };
      },
    },
  };
  return { cliente, llamadas };
}

test('la comprobación corre en el cliente aparte y suelta SÓLO esa sesión', async () => {
  const { cliente, llamadas } = clienteFalso();
  const r = await conClienteAparte(() => cliente, (auth) => auth.verifyOtp({ token: '123456' }));
  assert.equal(r.error, null);
  assert.deepEqual(llamadas, [
    ['verifyOtp', { token: '123456' }],
    // Alcance local: el global cerraría también la sesión de la app.
    ['signOut', { scope: 'local' }],
  ]);
});

test('si la comprobación revienta, igual se suelta la sesión de prueba', async () => {
  const { cliente, llamadas } = clienteFalso();
  await assert.rejects(
    conClienteAparte(() => cliente, async () => { throw new Error('caída'); }),
    /caída/,
  );
  assert.deepEqual(llamadas, [['signOut', { scope: 'local' }]]);
});

test('un fallo al soltar la sesión no tapa el resultado', async () => {
  const { cliente } = clienteFalso({ fallaSignOut: true });
  const r = await conClienteAparte(() => cliente, async () => ({ error: null, ok: true }));
  assert.equal(r.ok, true);
});

test('borrar la cuenta exige escribir ELIMINAR', () => {
  assert.equal(confirmaBorrado('ELIMINAR'), true);
  assert.equal(confirmaBorrado('  eliminar '), true);
  assert.equal(confirmaBorrado(''), false);
  assert.equal(confirmaBorrado('ELIMINA'), false);
  assert.equal(confirmaBorrado(undefined), false);
});

test('Ajustes no comprueba contraseña ni código del correo sobre la sesión de la app', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const fuente = fs.readFileSync(path.join(__dirname, '../../services/settings.js'), 'utf8')
    // Fuera los comentarios: pueden nombrar la llamada que se evita.
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(fuente, /supabase\.auth\.verifyOtp/);
  assert.doesNotMatch(fuente, /supabase\.auth\.signInWithPassword/);
  assert.match(fuente, /conClienteAparte\(crearClienteEfimero,[\s\S]*?verifyOtp/);
});
