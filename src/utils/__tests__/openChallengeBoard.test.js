/**
 * Pruebas del tablero abierto de desafíos (migración 112).
 *
 * QUÉ SE FIJA ACÁ:
 *   · `parseFechaHora` acepta sólo fechas y horas reales, futuras exigidas
 *     aparte por `borradorListo`.
 *   · `ordenarPublicaciones` no muestra las de otra modalidad, deja sin
 *     distancia al final en vez de tratarlas como "0 km", y ordena por fecha
 *     próxima cuando se pide — nunca por nivel, que no existe.
 *   · `cierraEnLabel` usa el mismo plazo de 7 días que el desafío 1 a 1.
 *   · `esCerca` no marca «Cerca» sin distancia conocida.
 *   · `cierraPronto` marca urgencia sólo dentro de las 24 h antes de expirar.
 *   · `dentroDeHorario`/región/comuna en `ordenarPublicaciones` filtran con
 *     datos reales del club y de la fecha propuesta, nunca inventados.
 *   · `contarFiltrosActivos` no cuenta el orden, sólo lo que reduce la lista.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseFechaHora,
  formatFecha,
  formatHora,
  cierraEnLabel,
  esCerca,
  cierraPronto,
  dentroDeHorario,
  contarFiltrosActivos,
  borradorListo,
  ordenarPublicaciones,
} = require('../openChallengeBoard.js');

test('parseFechaHora: una fecha y hora válidas se interpretan bien', () => {
  const d = parseFechaHora('25/12/2026', '20:30');
  assert.ok(d instanceof Date);
  assert.equal(d.getDate(), 25);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getHours(), 20);
  assert.equal(d.getMinutes(), 30);
});

test('parseFechaHora: rechaza una fecha inexistente (31 de febrero)', () => {
  assert.equal(parseFechaHora('31/02/2026', '20:00'), null);
});

test('parseFechaHora: rechaza formato incompleto o vacío', () => {
  assert.equal(parseFechaHora('', ''), null);
  assert.equal(parseFechaHora('25/12/2026', ''), null);
  assert.equal(parseFechaHora('2026', '20:00'), null);
});

test('parseFechaHora: lee la hora sin los dos puntos, y no adivina una a medias', () => {
  for (const h of ['2130', '21.30', ' 21:30 ']) {
    const d = parseFechaHora('25/12/2026', h);
    assert.equal(formatHora(d), '21:30', h);
  }
  assert.equal(formatHora(parseFechaHora('25/12/2026', '930')), '09:30');
  assert.equal(parseFechaHora('25/12/2026', '21'), null);
  assert.equal(parseFechaHora('25/12/2026', '2170'), null);
  assert.equal(parseFechaHora('25/12/2026', '21:3'), null);
});

test('parseFechaHora: rechaza mes u hora fuera de rango', () => {
  assert.equal(parseFechaHora('10/13/2026', '20:00'), null);
  assert.equal(parseFechaHora('10/10/2026', '25:00'), null);
});

test('formatFecha/formatHora: ida y vuelta con parseFechaHora', () => {
  const original = new Date(2026, 5, 3, 9, 5);
  const d = parseFechaHora(formatFecha(original), formatHora(original));
  assert.equal(formatFecha(d), '03/06/2026');
  assert.equal(formatHora(d), '09:05');
});

test('borradorListo: fecha futura válida está lista', () => {
  const ahora = new Date(2026, 0, 1, 12, 0);
  const listo = borradorListo({ fechaStr: '02/01/2026', horaStr: '10:00' }, ahora);
  assert.equal(listo, true);
});

test('borradorListo: fecha pasada no está lista', () => {
  const ahora = new Date(2026, 0, 10, 12, 0);
  const listo = borradorListo({ fechaStr: '01/01/2026', horaStr: '10:00' }, ahora);
  assert.equal(listo, false);
});

test('borradorListo: fecha inválida no está lista', () => {
  assert.equal(borradorListo({ fechaStr: '', horaStr: '' }), false);
});

test('ordenarPublicaciones: filtra por modalidad cuando se pide', () => {
  const rows = [
    { modalidad: 'futbol7', distanciaKm: 1 },
    { modalidad: 'futbol11', distanciaKm: 2 },
  ];
  const out = ordenarPublicaciones(rows, { modalidad: 'futbol7' });
  assert.equal(out.length, 1);
  assert.equal(out[0].modalidad, 'futbol7');
});

test('ordenarPublicaciones: sin modalidad, no filtra nada', () => {
  const rows = [{ modalidad: 'futbol7' }, { modalidad: 'futbol11' }];
  assert.equal(ordenarPublicaciones(rows, {}).length, 2);
});

test('ordenarPublicaciones: "cerca" ordena por distancia ascendente', () => {
  const rows = [
    { id: 'a', distanciaKm: 8.1 },
    { id: 'b', distanciaKm: 1.1 },
    { id: 'c', distanciaKm: 4.6 },
  ];
  const out = ordenarPublicaciones(rows, { sort: 'cerca' });
  assert.deepEqual(out.map((r) => r.id), ['b', 'c', 'a']);
});

test('ordenarPublicaciones: sin distancia conocida va al final, no se trata como 0 km', () => {
  const rows = [
    { id: 'sin-dato', distanciaKm: null },
    { id: 'lejos', distanciaKm: 10 },
    { id: 'cerca', distanciaKm: 1 },
  ];
  const out = ordenarPublicaciones(rows, { sort: 'cerca' });
  assert.deepEqual(out.map((r) => r.id), ['cerca', 'lejos', 'sin-dato']);
});

test('ordenarPublicaciones: "pronto" ordena por fecha propuesta más próxima', () => {
  const rows = [
    { id: 'tarde', fecha_propuesta: '2026-09-20T20:00:00Z' },
    { id: 'pronto', fecha_propuesta: '2026-09-16T20:00:00Z' },
    { id: 'media', fecha_propuesta: '2026-09-18T20:00:00Z' },
  ];
  const out = ordenarPublicaciones(rows, { sort: 'pronto' });
  assert.deepEqual(out.map((r) => r.id), ['pronto', 'media', 'tarde']);
});

test('ordenarPublicaciones: no revienta con lista vacía o ausente', () => {
  assert.deepEqual(ordenarPublicaciones([], {}), []);
  assert.deepEqual(ordenarPublicaciones(undefined, {}), []);
});

test('ordenarPublicaciones: filtra por región/comuna del club (dato real, ya registrado)', () => {
  const rows = [
    { id: 'a', club: { region: 'Región Metropolitana de Santiago', comuna: 'Maipú' } },
    { id: 'b', club: { region: 'Región de Valparaíso', comuna: 'Viña del Mar' } },
  ];
  assert.deepEqual(
    ordenarPublicaciones(rows, { region: 'Región de Valparaíso' }).map((r) => r.id),
    ['b']
  );
  assert.deepEqual(ordenarPublicaciones(rows, { comuna: 'Maipú' }).map((r) => r.id), ['a']);
});

test('ordenarPublicaciones: filtra por horario cuando el rango no es el completo', () => {
  const rows = [
    { id: 'tarde', fecha_propuesta: '2026-09-20T22:00:00' },
    { id: 'temprano', fecha_propuesta: '2026-09-20T09:00:00' },
  ];
  const out = ordenarPublicaciones(rows, { fromHour: 18, toHour: 23 });
  assert.deepEqual(out.map((r) => r.id), ['tarde']);
});

test('dentroDeHorario: rango completo 0–23 nunca descarta', () => {
  assert.equal(dentroDeHorario('2026-09-20T03:00:00'), true);
});

test('dentroDeHorario: respeta ambos bordes del rango', () => {
  assert.equal(dentroDeHorario('2026-09-20T18:00:00', 18, 20), true);
  assert.equal(dentroDeHorario('2026-09-20T20:00:00', 18, 20), true);
  assert.equal(dentroDeHorario('2026-09-20T21:00:00', 18, 20), false);
  assert.equal(dentroDeHorario('2026-09-20T17:00:00', 18, 20), false);
});

test('dentroDeHorario: fecha inválida no descarta la fila', () => {
  assert.equal(dentroDeHorario('no-es-una-fecha', 18, 20), true);
});

test('contarFiltrosActivos: cuenta modalidad, región, comuna y horario acotado', () => {
  assert.equal(contarFiltrosActivos({}), 0);
  assert.equal(contarFiltrosActivos({ modalidad: 'futbol7' }), 1);
  assert.equal(
    contarFiltrosActivos({ modalidad: 'futbol7', region: 'Región de Valparaíso', comuna: 'Viña del Mar' }),
    3
  );
  assert.equal(contarFiltrosActivos({ fromHour: 18, toHour: 23 }), 1);
  assert.equal(contarFiltrosActivos({ fromHour: 0, toHour: 23 }), 0);
});

test('cierraEnLabel: recién publicada, cierra en 7 días', () => {
  const ahora = new Date('2026-09-16T12:00:00Z');
  const label = cierraEnLabel({ created_at: '2026-09-16T12:00:00Z' }, ahora);
  assert.equal(label, 'Cierra en 7 días');
});

test('cierraEnLabel: a horas de expirar, avisa en horas', () => {
  const ahora = new Date('2026-09-22T20:00:00Z');
  const label = cierraEnLabel({ created_at: '2026-09-16T12:00:00Z' }, ahora); // vence 23/09 12:00
  assert.match(label, /^Cierra en \d+ h/);
});

test('cierraEnLabel: pasado el plazo, dice Expiró', () => {
  const ahora = new Date('2026-09-25T12:00:00Z');
  assert.equal(cierraEnLabel({ created_at: '2026-09-16T12:00:00Z' }, ahora), 'Expiró');
});

test('cierraEnLabel: fecha inválida no revienta', () => {
  assert.equal(cierraEnLabel({ created_at: null }), '');
  assert.equal(cierraEnLabel({ created_at: 'no-es-una-fecha' }), '');
});

test('cierra al llegar el partido si es antes de los 7 días', () => {
  const ahora = new Date('2026-09-16T12:00:00Z');
  const pub = (fecha) => ({ created_at: '2026-09-16T12:00:00Z', fecha_propuesta: fecha });
  assert.equal(cierraEnLabel(pub('2026-09-21T12:00:00Z'), ahora), 'Cierra en 5 días');
  assert.equal(cierraEnLabel(pub('2026-10-21T12:00:00Z'), ahora), 'Cierra en 7 días');
  assert.equal(cierraEnLabel(pub('2026-09-16T11:00:00Z'), ahora), 'Expiró');
  assert.equal(cierraEnLabel(pub('ilegible'), ahora), 'Cierra en 7 días');
  assert.equal(cierraPronto(pub('2026-09-17T09:00:00Z'), ahora), true);
});

test('esCerca: dentro del umbral es cerca, fuera no', () => {
  assert.equal(esCerca(1.1), true);
  assert.equal(esCerca(5), true);
  assert.equal(esCerca(5.1), false);
  assert.equal(esCerca(20), false);
});

test('esCerca: sin distancia conocida, nunca es cerca', () => {
  assert.equal(esCerca(null), false);
  assert.equal(esCerca(undefined), false);
  assert.equal(esCerca(NaN), false);
});

test('cierraPronto: a horas de expirar, es urgente', () => {
  const ahora = new Date('2026-09-22T20:00:00Z');
  assert.equal(cierraPronto({ created_at: '2026-09-16T12:00:00Z' }, ahora), true);
});

test('cierraPronto: recién publicada, no es urgente', () => {
  const ahora = new Date('2026-09-16T12:00:00Z');
  assert.equal(cierraPronto({ created_at: '2026-09-16T12:00:00Z' }, ahora), false);
});

test('cierraPronto: ya expiró, no es "urgente" (ya cerró)', () => {
  const ahora = new Date('2026-09-25T12:00:00Z');
  assert.equal(cierraPronto({ created_at: '2026-09-16T12:00:00Z' }, ahora), false);
});

test('cierraPronto: fecha inválida no revienta', () => {
  assert.equal(cierraPronto({ created_at: null }), false);
  assert.equal(cierraPronto({ created_at: 'no-es-una-fecha' }), false);
});
