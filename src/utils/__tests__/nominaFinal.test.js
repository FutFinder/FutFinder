/**
 * Nómina final y estadísticas del club (Premium, 209). Lo que cuidan:
 * que el cliente no prometa lo que `guardar_nomina_final()` rechazaría
 * (un MVP, quien no asistió en cero, topes de tarjetas) y que los líderes
 * no inventen un ganador en un empate ni un líder con todo en cero.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const N = require('../nominaFinal.js');

const base = () =>
  [
    { user_id: 'a', username: 'ana', asistio: true },
    { user_id: 'b', username: 'beto', asistio: false },
    { user_id: 'c', username: 'caro', asistio: true, goles: 2, mvp: true },
  ].map(N.normalizarFila);

test('normalizarNomina: un club sin Premium no trae filas', () => {
  assert.deepEqual(N.normalizarNomina({ premium: false }), { premium: false, filas: [] });
  assert.equal(N.normalizarNomina(null).premium, false);
});

test('normalizarNomina: arma la nómina con el marcador y si se puede editar', () => {
  const n = N.normalizarNomina({
    premium: true, puede_editar: true, jugado: true, rival_nombre: 'Los Pumas',
    goles_a_favor: 5, goles_en_contra: 3, cerrada_at: null,
    filas: [{ user_id: 'a', username: 'ana', asistio: true, goles: 1 }],
  });
  assert.equal(n.puedeEditar, true);
  assert.equal(n.cerrada, false);
  assert.equal(n.filas[0].goles, 1);
  assert.equal(N.textoMarcador(n.golesAFavor, n.golesEnContra), 'Ganamos 5-3');
});

test('ajustarCampo respeta los topes y no baja de cero', () => {
  let f = base();
  f = N.ajustarCampo(f, 'a', 'amarillas', 1);
  f = N.ajustarCampo(f, 'a', 'amarillas', 1);
  f = N.ajustarCampo(f, 'a', 'amarillas', 1);
  assert.equal(f[0].amarillas, 2);
  f = N.ajustarCampo(f, 'a', 'rojas', 5);
  assert.equal(f[0].rojas, 1);
  f = N.ajustarCampo(f, 'a', 'goles', -1);
  assert.equal(f[0].goles, 0);
});

test('quien no asistió no suma goles', () => {
  const f = N.ajustarCampo(base(), 'b', 'goles', 1);
  assert.equal(f[1].goles, 0);
});

test('desmarcar la asistencia deja todo en cero y quita el MVP', () => {
  const f = N.alternarAsistencia(base(), 'c');
  assert.deepEqual(
    { asistio: f[2].asistio, goles: f[2].goles, mvp: f[2].mvp },
    { asistio: false, goles: 0, mvp: false }
  );
  assert.equal(N.alternarAsistencia(f, 'c')[2].asistio, true);
});

test('un solo MVP: marcar a otro le quita el MVP al anterior', () => {
  let f = N.alternarMvp(base(), 'a');
  assert.deepEqual(f.map((x) => x.mvp), [true, false, false]);
  f = N.alternarMvp(f, 'a');
  assert.deepEqual(f.map((x) => x.mvp), [false, false, false]);
  // Quien no asistió no puede ser MVP.
  assert.deepEqual(N.alternarMvp(base(), 'b').map((x) => x.mvp), [false, false, true]);
});

test('validarNomina dice lo que el servidor rechazaría', () => {
  assert.equal(N.validarNomina([]), 'No hay jugadores en la nómina.');
  assert.equal(N.validarNomina(base()), null);
  const dosMvp = base().map((x) => ({ ...x, mvp: x.asistio }));
  assert.equal(N.validarNomina(dosMvp), 'Sólo puede haber un MVP por partido.');
  const nadie = base().map((x) => ({ ...x, asistio: false, mvp: false }));
  assert.equal(N.validarNomina(nadie), 'Marca al menos a un jugador que asistió.');
});

test('filasParaGuardar manda lo que guarda el servidor', () => {
  const filas = base();
  filas[1] = { ...filas[1], goles: 3 };
  const p = N.filasParaGuardar(filas);
  assert.deepEqual(p[1], { user_id: 'b', asistio: false, goles: 0, asistencias: 0, amarillas: 0, rojas: 0, mvp: false, pago: null });
  assert.equal(p[2].goles, 2);
});

test('resumenNomina', () => {
  assert.equal(N.resumenNomina(base()), '2 asistieron · 2 goles · MVP: caro');
});

test('líderes: empate se muestra como empate y todo en cero no tiene líder', () => {
  const e = N.normalizarEstadisticas({
    premium: true,
    jugadores: [
      { user_id: 'a', username: 'ana', goles: 4, asistencias: 0, mvps: 1, partidos: 3 },
      { user_id: 'c', username: 'caro', goles: 4, asistencias: 2, mvps: 0, partidos: 3 },
      { user_id: 'd', username: 'dani', goles: 1, asistencias: 0, mvps: 0, partidos: 2 },
    ],
  });
  const l = N.lideresDelClub(e.jugadores);
  assert.equal(N.nombresDeLider(l.goleador), 'ana y caro');
  assert.equal(l.goleador.valor, 4);
  assert.equal(N.nombresDeLider(l.asistidor), 'caro');
  assert.equal(N.lideresDelClub(e.jugadores.map((j) => ({ ...j, goles: 0 }))).goleador, null);
  assert.deepEqual(N.rankingPor(e.jugadores, 'asistencias').map((j) => j.username), ['caro']);
});

test('nombresDeLider con tres o más empatados', () => {
  assert.equal(N.nombresDeLider({ valor: 1, nombres: ['a', 'b', 'c', 'd'] }), 'a, b y 2 más');
});

test('estadísticas de un club sin Premium vienen vacías pero dicen si puede editar', () => {
  const e = N.normalizarEstadisticas({ premium: false, puede_editar: true });
  assert.equal(e.premium, false);
  assert.equal(e.puedeEditar, true);
  assert.deepEqual(e.jugadores, []);
});

test('textoMarcador', () => {
  assert.equal(N.textoMarcador(1, 4), 'Perdimos 1-4');
  assert.equal(N.textoMarcador(2, 2), 'Empatamos 2-2');
  assert.equal(N.textoMarcador(null, 2), null);
});

test('fechaPartido usa la hora del dispositivo y tolera basura', () => {
  const d = new Date(2026, 10, 29, 21, 0);
  assert.equal(N.fechaPartido(d.toISOString()), 'dom 29 nov');
  assert.equal(N.fechaPartido('no es fecha'), null);
  assert.equal(N.fechaPartido(null), null);
});

// ── Cobro (210) ──────────────────────────────────────────────────────

const conCobro = () =>
  [
    { user_id: 'p', username: 'pagador', asistio: true },
    { user_id: 'a', username: 'ana', asistio: true },
    { user_id: 'b', username: 'beto', asistio: false, pago: 'debe' },
    { user_id: 'c', username: 'caro', asistio: true, pago: 'pagado' },
  ].map(N.normalizarFila);

test('el pago no aplica al pagador ni a quien no asistió, y sin marcar cuenta como «debe»', () => {
  const f = conCobro();
  assert.deepEqual(f.map((x) => N.pagoDeFila(x, 'p')), [null, 'debe', null, 'pagado']);
  assert.deepEqual(f.map((x) => N.pagoDeFila(x, null)), [null, null, null, null]);
});

test('alternarPago cambia «debe» y «pagó», y no toca a quien no aplica', () => {
  let f = N.alternarPago(conCobro(), 'a', 'p');
  assert.equal(f[1].pago, 'pagado');
  f = N.alternarPago(f, 'a', 'p');
  assert.equal(f[1].pago, 'debe');
  assert.equal(N.alternarPago(conCobro(), 'p', 'p')[0].pago, null);
});

test('filasParaGuardar manda el pago que guardaría el servidor', () => {
  const p = N.filasParaGuardar(conCobro(), 'p');
  assert.deepEqual(p.map((x) => x.pago), [null, 'debe', null, 'pagado']);
  assert.deepEqual(N.filasParaGuardar(conCobro()).map((x) => x.pago), [null, null, null, null]);
});

test('no ir al partido borra el pago', () => {
  assert.equal(N.alternarAsistencia(conCobro(), 'c')[3].pago, null);
});

test('cobroParaGuardar y validarCobro', () => {
  assert.deepEqual(N.cobroParaGuardar(null), { pagador_id: null });
  assert.deepEqual(N.cobroParaGuardar({ pagadorId: 'p', monto: '4000' }), { pagador_id: 'p', monto_por_persona: 4000 });
  assert.equal(N.validarCobro({ pagadorId: null }), null);
  assert.match(N.validarCobro({ pagadorId: 'p', monto: null }), /cuánto le debe/);
  assert.match(N.validarCobro({ pagadorId: 'p', monto: 300000 }), /\$200\.000/);
  assert.equal(N.validarCobro({ pagadorId: 'p', monto: 4000 }), null);
});

test('pesos y montoDesdeTexto', () => {
  assert.equal(N.pesos(8000), '$8.000');
  assert.equal(N.pesos(1234567), '$1.234.567');
  assert.equal(N.pesos(500), '$500');
  assert.equal(N.montoDesdeTexto('$ 4.500'), 4500);
  assert.equal(N.montoDesdeTexto(''), null);
});

test('resumenCobro', () => {
  assert.equal(N.resumenCobro(conCobro(), { pagadorId: 'p', monto: 4000 }), '1 debe · $4.000');
  assert.equal(N.resumenCobro(conCobro(), null), null);
  const todos = N.alternarPago(conCobro(), 'a', 'p');
  assert.equal(N.resumenCobro(todos, { pagadorId: 'p', monto: 4000 }), 'Todos pagaron');
});

test('normalizarNomina trae el cobro, la cuota y los integrantes', () => {
  const n = N.normalizarNomina({
    premium: true, precio_cuota: 4500, pagador_id: 'p', pagador_username: 'pagador', monto_por_persona: 4000,
    integrantes: [{ user_id: 'p', username: 'pagador', rol: 'capitan' }], filas: [],
  });
  assert.deepEqual(n.cobro, { pagadorId: 'p', pagadorUsername: 'pagador', monto: 4000 });
  assert.equal(n.precioCuota, 4500);
  assert.equal(n.integrantes[0].rol, 'capitan');
  assert.deepEqual(N.normalizarNomina({ premium: true, filas: [] }).cobro, { pagadorId: null, pagadorUsername: null, monto: null });
});

test('«Te deben» y «Debes»', () => {
  const c = N.normalizarCobros({
    premium: true,
    te_deben: [{ user_id: 'd', username: 'diego', total: 8000, partidos: 2, detalle: [{ match_id: 'm', monto: 4000 }] }],
    debes: [],
  });
  assert.equal(`${c.teDeben[0].username} — ${N.textoDeuda(c.teDeben[0])}`, 'diego — $8.000 (2 partidos)');
  assert.equal(N.textoDeuda({ total: 4000, partidos: 1 }), '$4.000 (1 partido)');
  assert.deepEqual(N.normalizarCobros({ premium: false }), { premium: false, teDeben: [], debes: [] });
});

test('horasParaRecordar respeta el tope de 12 horas', () => {
  const ahora = Date.UTC(2026, 11, 1, 20, 0);
  assert.equal(N.horasParaRecordar(null, ahora), 0);
  assert.equal(N.horasParaRecordar(new Date(ahora - 3 * 3600000).toISOString(), ahora), 9);
  assert.equal(N.horasParaRecordar(new Date(ahora - 13 * 3600000).toISOString(), ahora), 0);
  // Recién mandado con el reloj del teléfono un poco atrasado: 12, no 13.
  assert.equal(N.horasParaRecordar(new Date(ahora + 500).toISOString(), ahora), 12);
});

test('normalizarEstadisticas trae la racha y los logros (211)', () => {
  const e = N.normalizarEstadisticas({
    premium: true, jugadores: [], partidos: [], racha: 3,
    logros: [{ codigo: 'racha_3', obtenido_at: '2026-12-01T20:00:00Z' }],
  });
  assert.equal(e.racha, 3);
  assert.deepEqual(e.logros, [{ codigo: 'racha_3', obtenidoAt: '2026-12-01T20:00:00Z' }]);
  assert.equal(N.normalizarEstadisticas({ premium: true }).racha, 0);
});
