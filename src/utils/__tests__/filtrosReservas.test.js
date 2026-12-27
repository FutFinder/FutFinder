/**
 * Filtros de «Reservas»: antes la hoja no filtraba nada. Estas pruebas fijan
 * que cada filtro de verdad saca complejos de la lista.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const F = require('../filtrosReservas.js');

// Los tres de producción al 2026-12-07, con la región escrita de dos formas.
const maipu = { id: 'm', nombre: 'Maipú', sector: 'Maipú', region: 'Metropolitana', tipos: ['Fútbol 7'], desde: 25000, latitud: -33.51, longitud: -70.76 };
const stgo = { id: 's', nombre: 'Centro', sector: 'Santiago', region: 'Metropolitana', tipos: ['Fútbol 5'], desde: 18000, latitud: -33.45, longitud: -70.66 };
const sanMiguel = { id: 'sm', nombre: 'San Miguel', sector: 'San Miguel', region: 'Región Metropolitana de Santiago', tipos: ['Fútbol 5', 'Fútbol 7'], desde: 45000, latitud: -33.50, longitud: -70.65 };
const vina = { id: 'v', nombre: 'Viña', sector: 'Viña del Mar', region: 'Valparaíso', tipos: ['Fútbol 11'], desde: null, latitud: -33.02, longitud: -71.55 };
const todos = [maipu, stgo, sanMiguel, vina];
const RM = 'Región Metropolitana de Santiago';

test('sin filtros no se saca nada', () => {
  assert.equal(F.aplicarFiltros(todos, F.FILTROS_INICIALES).length, 4);
  assert.equal(F.contarFiltrosActivos(F.FILTROS_INICIALES), 0);
});

test('la región sale de la comuna, aunque la base la escriba distinto', () => {
  assert.equal(F.zonaDelComplejo(maipu).region, RM);
  assert.equal(F.zonaDelComplejo(sanMiguel).region, RM);
  assert.equal(F.zonaDelComplejo(vina).region, 'Región de Valparaíso');
  const r = F.aplicarFiltros(todos, { modo: 'zona', region: RM });
  assert.deepEqual(r.map((c) => c.id), ['m', 's', 'sm']);
});

test('comunas dentro de la región', () => {
  const r = F.aplicarFiltros(todos, { modo: 'zona', region: RM, comunas: ['Maipú', 'San Miguel'] });
  assert.deepEqual(r.map((c) => c.id), ['m', 'sm']);
});

test('distancia: deja sólo lo que está dentro del radio y ordena por cercanía', () => {
  const plazaDeArmas = { lat: -33.4378, lng: -70.6505 };
  const r = F.aplicarFiltros(todos, { modo: 'cerca', radioKm: 15 }, plazaDeArmas);
  assert.deepEqual(r.map((c) => c.id), ['s', 'sm', 'm']);
  const r2 = F.aplicarFiltros(todos, { modo: 'cerca', radioKm: 5 }, plazaDeArmas);
  assert.deepEqual(r2.map((c) => c.id), ['s']);
});

test('sin ubicación el radio no esconde todo', () => {
  assert.equal(F.aplicarFiltros(todos, { modo: 'cerca', radioKm: 5 }, null).length, 4);
});

test('la distancia del servidor manda sobre la calculada', () => {
  const c = { ...vina, distanciaKm: 3 };
  assert.equal(F.distanciaDelComplejo(c, { lat: 0, lng: 0 }), 3);
});

test('tipo y precio filtran de verdad', () => {
  assert.deepEqual(F.aplicarFiltros(todos, { tipo: 'Fútbol 7' }).map((c) => c.id), ['m', 'sm']);
  assert.deepEqual(F.aplicarFiltros(todos, { precioMax: 25000 }).map((c) => c.id), ['m', 's']);
  assert.equal(F.contarFiltrosActivos({ tipo: 'Fútbol 7', precioMax: 25000, modo: 'zona', region: RM }), 3);
});

test('textos', () => {
  assert.equal(F.etiquetaDistancia(10), 'Hasta 10 km de ti');
  assert.equal(F.etiquetaDistancia(null), 'Sin límite de distancia');
  assert.equal(F.etiquetaPrecio(30000), 'Hasta $30.000 por bloque');
  assert.equal(F.textoResultados(1), 'Ver 1 complejo');
  assert.equal(F.textoResultados(3), 'Ver 3 complejos');
  assert.equal(F.resumenZona({ region: null }), 'Todas las regiones');
  assert.equal(F.resumenZona({ region: RM, comunas: [] }), `${RM} · todas las comunas`);
  assert.equal(F.resumenZona({ region: RM, comunas: ['Maipú', 'Ñuñoa', 'La Florida'] }), 'Maipú, Ñuñoa y 1 más');
});

test('conteo por zona y alternar comunas', () => {
  const k = F.conteoPorZona(todos);
  assert.equal(k.regiones[RM], 3);
  assert.equal(k.comunas['Maipú'], 1);
  assert.deepEqual(F.alternarComuna([], 'Maipú', 52), ['Maipú']);
  assert.deepEqual(F.alternarComuna(['Maipú'], 'Maipú', 52), []);
  assert.deepEqual(F.alternarComuna(['A'], 'B', 2), []);
});

test('regiones: nombre corto, las con canchas primero, y búsqueda de comunas', () => {
  assert.equal(F.nombreCortoRegion('Región de Valparaíso'), 'Valparaíso');
  assert.equal(F.nombreCortoRegion('Región del Biobío'), 'Biobío');
  assert.equal(F.nombreCortoRegion(RM), 'Metropolitana de Santiago');
  const orden = F.regionesOrdenadas(F.conteoPorZona(todos)).map((r) => r.nombre);
  assert.deepEqual(orden.slice(0, 2), [RM, 'Región de Valparaíso']);
  assert.equal(orden.length, 16);
  assert.deepEqual(F.buscarComunas(['Ñuñoa', 'Maipú', 'Peñalolén'], 'nun'), ['Ñuñoa']);
  assert.equal(F.buscarComunas(['A', 'B'], '').length, 2);
});
