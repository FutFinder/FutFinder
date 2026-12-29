import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, Check } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import Banner from '../components/Banner';
import { Card, Button, IconButton, SectionLabel } from '../components/reservas/ui';
import { supabase } from '../services/supabase';
import { getMatchById, withClubs } from '../services/matches';
import { getMisClubesConPermiso } from '../services/clubPermissions';
import { getNominaPartido } from '../services/clubRoster';
import { clubesDelPartido, iniciales } from '../services/clubMatchRules';
import { refreshChallenge } from '../services/clubChallenges';
import { proponerResultado, confirmarResultado, getResultadoActivo } from '../services/clubResults';
import { accionesDeResultado, nominaPorClub } from '../utils/resultadoRpc';
import { leerUsuarioLocal } from '../services/sesionLocal';
import useConfirmacion from '../components/useConfirmacion';
import useConfirmarSalida from '../components/useConfirmarSalida';
import { formularioCambiado } from '../utils/salidaDePantalla';
import { noSePudoCargar } from '../utils/errorDeCarga';

/**
 * Proponer o confirmar el resultado de un partido entre clubes (migración 48).
 *
 * params: { challengeId, matchId }
 *
 * LA PANTALLA NO AUTORIZA NADA. Qué se puede hacer sale de
 * `accionesDeResultado`, puro y probado, pero quien decide es
 * `proponer_resultado()`/`confirmar_resultado()` con la membresía y el
 * estado del desafío en el servidor. Si el servidor dice que no, se muestra
 * su mensaje tal cual.
 *
 * UN RESULTADO EN DISPUTA ES UN CALLEJÓN SIN SALIDA PARA EL CLUB (48b): ni el
 * proponente ni el contrario pueden proponer uno nuevo por su cuenta — sólo
 * la moderación reabre una disputa. Acá se dice sin ofrecer ningún botón.
 *
 * LA ASISTENCIA SE MARCA JUNTO CON LA PROPUESTA. Cada inscrito parte
 * marcado como que asistió — es el caso más común — y el administrador
 * destilda a quien no llegó. `proponer_resultado()` traduce eso a
 * `confirmado_gps` / `no_asistio` sobre `attendees`, y sólo la primera
 * propuesta la toca: no hay una segunda oportunidad de corregirla desde
 * acá, porque en disputa ya no se puede volver a proponer.
 */
export default function ClubResultScreen({ navigation, route }) {
  const { challengeId, matchId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [falloCarga, setFalloCarga] = useState(false);
  const [match, setMatch] = useState(null);
  const [challenge, setChallenge] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [nomina, setNomina] = useState([]);
  const [misClubIdsAdmin, setMisClubIdsAdmin] = useState([]);
  const [me, setMe] = useState(null);
  const [banner, setBanner] = useState(null);
  const [enviando, setEnviando] = useState(false);

  const [golLocal, setGolLocal] = useState('');
  const [golVisitante, setGolVisitante] = useState('');
  const [asistieron, setAsistieron] = useState({});
  const asistenciaInicializada = useRef(false);

  const vivo = useRef(true);
  // Un toque doble no puede mandar dos veces la misma respuesta.
  const enviandoRef = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();

  const cargar = useCallback(async () => {
    // Desde el chat llega el partido. Abierta con sólo el desafío (un enlace
    // escrito a mano, `desafio/<id>/resultado`), el partido sale de él.
    const previo = matchId ? null : await refreshChallenge(challengeId);
    const idPartido = matchId || previo.data?.match_id;
    const [{ data: m, error: errPartido }, { data: ch, error: errDesafio }, { data: res }, { data: filas }, { data: clubesConResults }, { data: sesion }] =
      await Promise.all([
        idPartido ? getMatchById(idPartido) : { data: null, error: null },
        refreshChallenge(challengeId),
        getResultadoActivo(challengeId),
        getNominaPartido(idPartido),
        // Admin del club, o capitán/jugador con `results` concedido
        // (migración 119): cualquiera de las dos alcanza para proponer o
        // confirmar el marcador. `accionesDeResultado` es puro y no sabe de
        // permisos — sólo mira si el club está en esta lista.
        getMisClubesConPermiso('results'),
        leerUsuarioLocal(),
      ]);
    const [mConClubes] = await withClubs(m ? [m] : []);
    if (!vivo.current) return;
    setFalloCarga(noSePudoCargar(previo?.error, errPartido, errDesafio));
    setMatch(mConClubes || m || null);
    setChallenge(ch || null);
    setResultado(res || null);
    setNomina(filas || []);
    setMisClubIdsAdmin(clubesConResults || []);
    setMe(sesion?.user?.id || null);
    setLoading(false);
  }, [matchId, challengeId]);

  useEffect(() => {
    vivo.current = true;
    cargar();
    return () => {
      vivo.current = false;
    };
  }, [cargar]);

  const acciones = useMemo(
    () =>
      accionesDeResultado({
        challenge,
        clubesAdmin: misClubIdsAdmin,
        resultadoActivo: resultado,
        miUserId: me,
      }),
    [challenge, misClubIdsAdmin, resultado, me]
  );

  // Sólo los que de verdad están dentro del partido: `pendiente` no consumió
  // cupo y no fue nadie a ninguna parte, y `cancelado` se retiró antes.
  const inscritos = useMemo(
    () =>
      (nomina || []).filter(
        (a) => a.estado === 'inscrito' || a.estado === 'confirmado_gps' || a.estado === 'no_asistio'
      ),
    [nomina]
  );

  // Todos parten marcados como que asistieron — es el caso más común —, y
  // sólo una vez: si el administrador destilda a alguien y la nómina se
  // vuelve a pedir por el sondeo, no se le vuelve a tildar solo.
  useEffect(() => {
    if (asistenciaInicializada.current || inscritos.length === 0) return;
    const inicial = {};
    for (const a of inscritos) inicial[a.id_jugador] = a.estado !== 'no_asistio';
    asistenciaDeFabrica.current = inicial;
    setAsistieron(inicial);
    asistenciaInicializada.current = true;
  }, [inscritos]);

  const toggleAsistio = useCallback((idJugador) => {
    setAsistieron((prev) => ({ ...prev, [idJugador]: !prev[idJugador] }));
  }, []);

  // Marcador o asistencia sin enviar: se pregunta antes de salir.
  const asistenciaDeFabrica = useRef({});
  const { salirSinPreguntar } = useConfirmarSalida({
    navigation,
    sucio: formularioCambiado(
      { golLocal, golVisitante, asistieron },
      { golLocal: '', golVisitante: '', asistieron: asistenciaDeFabrica.current }
    ),
    confirmar,
  });

  const volverConAviso = useCallback(() => {
    salirSinPreguntar();
    if (!challengeId) {
      navigation.goBack();
      return;
    }
    navigation.navigate({
      name: 'ChatThread',
      params: {
        threadKey: `challenge:${challengeId}`,
        resultadoRegistrado: Date.now(),
      },
      merge: true,
      // Sin `pop`, React Navigation 7 apila otro chat en vez de volver.
      pop: true,
    });
  }, [navigation, challengeId, salirSinPreguntar]);

  const clubes = useMemo(() => clubesDelPartido(match), [match]);

  const enviarPropuesta = useCallback(async (gl, gv, asistencia) => {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    const { data, error } = await proponerResultado(challengeId, gl, gv, asistencia);
    enviandoRef.current = false;
    setEnviando(false);
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo proponer el resultado', message: error.message });
      return;
    }
    if (data?.already) {
      volverConAviso();
      return;
    }
    volverConAviso();
  }, [challengeId, volverConAviso]);

  const handleProponer = useCallback(() => {
    const gl = Number(golLocal);
    const gv = Number(golVisitante);
    if (golLocal.trim() === '' || golVisitante.trim() === '' || Number.isNaN(gl) || Number.isNaN(gv)) {
      setBanner({
        type: 'error',
        title: 'Falta el marcador',
        message: 'Ingresa el marcador de los dos equipos.',
      });
      return;
    }
    const asistencia = inscritos.map((a) => a.id_jugador).filter((id) => asistieron[id]);

    // La primera propuesta es la única que fija marcador y asistencia: si el
    // otro club la rechaza, queda en disputa y no se puede volver a proponer.
    // Por eso se muestra el resumen antes de enviarla.
    confirmar(
      '¿Enviar este resultado?',
      `${clubes.local.nombre} ${gl} - ${gv} ${clubes.visitante.nombre}, ${asistencia.length} ${asistencia.length === 1 ? 'asistente' : 'asistentes'}. Después no se puede corregir.`,
      () => enviarPropuesta(gl, gv, asistencia),
      { confirmar: 'Enviar', cancelar: 'Revisar', tono: 'positivo' }
    );
  }, [golLocal, golVisitante, inscritos, asistieron, confirmar, clubes, enviarPropuesta]);

  const responder = useCallback(
    async (aceptar) => {
      if (!resultado?.id || enviandoRef.current) return;
      enviandoRef.current = true;
      setEnviando(true);
      const { error } = await confirmarResultado(resultado.id, aceptar);
      enviandoRef.current = false;
      setEnviando(false);
      if (error) {
        setBanner({ type: 'error', title: 'No se pudo responder', message: error.message });
        return;
      }
      volverConAviso();
    },
    [resultado, volverConAviso]
  );

  const handleConfirmar = useCallback(
    (aceptar) => {
      if (aceptar) {
        responder(true);
        return;
      }
      // Rechazar no abre una contrapropuesta: deja el encuentro en disputa y
      // sólo la moderación lo reabre. Se avisa antes, porque no tiene vuelta.
      confirmar(
        '¿Rechazar el resultado?',
        'El encuentro queda en disputa: ningún club podrá proponer otro marcador y las estadísticas no cambian hasta que FutFinder lo revise.',
        () => responder(false),
        { confirmar: 'Rechazar', cancelar: 'Volver' }
      );
    },
    [responder, confirmar]
  );

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>Resultado del encuentro</Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {match ? `${clubes.local.nombre} vs ${clubes.visitante.nombre}` : loading ? 'Cargando…' : 'Desafío entre clubes'}
            </Text>
          </View>
          <IconButton icon={X} onPress={() => navigation.goBack()} accessibilityLabel="Cerrar" />
        </View>

        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={C.green} />
          </View>
        ) : (!match || !challenge) && falloCarga ? (
          <View style={styles.content}>
            <Banner
              type="error"
              title="No pudimos cargar el encuentro"
              message="Revisa tu conexión y vuelve a intentarlo."
            />
            <Button
              label="Reintentar"
              variant="secondary"
              onPress={() => {
                setLoading(true);
                cargar();
              }}
            />
          </View>
        ) : !match || !challenge ? (
          <View style={styles.content}>
            <Banner
              type="info"
              title="Este encuentro ya no está disponible"
              message="Puede que se haya cancelado, o que no seas integrante de ninguno de los dos clubes."
            />
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

            {resultado?.estado === 'propuesto' ? (
              <ConfirmarPanel
                resultado={resultado}
                clubes={clubes}
                ausentes={inscritos.filter((a) => a.estado === 'no_asistio')}
                acciones={acciones}
                enviando={enviando}
                onAceptar={() => handleConfirmar(true)}
                onRechazar={() => handleConfirmar(false)}
              />
            ) : challenge.estado === 'resultado_en_disputa' ? (
              // La disputa no es un callejón: entra sola a la cola de
              // moderación (migración 151), que la reabre para que los
              // clubes propongan de nuevo. Se dice qué pasa y por dónde
              // contar lo ocurrido, en vez de dejar sólo un cartel rojo.
              <View style={{ gap: 12 }}>
                <Banner
                  type="error"
                  title="Resultado en disputa"
                  message="El marcador propuesto se rechazó. FutFinder revisa cada disputa y, al resolverla, los clubes pueden volver a proponer el resultado. Mientras tanto, las estadísticas no cambian."
                />
                <Button
                  label="Contarle a FutFinder qué pasó"
                  variant="secondary"
                  onPress={() => navigation.navigate('ReportarProblema')}
                />
              </View>
            ) : acciones.puedeProponer ? (
              <ProponerPanel
                clubes={clubes}
                golLocal={golLocal}
                golVisitante={golVisitante}
                onGolLocal={setGolLocal}
                onGolVisitante={setGolVisitante}
                inscritos={inscritos}
                asistieron={asistieron}
                onToggleAsistio={toggleAsistio}
                enviando={enviando}
                onEnviar={handleProponer}
              />
            ) : (
              <Text style={styles.motivo}>
                {acciones.bloqueoProponer || 'No puedes proponer un resultado en este encuentro.'}
              </Text>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
      {dialogo}
    </SafeAreaView>
  );
}

/** Marcador propuesto, y sólo el club contrario puede responderlo. */
function ConfirmarPanel({ resultado, clubes, ausentes, acciones, enviando, onAceptar, onRechazar }) {
  return (
    <Card style={styles.card}>
      <SectionLabel>Resultado propuesto</SectionLabel>
      <View style={styles.marcadorRow}>
        <Text style={styles.equipoNombre} numberOfLines={2}>
          {clubes.local.nombre}
        </Text>
        <Text style={styles.marcador}>
          {resultado.goles_local} - {resultado.goles_visitante}
        </Text>
        <Text style={[styles.equipoNombre, styles.equipoVisita]} numberOfLines={2}>
          {clubes.visitante.nombre}
        </Text>
      </View>

      {/* Quien confirma acepta también la asistencia, y no veía a quién
          dejaron como ausente. */}
      {ausentes.length ? (
        <Text style={styles.ausentes}>
          {`Marcados como que no llegaron: ${nominaPorClub(ausentes, clubes)
            .map((g) => `${g.filas.map(nombreDe).join(', ')}${g.nombre ? ` (${g.nombre})` : ''}`)
            .join(' · ')}.`}
        </Text>
      ) : null}

      {acciones.puedeConfirmar ? (
        <View style={styles.accionesRow}>
          <Button
            label="Rechazar"
            variant="secondary"
            onPress={onRechazar}
            loading={enviando}
            style={styles.accion}
          />
          <Button
            label="Confirmar"
            onPress={onAceptar}
            loading={enviando}
            style={styles.accion}
          />
        </View>
      ) : (
        <Text style={styles.motivo}>
          {acciones.bloqueoConfirmar || 'Esperando confirmación del club contrario.'}
        </Text>
      )}
    </Card>
  );
}

/** El marcador y la asistencia real de los inscritos. */
function ProponerPanel({
  clubes,
  golLocal,
  golVisitante,
  onGolLocal,
  onGolVisitante,
  inscritos,
  asistieron,
  onToggleAsistio,
  enviando,
  onEnviar,
}) {
  // `proponer_resultado()` sólo escribe sobre quien sigue `inscrito`. Tras una
  // disputa reabierta ya no queda ninguno: las casillas se dejaban tocar y el
  // servidor ignoraba el cambio sin decirlo.
  const asistenciaCerrada = inscritos.length > 0 && !inscritos.some((a) => a.estado === 'inscrito');
  return (
    <>
      <Card style={styles.card}>
        <SectionLabel>Marcador final</SectionLabel>
        <View style={styles.marcadorRow}>
          <Text style={styles.equipoNombre} numberOfLines={2}>
            {clubes.local.nombre}
          </Text>
          <TextInput
            value={golLocal}
            onChangeText={(v) => onGolLocal(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            maxLength={2}
            style={styles.golInput}
            accessibilityLabel={`Goles de ${clubes.local.nombre}`}
            placeholder="–"
            placeholderTextColor={C.textSecondary}
          />
          <Text style={styles.golGuion}>-</Text>
          <TextInput
            value={golVisitante}
            onChangeText={(v) => onGolVisitante(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            maxLength={2}
            style={styles.golInput}
            accessibilityLabel={`Goles de ${clubes.visitante.nombre}`}
            placeholder="–"
            placeholderTextColor={C.textSecondary}
          />
          <Text style={[styles.equipoNombre, styles.equipoVisita]} numberOfLines={2}>
            {clubes.visitante.nombre}
          </Text>
        </View>
      </Card>

      <Card style={styles.card}>
        <SectionLabel>Quién llegó</SectionLabel>
        <Text style={styles.asistenciaAyuda}>
          {asistenciaCerrada
            ? 'La asistencia quedó registrada con la primera propuesta. Ahora solo falta el marcador.'
            : 'Desmarca a quien no se presentó. El resto queda confirmado.'}
        </Text>
        {inscritos.length === 0 ? (
          <Text style={styles.vacio}>No hay nadie inscrito en este partido.</Text>
        ) : (
          nominaPorClub(inscritos, clubes).map((grupo) => (
            <View key={grupo.id}>
              {grupo.nombre ? <Text style={styles.grupoNombre}>{grupo.nombre}</Text> : null}
              {grupo.filas.map((a) => (
                <Pressable
                  key={a.id}
                  onPress={() => onToggleAsistio(a.id_jugador)}
                  disabled={a.estado !== 'inscrito'}
                  style={({ pressed }) => [
                    styles.jugadorRow,
                    (pressed || a.estado !== 'inscrito') && { opacity: 0.7 },
                  ]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: !!asistieron[a.id_jugador], disabled: a.estado !== 'inscrito' }}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarTxt}>{iniciales(nombreDe(a))}</Text>
                  </View>
                  <Text style={styles.jugadorNombre} numberOfLines={1}>
                    {nombreDe(a)}
                  </Text>
                  <View style={[styles.check, asistieron[a.id_jugador] && styles.checkOn]}>
                    {asistieron[a.id_jugador] ? (
                      <Check color={C.textOnGreen} size={14} strokeWidth={3} />
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          ))
        )}
      </Card>

      <Button label="Proponer resultado" onPress={onEnviar} loading={enviando} style={styles.accionBtn} />
    </>
  );
}

function nombreDe(fila) {
  return fila?.profiles?.nombre || fila?.profiles?.username || 'Jugador';
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 12,
    width: '100%',
    maxWidth: 932,
    alignSelf: 'center',
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 20, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },
  content: {
    paddingHorizontal: S.screenPadding,
    paddingBottom: 40,
    gap: S.cardGap,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },

  card: { gap: 12 },
  marcadorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  equipoNombre: { flex: 1, fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  equipoVisita: { textAlign: 'right' },
  marcador: { fontFamily: F.extraBold, fontSize: 24, color: C.textPrimary },
  golInput: {
    width: 46,
    height: 46,
    borderRadius: R.iconBtn,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    fontFamily: F.extraBold,
    fontSize: 18,
    color: C.textPrimary,
    textAlign: 'center',
  },
  golGuion: { fontFamily: F.bold, fontSize: 16, color: C.textMuted },

  accionesRow: { flexDirection: 'row', gap: 10 },
  accion: { flex: 1, height: 50 },
  accionBtn: { marginTop: 4 },
  motivo: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textSecondary,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 18,
  },

  asistenciaAyuda: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, marginTop: -6, lineHeight: 16.5 },
  vacio: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary },
  ausentes: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 18 },
  grupoNombre: { fontFamily: F.bold, fontSize: 13, color: C.green, marginTop: 4, marginBottom: 2 },
  jugadorRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 7 },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarTxt: { fontFamily: F.bold, fontSize: 11, color: C.textSecondary },
  jugadorNombre: { flex: 1, fontFamily: F.semiBold, fontSize: 14, color: C.textPrimary },
  check: {
    width: 24,
    height: 24,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: C.green, borderColor: C.green },
});
