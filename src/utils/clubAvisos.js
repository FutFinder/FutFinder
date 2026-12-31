/**
 * Avisos y textos de clubes que antes decían otra cosa de lo que pasa
 * (auditoría profunda #105-#123). Lógica pura, para probarla sin red. Quien
 * manda sigue siendo el servidor: esto sólo avisa antes.
 */
import { limitesDelClub, esClubPremium } from './clubLimits.js';

/** Espejo de `MAX_CLUBES_POR_JUGADOR` (services/clubs.js). */
const MAX_CLUBES = 3;

/** ¿Ya no cabe nadie más? `activos` = integrantes que no están en pausa. */
export function clubLleno(club, activos) {
  return Number(activos) >= limitesDelClub(club).miembros;
}

/**
 * Por qué no me puedo unir a este club, o `null`. Con datos que faltan no se
 * afirma nada: el servidor decide igual.
 *
 * @param club     con `plan`; `null` si no se pudo leer
 * @param activos  integrantes que no están en pausa
 * @param misClubes cuántos clubes tengo (0 sin sesión)
 */
export function impedimentoParaUnirse({ club, activos, misClubes = 0 }) {
  if (misClubes >= MAX_CLUBES) {
    return `Ya estás en ${MAX_CLUBES} clubes, el máximo. Para unirte a este, sal antes de uno.`;
  }
  if (club && clubLleno(club, activos)) {
    return 'Este club está lleno: no le quedan cupos. Avísale a quien te invitó.';
  }
  return null;
}

/** El rechazo del tope de administradores, con la cifra que puso el servidor. */
export function mensajeTopeAdmins(mensajeServidor) {
  return `${String(mensajeServidor).replace(/\.$/, '')}. Puedes ceder tu administración.`;
}

/**
 * El contador del tablero. Cuenta clubes, no publicaciones, y si quedan
 * publicaciones por traer lo dice con un «+».
 */
export function textoClubesBuscando(publicaciones = [], hayMas = false) {
  const n = new Set(publicaciones.map((p) => p.club_id)).size;
  const uno = n === 1 && !hayMas;
  return `${n}${hayMas ? '+' : ''} ${uno ? 'club buscando' : 'clubes buscando'} rival`;
}

/** El mensaje de «Compartir»: la ficha pide cuenta, y se avisa. */
export function mensajeCompartirClub(club, url) {
  const zona = club.comuna ? ` · ${club.comuna}` : '';
  return `Mira el club ${club.nombre} en FutFinder${zona}\n${url}\nPara verlo necesitas una cuenta de FutFinder (es gratis).`;
}

/** Premium que ya venció y sigue en los 7 días de gracia. */
export function premiumEnGracia(club, estado, ahora = Date.now()) {
  if (!esClubPremium(club)) return false;
  if (estado?.enGracia) return true;
  const hasta = new Date(club?.premium_hasta ?? NaN).getTime();
  return !Number.isNaN(hasta) && hasta <= ahora;
}

/** Lo que se lee cuando el servidor no dejó eliminar el club. */
export function mensajeNoSeEliminoClub(error) {
  // 23503: las reservas de cancha apuntan al club y no se borran con él.
  if (error?.code === '23503') {
    return 'El club tiene reservas de cancha en su historial, así que no se puede eliminar desde la app. Escríbenos a soporte.';
  }
  if (/permiso|autenticado|sanción/i.test(error?.message || '')) return error.message;
  return 'Inténtalo de nuevo en unos minutos.';
}

/**
 * Sube una por una y sigue aunque una falle.
 * @returns {{subidas: number, fallidas: number, primerError: object|null}}
 */
export async function subirLote(fotos, subir) {
  let subidas = 0;
  let fallidas = 0;
  let primerError = null;
  for (const foto of fotos) {
    let error;
    try {
      ({ error } = await subir(foto));
    } catch (e) {
      error = e || { message: 'Error' };
    }
    if (error) {
      fallidas += 1;
      primerError = primerError || error;
    } else {
      subidas += 1;
    }
  }
  return { subidas, fallidas, primerError };
}
