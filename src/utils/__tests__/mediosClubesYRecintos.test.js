/**
 * Medios #93, #100-#102, #104, #129-#132 y #140 de la auditoría profunda.
 * Las reglas se prueban directo; lo que vive en una pantalla, por su texto.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { enlacesDeContacto, textoPagoDeReserva, reservasFueraDeHorario } = require('../recintoAgenda.js');
const { diaParaPrevisualizar } = require('../recintoPantallas.js');
const { comoCancha } = require('../reservasJugador.js');

const src = (r) => fs.readFileSync(path.join(__dirname, '../..', r), 'utf8');

test('#129: la reserva entre capitanes no se llama «Pago único»', () => {
  const r = { modalidad: 'capitanes', estado: 'armando', partes_total: 2, partes_pagadas: 1 };
  assert.match(textoPagoDeReserva(r), /dos capitanes: 1 de 2/);
  assert.match(textoPagoDeReserva({ modalidad: 'capitanes', estado: 'armando' }), /dos capitanes/);
  assert.match(textoPagoDeReserva({ modalidad: 'jugadores', n_jugadores: 10, partes_pagadas: 3 }), /entre 10: 3 ya pagaron/);
  assert.equal(textoPagoDeReserva({ modalidad: 'completa', medio_pago: 'tarjeta' }), 'Pago único con tarjeta.');
  assert.equal(textoPagoDeReserva({ modalidad: 'completa' }), 'Pago único con balance FutFinder.');
  assert.match(src('screens/ReservaRecintoScreen.js'), /textoPagoDeReserva\(reserva\)/);
});

test('#130: sin confirmar no hay contacto, aunque el servidor lo mande', () => {
  const c = { contacto_nombre: 'QA', contacto_telefono: '+56911111111' };
  assert.equal(enlacesDeContacto({ ...c, estado: 'armando' }), null);
  assert.equal(enlacesDeContacto({ ...c, estado: 'procesando' }), null);
  assert.ok(enlacesDeContacto({ ...c, estado: 'confirmada' }));
  assert.ok(enlacesDeContacto(c), 'una hora ocupada por el recinto no tiene estado');
  for (const p of ['screens/AgendaRecintoScreen.js', 'screens/ReservaRecintoScreen.js']) {
    assert.doesNotMatch(src(p), /reserva\.contacto_nombre/, p);
  }
});

test('#131: la vista previa usa las horas del día de la tarifa', () => {
  const horarios = [
    { dia_semana: 1, hora_apertura: '18:00', hora_cierre: '23:00' },
    { dia_semana: 6, hora_apertura: '09:00', hora_cierre: '23:00' },
  ];
  assert.equal(diaParaPrevisualizar(horarios, 6), 6);
  assert.equal(diaParaPrevisualizar(horarios, null), 1);
  assert.equal(diaParaPrevisualizar(horarios, 2), null, 'ese día no atiende');
  assert.equal(diaParaPrevisualizar([], null), null);
});

test('#132: una reserva confirmada fuera del horario se ve igual', () => {
  const slots = [{ hora_inicio: '18:00', reserva: { id: 'a' } }];
  const agenda = {
    reservas: [
      { id: 'a', cancha_id: 'k', estado: 'confirmada', hora_inicio: '18:00' },
      { id: 'b', cancha_id: 'k', estado: 'confirmada', hora_inicio: '10:00' },
      { id: 'c', cancha_id: 'k', estado: 'armando', hora_inicio: '11:00' },
      { id: 'd', cancha_id: 'otra', estado: 'confirmada', hora_inicio: '12:00' },
    ],
  };
  assert.deepEqual(reservasFueraDeHorario(slots, agenda, 'k').map((r) => r.id), ['b']);
  assert.deepEqual(reservasFueraDeHorario([], null, 'k'), []);
  assert.match(src('screens/CalendarioCanchaScreen.js'), /reservasFueraDeHorario\(/);
});

test('#140: el «desde» de cada cancha cuenta sus tarifas', () => {
  const k = comoCancha({ id: 'k', precio_hora: 25000, cancha_tarifas: [{ precio: 18000 }] });
  assert.equal(k.desde, 18000);
  assert.equal(k.desdeVaria, true);
  assert.equal(k.base, 25000);
  const sin = comoCancha({ id: 'k', precio_hora: 25000 });
  assert.deepEqual([sin.desde, sin.desdeVaria], [25000, false]);
  for (const p of ['screens/ComplejoDetailScreen.js', 'screens/ElegirCanchaScreen.js']) {
    assert.match(src(p), /formatCLP\(k\.desde\)/, p);
  }
});

test('#93: la ficha del club explica la sanción', () => {
  const s = src('screens/ClubDetailScreen.js');
  assert.match(s, /getSancionVigente\(\[clubId\]\)/);
  assert.match(s, /textoDeSancion\(sancion\)/);
});

test('#100: quien salió llega a sus cobros desde la ficha', () => {
  assert.match(src('screens/ClubDetailScreen.js'), /getCobrosClub\(clubId\)[\s\S]*navigate\('ClubCobros'/);
});

test('#101: Explorar pagina y saca las comunas de todo el catálogo', () => {
  assert.match(src('services/clubs.js'), /export async function listUbicacionesDeClubes/);
  const s = src('components/club/ClubExplorer.js');
  assert.match(s, /listUbicacionesDeClubes\(\)/);
  assert.match(s, /Ver más clubes/);
});

test('#102: el tablero filtra en el servidor y deja ver más', () => {
  const s = src('services/clubOpenChallenges.js');
  assert.match(s, /q\.eq\('modalidad', modalidad\)/);
  assert.match(s, /'!inner'/);
  assert.match(s, /q\.eq\('clubs\.comuna', comuna\)/);
  assert.match(src('screens/ClubChallengesScreen.js'), /Ver más desafíos/);
});

test('#104: el desafío directo pide y guarda el formato', () => {
  assert.match(src('screens/ClubChallengeScreen.js'), /Formato[\s\S]*FORMATOS/);
  assert.match(src('services/clubChallenges.js'), /modalidad \? \{ modalidad \}/);
  const { textoDeApertura } = require('../challengeThread.js');
  assert.match(textoDeApertura({ retador: 'A', retado: 'B', modalidad: 'futbol5' }), /desafió a B a fútbol 5\./);
});
