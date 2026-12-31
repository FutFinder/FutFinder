/**
 * La carga de saldo vista por quien la hace: qué montos se ofrecen, qué se
 * le dice si se pasa de un límite y en qué quedó el cobro.
 *
 * LOS LÍMITES NO SE DECIDEN ACÁ. Los fija la base (`limites_de_carga`,
 * migración 219) y los vuelve a aplicar `iniciar_carga_saldo`; esta pantalla
 * sólo los lee con `mis_limites_de_carga` para no ofrecer lo que el servidor
 * va a rechazar. Si la app y la base discreparan, manda la base: lo que se
 * valida acá es comodidad, no seguridad.
 *
 * LA APP NUNCA DECIDE SI UNA CARGA SALIÓ. Igual que con el pago de una
 * reserva, lo único que hace después de mandar a alguien a Flow es preguntar
 * cómo quedó la fila del pago, que la escribe el aviso firmado del proveedor.
 * El saldo mismo se lee del libro: nada de «sumarle» a lo que se ve.
 */
import { formatCLP } from '../services/reservasRules.js';

/** Los accesos rápidos; sólo se ofrecen los que caben hoy. */
export const MONTOS_RAPIDOS_CLP = [5000, 10000, 20000, 50000, 100000];

/** La respuesta de `mis_limites_de_carga`, o `null` si no se pudo leer. */
export function comoCupo(json) {
  if (!json || json.ok !== true) return null;
  const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
  const cupo = {
    saldo: n(json.saldo),
    minimo: n(json.minimo),
    maximo: n(json.maximo),
    saldoMaximo: n(json.saldo_maximo),
    topeDiario: n(json.tope_diario),
    cargadoHoy: n(json.cargado_hoy),
    cuentaNueva: json.cuenta_nueva === true,
    puedeCargarHasta: n(json.puede_cargar_hasta),
    limita: typeof json.limita === 'string' ? json.limita : 'carga',
  };
  // Sin el mínimo o el tope no se sabe qué ofrecer: es «no pude leer», no cero.
  if (cupo.minimo === null || cupo.puedeCargarHasta === null) return null;
  return cupo;
}

/** Los montos rápidos que caben dentro del cupo de hoy. */
export function montosRapidos(cupo) {
  if (!cupo) return [];
  return MONTOS_RAPIDOS_CLP.filter(
    (m) => m >= cupo.minimo && m <= cupo.puedeCargarHasta,
  );
}

/** El texto que escribió la persona, como número entero (o `null`). */
export function montoDeTexto(texto) {
  const digitos = String(texto ?? '').replace(/\D/g, '');
  if (!digitos || digitos.length > 9) return null;
  const n = Number(digitos);
  return n > 0 ? n : null;
}

/**
 * Por qué un monto no se puede cargar, o `null` si se puede.
 *
 * Es el mismo orden de razones que la base, y dice lo que SÍ se puede en vez
 * de sólo negar: «puedes cargar hasta $5.000» sirve; «monto inválido» no.
 */
export function motivoDeMonto(monto, cupo) {
  if (!cupo) return null; // sin límites a mano no se bloquea: la base decide
  if (!Number.isInteger(monto) || monto < 1) return 'Escribe cuánto quieres cargar.';
  if (monto < cupo.minimo) return `La carga mínima es ${formatCLP(cupo.minimo)}.`;
  if (cupo.puedeCargarHasta <= 0) return motivoSinCupo(cupo);
  if (monto > cupo.puedeCargarHasta) {
    return `Hoy puedes cargar hasta ${formatCLP(cupo.puedeCargarHasta)}.`;
  }
  return null;
}

/** Cuando ya no cabe ni el mínimo. */
export function motivoSinCupo(cupo) {
  if (!cupo) return null;
  if (cupo.limita === 'saldo') {
    return `Tu saldo ya llegó al máximo de ${formatCLP(cupo.saldoMaximo)}. Podrás cargar más cuando uses una parte.`;
  }
  if (cupo.limita === 'intentos') {
    return 'Hubo varios pagos rechazados hoy. Por seguridad, no se pueden hacer más cargas hasta mañana.';
  }
  if (cupo.limita === 'dia') {
    return `Llegaste al límite de carga de hoy (${formatCLP(cupo.topeDiario)}). Mañana puedes cargar de nuevo.`;
  }
  return null;
}

/** La línea de abajo de la pantalla: lo que se puede hacer hoy. */
export function resumenDeLimites(cupo) {
  if (!cupo) return null;
  const partes = [
    `Cada carga, entre ${formatCLP(cupo.minimo)} y ${formatCLP(cupo.maximo)}.`,
    `Tu saldo puede llegar hasta ${formatCLP(cupo.saldoMaximo)}.`,
  ];
  if (cupo.cuentaNueva) {
    partes.push(`Mientras tu cuenta es nueva, hasta ${formatCLP(cupo.topeDiario)} por día.`);
  }
  partes.push('El saldo se usa para pagar reservas y no se retira en dinero.');
  return partes.join(' ');
}

/**
 * En qué quedó la carga, mirando la fila de `pagos`.
 *
 * Misma regla que `faseDePago`: ningún estado intermedio es un fracaso. Lo
 * que falló tiene que venir escrito en la base, no deducido de que todavía
 * no llegó el aviso.
 */
export function faseDeCarga(pago) {
  if (!pago) return 'esperando';
  switch (pago.estado) {
    case 'pagado':
      return 'cargada';
    case 'reversar':
    case 'reversado':
      return 'devolver';
    case 'fallido':
      return 'rechazada';
    case 'expirado':
      return 'expirada';
    case 'pendiente':
    default:
      return 'pagando';
  }
}

/**
 * En qué quedó una carga hecha PARA pagar una reserva (migración 222).
 *
 * Al acreditar la carga el servidor intenta pagar la reserva en la misma
 * transacción, así que no hay un estado intermedio: o quedó `confirmada`, o el
 * dinero quedó en el saldo y la reserva no se pudo confirmar (otro grupo se
 * llevó la hora, venció, se canceló). Esa segunda no es un fracaso ni hay nada
 * que devolver: el dinero ya es de la persona, en su saldo.
 */
export function faseDeCargaParaReserva(pago, reserva) {
  if (reserva?.estado === 'confirmada') return 'confirmada';
  const fase = faseDeCarga(pago);
  if (fase !== 'cargada') return fase;
  // Sin la reserva a la vista (falló la lectura, o no llegó) no se sabe si se
  // confirmó: afirmar «otro grupo se llevó la hora» sería inventarlo. Se sigue
  // esperando hasta leerla (auditoría de flujos 2026-12-20, D9).
  if (!reserva?.estado) return 'esperando';
  if (['cancelada', 'rechazada', 'vencida'].includes(reserva.estado)) return 'saldo_quedo';
  // El cobro acreditado era de otra carga: esta reserva sigue por pagar.
  if (pago.para_reserva_id !== undefined && reserva.id && pago.para_reserva_id !== reserva.id) return 'otra_carga';
  return 'reserva_pendiente';
}

/**
 * Los rechazos que contestarían lo mismo al reintentar (`codigo` de
 * `iniciar_carga_saldo`, 281), y qué se ofrece en vez de «Intentar de nuevo».
 */
const SIN_REINTENTO = {
  saldo_alcanza: 'reserva',
  ya_pagada: 'reserva',
  reserva_cerrada: 'reserva',
  tope: 'reserva',
  ocupado: 'buscar',
  hora_pasada: 'buscar',
  cancha_no_disponible: 'buscar',
};

export function accionTrasRechazo(codigo) {
  const accion = SIN_REINTENTO[codigo];
  if (!accion) return null;
  return { accion, label: accion === 'buscar' ? 'Buscar otra cancha' : 'Ir a Mis reservas' };
}

/**
 * Por qué lo que falta no se puede pagar hoy con tarjeta, o `null` si cabe (o
 * si no se sabe). Se mira ANTES de crear la reserva: después sólo queda una
 * reserva que no se puede pagar.
 */
export function motivoDeReservaSinCupo({ total, faltante, cupo } = {}) {
  if (!cupo || !Number.isFinite(total) || !Number.isFinite(faltante)) return null;
  if (faltante <= cupo.puedeCargarHasta) return null;
  if (cupo.saldoMaximo !== null && total > cupo.saldoMaximo) {
    return `Con tarjeta o saldo se pueden pagar reservas de hasta ${formatCLP(cupo.saldoMaximo)} por persona. Divide esta cancha con otros.`;
  }
  if (cupo.limita === 'intentos') return motivoSinCupo(cupo);
  if (cupo.limita === 'dia') {
    return `Te faltan ${formatCLP(faltante)} y hoy puedes cargar hasta ${formatCLP(cupo.puedeCargarHasta)}. Divide la cancha con otros o inténtalo mañana.`;
  }
  return `Te faltan ${formatCLP(faltante)} y de una vez puedes cargar hasta ${formatCLP(cupo.puedeCargarHasta)}. Carga una parte primero desde «Mi saldo» o divide la cancha con otros.`;
}

/**
 * La fase que se muestra después de un sondeo, sin retroceder.
 *
 * Mientras el aviso de Flow no llega, la fila del pago sigue `pendiente`, que
 * se lee como «pagando». Si la pantalla ya pasó a «Confirmando con el banco»
 * (la persona volvió de Flow), cada sondeo la devolvía a «Te llevamos a
 * pagar» y el título saltaba de uno a otro. De `esperando` no se vuelve a
 * `pagando`; cualquier otra fase sí reemplaza a la actual.
 */
export function siguienteFaseDeCarga(actual, nueva) {
  if (actual === 'esperando' && nueva === 'pagando') return 'esperando';
  return nueva;
}

/**
 * La carga pendiente que vale la pena mostrar en «Mi saldo» (o `null`).
 *
 * Quien sale de «Cargar saldo» a mitad del pago pierde el rastro: la fila
 * dice que hay una carga en curso. Sólo las recientes: una pendiente de hace
 * horas es un pago que se abandonó en Flow, no algo en curso.
 */
export const MINUTOS_CARGA_EN_CURSO = 30;

export function cargaEnCursoVisible(pago, ahora = new Date()) {
  if (!pago || pago.estado !== 'pendiente' || pago.reserva_id) return null;
  const creada = new Date(pago.created_at).getTime();
  const t = ahora instanceof Date ? ahora.getTime() : new Date(ahora).getTime();
  if (!Number.isFinite(creada) || t - creada > MINUTOS_CARGA_EN_CURSO * 60 * 1000) return null;
  const monto = Number(pago.monto);
  return {
    id: pago.id,
    monto: Number.isFinite(monto) && monto > 0 ? monto : null,
    ...(pago.para_reserva_id ? { reservaId: pago.para_reserva_id } : {}),
  };
}

const TEXTOS = {
  confirmada: {
    titulo: 'La cancha es tuya',
    cuerpo: 'Pago confirmado y horario tomado. Si cancelas con más de 12 horas de anticipación, '
      + 'el dinero vuelve a tu saldo FutFinder.',
  },
  saldo_quedo: {
    titulo: 'Tu dinero quedó en tu saldo',
    cuerpo: 'El pago salió bien, pero la reserva ya no se pudo confirmar: otro grupo se llevó la hora '
      + 'o la reserva venció. No perdiste nada: el dinero está en tu saldo FutFinder y lo puedes usar '
      + 'en otra reserva.',
  },
  reserva_pendiente: {
    titulo: 'Tu dinero está en tu saldo',
    cuerpo: 'El pago salió bien, pero la reserva todavía no queda confirmada. Tu dinero está en tu saldo '
      + 'FutFinder: puedes terminar de pagarla desde «Mis reservas».',
  },
  otra_carga: {
    titulo: 'Se acreditó una carga anterior',
    cuerpo: 'Tenías un pago con tarjeta sin acreditar y ya está en tu saldo. Esta reserva sigue por pagar.',
  },
  preparando: {
    titulo: 'Preparando el cobro',
    cuerpo: 'Un segundo, estamos armando tu carga.',
  },
  pagando: {
    titulo: 'Te llevamos a pagar',
    cuerpo: 'Termina el pago en la ventana que se abrió y vuelve acá. Si sales, puedes seguirlo desde «Mi saldo».',
  },
  esperando: {
    titulo: 'Confirmando con el banco',
    cuerpo: 'Estamos esperando la confirmación del banco. Suele tardar unos segundos. Si todavía no pagaste, abre la ventana de pago.',
  },
  cargada: {
    titulo: 'Saldo cargado',
    cuerpo: 'Ya puedes usarlo para pagar tus reservas.',
  },
  devolver: {
    titulo: 'Te devolvemos el pago',
    cuerpo: 'Recibimos tu pago pero no pudimos acreditar el saldo. Te devolvemos el dinero completo '
      + 'a tu tarjeta; puede tardar unos días hábiles.',
  },
  rechazada: {
    titulo: 'El pago no se completó',
    cuerpo: 'El banco rechazó el cobro y no se te descontó nada. Puedes intentar de nuevo.',
  },
  expirada: {
    titulo: 'Se venció el enlace de pago',
    cuerpo: 'Pasó mucho rato y el cobro se anuló. No se te descontó nada y puedes volver a intentarlo.',
  },
  nodisponible: {
    titulo: 'Todavía no se puede cargar',
    cuerpo: 'El medio de pago aún no está conectado. Es lo único que falta.',
  },
  pausada: {
    titulo: 'Las cargas están en pausa',
    cuerpo: 'Por un momento no estamos recibiendo pagos con tarjeta. No se te cobró nada: '
      + 'inténtalo de nuevo más tarde.',
  },
  error: {
    titulo: 'No pudimos iniciar la carga',
    cuerpo: 'Algo falló antes de cobrarte. No se te descontó nada.',
  },
};

/** El título y el texto de una fase. Nunca devuelve vacío. */
export function textoDeFaseDeCarga(fase) {
  return TEXTOS[fase] || TEXTOS.error;
}

/** Qué ofrece el botón principal según cómo quedó. */
export function accionDeFaseDeCarga(fase) {
  if (fase === 'confirmada') return { label: 'Ver mi reserva', accion: 'reserva' };
  if (fase === 'reserva_pendiente') return { label: 'Ir a Mis reservas', accion: 'reserva' };
  if (fase === 'otra_carga') return { label: 'Seguir con el pago', accion: 'reintentar' };
  if (fase === 'saldo_quedo') return { label: 'Buscar otra cancha', accion: 'buscar' };
  if (fase === 'cargada') return { label: 'Listo', accion: 'saldo' };
  if (fase === 'rechazada' || fase === 'expirada' || fase === 'error') {
    return { label: 'Intentar de nuevo', accion: 'reintentar' };
  }
  if (fase === 'devolver' || fase === 'nodisponible' || fase === 'pausada') {
    return { label: 'Volver', accion: 'saldo' };
  }
  return null;
}

/** En qué fase queda la pantalla cuando `iniciarCargaSaldo` devuelve error. */
export function faseAlFallarLaCarga(data) {
  if (data?.configurada === false) return 'nodisponible';
  if (data?.pausada === true) return 'pausada';
  return 'error';
}
