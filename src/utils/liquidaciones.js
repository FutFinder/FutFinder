/**
 * Liquidaciones a los recintos (migración 291): textos y archivos.
 *
 * ACÁ NO SE CALCULA NINGÚN MONTO. Todos llegan sumados del servidor; esto
 * sólo los escribe.
 */
import { formatCLP } from '../services/reservasRules.js';
import { formatearRut } from './datosDePago.js';

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function partes(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { anio, mes: MESES[mes - 1], dia, semana: DIAS[new Date(anio, mes - 1, dia).getDay()] };
}

/** «2027-01-14» → «jueves 14 de enero». */
export function fechaDePago(iso) {
  const p = partes(iso);
  return p ? `${p.semana} ${p.dia} de ${p.mes}` : '';
}

/** «2027-01-04» → «Lun 4 ene». */
export function fechaBreve(iso) {
  const p = partes(iso);
  if (!p) return '';
  const d = p.semana.slice(0, 3);
  return `${d[0].toUpperCase()}${d.slice(1)} ${p.dia} ${p.mes.slice(0, 3)}`;
}

/** «Semana del 4 al 10 de enero». */
export function semanaDe({ desde, hasta } = {}) {
  const a = partes(desde);
  const b = partes(hasta);
  if (!a || !b) return 'Semana';
  return `Semana del ${a.dia}${a.mes === b.mes ? '' : ` de ${a.mes}`} al ${b.dia} de ${b.mes}`;
}

/** `formatCLP` con el signo adelante: «−$1.139», no «$-1.139». */
export const pesos = (n) => (Number(n) < 0 ? `−${formatCLP(-Number(n))}` : formatCLP(Number(n) || 0));

/** Sin cuenta confirmada no se transfiere: al recinto no se le promete un día. */
export const pagoDetenido = (l) => l?.estado === 'por_pagar' && !l.cuenta_confirmada;

/** Cuándo llega el dinero, como lo lee el recinto. */
export function cuandoSePaga(l) {
  if (l.estado === 'pagada') return `Transferido el ${fechaDePago(l.transferida_el)}`;
  if (pagoDetenido(l)) return 'Detenido hasta confirmar la cuenta';
  return `Te transferimos el ${fechaDePago(l.fecha_pago)}`;
}

export const contarReservas = (n) => `${n} ${Number(n) === 1 ? 'reserva' : 'reservas'}`;

/** Una reserva o un ajuste, como se lee en la lista. */
export function textoDeLinea(l = {}) {
  const cuando = `${fechaBreve(l.fecha)} · ${l.hora}`;
  if (l.tipo === 'ajuste') {
    return { titulo: `Ajuste · ${cuando}`, detalle: `${l.cancha}. Se anuló después de pagada: ${l.motivo}` };
  }
  return { titulo: cuando, detalle: `${l.cancha} · ${pesos(l.base)} − ${pesos(l.descuento)}` };
}

/** «2027-01-01», -1 → «2026-12-31». En UTC, para que un cambio de hora no salte un día. */
export function moverDia(iso, delta) {
  const p = partes(iso);
  return p ? new Date(Date.UTC(p.anio, MESES.indexOf(p.mes), p.dia + delta)).toISOString().slice(0, 10) : '';
}

export const mesActual = (hoy = new Date()) => `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-01`;

export function moverMes(iso, delta) {
  const [a, m] = String(iso).split('-').map(Number);
  return mesActual(new Date(a, m - 1 + delta, 1));
}

export function nombreDelMes(iso) {
  const p = partes(iso);
  return p ? `${p.mes[0].toUpperCase()}${p.mes.slice(1)} de ${p.anio}` : '';
}

// ── Archivos ──

/**
 * Una celda. Punto y coma como separador porque Excel en español lo espera.
 * Un texto que empieza como fórmula se neutraliza: el nombre de un recinto lo
 * escribe otra persona y acá se abre en una planilla.
 */
function celda(v) {
  if (typeof v === 'number') return String(v);
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

const aCsv = (filas) => `\uFEFF${filas.map((f) => f.map(celda).join(';')).join('\r\n')}\r\n`;

export function csvDeLiquidacion(l) {
  return aCsv([
    ['Recinto', l.complejo],
    ['Liquidación', Number(l.numero)],
    ['Período', `${l.desde} a ${l.hasta}`],
    ['Estado', l.estado === 'pagada' ? 'Pagada' : 'Por pagar'],
    ['Fecha de pago', l.estado === 'pagada' ? l.transferida_el : l.fecha_pago],
    ['Número de operación', l.operacion || ''],
    [],
    ['Fecha', 'Hora', 'Cancha', 'Tipo', 'Precio', 'Pasarela de pago', 'Recibes', 'Motivo'],
    ...(l.lineas || []).map((x) => [x.fecha, x.hora, x.cancha, x.tipo === 'ajuste' ? 'Ajuste' : 'Reserva',
      Number(x.base), -Number(x.descuento), Number(x.monto), x.motivo || '']),
    ['Total', '', '', '', Number(l.base), -Number(l.descuento), Number(l.neto), ''],
  ]);
}

/** Cuatro partes: boletas, facturas, transferencias y dinero de terceros. */
export function csvDelMes(r) {
  return aCsv([
    ['Resumen mensual de FutFinder', r.mes],
    ['Cargos por fecha de confirmación o anulación. Descuentos y transferencias por fecha de transferencia. Montos en pesos, con IVA incluido.'],
    [],
    ['1. Cargos por servicio a jugadores (boletas)'],
    ['Día', 'Recinto', 'Fecha de la reserva', 'Movimiento', 'Cargo', 'Reserva'],
    ...r.cargos.map((c) => [c.dia, c.recinto, c.fecha, c.tipo === 'devuelto' ? 'Devuelto' : 'Cobrado', Number(c.cargo), c.reserva_id]),
    ['Total', '', '', '', Number(r.cargos_cobrados) - Number(r.cargos_devueltos), ''],
    [],
    ['2. Descuento de pasarela por recinto (facturas)'],
    ['Recinto', 'RUT', 'Razón social', 'Correo', 'Descuento', 'Transferido'],
    ...r.descuentos.map((d) => [d.recinto, formatearRut(d.rut), d.razon_social, d.correo, Number(d.descuento), Number(d.transferido)]),
    [],
    ['3. Transferencias a recintos'],
    ['Día', 'Liquidación', 'Recinto', 'Precio de las canchas', 'Descuento', 'Transferido', 'Operación'],
    ...r.pagos.map((p) => [p.dia, Number(p.numero), p.recinto, Number(p.base), Number(p.descuento), Number(p.neto), p.operacion]),
    [],
    ['4. Dinero de los recintos (no es ingreso de FutFinder)'],
    ['Recibido en el mes', Number(r.terceros_recibido)],
    ['Devuelto a jugadores', Number(r.terceros_devuelto)],
    ['Transferido a recintos', Number(r.transferido)],
    ['Pendiente de transferir al cierre', Number(r.pendiente)],
  ]);
}

/** El día en Chile de una fecha con hora, sin depender de la zona del equipo. */
export function fechaChile(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
