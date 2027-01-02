const test = require('node:test');
const assert = require('node:assert/strict');

const {
  contarReservas, cuandoSePaga, csvDelMes, csvDeLiquidacion, fechaBreve, fechaChile, fechaDePago, mesActual, moverDia, moverMes, nombreDelMes,
  pesos, semanaDe, textoDeLinea,
} = require('../liquidaciones.js');

test('las fechas se leen en español', () => {
  assert.equal(fechaDePago('2027-01-14'), 'jueves 14 de enero');
  assert.equal(fechaBreve('2027-01-04'), 'Lun 4 ene');
  assert.equal(fechaBreve(null), '');
  assert.equal(semanaDe({ desde: '2027-01-04', hasta: '2027-01-10' }), 'Semana del 4 al 10 de enero');
  assert.equal(semanaDe({ desde: '2026-12-28', hasta: '2027-01-03' }), 'Semana del 28 de diciembre al 3 de enero');
});

test('el día de una transferencia es el de Chile, no el de UTC', () => {
  assert.equal(fechaChile('2027-01-15T01:30:00+00:00'), '2027-01-14');
  assert.equal(fechaChile(null), '');
});

test('los montos negativos llevan el signo adelante', () => {
  assert.equal(pesos(-28861), '−$28.861');
  assert.equal(pesos(0), '$0');
  assert.equal(contarReservas(1), '1 reserva');
  assert.equal(contarReservas(2), '2 reservas');
});

test('los meses pasan de año', () => {
  assert.equal(mesActual(new Date(2027, 0, 31)), '2027-01-01');
  assert.equal(moverMes('2027-01-01', -1), '2026-12-01');
  assert.equal(moverMes('2026-12-01', 1), '2027-01-01');
  assert.equal(nombreDelMes('2026-12-01'), 'Diciembre de 2026');
});

const RESERVA = { tipo: 'reserva', fecha: '2027-01-04', hora: '20:00', cancha: 'Cancha 1', base: 30000, descuento: 1139, monto: 28861 };
const AJUSTE = { ...RESERVA, tipo: 'ajuste', base: -30000, descuento: -1139, monto: -28861, motivo: 'La cancha estaba cerrada' };

test('una línea dice precio y descuento; un ajuste, su motivo', () => {
  assert.deepEqual(textoDeLinea(RESERVA), { titulo: 'Lun 4 ene · 20:00', detalle: 'Cancha 1 · $30.000 − $1.139' });
  assert.match(textoDeLinea(AJUSTE).detalle, /Se anuló después de pagada: La cancha estaba cerrada/);
});

test('el archivo del pago cuadra y no deja que un nombre se ejecute como fórmula', () => {
  const csv = csvDeLiquidacion({
    complejo: '=HYPERLINK("x")', numero: 7, desde: '2027-01-04', hasta: '2027-01-10', estado: 'pagada', transferida_el: '2027-01-14',
    fecha_pago: '2027-01-14', operacion: '48213', base: 0, descuento: 0, neto: 0, lineas: [RESERVA, AJUSTE],
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /Recinto;"'=HYPERLINK\(""x""\)"/);
  assert.match(csv, /2027-01-04;20:00;Cancha 1;Reserva;30000;-1139;28861;/);
  // Los montos negativos siguen siendo números: se pueden sumar.
  assert.match(csv, /Ajuste;-30000;1139;-28861;La cancha/);
});

test('el resumen del mes trae boletas, facturas, transferencias y dinero de terceros', () => {
  const csv = csvDelMes({
    mes: '2027-01', cargos: [{ dia: '2027-01-04', recinto: 'A', fecha: '2027-01-05', tipo: 'devuelto', cargo: -1500, reserva_id: 'r' }],
    cargos_cobrados: 4500, cargos_devueltos: 1500, descuentos: [{ recinto: 'A', rut: '76543210-3', razon_social: 'A SpA', correo: 'a@a.cl', descuento: 1139, transferido: 28861 }],
    pagos: [{ dia: '2027-01-14', numero: 7, recinto: 'A', base: 30000, descuento: 1139, neto: 28861, operacion: '48213' }],
    terceros_recibido: 90000, terceros_devuelto: 30000, transferido: 28861, pendiente: 28861,
  });
  for (const t of ['Devuelto;-1500', 'Total;;;;3000', '76.543.210-3', '2027-01-14;7;A;30000;1139;28861;48213', 'Pendiente de transferir al cierre;28861']) {
    assert.ok(csv.includes(t), t);
  }
});

test('al recinto no se le promete un día si su pago está detenido', () => {
  const l = { estado: 'por_pagar', fecha_pago: '2027-01-14', cuenta_confirmada: false };
  assert.match(cuandoSePaga(l), /Detenido/);
  assert.match(cuandoSePaga({ ...l, cuenta_confirmada: true }), /jueves 14 de enero/);
  // Ya saliendo del banco, cambiar la cuenta no lo detiene.
  assert.match(cuandoSePaga({ ...l, estado: 'transfiriendo' }), /jueves 14 de enero/);
});

test('moverDia cruza el año y el cambio de hora', () => {
  assert.equal(moverDia('2027-01-01', -1), '2026-12-31');
  assert.equal(moverDia('2026-09-05', 1), '2026-09-06');
});
