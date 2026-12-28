/**
 * Un partido normal de punta a punta, como organizador y como jugador (prueba
 * en la app, 2026-12-28).
 *
 * Se ejecutan con: npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (r) => fs.readFileSync(path.join(__dirname, '../..', r), 'utf8');
let R;
test.before(async () => { R = await import('../../services/matchRules.js'); });

test('el título armado por la app sigue a la modalidad y a la comuna', () => {
  const f = { titulo: 'Fútbol 5 en Ñuñoa', modalidad: 'futbol5', comuna: 'Ñuñoa' };
  assert.equal(R.conTituloAlDia(f, { ...f, modalidad: 'futbol7' }).titulo, 'Fútbol 7 en Ñuñoa');
  // Cambiar de región deja la comuna vacía un momento y no pierde el hilo.
  const sinComuna = R.conTituloAlDia(f, { ...f, comuna: '' });
  assert.equal(R.conTituloAlDia(sinComuna, { ...sinComuna, comuna: 'Macul' }).titulo, 'Fútbol 5 en Macul');
});

test('un título propio no se toca', () => {
  const f = { titulo: 'Pichanga del jueves', modalidad: 'futbol5', comuna: 'Ñuñoa' };
  assert.equal(R.conTituloAlDia(f, { ...f, modalidad: 'futbol7' }).titulo, 'Pichanga del jueves');
  const auto = { ...f, titulo: 'Fútbol 5 en Ñuñoa' };
  assert.equal(R.conTituloAlDia(auto, { ...auto, titulo: 'La revancha' }).titulo, 'La revancha');
  assert.equal(R.conTituloAlDia(auto, { ...auto, titulo: '' }).titulo, '');
});

test('Editar aplica el título al día y no deja bajar de los asientos ocupados', () => {
  const src = leer('screens/EditMatchScreen.js');
  assert.equal(src.match(/setForm\(\(f\) => conTituloAlDia\(/g)?.length, 2);
  assert.match(src, /min=\{minCupos \+ \(usaAsientos \? 1 : 0\)\}/);
});

test('los inscritos se dicen sin contradecir a Gestionar', () => {
  assert.equal(R.otrosInscritos(0), 'Todavía no se inscribe nadie más');
  assert.equal(R.otrosInscritos(1), '1 jugador inscrito además de ti');
  assert.equal(R.otrosInscritos(3), '3 jugadores inscritos además de ti');
  assert.equal(R.otrosInscritos(3, { esOrganizador: false }), '3 jugadores inscritos');
});

test('quien quedó ausente o atrasado encuentra dónde reclamar', () => {
  const ajustes = { fase1: true, fase2: true, reclamo_confirmaciones: 2, reclamo_plazo_horas: 48 };
  const yo = { user_id: 'yo', asistencia: 'no_fue' };
  const org = { user_id: 'o', is_organizer: true, asistencia: 'asistio' };
  const a = { user_id: 'a', asistencia: 'asistio' };
  const b = { user_id: 'b', asistencia: 'tarde' };
  assert.match(R.accesoAlReclamo(yo, [yo, org, a, b], ajustes).detalle, /reclámala ahí dentro de 48 h/);
  // Sin compañeros suficientes el servidor lo rechazaría: no se promete.
  assert.doesNotMatch(R.accesoAlReclamo(yo, [yo, org, a], ajustes).detalle, /reclám/);
  assert.equal(R.accesoAlReclamo({ ...yo, asistencia: 'asistio' }, [a, b], ajustes), null);
  assert.equal(R.accesoAlReclamo(yo, [a, b], { fase1: false }), null);
  assert.equal(R.accesoAlReclamo(undefined, [], ajustes), null);
  assert.match(leer('screens/MatchDetailScreen.js'), /\{reclamo \? \([\s\S]{0,220}TrustScoreHistory/);
});

test('un aviso que se apaga solo no borra el que vino después', () => {
  for (const r of ['MatchDetail', 'ManageMatch', 'ReportarProblema', 'EditProfile']) {
    assert.doesNotMatch(leer(`screens/${r}Screen.js`), /setTimeout\(\(\) => set(Feedback|Banner)\(null\)/, r);
  }
});

test('el resultado de una acción se ve aunque la página esté bajada', () => {
  for (const r of ['MatchDetail', 'ManageMatch']) {
    const src = leer(`screens/${r}Screen.js`);
    assert.match(src, /ref=\{scrollRef\}/, r);
    const say = src.slice(src.indexOf('const say = '));
    assert.match(say.slice(0, 700), /scrollRef\.current\?\.scrollTo/, r);
  }
});

test('en la lista de asientos la etiqueta no le quita espacio al nombre', () => {
  const src = leer('components/partidos/ListaDeAsientos.js');
  assert.match(src, /etiquetaAbajo = !!etiqueta && !conCuenta && editable/);
  assert.match(src, /etiqueta && !etiquetaAbajo \? <Tag/);
  assert.match(src, /Liberar el asiento \$\{numero\}/);
});

test('el motivo elegido al cancelar llega a los jugadores', async () => {
  const { motivoParaLosJugadores: m } = await import('../../utils/motivoDeCancelacion.js');
  assert.equal(m('', 'lluvia'), 'Lluvia');
  assert.equal(m(' La cancha se inundó ', 'cierre_cancha'), 'Cierre de cancha. La cancha se inundó');
  assert.equal(m('', 'otro'), null);
  assert.equal(m('Falta gente', 'otro'), 'Falta gente');
  assert.equal(m('Falta gente'), 'Falta gente');
  assert.match(leer('screens/ManageMatchScreen.js'), /motivoParaLosJugadores\(reason, ts \? tipoCancelacion : null\)/);
});
