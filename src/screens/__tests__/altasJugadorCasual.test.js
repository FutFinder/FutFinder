/**
 * Las contradicciones graves que veía un jugador casual (2026-12-24).
 *
 * La lista completa está en el historial de git (`docs/errores-jugador-casual.md`). Acá se fija lo
 * que cada pantalla decía mal y el servidor desmentía.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const R = require('../../services/matchRules.js');
const { describirContrasenaActual, describirCodigoDeCorreo } = require('../../services/authPolicy.js');
const { textoDeCancelacion } = require('../../utils/misReservas.js');

const SRC = path.join(__dirname, '..', '..');
const leer = (p) => fs.readFileSync(path.join(SRC, p), 'utf8');

const AHORA = new Date('2026-12-24T20:00:00Z');
const enMinutos = (m) => new Date(AHORA.getTime() + m * 60000).toISOString();

// ── Cambiarse de partido ───────────────────────────────────────────

test('no se ofrece cambiarse cuando el servidor lo va a rechazar', () => {
  const base = { conflict: true, titulo: 'Pichanga', canSwap: true };
  assert.equal(R.motivoSinCambio(null), null);
  assert.equal(R.motivoSinCambio(base), null);
  assert.match(R.motivoSinCambio({ ...base, canSwap: false }), /menos de 2 horas/);
  assert.match(R.motivoSinCambio({ ...base, esDeClubes: true }), /nómina del club/);
});

test('organizar el partido que choca se lee del nombre que manda el servidor', () => {
  // `get_schedule_conflict` (migración 104) manda `iAmHost`; la pantalla leía
  // `isOrganizer`, que no existe, y nunca avisaba que se cancelaba el partido.
  assert.match(leer('screens/MatchDetailScreen.js'), /isOrganizerOf = \(c\) => !!c\?\.iAmHost/);
});

// ── El link de un asiento guardado ─────────────────────────────────

test('el asiento guardado salta el puntaje y la edad, y nada más', () => {
  const partido = { id: 'm', estado: 'abierto', hora: enMinutos(600), cupos_disponibles: 3, min_trust_score: 90 };
  const ctx = { match: partido, myId: 'yo', myProfile: { trust_score: 75 }, online: true, ahora: AHORA };
  const bloqueado = R.getCtaState(ctx);
  assert.equal(bloqueado.kind, 'bloqueado');
  assert.equal(R.ctaDelAsiento(bloqueado).label, 'Tomar mi asiento');

  const suspendido = R.getCtaState({ ...ctx, myProfile: { trust_score: 95, suspended: true } });
  assert.equal(R.ctaDelAsiento(suspendido).kind, 'bloqueado');
});

// ── Mi solicitud ───────────────────────────────────────────────────

test('«Mi solicitud» mira también el partido', () => {
  const pendiente = { estado: 'pendiente' };
  const futuro = { estado: 'abierto', hora: enMinutos(600), duracion_min: 60 };
  const tipo = (mine, match) => R.estadoDeMiSolicitud(mine, match, AHORA).tipo;
  assert.equal(tipo(null, futuro), 'ninguna');
  assert.equal(tipo({ estado: 'cancelado' }, futuro), 'ninguna');
  assert.equal(tipo(pendiente, futuro), 'pendiente');
  assert.equal(tipo({ estado: 'inscrito' }, futuro), 'aceptada');
  assert.equal(tipo(pendiente, { ...futuro, estado: 'cancelado' }), 'cerrada');
  assert.equal(tipo({ estado: 'inscrito' }, { ...futuro, estado: 'cancelado' }), 'cerrada');
  assert.equal(tipo(pendiente, { ...futuro, hora: enMinutos(-10) }), 'cerrada');
  assert.equal(tipo(pendiente, { ...futuro, hora: enMinutos(-600) }), 'cerrada');
});

// ── Calificar ──────────────────────────────────────────────────────

test('las calificaciones se abren cuando el servidor las acepta (90 min) y el partido terminó', () => {
  const p = (haceMin, duracion_min) => ({ estado: 'finalizado', hora: enMinutos(-haceMin), duracion_min });
  assert.equal(R.evaluacionesAbiertas(p(70, 60), AHORA), false);
  assert.equal(R.evaluacionesAbiertas(p(90, 60), AHORA), true);
  assert.equal(R.evaluacionesAbiertas(p(100, 120), AHORA), false);
  assert.equal(R.evaluacionesAbiertas(p(120, 120), AHORA), true);
  assert.equal(R.puedeCalificar(p(70, 60), { estado: 'confirmado_gps' }, AHORA), false);
});

// ── Publicar ───────────────────────────────────────────────────────

test('un rango de edad mal escrito sólo bloquea si es el que se va a publicar', () => {
  const malo = { edadMin: '40', edadMax: '20' };
  assert.equal(R.validateDraft({ ...malo, edadPreset: 0 }, 1).edad, undefined);
  assert.match(R.validateDraft({ ...malo, edadPreset: -1 }, 1).edad, /menor que la máxima/);
});

// ── Cuenta ─────────────────────────────────────────────────────────

test('sin red no se dice «contraseña incorrecta»', () => {
  assert.equal(describirContrasenaActual(null), null);
  assert.equal(describirContrasenaActual({ code: 'invalid_credentials' }).titulo, 'Contraseña incorrecta');
  const red = describirContrasenaActual({ message: 'Failed to fetch' });
  assert.ok(!/incorrecta/i.test(red.titulo));
  assert.match(red.message, /Sin conexión/);
  assert.match(describirContrasenaActual({ code: 'over_request_rate_limit' }).message, /Demasiados intentos/);
  assert.equal(describirCodigoDeCorreo({ code: 'otp_expired' }).titulo, 'Código incorrecto');
  assert.ok(!/incorrecto/i.test(describirCodigoDeCorreo({ message: 'Failed to fetch' }).titulo));
});

test('a quien ya tenía cuenta se le dice que su contraseña cambió', () => {
  assert.match(leer('screens/VerificationScreen.js'), /Tu contraseña ahora es la que acabas de escribir/);
});

// ── Clubes ─────────────────────────────────────────────────────────

test('una invitación del club se acepta o rechaza, no se «cancela»', () => {
  for (const p of ['screens/ClubDetailScreen.js', 'screens/ClubMembersScreen.js']) {
    const src = leer(p);
    assert.match(src, /myRequest\?\.tipo === 'invitacion'/, p);
    assert.match(src, /Aceptar invitación/, p);
    assert.match(src, /respondToRequest\(myRequest\.id, aceptar\)/, p);
  }
});

// ── Reservas ───────────────────────────────────────────────────────

test('una reserva que ya pasó no dice que quedan menos de 12 horas', () => {
  const r = { estado: 'confirmada', puedeCancelar: false };
  assert.equal(textoDeCancelacion({ ...r, inicio: enMinutos(-60) }, AHORA), null);
  assert.match(textoDeCancelacion({ ...r, inicio: enMinutos(60) }, AHORA), /menos de 12 horas/);
});

test('nadie promete cambiar entre cuántos se divide, porque no hay dónde', () => {
  const usan = ['screens', 'components'].flatMap((d) =>
    fs.readdirSync(path.join(SRC, d), { recursive: true })
      .filter((f) => String(f).endsWith('.js') && !String(f).includes('__tests__'))
      .filter((f) => leer(path.join(d, String(f))).includes('recalcularCuota(')));
  // Si algún día se conecta, esta prueba y los textos se revisan juntos.
  assert.deepEqual(usan, []);
  assert.ok(!/Puedes cambiar entre cuántos/.test(leer('screens/ResumenReservaScreen.js')));
  assert.ok(!/cambia entre cuántos/.test(leer('utils/pagoDividido.js')));
});

test('sin pedir asistencia, «Gestionar partido» no dice que el puntaje baja (237)', () => {
  const src = leer('screens/ManageMatchScreen.js');
  assert.equal(src.match(/match\?\.pedir_asistencia === false/g)?.length, 2);
  assert.match(src, /Como publicaste sin pedir asistencia, tu TrueScore no cambió/);
});
