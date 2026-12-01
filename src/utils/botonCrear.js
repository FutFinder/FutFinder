/**
 * Lo que ofrece el botón «+» del centro de la barra.
 *
 * Llevaba directo a «Publicar partido abierto» (revisión como jugador,
 * 2026-11-30): reservar una cancha y desafiar a un club, las otras dos cosas
 * que se arman en la app, quedaban escondidas en sus pestañas.
 *
 * Desafiar parte con el club activo como retador sólo si lo administro: sin
 * eso no se puede desafiar en su nombre, y se abre el catálogo normal.
 *
 * @param {{id:string,nombre:string,role:'admin'|'member'}|null} club el club activo
 */
export function opcionesDelBotonCrear(club) {
  const admin = club?.role === 'admin';
  return [
    {
      clave: 'publicar',
      titulo: 'Publicar partido',
      detalle: 'Te falta gente: publica los cupos y se suman',
      destino: { screen: 'CreateMatch', params: {} },
    },
    {
      clave: 'reservar',
      titulo: 'Reservar cancha',
      detalle: 'Horas libres en los recintos cerca de ti',
      destino: { screen: 'Main', params: { screen: 'ReservasTab' } },
    },
    {
      clave: 'desafiar',
      titulo: 'Desafiar a un club',
      detalle: admin ? `Con ${club.nombre}, contra otro club` : 'Busca un rival para tu equipo',
      destino: { screen: 'ExploreClubs', params: admin ? { modoRival: true, retadorClubId: club.id } : {} },
    },
  ];
}
