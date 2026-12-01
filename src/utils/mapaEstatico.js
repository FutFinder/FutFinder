/**
 * Imagen estática de Mapbox con un alfiler en el lugar.
 *
 * La sección «Ubicación» de la ficha del recinto era un recuadro negro con
 * un punto verde, sin calles (revisión como jugador, 2026-11-30). Una
 * imagen estática funciona igual en la web y en el teléfono, sin cargar un
 * mapa interactivo para mirar una esquina. Se deja la atribución de Mapbox
 * que trae la imagen: sus términos la piden.
 *
 * `null` sin coordenadas válidas (las mismas reglas de `comoLlegar.js`) o
 * sin token: quien llama deja el recuadro de siempre.
 */
import { paleta } from '../theme/colors.js';

export function urlMapaEstatico(lugar, token, { ancho = 600, alto = 240, zoom = 14 } = {}) {
  if (!token || lugar?.latitud == null || lugar?.longitud == null) return null;
  const lat = Number(lugar.latitud);
  const lng = Number(lugar.longitud);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  const color = paleta.green.replace('#', '').toUpperCase();
  return (
    'https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/' +
    `pin-s+${color}(${lng},${lat})/${lng},${lat},${zoom},0/${ancho}x${alto}@2x` +
    `?access_token=${token}`
  );
}
