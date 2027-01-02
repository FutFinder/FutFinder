import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';

import { paleta as C, fuentes as F } from '../../theme/colors';
import { Button, NoticeCard, Sheet } from '../reservas/ui';
import { FieldLabel, TextField } from '../reservas/recintoUi';
import { anularReserva, liberarReserva, retenerReserva } from '../../services/pagosRecinto';
import { fechaBreve, pesos } from '../../utils/liquidaciones';

/**
 * Lo que tesorería puede hacer con UNA reserva jugada. Anular pide un segundo
 * toque acá mismo: un diálogo encima de esta hoja no se abre en iOS.
 */
export default function HojaDeReserva({ reserva, retenida, pagada, transfiriendo, onCerrar, onHecho }) {
  const [motivo, setMotivo] = useState('');
  const [anulando, setAnulando] = useState(false);
  const [enviando, setEnviando] = useState(null);
  const [error, setError] = useState(null);
  const ocupado = useRef(false);
  const ultima = useRef(reserva);
  if (reserva) ultima.current = reserva;
  const r = ultima.current;

  useEffect(() => {
    setMotivo('');
    setAnulando(false);
    setError(null);
  }, [reserva?.reserva_id]);

  const hacer = async (cual, accion, exito) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(cual);
    setError(null);
    const { data, error: e } = await accion();
    ocupado.current = false;
    setEnviando(null);
    if (e) { setError(e.message); return; }
    onHecho(typeof exito === 'function' ? exito(data) : exito);
  };

  const sinMotivo = motivo.trim().length < 10;
  return (
    <Sheet visible={!!reserva} onClose={enviando ? () => {} : onCerrar} title={r ? `${fechaBreve(r.fecha)} · ${r.hora}` : 'Reserva'}>
      {r ? (
        <View style={{ gap: 12 }}>
          <Text style={styles.texto}>{`${r.cancha} · el recinto recibe ${pesos(r.monto)}`}</Text>
          {retenida ? <NoticeCard>{`Retenida: ${r.motivo}`}</NoticeCard> : null}
          {retenida && !anulando ? (
            <Button label="Liberar el pago" loading={enviando === 'liberar'} disabled={!!enviando}
              onPress={() => hacer('liberar', () => liberarReserva(r.reserva_id), 'Liberada. Entra en el próximo pago.')} />
          ) : null}
          {!retenida || anulando ? (
            <View>
              <FieldLabel>{anulando || pagada ? 'Motivo, mínimo 10 letras (lo leen los jugadores y el recinto)' : 'Motivo, mínimo 10 letras (lo lee el recinto)'}</FieldLabel>
              <TextField value={motivo} onChangeText={setMotivo} multiline maxLength={300} contador
                placeholder="Ej.: la cancha estaba cerrada" accessibilityLabel="Motivo" />
            </View>
          ) : null}
          {error ? <NoticeCard tone="warning">{error}</NoticeCard> : null}
          {!retenida && !pagada && !anulando ? (
            <Button label="Retener el pago" disabled={sinMotivo || !!enviando} loading={enviando === 'retener'}
              onPress={() => hacer('retener', () => retenerReserva(r.reserva_id, motivo), 'Retenida. Sale de este pago hasta que la liberes.')} />
          ) : null}
          {anulando ? (
            <>
              <NoticeCard tone="warning">
                {`Se devuelve a los jugadores todo lo que pagaron, con el cargo por servicio. ${pagada
                  ? `Como ${transfiriendo ? 'este pago ya se está transfiriendo' : 'ya se transfirió'}, ${pesos(r.monto)} se descuentan del próximo pago al recinto.`
                  : 'El recinto no recibe nada por esta reserva.'} No se puede deshacer.`}
              </NoticeCard>
              <Button label="Sí, anular y devolver" variant="destructive" disabled={sinMotivo || !!enviando} loading={enviando === 'anular'}
                onPress={() => hacer('anular', () => anularReserva(r.reserva_id, motivo),
                  (d) => [d?.se_descuenta ? 'Anulada. Se descuenta del próximo pago.' : 'Anulada.',
                    d?.sin_destinatario > 0 ? `${pesos(d.sin_destinatario)} no se devolvieron: quien los pagó borró su cuenta. Revísalo con tu contador.`
                      : 'Los jugadores ya tienen su devolución.'].join(' '))} />
            </>
          ) : (
            <Button label="Anular y devolver a los jugadores" variant="secondary" disabled={!!enviando} onPress={() => setAnulando(true)} />
          )}
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  texto: { fontFamily: F.medium, fontSize: 13.5, lineHeight: 20, color: C.textSecondary },
});
