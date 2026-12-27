/**
 * Los accesos rápidos de fecha y hora de «Publicar partido».
 * Puro, para poder probarlo con el reloj fijo.
 */

const inicioDelDia = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const enDias = (d, n) => {
  const x = inicioDelDia(d);
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * «Hoy», «Mañana» y un día del fin de semana que no repita ninguno de los dos:
 * el viernes «Sábado» era «Mañana», así que se ofrece «Domingo» (auditoría
 * 188). El sábado no hay un tercero que ofrecer.
 */
export function fechasRapidas(ahora = new Date()) {
  const lista = [
    { label: 'Hoy', fecha: enDias(ahora, 0) },
    { label: 'Mañana', fecha: enDias(ahora, 1) },
  ];
  for (const [label, dia] of [['Sábado', 6], ['Domingo', 0]]) {
    const faltan = (dia - ahora.getDay() + 7) % 7;
    // Sólo el fin de semana más próximo.
    if (faltan >= 2) {
      if (label === 'Domingo' && ahora.getDay() !== 5) break;
      lista.push({ label, fecha: enDias(ahora, faltan) });
      break;
    }
  }
  return lista;
}

export const HORAS_HABITUALES = ['19:00', '20:00', '21:00'];

/**
 * Las horas rápidas del día elegido. Si las habituales ya pasaron (hoy de
 * noche), las próximas tres medias horas que quedan, hasta las 23:30; antes
 * quedaban las tres apagadas y ninguna otra (auditoría 189).
 */
export function horasRapidas(fecha, ahora = new Date()) {
  const esHoy = !!fecha && inicioDelDia(new Date(fecha)).getTime() === inicioDelDia(ahora).getTime();
  if (!esHoy) return HORAS_HABITUALES;
  const minutos = ahora.getHours() * 60 + ahora.getMinutes();
  const aMinutos = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  const libres = HORAS_HABITUALES.filter((h) => aMinutos(h) > minutos);
  if (libres.length) return libres;
  const out = [];
  for (let m = (Math.floor(minutos / 30) + 1) * 30; m <= 23 * 60 + 30 && out.length < 3; m += 30) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  return out;
}
