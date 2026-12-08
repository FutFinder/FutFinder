const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const B = require('../barraDePestanas.js');

/**
 * La barra de pestañas es absoluta y el «+» sobresale por arriba. En un
 * teléfono de 375×812 «Publicar un partido» quedaba detrás del «+» porque la
 * pestaña Partidos dejaba 46 px al final del scroll.
 */
test('el espacio de abajo cubre la barra, el «+» y el área segura', () => {
  assert.ok(B.espacioBajoLaBarra(0) > B.ALTO_BARRA + B.SOBRESALE_CREAR);
  assert.equal(B.espacioBajoLaBarra(34) - B.espacioBajoLaBarra(0), 34);
  assert.equal(B.espacioBajoLaBarra(undefined), B.espacioBajoLaBarra(0));
});

test('la barra y la pestaña Partidos usan la misma medida', () => {
  const leer = (r) => fs.readFileSync(path.join(__dirname, '..', '..', r), 'utf8');
  assert.match(leer('navigation/MainTabs.js'), /height: ALTO_BARRA \+ insets\.bottom/);
  assert.match(leer('screens/PartidosScreen.js'), /paddingBottom: espacioBajoLaBarra\(insets\.bottom\)/);
});
