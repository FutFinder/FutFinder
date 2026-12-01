/**
 * El perfil del jugador admite Fútbol 5, igual que partidos (183) y clubes
 * (195, 197 y 201).
 *
 * Pendiente de la revisión como jugador (2026-12-01): el perfil sólo ofrecía
 * Fútbol 7, Fútbol 11 y «ambos», aunque ya se publicaban partidos de Fútbol 5
 * y los clubes podían jugar varias modalidades. Ahora el perfil usa el mismo
 * vocabulario que el club (una o varias de 5 · 7 · 11, guardadas con un valor
 * canónico en la misma columna de texto) y la migración 206 amplía el `check`
 * de `profiles.modalidad` a esos mismos valores.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  OPCIONES_MODALIDAD,
  esModalidadValida,
  modalidadInline,
  playerBadges,
  alternarModalidad,
  modalidadesDe,
} = require('../playerMeta.js');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('el perfil ofrece Fútbol 5, 7 y 11 por separado', () => {
  assert.deepEqual(
    OPCIONES_MODALIDAD.map((o) => o.value),
    ['futbol5', 'futbol7', 'futbol11']
  );
});

test('se puede marcar más de una y se guarda el valor canónico', () => {
  let v = alternarModalidad(null, 'futbol5');
  assert.equal(v, 'futbol5');
  v = alternarModalidad(v, 'futbol7');
  assert.equal(v, 'futbol5_7');
  v = alternarModalidad(v, 'futbol11');
  assert.equal(v, 'futbol5_7_11');
  assert.deepEqual(modalidadesDe(v), ['futbol5', 'futbol7', 'futbol11']);
  assert.equal(alternarModalidad('futbol5', 'futbol5'), null, 'sin ninguna queda sin modalidad');
});

test('los valores que ya existen siguen siendo válidos y se leen igual', () => {
  // `ambos` es lo que tienen guardado los perfiles de hoy (7 y 11).
  assert.ok(esModalidadValida('ambos'));
  assert.deepEqual(modalidadesDe('ambos'), ['futbol7', 'futbol11']);
  assert.ok(esModalidadValida('futbol5'));
  assert.ok(!esModalidadValida('futbol9'));
});

test('el perfil muestra la modalidad en línea y sin ella dice «Sin modalidad»', () => {
  assert.equal(modalidadInline('futbol5'), 'Fútbol 5');
  assert.equal(modalidadInline('ambos'), 'Fútbol 7, 11');
  assert.equal(modalidadInline('futbol5_7_11'), 'Fútbol 5, 7, 11');
  assert.equal(modalidadInline(null), 'Sin modalidad');
  const chip = playerBadges({ modalidad: 'futbol5' }).find((b) => b.key === 'mod');
  assert.equal(chip.label, 'FÚTBOL 5');
});

test('Editar perfil marca varias modalidades, como crear y editar club', () => {
  const pantalla = leer('src/screens/EditProfileScreen.js');
  assert.match(pantalla, /modalidadesDe\(modalidad\)\.includes\(op\.value\)/);
  assert.match(pantalla, /setModalidad\(alternarModalidad\(modalidad, op\.value\)\)/);
});

test('la base acepta exactamente las mismas modalidades que el perfil', () => {
  const sql = leer('supabase/migrations/206_futbol5_en_el_perfil.sql');
  const check = sql.match(/profiles_modalidad_check\s+check\s*\(([^;]+)\);/i);
  assert.ok(check, 'la 206 redefine profiles_modalidad_check');
  const enLaBase = [...check[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]).sort();
  const enLaApp = ['futbol5', 'futbol7', 'futbol11', 'futbol5_7', 'futbol5_11', 'ambos', 'futbol5_7_11']
    .filter(esModalidadValida)
    .sort();
  assert.deepEqual(enLaBase, enLaApp);
  assert.equal(enLaApp.length, 7);
});
