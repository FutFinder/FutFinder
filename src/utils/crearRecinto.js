/**
 * Crear un recinto, y en qué estado está para salir a la app.
 *
 * DOS PUERTAS DISTINTAS Y SE CONFUNDEN FÁCIL. Para CREAR un recinto hace
 * falta una autorización que da FutFinder de a una (migración 82). Para
 * PUBLICARLO hace falta, además, que FutFinder lo revise. Son dos permisos
 * separados: tener el primero no acerca al segundo.
 *
 * La validación de acá es la MISMA que hace el servidor, y está duplicada a
 * propósito: sin ella la persona llena el formulario, toca guardar y recién
 * ahí se entera de que faltaba el punto en el mapa. El servidor sigue siendo
 * el que manda — esto solo evita el viaje.
 */

/** Chile continental, insular y austral. */
const LAT_MIN = -56;
const LAT_MAX = -17;
const LNG_MIN = -110;
const LNG_MAX = -66;

/**
 * Qué le falta al formulario, en el orden en que conviene decirlo.
 *
 * Devuelve la lista de problemas, vacía si está listo. Una lista y no un
 * booleano porque la pantalla tiene que poder señalar el campo.
 */
export function problemasDelRecinto({ nombre, comuna, latitud, longitud } = {}) {
  const problemas = [];
  if (!String(nombre || '').trim()) problemas.push({ campo: 'nombre', texto: 'Ponle un nombre al recinto.' });
  if (!String(comuna || '').trim()) {
    problemas.push({ campo: 'direccion', texto: 'Elige la dirección del buscador: de ahí sale la comuna.' });
  } else if (!coordenadasDeChile(latitud, longitud)) {
    // Si hay comuna pero no punto, la dirección se escribió a mano o se
    // editó después de elegirla, y las coordenadas dejaron de valer.
    problemas.push({
      campo: 'direccion',
      texto: 'Elige la dirección del buscador para fijar el punto en el mapa.',
    });
  }
  return problemas;
}

export function recintoListo(borrador) {
  return problemasDelRecinto(borrador).length === 0;
}

/** El mismo rango que comprueba el servidor antes de aceptar el recinto. */
export function coordenadasDeChile(lat, lng) {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return a >= LAT_MIN && a <= LAT_MAX && b >= LNG_MIN && b <= LNG_MAX;
}

/**
 * En qué punto del camino a publicar está el recinto.
 *
 * Cinco estados y no un par de booleanos sueltos, porque la pantalla tiene
 * que decir una cosa distinta en cada uno y con banderas sueltas se terminan
 * mostrando dos mensajes contradictorios a la vez.
 */
export function estadoDePublicacion(recinto, canchas = []) {
  if (!recinto) return 'sin_canchas';
  if (recinto.publicado) return 'publicado';

  const listaParaAtender = (canchas || []).some((k) => k.activa && k.tiene_horario);
  if (!listaParaAtender) return canchas.length === 0 ? 'sin_canchas' : 'sin_horario';

  if (recinto.aprobado_futfinder) return 'listo_para_publicar';
  return recinto.revision_pedida_at ? 'en_revision' : 'listo_para_revision';
}

/**
 * En un recinto publicado, por qué no hay ninguna hora que reservar:
 * `'inactivas'`, `'sin_horario'` o `null` si hay de dónde reservar.
 */
export function avisoDePublicado(recinto, canchas = []) {
  if (!recinto?.publicado || !canchas?.length) return null;
  const activas = canchas.filter((k) => k.activa);
  if (activas.length === 0) return 'inactivas';
  return activas.some((k) => k.tiene_horario) ? null : 'sin_horario';
}

const TEXTOS = {
  sin_canchas: {
    titulo: 'Todavía no apareces en la app',
    cuerpo: 'Carga tu primera cancha con su horario de atención. Después FutFinder revisa el recinto '
      + 'y, cuando lo apruebe, lo publicas tú.',
  },
  sin_horario: {
    titulo: 'Todavía no apareces en la app',
    cuerpo: 'Necesitas al menos una cancha activa con horario de atención cargado.',
  },
  listo_para_revision: {
    titulo: 'Listo para que lo revisemos',
    cuerpo: 'Ya tienes una cancha activa con horario. Mándanos el recinto a revisión: miramos los '
      + 'datos y te avisamos. Publicar pasa por nosotros.',
  },
  en_revision: {
    titulo: 'Lo estamos revisando',
    cuerpo: 'Recibimos tu recinto y lo estamos mirando. Te avisamos apenas quede aprobado; mientras '
      + 'tanto puedes seguir cargando canchas, horarios y precios.',
  },
  listo_para_publicar: {
    titulo: 'Aprobado, y todavía sin publicar',
    cuerpo: 'FutFinder ya revisó tu recinto. Cuando publiques vas a aparecer en el buscador y '
      + 'cualquiera podrá reservar tus horas disponibles.',
  },
  publicado: {
    titulo: 'Estás recibiendo reservas',
    cuerpo: 'Apareces en el buscador y cualquiera puede reservar tus canchas disponibles.',
  },
};

export function textoDeEstado(estado) {
  return TEXTOS[estado] || TEXTOS.sin_canchas;
}

/**
 * Los pasos para llegar a estar publicado, con lo que ya está hecho.
 *
 * Es lo que se le muestra a alguien que acaba de crear su recinto y ve un
 * panel lleno de secciones sin saber por dónde empezar. Una lista con ticks
 * responde la pregunta de verdad —qué me falta— que un texto corrido no
 * responde.
 *
 * LA FICHA NO ES UN REQUISITO DEL SERVIDOR: `admin_publicar_complejo` solo
 * exige una cancha activa con horario, y la aprobación. Va en la lista igual
 * porque publicar pasa por la revisión de FutFinder, y un recinto sin foto ni
 * descripción no se aprueba. Decirlo antes es más honesto que rechazarlo
 * después.
 */
/**
 * `pago` es `admin_estado_pago` (279): el paso de la cuenta sólo aparece cuando
 * es obligatorio, y lo sabe sólo el dueño.
 */
export function pasosParaPublicar(recinto, canchas = [], pago = null) {
  const lista = canchas || [];
  const conHorario = lista.some((k) => k.activa && k.tiene_horario);
  const estado = estadoDePublicacion(recinto, lista);

  return [
    { clave: 'crear', texto: 'Crear el recinto', hecho: !!recinto },
    { clave: 'canchas', texto: 'Cargar al menos una cancha', hecho: lista.length > 0 },
    { clave: 'horario', texto: 'Ponerle su horario de atención', hecho: conHorario },
    {
      clave: 'ficha',
      texto: 'Completar la ficha: foto y descripción',
      hecho: !!recinto?.foto_url && !!recinto?.descripcion,
    },
    {
      clave: 'revision',
      texto: 'Mandarlo a revisión de FutFinder',
      hecho: !!recinto?.revision_pedida_at || !!recinto?.aprobado_futfinder,
    },
    ...(pago?.obligatorio ? [{
      clave: 'pago',
      texto: 'Confirmar tu cuenta y aceptar el acuerdo de pagos',
      hecho: pago.estado === 'listo',
    }] : []),
    { clave: 'publicar', texto: 'Publicar y empezar a recibir reservas', hecho: estado === 'publicado' },
  ];
}

/**
 * Si conviene abrir el aviso de bienvenida del panel.
 *
 * Solo mientras el recinto está en preparación: una vez que tiene cancha con
 * horario, la tarjeta del propio panel ya dice qué sigue y el aviso pasaría a
 * ser un obstáculo entre la persona y su trabajo.
 */
export function debeMostrarBienvenida(estado, yaVista) {
  if (yaVista) return false;
  return estado === 'sin_canchas' || estado === 'sin_horario';
}
