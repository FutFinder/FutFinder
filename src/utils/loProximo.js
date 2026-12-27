/**
 * «Lo próximo» del Inicio: el partido o la reserva que pasa primero.
 *
 * Al abrir la app lo primero que se busca es eso, y el Inicio no lo tenía:
 * `HomeScreen` pedía el próximo partido (`getMisInscripcionesYProximo`) y
 * sólo usaba la lista de ids (revisión como jugador, 2026-11-30).
 *
 * Puro: recibe lo ya cargado y decide qué mostrar y a dónde lleva.
 */
import { cuandoDeLaCancha } from './canchaDelDesafio.js';

const ms = (iso) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * @param {{ partido?: {id,titulo,hora,cancha_nombre,comuna}|null,
 *           reserva?: {id,inicio,complejoNombre,canchaNombre}|null }} p
 * @returns {null | { tipo: 'partido'|'reserva', titulo: string, cuando: string,
 *                    lugar: string, destino: { screen: string, params: object } }}
 */
export function loProximo({ partido = null, reserva = null } = {}, ahora = new Date()) {
  const tPartido = ms(partido?.hora);
  const tReserva = ms(reserva?.inicio);
  if (tPartido == null && tReserva == null) return null;

  if (tReserva != null && (tPartido == null || tReserva <= tPartido)) {
    return {
      tipo: 'reserva',
      titulo: reserva.complejoNombre || 'Tu reserva',
      cuando: cuandoDeLaCancha(reserva.inicio),
      lugar: reserva.canchaNombre || '',
      destino: { screen: 'MisReservas', params: {} },
    };
  }
  return {
    tipo: 'partido',
    titulo: partido.titulo || 'Tu partido',
    cuando: tPartido <= ahora.getTime() ? 'Se está jugando ahora' : cuandoDeLaCancha(partido.hora),
    lugar: [partido.cancha_nombre, partido.comuna].filter(Boolean).join(' · '),
    destino: { screen: 'MatchDetail', params: { matchId: partido.id } },
  };
}
