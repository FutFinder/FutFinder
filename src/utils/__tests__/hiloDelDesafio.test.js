const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const T = require('../challengeThread.js');
const { resolveNotificationTarget } = require('../notificationTargets.js');
const { resolucionDeEstado, textoResolucion, conResoluciones } = require('../notificationInbox.js');
const { distanciaEntreClubes } = require('../distancia.js');
const { ESTADOS_ACTIVOS } = require('../../services/clubChallengeRules.js');

/**
 * Lo que se encontró caminando un desafío entero con dos clubes y dos cuentas
 * abiertas a la vez (2026-12-25).
 */

const SRC = path.resolve(__dirname, '../..');
const leer = (r) => fs.readFileSync(path.join(SRC, r), 'utf8');

const clubes = { a: { id: 'a', nombre: 'Club Norte' }, b: { id: 'b', nombre: 'Club Sur' } };
const desafio = {
  id: 'd1',
  club_retador_id: 'a',
  club_retado_id: 'b',
  created_at: '2026-08-10T12:00:00Z',
  fecha_propuesta: '2026-08-12T23:00:00Z',
  zona: 'Ñuñoa',
  mensaje: 'Juguemos un amistoso',
};

// ── el aviso «X desafió a tu club» ──────────────────────────────

test('tocar «X desafió a tu club» abre el hilo de ESE desafío, no el tablero abierto', () => {
  const t = resolveNotificationTarget({
    type: 'club_challenge',
    data: { challengeId: 'd1', clubRetadoId: 'b', clubRetadorId: 'a' },
  });
  assert.deepEqual(t, { screen: 'ChatThread', params: { threadKey: 'challenge:d1' } });
});

test('un reto aceptado dice «Reto aceptado» durante todo su ciclo', () => {
  // La base nunca deja el desafío en 'aceptado': aceptar lo pasa a 'negociacion'.
  for (const estado of [...ESTADOS_ACTIVOS, 'finalizado', 'sin_acuerdo']) {
    assert.equal(resolucionDeEstado('club_challenge', estado), 'aceptada', estado);
  }
  assert.equal(resolucionDeEstado('club_challenge', 'expirado'), 'cerrada');
});

test('un cambio de partido ya respondido no sigue ofreciendo «RESPONDER»', () => {
  const aviso = { id: 'n', type: 'club_match_change', data: { changeId: 'c1', threadKey: 'challenge:d1' } };
  const con = (estado) => conResoluciones([aviso], { cambios: new Map([['c1', estado]]) })[0];
  assert.equal(con('pendiente')._resolucion, undefined);
  assert.equal(textoResolucion(con('aceptado')), 'Cambio aceptado');
  assert.equal(textoResolucion(con('rechazado')), 'Cambio rechazado');
  assert.equal(conResoluciones([aviso], { cambios: new Map() })[0], aviso);
});

// ── la cuenta atrás ─────────────────────────────────────────────

test('la cuenta atrás existe sólo mientras se negocia: publicado el partido no vence nada', () => {
  const ahora = new Date('2026-08-10T12:00:00Z');
  const vence_at = '2026-08-12T12:00:00Z';
  assert.ok(T.challengeCountdown({ estado: 'negociacion', vence_at }, ahora));
  for (const estado of ['esperando_aprobacion', 'publicado', 'en_juego', 'esperando_resultado', 'finalizado']) {
    assert.equal(T.challengeCountdown({ estado, vence_at }, ahora), null, estado);
  }
});

// ── la barra ────────────────────────────────────────────────────

test('la barra no repite el estado y sí dice a quién se espera', () => {
  assert.equal(T.textoDeLaBarra({ label: 'Desafío cerrado', hint: 'Finalizado' }, 'finalizado'), null);
  assert.equal(
    T.textoDeLaBarra({ label: 'Esperando al club rival', disabled: true }, 'pendiente'),
    'Esperando al club rival'
  );
  assert.equal(T.textoDeLaBarra(null, 'pendiente'), null);
});

// ── lo que se propuso al desafiar ───────────────────────────────

test('el hilo empieza por el desafío: quién retó, para cuándo, dónde y con qué mensaje', () => {
  const e = T.eventoDeApertura(desafio, clubes);
  assert.equal(e.tipo, 'desafio_enviado');
  assert.equal(e.created_at, desafio.created_at);
  const texto = T.textoDeApertura(e.payload);
  assert.match(texto, /^Club Norte desafió a Club Sur\./);
  assert.match(texto, /12 de agosto/);
  assert.match(texto, /Ñuñoa/);
  assert.match(texto, /«Juguemos un amistoso»/);
});

test('sin nombres todavía no se dibuja la apertura, y sin datos no se inventan', () => {
  assert.equal(T.eventoDeApertura(desafio, {}), null);
  const e = T.eventoDeApertura({ ...desafio, fecha_propuesta: null, zona: null, mensaje: null }, clubes);
  assert.equal(T.textoDeApertura(e.payload), 'Club Norte desafió a Club Sur.');
});

// ── «Desafío aceptado» una sola vez ─────────────────────────────

const auto = { id: 'm1', content: '⚔️ Desafío aceptado. Tienen 72 horas para acordar cancha, fecha y hora del partido.' };
const humano = { id: 'm2', content: 'Desafío aceptado, nos vemos' };

test('el mensaje automático de aceptación no se repite si ya está el evento', () => {
  assert.deepEqual(T.sinAceptacionRepetida([auto, humano], [{ tipo: 'aceptado' }]), [humano]);
  assert.deepEqual(T.sinAceptacionRepetida([auto, humano], []), [auto, humano]);
});

// ── el separador de día ─────────────────────────────────────────

test('el separador de día va antes de lo primero del día, sea evento o mensaje', () => {
  const orden = T.ordenarHilo([
    { key: 'm', at: '2026-08-11T15:00:00Z' },
    { key: 'e0', at: '2026-08-10T15:00:00Z' },
    { key: 'e1', at: '2026-08-11T14:00:00Z' },
  ]);
  assert.deepEqual(orden.map((x) => x.key), ['e0', 'e1', 'm']);
  assert.deepEqual(orden.map((x) => x.abreDia), [true, true, false]);
});

// ── avisos con cara propia ──────────────────────────────────────

test('cada tipo de aviso con categoría tiene ícono y etiqueta: ninguno cae en «AVISO»', () => {
  const src = leer('components/notifications/NotificationCard.js');
  const bloque = (n) => src.slice(src.indexOf(`export const ${n} = {`)).split('\n};')[0];
  const claves = (b) => new Set([...b.matchAll(/^\s{2}([a-z_]+):/gm)].map((m) => m[1]));
  const icon = claves(bloque('ICON'));
  const tag = claves(bloque('TAG'));
  const faltan = [...claves(bloque('CATEGORY'))].filter((t) => !icon.has(t) || !tag.has(t));
  assert.deepEqual(faltan, []);
});

test('el hilo carga los nombres de los clubes: la fila del desafío no los trae', () => {
  assert.match(leer('screens/ChatThreadScreen.js'), /getClubesDelDesafio/);
});

test('el detalle no llama «Recreativo» a un partido de clubes donde nadie eligió nivel', () => {
  assert.match(leer('screens/MatchDetailScreen.js'), /nivelVisible\(match\)/);
  const { nivelVisible } = require('../historialClub.js');
  assert.equal(nivelVisible({ nivel: 'recreativo', club_local_id: 'a' }), null);
  assert.equal(nivelVisible({ nivel: 'competitivo', club_local_id: 'a' }), 'competitivo');
  assert.equal(nivelVisible({ nivel: 'recreativo' }), 'recreativo');
});

test('dos clubes de la misma comuna no muestran «menos de 0,1 km»', () => {
  assert.equal(distanciaEntreClubes(0), null);
  assert.equal(distanciaEntreClubes(null), null);
  assert.equal(distanciaEntreClubes(2.44), '2,4 km');
});

// ── lo enviado deja rastro y se puede cancelar ──────────────────

test('quien desafía puede cancelar mientras nadie responda, y cancelar tarde lo dice', () => {
  assert.match(leer('components/clubes/ChallengeHeader.js'), /esperar_respuesta' && !!onCancelarDesafio/);
  assert.match(leer('screens/ChatThreadScreen.js'), /onCancelarDesafio=\{handleCancelarDesafio\}/);
  // PostgREST responde éxito con cero filas: hay que mirarlas.
  assert.match(leer('services/clubChallenges.js'), /!data\?\.length[\s\S]{0,120}ya respondió este desafío/);
});

test('un desafío sin responder no se anuncia como «Desafío cerrado»', () => {
  const src = leer('services/messages.js');
  const pendiente = src.indexOf("challenge.estado === 'pendiente'");
  assert.ok(pendiente > 0 && pendiente < src.indexOf("title: 'Desafío cerrado'"));
});

test('la ficha del rival no vuelve a ofrecer un desafío que ya está abierto', () => {
  const src = leer('screens/ClubDetailScreen.js');
  assert.match(src, /desafioAbiertoCon\(/);
  assert.match(src, /onVerDesafio=\{desafiosPorRival\[r\.id\]/);
  const svc = leer('services/clubChallenges.js');
  assert.match(svc, /club_retador_id\.eq\.\$\{clubId\},club_retado_id\.eq\.\$\{clubId\}/);
  assert.match(svc, /ESTADOS_ACTIVOS\.filter\(\(e\) => e !== 'resultado_en_disputa'\)/);
});

test('la bitácora nombra al club y no repite «Un club confirmó» al reabrir la prórroga', () => {
  const src = leer('components/clubes/ChallengeEventBubble.js');
  const i = src.indexOf("case 'prorroga_respondida'");
  const caso = src.slice(i, src.indexOf("case 'sin_acuerdo'", i));
  assert.ok(caso.indexOf('p.reabierta') > 0 && caso.indexOf('p.reabierta') < caso.indexOf('p.respuesta'));
  assert.match(caso, /club \|\| 'Un club'/);
  assert.match(leer('screens/ChatThreadScreen.js'), /<ChallengeEventBubble event=\{item\.event\} clubes=\{clubesDelDesafio\}/);
});

test('el aviso de un cambio rechazado no va en verde, y quien responde lee «tu club»', () => {
  assert.match(leer('components/notifications/NotificationCard.js'), /data\?\.aceptado === false/);
  assert.match(leer('components/clubes/CambioPartidoCard.js'), /puedeResponder \? 'tu club' : 'el club contrario'/);
});

test('en un celular los dos botones de Avisos caben en la cabecera', () => {
  const src = leer('screens/NotificationsScreen.js');
  assert.match(src, /anchoPantalla >= 430 \? \(\s*<Text[^>]*>LEER TODO/);
  assert.match(src, /accessibilityLabel="Marcar todo como leído"/);
  assert.match(src, /accessibilityLabel="Borrar los avisos"/);
});

test('la propuesta parte con la fecha y la modalidad del desafío', () => {
  const src = leer('screens/ClubProposalScreen.js');
  assert.match(src, /ch\?\.fecha_propuesta/);
  assert.match(src, /setModalidad\(partida\.modalidad\)/);
  assert.match(src, /if \(cuposPorClub === cuposDe\(modalidad\)\)/);
});

test('la hoja del tablero sigue a la lista y no ofrece responder algo cerrado', () => {
  const src = leer('screens/ClubChallengesScreen.js');
  assert.match(src, /cerrada=\{!!detalle && !detalleVivo\}/);
  assert.match(src, /\{!cerrada && puedoResponder && \(/);
  assert.doesNotMatch(src, /`Publicada hace \$\{haceCuanto/);
  const svc = leer('services/clubOpenChallenges.js');
  assert.match(svc, /row-level security\/i\.test/);
  assert.doesNotMatch(svc, /Actualiza para ver el estado real/);
});
