/**
 * Quién puede quitarle la administración a otro integrante.
 *
 * Quien creó el club, mientras siga administrándolo; si ya no, el admin más
 * antiguo (migración 282). Nunca sobre sí mismo: así el club no puede quedarse
 * sin administrador.
 */
export function puedeQuitarAdministracion({ club, yoId, miembro, miembros }) {
  if (!yoId || miembro?.rol !== 'admin' || miembro.user_id === yoId) return false;
  const admins = (miembros || []).filter((m) => m.rol === 'admin');
  const creador = admins.find((m) => m.user_id === club?.created_by);
  if (creador) return creador.user_id === yoId;
  // Mismo desempate que `_puede_quitar_admins`: antigüedad y, si no, el id.
  const [masAntiguo] = [...admins].sort((a, b) =>
    (new Date(a.joined_at).getTime() || 0) - (new Date(b.joined_at).getTime() || 0)
    || String(a.member_id ?? '').localeCompare(String(b.member_id ?? '')));
  return masAntiguo?.user_id === yoId;
}
