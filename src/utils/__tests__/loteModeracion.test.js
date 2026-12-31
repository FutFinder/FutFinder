/**
 * Moderación y privacidad (migración 283): lo que la app pide, lo que
 * muestra y lo que deja reportar.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('../moderacion.js');
const { TIPOS_DE_CONTENIDO } = require('../reporteDeContenido.js');
const { normalizarTrofeo } = require('../trofeos.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');

test('una revisión de cancelación se titula en español y sólo se cierra', () => {
  assert.equal(M.tipoSancionLegible('cancelacion'), 'Cancelación');
  assert.equal(M.tipoSancionLegible('sancion'), 'Sanción');
  const una = M.accionesDeRevision({ tipo: 'cancelacion' });
  assert.deepEqual(una.map((a) => [a.decision, a.etiqueta]), [['mantener', 'Cerrar la revisión']]);
  assert.deepEqual(M.accionesDeRevision({ tipo: 'sancion' }).map((a) => a.decision), ['retirar', 'mantener']);
});

test('la nota de una revisión dice que la leen los clubes; la de un reporte es interna', () => {
  const s = leer('src/screens/ModeracionScreen.js');
  assert.match(s, /Mensaje para los clubes \(opcional\)/);
  assert.match(s, /lo van a leer los dos clubes/);
  assert.match(s, /Nota interna \(opcional\)/);
});

test('un mensaje y un trofeo se nombran y dicen qué se borra', () => {
  assert.equal(M.elementoLegible('mensaje:abc', null), 'Un mensaje de chat');
  assert.equal(M.elementoLegible('trofeo:abc', 'Copa Barrio'), 'El trofeo «Copa Barrio»');
  assert.equal(M.elementoLegible('trofeo:abc', null), 'Un trofeo que ya no existe');
  assert.match(M.queQuitaElContenido('mensaje:abc'), /mensaje/);
  assert.match(M.queQuitaElContenido('trofeo:abc'), /trofeo/);
});

test('se pueden reportar mensajes y trofeos, cada uno desde su pantalla', () => {
  for (const t of ['mensaje', 'trofeo']) assert.ok(TIPOS_DE_CONTENIDO.includes(t));
  assert.match(leer('src/screens/ChatThreadScreen.js'), /reportarContenido\(\{ tipo: 'mensaje'/);
  assert.match(leer('src/screens/ClubTrofeosScreen.js'), /reportarContenido\(\{ tipo: 'trofeo'/);
});

test('la galería y los trofeos saben quién subió cada foto, para no ofrecer reportar lo propio', () => {
  assert.match(leer('src/services/clubGallery.js'), /select\('id, photo_url, created_at, uploaded_by'\)/);
  assert.equal(normalizarTrofeo({ id: 1, created_by: 'u1' }).subidoPor, 'u1');
});

test('la lista de bloqueados la entrega el servidor, sin leer perfiles', () => {
  const s = leer('src/services/blockedUsers.js');
  assert.match(s, /rpc\('mis_bloqueados'\)/);
  assert.doesNotMatch(s, /profiles/);
});

test('la app no pide a la nómina la hora ni la distancia de llegada', () => {
  for (const f of ['attendance', 'matches', 'profile']) {
    assert.doesNotMatch(leer(`src/services/${f}.js`), /select\([^)]*(distancia_metros|confirmado_at)/s, f);
  }
});

test('los avisos push no se escriben enteros en la consola', () => {
  const s = leer('src/services/notifications.js');
  assert.doesNotMatch(s, /console\.log\([^)]*,\s*(notif|resp)\s*\)/);
  assert.doesNotMatch(s, /^\s*console\.log\('\[push\] (recibido|abierto|received|tapped)/m);
});

test('borrar un club también limpia las fotos de sus trofeos', () => {
  assert.match(leer('src/services/clubs.js'), /\$\{clubId\}\/trofeos/);
});

test('con el reporte enviado, cada pantalla cierra su hoja', () => {
  const chat = leer('src/screens/ChatThreadScreen.js');
  assert.match(chat, /if \(!error\) setReportOpen\(false\)/);
  assert.match(chat, /if \(!error\) setMensajeAReportar\(null\)/);
  assert.match(leer('src/screens/ClubTrofeosScreen.js'), /if \(!err\) setAReportar\(null\)/);
});
