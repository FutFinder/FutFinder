const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../matchRules.js');
const N = require('../../utils/nivelClub.js');

/**
 * El formulario ofrece exactamente lo que acepta `matches_nivel_check`
 * (migración 217): un valor de más hace fallar la publicación, uno de menos
 * deja un nivel sin poder elegirse. Son los cinco de `clubs.nivel` (199).
 */
const MIGRACION = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'supabase', 'migrations', '217_cinco_niveles_de_partido.sql'),
  'utf8',
);

test('el formulario ofrece exactamente los niveles que acepta matches_nivel_check', () => {
  const check = MIGRACION.match(/check \(nivel in \(([^)]*)\)\)/);
  assert.ok(check, 'la 217 define el CHECK');
  const delCheck = check[1].split(',').map((v) => v.trim().replace(/'/g, ''));
  assert.deepEqual(R.NIVELES.map((n) => n.value), delCheck);
  assert.deepEqual(delCheck, N.NIVELES_CLUB.map((n) => n.value));
});

test('cada nivel se lee con su nombre, con tilde donde va', () => {
  assert.equal(R.nivelLabel('amateur'), 'Amateur');
  assert.equal(R.nivelLabel('elite'), 'Élite');
  for (const n of R.NIVELES) assert.ok(n.desc, `${n.value} sin descripción`);
});

test('el nombre del nivel sale de un solo lugar', () => {
  const leer = (r) => fs.readFileSync(path.join(__dirname, '..', '..', r), 'utf8');
  for (const archivo of ['components/home/MatchCard.js', 'components/MatchPreviewSheet.js', 'screens/PartidosScreen.js']) {
    const fuente = leer(archivo);
    assert.match(fuente, /import \{[^}]*nivelLabel[^}]*\} from '[./]+services\/matchRules'/, archivo);
    assert.doesNotMatch(fuente, /recreativo: 'Recreativo'/, `${archivo} repite las etiquetas`);
  }
});

test('el desafío entre clubes sigue ofreciendo sólo los tres de su CHECK (156)', () => {
  assert.deepEqual(R.NIVELES_DESAFIO.map((n) => n.value), ['recreativo', 'intermedio', 'competitivo']);
  const leer = (r) => fs.readFileSync(path.join(__dirname, '..', '..', r), 'utf8');
  assert.match(leer('screens/ClubProposalScreen.js'), /NIVELES_DESAFIO\.map/);
  assert.match(leer('services/clubChallengeRules.js'), /NIVELES_DESAFIO\.some/);
});
