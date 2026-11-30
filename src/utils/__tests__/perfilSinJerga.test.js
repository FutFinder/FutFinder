/**
 * El perfil propio se entiende sin explicaciones.
 *
 * Encontrado en la revisión como jugador (2026-11-30):
 *   - «FÚTBOL N.A.», «NIVEL N.A.», «REPUTACIÓN N.A.»: «N.A.» es jerga.
 *   - «0 jugados · 0 inscritos» justo encima de una lista con 3 partidos:
 *     «jugados» sólo contaba los verificados por GPS, e «inscritos» sólo los
 *     futuros. Y «MVPs» siempre 0, porque nada lo incrementa.
 *   - El club del perfil (el primero de la lista) no era el que el Inicio
 *     muestra como «Mi club» (el club activo).
 *   - «Auditoría y soporte · próxima auditoría automática» era un relleno
 *     interno que sonaba a que alguien te estaba auditando.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  playerBadges, ratingDisplay, trustDisplay, attendanceDisplay, clubDelPerfil,
} = require('../playerMeta.js');

const RAIZ = path.resolve(__dirname, '../..');
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), 'utf8');

test('lo que falta se dice «sin …», no «N.A.»', () => {
  assert.deepEqual(playerBadges({}).map((b) => b.label), ['SIN MODALIDAD', 'SIN POSICIÓN', 'SIN NIVEL']);
  assert.equal(ratingDisplay(null).value, '—');
  assert.equal(trustDisplay(null).value, '—');
  assert.equal(attendanceDisplay([]).value, '—');
  for (const archivo of [['components', 'player', 'PlayerHeroCard.js'], ['components', 'player', 'PlayerStatsCard.js']]) {
    assert.ok(!leer(...archivo).includes("'N.A.'"), `${archivo.join('/')} todavía escribe N.A.`);
  }
});

test('las cifras de Rendimiento calzan con la lista de participaciones', () => {
  const tarjeta = leer('components', 'player', 'PlayerStatsCard.js');
  for (const etiqueta of ['VERIFICADOS', 'PRÓXIMOS', 'PARTICIPACIONES']) {
    assert.ok(tarjeta.includes(`label="${etiqueta}"`), `falta la celda ${etiqueta}`);
  }
  assert.ok(!tarjeta.includes('label="MVPs"'), 'MVPs no lo incrementa nada: siempre 0');
  assert.ok(!tarjeta.includes('label="JUGADOS"'), '«Jugados» decía 0 con partidos en la lista');
});

test('el club del perfil propio es el club activo, el mismo del Inicio', () => {
  const clubs = [{ club: { id: 'a', nombre: 'Los Papi Pasty' } }, { club: { id: 'b', nombre: 'SixSiete' } }, { club: { id: 'c', nombre: 'Club prueba' } }];
  assert.equal(clubDelPerfil(clubs, 'b'), 'SixSiete +2');
  assert.equal(clubDelPerfil(clubs, null), 'Los Papi Pasty +2');
  assert.equal(clubDelPerfil([clubs[0]], 'zz'), 'Los Papi Pasty');
  assert.equal(clubDelPerfil([], 'b'), null);
  assert.equal(clubDelPerfil(null, 'b'), null);
  const pantalla = leer('screens', 'ProfileScreen.js');
  assert.match(pantalla, /clubDelPerfil\(clubsDelPerfil, isOwnProfile \? activeClubId : null\)/);
});

test('el perfil no muestra la tarjeta de auditoría de relleno', () => {
  assert.ok(!leer('screens', 'ProfileScreen.js').includes('AuditSupportCard'));
});

test('la línea bajo el nombre cuenta las mismas participaciones que Rendimiento', () => {
  // Decía «Sin partidos» con 7 participaciones justo abajo: contaba sólo
  // las verificadas por GPS.
  const pantalla = leer('screens', 'ProfileScreen.js');
  assert.match(pantalla, /metaJugador\(profile, stats\?\.total_historial \?\? 0\)/);
});
