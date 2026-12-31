/**
 * Chat, amigos y avisos (lote de la migración 286).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { traerRecientes, fusionarRecientes } = require('../ponerseAlDia.js');
const { puedeAcusarLectura } = require('../lecturaDeHilo.js');
const { verifyTargetExists } = require('../notificationTargets.js');
const T = require('../notificationToasts.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');
const msg = (n, extra = {}) => ({ id: `m${String(n).padStart(3, '0')}`, created_at: new Date(1e12 + n * 1000).toISOString(), sender_id: 'b', ...extra });
// Un servidor con `total` mensajes, por páginas de `limite`.
const servidor = (total, limite) => async (before) => {
  let todos = Array.from({ length: total }, (_, i) => msg(i));
  if (before) todos = todos.filter((m) => m.id < before.id);
  return { data: todos.slice(-limite), hasMore: todos.length > limite, error: null };
};

test('al volver llegan los del medio, aunque sean más de una página', async () => {
  const prev = [msg(0), msg(1), msg(29)]; // el 29 llegó en vivo; faltan 2 a 28
  const conocidos = new Set(['m000', 'm001']);
  const res = await traerRecientes(servidor(30, 10), conocidos);
  assert.equal(res.empalmo, true);
  assert.deepEqual(fusionarRecientes(prev, res).map((m) => m.id), Array.from({ length: 30 }, (_, i) => msg(i).id));
});

test('si faltan demasiados no se pega con un hueco', async () => {
  const res = await traerRecientes(servidor(200, 10), new Set(['m000']), 3);
  assert.equal(res.empalmo, false);
  const out = fusionarRecientes([msg(0)], res);
  assert.equal(out.length, 30);
  assert.equal(out[0].id, 'm170');
});

test('un corte al ponerse al día no cambia nada', async () => {
  const res = await traerRecientes(async () => ({ data: [], error: { message: 'x' } }), new Set(['m000']));
  assert.ok(res.error);
});

test('un envío fallido que sí se guardó se reemplaza; el que no, se conserva', () => {
  const perdido = { id: 'local_1', _local: true, _status: 'failed', client_id: 'k1', created_at: msg(5).created_at };
  const pendiente = { ...perdido, id: 'local_2', client_id: 'k2' };
  const out = fusionarRecientes([msg(1), perdido, pendiente], { filas: [msg(1), msg(2, { client_id: 'k1' })], empalmo: true });
  assert.deepEqual(out.map((m) => m.id), ['m001', 'm002', 'local_2']);
});

test('con mensajes por traer no se marca leído', () => {
  const visto = { enfocado: true, appActiva: true, cercaDelFinal: true };
  assert.equal(puedeAcusarLectura(visto), true);
  assert.equal(puedeAcusarLectura({ ...visto, alDia: false }), false);
});

test('el hilo se pone al día al volver la app, el foco y el canal', () => {
  const s = leer('src/screens/ChatThreadScreen.js');
  assert.match(s, /enfocadoRef\.current = true;\s*ponerseAlDia\(\)/);
  assert.match(s, /if \(!antes && appActivaRef\.current\) ponerseAlDia\(\)/);
  assert.match(s, /status === 'SUBSCRIBED'\) ponerseAlDia\(\)/);
  assert.match(s, /!!message\.mention_all, message\.client_id\)/);
});

test('un aviso sin conexión se abre igual; uno borrado no', async () => {
  const con = (error) => ({ getMatchById: async () => ({ data: null, error }), getClubById: async () => ({ data: null, error }) });
  for (const kind of ['match', 'club']) {
    const destino = { screen: 'X', resource: { kind, id: '1' } };
    assert.equal((await verifyTargetExists(destino, con({ message: 'Network request failed' }))).ok, true);
    assert.equal((await verifyTargetExists(destino, con({ code: 'PGRST116' }))).ok, false);
    assert.equal((await verifyTargetExists(destino, con(null))).ok, false);
  }
});

test('cada emergente se va a los 5 segundos de haber llegado', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  T.limpiarToasts();
  const relojes = T.crearRelojesDeToasts(T.quitarToast);
  const soltar = T.suscribirseAToasts((c) => relojes.alCambiar(c));
  const ids = () => T.toastsActuales().map((n) => n.id);
  T.empujarToast({ id: 'a' }); t.mock.timers.tick(3000);
  T.empujarToast({ id: 'b' }); t.mock.timers.tick(2000);
  assert.deepEqual(ids(), ['b']);
  t.mock.timers.tick(3000);
  assert.deepEqual(ids(), []);
  ['1', '2', '3', '4'].forEach((id) => T.empujarToast({ id }));
  assert.deepEqual(ids(), ['2', '3', '4']);
  soltar(); relojes.parar(); T.limpiarToasts();
});

test('una consulta caída no se lee como falta de permiso ni como «no son amigos»', () => {
  const s = leer('src/services/messages.js');
  assert.match(s, /if \(errMembresias\) return sinConexion/);
  assert.match(s, /if \(error\) return sinConexion;\s*const status = data\?\.\[0\]/);
  assert.match(leer('src/services/clubPermissions.js'), /error: errRol \|\| errPropios \|\| null/);
  assert.match(leer('src/services/friends.js'), /if \(errorAlLeer\)/);
});
