/**
 * Toda opacidad que se escribe en un `className` tiene que existir en la web.
 *
 * EL FALLO (2026-11-30, revisión como jugador): los títulos de sección del
 * Inicio («MI CLUB», «REPUTACIÓN», «PARTIDOS CERCA DE TI») se veían negros
 * sobre el fondo oscuro, casi invisibles. Usaban `text-white/42`, y Tailwind
 * sólo trae las opacidades de 5 en 5: `/42` no generaba CSS y el color caía
 * al negro por defecto. Lo mismo pasaba en silencio con unas treinta clases
 * más (`border-white/8` dibujaba un borde negro, `bg-white/4` quedaba
 * transparente). En el teléfono nativo NativeWind sí las entendía, así que
 * nadie lo veía al revisar ahí.
 *
 * Se arregla en la configuración (`theme.extend.opacity` de 0 a 100), y esta
 * prueba exige que toda opacidad usada en `src/` esté definida.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.resolve(__dirname, '../../..');
const config = require(path.join(RAIZ, 'tailwind.config.js'));

/** Las de Tailwind por defecto: de 5 en 5, más 0 y 100. */
const DE_FABRICA = new Set([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100].map(String));

function archivos(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : archivos(p);
    return /\.(js|jsx|ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

test('toda opacidad de un className existe en la configuración', () => {
  const definidas = new Set([...DE_FABRICA, ...Object.keys(config.theme?.extend?.opacity || {})]);
  const faltan = [];
  for (const f of archivos(path.join(RAIZ, 'src'))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:text|bg|border|ring|divide|from|to|via|placeholder|shadow)-[a-z-]+\/(\d+)\b/g)) {
      if (!definidas.has(m[1])) faltan.push(`${path.relative(RAIZ, f)}: ${m[0]}`);
    }
  }
  assert.deepEqual(faltan, [], `opacidades que en la web no generan CSS:\n${faltan.join('\n')}`);
});

test('la escala de opacidad cubre de 0 a 100 con su valor real', () => {
  const op = config.theme?.extend?.opacity || {};
  for (const n of [4, 8, 12, 42, 99]) assert.equal(op[String(n)], String(n / 100), `falta /${n}`);
});
