/**
 * Reglas centralizadas del vertical Reservas (handoff `Reservas.dc.html`).
 *
 * Puro: sin React, sin Supabase. Toda la UI de Reservas lee de aquí — ningún
 * componente vuelve a escribir el redondeo de la cuota ni los límites de
 * jugadores por su cuenta.
 *
 * NO HAY CARGO DE SERVICIO AL JUGADOR, y este archivo decía lo contrario.
 * Tenía `SERVICE_FEE_CLP = 1500` sumado ARRIBA del precio de la cancha, que
 * venía del prototipo. El modelo de negocio es el inverso: FutFinder le cobra
 * una comisión al RECINTO (5% del total, piso $1.000, techo $2.500 — migración
 * 62), el jugador paga el precio de la cancha y NUNCA ve la comisión. Por eso
 * se eliminaron `SERVICE_FEE_CLP` y `computeTotal()`: el total que paga el
 * jugador ES el precio de la cancha.
 *
 * LA CUOTA SE REDONDEA HACIA ARRIBA AL PESO, IGUAL QUE POSTGRES, y esto era
 * un bug de verdad hasta que se corrigió. `computeCuota()` redondeaba al
 * múltiplo de $50 más cercano mientras `crear_reserva` y `recalcular_cuota`
 * usan `ceil(precio_total / n)`. No es que los números quedaran feos: la
 * pantalla mostraba una cuota que el servidor RECHAZA, porque
 * `autorizar_cobro_reserva` compara `p_monto <> v_monto_esperado` y responde
 * «El monto no coincide con la cuota vigente». $20.000 entre 3 mostraba
 * $6.650 y el servidor esperaba $6.667.
 *
 * NO se redondea a $50 y vale la pena decir por qué, porque es lo primero que
 * uno quiere hacer: el pago sale del Balance FutFinder, que es digital. El
 * múltiplo de $50 es una costumbre del efectivo y acá no hay efectivo. Y
 * cuesta plata: redondear hacia arriba a $50 le suma hasta $49 a cada
 * jugador, o sea hasta ~$700 en una convocatoria de 14, y ese excedente hoy
 * no queda registrado en ningún lado (ver el TODO de `confirmar_reserva` en
 * la migración 55, que lo asume «un par de pesos»). Al peso, el excedente
 * máximo es de n-1 pesos.
 */

/** Cuántos jugadores puede tener una convocatoria dividida entre todos. */
export const JUGADORES_LIMITS = { min: 2, max: 30 };

/** Carga mínima de Balance FutFinder. */
export const MIN_TOPUP_CLP = 1000;

/** Accesos rápidos al cargar saldo. */
export const TOPUP_QUICK_AMOUNTS_CLP = [1000, 5000, 10000, 20000];

/** Horas antes del inicio en que una reserva todavía se puede cancelar. */
export const CANCELLATION_WINDOW_HOURS = 12;

/** Formato de moneda chilena: "$" + separador de miles, sin decimales. */
export function formatCLP(amount) {
  return '$' + Math.round(amount).toLocaleString('es-CL');
}

/**
 * Cantidad de jugadores válida para dividir el pago entre todos: no puede
 * ser menor a 2 (no hay con quién dividir) ni mayor a 30 (tope del
 * prototipo). `fallback` es el "habitual" de la cancha si no se pasa `n`.
 */
export function clampJugadores(n, fallback) {
  return Math.min(Math.max(n || fallback, JUGADORES_LIMITS.min), JUGADORES_LIMITS.max);
}

/**
 * Cuota por jugador cuando se divide entre todos.
 *
 * `Math.ceil` al peso, que es EXACTAMENTE lo que hace `ceil()` en
 * `crear_reserva` y `recalcular_cuota`. Tiene que ser idéntico: el servidor
 * rechaza un pago cuyo monto no calce con la cuota vigente, así que cualquier
 * diferencia acá se ve como «El monto no coincide con la cuota vigente» al
 * intentar pagar.
 *
 * Hacia arriba y no al más cercano para que la suma nunca quede bajo el total:
 * si faltara un peso, la reserva no se podría completar.
 */
export function computeCuota(totalClp, jugadores) {
  return Math.ceil(totalClp / jugadores);
}

/**
 * Cuánto paga cada capitán cuando se divide 50/50.
 *
 * `Math.ceil`, POR EL MISMO MOTIVO QUE `computeCuota`. Esto devolvía
 * `totalClp / 2` a secas, así que con un total impar daba medio peso
 * ($14.250,5 sobre $28.501) mientras `monto_a_pagar_de` usa
 * `ceil(precio_total / 2)` (migración 89, línea 90) y
 * `autorizar_cobro_reserva` rechaza cualquier monto que no calce con
 * «El monto no coincide con la cuota vigente». Es exactamente el fallo que
 * el encabezado de este archivo cuenta para la cuota entre todos, repetido
 * en la otra modalidad.
 *
 * Hacia arriba y no al más cercano para que la suma de los dos nunca quede
 * bajo el total: el peso sobrante lo pone el sistema, no falta.
 */
export function computeMitad(totalClp) {
  return Math.ceil(totalClp / 2);
}

/** Lo que queda en el saldo cuando lo que falta es menos que la carga mínima. */
export function vueltoPorMinimo(total, saldo) {
  if (saldo == null) return 0;
  const falta = total - saldo;
  return falta > 0 && falta < MIN_TOPUP_CLP ? MIN_TOPUP_CLP - falta : 0;
}

/** `true` si el monto a cargar en Balance cumple la carga mínima. */
export function isValidTopupAmount(amountClp) {
  return amountClp >= MIN_TOPUP_CLP;
}

const DOW_ABBR = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];

/**
 * Fecha en "YYYY-MM-DD" a partir de los componentes LOCALES (no
 * `toISOString()`, que serializa en UTC y en Chile —UTC-3/-4— puede
 * mostrar el día siguiente pasado cierta hora de la tarde).
 */
function toLocalISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Tira de fechas para elegir día de reserva: hoy + los siguientes `days - 1`
 * días, con fecha real (a diferencia del prototipo, que trae "HOY 12 ago",
 * "JUE 13 ago"… fijos). Recibe `baseDate` para poder probarla sin depender
 * del reloj del sistema; en la app se llama sin argumento.
 *
 * `primeraEsHoy: false` cuando la tira parte otro día (la del partido de un
 * desafío que queda más allá de los días que se ofrecen): entonces ninguna dice «HOY».
 */
export function buildFechaOptions(baseDate = new Date(), days = 6, { primeraEsHoy = true } = {}) {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(baseDate);
    d.setDate(d.getDate() + i);
    const esHoy = primeraEsHoy && i === 0;
    return {
      dow: esHoy ? 'HOY' : DOW_ABBR[d.getDay()],
      num: String(d.getDate()),
      mes: d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', ''),
      iso: toLocalISODate(d),
      esHoy,
    };
  });
}

/** Etiqueta legible de una fecha de `buildFechaOptions`: "Hoy" o "jue 14 ago". */
export function fechaLabel(option) {
  if (option.esHoy) return 'Hoy';
  return `${option.dow.toLowerCase()} ${option.num} ${option.mes}`;
}

/**
 * Hora de término dada una hora de inicio "HH:MM" y una duración en minutos
 * (60 o 90) — a diferencia del prototipo, que siempre suma 1 hora sin mirar
 * la duración elegida.
 */
export function addMinutesToHora(horaInicio, minutos) {
  const [h, m] = horaInicio.split(':').map(Number);
  const totalMin = h * 60 + (m || 0) + minutos;
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
