// Lo que se vio al recorrer la app con cuentas de prueba (2026-12-31).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (r) => fs.readFileSync(path.join(__dirname, '..', '..', r), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const { resumenDelDia } = require('../../utils/recintoPantallas.js');
const { motivoDeSubida, SUBIDA_SIN_PERMISO, SUBIDA_SUSPENDIDA } = require('../../utils/errorDeSubida.js');

test('la agenda no afirma «sin reservas» si no pudo leer el día', () => {
  assert.equal(resumenDelDia(null, { fallo: true }), 'No se pudo cargar');
  assert.equal(resumenDelDia(null, { cargando: true }), 'Cargando…');
  assert.match(resumenDelDia({ reservas: [], bloqueos: [] }), /^Sin reservas/);
});

test('la agenda y la reserva ofrecen la verificación cuando el servidor la pide', () => {
  for (const s of ['AgendaRecintoScreen', 'ReservaRecintoScreen']) {
    const f = leer(`screens/${s}.js`);
    assert.match(f, /setDosPasos\(!!err\?\.pideDosPasos\)/, s);
    assert.match(f, /<PuertaDosPasos/, s);
  }
});

test('a quien ya administra no se le ofrece sumar un recinto porque falte el código', () => {
  const f = leer('screens/ReservasScreen.js');
  assert.match(f, /setRecintoPideCodigo\(!!e2\?\.pideDosPasos\)/);
  assert.match(f, /recintos\.length === 0 && !recintoPideCodigo \? <InvitacionRecinto/);
});

test('la confirmación conserva su texto mientras se desvanece', () => {
  const f = leer('components/useConfirmacion.js');
  const dialogo = f.slice(f.indexOf('const dialogo'), f.indexOf('return { confirmar, dialogo }'));
  assert.match(dialogo, /visible=\{!!pendiente\}/);
  assert.doesNotMatch(dialogo.replace('visible={!!pendiente}', ''), /\bpendiente\b/);
});

test('una foto rechazada por suspensión dice que es por la suspensión', async () => {
  const rls = { message: 'new row violates row-level security policy' };
  const si = async () => ({ data: true });
  assert.equal((await motivoDeSubida(rls, 'avatars', si)).message, SUBIDA_SUSPENDIDA);
  assert.equal((await motivoDeSubida(rls, 'complejo-fotos', si)).message, SUBIDA_SUSPENDIDA);
  assert.equal((await motivoDeSubida(rls, 'club-logos', si)).message, SUBIDA_SIN_PERMISO);
  assert.equal((await motivoDeSubida(rls, 'avatars', async () => ({ data: false }))).message, SUBIDA_SIN_PERMISO);
  assert.equal((await motivoDeSubida(rls, 'avatars', async () => { throw new Error('red'); })).message, SUBIDA_SIN_PERMISO);
});

test('los textos dicen todo lo que hay que hacer', () => {
  assert.match(leer('screens/SettingsScreen.js'), /si también te llega uno al actual, ábrelo igual/);
  assert.match(leer('screens/EditMatchScreen.js'), /Si cambias fecha, hora, duración, cancha o cuota/);
});
