/**
 * Errores bajos 141-152 de la auditoría profunda (reservas y recinto).
 * Los instantes se escriben en UTC: la prueba da lo mismo en cualquier huso.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../recintoPantallas.js');
const { horasParaElegir, HORAS_PARA_ELEGIR } = require('../cuandoReservar.js');
const { avisoDePublicado } = require('../crearRecinto.js');
const { textoDevolucionAlCancelar } = require('../recintoAgenda.js');
const { vueltoPorMinimo } = require('../../services/reservasRules.js');

const leer = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8');

test('141: la agenda no cuenta como reserva la que nadie ha pagado', () => {
  const r = (estado) => ({ estado });
  assert.equal(R.resumenDeAgenda({ reservas: [r('armando')] }), '1 sin confirmar');
  assert.equal(
    R.resumenDeAgenda({ reservas: [r('confirmada'), r('procesando'), r('armando'), r('cancelada')] }),
    '1 reserva y 2 sin confirmar',
  );
});

test('142: sin saber cuánto se pagó, no se afirma que se devuelve todo', () => {
  const pagada = { estado: 'confirmada', modalidad: 'completa' };
  assert.match(textoDevolucionAlCancelar(pagada), /todo lo que pagó/);
  assert.match(textoDevolucionAlCancelar({ estado: 'confirmada', modalidad: 'jugadores' }), /cada uno/);
  assert.doesNotMatch(textoDevolucionAlCancelar({ estado: 'armando', modalidad: 'jugadores' }), /todo/);
  const pantalla = leer('screens/ReservaRecintoScreen.js');
  assert.doesNotMatch(pantalla, /devuelve todo lo que pagó|todo lo que había pagado/);
});

test('143: publicado con canchas activas sin horario avisa', () => {
  const recinto = { publicado: true };
  assert.equal(avisoDePublicado(recinto, [{ activa: true, tiene_horario: false }]), 'sin_horario');
  assert.equal(avisoDePublicado(recinto, [{ activa: false, tiene_horario: true }]), 'inactivas');
  assert.equal(avisoDePublicado(recinto, [{ activa: true, tiene_horario: true }]), null);
  assert.equal(avisoDePublicado(recinto, []), null);
  assert.equal(avisoDePublicado({ publicado: false }, [{ activa: true }]), null);
  assert.match(leer('screens/PanelRecintoScreen.js'), /avisoDePublicado\(recinto, canchas\)/);
});

test('146: la hoja de un desafío sin pagos no habla de devolver', () => {
  assert.match(
    leer('screens/MisReservasScreen.js'),
    /pideAlOtroClub\s*\?\s*porCancelar\?\.estado === 'confirmada' \|\| yaHayPartesPagadas\(porCancelar\)/,
  );
});

test('147: sin posición no se promete cercanía', () => {
  assert.match(leer('screens/ReservasScreen.js'), /posicion \? 'COMPLEJOS CERCA DE TI' : 'COMPLEJOS'/);
});

test('148: para hoy sólo se ofrecen horas que no han pasado (hora de Chile)', () => {
  const ahora = new Date('2026-12-27T00:00:00Z'); // 26 dic, 21:00 en Chile
  assert.deepEqual(horasParaElegir('2026-12-26', ahora), ['22:00', '23:00']);
  assert.deepEqual(horasParaElegir('2026-12-27', ahora), HORAS_PARA_ELEGIR);
  assert.match(leer('components/reservas/CuandoSheet.js'), /horasParaElegir\(fecha\)/);
});

test('149: el contacto se guarda también al reservar la cancha de un desafío', () => {
  const pantalla = leer('screens/ResumenReservaScreen.js');
  const rama = pantalla.slice(pantalla.indexOf('if (desafio) {'), pantalla.indexOf("const conSaldo = divide"));
  assert.match(rama, /guardarContacto\(/);
});

test('150: si el mínimo cobra de más, se dice cuánto queda en el saldo', () => {
  assert.equal(vueltoPorMinimo(20000, 19700), 700);
  assert.equal(vueltoPorMinimo(20000, 19000), 0);
  assert.equal(vueltoPorMinimo(20000, 0), 0);
  assert.equal(vueltoPorMinimo(20000, null), 0);
  assert.match(leer('screens/ResumenReservaScreen.js'), /quedan en tu saldo/);
});

test('151: un recinto que ya no está disponible lo dice', () => {
  assert.match(leer('screens/ElegirCanchaScreen.js'), /!complejo \? [\s\S]{0,200}Este recinto ya no está disponible/);
});

test('152: hoy y las horas pasadas salen de Chile, no del reloj del teléfono', () => {
  const noche = new Date('2026-12-27T02:30:00Z'); // 26 dic 23:30 en Chile
  assert.equal(R.hoyISO(noche), '2026-12-26');
  assert.equal(R.fechaRelativa('2026-12-27', noche), 'Mañana');
  assert.equal(R.bloqueYaPaso('2026-12-26', '23:00', noche), true);
  assert.equal(R.bloqueYaPaso('2026-12-26', '23:45', noche), false);
  // Invierno: UTC-4.
  assert.equal(R.hoyISO(new Date('2026-07-01T03:30:00Z')), '2026-06-30');
  assert.match(leer('screens/FechaHoraScreen.js'), /desdeISO\(hoyISO\(\)\)/);
});
