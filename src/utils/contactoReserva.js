import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * El último contacto que alguien dejó al reservar (nombre y teléfono), para
 * no pedírselo de nuevo en cada reserva (2026-12-07). En una demo frente a un
 * dueño, escribir nueve dígitos cada vez era lo más lento del flujo.
 *
 * En el teléfono y POR CUENTA: en un dispositivo compartido, la cuenta de
 * otro no tiene por qué ver el número de quien reservó antes. No va a la
 * base: el servidor ya lo guarda por reserva (`reserva_contacto`) y lo borra
 * a las 12 horas; esto es solo para rellenar el formulario.
 */
const PREFIJO = 'futfinder.contactoReserva.';

export async function leerContacto(userId) {
  if (!userId) return null;
  try {
    const crudo = await AsyncStorage.getItem(PREFIJO + userId);
    const c = crudo ? JSON.parse(crudo) : null;
    return c && typeof c.nombre === 'string' && typeof c.telefono === 'string' ? c : null;
  } catch {
    return null;
  }
}

export async function guardarContacto(userId, nombre, telefono) {
  if (!userId) return;
  try {
    await AsyncStorage.setItem(PREFIJO + userId, JSON.stringify({ nombre, telefono }));
  } catch {
    // Si no se puede guardar, la próxima vez se escribe a mano: nada se rompe.
  }
}
