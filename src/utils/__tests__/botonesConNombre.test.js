/**
 * Un botón que es sólo un ícono no le dice nada a quien usa VoiceOver o
 * TalkBack: se anuncia «botón», o ni eso. Tiene que llevar `accessibilityLabel`.
 *
 * Se ejecuta con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..', '..');

function archivos(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : archivos(ruta);
    return e.name.endsWith('.js') && !e.name.includes('Gallery') ? [ruta] : [];
  });
}

/** Dónde termina la etiqueta de apertura: el `>` fuera de llaves y de `=>`. */
function finDeApertura(texto, desde) {
  let nivel = 0;
  for (let i = desde; i < texto.length; i++) {
    if (texto[i] === '{') nivel++;
    else if (texto[i] === '}') nivel--;
    else if (texto[i] === '>' && nivel === 0) return i;
  }
  return texto.length;
}

/**
 * Con texto pero sin `accessibilityRole`: el lector lee la palabra y no dice
 * que se puede tocar, y en la web no se llega con el teclado. Los que envuelven
 * otro botón (el fondo de una hoja, una tarjeta con acciones) se quedan sin
 * papel a propósito: un botón dentro de otro no es válido en la web.
 */
function botonesSinPapel(texto) {
  const faltan = [];
  for (const m of texto.matchAll(/<(Pressable|TouchableOpacity)\b/g)) {
    const fin = finDeApertura(texto, m.index + m[0].length);
    const apertura = texto.slice(m.index, fin);
    if (texto[fin - 1] === '/' || !apertura.includes('onPress') || apertura.includes('{...')) continue;
    // `accessible` a secas es de quien vive dentro de otro botón (ClubExplorerCard).
    if (/accessibilityRole|\baccessible\b|\brole=/.test(apertura)) continue;
    const cuerpo = texto.slice(fin + 1, texto.indexOf(`</${m[1]}>`, fin));
    if (/<(Pressable|TouchableOpacity|TextInput|IconButton|Button)\b/.test(cuerpo)) continue;
    faltan.push(texto.slice(0, m.index).split('\n').length);
  }
  return faltan;
}

function botonesMudos(texto) {
  const mudos = [];
  for (const m of texto.matchAll(/<(Pressable|TouchableOpacity)\b/g)) {
    const fin = finDeApertura(texto, m.index + m[0].length);
    const apertura = texto.slice(m.index, fin);
    // `/>` es un fondo que cierra la hoja, y `{...props}` trae lo suyo.
    if (texto[fin - 1] === '/' || !apertura.includes('onPress') || apertura.includes('{...')) continue;
    if (apertura.includes('accessibilityLabel')) continue;
    const cuerpo = texto.slice(fin + 1, texto.indexOf(`</${m[1]}>`, fin));
    // `{content}` y `{children}`: el texto viene en una variable.
    if (cuerpo.includes('<Text') || cuerpo.includes('children') || /^\s*\{\w+\}\s*$/.test(cuerpo)) continue;
    mudos.push(texto.slice(0, m.index).split('\n').length);
  }
  return mudos;
}

test('ningún botón de sólo ícono queda sin nombre', () => {
  const faltan = archivos(RAIZ).flatMap((f) => botonesMudos(fs.readFileSync(f, 'utf8'))
    .map((linea) => `${path.relative(RAIZ, f)}:${linea}`));
  assert.deepEqual(faltan, []);
});

test('la guarda sí ve un botón mudo', () => {
  assert.deepEqual(botonesMudos('<Pressable onPress={() => x()}>\n<X />\n</Pressable>'), [1]);
  assert.deepEqual(botonesMudos('<Pressable onPress={x} accessibilityLabel="Cerrar"><X /></Pressable>'), []);
});

test('todo lo que se toca se anuncia como botón', () => {
  const faltan = archivos(RAIZ).flatMap((f) => botonesSinPapel(fs.readFileSync(f, 'utf8'))
    .map((linea) => `${path.relative(RAIZ, f)}:${linea}`));
  assert.deepEqual(faltan, []);
});

test('la guarda sí ve un botón sin papel', () => {
  assert.deepEqual(botonesSinPapel('<Pressable onPress={x}><Text>Listo</Text></Pressable>'), [1]);
  assert.deepEqual(botonesSinPapel('<Pressable accessibilityRole="button" onPress={x}><Text>Listo</Text></Pressable>'), []);
  assert.deepEqual(botonesSinPapel('<Pressable onPress={x}><Pressable accessibilityRole="tab" onPress={y}><A /></Pressable></Pressable>'), []);
});
