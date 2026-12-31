const test = require('node:test');
const assert = require('node:assert/strict');

const {
  comoCupo, montosRapidos, montoDeTexto, motivoDeMonto, motivoSinCupo, resumenDeLimites,
  faseDeCarga, faseDeCargaParaReserva, textoDeFaseDeCarga, accionDeFaseDeCarga, faseAlFallarLaCarga,
  siguienteFaseDeCarga, cargaEnCursoVisible, accionTrasRechazo, motivoDeReservaSinCupo,
} = require('../cargaSaldo.js');
const { sigueEsperando } = require('../pagosCliente.js');
const { comoMovimiento } = require('../saldo.js');

const json = (extra = {}) => ({
  ok: true, saldo: 0, minimo: 1000, maximo: 50000, saldo_maximo: 100000, tope_diario: 100000,
  cargado_hoy: 0, cuenta_nueva: false, puede_cargar_hasta: 50000, limita: 'carga', ...extra,
});

test('el cupo se lee de lo que dice la base; sin lo esencial es «no pude leer», no cero', () => {
  const c = comoCupo(json());
  assert.equal(c.minimo, 1000);
  assert.equal(c.puedeCargarHasta, 50000);
  assert.equal(c.saldoMaximo, 100000);
  assert.equal(comoCupo(null), null);
  assert.equal(comoCupo({ ok: false, reason: 'x' }), null);
  assert.equal(comoCupo(json({ puede_cargar_hasta: undefined })), null);
  assert.equal(comoCupo(json({ minimo: 'abc' })), null);
});

test('sólo se ofrecen los montos rápidos que caben hoy', () => {
  assert.deepEqual(montosRapidos(comoCupo(json())), [5000, 10000, 20000, 50000]);
  assert.deepEqual(montosRapidos(comoCupo(json({ puede_cargar_hasta: 12000 }))), [5000, 10000]);
  assert.deepEqual(montosRapidos(comoCupo(json({ puede_cargar_hasta: 0, limita: 'dia' }))), []);
  assert.deepEqual(montosRapidos(null), []);
});

test('el monto sale sólo de los dígitos y nunca se «arregla» algo raro', () => {
  assert.equal(montoDeTexto('5000'), 5000);
  assert.equal(montoDeTexto('$ 12.000'), 12000);
  assert.equal(montoDeTexto(''), null);
  assert.equal(montoDeTexto('abc'), null);
  assert.equal(montoDeTexto('0'), null);
  assert.equal(montoDeTexto(null), null);
  assert.equal(montoDeTexto('1234567890'), null);
});

test('cada razón de rechazo dice qué sí se puede', () => {
  const c = comoCupo(json({ puede_cargar_hasta: 5000, limita: 'saldo' }));
  assert.equal(motivoDeMonto(5000, c), null);
  assert.equal(motivoDeMonto(1000, c), null);
  assert.match(motivoDeMonto(999, c), /mínima es \$1\.000/);
  assert.match(motivoDeMonto(6000, c), /hasta \$5\.000/);
  assert.match(motivoDeMonto(null, c), /Escribe cuánto/);
  assert.match(motivoDeMonto(2.5, c), /Escribe cuánto/);
  // Sin límites a mano no se bloquea: decide la base.
  assert.equal(motivoDeMonto(999999, null), null);
});

test('sin cupo se explica por qué: el saldo lleno y el tope del día se dicen distinto', () => {
  const lleno = comoCupo(json({ saldo: 100000, puede_cargar_hasta: 0, limita: 'saldo' }));
  const dia = comoCupo(json({ puede_cargar_hasta: 0, limita: 'dia', cargado_hoy: 100000 }));
  assert.match(motivoSinCupo(lleno), /llegó al máximo de \$100\.000/);
  assert.match(motivoSinCupo(dia), /límite de carga de hoy \(\$100\.000\)/);
  assert.match(motivoDeMonto(5000, lleno), /llegó al máximo/);
  const intentos = comoCupo(json({ puede_cargar_hasta: 0, limita: 'intentos' }));
  assert.match(motivoSinCupo(intentos), /pagos rechazados hoy/);
  assert.equal(motivoSinCupo(null), null);
});

test('el resumen de límites avisa que el saldo no se retira, y lo de la cuenta nueva', () => {
  const normal = resumenDeLimites(comoCupo(json()));
  assert.match(normal, /entre \$1\.000 y \$50\.000/);
  assert.match(normal, /no se retira en dinero/);
  assert.ok(!/cuenta es nueva/.test(normal));
  const nueva = resumenDeLimites(comoCupo(json({ cuenta_nueva: true, tope_diario: 50000 })));
  assert.match(nueva, /cuenta es nueva, hasta \$50\.000 por día/);
});

test('el fracaso viene escrito en la base, no se deduce de que todavía no llegó', () => {
  assert.equal(faseDeCarga(null), 'esperando');
  assert.equal(faseDeCarga({ estado: 'pendiente' }), 'pagando');
  assert.equal(faseDeCarga({ estado: 'pagado' }), 'cargada');
  assert.equal(faseDeCarga({ estado: 'reversar' }), 'devolver');
  assert.equal(faseDeCarga({ estado: 'reversado' }), 'devolver');
  assert.equal(faseDeCarga({ estado: 'fallido' }), 'rechazada');
  assert.equal(faseDeCarga({ estado: 'expirado' }), 'expirada');
  assert.equal(faseDeCarga({ estado: 'algo_nuevo' }), 'pagando');
});

test('mientras no hay respuesta final se sigue esperando, y las finales no', () => {
  for (const f of ['pagando', 'esperando', 'preparando']) assert.equal(sigueEsperando(f), true, f);
  for (const f of ['cargada', 'devolver', 'rechazada', 'expirada', 'error', 'nodisponible', 'pausada']) {
    assert.equal(sigueEsperando(f), false, f);
  }
});

test('todas las fases tienen texto y las finales ofrecen un botón', () => {
  for (const f of ['preparando', 'pagando', 'esperando', 'cargada', 'devolver', 'rechazada', 'expirada', 'nodisponible', 'pausada', 'error']) {
    const t = textoDeFaseDeCarga(f);
    assert.ok(t.titulo && t.cuerpo, f);
  }
  assert.ok(textoDeFaseDeCarga('inventada').titulo);
  assert.equal(accionDeFaseDeCarga('pagando'), null);
  assert.equal(accionDeFaseDeCarga('esperando'), null);
  assert.equal(accionDeFaseDeCarga('cargada').accion, 'saldo');
  assert.equal(accionDeFaseDeCarga('rechazada').accion, 'reintentar');
  assert.equal(accionDeFaseDeCarga('devolver').accion, 'saldo');
});

test('no hay pasarela, pausa y falla se dicen distinto', () => {
  assert.equal(faseAlFallarLaCarga({ configurada: false }), 'nodisponible');
  assert.equal(faseAlFallarLaCarga({ configurada: true, pausada: true }), 'pausada');
  assert.equal(faseAlFallarLaCarga({ configurada: true, pausada: false }), 'error');
  assert.equal(faseAlFallarLaCarga(null), 'error');
});

test('un contracargo se lee en el historial como una anulación que resta', () => {
  const m = comoMovimiento({ id: 'x', tipo: 'contracargo', monto: -5000, created_at: '2026-12-17T12:00:00Z' });
  assert.equal(m.titulo, 'Anulamos una carga');
  assert.equal(m.entra, false);
});

test('el texto que ve la persona no usa «plata»', () => {
  const todo = ['preparando', 'pagando', 'esperando', 'cargada', 'devolver', 'rechazada', 'expirada', 'nodisponible', 'pausada', 'error']
    .map((f) => JSON.stringify(textoDeFaseDeCarga(f))).join(' ')
    + resumenDeLimites(comoCupo(json({ cuenta_nueva: true })));
  assert.ok(!/plata/i.test(todo));
});

test('cargar para pagar una reserva: o quedó confirmada, o el dinero quedó en el saldo', () => {
  assert.equal(faseDeCargaParaReserva({ estado: 'pagado' }, { estado: 'confirmada' }), 'confirmada');
  // Pagó y la reserva no se pudo confirmar: no es un fracaso ni hay nada que devolver.
  assert.equal(faseDeCargaParaReserva({ estado: 'pagado' }, { estado: 'armando' }), 'reserva_pendiente');
  assert.equal(faseDeCargaParaReserva({ estado: 'pagado' }, { estado: 'vencida' }), 'saldo_quedo');
  // Sin la reserva a la vista (falló la lectura) no se afirma que otro grupo
  // se llevó la hora: se sigue esperando (auditoría 2026-12-20, D9).
  assert.equal(faseDeCargaParaReserva({ estado: 'pagado' }, null), 'esperando');
  assert.equal(faseDeCargaParaReserva({ estado: 'pagado' }, undefined), 'esperando');
  // Mientras Flow no confirma, se sigue esperando y no se dice nada de la reserva.
  assert.equal(faseDeCargaParaReserva({ estado: 'pendiente' }, { estado: 'armando' }), 'pagando');
  assert.equal(faseDeCargaParaReserva(null, { estado: 'armando' }), 'esperando');
  assert.equal(faseDeCargaParaReserva({ estado: 'fallido' }, { estado: 'armando' }), 'rechazada');
  assert.equal(faseDeCargaParaReserva({ estado: 'reversar' }, { estado: 'armando' }), 'devolver');
  // Una reserva confirmada gana aunque el pago todavía no se lea.
  assert.equal(faseDeCargaParaReserva({ estado: 'pendiente' }, { estado: 'confirmada' }), 'confirmada');
});

test('las dos fases nuevas tienen texto y botón, y la del saldo no habla de devolver', () => {
  assert.match(textoDeFaseDeCarga('confirmada').titulo, /La cancha es tuya/);
  const q = textoDeFaseDeCarga('saldo_quedo');
  assert.match(q.titulo, /quedó en tu saldo/);
  assert.match(q.cuerpo, /No perdiste nada/);
  assert.ok(!/devolv/i.test(q.cuerpo), 'el dinero ya está en el saldo: no hay nada que devolver');
  assert.equal(accionDeFaseDeCarga('confirmada').accion, 'reserva');
  assert.equal(accionDeFaseDeCarga('saldo_quedo').accion, 'buscar');
  assert.ok(!/plata/i.test(JSON.stringify([textoDeFaseDeCarga('confirmada'), q])));
});

test('con los límites nuevos se ofrecen montos hasta $100.000 si caben', () => {
  const c = comoCupo(json({ puede_cargar_hasta: 150000, maximo: 150000, saldo_maximo: 200000 }));
  assert.deepEqual(montosRapidos(c), [5000, 10000, 20000, 50000, 100000]);
  assert.deepEqual(montosRapidos(comoCupo(json({ puede_cargar_hasta: 60000 }))), [5000, 10000, 20000, 50000]);
});

test('de «Confirmando con el banco» no se vuelve a «Te llevamos a pagar» en cada sondeo', () => {
  // La fila sigue `pendiente` hasta que llega el aviso de Flow: leída sola,
  // devolvía la pantalla a «pagando» y el título saltaba (auditoría D10).
  assert.equal(siguienteFaseDeCarga('esperando', 'pagando'), 'esperando');
  assert.equal(siguienteFaseDeCarga('pagando', 'pagando'), 'pagando');
  assert.equal(siguienteFaseDeCarga('preparando', 'pagando'), 'pagando');
  // Un resultado final siempre gana.
  assert.equal(siguienteFaseDeCarga('esperando', 'cargada'), 'cargada');
  assert.equal(siguienteFaseDeCarga('esperando', 'rechazada'), 'rechazada');
});

test('«Mi saldo» muestra sólo una carga pendiente propia y reciente', () => {
  const ahora = new Date('2026-12-20T12:00:00Z');
  const p = (extra) => ({ id: 'p1', estado: 'pendiente', reserva_id: null, monto: 5000, created_at: '2026-12-20T11:50:00Z', ...extra });
  assert.deepEqual(cargaEnCursoVisible(p(), ahora), { id: 'p1', monto: 5000 });
  // Una de hace horas es un pago abandonado en Flow, no algo en curso.
  assert.equal(cargaEnCursoVisible(p({ created_at: '2026-12-20T09:00:00Z' }), ahora), null);
  // Ya resuelta, o el pago directo de una reserva (no es una carga): nada.
  assert.equal(cargaEnCursoVisible(p({ estado: 'pagado' }), ahora), null);
  assert.equal(cargaEnCursoVisible(p({ reserva_id: 'r1' }), ahora), null);
  assert.equal(cargaEnCursoVisible(null, ahora), null);
  assert.equal(cargaEnCursoVisible(p({ created_at: 'basura' }), ahora), null);
  // Sin monto legible igual se avisa, sin inventar la cifra.
  assert.deepEqual(cargaEnCursoVisible(p({ monto: null }), ahora), { id: 'p1', monto: null });
});

/* ── Otra carga, rechazos definitivos y topes (281) ─────────────── */

test('si lo acreditado era otra carga, se sigue con el pago de esta reserva', () => {
  const pago = { estado: 'pagado', para_reserva_id: null };
  assert.equal(faseDeCargaParaReserva(pago, { id: 'r1', estado: 'armando' }), 'otra_carga');
  assert.equal(faseDeCargaParaReserva({ ...pago, para_reserva_id: 'r1' }, { id: 'r1', estado: 'armando' }), 'reserva_pendiente');
  assert.equal(faseDeCargaParaReserva(pago, { id: 'r1', estado: 'rechazada' }), 'saldo_quedo');
  assert.equal(accionDeFaseDeCarga('otra_carga').accion, 'reintentar');
  assert.equal(accionDeFaseDeCarga('reserva_pendiente').accion, 'reserva');
  for (const f of ['otra_carga', 'reserva_pendiente']) assert.ok(textoDeFaseDeCarga(f)?.titulo, f);
});

test('un rechazo definitivo no ofrece «Intentar de nuevo»', () => {
  for (const c of ['ocupado', 'hora_pasada', 'cancha_no_disponible']) assert.equal(accionTrasRechazo(c).accion, 'buscar', c);
  for (const c of ['saldo_alcanza', 'ya_pagada', 'reserva_cerrada', 'tope']) assert.equal(accionTrasRechazo(c).accion, 'reserva', c);
  assert.equal(accionTrasRechazo(undefined), null);
  assert.equal(accionTrasRechazo('red_caida'), null);
});

test('lo que no cabe en los topes se dice antes de reservar', () => {
  const cupo = comoCupo(json());
  assert.equal(motivoDeReservaSinCupo({ total: 40000, faltante: 40000, cupo }), null);
  assert.match(motivoDeReservaSinCupo({ total: 60000, faltante: 60000, cupo }), /Carga una parte primero/);
  assert.match(motivoDeReservaSinCupo({ total: 120000, faltante: 120000, cupo }), /hasta \$100\.000/);
  const dia = comoCupo(json({ limita: 'dia', puede_cargar_hasta: 10000 }));
  assert.match(motivoDeReservaSinCupo({ total: 40000, faltante: 40000, cupo: dia }), /mañana/);
  assert.equal(motivoDeReservaSinCupo({ total: 60000, faltante: 60000, cupo: null }), null, 'sin leer los topes decide la base');
});
