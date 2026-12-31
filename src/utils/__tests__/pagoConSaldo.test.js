const test = require('node:test');
const assert = require('node:assert/strict');
const { cerrarPagoConSaldo } = require('../pagoConSaldo.js');

const OK = { data: { ok: true }, error: null };
const RED = { data: null, error: { message: 'Network request failed' } };
const como = (estado) => async () => ({ data: { reserva: { estado } }, error: null });

function servicios(cambios = {}) {
  const llamadas = [];
  const base = {
    autorizar: async () => OK,
    confirmar: async () => OK,
    leerEstado: como('armando'),
    cancelar: async () => OK,
    ...cambios,
  };
  const cancelar = base.cancelar;
  base.cancelar = async () => { llamadas.push('cancelar'); return cancelar(); };
  return { base, llamadas };
}

test('si la respuesta se pierde pero quedó confirmada, está pagada y no se cancela', async () => {
  const { base, llamadas } = servicios({ confirmar: async () => RED, leerEstado: como('confirmada') });
  assert.equal((await cerrarPagoConSaldo(base)).tipo, 'pagada');
  assert.deepEqual(llamadas, []);
});

test('sin poder saber cómo quedó no se cancela ni se promete nada', async () => {
  const { base, llamadas } = servicios({ confirmar: async () => RED, leerEstado: async () => RED });
  assert.equal((await cerrarPagoConSaldo(base)).tipo, 'incierta');
  assert.deepEqual(llamadas, []);
});

test('un rechazo del servidor cancela', async () => {
  const { base, llamadas } = servicios({ confirmar: async () => ({ data: { ok: false, reason: 'ocupado' }, error: null }) });
  assert.deepEqual(await cerrarPagoConSaldo(base), { tipo: 'cancelada', razon: 'ocupado' });
  assert.deepEqual(llamadas, ['cancelar']);
});

test('si la cancelación falla no se dice que quedó cancelada', async () => {
  const { base } = servicios({
    confirmar: async () => ({ data: { ok: false, reason: 'x' }, error: null }),
    cancelar: async () => RED,
  });
  assert.equal((await cerrarPagoConSaldo(base)).tipo, 'incierta');
});

test('si no alcanzó a autorizar, la reserva queda para reintentar (salvo que se pida cancelar)', async () => {
  const fallo = async () => ({ data: { ok: false, reason: 'saldo_insuficiente' }, error: null });
  assert.equal((await cerrarPagoConSaldo(servicios({ autorizar: fallo }).base)).tipo, 'sin_cambios');
  assert.equal((await cerrarPagoConSaldo({ ...servicios({ autorizar: fallo }).base, cancelarSiempre: true })).tipo, 'cancelada');
});

test('si el servidor ya cerró la reserva porque se perdió la hora, se dice cancelada', async () => {
  const { base } = servicios({
    autorizar: async () => ({ data: { ok: false, reason: 'cancha_no_disponible' }, error: null }),
    cancelar: async () => ({ data: { ok: false, reason: 'ya cerrada' }, error: null }),
    leerEstado: como('rechazada'),
  });
  assert.deepEqual(await cerrarPagoConSaldo(base), { tipo: 'cancelada', razon: 'cancha_no_disponible' });
});
