/**
 * Pantallas que tienen una vista SIN SESIÓN (migraciones 233 y 234): el
 * partido compartido (`MatchDetail`, `/p/:id`) y la invitación a un club
 * (`UnirseClub`, `/unirse/:token`). Antes llevaban directo a iniciar sesión
 * sin mostrar nada, y el enlace que se manda por WhatsApp perdía a la mitad.
 *
 * `Main` va debajo del partido al abrir el enlace (`conPantallaDeAbajo`), y
 * su guarda mandaba a Login a quien no tiene sesión, tapando la vista
 * pública. Con una de estas encima, la guarda de `Main` espera.
 */
export const CON_VISTA_SIN_SESION = new Set(['MatchDetail', 'UnirseClub']);

/** ¿Hay, en el stack raíz, una pantalla con vista sin sesión encima de `Main`? */
export function hayVistaPublicaEncima(estado) {
  const rutas = estado?.routes || [];
  const iMain = rutas.findIndex((r) => r?.name === 'Main');
  return rutas.some((r, i) => i > iMain && CON_VISTA_SIN_SESION.has(r?.name));
}
