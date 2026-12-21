const test = require('node:test');
const assert = require('node:assert/strict');

const { goBackOrPartidos, irAPestana, planVolverALaPropuesta, irALaPropuesta } = require('../navigation.js');

/** Una navegación de mentira que anota lo que le piden. */
function falsa({ puedeVolver = true, conPopToTop = true, conPadre = false } = {}) {
  const hechos = [];
  const nav = {
    canGoBack: () => puedeVolver,
    goBack: () => hechos.push('goBack'),
    navigate: (r, p) => hechos.push(`navigate:${r}:${p?.screen || ''}`),
    hechos,
  };
  if (conPopToTop) nav.popToTop = () => hechos.push('popToTop');
  if (conPadre) nav.getParent = () => ({ popToTop: () => hechos.push('padre.popToTop') });
  return nav;
}

test('IR A UNA PESTAÑA VACÍA LA PILA PRIMERO', () => {
  // Cambiar la pestaña dejando el detalle del partido encima hace que el
  // botón parezca no hacer nada: la pestaña cambia DEBAJO de lo que se ve.
  // Pasó tal cual con «Reservar la cancha» en un desafío de clubes.
  const nav = falsa();
  irAPestana(nav, 'ReservasTab');
  assert.deepEqual(nav.hechos, ['popToTop', 'navigate:Main:ReservasTab']);
});

test('sin pila que vaciar, solo navega', () => {
  const nav = falsa({ puedeVolver: false });
  irAPestana(nav, 'ReservasTab');
  assert.deepEqual(nav.hechos, ['navigate:Main:ReservasTab']);
});

test('si la pila está en el padre, se vacía ahí', () => {
  const nav = falsa({ conPopToTop: false, conPadre: true });
  irAPestana(nav, 'ReservasTab');
  assert.deepEqual(nav.hechos, ['padre.popToTop', 'navigate:Main:ReservasTab']);
});

test('y si no hay ninguna forma de vaciar, al menos retrocede', () => {
  // Preferible a quedarse con la pantalla vieja encima sin decir nada.
  const nav = falsa({ conPopToTop: false });
  irAPestana(nav, 'ReservasTab');
  assert.deepEqual(nav.hechos, ['goBack', 'navigate:Main:ReservasTab']);
});

test('volver atrás cae a Partidos cuando no hay historial', () => {
  // Pasa con los enlaces compartidos, que abren el detalle directamente.
  const conHistorial = falsa();
  goBackOrPartidos(conHistorial);
  assert.deepEqual(conHistorial.hechos, ['goBack']);

  const sinHistorial = falsa({ puedeVolver: false });
  goBackOrPartidos(sinHistorial);
  assert.deepEqual(sinHistorial.hechos, ['navigate:Main:SearchTab']);
});

// ─── Volver a la propuesta con la cancha elegida (auditoría de flujos, B9) ───

const D = 'desafio-1';
const HILO = { key: 'h', name: 'ChatThread', params: { threadKey: `challenge:${D}` } };
const PROPUESTA = { key: 'p', name: 'ClubProposal', params: { challengeId: D, modo: 'crear' } };
const RECORRIDO = [
  { key: 'b', name: 'BuscarRecinto', params: { challengeId: D } },
  { key: 'c', name: 'ComplejoDetail', params: { complejoId: 'x' } },
  { key: 'f', name: 'FechaHora', params: { complejoId: 'x' } },
  { key: 'r', name: 'Resumen', params: { complejoId: 'x' } },
];
const MAIN = { key: 'm', name: 'Main' };
const CANCHA = { challengeId: D, modo: 'crear', canchaFutFinder: '{"canchaId":"c1"}' };

test('B9: con la propuesta abierta debajo, se vuelve a ELLA (no se abre otra ni se cierra el chat)', () => {
  const rutas = [MAIN, HILO, PROPUESTA, ...RECORRIDO];
  assert.deepEqual(planVolverALaPropuesta(rutas, D, CANCHA), { tipo: 'popTo' });

  const hechos = [];
  const nav = {
    getState: () => ({ routes: rutas }),
    popTo: (n, p, o) => hechos.push(['popTo', n, p, o]),
    dispatch: (a) => hechos.push(['dispatch', a]),
    navigate: (n) => hechos.push(['navigate', n]),
  };
  irALaPropuesta(nav, D, CANCHA);
  // `merge`: la propuesta conserva lo que tenía y suma la cancha.
  assert.deepEqual(hechos, [['popTo', 'ClubProposal', CANCHA, { merge: true }]]);
});

test('B9: desde la tarjeta del chat (sin propuesta), queda hilo + propuesta, sin el recorrido', () => {
  const plan = planVolverALaPropuesta([MAIN, HILO, ...RECORRIDO], D, CANCHA);
  assert.equal(plan.tipo, 'reset');
  assert.deepEqual(plan.routes.map((r) => r.name), ['Main', 'ChatThread', 'ClubProposal']);
  // El hilo es el mismo objeto (misma `key`): no se vuelve a montar.
  assert.equal(plan.routes[1], HILO);
  assert.deepEqual(plan.routes[2].params, CANCHA);

  const hechos = [];
  irALaPropuesta(
    { getState: () => ({ routes: [MAIN, HILO, ...RECORRIDO] }), dispatch: (a) => hechos.push(a), popTo: () => hechos.push('popTo') },
    D,
    CANCHA,
  );
  assert.equal(hechos.length, 1);
  assert.equal(hechos[0].type, 'RESET');
  assert.equal(hechos[0].payload.index, 2);
});

test('B9: la propuesta de OTRO desafío no se reutiliza', () => {
  // `popTo` caería en la última propuesta de la pila, sea cual sea.
  const otra = { key: 'o', name: 'ClubProposal', params: { challengeId: 'otro' } };
  const plan = planVolverALaPropuesta([MAIN, HILO, otra, ...RECORRIDO], D, CANCHA);
  assert.equal(plan.tipo, 'reset');
  assert.deepEqual(plan.routes.map((r) => r.name), ['Main', 'ChatThread', 'ClubProposal']);
});

test('B9: sin chat ni propuesta (recarga), se arma Main + hilo + propuesta', () => {
  const plan = planVolverALaPropuesta([MAIN, ...RECORRIDO], D, CANCHA);
  assert.deepEqual(plan.routes.map((r) => r.name), ['Main', 'ChatThread', 'ClubProposal']);
  assert.equal(plan.routes[1].params.threadKey, `challenge:${D}`);
});

test('B9: sin Main ni id, se apila sin más', () => {
  assert.deepEqual(planVolverALaPropuesta([], D, CANCHA), { tipo: 'navigate' });
  assert.deepEqual(planVolverALaPropuesta(undefined, D, CANCHA), { tipo: 'navigate' });
  assert.deepEqual(planVolverALaPropuesta([MAIN, HILO, PROPUESTA], null, CANCHA), { tipo: 'navigate' });
  const hechos = [];
  irALaPropuesta({ navigate: (n, p) => hechos.push([n, p]) }, D, CANCHA);
  assert.deepEqual(hechos, [['ClubProposal', CANCHA]]);
});
