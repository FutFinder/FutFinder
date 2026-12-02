/**
 * Pruebas de `leerUsuarioDeSesion` y `crearAvisoLocal`, las dos piezas que
 * sacan peticiones de más del cliente (ver los comentarios de cada módulo).
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { leerUsuarioDeSesion } = require('../usuarioDeSesion.js');
const { crearAvisoLocal } = require('../avisoLocal.js');

test('con sesión devuelve el usuario con la forma de getUser()', async () => {
  const user = { id: 'u1', email: 'a@b.cl' };
  const r = await leerUsuarioDeSesion(async () => ({ data: { session: { user } }, error: null }));
  assert.deepEqual(r, { data: { user }, error: null });
});

test('sin sesión el usuario es null y la desestructuración no revienta', async () => {
  const r = await leerUsuarioDeSesion(async () => ({ data: { session: null }, error: null }));
  const { data: { user } } = r;
  assert.equal(user, null);
});

test('un error de getSession se devuelve, no se lanza', async () => {
  const error = { message: 'refresh falló' };
  const r = await leerUsuarioDeSesion(async () => ({ data: { session: null }, error }));
  assert.equal(r.data.user, null);
  assert.equal(r.error, error);
});

test('si getSession lanza, es «sin sesión»', async () => {
  const r = await leerUsuarioDeSesion(async () => {
    throw new Error('almacén roto');
  });
  assert.equal(r.data.user, null);
  assert.match(r.error.message, /almacén roto/);
});

test('si getSession devuelve undefined, también es «sin sesión»', async () => {
  const r = await leerUsuarioDeSesion(async () => undefined);
  assert.deepEqual(r, { data: { user: null }, error: null });
});

test('el aviso local llega a todos los suscritos y se puede cancelar', () => {
  const aviso = crearAvisoLocal();
  const recibidos = [];
  const cancelarA = aviso.suscribir((x) => recibidos.push(['a', x]));
  aviso.suscribir((x) => recibidos.push(['b', x]));
  aviso.avisar(1);
  cancelarA();
  aviso.avisar(2);
  assert.deepEqual(recibidos, [['a', 1], ['b', 1], ['b', 2]]);
});

test('un oyente que lanza no deja sin aviso a los demás', () => {
  const aviso = crearAvisoLocal();
  let llego = false;
  aviso.suscribir(() => {
    throw new Error('roto');
  });
  aviso.suscribir(() => {
    llego = true;
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    aviso.avisar();
  } finally {
    console.warn = warn;
  }
  assert.equal(llego, true);
});

test('suscribir algo que no es función no hace nada', () => {
  const aviso = crearAvisoLocal();
  const cancelar = aviso.suscribir(null);
  assert.equal(typeof cancelar, 'function');
  aviso.avisar();
});
