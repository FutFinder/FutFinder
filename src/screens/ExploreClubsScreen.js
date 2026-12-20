import React from 'react';

import ClubExplorer from '../components/club/ClubExplorer';

/**
 * Exploración de clubes: buscador + filtros + listado de TODOS los clubes de
 * FutFinder (handoff `Clubes.dc.html`). Se empuja sobre el stack desde el
 * botón «volver al explorador» de un integrante en su propio club, o desde
 * «Buscar rivales» en ClubDetailScreen. Tocar un club abre su
 * ClubDetailScreen (modo visitante o miembro según corresponda).
 *
 * Toda la UI vive en `ClubExplorer`, compartida con el estado sin-club de
 * `ClubsScreen` para no duplicar pantallas.
 *
 * Con `modoRival` la pantalla deja de ser el catálogo completo y lista sólo
 * los clubes que el club de `retadorClubId` puede desafiar: los clubes
 * propios del usuario no aparecen.
 */
export default function ExploreClubsScreen({ navigation, route }) {
  // Recargada la página, llega escrito en la URL: «true».
  const modoRival = route?.params?.modoRival === true || route?.params?.modoRival === 'true';
  const retadorClubId = route?.params?.retadorClubId || null;
  // Desde la agenda del club: el día elegido (AAAA-MM-DD) sigue hasta el desafío.
  const fechaPropuesta = route?.params?.fechaPropuesta || null;

  return (
    <ClubExplorer
      navigation={navigation}
      showBackButton
      onBack={() => navigation.goBack()}
      extraBottomClearance={0}
      modoRival={modoRival}
      retadorClubId={retadorClubId}
      fechaPropuesta={fechaPropuesta}
    />
  );
}
