/**
 * «¿Cuándo?» de la portada de Reservas: qué días y horas se ofrecen y cómo se
 * rotula lo elegido. Puro, sin red, para poder probarlo.
 *
 * El filtro de verdad lo hace el servidor (`complejos_libres_en`, migración
 * 207): esto sólo arma las opciones y la etiqueta del chip.
 */

import { ahoraEnChile } from './recintoPantallas.js';

const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/** Hoy y los trece días siguientes: alcanza para dejar lista la semana que viene. */
export const DIAS_A_OFRECER = 14;

/** Horas en punto que se pueden elegir. */
export const HORAS_PARA_ELEGIR = Array.from({ length: 16 }, (_, i) => `${String(8 + i).padStart(2, '0')}:00`);

/** Las horas que todavía se pueden pedir ese día: hoy, sólo las que no han pasado en Chile. */
export function horasParaElegir(fecha, ahora = new Date()) {
  const reloj = ahoraEnChile(ahora);
  if (fecha !== reloj.fecha) return HORAS_PARA_ELEGIR;
  return HORAS_PARA_ELEGIR.filter((h) => h > reloj.hora);
}

/** 'AAAA-MM-DD' de un Date construido en UTC (sin corrimientos de huso). */
function iso(d) {
  return d.toISOString().slice(0, 10);
}

function deIso(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

function etiquetaDia(fecha, hoyISO) {
  const hoy = deIso(hoyISO);
  const dia = deIso(fecha);
  const diferencia = Math.round((dia - hoy) / 86400000);
  if (diferencia === 0) return 'Hoy';
  if (diferencia === 1) return 'Mañana';
  return `${DIAS_CORTOS[dia.getUTCDay()]} ${dia.getUTCDate()}`;
}

/** [{ fecha: 'AAAA-MM-DD', label: 'Hoy' | 'Mañana' | 'Jue 3' }, …] */
export function diasParaElegir(hoyISO, cuantos = DIAS_A_OFRECER) {
  const hoy = deIso(hoyISO);
  return Array.from({ length: cuantos }, (_, i) => {
    const d = new Date(hoy.getTime() + i * 86400000);
    const fecha = iso(d);
    return { fecha, label: etiquetaDia(fecha, hoyISO) };
  });
}

/** Etiqueta del chip: '¿Cuándo?', 'Hoy', 'Mañana · 19:00', 'Jue 3 · 21:00'. */
export function etiquetaCuando(cuando, hoyISO) {
  if (!cuando || !cuando.fecha) return '¿Cuándo?';
  const dia = etiquetaDia(cuando.fecha, hoyISO);
  return cuando.hora ? `${dia} · ${cuando.hora}` : dia;
}
