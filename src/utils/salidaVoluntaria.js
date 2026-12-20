/**
 * ¿La sesión se está cerrando porque la persona lo pidió?
 *
 * Cuando alguien toca «Cerrar sesión» (o borra su cuenta) parado en una
 * pantalla privada, la guarda de esa pantalla ve `isAuthenticated` en false y
 * hace lo que hace con una sesión vencida: anota la pantalla como «destino
 * pendiente» y manda a Login. Eso tenía dos efectos malos (auditoría de
 * flujos, 2026-12-20):
 *   · un parpadeo de Login antes de que la pantalla de Ajustes mande a Welcome;
 *   · el destino quedaba anotado, y el SIGUIENTE inicio de sesión en ese
 *     equipo —quizá de otra persona— aterrizaba en Ajustes en vez de Inicio.
 *
 * Una salida voluntaria no deja destino pendiente y va a Welcome. Una sesión
 * que vence sola sigue igual que antes: a Login y, al volver, donde estaba.
 *
 * Variable de módulo y no de contexto a propósito: la marca la pone
 * `services/auth.signOut`, que no tiene acceso al árbol de React, y la lee la
 * guarda en el mismo render en que la sesión desaparece.
 */
let voluntaria = false;

export function marcarSalidaVoluntaria() {
  voluntaria = true;
}

export function esSalidaVoluntaria() {
  return voluntaria;
}

export function olvidarSalidaVoluntaria() {
  voluntaria = false;
}
