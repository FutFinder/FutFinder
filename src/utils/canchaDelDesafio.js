/**
 * Qué muestra la tarjeta de la cancha en el chat del desafío (migración 202,
 * diseño «Clubes (preservas)», variante A).
 *
 * Recibe lo que devuelve `cancha_del_desafio()` y decide UNA vista. Es puro y
 * está probado para que la pantalla no repita la cuenta: quién ve botones y
 * quién sólo el estado es una regla de plata, no de estilo.
 *
 *   elegir          negociación, local que dirige: «Ver canchas» y «Reservar
 *                   cancha para este partido» (que elige cancha para la
 *                   propuesta; se paga después de aprobar).
 *   espera_local    negociación, visitante: reserva el club local.
 *   solo_lectura    negociación, alguien sin permiso.
 *   cancha_elegida  la propuesta lleva una cancha de FutFinder, sin pagar.
 *   cancha_externa  la propuesta lleva una cancha escrita a mano: ya hay lugar,
 *                   pero se coordina por fuera y la app no cobra nada.
 *   reservar_ahora  partido publicado, cancha elegida: un toque.
 *   reservar        partido publicado, sin cancha elegida: buscar.
 *   pagar_local     hay reserva y el local todavía no pone su mitad.
 *   falta_rival     el local pagó; corre el reloj del rival.
 *   pagar_mi_mitad  el capitán rival, con su reloj.
 *   confirmada      pagaron los dos.
 *
 * `null` cuando no corresponde tarjeta: desafío cerrado, ya jugado, o datos
 * que no llegaron.
 */

const ESTADOS_CON_CANCHA = ['negociacion', 'esperando_aprobacion', 'publicado', 'en_juego'];

/**
 * `propuesta` es la fila de `club_challenge_proposals`. Hace falta porque
 * `cancha_del_desafio()` sólo conoce canchas RESERVABLES: con una escrita a
 * mano devolvía «sin cancha» y el hilo decía «Sin cancha todavía» y «te toca
 * pagar tu mitad» de un lugar que los dos clubes ya habían acordado.
 */
export function vistaDeLaCancha(info, propuesta = null) {
  if (!info || !info.ok) return null;
  const estado = info.estado_desafio;
  if (!ESTADOS_CON_CANCHA.includes(estado)) return null;

  const local = info.club_local?.nombre || 'El club local';
  const r = info.reserva;
  const viva = r && ['armando', 'procesando', 'confirmada'].includes(r.estado);

  if (viva) {
    if (r.estado === 'confirmada') return { tipo: 'confirmada' };
    if (!r.pago_local) {
      return info.soy_local ? { tipo: 'pagar_local' } : { tipo: 'falta_local', texto: `${local} todavía no paga su mitad.` };
    }
    if (info.soy_capitan_rival && !r.pago_rival) return { tipo: 'pagar_mi_mitad' };
    return { tipo: 'falta_rival' };
  }

  if (estado === 'en_juego') return null;

  const aMano = !info.cancha_elegida && propuesta && !propuesta.cancha_reservable_id
    && propuesta.cancha_nombre ? propuesta : null;

  if (estado === 'publicado') {
    const acordada = aMano?.estado === 'aprobada';
    if (info.puedo_reservar) {
      if (info.cancha_elegida) return { tipo: 'reservar_ahora' };
      return acordada ? { tipo: 'reservar', opcional: true } : { tipo: 'reservar' };
    }
    // Sin nombrar el lugar: un cambio aceptado pudo moverlo, y el vigente es
    // el del partido, no el de la propuesta.
    if (acordada) {
      return { tipo: 'cancha_externa', texto: 'La cancha la coordinan los dos clubes por su cuenta. El lugar está en el detalle del partido.' };
    }
    if (info.soy_visitante) {
      return { tipo: 'espera_local', texto: `${local} reserva la cancha. Cuando reserve, aquí te aparece «Pagar mi mitad».` };
    }
    return { tipo: 'solo_lectura', texto: 'Aún no hay cancha reservada. Solo un administrador o capitán del club local puede reservarla.' };
  }

  // Negociación o esperando aprobación.
  if (info.cancha_elegida) return { tipo: 'cancha_elegida' };
  if (estado === 'esperando_aprobacion' && aMano?.estado === 'pendiente') {
    const lugar = [aMano.cancha_nombre, aMano.comuna].filter(Boolean).join(', ');
    return { tipo: 'cancha_externa', texto: `${lugar}. La coordinan ustedes: no se reserva ni se paga por la app.` };
  }
  if (estado === 'negociacion' && info.puedo_elegir) return { tipo: 'elegir' };
  // El capitán del club local reserva, pero la propuesta —donde se elige la
  // cancha— la arma un administrador (`crear_propuesta_oficial`).
  if (estado === 'negociacion' && info.soy_local) {
    return { tipo: 'solo_lectura', texto: 'La cancha la elige un administrador de tu club al armar la propuesta. Cuando el partido esté publicado, tú también puedes reservarla.' };
  }
  if (info.soy_visitante) {
    return { tipo: 'espera_local', texto: `El club local (${local}) reserva la cancha. Te avisamos cuando te toque pagar tu mitad.` };
  }
  return { tipo: 'solo_lectura', texto: 'Aún no hay cancha reservada. Solo un administrador o capitán del club local puede reservarla.' };
}

/** Segundos que quedan del plazo, o `null` si no hay plazo. Nunca negativo. */
export function restanteDelPlazo(plazoIso, ahora = Date.now()) {
  if (!plazoIso) return null;
  const fin = Date.parse(plazoIso);
  if (Number.isNaN(fin)) return null;
  return Math.max(0, Math.floor((fin - ahora) / 1000));
}

/** 760 → '12:40'. */
export function formatoReloj(segundos) {
  const s = Math.max(0, Math.floor(segundos || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * El día y la hora LOCALES de la propuesta, como los pide Reservas
 * ('YYYY-MM-DD' y 'HH:MM'). La propuesta guarda un instante (timestamptz);
 * la grilla del recinto habla en hora de reloj.
 */
export function bloqueDeLaPropuesta(fechaIso) {
  if (!fechaIso) return null;
  const d = new Date(fechaIso);
  if (Number.isNaN(d.getTime())) return null;
  const dos = (n) => String(n).padStart(2, '0');
  return {
    fecha: `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`,
    hora: `${dos(d.getHours())}:${dos(d.getMinutes())}`,
  };
}

/**
 * El bloque de esa hora en la grilla de disponibilidad, o `null`. Compara
 * por 'HH:MM' porque la base a veces trae los segundos.
 */
export function bloqueALaHora(horas, hora) {
  if (!hora) return null;
  return (horas || []).find((h) => String(h.hora).slice(0, 5) === String(hora).slice(0, 5)) || null;
}

/** '20:00' y '21:30' → 90. `null` si falta alguna o no avanza. */
export function minutosEntre(inicio, fin) {
  const aMin = (h) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(h || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const a = aMin(inicio);
  const b = aMin(fin);
  if (a == null || b == null) return null;
  const d = b > a ? b - a : b + 24 * 60 - a; // un bloque que cruza la medianoche
  return d > 0 && d < 24 * 60 ? d : null;
}

/**
 * La cancha que Reservas le pasa a la propuesta. Llega como texto JSON
 * (así sobrevive a la URL de la web); se acepta también un objeto por las
 * navegaciones nativas. Cualquier otra cosa —«[object Object]» de un enlace
 * viejo, texto roto— es `null`: la propuesta abre vacía, no revienta.
 */
export function leerCanchaFutFinder(valor) {
  if (!valor) return null;
  if (typeof valor === 'object') return valor.canchaId ? valor : null;
  if (typeof valor !== 'string') return null;
  try {
    const c = JSON.parse(valor);
    return c && typeof c === 'object' && c.canchaId ? c : null;
  } catch {
    return null;
  }
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/**
 * «sáb 28 nov · 20:00» para la tarjeta. Recibe el día ('YYYY-MM-DD') y la
 * hora ('HH:MM'), o sólo un instante ISO de la propuesta. Sin Intl: el
 * motor nativo no siempre trae los nombres en español.
 */
export function cuandoDeLaCancha(fecha, hora) {
  let dia = fecha;
  let hh = hora;
  if (fecha && !hora && String(fecha).length > 10) {
    const b = bloqueDeLaPropuesta(fecha);
    if (!b) return null;
    dia = b.fecha;
    hh = b.hora;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const texto = `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]}`;
  return hh ? `${texto} · ${String(hh).slice(0, 5)}` : texto;
}

/**
 * Cuando el horario conversado se ocupó, la grilla abre marcando la hora
 * libre MÁS CERCANA a esa (a igual distancia, la más temprana), no la
 * primera del día. Devuelve el índice, o -1 si no hay ninguna libre.
 */
export function horaLibreMasCercana(horas, hora) {
  const aMin = (h) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(h || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const meta = aMin(hora);
  let mejor = -1;
  let dist = Infinity;
  (horas || []).forEach((h, i) => {
    if (!h.disponible) return;
    const d = meta == null ? i : Math.abs(aMin(h.hora) - meta);
    if (d < dist) {
      dist = d;
      mejor = i;
    }
  });
  return mejor;
}
