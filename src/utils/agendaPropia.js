/**
 * ¿El horario que quiero publicar (o al que quiero mover mi partido) se encima
 * con otro donde ya estoy? (auditoría 61). La misma cuenta que hace el servidor
 * (migración 243), para avisarlo también contra una base que no la tiene.
 */

/** Los mismos de `estados_que_ocupan_horario()`. */
export const ESTADOS_QUE_OCUPAN_HORARIO = ['abierto', 'lleno', 'en_curso'];

const fin = (inicio, min) => inicio + (min ?? 90) * 60 * 1000;

/** El primer partido de `partidos` que se encima, o `null`. */
export function choqueDeAgendaPropia(partidos, { hora, duracionMin }, { excluirId, excluirToken } = {}) {
  const inicio = new Date(hora).getTime();
  const termino = fin(inicio, duracionMin);
  return (
    (partidos || []).find((p) => {
      if (excluirId && p.id === excluirId) return false;
      // Reintento de «Publicar»: el que ya se creó no choca consigo mismo.
      if (excluirToken && p.client_token === excluirToken) return false;
      if (!ESTADOS_QUE_OCUPAN_HORARIO.includes(p.estado)) return false;
      const otro = new Date(p.hora).getTime();
      return inicio < fin(otro, p.duracion_min) && otro < termino;
    }) || null
  );
}

export function mensajeDeChoquePropio(partido) {
  const cual = partido?.titulo ? ` («${partido.titulo}»)` : '';
  return `Ya tienes otro partido a esa hora${cual}. Elige otro horario, o cancela o sal de ese partido primero.`;
}
