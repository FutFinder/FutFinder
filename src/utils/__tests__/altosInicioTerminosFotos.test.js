/**
 * Auditoría profunda del 2026-12-25, problemas 1, 2, 3 y 32.
 *
 * Se ejecutan con: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { zonaDelPerfil, proximosPrimeroEnTuZona } = require('../partidosDeTuZona.js');
const { commitProfileSave, rutaDeFotoDePerfil } = require('../profileEdit.js');
const { LIMITES_POR_PLAN } = require('../clubLimits.js');
const { DOCUMENTOS_LEGALES } = require('../../data/legal.js');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '..', '..', ruta), 'utf8');

const RM = 'Región Metropolitana de Santiago';
const VALPO = 'Región de Valparaíso';

// ── 1. Inicio sin GPS usa la zona guardada ───────────────────

/** Como la base: filtra, ordena por hora y aplica el tope. */
function base(partidos, { fallaGeneral = false } = {}) {
  return async ({ limit, region, comuna }) => {
    if (fallaGeneral && !region && !comuna) return { data: [], error: { message: 'sin red' } };
    const data = partidos
      .filter((m) => (!region || m.region === region) && (!comuna || m.comuna === comuna))
      .sort((a, b) => a.hora - b.hora)
      .slice(0, limit);
    return { data, error: null };
  };
}

const lejanos = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, region: VALPO, comuna: 'Quilpué', hora: i }));
const PARTIDOS = [
  ...lejanos,
  { id: 'region', region: RM, comuna: 'Maipú', hora: 100 },
  { id: 'comuna', region: RM, comuna: 'Ñuñoa', hora: 200 },
];

test('1. primero la comuna, después la región y después el resto', async () => {
  const zona = zonaDelPerfil({ region: RM, comuna: 'Ñuñoa' }, [RM, VALPO]);
  const { data } = await proximosPrimeroEnTuZona({ zona, listar: base(PARTIDOS), limit: 20 });
  assert.deepEqual(data.slice(0, 3).map((m) => m.id), ['comuna', 'region', 'v0']);
  assert.equal(data.length, 20);
  assert.equal(new Set(data.map((m) => m.id)).size, 20);
});

test('1. sin zona guardada, la lista general; si ésta falla, el error no se pierde', async () => {
  assert.equal(zonaDelPerfil({ region: 'Otra cosa' }, [RM]), null);
  const { data } = await proximosPrimeroEnTuZona({ zona: null, listar: base(PARTIDOS), limit: 2 });
  assert.deepEqual(data.map((m) => m.id), ['v0', 'v1']);
  const zona = { region: RM, comuna: null };
  const r = await proximosPrimeroEnTuZona({ zona, listar: base(PARTIDOS, { fallaGeneral: true }), limit: 2 });
  assert.ok(r.error);
});

test('1. manda lo elegido en Ajustes; la comuna de otra región no vale', () => {
  assert.deepEqual(zonaDelPerfil({ region: RM, comuna: 'Ñuñoa', pref_region: VALPO }, [RM, VALPO]), {
    region: VALPO,
    comuna: null,
  });
});

test('1. Inicio la usa y la consulta filtra por región', () => {
  const inicio = leer('screens/HomeScreen.js');
  assert.match(inicio, /proximosPrimeroEnTuZona\(\{\s*zona: zonaDelPerfil\(prof, NOMBRES_DE_REGION\)/);
  assert.match(leer('services/matches.js'), /if \(region\) q = q\.eq\('region', region\);\s*if \(comuna\)/);
});

// ── 2. Los Términos dicen los topes de cada plan ─────────────

test('2. los Términos dicen los topes reales por plan y nombran Premium', () => {
  const texto = JSON.stringify(DOCUMENTOS_LEGALES.terminos);
  for (const [plan, l] of Object.entries(LIMITES_POR_PLAN)) {
    const frase = `${l.miembros} integrantes, ${l.admins} administradores y ${l.capitanes} capitanes`;
    assert.ok(texto.includes(frase), `faltan los topes del plan ${plan}: ${frase}`);
  }
  assert.ok(texto.includes('Premium'));
  assert.ok(!texto.includes('3 administradores'));
});

// ── 3. Sin aceptar, igual se puede eliminar la cuenta ────────

test('3. la pantalla de términos nuevos deja eliminar la cuenta, con confirmación', () => {
  const p = leer('screens/TerminosActualizadosScreen.js');
  assert.match(p, /'Eliminar mi cuenta'/);
  assert.match(p, /if \(ocupado \|\| !confirmaBorrado\(textoBorrado\)\) return;[\s\S]*await deleteAccount\(\)/);
  assert.match(p, /await forgetRememberedAccount\(\);[\s\S]*await signOut\(\);\s*irALaBienvenida\(\);/);
});

// ── 32. Guardar el perfil no destruye la foto actual ─────────

/** Un bucket en memoria: subir pisa, borrar quita. */
function almacen() {
  const archivos = new Map();
  return {
    archivos,
    subir: (ruta) => async (asset) => {
      archivos.set(ruta(), asset.contenido);
      return { url: `https://x/${ruta.ultima}`, path: ruta.ultima, error: null };
    },
    borrar: async (p) => { archivos.delete(p); return { error: null }; },
  };
}

function rutaPara(tipo) {
  const f = () => (f.ultima = rutaDeFotoDePerfil('u1', tipo, 'jpg'));
  return f;
}

test('32. si falla el guardado, la foto y la portada actuales siguen intactas', async () => {
  const b = almacen();
  b.archivos.set('u1/avatar.jpg', 'foto vieja');
  b.archivos.set('u1/banner.jpg', 'portada vieja');
  const r = await commitProfileSave({
    pendingAvatar: { contenido: 'foto nueva' },
    pendingBanner: { contenido: 'portada nueva' },
    oldAvatarPath: 'u1/avatar.jpg',
    oldBannerPath: 'u1/banner.jpg',
    uploadAvatarFile: b.subir(rutaPara('avatar')),
    uploadBannerFile: b.subir(rutaPara('banner')),
    updateProfile: async () => ({ error: { message: '@usuario tomado' } }),
    removeFile: b.borrar,
  });
  assert.equal(r.stage, 'profile_update');
  assert.deepEqual([...b.archivos], [['u1/avatar.jpg', 'foto vieja'], ['u1/banner.jpg', 'portada vieja']]);
});

test('32. cada subida va a un archivo nuevo, dentro de la carpeta de la persona', () => {
  const a = rutaDeFotoDePerfil('u1', 'avatar', 'jpg');
  assert.match(a, /^u1\/avatar-[a-z0-9-]+\.jpg$/);
  assert.notEqual(a, rutaDeFotoDePerfil('u1', 'avatar', 'jpg'));
  const storage = leer('services/storage.js');
  assert.match(storage, /const path = rutaDeFotoDePerfil\(user\.id, 'avatar', ext\);/);
  assert.match(storage, /const path = rutaDeFotoDePerfil\(user\.id, 'banner', ext\);/);
});
