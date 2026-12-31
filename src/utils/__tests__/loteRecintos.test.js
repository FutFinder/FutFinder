/**
 * Dueños de recintos (lote de la migración 287).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const A = require('../recintoAgenda.js');
const P = require('../recintoPantallas.js');

const leer = (p) => fs.readFileSync(path.resolve(__dirname, '../../..', p), 'utf8');

test('una reserva sin organizador dice «Cuenta eliminada», nunca «@null»', () => {
  assert.equal(A.organizadorVisible({ organizador_username: 'usuario' }), '@usuario');
  assert.equal(A.organizadorVisible({ organizador_username: null }), 'Cuenta eliminada');
  for (const f of ['ReservaRecinto', 'AgendaRecinto', 'PanelRecinto', 'CalendarioCancha', 'OcuparHorario']) {
    const sinTitulo = leer(`src/screens/${f}Screen.js`).split('\n').filter((l) => !l.includes('title={'));
    assert.doesNotMatch(sinTitulo.join('\n'), /@\$?\{[\w.]*organizador_username/, f);
  }
});

test('la cancelación dice quién y por qué sólo si fue el recinto', () => {
  assert.equal(A.textoDeCancelacion({}), null);
  assert.equal(
    A.textoDeCancelacion({ cancelacion: { por_recinto: true, usuario: 'usuario', motivo: 'Se cortó la luz' } }),
    'La canceló @usuario, de tu recinto. Motivo: Se cortó la luz'
  );
  assert.match(A.textoDeCancelacion({ cancelacion: { por_recinto: true, usuario: null, motivo: null } }), /alguien de tu recinto\.$/);
  assert.match(A.textoDeCancelacion({ cancelacion: { por_recinto: false } }), /no tu recinto/);
});

test('avisa las horas ya ocupadas del rango, una vez cada una', () => {
  const bloqueo = { id: 'b1', hora_inicio: '09:00', hora_fin: '11:00' };
  const slots = [
    { hora_inicio: '09:00', estado: 'bloqueada', bloqueo },
    { hora_inicio: '10:00', estado: 'bloqueada', bloqueo },
    { hora_inicio: '11:00', estado: 'libre' },
  ];
  assert.deepEqual(P.bloqueosQueChocan(slots, '09:00', '12:00'), [bloqueo]);
  assert.deepEqual(P.bloqueosQueChocan(slots, '11:00', '12:00'), []);
});

const partido = [
  { hora_apertura: '09:00:00', hora_cierre: '13:00:00' },
  { hora_apertura: '17:00:00', hora_cierre: '20:00:00' },
];

test('con horario partido, la tarifa de la tarde tiene sus bloques', () => {
  const r = P.bloquesDeTarifaEnDia({ horarios: partido, horaDesde: '18:00', horaHasta: '20:00', duracionSlotMin: 60 });
  assert.deepEqual(r.dentro, ['18:00', '19:00']);
  assert.equal(r.elDelBorde, null);
  const m = P.bloquesDeTarifaEnDia({ horarios: partido, horaDesde: '11:00', horaHasta: '18:00', duracionSlotMin: 60 });
  assert.deepEqual(m.dentro, ['11:00', '12:00', '17:00']);
  assert.equal(m.elDelBorde, '18:00');
  assert.deepEqual(P.bloquesDeTarifaEnDia().dentro, []);
  assert.equal(P.rangosDeAtencion(partido), '09:00–13:00 y 17:00–20:00');
});

test('la pantalla de tarifas usa todos los tramos del día', () => {
  assert.doesNotMatch(leer('src/screens/TarifasScreen.js'), /horariosDelDia\([^)]*\)\[0\]/);
});

test('el límite de uso de la solicitud llega con su propio texto', () => {
  assert.match(leer('src/services/solicitudRecinto.js'), /details === 'RATE_LIMIT'\s*\? error\.message/);
  assert.match(leer('supabase/functions/solicitud-recinto/index.ts'), /details === "RATE_LIMIT"/);
});

test('una solicitud contactada sigue en pie y no se ofrece corregirla', () => {
  assert.match(leer('src/services/solicitudRecinto.js'), /\.in\('estado', \['nueva', 'contactada'\]\)/);
  assert.match(leer('src/screens/ReservasScreen.js'), /!contactada \? \(\s*<Button\s*label="Corregir mi solicitud"/);
});

test('ninguna pantalla promete que el equipo carga el recinto', () => {
  assert.doesNotMatch(leer('src/screens/SolicitudRecintoScreen.js'), /cargamos (tu recinto|contigo)|lo cargamos|carguemos el recinto/);
});

test('sin cuenta agregada no se puede aceptar el acuerdo de pagos', () => {
  assert.match(leer('src/screens/DatosPagoRecintoScreen.js'), /disabled=\{!!enviando \|\| !info\.datos\}/);
});
