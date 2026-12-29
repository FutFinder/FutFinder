/**
 * Lo que dice la tarjeta de un partido en Inicio.
 *
 * ESTAR DENTRO MANDA SOBRE QUE ESTÉ LLENO: a quien ya estaba inscrito en un
 * partido completo la tarjeta le decía «COMPLETO · Lista de espera», como si
 * se hubiera quedado sin cupo.
 */
export function textosDeTarjeta({ lleno, inscrito, manual } = {}) {
  if (inscrito) return { estado: 'INSCRITO', boton: 'Inscrito ✓' };
  if (lleno) return { estado: 'COMPLETO', boton: 'Lista de espera' };
  return { estado: 'ABIERTO', boton: manual ? 'Solicitar cupo' : 'Unirme al partido' };
}
