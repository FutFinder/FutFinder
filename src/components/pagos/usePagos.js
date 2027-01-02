import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';

/**
 * Leer un dato de pagos al enfocar y al tirar hacia abajo. Si una recarga
 * falla se conserva lo último leído y se avisa encima. Una respuesta vieja que
 * llega tarde no pisa a la nueva.
 */
export default function usePagos(leer) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [dosPasos, setDosPasos] = useState(false);
  const [refrescando, setRefrescando] = useState(false);
  const turno = useRef(0);

  const cargar = useCallback(async () => {
    turno.current += 1;
    const mio = turno.current;
    const { data, error: e } = await leer();
    if (mio !== turno.current) return;
    setRefrescando(false);
    setDosPasos(!!e?.pideDosPasos);
    setError(!e || e.pideDosPasos ? null : e.message === 'NO_TESORERIA' ? 'Esta sección es sólo para quien paga a los recintos.' : e.message);
    if (data) setInfo(data);
  }, [leer]);
  useFocusEffect(useCallback(() => { cargar(); return () => { turno.current += 1; }; }, [cargar]));

  const recargar = useCallback(() => { setRefrescando(true); return cargar(); }, [cargar]);
  return { info: dosPasos ? null : info, setInfo, error, dosPasos, refrescando, cargar, recargar, cargando: !info && !error && !dosPasos };
}
