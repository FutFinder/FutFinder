const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../matchRules.js');

/**
 * `matches_nivel_check` (producción, 2026-12-08) acepta sólo
 * recreativo / intermedio / competitivo. Ofrecer un valor más en el
 * formulario hace fallar la publicación: si el CHECK cambia, cambian los dos
 * a la vez.
 */
test('el formulario ofrece exactamente los niveles que acepta matches_nivel_check', () => {
  assert.deepEqual(R.NIVELES.map((n) => n.value), ['recreativo', 'intermedio', 'competitivo']);
});

test('el nombre del nivel sale de un solo lugar', () => {
  const leer = (r) => fs.readFileSync(path.join(__dirname, '..', '..', r), 'utf8');
  for (const archivo of ['components/home/MatchCard.js', 'components/MatchPreviewSheet.js', 'screens/PartidosScreen.js']) {
    const fuente = leer(archivo);
    assert.match(fuente, /import \{[^}]*nivelLabel[^}]*\} from '[./]+services\/matchRules'/, archivo);
    assert.doesNotMatch(fuente, /recreativo: 'Recreativo'/, `${archivo} repite las etiquetas`);
  }
});
