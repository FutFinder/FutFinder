/**
 * Las medias de `docs/errores-jugador-casual.md` (2026-12-25): lo que una
 * pantalla decía y otra desmentía. El número de cada prueba es el de la lista.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

const reglas = import('../../services/matchRules.js');
const en = (min) => new Date(Date.now() + min * 60000 + 5000).toISOString();

test('12: «Falta»/«Faltan» concuerda, y un partido en juego no «falta»', async () => {
  const { faltaLabel } = await reglas;
  assert.equal(faltaLabel(en(3 * 24 * 60)), 'Faltan 3 días');
  assert.equal(faltaLabel(en(60)), 'Falta 1 h');
  assert.equal(faltaLabel(en(45)), 'Faltan 45 min');
  assert.equal(faltaLabel(en(-10)), 'Ya empezó');
});

test('13: quien quedó ausente no lleva el visto verde', async () => {
  const { estadoDeMiCupo } = await reglas;
  const match = { estado: 'finalizado', hora: en(-300) };
  assert.equal(estadoDeMiCupo({ match, mine: { estado: 'no_asistio' } }).code, 'ausente');
  assert.match(leer('screens/MatchSpotScreen.js'), /ausente \? 'Ausente'/);
});

test('«Mi cupo» no espera respuesta de un partido cancelado', async () => {
  const { estadoDeMiCupo } = await reglas;
  const mine = { estado: 'pendiente' };
  const cancelado = estadoDeMiCupo({ match: { estado: 'cancelado', hora: en(600) }, mine });
  assert.doesNotMatch(`${cancelado.titulo} ${cancelado.texto}`, /pendiente|todavía no responde/);
  assert.match(estadoDeMiCupo({ match: { estado: 'abierto', hora: en(600) }, mine }).titulo, /pendiente/);
});

test('14: salirse gratis no dice «-0 puntos»', async () => {
  const { textoCostoSalida } = await import('../../utils/trueScore.js');
  const t = textoCostoSalida({ ok: true, puntos: 0, rompe_racha: false });
  assert.match(t, /no te resta puntos/);
  assert.doesNotMatch(t, /cuesta/);
});

test('15: el mapa cuenta igual que la tarjeta', async () => {
  const { etiquetaDelPartido } = await import('../../utils/regionMapa.js');
  const { contadorDeJugadores } = await import('../../utils/asientos.js');
  const m = { cupos_totales: 13, cupos_disponibles: 4 };
  assert.equal(etiquetaDelPartido(m, () => '20:30'), `${contadorDeJugadores(m).texto} · 20:30`);
});

test('18: los requisitos se marcan según el perfil', async () => {
  const { cumpleRequisitos } = await reglas;
  const m = { min_trust_score: 80, edad_min: 18, edad_max: 30 };
  assert.deepEqual(cumpleRequisitos(m, { trust_score: 70, edad: 35 }), { trust: false, edad: false });
  assert.deepEqual(cumpleRequisitos(m, { trust_score: 80, edad: 18 }), { trust: true, edad: true });
  assert.deepEqual(cumpleRequisitos(m, null), { trust: null, edad: null });
  assert.deepEqual(cumpleRequisitos({}, null), { trust: true, edad: true });
});

test('21: un cupo guardado para la lista de espera no se ofrece como libre', async () => {
  const { getCtaState, cuposGuardados } = await reglas;
  const { asientosDelPartido } = await import('../../utils/asientos.js');
  const waitlist = [{ user_id: 'otro', confirmar_antes_de: en(10) }];
  const match = { id: 'm', estado: 'abierto', hora: en(600), cupos_totales: 9, cupos_disponibles: 1, aprobacion: 'inmediata' };
  assert.equal(getCtaState({ match, myId: 'yo', waitlist, online: true }).kind, 'espera');
  assert.equal(getCtaState({ match: { ...match, cupos_disponibles: 2 }, myId: 'yo', waitlist, online: true }).kind, 'unirme');
  assert.equal(getCtaState({ match: { ...match, aprobacion: 'manual' }, myId: 'yo', waitlist, online: true }).kind, 'solicitar');
  // Mi propio turno, y uno vencido, no bloquean.
  assert.equal(cuposGuardados(waitlist, 'otro'), 0);
  assert.equal(cuposGuardados([{ user_id: 'otro', confirmar_antes_de: en(-10) }], 'yo'), 0);
  const libres = asientosDelPartido({ ...match, cupos_disponibles: 2 }, [], [], 1).filter((a) => a.tipo === 'libre');
  assert.deepEqual(libres.map((a) => !!a.guardado), [false, true]);
});

test('24: un corte de red llega a las pantallas en español', async () => {
  const { fetchEnEspanol, MENSAJE_SIN_RED } = await import('../../utils/fetchEnEspanol.js');
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(fetchEnEspanol('x'), (e) => `${e.name}: ${e.message}` === `Sin conexión: ${MENSAJE_SIN_RED}`);
    const corte = Object.assign(new Error('aborted'), { name: 'AbortError' });
    globalThis.fetch = async () => { throw corte; };
    await assert.rejects(fetchEnEspanol('x'), (e) => e === corte);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(leer('services/supabase.js').match(/global: \{ fetch: fetchEnEspanol \}/g).length, 2);
  // Quien decide «esto fue la red» tiene que seguir reconociéndolo.
  assert.match(leer('services/connectivity.js'), /msg\.includes\(MENSAJE_SIN_RED\)/);
  const { describeAuthError } = await import('../../services/authPolicy.js');
  assert.match(describeAuthError({ message: MENSAJE_SIN_RED }), /conexi[oó]n|internet/i);
});

test('25: buscar en la zona del mapa suelta la región y la comuna', () => {
  assert.match(leer('screens/PartidosScreen.js'), /porZona \? \{ region: null, comuna: null \}/);
});

test('28: el partido compartido dice por qué ya no se puede entrar', async () => {
  const { motivoDeCierre } = await reglas;
  assert.equal(motivoDeCierre({ estado: 'cancelado', hora: en(600) }), 'Este partido se canceló');
  assert.equal(motivoDeCierre({ estado: 'abierto', hora: en(-10) }), 'Este partido ya empezó');
  assert.equal(motivoDeCierre({ estado: 'finalizado', hora: en(-600) }), 'Este partido ya terminó');
  assert.equal(motivoDeCierre({ estado: 'abierto', hora: en(600) }), null);
});

test('38: la ubicación exacta se exige en el paso donde se escribe', async () => {
  const { FIELD_ORDER } = await reglas;
  assert.ok(FIELD_ORDER.includes('ubicacion'));
  assert.match(leer('screens/PublishMatchScreen.js'), /s === 2\) && !ubicacionFijada[\s\S]{0,80}e\.ubicacion =/);
});

test('40: sin asientos reservados el link no se comparte', () => {
  assert.match(leer('components/partidos/AsientosDelPartido.js'), /disabled=\{ocupado \|\| reservas === 0\}/);
});

test('44: no se ofrece reclamar si no hay compañeros que confirmen', async () => {
  const { puedeReclamar } = await import('../../utils/trueScore.js');
  const ev = { match_id: 'm', tipo: 'planton', created_at: new Date().toISOString() };
  const base = { fase2: true, plazoHoras: 48, necesarias: 2 };
  assert.equal(puedeReclamar(ev, { ...base, companeros: 1 }), false);
  assert.equal(puedeReclamar(ev, { ...base, companeros: 2 }), true);
  assert.equal(puedeReclamar(ev, base), true);
});

test('56: los partidos del perfil salen del conteo del servidor, no de 20 filas', () => {
  assert.match(leer('services/profile.js'), /total_historial: Number\.isFinite\(conteo\?\.total\)/);
});

test('58: las tres barras sólo si la contraseña se va a aceptar', async () => {
  const { passwordStrength, validarPassword } = await import('../../utils/passwordStrength.js');
  for (const p of ['Futbol2026', 'Abcdefg!', 'futbol!2026', 'Futbol!2026']) {
    assert.equal(passwordStrength(p) === 3, validarPassword(p).valid, p);
  }
});

test('66: ninguna pantalla muestra su nombre interno en la pestaña', async () => {
  const { tituloDeLaPestana, TITULOS, TITULO_GENERAL } = await import('../../navigation/titulos.js');
  assert.equal(tituloDeLaPestana({}, { name: 'Login' }), 'Iniciar sesión · FutFinder');
  assert.equal(tituloDeLaPestana({ title: 'Política de cookies' }, { name: 'Cookies' }), 'Política de cookies · FutFinder');
  assert.equal(tituloDeLaPestana(undefined, { name: 'NoEstaEnLaLista' }), TITULO_GENERAL);
  const nav = leer('navigation/AppNavigator.js') + leer('navigation/MainTabs.js');
  for (const nombre of Object.keys(TITULOS)) assert.ok(nav.includes(`name="${nombre}"`), `${nombre} no existe`);
  assert.match(nav, /documentTitle=\{\{ formatter: tituloDeLaPestana \}\}/);
});

test('77: el marcador del calendario pone primero a mi club, como el historial', () => {
  assert.match(leer('screens/ClubMatchCalendarScreen.js'), /\$\{entrada\.miMarcador\}-\$\{entrada\.suMarcador\}/);
});

test('82: «Ver respuestas» lista las mismas que se cuentan', () => {
  const src = leer('services/clubOpenChallenges.js');
  assert.equal(src.match(/\.neq\('estado', 'retirada'\)/g).length, 2);
});

test('86: agregar a quien ya me había pedido amistad la acepta', () => {
  assert.match(leer('services/friends.js'), /requester_id === addresseeId\) \{\s*return acceptFriendRequest/);
});

test('94: el horario ofrece los mismos días que «¿Cuándo?»', () => {
  const src = leer('screens/FechaHoraScreen.js');
  assert.equal(src.match(/buildFechaOptions\([^)]*DIAS_A_OFRECER|buildFechaOptions\(new Date\(\), DIAS_A_OFRECER/g).length, 2);
});

test('96: el que rechazó cancelar no lee «el otro club no quiso»', async () => {
  const { textoDeCancelacion } = await import('../../utils/misReservas.js');
  const t = textoDeCancelacion({ estado: 'confirmada', cancelacionEstado: 'rechazada', inicio: en(6000) });
  assert.doesNotMatch(t, /otro club/);
});

test('97: sin internet no se afirma que el recinto o sus canchas no existen', () => {
  for (const p of ['FechaHoraScreen', 'ElegirCanchaScreen', 'ComplejoDetailScreen']) {
    assert.match(leer(`screens/${p}.js`), /setErrorCarga\(!!/, p);
  }
});
