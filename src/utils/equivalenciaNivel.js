/**
 * Los partidos se publican con cinco niveles y el perfil se declara con cuatro
 * (A–D). Son columnas distintas con datos ya guardados, así que no se cambian
 * los valores: se muestra la equivalencia en los dos lados (auditoría 182).
 */
const PERFIL_POR_PARTIDO = {
  recreativo: ['D'],
  amateur: ['D', 'C'],
  intermedio: ['C', 'B'],
  competitivo: ['B', 'A'],
  elite: ['A'],
};

const NOMBRE = {
  recreativo: 'Recreativo',
  amateur: 'Amateur',
  intermedio: 'Intermedio',
  competitivo: 'Competitivo',
  elite: 'Élite',
};

/** 'amateur' → «Nivel D o C» (como sale en el perfil). '' si no se conoce. */
export function equivalenciaEnPerfil(nivelDePartido) {
  const letras = PERFIL_POR_PARTIDO[nivelDePartido];
  return letras ? `Nivel ${letras.join(' o ')}` : '';
}

/** 'D' → «Recreativo o Amateur» (como sale en los partidos). */
export function equivalenciaEnPartidos(nivelDePerfil) {
  return Object.keys(PERFIL_POR_PARTIDO)
    .filter((n) => PERFIL_POR_PARTIDO[n].includes(nivelDePerfil))
    .map((n) => NOMBRE[n])
    .join(' o ');
}
