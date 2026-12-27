/**
 * Quién puede quitarle la administración a otro integrante.
 *
 * Sólo quien creó el club, mientras siga administrándolo, y nunca sobre sí
 * mismo: así el club no puede quedarse sin administrador. Es la misma regla
 * que hace cumplir la migración 244; contra una base sin ella, el servidor es
 * más permisivo, así que el botón que aparece acá siempre funciona.
 */
export function puedeQuitarAdministracion({ club, yoId, miembro, miembros }) {
  if (!yoId || miembro?.rol !== 'admin' || miembro.user_id === yoId) return false;
  if (club?.created_by !== yoId) return false;
  return (miembros || []).some((m) => m.user_id === yoId && m.rol === 'admin');
}
