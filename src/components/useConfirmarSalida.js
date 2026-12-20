import { useEffect, useRef } from 'react';

/**
 * «¿Salir sin guardar?» para cualquier formulario.
 *
 * POR QUÉ EXISTE (auditoría de flujos, 2026-12-20). Sólo dos pantallas de la
 * app preguntaban antes de dejar atrás lo escrito (Permisos y Alineación). En
 * todas las demás —publicar y editar partido, crear y editar club, editar
 * perfil, la solicitud de recinto, el registro— el botón atrás del teléfono,
 * el gesto de iOS o el atrás del navegador cerraban el formulario y se perdía
 * todo, sin aviso. Esto es el mismo patrón de Permisos (`beforeRemove`) en un
 * solo lugar.
 *
 * `beforeRemove` cubre de una vez la flecha de la pantalla (si hace
 * `goBack`), el gesto del sistema, el botón físico de Android y el atrás del
 * navegador web.
 *
 * Uso:
 *   const { confirmar, dialogo } = useConfirmacion();
 *   const { salirSinPreguntar } = useConfirmarSalida({
 *     navigation, sucio: hayCambios, confirmar,
 *     titulo: '¿Descartar el borrador?',
 *   });
 *   // y al guardar con éxito, antes de navegar: salirSinPreguntar();
 *
 * Opciones:
 *   · `sucio`: si es falso, se sale sin preguntar.
 *   · `alIntentarSalir(e)`: opcional; si devuelve `true`, la salida ya se
 *     resolvió de otro modo (p. ej. retroceder un paso del formulario) y no
 *     se pregunta nada.
 *   · `guardar`: opcional; agrega «Guardar y salir» (sólo sale si devuelve
 *     algo verdadero).
 *   · `alDescartar`: opcional; corre antes de salir sin guardar (limpieza).
 */
export default function useConfirmarSalida({
  navigation,
  sucio,
  confirmar,
  titulo = '¿Salir sin guardar?',
  mensaje = 'Si sales ahora, se pierde lo que escribiste.',
  textoSalir = 'Salir sin guardar',
  textoSeguir = 'Seguir editando',
  guardar,
  alIntentarSalir,
  alDescartar,
}) {
  const sucioRef = useRef(sucio);
  sucioRef.current = sucio;
  const guardarRef = useRef(guardar);
  guardarRef.current = guardar;
  const intentarRef = useRef(alIntentarSalir);
  intentarRef.current = alIntentarSalir;
  const descartarRef = useRef(alDescartar);
  descartarRef.current = alDescartar;
  const textosRef = useRef({ titulo, mensaje, textoSalir, textoSeguir });
  textosRef.current = { titulo, mensaje, textoSalir, textoSeguir };
  // Una vez que se decidió salir (o se guardó), ya no se pregunta más.
  const saliendoRef = useRef(false);

  useEffect(() => {
    if (!navigation?.addListener) return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (saliendoRef.current) return;
      if (intentarRef.current && intentarRef.current(e) === true) {
        e.preventDefault();
        return;
      }
      if (!sucioRef.current) return;
      e.preventDefault();
      const salir = async () => {
        saliendoRef.current = true;
        try {
          if (descartarRef.current) await descartarRef.current();
        } finally {
          navigation.dispatch(e.data.action);
        }
      };
      const t = textosRef.current;
      confirmar(t.titulo, t.mensaje, salir, {
        confirmar: t.textoSalir,
        cancelar: t.textoSeguir,
        ...(guardarRef.current
          ? {
            alternativa: {
              label: 'Guardar y salir',
              onPress: async () => {
                if (await guardarRef.current()) {
                  saliendoRef.current = true;
                  navigation.dispatch(e.data.action);
                }
              },
            },
          }
          : {}),
      });
    });
  }, [navigation, confirmar]);

  return {
    /** Llamar justo antes de navegar tras guardar o enviar con éxito. */
    salirSinPreguntar: () => { saliendoRef.current = true; },
    /** Si la salida se canceló de otro modo, volver a vigilar. */
    volverAVigilar: () => { saliendoRef.current = false; },
  };
}
