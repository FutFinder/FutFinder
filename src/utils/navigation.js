/**
 * Helpers de navegación.
 */

/**
 * Vuelve atrás, o cae a la pestaña Partidos si no hay historial.
 *
 * Hace falta desde que los enlaces compartidos (`futfinder.cl/p/<id>`) abren el
 * detalle directamente: en ese caso la pila no tiene una pantalla anterior y un
 * `goBack()` a secas no hace nada (React Navigation avisa «GO_BACK was not
 * handled by any navigator»).
 */
export function goBackOrPartidos(navigation) {
  if (navigation.canGoBack()) {
    navigation.goBack();
    return;
  }
  irAPestana(navigation, 'SearchTab');
}

/**
 * Manda a una pestaña dejando la pila vacía.
 *
 * `navigate('Main', { screen })` cambia la pestaña, pero si hay pantallas
 * apiladas encima —el detalle de un partido, por ejemplo— siguen ahí y el
 * botón parece no hacer nada: la pestaña cambió DEBAJO de lo que se ve. Hay
 * que sacar la pila primero.
 */
export function irAPestana(navigation, pestana, params) {
  const destino = params ? { screen: pestana, params } : { screen: pestana };
  // React Navigation 7: `navigate('Main')` desde una pantalla apilada NO vuelve
  // a la `Main` que está abajo: apila OTRA copia de toda la barra de pestañas
  // (StackRouter sólo reusa la ruta si es la actual). Con eso «atrás» volvía
  // al detalle que se quería dejar. `popTo` saca todo lo de encima y cae en la
  // `Main` existente (auditoría de flujos, 2026-12-20).
  if (typeof navigation.popTo === 'function') {
    navigation.popTo('Main', destino);
    return;
  }
  if (navigation.canGoBack()) {
    const padre = navigation.getParent?.();
    if (typeof navigation.popToTop === 'function') navigation.popToTop();
    else if (padre && typeof padre.popToTop === 'function') padre.popToTop();
    else navigation.goBack();
  }
  navigation.navigate('Main', destino);
}

/** El índice de la última ruta que cumple `cumple`, o -1. */
function ultimaQue(rutas, cumple) {
  for (let i = rutas.length - 1; i >= 0; i -= 1) {
    if (cumple(rutas[i])) return i;
  }
  return -1;
}

/**
 * Cómo volver a la propuesta oficial con la cancha elegida en Reservas
 * (auditoría de flujos, B9). Recibe las rutas del stack raíz y devuelve:
 *
 *   { tipo: 'popTo' }            la propuesta de ese desafío sigue abierta
 *                                debajo: se vuelve a ELLA, con lo que ya se
 *                                había llenado, y se le suma la cancha.
 *   { tipo: 'popToHilo' }        no hay propuesta abierta pero sí el hilo (se
 *                                vino desde la tarjeta del chat): se vuelve al
 *                                hilo con `popTo` —que en web recorta también
 *                                el historial— y se apila la propuesta.
 *   { tipo: 'reset', routes }    sin hilo (o con otro chat encima): se deja la
 *                                pila en … + el hilo + la propuesta. Sin hilo,
 *                                se arma Main + hilo + propuesta.
 *   { tipo: 'navigate' }         no hay ni Main: se apila sin más.
 *
 * Antes la búsqueda de recintos era sólo la pestaña Reservas, y llegar a ella
 * sacaba de encima la propuesta y el chat: el formulario se perdía y había
 * que rearmar la pila al enviar. Ahora la búsqueda también es una pantalla
 * del stack raíz (`BuscarRecinto`) que se abre ENCIMA de la propuesta.
 */
export function planVolverALaPropuesta(rutas, challengeId, params) {
  const lista = Array.isArray(rutas) ? rutas : [];
  const id = challengeId == null ? null : String(challengeId);
  if (!id) return { tipo: 'navigate' };

  // `popTo` cae en la ÚLTIMA propuesta de la pila, sea del desafío que sea:
  // sólo se usa si esa es la de este desafío.
  const iUltima = ultimaQue(lista, (r) => r?.name === 'ClubProposal');
  if (iUltima >= 0 && String(lista[iUltima].params?.challengeId) === id) {
    return { tipo: 'popTo' };
  }

  const propuesta = { name: 'ClubProposal', params };
  const hilo = `challenge:${id}`;
  const iHilo = ultimaQue(lista, (r) => r?.name === 'ChatThread' && r.params?.threadKey === hilo);
  if (iHilo >= 0) {
    // En web, un `reset` no recorta el historial del navegador: las entradas
    // de Horario, Recinto y Búsqueda quedaban debajo de la propuesta y el
    // atrás pasaba por ellas (y por «¿Salir sin guardar?»). Quitar rutas con
    // `popTo` sí hace `history.go(-n)`, así que se vuelve al hilo y se apila
    // la propuesta encima. Sólo si el hilo es el último ChatThread de la
    // pila: `popTo('ChatThread')` cae en el último, sea de quien sea.
    const iUltimoHilo = ultimaQue(lista, (r) => r?.name === 'ChatThread');
    if (iUltimoHilo === iHilo) return { tipo: 'popToHilo', threadKey: hilo, routes: [...lista.slice(0, iHilo + 1), propuesta] };
    return { tipo: 'reset', routes: [...lista.slice(0, iHilo + 1), propuesta] };
  }

  const iMain = lista.findIndex((r) => r?.name === 'Main');
  if (iMain >= 0) {
    return {
      tipo: 'reset',
      routes: [...lista.slice(0, iMain + 1), { name: 'ChatThread', params: { threadKey: hilo } }, propuesta],
    };
  }
  return { tipo: 'navigate' };
}

/** Lleva la cancha elegida a la propuesta según `planVolverALaPropuesta`. */
export function irALaPropuesta(navigation, challengeId, params) {
  const plan = planVolverALaPropuesta(navigation.getState?.()?.routes, challengeId, params);
  if (plan.tipo === 'popTo' && typeof navigation.popTo === 'function') {
    // `merge`: la propuesta conserva `modo` y lo demás; sólo cambia la cancha.
    navigation.popTo('ClubProposal', params, { merge: true });
    return;
  }
  if (plan.tipo === 'popToHilo' && typeof navigation.popTo === 'function') {
    navigation.popTo('ChatThread', { threadKey: plan.threadKey }, { merge: true });
    navigation.navigate('ClubProposal', params);
    return;
  }
  if (plan.tipo === 'reset' || plan.tipo === 'popToHilo') {
    // Es lo que arma `CommonActions.reset`, sin importar React Navigation acá
    // (este archivo se prueba con node --test).
    navigation.dispatch({ type: 'RESET', payload: { index: plan.routes.length - 1, routes: plan.routes } });
    return;
  }
  navigation.navigate('ClubProposal', params);
}
