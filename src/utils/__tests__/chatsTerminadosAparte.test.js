/**
 * La bandeja de chats no se llena con partidos que ya pasaron.
 *
 * Revisión como jugador (2026-11-30, prioridad media): los chats de partidos
 * de hace meses («Sé el primero en saludar») quedaban mezclados con los
 * vivos, y el ícono de los chats de partido era una cámara de video.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { separarChatsTerminados } = require('../chatMeta.js');

const AHORA = new Date('2026-11-30T15:00:00Z');
const t = (key, extra) => ({ key, type: 'match', unread: 0, ...extra });

test('los partidos terminados o cancelados van a «Anteriores»', () => {
  const hilos = [
    t('futuro', { hora: '2026-12-05T23:00:00Z', estado: 'abierto' }),
    t('viejo', { hora: '2026-10-19T23:00:00Z', estado: 'abierto' }),
    t('cancelado', { hora: '2026-12-05T23:00:00Z', estado: 'cancelado' }),
    t('finalizado', { hora: '2026-11-29T23:00:00Z', estado: 'finalizado' }),
    { key: 'club', type: 'club', unread: 0 },
    { key: 'dm', type: 'dm', unread: 0 },
  ];
  const { activos, anteriores } = separarChatsTerminados(hilos, AHORA);
  assert.deepEqual(activos.map((h) => h.key), ['futuro', 'club', 'dm']);
  assert.deepEqual(anteriores.map((h) => h.key), ['viejo', 'cancelado', 'finalizado']);
});

test('uno terminado con mensajes sin leer se queda arriba', () => {
  const { activos } = separarChatsTerminados([t('viejo', { hora: '2026-10-19T23:00:00Z', unread: 2 })], AHORA);
  assert.deepEqual(activos.map((h) => h.key), ['viejo']);
});

test('el partido de hoy sigue activo hasta unas horas después', () => {
  const hoy = t('hoy', { hora: '2026-11-30T13:30:00Z', estado: 'abierto' });
  assert.equal(separarChatsTerminados([hoy], AHORA).activos.length, 1);
});

test('la bandeja dibuja «Anteriores» y los chats de partido no usan la cámara', () => {
  const RAIZ = path.resolve(__dirname, '../..');
  const bandeja = fs.readFileSync(path.join(RAIZ, 'screens', 'ChatScreen.js'), 'utf8');
  assert.match(bandeja, /separarChatsTerminados\(/);
  assert.match(bandeja, /Anteriores/);
  for (const f of ['ConversationCard.js', 'ThreadAvatar.js', 'ChatStates.js']) {
    const src = fs.readFileSync(path.join(RAIZ, 'components', 'chat', f), 'utf8');
    assert.ok(!/\bVideo\b/.test(src), `${f} todavía usa la cámara de video`);
  }
});
