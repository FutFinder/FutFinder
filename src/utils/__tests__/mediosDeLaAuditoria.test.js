/**
 * Los medios de la auditoría profunda (2026-12-25) que son sólo de la app.
 * Las reglas se prueban directo; lo que vive en una pantalla, por su texto.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { estadoDeOnboarding } = require('../routing.js');
const { vistaDePartidosCerca } = require('../clubsHomeSources.js');
const { participacionEstado, cuentaComoParticipacion, esProximoPartido } = require('../playerMeta.js');
const { trustLabel, motivoDeEnvio, enviadaHace } = require('../chatMeta.js');
const { textosDelReclamo } = require('../trueScore.js');
const { normalizarTareas } = require('../clubsHomeTasks.js');
const { miAccion, cargaParaMiParte, textoDeAvisados } = require('../pagoDividido.js');
const { accionesDeReserva } = require('../misReservas.js');
const { plazoDeAsistencia } = require('../../services/matchRules.js');

const src = (r) => fs.readFileSync(path.join(__dirname, '../..', r), 'utf8');
const H = 3600 * 1000;
const enHoras = (h) => new Date(Date.now() + h * H).toISOString();

test('alta: un corte de red es «no se sabe» para la guarda, y no se memoriza', () => {
  const red = { error: { message: 'Failed to fetch' } };
  assert.equal(estadoDeOnboarding(red, { siFalla: null }), null);
  assert.equal(estadoDeOnboarding({ error: { code: 'PGRST116' } }, { siFalla: null }), false);
  assert.match(src('navigation/withAuthGuard.js'), /getOnboardingState\(\{ siFalla: null \}\)/);
});

test('¿Dónde juegas?: sin saber la edad no se da el alta, y la ubicación sólo se activa si se guardó', () => {
  const s = src('screens/LocationPermissionScreen.js');
  assert.match(s, /if \(errLeer\) \{\s*setGuardando\(false\);[\s\S]{0,160}return;/);
  assert.match(s, /error: errGuardar \} = await saveMyLocation/);
  assert.ok(s.indexOf('accessibilityRole="checkbox"') < s.indexOf("'Entrar a FutFinder'"), 'la casilla va antes del botón');
});

test('Inicio: mientras carga no afirma que no hay partidos', () => {
  assert.equal(vistaDePartidosCerca({ cargado: false }), 'cargando');
  assert.equal(vistaDePartidosCerca({ cargado: false, error: {} }), 'error');
  assert.equal(vistaDePartidosCerca({ cargado: true }), 'vacio');
});

test('perfil: un partido cancelado no es próximo ni participación, y se dice', () => {
  const cancelado = { estado: 'inscrito', match: { estado: 'cancelado', hora: enHoras(5) } };
  assert.equal(participacionEstado(cancelado).label, 'Cancelado');
  assert.equal(cuentaComoParticipacion(cancelado), false);
  assert.equal(esProximoPartido(cancelado), false);
  const vivo = { estado: 'inscrito', match: { estado: 'abierto', hora: enHoras(5) } };
  assert.equal(esProximoPartido(vivo), true);
  assert.equal(cuentaComoParticipacion(vivo), true);
});

test('perfil: todo próximo es también participación (una solicitud no es ninguna)', () => {
  const pendiente = { estado: 'pendiente', match: { estado: 'abierto', hora: enHoras(5) } };
  assert.equal(esProximoPartido(pendiente), false);
  assert.equal(cuentaComoParticipacion(pendiente), false);
});

test('perfil: un fallo de carga no se dibuja como vacío', () => {
  const svc = src('services/profile.js');
  const ini = svc.indexOf('export async function getAttendanceHistoryFor(');
  assert.match(svc.slice(ini, svc.indexOf('getConteoDeAsistencias', ini)), /return null;/);
  const s = src('screens/ProfileScreen.js');
  assert.match(s, /No pudimos cargar las participaciones/);
  assert.match(s, /setClubsDelPerfil\(clubs\.error \? null/);
  assert.match(src('components/player/PlayerPhotoGallery.js'), /No pudimos cargar las fotos/);
});

test('chat: con TrueScore la lista muestra el mismo puntaje que el perfil', () => {
  const nuevo = { trust_score: 75, asistencias_confirmadas: 0 };
  assert.equal(trustLabel(nuevo, { ts: true }), '75');
  assert.equal(trustLabel(nuevo, { ts: false }), 'N.A.');
});

test('chat: «No se envió» dice por qué cuando el servidor lo dijo', () => {
  assert.equal(motivoDeEnvio({ code: 'P0001', message: 'Hiciste demasiadas solicitudes seguidas.' }), 'Hiciste demasiadas solicitudes seguidas.');
  assert.equal(motivoDeEnvio({ code: '42501', message: 'new row violates row-level security' }), 'Ya no puedes escribir en este chat.');
  assert.equal(motivoDeEnvio({ message: 'TypeError: Failed to fetch' }), null);
  assert.equal(motivoDeEnvio({ code: '23505', message: 'duplicate key' }), null);
});

test('amigos: cuándo se envió la solicitud, en palabras', () => {
  const ahora = new Date(2026, 11, 26, 15, 0);
  assert.equal(enviadaHace(new Date(2026, 11, 26, 9).toISOString(), ahora), 'Enviada hoy');
  assert.equal(enviadaHace(new Date(2026, 11, 25, 23).toISOString(), ahora), 'Enviada ayer');
  assert.equal(enviadaHace(new Date(2026, 11, 23, 23).toISOString(), ahora), 'Enviada hace 3 días');
});

test('aviso emergente: se marca leído, dice lo que falta y no apila Main', () => {
  const s = src('components/NotificationToastHost.js');
  assert.match(s, /markAsRead\(n\.id\)/);
  assert.match(s, /pop: screen === 'Main'/);
  assert.doesNotMatch(s, /onMissing: \(\) => \{\}/);
});

test('asistencia: hecha, vencida o abierta, con el plazo que rige', () => {
  const m = (h, extra) => ({ hora: enHoras(-h), duracion_min: 60, ...extra });
  assert.equal(plazoDeAsistencia(m(-2)), null);
  assert.equal(plazoDeAsistencia(m(3), { horas: 24 }).estado, 'abierta');
  assert.match(plazoDeAsistencia(m(3), { horas: 72 }).texto, /72 h/);
  assert.equal(plazoDeAsistencia(m(48), { horas: 24 }).estado, 'vencida');
  assert.equal(plazoDeAsistencia(m(3, { asistencia_confirmada_at: enHoras(-1) }), { horas: 24 }).estado, 'hecha');
});

test('reclamo: distingue la ausencia del atraso, y sin la marca no afirma', () => {
  const r = { usuario: 'usuario' };
  assert.match(textosDelReclamo(r, [{ username: 'usuario', asistencia: 'no_fue' }]).boton, /fue al partido/);
  assert.match(textosDelReclamo(r, [{ username: 'usuario', asistencia: 'tarde' }]).boton, /a tiempo/);
  assert.doesNotMatch(textosDelReclamo(r, []).titulo, /a tiempo|sí fue/);
});

test('tareas del club: quien puede responder el desafío no lee «responde un admin»', () => {
  const fuentes = { desafiosRecibidos: [{ id: 'd1', estado: 'pendiente', otroClub: { id: 'c2', nombre: 'Rival' } }] };
  const t = (o) => normalizarTareas(fuentes, { rol: 'capitan', ...o })[0];
  const con = t({ puedeNegociar: true, puedeResponder: true });
  assert.equal(con.cta, 'Responder');
  assert.doesNotMatch(con.subtitle, /responde un admin/);
  assert.match(t({ puedeNegociar: true }).subtitle, /responde un admin/);
});

test('reservas: quien rechazó no espera ni paga', () => {
  const d = { estado: 'armando', miEstado: 'rechazado', miListo: false, cuota: 5000 };
  assert.equal(miAccion(d), null);
  const [grupo] = accionesDeReserva({ cupos: 2, estado: 'armando', miEstado: 'rechazado' });
  assert.equal(grupo.label, 'Ver el grupo');
});

test('reservas: nunca se pide cargar menos que el mínimo', () => {
  assert.deepEqual(cargaParaMiParte(5000, 4700), { falta: 300, cargar: 1000 });
  assert.deepEqual(cargaParaMiParte(5000, 1000), { falta: 4000, cargar: 4000 });
  assert.equal(cargaParaMiParte(5000, 9000).cargar, 0);
  assert.equal(textoDeAvisados(1), 'Le avisamos a 1 persona.');
  assert.equal(textoDeAvisados(3), 'Les avisamos a 3 personas.');
});

test('reservas: vencida se explica, el desafío se pide y Limpiar limpia todo', () => {
  assert.match(src('screens/ArmarReservaScreen.js'), /\['rechazada', 'cancelada', 'vencida'\]/);
  const r = src('screens/ReservasScreen.js');
  assert.match(r, /cancelacion_estado === 'solicitada'/);
  assert.match(r, /setFiltros\(FILTROS_INICIALES\);\s*setSoloFutbol7\(false\);\s*setHasta30k\(false\);/);
  assert.match(src('screens/FechaHoraScreen.js'), /La cancha no atiende este día/);
});

test('clubes: invitaciones con tres clubes, permisos sin señal y zona obligatoria', () => {
  assert.match(src('screens/ClubDetailScreen.js'), /!soyMiembro && \(!tengoMaxClubs \|\| invitacion/);
  assert.doesNotMatch(src('components/club/ClubExplorer.js'), /!modoRival && \(mine \|\| \[\]\)\.length </);
  assert.match(src('screens/PermisosClubScreen.js'), /No pudimos cargar los permisos/);
  assert.match(src('screens/EditClubScreen.js'), /if \(!region \|\| !comuna\)/);
  assert.match(src('screens/ClubsScreen.js'), /todas \? tasks : reparto\.visibles/);
});
