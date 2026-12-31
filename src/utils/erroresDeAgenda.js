/**
 * El error que levanta el servidor cuando mover un partido dejaría a un
 * inscrito con dos partidos a la misma hora (migración 123).
 *
 * POR QUÉ SE TRADUCE ACÁ Y NO EN CADA PANTALLA. El mismo `update` sale por dos
 * puertas —la edición de un partido normal y la aceptación de un cambio
 * acordado entre clubes— y las dos tienen que decir lo mismo. El servidor
 * manda una frase en español Y el código con el número de afectados: la frase
 * es para las versiones de la app que no conocen este caso (no hay OTA), y el
 * código es lo que se busca acá para poner un texto que además explique la
 * salida.
 */

export const HORAS_DE_AVISO_AL_ADELANTAR = 2;

export const TEXTO_ADELANTO =
  `Ya hay jugadores inscritos: para adelantar el partido, avísales con al menos ${HORAS_DE_AVISO_AL_ADELANTAR} horas.`;

/** Espejo de la migración 271: ¿adelantar a `nueva` deja sin aviso a los inscritos? */
export function adelantoSinAviso({ original, nueva, inscritos = 0, ahora = Date.now() }) {
  const de = new Date(original).getTime();
  const a = new Date(nueva).getTime();
  return inscritos > 0 && a < de && a < ahora + HORAS_DE_AVISO_AL_ADELANTAR * 3600 * 1000;
}

const PATRON = /CHOQUE_AGENDA_INSCRITOS:(\d+)/;

/**
 * Devuelve el mensaje para el organizador, o `null` si el error es otro.
 *
 * Acepta tanto el objeto de error de Supabase como el texto pelado.
 */
export function traducirChoqueDeAgenda(error) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : String(error.message || '');
  // Migraciones 242 y 243.
  if (msg.includes('PARTIDO_TERMINADO')) {
    return 'Este partido ya terminó: no se puede cambiar su fecha, hora ni duración.';
  }
  if (msg.includes('CHOQUE_AGENDA_ORGANIZADOR')) {
    return 'Ya tienes otro partido a esa hora. Elige otro horario, o cancela o sal de ese partido primero.';
  }
  // Migración 271.
  if (msg.includes('ASISTENCIA_YA_EMPEZO')) {
    return 'El partido ya empezó: no se puede cambiar si pide confirmar la asistencia.';
  }
  if (msg.includes('HORA_PASADA')) {
    return 'Con ese cambio el partido ya habría empezado o terminado. Elige una hora futura.';
  }
  if (msg.includes('ADELANTO_SIN_AVISO')) return TEXTO_ADELANTO;
  const m = msg.match(PATRON);
  if (!m) return null;

  const n = Number(m[1]);
  const quienes =
    n === 1
      ? 'Un jugador inscrito ya tiene otro partido a esa hora'
      : `${n} jugadores inscritos ya tienen otro partido a esa hora`;
  return `${quienes}. Elige otro horario, o sácalo del plantel antes de mover el partido.`;
}
