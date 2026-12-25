/**
 * Pago dividido: se paga al unirse (Entrega 2 del cargo por servicio,
 * migración 214).
 *
 * Antes «Poner mi parte» sólo autorizaba y el cobro llegaba cuando estaban
 * todos; la app decía «Nadie paga hasta ese momento». Ahora la parte se paga
 * en el momento desde el saldo, y vuelve al saldo si la persona se sale, la
 * sacan, cambia la cuota, otro grupo toma la hora, vence o se cancela.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { resolveNotificationTarget } = require('../../utils/notificationTargets.js');
const { PUSH_SIEMPRE } = require('../../utils/notificationPreferences.js');
const { comoMovimiento } = require('../../utils/saldo.js');
const { motivoLegible } = require('../../utils/pagoDividido.js');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

test('Armar la reserva ya no dice que nadie paga hasta el final', () => {
  const src = leer('src/screens/ArmarReservaScreen.js');
  assert.doesNotMatch(src, /Nadie paga hasta ese momento/);
  assert.doesNotMatch(src, /Se cobra cuando estén todos/);
  assert.match(src, /Pagas tu parte al unirte/);
});

test('antes de cobrar se pide confirmación con el monto', () => {
  const src = leer('src/screens/ArmarReservaScreen.js');
  assert.match(src, /Vas a pagar \$\{formatCLP\(detalle\.cuota\)\} de tu saldo para \$\{detalle\.complejoNombre/);
  // El cobro va DESPUÉS de la confirmación, no antes.
  const i = src.indexOf('Vas a pagar');
  const j = src.indexOf('await autorizarMiParte(');
  assert.ok(i > 0 && j > i, 'autorizarMiParte tiene que llamarse dentro de la confirmación');
});

test('«Salirme» devuelve la parte a quien ya pagó; los capitanes no lo tienen', () => {
  const src = leer('src/screens/ArmarReservaScreen.js');
  assert.match(src, /await salirDeReserva\(reservaId\)/);
  assert.match(src, /Te devolvemos tu parte/);
  assert.match(src, /detalle\.modalidad === 'jugadores' \|\| detalle\.miEstado !== 'aceptado'/);
  const servicio = leer('src/services/reservas.js');
  assert.match(servicio, /export async function salirDeReserva\(/);
  assert.match(servicio, /supabase\.rpc\('salir_de_reserva'/);
});

test('el resumen describe el pago dividido como es ahora', () => {
  const src = leer('src/screens/ResumenReservaScreen.js');
  assert.doesNotMatch(src, /No se cobra a nadie hasta que estén todos/);
  assert.match(src, /paga su parte al unirse/);
});

test('sin saldo, el motivo habla de quien paga, no de «alguien del grupo»', () => {
  assert.match(motivoLegible('saldo_insuficiente'), /No te alcanza el saldo/);
  assert.doesNotMatch(motivoLegible('error_al_confirmar'), /No se cobró nada/);
});

test('el historial del saldo nombra la devolución de una parte', () => {
  const m = comoMovimiento({ id: '1', tipo: 'devolucion_reserva', monto: 7000, created_at: '2026-12-01T12:00:00Z' });
  assert.equal(m.titulo, 'Te devolvimos tu parte');
  assert.equal(m.entra, true);
});

test('los avisos nuevos llevan a donde se puede hacer algo, y siempre llegan', () => {
  assert.deepEqual(
    resolveNotificationTarget({ type: 'reserva_participante_salio', data: { reservaId: 'r1' } }),
    { screen: 'ArmarReserva', params: { reservaId: 'r1' } }
  );
  assert.deepEqual(resolveNotificationTarget({ type: 'reserva_parte_devuelta', data: { reservaId: 'r1' } }), { screen: 'Saldo' });
  assert.ok(PUSH_SIEMPRE.includes('reserva_parte_devuelta'), 'es plata: no se silencia');
  assert.ok(PUSH_SIEMPRE.includes('reserva_participante_salio'));
});

test('pagar no se pinta como una acción destructiva', () => {
  // Visto en el navegador: «Pagar $7.000» salía en rojo, el color de borrar.
  assert.match(leer('src/screens/ArmarReservaScreen.js'), /tono: 'positivo'/);
  assert.match(leer('src/components/useConfirmacion.js'), /pendiente\?\.tono === 'positivo'/);
});
