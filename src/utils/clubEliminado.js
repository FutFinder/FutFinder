/**
 * Un club cerrado que conserva historia no se borra: queda como «Club
 * eliminado» (migración 282), sin datos ni integrantes. Se reconoce por el
 * slug, que lleva su propio id: el nombre lo puede usar cualquiera y la
 * columna `eliminado_at` no existe en una base sin la migración.
 */
export function esClubEliminado(club) {
  return !!club?.id && club.slug === `eliminado-${club.id}`;
}

export function sinClubesEliminados(clubes) {
  return (clubes || []).filter((c) => !esClubEliminado(c));
}
