/**
 * Tarjetas del chat del club y logros (211). Cuidan que la tarjeta diga
 * lo mismo que el texto que el servidor deja en `content` para las apps
 * viejas, y que un tipo o logro desconocido no rompa el chat.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const T = require('../tarjetasClub.js');

test('resumen con marcador, goles, asistencias, MVP y racha', () => {
  const t = T.normalizarTarjeta({
    tipo: 'resumen_partido', match_id: 'm', rival_nombre: 'Los Pumas', goles_a_favor: 5, goles_en_contra: 3,
    goleadores: [{ username: 'pedro', n: 2 }, { username: 'juan', n: 2 }, { username: 'diego', n: 1 }],
    asistidores: [{ username: 'juan', n: 1 }], mvp: 'pedro', asistieron: 11, racha: 4,
  });
  assert.equal(t.titular, 'Ganamos 5-3');
  assert.equal(t.desenlace, 'V');
  assert.equal(t.goles, 'pedro 2, juan 2, diego 1');
  assert.equal(t.asistencias, 'juan 1');
  assert.equal(t.mvp, 'pedro');
  assert.equal(t.racha, '🔥 4 victorias seguidas');
});

test('resumen sin marcador confirmado y sin racha', () => {
  const t = T.normalizarTarjeta({ tipo: 'resumen_partido', goles_a_favor: null, goles_en_contra: null, racha: 2 });
  assert.equal(t.titular, 'Marcador por confirmar');
  assert.equal(t.desenlace, null);
  assert.equal(t.racha, null);
  assert.equal(t.goles, '');
});

test('empate y derrota', () => {
  assert.equal(T.normalizarTarjeta({ tipo: 'resumen_partido', goles_a_favor: 2, goles_en_contra: 2 }).titular, 'Empatamos 2-2');
  assert.equal(T.normalizarTarjeta({ tipo: 'resumen_partido', goles_a_favor: 0, goles_en_contra: 1 }).titular, 'Perdimos 0-1');
});

test('logro conocido y desconocido', () => {
  assert.equal(T.normalizarTarjeta({ tipo: 'logro', codigo: 'racha_3' }).titulo, 'Racha de 3');
  const raro = T.normalizarTarjeta({ tipo: 'logro', codigo: 'algo_nuevo' });
  assert.equal(raro.titulo, 'Logro del club');
  assert.equal(raro.emoji, '🏆');
});

test('una tarjeta que la app no conoce va como mensaje normal', () => {
  assert.equal(T.normalizarTarjeta({ tipo: 'encuesta' }), null);
  assert.equal(T.normalizarTarjeta(null), null);
  assert.equal(T.normalizarTarjeta('texto'), null);
});

test('la grilla pone primero los obtenidos y conserva todo el catálogo', () => {
  const g = T.grillaDeLogros([{ codigo: 'hat_trick', obtenido_at: '2026-12-01T20:00:00Z' }]);
  assert.equal(g.length, T.LOGROS.length);
  assert.equal(g[0].codigo, 'hat_trick');
  assert.equal(g[0].obtenido, true);
  assert.equal(g[1].obtenido, false);
});

test('el catálogo cubre los códigos que calcula el servidor', () => {
  const servidor = ['primera_victoria', 'racha_3', 'racha_5', 'invicto_5', 'partidos_10', 'partidos_25',
    'partidos_50', 'valla_invicta', 'goleada', 'hat_trick'];
  assert.deepEqual(T.LOGROS.map((l) => l.codigo).sort(), servidor.sort());
});

test('textoRacha arranca en 3', () => {
  assert.equal(T.textoRacha(2), null);
  assert.equal(T.textoRacha(3), '🔥 3 victorias seguidas');
});

test('en un empate de hora, el resumen va antes que sus logros; lo demás no se mueve', () => {
  const t = '2026-12-01T20:00:00.000Z';
  const ms = [
    { id: 'a', created_at: '2026-12-01T19:00:00.000Z' },
    { id: 'logro', created_at: t, tarjeta: { tipo: 'logro' } },
    { id: 'resumen', created_at: t, tarjeta: { tipo: 'resumen_partido' } },
    { id: 'b', created_at: '2026-12-01T21:00:00.000Z' },
  ];
  assert.deepEqual(T.ordenarEmpatesDeTarjetas(ms).map((m) => m.id), ['a', 'resumen', 'logro', 'b']);
  const sinTarjetas = [{ id: 1, created_at: t }, { id: 2, created_at: t }];
  assert.deepEqual(T.ordenarEmpatesDeTarjetas(sinTarjetas).map((m) => m.id), [1, 2]);
});
