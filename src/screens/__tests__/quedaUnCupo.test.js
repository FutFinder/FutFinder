/**
 * «Quedan 1 cupo»: el sustantivo iba en singular y el verbo no (visto en la
 * app al tomar el penúltimo cupo de un partido, 2026-12-26).
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../..');
const archivos = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.name === '__tests__') return [];
  const p = path.join(dir, e.name);
  return e.isDirectory() ? archivos(p) : p.endsWith('.js') ? [p] : [];
});

test('el verbo concuerda con el número de cupos', () => {
  const malos = archivos(SRC).filter((f) =>
    /(?<!te )quedan \$\{(libres|faltan|cuposRestantes|quedan)\}/i.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(malos.map((f) => path.relative(SRC, f)), []);
});
