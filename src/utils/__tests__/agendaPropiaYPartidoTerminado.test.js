/**
 * Auditoría 60 y 61: el partido terminado no se reprograma y quien organiza no
 * queda con dos partidos a la misma hora. El servidor lo impone (migraciones
 * 242 y 243); esto cubre la app, que además tiene que frenarlo contra una base
 * que todavía no las tiene.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const { choqueDeAgendaPropia, mensajeDeChoquePropio } = require('../agendaPropia.js');
const { traducirChoqueDeAgenda, adelantoSinAviso } = require('../erroresDeAgenda.js');

const leer = (ruta) => readFileSync(path.join(__dirname, ruta), 'utf8');
const partido = (extra) => ({
  id: 'a', titulo: 'Partido del jueves', hora: '2030-05-02T20:00:00.000Z', duracion_min: 60, estado: 'abierto', ...extra,
});
const nuevo = (hora, duracionMin = 60) => ({ hora: new Date(hora), duracionMin });

test('dos partidos encimados chocan; seguidos, no', () => {
  assert.equal(choqueDeAgendaPropia([partido()], nuevo('2030-05-02T20:30:00Z'))?.id, 'a');
  assert.equal(choqueDeAgendaPropia([partido()], nuevo('2030-05-02T19:30:00Z'))?.id, 'a');
  assert.equal(choqueDeAgendaPropia([partido()], nuevo('2030-05-02T21:00:00Z')), null);
  assert.equal(choqueDeAgendaPropia([partido()], nuevo('2030-05-02T19:00:00Z')), null);
});

test('cancelados y finalizados no ocupan la hora', () => {
  for (const estado of ['cancelado', 'finalizado']) {
    assert.equal(choqueDeAgendaPropia([partido({ estado })], nuevo('2030-05-02T20:00:00Z')), null, estado);
  }
});

test('no choca consigo mismo: ni al mover, ni al reintentar la publicación', () => {
  const h = nuevo('2030-05-02T20:00:00Z');
  assert.equal(choqueDeAgendaPropia([partido()], h, { excluirId: 'a' }), null);
  assert.equal(choqueDeAgendaPropia([partido({ client_token: 't' })], h, { excluirToken: 't' }), null);
  // Un partido sin token no se descarta porque tampoco se pase uno.
  assert.equal(choqueDeAgendaPropia([partido({ client_token: null })], h)?.id, 'a');
});

test('el mensaje dice con cuál choca', () => {
  assert.match(mensajeDeChoquePropio(partido()), /«Partido del jueves»/);
});

test('los errores nuevos del servidor salen sin el código', () => {
  for (const codigo of ['PARTIDO_TERMINADO', 'CHOQUE_AGENDA_ORGANIZADOR', 'HORA_PASADA', 'ADELANTO_SIN_AVISO']) {
    const texto = traducirChoqueDeAgenda({ message: `algo (${codigo})` });
    assert.ok(texto && !texto.includes(codigo), codigo);
  }
});

test('adelantar con inscritos pide 2 horas de aviso, igual que el servidor (271)', () => {
  const ahora = Date.parse('2030-05-02T12:00:00Z');
  const caso = (nueva, inscritos = 1) =>
    adelantoSinAviso({ original: '2030-05-02T20:00:00Z', nueva, inscritos, ahora });
  assert.equal(caso('2030-05-02T13:00:00Z'), true);
  assert.equal(caso('2030-05-02T14:00:00Z'), false, 'justo 2 horas alcanza');
  assert.equal(caso('2030-05-02T13:00:00Z', 0), false, 'sin inscritos no hay a quién avisar');
  assert.equal(
    adelantoSinAviso({ original: '2030-05-02T12:30:00Z', nueva: '2030-05-02T13:00:00Z', inscritos: 3, ahora }),
    false, 'atrasar se puede siempre');
});

test('Publicar y Editar miran la agenda propia antes de escribir', () => {
  const publicar = leer('../../screens/PublishMatchScreen.js');
  assert.ok(publicar.includes('await getChoqueDeMiAgenda('));
  assert.ok(publicar.indexOf('await getChoqueDeMiAgenda(') < publicar.indexOf('await publicarPartidoConAsientos('));
  assert.match(publicar, /excluirToken: clientToken\.current/);
  const editar = leer('../../screens/EditMatchScreen.js');
  assert.ok(editar.includes('await getChoqueDeMiAgenda('));
  assert.ok(editar.indexOf('await getChoqueDeMiAgenda(') < editar.indexOf('await updateMatch('));
  assert.match(editar, /excluirId: matchId/);
});

test('Editar no deja cambiar fecha, hora ni duración de un partido terminado', () => {
  const editar = leer('../../screens/EditMatchScreen.js');
  assert.match(editar, /hasFinished\(original\)/);
  assert.match(editar, /if \(!terminado\) setSheet\('fecha'\)/);
  assert.match(editar, /if \(!terminado\) setSheet\('hora'\)/);
  assert.match(editar, /if \(!terminado\) set\(\{ duracion: d \}\)/);
  assert.match(editar, /hora:\s*terminado \? original\.hora/);
});
