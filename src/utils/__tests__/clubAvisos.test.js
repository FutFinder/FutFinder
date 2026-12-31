/**
 * Errores bajos de clubes de la auditoría profunda (#105-#123): la lógica en
 * `clubAvisos.js` y que cada pantalla la use.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const A = require('../clubAvisos.js');

const SRC = path.resolve(__dirname, '../..');
const leer = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

test('#106/#107: club lleno según el plan, y tope de 3 clubes', () => {
  assert.equal(A.clubLleno({ plan: 'gratis' }, 14), false);
  assert.equal(A.clubLleno({ plan: 'gratis' }, 15), true);
  assert.equal(A.clubLleno({ plan: 'premium' }, 15), false);
  assert.match(A.impedimentoParaUnirse({ club: {}, activos: 15 }), /lleno/);
  assert.match(A.impedimentoParaUnirse({ club: {}, activos: 2, misClubes: 3 }), /3 clubes/);
  assert.equal(A.impedimentoParaUnirse({ club: null, activos: 99 }), null);

  const enlace = leer('screens/UnirseClubScreen.js');
  assert.match(enlace, /impedimentoParaUnirse\(/);
  assert.match(enlace, /\) : impedimento \? null : \(/);
  const invitar = leer('screens/ClubInviteScreen.js');
  assert.match(invitar, /clubLleno\(club, activos\)/);
  assert.match(invitar, /\) : lleno \? \(/);
});

test('#105: con 3 clubes, Explorar no ofrece unirse y lo explica', () => {
  const s = leer('components/club/ClubExplorer.js');
  assert.match(s, /!misClubIds\.has\(item\.id\) && !hasMaxClubs\b/);
  assert.match(s, /Para unirte a otro, sal antes de uno\./);
});

test('#109/#114: el tope dice la cifra del servidor y el único admin sabe que puede ceder', () => {
  assert.equal(
    A.mensajeTopeAdmins('El club alcanzó el límite de 2 administradores (con Premium, hasta 5)'),
    'El club alcanzó el límite de 2 administradores (con Premium, hasta 5). Puedes ceder tu administración.',
  );
  const s = leer('services/clubs.js');
  assert.doesNotMatch(s, /máximo de 3 administradores/);
  assert.match(s, /mensajeTopeAdmins\(error\.message\)/);
  assert.match(s, /cede la administración a otro integrante/);
});

test('#110: ningún texto de clubes pide aplicar migraciones', () => {
  for (const f of ['services/clubs.js', 'services/messages.js', 'screens/EditClubScreen.js']) {
    assert.doesNotMatch(leer(f), /message: '[^'\n]*(Aplica|aplicar|necesita) la migración/, f);
  }
});

test('#111/#112: subtítulo acorde al permiso y categoría que se puede quitar', () => {
  const s = leer('screens/EditClubScreen.js');
  assert.doesNotMatch(s, />Solo administradores</);
  assert.match(s, /value: null, label: 'Sin categoría'/);
});

test('#113: eliminar club con dos confirmaciones y sin desafíos en curso', () => {
  const s = leer('screens/ClubMembersScreen.js');
  assert.match(s, /desafiosAbiertosDe\(clubId\)/);
  assert.match(s, /'Última confirmación'/);
  assert.match(s, /await deleteClub\(clubId\)/);
  assert.match(s, /soyAdmin && members\.length > 1/);
  assert.match(A.mensajeNoSeEliminoClub({ code: '23503' }), /reservas/);
  assert.equal(A.mensajeNoSeEliminoClub({ message: 'No tienes permiso para eliminar este club' }), 'No tienes permiso para eliminar este club');
  assert.doesNotMatch(A.mensajeNoSeEliminoClub({ message: 'fetch failed' }), /fetch/);
});

test('#115: cancelar la solicitud confirma y avisa', () => {
  const s = leer('screens/ClubMembersScreen.js');
  assert.match(s, /'¿Cancelar tu solicitud\?'/);
  assert.match(s, /title: 'Solicitud cancelada'/);
  assert.match(leer('screens/ClubDetailScreen.js'), /title: 'Solicitud cancelada'/);
});

test('#117: en gracia el título lo dice y se ofrece renovar', () => {
  const ayer = new Date(Date.now() - 86400000).toISOString();
  const manana = new Date(Date.now() + 86400000).toISOString();
  assert.equal(A.premiumEnGracia({ plan: 'premium', premium_hasta: ayer }, null), true);
  assert.equal(A.premiumEnGracia({ plan: 'premium', premium_hasta: manana }, null), false);
  assert.equal(A.premiumEnGracia({ plan: 'premium' }, { enGracia: true }), true);
  assert.equal(A.premiumEnGracia({ plan: 'gratis', premium_hasta: ayer }, null), false);
  const s = leer('screens/ClubPremiumScreen.js');
  assert.match(s, /enGracia \? 'Tu Premium venció'/);
  assert.match(s, /!premium \|\| enGracia \?/);
});

test('#118/#119/#120: textos del tablero y del chat del desafío', () => {
  const pubs = [{ club_id: 'a' }, { club_id: 'a' }, { club_id: 'b' }];
  assert.equal(A.textoClubesBuscando(pubs), '2 clubes buscando rival');
  assert.equal(A.textoClubesBuscando(pubs.slice(0, 2)), '1 club buscando rival');
  assert.equal(A.textoClubesBuscando(pubs, true), '2+ clubes buscando rival');
  const s = leer('screens/ClubChallengesScreen.js');
  assert.doesNotMatch(s, />de ti</);
  assert.match(s, /textoClubesBuscando\(browsing/);
  assert.doesNotMatch(leer('screens/ChatThreadScreen.js'), /administradores y capitanes de los dos clubes/);
});

test('#121: la fila se borra antes que el archivo', () => {
  const s = leer('services/clubGallery.js');
  const cuerpo = s.slice(s.indexOf('export async function deleteClubPhoto'));
  assert.ok(cuerpo.indexOf(".from('club_photos')") < cuerpo.indexOf('.remove('));
});

test('#122: una foto que falla no detiene las demás', async () => {
  const vistas = [];
  const r = await A.subirLote([1, 2, 3, 4], async (n) => {
    vistas.push(n);
    if (n === 4) throw new Error('red');
    return { error: n === 2 ? { message: 'inválida' } : null };
  });
  assert.deepEqual(vistas, [1, 2, 3, 4]);
  assert.deepEqual([r.subidas, r.fallidas, r.primerError.message], [2, 2, 'inválida']);
  assert.match(leer('screens/ClubGalleryScreen.js'), /subirLote\(seleccionadas/);
});

test('#123: el mensaje avisa que se necesita cuenta', () => {
  const m = A.mensajeCompartirClub({ nombre: 'Club', comuna: 'Ñuñoa' }, 'https://x/clubes/1');
  assert.match(m, /Ñuñoa\nhttps:\/\/x\/clubes\/1\nPara verlo necesitas una cuenta/);
  assert.match(leer('screens/ClubDetailScreen.js'), /mensajeCompartirClub\(club,/);
});
