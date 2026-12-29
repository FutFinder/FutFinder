/**
 * Cambiar la contraseña desde Ajustes cierra las OTRAS sesiones (#155 de la
 * auditoría profunda), igual que la recuperación con código.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const cargar = () => import('../seguridadDeLaCuenta.js');

function authFalso({ update = { data: {}, error: null }, salida = async () => ({ error: null }) } = {}) {
  const llamadas = [];
  return {
    llamadas,
    updateUser: async (attrs) => { llamadas.push(['updateUser', attrs]); return update; },
    signOut: async (opciones) => { llamadas.push(['signOut', opciones]); return salida(); },
  };
}

test('tras cambiar la contraseña se cierran las otras sesiones, no la propia', async () => {
  const { cambiarPasswordCerrandoOtras } = await cargar();
  const auth = authFalso();
  const r = await cambiarPasswordCerrandoOtras(auth, 'Nueva.clave1');
  assert.deepEqual(auth.llamadas, [
    ['updateUser', { password: 'Nueva.clave1' }],
    ['signOut', { scope: 'others' }],
  ]);
  assert.equal(r.error, null);
  assert.equal(r.otrasSinCerrar, false);
});

test('la contraseña actual viaja al servidor, para que la compruebe él', async () => {
  const { cambiarPasswordCerrandoOtras } = await cargar();
  const auth = authFalso();
  await cambiarPasswordCerrandoOtras(auth, 'Nueva.clave1', 'Vieja.clave1');
  assert.deepEqual(auth.llamadas[0], ['updateUser', { password: 'Nueva.clave1', current_password: 'Vieja.clave1' }]);
});

test('si la contraseña no cambió, no se cierra ninguna sesión', async () => {
  const { cambiarPasswordCerrandoOtras } = await cargar();
  const auth = authFalso({ update: { data: null, error: { code: 'same_password' } } });
  const r = await cambiarPasswordCerrandoOtras(auth, 'Nueva.clave1');
  assert.equal(r.error.code, 'same_password');
  assert.equal(auth.llamadas.filter(([n]) => n === 'signOut').length, 0);
});

test('el cierre que falla DEVOLVIENDO el error (así lo hace Supabase) se informa', async () => {
  const { cambiarPasswordCerrandoOtras } = await cargar();
  const auth = authFalso({ salida: async () => ({ error: { status: 500 } }) });
  const r = await cambiarPasswordCerrandoOtras(auth, 'Nueva.clave1');
  assert.equal(r.error, null, 'la contraseña sí quedó cambiada');
  assert.equal(r.otrasSinCerrar, true);
});

test('el cierre que revienta también se informa, sin tirar el cambio', async () => {
  const { cambiarPasswordCerrandoOtras } = await cargar();
  const auth = authFalso({ salida: async () => { throw new Error('sin red'); } });
  const r = await cambiarPasswordCerrandoOtras(auth, 'Nueva.clave1');
  assert.equal(r.error, null);
  assert.equal(r.otrasSinCerrar, true);
});
