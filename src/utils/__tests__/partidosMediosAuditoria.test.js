/**
 * Errores medios de la auditoría profunda sobre partidos: 67, 68, 69, 70, 71,
 * 74, 75, 188, 189, 190, 191 y 192.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const leer = (ruta) => fs.readFileSync(path.join(__dirname, '..', '..', ruta), 'utf8');

test('67: desde el inicio «Mi cupo» no ofrece salirse; antes sí', async () => {
  const { estadoDeMiCupo } = await import('../../services/matchRules.js');
  const match = { estado: 'abierto', hora: '2026-12-26T20:00:00Z', duracion_min: 90 };
  const mine = { estado: 'inscrito' };
  const antes = estadoDeMiCupo({ match, mine, ahora: new Date('2026-12-26T19:00:00Z') });
  const durante = estadoDeMiCupo({ match, mine, ahora: new Date('2026-12-26T20:10:00Z') });
  assert.equal(antes.puedeSalir, true);
  assert.equal(durante.puedeSalir, false);
  assert.equal(durante.code, 'confirmado');
});

test('67: el detalle y «Mi cupo» esconden el botón con el partido empezado', () => {
  assert.match(leer('screens/MatchDetailScreen.js'), /\{yaNoSeEntra \? null : \(\s*<GhostButton\s*label="Salir del partido"/);
  assert.match(leer('screens/MatchSpotScreen.js'), /\{miCupo\.puedeSalir \? \(\s*<GhostButton/);
});

test('68: la pantalla de editar dice que la portada ya quedó guardada', () => {
  const s = leer('screens/EditMatchScreen.js');
  assert.match(s, /setPortadaGuardada\(true\)/);
  assert.match(s, /La portada ya quedó guardada/);
  assert.match(s, /salvo la portada nueva/);
});

test('69 y 70: Gestionar y «Mi cupo» usan el contador de asientos', () => {
  assert.match(leer('screens/ManageMatchScreen.js'), /value=\{contadorDeJugadores\(match\)\?\.texto \?\? confirmed\.length\}/);
  assert.match(leer('screens/MatchSpotScreen.js'), /\$\{contadorDeJugadores\(match\)\.texto\} confirmados/);
});

test('71: Gestionar marca el cupo guardado y no le pone botones', () => {
  assert.match(leer('screens/ManageMatchScreen.js'), /guardados=\{cuposGuardados\(waitlist\)\}/);
  const lista = leer('components/partidos/ListaDeAsientos.js');
  assert.match(lista, /const manejable = editable && !a\.guardado;/);
  for (const n of ['puedeAmigo', 'puedeNombre', 'puedeReservar']) {
    assert.match(lista, new RegExp(`const ${n} = manejable &&`));
  }
});

test('74: con páginas pendientes se ordena por hora; con todo, por cercanía', async () => {
  const { ordenarPartidos } = await import('../paginacionPartidos.js');
  const lejosYa = { id: 'a', hora: '2026-12-27T10:00:00Z', _distanciaKm: 9 };
  const cercaDespues = { id: 'b', hora: '2026-12-28T10:00:00Z', _distanciaKm: 0.5 };
  assert.deepEqual(ordenarPartidos([cercaDespues, lejosYa], false).map((m) => m.id), ['a', 'b']);
  assert.deepEqual(ordenarPartidos([lejosYa, cercaDespues], true).map((m) => m.id), ['b', 'a']);
  const s = leer('screens/PartidosScreen.js');
  assert.match(s, /porCercania: !hayMas/);
  assert.match(s, /userCoords && !hayMas \? 'Más cercanos' : 'Próximos en hora'/);
});

test('75: deslizar o cambiar un filtro conserva la zona; otra región la suelta', async () => {
  const { zonaSigueVigente } = await import('../paginacionPartidos.js');
  const antes = { region: 'Valparaíso', comuna: null };
  assert.equal(zonaSigueVigente(antes, { ...antes, fecha: 'hoy' }), true);
  assert.equal(zonaSigueVigente(antes, { region: 'Maule', comuna: null }), false);
  const s = leer('screens/PartidosScreen.js');
  assert.match(s, /setRefreshing\(true\);\s*recargar\(\{\}\);/);
  assert.match(s, /setTimeout\(\(\) => recargar\(\),/);
});

test('188: el viernes no se repite «Mañana» como «Sábado»', async () => {
  const { fechasRapidas } = await import('../accesosDePublicar.js');
  const dias = (d) => fechasRapidas(d).map((f) => `${f.label}:${f.fecha.getDate()}`);
  // 2026-12-25 es viernes.
  assert.deepEqual(dias(new Date(2026, 11, 25, 12)), ['Hoy:25', 'Mañana:26', 'Domingo:27']);
  assert.deepEqual(dias(new Date(2026, 11, 26, 12)), ['Hoy:26', 'Mañana:27']);
  assert.deepEqual(dias(new Date(2026, 11, 27, 12)), ['Hoy:27', 'Mañana:28', 'Sábado:2']);
  assert.deepEqual(dias(new Date(2026, 11, 23, 12)), ['Hoy:23', 'Mañana:24', 'Sábado:26']);
  assert.match(leer('screens/PublishMatchScreen.js'), /fechasRapidas\(\)\.map/);
});

test('189: de noche «Hoy» ofrece las horas que quedan', async () => {
  const { horasRapidas } = await import('../accesosDePublicar.js');
  const noche = new Date(2026, 11, 26, 21, 40);
  assert.deepEqual(horasRapidas(noche, noche), ['22:00', '22:30', '23:00']);
  assert.deepEqual(horasRapidas(new Date(2026, 11, 27), noche), ['19:00', '20:00', '21:00']);
  assert.deepEqual(horasRapidas(noche, new Date(2026, 11, 26, 20, 10)), ['21:00']);
  assert.deepEqual(horasRapidas(noche, new Date(2026, 11, 26, 23, 45)), []);
  assert.match(leer('screens/PublishMatchScreen.js'), /horasRapidas\(draft\.fecha\)\.map/);
});

test('190: la misma plaza repetida sale una vez; otra lejana se conserva', async () => {
  const { sugerenciasSinRepetir } = await import('../sugerenciasDeLugar.js');
  const plaza = (label, lat, lng) => ({ label, _direct: { lat, lng } });
  const out = sugerenciasSinRepetir([
    plaza('Plaza de Armas, Santiago, Chile', -33.4378, -70.6505),
    plaza('Plaza de Armas, Barrio Centro, Santiago, Chile', -33.4380, -70.6503),
    plaza('Plaza de Armas, Santiago, Chile', -33.4381, -70.6500),
    plaza('Plaza de Armas, Rancagua, Chile', -34.1708, -70.7444),
  ]);
  assert.equal(out.length, 2);
  assert.match(leer('components/LocationAutocomplete.js'), /setResults\(sugerenciasSinRepetir\(/);
});

test('191: cambiar la comuna por la dirección se avisa', async () => {
  const { avisoDeCambioDeComuna } = await import('../ubicacionPropuesta.js');
  assert.match(avisoDeCambioDeComuna('Alhué', 'Ñuñoa'), /de Alhué a Ñuñoa/);
  assert.equal(avisoDeCambioDeComuna('', 'Ñuñoa'), null);
  assert.equal(avisoDeCambioDeComuna('Ñuñoa', 'Ñuñoa'), null);
  for (const p of ['screens/PublishMatchScreen.js', 'screens/EditMatchScreen.js']) {
    assert.match(leer(p), /avisarComuna\(seleccionarLugar\(/);
    assert.match(leer(p), /<Note>\{avisoComuna\.texto\}<\/Note>/);
  }
});

test('192: un asiento sin nombre no cuenta como confirmado', async () => {
  const { resumenDelBorrador, asientosIniciales } = await import('../asientos.js');
  assert.equal(resumenDelBorrador(14, asientosIniciales()), '1/14 confirmados · 12 sin nombre · 1 cupo libre');
  assert.equal(resumenDelBorrador(10, []), '1/10 confirmados · 9 cupos libres');
  assert.match(leer('screens/PublishMatchScreen.js'), /value=\{resumenDelBorrador\(/);
});
