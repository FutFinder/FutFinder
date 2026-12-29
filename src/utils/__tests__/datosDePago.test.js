const test = require('node:test');
const assert = require('node:assert');
const {
  normalizarRut, formatearRut, problemasDeDatosPago, textoEstadoPago, BANCOS, textoTransferencia,
} = require('../datosDePago.js');
const { desgloseComision, resumenDelPanel } = require('../recintoAgenda.js');
const { textoDineroDelDia } = require('../recintoPantallas.js');

const BUENOS = {
  rut: '76.543.210-3', razonSocial: 'Recinto de Prueba SpA', correo: 'pagos@recinto.test',
  banco: 'Banco de Chile', tipoCuenta: 'corriente', numeroCuenta: '1234567890',
};

test('normalizarRut: puntos, espacios, sin guion y k minúscula son el mismo RUT', () => {
  for (const r of ['76.543.210-3', '765432103', ' 76543210-3 ']) assert.equal(normalizarRut(r), '76543210-3');
  assert.equal(normalizarRut('76.543.210-4'), null);
  assert.equal(normalizarRut(''), null);
  assert.equal(normalizarRut(null), null);
  // Módulo 11 con resto 1 → k; con resto 0 → 0.
  assert.equal(normalizarRut('10.000.013-K'), '10000013-k');
});

test('formatearRut: con puntos y guion, y deja en paz lo incompleto', () => {
  assert.equal(formatearRut('765432103'), '76.543.210-3');
  assert.equal(formatearRut('76543210-3'), '76.543.210-3');
  assert.equal(formatearRut('765'), '765');
});

test('problemasDeDatosPago: dice cada campo que falta y nada cuando está completo', () => {
  assert.deepEqual(problemasDeDatosPago(BUENOS), {});
  assert.deepEqual(Object.keys(problemasDeDatosPago({})).sort(),
    ['banco', 'correo', 'numeroCuenta', 'razonSocial', 'rut', 'tipoCuenta']);
  assert.ok(problemasDeDatosPago({ ...BUENOS, numeroCuenta: '12-34 567' }).numeroCuenta === undefined);
  assert.ok(problemasDeDatosPago({ ...BUENOS, numeroCuenta: '12a4567' }).numeroCuenta);
  assert.ok(problemasDeDatosPago({ ...BUENOS, correo: 'sin arroba' }).correo);
});

test('textoEstadoPago: los cuatro estados tienen texto, y uno desconocido no revienta', () => {
  for (const e of ['faltan_datos', 'falta_mandato', 'por_confirmar', 'listo']) {
    const t = textoEstadoPago({ estado: e });
    assert.ok(t.titulo && t.cuerpo && t.fila, e);
  }
  assert.equal(textoEstadoPago(null), null);
  assert.match(textoEstadoPago({ estado: 'por_confirmar', obligatorio: true }).cuerpo, /no recibe reservas/);
  assert.ok(!/no recibe reservas/.test(textoEstadoPago({ estado: 'listo', obligatorio: true }).cuerpo));
  assert.match(textoEstadoPago({ estado: 'listo', mandato_nuevo: true }).fila, /acuerdo/i);
  const urgente = textoEstadoPago({ estado: 'por_confirmar', mandato_nuevo: true, obligatorio: true });
  assert.match(urgente.fila, /llamaremos/);
  assert.match(urgente.cuerpo, /no recibe reservas/);
});

test('BANCOS no repite nombres', () => {
  assert.equal(new Set(BANCOS).size, BANCOS.length);
});

test('textoTransferencia: lo que se pega en el banco', () => {
  const t = textoTransferencia({ rut: '76543210-3', razon_social: 'Recinto', banco: 'BancoEstado', tipo_cuenta: 'vista', numero_cuenta: '123456', correo: 'a@b.cl' });
  assert.equal(t, 'Recinto\n76.543.210-3\nBancoEstado\nCuenta vista o RUT\n123456\na@b.cl');
});

test('desgloseComision: el descuento de la pasarela baja lo que recibe', () => {
  assert.deepEqual(desgloseComision({ precio_total: 30000, descuento_pasarela: 1139, estado: 'confirmada' }),
    { bruto: 30000, comision: 0, descuento: 1139, neto: 28861, cobrada: false });
  assert.equal(desgloseComision({ precio_total: 30000, descuento_pasarela: 1139, estado: 'cancelada' }).descuento, 0);
});

test('el resumen del día muestra bruto, descuento y cuándo se paga', () => {
  const r = resumenDelPanel({ monto_confirmado: 30000, comision_confirmada: 0, descuento_confirmado: 1139, neto_confirmado: 28861 });
  assert.equal(r.descuento, 1139);
  const t = textoDineroDelDia(r);
  assert.ok(t.includes('$1.139') && t.includes('$28.861') && t.includes('jueves'), t);
  assert.ok(!/1 a 2 días/.test(t));
});

test('pasosParaPublicar: la cuenta es un paso sólo cuando es obligatoria', () => {
  const { pasosParaPublicar } = require('../crearRecinto.js');
  const claves = (pago) => pasosParaPublicar({}, [], pago).map((p) => p.clave);
  assert.ok(!claves(null).includes('pago'));
  assert.ok(!claves({ obligatorio: false, estado: 'faltan_datos' }).includes('pago'));
  assert.ok(claves({ obligatorio: true, estado: 'faltan_datos' }).includes('pago'));
});

test('ninguna pantalla le promete al recinto el precio completo', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '../../screens');
  for (const a of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    assert.ok(!/no te descuenta nada/.test(fs.readFileSync(path.join(dir, a), 'utf8')), a);
  }
});
