/**
 * Los filtros de la pantalla «Reservas».
 *
 * ANTES ERAN DECORATIVOS. La hoja mostraba ubicación, tipo, horario y un
 * rango de precio, pero ninguno tocaba la lista: elegir «Maipú» o «Fútbol 11»
 * cambiaba el chip marcado y el botón seguía diciendo «Ver 1 complejos». Acá
 * vive lo que de verdad filtra, para que la pantalla y las pruebas usen lo
 * mismo.
 *
 * UBICACIÓN, DE DOS MANERAS:
 *   · «Cerca de mí»: una distancia máxima en km (la barra), medida desde
 *     donde está el teléfono. Sin ubicación no se puede medir y no se filtra:
 *     se avisa en vez de esconder todo.
 *   · «Elegir zona»: una región y, si se quiere, algunas de sus comunas.
 *
 * LA REGIÓN SE DEDUCE DE LA COMUNA. En la base la misma región viene escrita
 * de dos formas («Metropolitana» y «Región Metropolitana de Santiago»), así
 * que comparar el texto de `region` dejaba recintos fuera. La comuna sí es
 * un nombre de la lista oficial, y de ella sale la región exacta.
 */
import { REGIONES, matchComuna } from '../data/regiones-chile.js';

/** Pasos de la barra de distancia. `null` = sin límite. */
export const PASOS_DISTANCIA_KM = [2, 5, 10, 15, 25, 50, null];

/** Pasos de la barra de precio por bloque. `null` = sin límite. */
export const PASOS_PRECIO = [15000, 20000, 25000, 30000, 40000, 50000, null];

export const TIPOS_DE_CANCHA = ['Todas', 'Fútbol 5', 'Fútbol 7', 'Fútbol 11'];

export const FILTROS_INICIALES = Object.freeze({
  modo: 'cerca', // 'cerca' | 'zona'
  radioKm: null,
  region: null,
  comunas: [], // vacío = todas las de la región
  tipo: 'Todas',
  precioMax: null,
});

export function pesos(n) {
  return '$' + Math.round(n).toLocaleString('es-CL').replace(/,/g, '.');
}

export function etiquetaDistancia(radioKm) {
  return radioKm == null ? 'Sin límite de distancia' : `Hasta ${radioKm} km de ti`;
}

export function etiquetaPrecio(precioMax) {
  return precioMax == null ? 'Cualquier precio' : `Hasta ${pesos(precioMax)} por bloque`;
}

/** Kilómetros en línea recta entre dos puntos {lat, lng}. */
export function kmEntre(a, b) {
  if (!a || !b) return null;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Región y comuna OFICIALES de un complejo de la lista (o nulls). */
export function zonaDelComplejo(c) {
  const m = matchComuna(c?.sector);
  if (m) return m;
  // Sin comuna reconocible: se intenta con el texto de la región.
  const r = regionPorTexto(c?.region);
  return { region: r, comuna: null };
}

function normal(s) {
  return (s || '').toString().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

function regionPorTexto(texto) {
  const t = normal(texto).replace(/^region (de |del )?/, '');
  if (!t) return null;
  const r = REGIONES.find((x) => {
    const n = normal(x.nombre).replace(/^region (de |del )?/, '');
    return n === t || n.startsWith(t) || t.startsWith(n);
  });
  return r ? r.nombre : null;
}

/**
 * La distancia de un complejo a quien busca: la del servidor si vino (se
 * pidió con coordenadas), si no la que se calcula acá con las del complejo.
 */
export function distanciaDelComplejo(c, posicion) {
  if (c?.distanciaKm != null) return Number(c.distanciaKm);
  if (!posicion || typeof c?.latitud !== 'number' || typeof c?.longitud !== 'number') return null;
  return kmEntre(posicion, { lat: c.latitud, lng: c.longitud });
}

/**
 * Aplica los filtros de la hoja. `posicion` es {lat, lng} o null.
 * En modo «cerca» con posición, ordena del más cercano al más lejano.
 */
export function aplicarFiltros(complejos, filtros = FILTROS_INICIALES, posicion = null) {
  const f = { ...FILTROS_INICIALES, ...filtros };
  let lista = (complejos || []).filter(Boolean).filter((c) => {
    if (f.tipo && f.tipo !== 'Todas' && !(c.tipos || []).includes(f.tipo)) return false;
    if (f.precioMax != null && (c.desde == null || c.desde > f.precioMax)) return false;
    if (f.modo === 'zona' && f.region) {
      const z = zonaDelComplejo(c);
      if (z.region !== f.region) return false;
      if (f.comunas.length > 0 && !f.comunas.includes(z.comuna)) return false;
    }
    if (f.modo === 'cerca' && f.radioKm != null && posicion) {
      const d = distanciaDelComplejo(c, posicion);
      if (d == null || d > f.radioKm) return false;
    }
    return true;
  });
  if (f.modo === 'cerca' && posicion) {
    lista = [...lista].sort((a, b) => {
      const da = distanciaDelComplejo(a, posicion);
      const db = distanciaDelComplejo(b, posicion);
      if (da == null) return 1;
      if (db == null) return -1;
      return da - db;
    });
  }
  return lista;
}

/** Cuántos filtros de la hoja están puestos (para el chip «Filtros»). */
export function contarFiltrosActivos(filtros = FILTROS_INICIALES) {
  const f = { ...FILTROS_INICIALES, ...filtros };
  let n = 0;
  if (f.modo === 'cerca' && f.radioKm != null) n += 1;
  if (f.modo === 'zona' && f.region) n += 1;
  if (f.tipo !== 'Todas') n += 1;
  if (f.precioMax != null) n += 1;
  return n;
}

/** Lo que dice la fila de ubicación cerrada. */
export function resumenZona(filtros) {
  const f = { ...FILTROS_INICIALES, ...filtros };
  if (!f.region) return 'Todas las regiones';
  if (f.comunas.length === 0) return `${f.region} · todas las comunas`;
  if (f.comunas.length <= 2) return f.comunas.join(' y ');
  return `${f.comunas.slice(0, 2).join(', ')} y ${f.comunas.length - 2} más`;
}

/**
 * Cuántos complejos hay por región y por comuna, para mostrarlo al lado de
 * cada una en el desglose: así se ve dónde hay canchas antes de elegir.
 */
export function conteoPorZona(complejos) {
  const regiones = {};
  const comunas = {};
  for (const c of complejos || []) {
    const z = zonaDelComplejo(c);
    if (z.region) regiones[z.region] = (regiones[z.region] || 0) + 1;
    if (z.comuna) comunas[z.comuna] = (comunas[z.comuna] || 0) + 1;
  }
  return { regiones, comunas };
}

/** Elige o suelta una comuna. Con todas marcadas vuelve a «todas» (vacío). */
export function alternarComuna(comunas, comuna, totalDeLaRegion) {
  const set = new Set(comunas || []);
  if (set.has(comuna)) set.delete(comuna);
  else set.add(comuna);
  const lista = [...set];
  return totalDeLaRegion && lista.length >= totalDeLaRegion ? [] : lista;
}

export function textoResultados(n) {
  if (n === 0) return 'Sin resultados';
  return n === 1 ? 'Ver 1 complejo' : `Ver ${n} complejos`;
}

/** «Región de Valparaíso» → «Valparaíso»: en la lista el prefijo sobra. */
export function nombreCortoRegion(nombre) {
  return (nombre || '').replace(/^Región (de |del )?/, '').replace(/^./, (l) => l.toUpperCase());
}

/** Las regiones con complejos primero (más complejos arriba); el resto, en el orden oficial. */
export function regionesOrdenadas(conteo) {
  const n = (r) => conteo?.regiones?.[r.nombre] || 0;
  return REGIONES.map((r, i) => ({ r, i }))
    .sort((a, b) => n(b.r) - n(a.r) || a.i - b.i)
    .map(({ r }) => r);
}

/** Filtra comunas por lo escrito, sin importar tildes ni mayúsculas. */
export function buscarComunas(comunas, texto) {
  const t = normal(texto);
  if (!t) return comunas;
  return comunas.filter((c) => normal(c).includes(t));
}
