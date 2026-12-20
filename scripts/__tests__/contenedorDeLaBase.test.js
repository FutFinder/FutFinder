const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const cargar = () => import('../contenedorDeLaBase.mjs');

test('con otro proyecto levantado se elige la base de FutFinder, no la primera', async () => {
  const { elegirContenedor } = await cargar();
  assert.equal(
    elegirContenedor(['supabase_db_sistema-restaurante', 'supabase_db_futfinder-local']),
    'supabase_db_futfinder-local',
  );
});

test('con uno solo se usa ése, y lo pedido a mano manda', async () => {
  const { elegirContenedor } = await cargar();
  assert.equal(elegirContenedor(['supabase_db_repo']), 'supabase_db_repo');
  assert.equal(elegirContenedor(['supabase_db_futfinder'], 'otro'), 'otro');
});

test('con varios y ninguno de FutFinder no se adivina', async () => {
  const { elegirContenedor } = await cargar();
  assert.equal(elegirContenedor(['supabase_db_a', 'supabase_db_b']), null);
  assert.equal(elegirContenedor([]), null);
});

test('los dos scripts que escriben en la base usan la misma regla', () => {
  for (const f of ['construir-base.mjs', 'correr-arneses.mjs']) {
    const codigo = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(codigo, /elegirContenedor\(/, f);
  }
});
