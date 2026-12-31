/**
 * Después de inscribirse (migración 284): lo que la app dice y deja hacer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { traducirChoqueDeAgenda } = require('../erroresDeAgenda.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');
const matches = leer('src/services/matches.js');
const cuerpo = (nombre) => {
  const i = matches.indexOf(`export async function ${nombre}(`);
  return matches.slice(i, matches.indexOf('\n}\n', i));
};

test('cambiar la asistencia con el partido empezado se explica en español', () => {
  const t = traducirChoqueDeAgenda({ message: 'El partido ya empezó (ASISTENCIA_YA_EMPEZO)' });
  assert.match(t, /ya empezó/);
  assert.doesNotMatch(t, /ASISTENCIA_YA/);
});

test('un cupo reservado para la lista se explica también al cambiarse de partido', () => {
  const i = matches.indexOf('function translateJoinError');
  const f = matches.slice(i, matches.indexOf('\n}\n', i));
  assert.match(f, /CUPO_RESERVADO'\)\) \{\s*return 'El cupo que se liberó está reservado/);
});

test('los dos cambios de partido nombran el puntaje como el resto de la app', () => {
  for (const f of ['swapMatch', 'cancelMatchAndJoin']) {
    assert.match(cuerpo(f), /return conNombreDelPuntaje\(data\)/, f);
    assert.doesNotMatch(cuerpo(f), /return data;/, f);
  }
});

test('Editar avisa que cambia la duración y bloquea la asistencia desde el inicio', () => {
  const s = leer('src/screens/EditMatchScreen.js');
  assert.match(s, /out\.push\('la duración'\)/);
  assert.match(s, /disabled=\{empezo\}/);
  assert.match(s, /pedir_asistencia: empezo \? original\.pedir_asistencia : form\.pedirAsistencia/);
});

test('la hoja de cancelar no se abre en un partido terminado o cancelado', () => {
  assert.match(leer('src/screens/ManageMatchScreen.js'), /visible=\{sheet === 'cancelar' && !finished && !canceled\}/);
});
