/**
 * Los textos de ejemplo de los campos no usan nombres de personas.
 *
 * Regla de Vicente (2026-12-07): el campo «Tu nombre» del resumen de una
 * reserva traía «Vicente» de ejemplo, Editar perfil «Carlos Méndez»,
 * Administradores «@jorgetapia». Además de verse raro, se lee como si la
 * app ya tuviera el nombre de alguien. Un campo de nombre lleva su etiqueta
 * y queda en blanco; uno de usuario, «@usuario».
 *
 * La lista es de nombres y apellidos comunes en Chile: no atrapa todos,
 * pero sí el caso típico de escribir un nombre de ejemplo sin pensarlo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const NOMBRES = [
  'Vicente', 'Johan', 'Jorge', 'Carlos', 'Juan', 'Diego', 'Matías', 'Matias', 'Benjamín', 'Martín',
  'Pedro', 'José', 'Felipe', 'Tomás', 'Nicolás', 'Sebastián', 'Cristóbal', 'Ignacio', 'Camila',
  'Valentina', 'Sofía', 'Javiera', 'Catalina', 'Francisca', 'Fernanda', 'Constanza', 'María',
  'Méndez', 'Mendez', 'Tapia', 'González', 'Muñoz', 'Rojas', 'Díaz', 'Pérez', 'Soto', 'Silva',
  'Contreras', 'Morales', 'Bastías', 'Bastias',
];

function archivos(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : archivos(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}

test('ningún placeholder trae un nombre o apellido de persona', () => {
  const raiz = path.join(__dirname, '..', '..');
  const patron = new RegExp(`placeholder=\\{?["'\`][^"'\`]*\\b(${NOMBRES.join('|')})`, 'i');
  const hallados = [];
  for (const f of archivos(raiz)) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((linea, i) => {
      if (patron.test(linea)) hallados.push(`${path.relative(raiz, f)}:${i + 1}: ${linea.trim()}`);
    });
  }
  assert.deepEqual(hallados, [], `Ejemplos con nombres de persona:\n${hallados.join('\n')}`);
});
