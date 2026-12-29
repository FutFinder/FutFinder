/**
 * Cambiar de día en «Fecha y horario» dejaba la pantalla girando para siempre:
 * el refresco de «al volver» dependía de la fecha, corría también al tocar un
 * día y le quitaba el turno a la carga, que ya nunca apagaba `loading`.
 *
 * Se ejecuta con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'screens', 'FechaHoraScreen.js'), 'utf8');

test('el refresco de «al volver» no corre al cambiar de día', () => {
  const foco = src.match(/useFocusEffect\(useCallback\(\(\) => \{[\s\S]*?\}, (\[[^\]]*\])\)\)/);
  assert.ok(foco, 'no se encontró el useFocusEffect');
  assert.equal(foco[1], '[]');
});

test('el refresco no le quita el turno a una carga en curso', () => {
  const cuerpo = src.slice(src.indexOf('const refrescar = useCallback'));
  const guarda = cuerpo.indexOf('cargandoRef.current) return');
  assert.ok(guarda > 0 && guarda < cuerpo.indexOf('++loadTokenRef.current'));
});
