const test = require('node:test');
const assert = require('node:assert/strict');

const X = require('../partidosExternos.js');
const N = require('../nominaFinal.js');

/**
 * Partidos fuera de la app (218). Lo que el formulario avisa antes de mandar
 * tiene que ser lo mismo que rechaza el servidor, y lo de afuera tiene que
 * quedar siempre aparte de lo jugado en la app.
 */

const HOY = '2026-12-08';

const respuesta = {
  premium: true,
  puede_editar: true,
  hoy: HOY,
  dias_atras: 180,
  tope_semanal: 3,
  creados_semana: 1,
  integrantes: [
    { user_id: 'a', username: 'ana', rol: 'admin', en_pausa: false },
    { user_id: 'b', username: 'beto', rol: 'jugador', en_pausa: false },
    { user_id: 'c', username: 'caro', rol: 'jugador', en_pausa: true },
  ],
  partido: null,
};

function formulario(extra = {}) {
  return X.normalizarFormularioExterno({ ...respuesta, ...extra });
}

test('un club sin Premium no arma formulario', () => {
  const f = X.normalizarFormularioExterno({ premium: false, puede_editar: true });
  assert.equal(f.premium, false);
  assert.equal(f.puedeEditar, true);
  assert.deepEqual(f.filas, []);
});

test('formulario nuevo: hoy por fecha, nadie marcado y sin los que están en pausa', () => {
  const f = formulario();
  assert.equal(f.datos.jugadoEl, HOY);
  assert.equal(f.partidoId, null);
  assert.deepEqual(f.filas.map((x) => x.userId), ['a', 'b']);
  assert.ok(f.filas.every((x) => x.asistio === false));
});

test('al editar, los guardados parten marcados con sus números', () => {
  const f = formulario({
    partido: {
      id: 'p1',
      rival_nombre: 'Los del Barrio',
      jugado_el: '2026-12-01',
      goles_a_favor: 3,
      goles_en_contra: 2,
      lugar: null,
      filas: [{ user_id: 'b', goles: 2, asistencias: 1, mvp: true }],
    },
  });
  assert.equal(f.partidoId, 'p1');
  assert.equal(f.datos.rivalNombre, 'Los del Barrio');
  const beto = f.filas.find((x) => x.userId === 'b');
  assert.equal(beto.asistio, true);
  assert.equal(beto.goles, 2);
  assert.equal(beto.mvp, true);
});

test('la fecha se mueve sólo dentro de los últimos 180 días', () => {
  assert.equal(X.moverDia(HOY, -1), '2026-12-07');
  assert.equal(X.puedeMoverDia(HOY, 1, HOY), false);
  assert.equal(X.puedeMoverDia(HOY, -1, HOY), true);
  assert.equal(X.puedeMoverDia(X.moverDia(HOY, -180), -1, HOY), false);
  assert.equal(X.etiquetaFecha(HOY, HOY), 'Hoy');
  assert.equal(X.etiquetaFecha('2026-12-07', HOY), 'Ayer');
  assert.equal(X.etiquetaFecha('2026-12-03', HOY), 'Jue 3 dic');
});

test('el marcador no baja de 0 ni pasa de 30', () => {
  const d = { golesAFavor: 0, golesEnContra: 30 };
  assert.equal(X.ajustarMarcador(d, 'golesAFavor', -1), d);
  assert.equal(X.ajustarMarcador(d, 'golesEnContra', 1), d);
  assert.equal(X.ajustarMarcador(d, 'golesAFavor', 1).golesAFavor, 1);
});

test('validaciones con los mismos textos que la 218', () => {
  const f = formulario();
  let filas = N.alternarAsistencia(f.filas, 'a');
  const datos = { ...f.datos, rivalNombre: 'Los del Barrio', golesAFavor: 1 };
  const opciones = { hoy: HOY };

  assert.equal(X.validarPartidoExterno({ ...datos, rivalNombre: ' x ' }, filas, opciones),
    'Escribe contra quién jugaron (entre 2 y 60 letras)');
  assert.equal(X.validarPartidoExterno({ ...datos, jugadoEl: '2026-12-09' }, filas, opciones),
    'El partido tiene que haberse jugado ya');
  assert.equal(X.validarPartidoExterno({ ...datos, jugadoEl: X.moverDia(HOY, -181) }, filas, opciones),
    'Sólo se registran partidos de los últimos 180 días');
  assert.equal(X.validarPartidoExterno(datos, f.filas, opciones),
    'Marca al menos a un jugador que haya jugado');

  filas = N.ajustarCampo(filas, 'a', 'goles', 1);
  filas = N.ajustarCampo(filas, 'a', 'goles', 1);
  assert.equal(X.validarPartidoExterno(datos, filas, opciones),
    'Los goles de los jugadores suman más que los goles a favor');

  filas = N.ajustarCampo(filas, 'a', 'goles', -1);
  filas = N.ajustarCampo(filas, 'a', 'asistencias', 1);
  filas = N.alternarAsistencia(filas, 'b');
  filas = N.ajustarCampo(filas, 'b', 'asistencias', 1);
  assert.equal(X.validarPartidoExterno(datos, filas, opciones), 'Hay más asistencias que goles a favor');

  filas = N.ajustarCampo(filas, 'b', 'asistencias', -1);
  assert.equal(X.validarPartidoExterno(datos, filas, opciones), null);
});

test('para guardar van sólo los que jugaron', () => {
  const f = formulario();
  const filas = N.ajustarCampo(N.alternarAsistencia(f.filas, 'b'), 'b', 'goles', 1);
  const p = X.partidoExternoParaGuardar({ ...f.datos, rivalNombre: '  Rival  ', lugar: '  ', golesAFavor: 1 }, filas);
  assert.equal(p.datos.rival_nombre, 'Rival');
  assert.equal(p.datos.lugar, null);
  assert.deepEqual(p.filas, [{ user_id: 'b', goles: 1, asistencias: 0, amarillas: 0, rojas: 0, mvp: false }]);
});

test('el cupo de la semana se explica', () => {
  assert.equal(X.textoCupoSemanal(1), 'Quedan 2 de 3 esta semana');
  assert.equal(X.textoCupoSemanal(3), 'El club ya registró 3 partidos fuera de la app esta semana');
});

test('las vistas separan lo de la app de lo de afuera', () => {
  const est = N.normalizarEstadisticas({
    premium: true,
    jugadores: [
      { user_id: 'a', username: 'ana', partidos: 2, goles: 1, asistencias: 0, mvps: 0 },
      { user_id: 'b', username: 'beto', partidos: 1, goles: 0, ext_partidos: 2, ext_goles: 4, ext_mvps: 1 },
    ],
    externos: [{ id: 'p1', jugado_el: '2026-12-01', rival_nombre: 'X', goles_a_favor: 4, goles_en_contra: 0, jugadores: 3 }],
    externos_total: 1,
  });
  assert.equal(est.externos.length, 1);
  assert.equal(est.externosTotal, 1);

  const todo = X.jugadoresSegunVista(est.jugadores, 'todo');
  assert.equal(todo[0].username, 'beto');
  assert.equal(todo[0].goles, 4);
  assert.equal(todo[0].partidos, 3);

  const app = X.jugadoresSegunVista(est.jugadores, 'app');
  assert.equal(app[0].username, 'ana');
  assert.equal(app.find((j) => j.username === 'beto').goles, 0);

  const fuera = X.jugadoresSegunVista(est.jugadores, 'fuera');
  assert.equal(fuera[0].goles, 4);
  assert.equal(fuera.find((j) => j.username === 'ana').partidos, 0);
});
