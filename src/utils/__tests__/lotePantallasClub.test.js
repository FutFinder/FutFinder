/**
 * Pantallas y nóminas de clubes (lote de la migración 289).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const N = require('../nominaFinal.js');
const X = require('../partidosExternos.js');
const H = require('../historialClub.js');
const R = require('../rivalClubsQuery.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');
const cuerpo = (src, desde) => src.slice(src.indexOf(desde), src.indexOf('\n}\n', src.indexOf(desde)));
const fila = (userId, extra = {}) => ({ ...N.normalizarFila({ user_id: userId, username: userId }), ...extra });

test('la nómina no pasa del marcador confirmado, y sin marcador no hay tope', () => {
  const filas = [fila('a', { goles: 2 }), fila('b', { goles: 9, asistio: false })];
  assert.match(N.validarNomina(filas, 1), /suman 2 y el club hizo 1/);
  assert.equal(N.validarNomina(filas, 2), null);
  assert.equal(N.validarNomina(filas, 5), null, 'menos sí: hay autogoles');
  assert.equal(N.validarNomina(filas), null);
  assert.match(N.validarNomina([fila('a')], 0) || 'nada', /nada/);
  assert.match(N.validarNomina([fila('a', { asistencias: 1 })], 0), /asistencias/);
});

test('quien pagó y salió del club sigue siendo una opción', () => {
  const nomina = { integrantes: [{ userId: 'a', username: 'a' }], cobro: { pagadorId: 'z', pagadorUsername: 'zeta' } };
  assert.deepEqual(N.opcionesDePagador(nomina).map((i) => i.username), ['a', 'zeta (ya no está)']);
  assert.equal(N.opcionesDePagador({ ...nomina, cobro: { pagadorId: 'a' } }).length, 1);
  assert.equal(N.opcionesDePagador({ ...nomina, cobro: {} }).length, 1);
});

test('se suma a quien jugó sin inscribirse, y se deshace con un toque', () => {
  const integrantes = [{ userId: 'a', username: 'a' }, { userId: 'b', username: 'b' }];
  const filas = N.sumarIntegrante([fila('a')], integrantes[1]);
  assert.deepEqual(filas.map((f) => [f.userId, f.asistio]), [['a', true], ['b', true]]);
  assert.deepEqual(N.integrantesPorSumar(integrantes, filas), []);
  assert.equal(N.sumarIntegrante(filas, integrantes[1]), filas);
  assert.deepEqual(N.alternarAsistencia(filas, 'b').map((f) => f.userId), ['a']);
  assert.equal(N.alternarAsistencia(filas, 'a')[0].asistio, false, 'un inscrito queda como que no fue');
  assert.deepEqual(Object.keys(N.filasParaGuardar(filas)[1]).includes('agregado'), false);
});

test('corregir un partido de afuera conserva a quien ya salió del club', () => {
  const f = X.normalizarFormularioExterno({
    premium: true, hoy: '2026-12-31', integrantes: [{ user_id: 'a', username: 'a' }],
    partido: { id: 'p', jugado_el: '2026-05-01', goles_a_favor: 3, rival_nombre: 'Rival',
      filas: [{ user_id: 'a', goles: 1 }, { user_id: 'z', username: 'zeta', goles: 2 }] },
  });
  assert.deepEqual(X.partidoExternoParaGuardar(f.datos, f.filas).filas.map((x) => [x.user_id, x.goles]), [['a', 1], ['z', 2]]);
  assert.match(X.validarPartidoExterno(f.datos, f.filas, { hoy: f.hoy }), /180 días/);
  assert.equal(X.validarPartidoExterno(f.datos, f.filas, { hoy: f.hoy, fechaGuardada: '2026-05-01' }), null);
  assert.match(X.validarPartidoExterno({ ...f.datos, jugadoEl: '2026-04-30' }, f.filas, { hoy: f.hoy, fechaGuardada: '2026-05-01' }), /180 días/);
});

test('las listas de estadísticas crecen de a tramos sin repetir', () => {
  const d = N.normalizarEstadisticas({ premium: true, partidos: [{ match_id: 1 }], partidos_total: 3, externos: [{ id: 9 }], externos_total: 1 });
  assert.equal(d.partidosTotal, 3);
  assert.deepEqual(N.sumarTramo(d, false, [{ match_id: 1 }, { match_id: 2 }]).partidos.map((p) => p.matchId), [1, 2]);
  assert.deepEqual(N.sumarTramo(d, true, [{ id: 10 }]).externos.map((p) => p.id), [9, 10]);
});

test('el historial se recorre entero, desde el último que se vio', async () => {
  const filas = Array.from({ length: 120 }, (_, i) => ({ match_id: `m${i}`, club_local_id: 'a', club_visitante_id: 'b', goles_local: 1, goles_visitante: 0 }));
  const pedidos = [];
  const client = { rpc: async (_n, a) => {
    pedidos.push(a.p_despues_de ?? null);
    const i = a.p_despues_de ? filas.findIndex((f) => f.match_id === a.p_despues_de) + 1 : 0;
    return { data: filas.slice(i, i + a.p_limit), error: null };
  } };
  assert.equal((await H.cargarHistorialCompleto(client, 'a')).data.length, 120);
  assert.deepEqual(pedidos, [null, 'm49', 'm99']);
  assert.equal((await H.cargarHistorial(client, 'a', { limit: 50, despuesDe: 'm99' })).siguiente, null);
  const falla = await H.cargarHistorialCompleto({ rpc: async () => ({ data: null, error: { code: 'x', message: 'red' } }) }, 'a');
  assert.ok(falla.error);
});

test('buscar sin tildes encuentra, y % y _ son texto', () => {
  const visto = [];
  const q = { or: (f) => { visto.push(f); return q; } };
  R.filtrarPorNombre(q, 'atletico');
  R.filtrarPorNombre(q, 'a_%"b');
  R.filtrarPorNombre(q, '⚽');
  R.filtrarPorNombre(q, '  ');
  assert.deepEqual(visto, [
    'nombre.ilike."%atletico%",slug.ilike."%atletico%"',
    'nombre.ilike."%a\\\\_\\\\%\\"b%",slug.ilike."%ab%"',
    'nombre.ilike."%⚽%"',
  ]);
  const s = leer('src/services/clubs.js');
  assert.match(s, /q = filtrarPorNombre\(q, query\)/);
  assert.doesNotMatch(s, /ilike\('nombre'/);
});

test('los rivales de más cerca van primero, y sin comuna conocida al final', () => {
  const km = { a: 900, b: 2, c: null, d: 10 };
  assert.deepEqual(R.idsPorCercania({}, ['a', 'b', 'c', 'd'].map((id) => ({ id })), (_b, c) => km[c.id], 3), ['b', 'd', 'a']);
  assert.match(cuerpo(leer('src/services/clubs.js'), 'export async function listRivalCandidates'), /idsPorCercania\(base, deLaRegion, distanciaEntreClubesKm, limit\)/);
});

test('un fallo al leer no se muestra como «no tienes clubes» ni «no eres del club»', () => {
  const mis = cuerpo(leer('src/services/clubs.js'), 'export async function getMyClubs');
  assert.match(mis, /if \(errClubs\) \{[\s\S]*?return \{ data: \[\], error: errClubs \}/);
  assert.match(leer('src/screens/ClubLineupScreen.js'), /if \(eClub \|\| !c \|\| eMs \|\| eLu\)/);
});

test('el escudo y la portada dicen si no quedaron en el club', () => {
  const s = leer('src/services/storage.js');
  for (const f of ['uploadClubLogo', 'uploadClubBanner']) {
    assert.match(cuerpo(s, `export async function ${f}`), /return anotarEnElClub\(/, f);
  }
  assert.match(cuerpo(s, 'async function anotarEnElClub'), /\.select\('id'\)[\s\S]*if \(error\) return \{ error \}[\s\S]*!data\?\.length/);
});

test('invitar se deshace, rechazar no depende del tope y un club lleno no recibe solicitudes', () => {
  assert.match(leer('src/screens/ClubInviteScreen.js'), /retirarInvitacion\(clubId, player\.id\)/);
  assert.match(cuerpo(leer('src/services/clubs.js'), 'export async function retirarInvitacion'), /'tipo', 'invitacion'[\s\S]*'status', 'pending'[\s\S]*!data\?\.length/);
  const m = leer('src/screens/ClubMembersScreen.js');
  assert.match(m, /\{!soyMiembro && invitacion \? \(/);
  for (const p of ['ClubMembersScreen', 'ClubDetailScreen']) {
    assert.match(leer(`src/screens/${p}.js`), /!invitacion && \(myRequest \|\| !lleno\)/, p);
  }
  assert.match(leer('src/components/club/ClubExplorer.js'), /!clubLleno\(item, item\.total_miembros\)/);
});

test('los textos no afirman lo que la app no sabe', () => {
  assert.doesNotMatch(leer('src/services/clubs.js'), /Ya existe un club con ese nombre' /);
  assert.doesNotMatch(leer('src/screens/ClubMatchCalendarScreen.js'), /No hubo ningún encuentro/);
});
