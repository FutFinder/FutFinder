/**
 * La lista de jugadores habla como el resto de la app y dice algo útil.
 *
 * Revisión como jugador (2026-11-30, prioridad media):
 *   - Cada jugador decía «Trust 75», mientras toda la app dice «TrueScore».
 *     Lo mismo la etiqueta de mínimo de las tarjetas de partido
 *     («Trust 50+»).
 *   - Cada fila mostraba sólo el usuario y el puntaje: para buscar a quién
 *     invitar sirve más la posición. `buscar_jugadores` ya la trae.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '../..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');

test('ninguna etiqueta escribe «Trust» a mano', () => {
  for (const f of [['screens', 'PartidosScreen.js'], ['components', 'partidos', 'PartidoCard.js']]) {
    const src = leer(...f);
    assert.ok(!/`Trust \$\{/.test(src), `${f.join('/')} todavía escribe «Trust» a mano`);
  }
  assert.match(leer('screens', 'PartidosScreen.js'), /`\$\{nombreTS\} \$\{p\.trust_score \?\? '—'\}`/);
  assert.match(leer('components', 'partidos', 'PartidoCard.js'), /`\$\{nombreTS\} \$\{match\.min_trust_score\}\+`/);
});

test('cada jugador muestra su posición', () => {
  assert.match(leer('screens', 'PartidosScreen.js'), /etiquetaPosiciones\(p\.posicion_preferida\)/);
});
