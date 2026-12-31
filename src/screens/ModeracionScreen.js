import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  Linking,
  Image,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Building2, Check, Gavel, RotateCcw, ShieldAlert, TriangleAlert } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F, alfa } from '../theme/colors';
import Banner from '../components/Banner';
import useConfirmacion from '../components/useConfirmacion';
import {
  getColaModeracion,
  resolverRevision,
  reabrirResultado,
  aprobarRecinto,
  resolverReporte,
  resolverSolicitud,
} from '../services/moderacion';
import {
  COLAS,
  filasDe,
  estadoDeLaCola,
  motivoLegible,
  tipoSancionLegible,
  accionesDeRevision,
  expedienteLegible,
  totalPendiente,
  puedeResolver,
  esperaLegible,
  NOTA_MAX,
  DECISIONES_REPORTE,
  DIAS_SUSPENSION,
  NOTA_REPORTE_MAX,
  elementoLegible,
  queQuitaElContenido,
  puedeResolverReporte,
  decisionesDeSolicitud,
  sinPermisoDeModerar,
} from '../utils/moderacion';
import { enlaceComoLlegar } from '../utils/comoLlegar';
import { formatCLP } from '../services/reservasRules';
import { enlacesDeContacto } from '../utils/recintoAgenda';
import { nombreDeServicio } from '../utils/serviciosRecinto';

/**
 * Las cinco colas de moderación (migraciones 151, 164 y 275).
 *
 * QUIÉN LLEGA ACÁ. Sólo quien está en `public.moderadores`, y el padrón no se
 * lee desde la app: nombrar a alguien es un `insert` desde el panel. La
 * entrada del menú se esconde con `soyModerador()`, pero eso es cosmética —
 * las tres RPC vuelven a comprobarlo y devuelven `NO_MODERA` (42501) a quien
 * no corresponda. Esta pantalla nunca es la autoridad.
 *
 * LOS REPORTES SE RESUELVEN desde la migración 194: descartar, advertir,
 * quitar el contenido reportado o suspender 7 o 30 días. Cada fila trae lo
 * necesario para decidir —quién, qué, la descripción, cuántos reportes
 * previos tiene y si ya está suspendida— y cada decisión se confirma antes
 * de mandarse. Lo que significa cada una vive en `utils/moderacion.js`.
 *
 * UN HALLAZGO DE LA 151 QUE SE NOTA ACÁ: quien modera **no ve el hilo del
 * desafío que modera** —`chat_puede_ver_desafio()` exige pertenecer a uno de
 * los dos clubes, y no pertenecer es justo lo que lo hace imparcial—. Por eso
 * la revisión muestra el `contexto`, que es el expediente copiado al pedirla.
 *
 * LA CUARTA COLA (migración 164) son los recintos que pidieron revisión. No
 * nació con las otras tres y por eso llegó tarde: la app le decía al dueño
 * «te avisamos» y no había dónde verlo. En producción hubo uno esperando 35
 * días. Acá se aprueba y nada más; rechazar sigue sin estar diseñado.
 */

const DECISIONES_SOLICITUD = {
  autorizar: {
    etiqueta: 'Autorizar',
    exito: 'Recinto autorizado',
    texto: 'La persona podrá crear UN recinto desde «Mis recintos». No recibe aviso: díselo tú.',
  },
  contactada: {
    etiqueta: 'Ya la contacté',
    exito: 'Anotado',
    texto: 'Queda en la lista hasta que la autorices o la descartes.',
  },
  descartada: {
    etiqueta: 'Descartar',
    exito: 'Solicitud descartada',
    texto: 'Sale de la lista. La persona no recibe aviso y puede mandar otra.',
  },
};

function fechaCorta(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })
      + ' · ' + d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

export default function ModeracionScreen({ navigation }) {
  const [cola, setCola] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [refrescando, setRefrescando] = useState(false);
  const [banner, setBanner] = useState(null);
  const [enCurso, setEnCurso] = useState(null);
  // La nota es por fila: dos revisiones abiertas a la vez no pueden
  // compartir el mismo texto.
  const [notas, setNotas] = useState({});
  const { confirmar, dialogo } = useConfirmacion();

  const cargar = useCallback(async () => {
    const { data, error: e } = await getColaModeracion();
    if (e) {
      setError(e);
      setCola(null);
    } else {
      setCola(data);
      setError(null);
    }
    setCargando(false);
    setRefrescando(false);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const notaDe = (id) => notas[id] || '';
  const setNota = (id, v) => setNotas((n) => ({ ...n, [id]: v }));

  /**
   * Las dos acciones terminan igual: un `{ ok, reason }` que puede venir en
   * `data` sin que `error` tenga nada. Mirar sólo `error` dejaría pasar en
   * silencio «esa revisión ya está resuelta».
   */
  const aplicar = useCallback(async (id, fn, exito) => {
    setEnCurso(id);
    const { data, error: e } = await fn();
    setEnCurso(null);
    if (e) {
      setBanner({ type: 'error', title: 'No se pudo', message: e.message || 'Intenta de nuevo.' });
      return;
    }
    if (data && data.ok === false) {
      setBanner({ type: 'error', title: 'No se pudo', message: data.reason || 'El servidor lo rechazó.' });
      return;
    }
    setBanner({ type: 'success', title: exito, message: null });
    setNota(id, '');
    await cargar();
  }, [cargar]);

  const resolver = (rev, decision) => {
    const nota = notaDe(rev.id).trim() || null;
    if (!puedeResolver({ decision, nota })) return;
    const accion = accionesDeRevision(rev).find((a) => a.decision === decision);
    if (!accion) return;
    confirmar(
      accion.titulo,
      accion.texto + (nota ? ' Tu mensaje lo van a leer los dos clubes.' : ''),
      () => aplicar(rev.id, () => resolverRevision(rev.id, decision, nota), 'Revisión resuelta'),
      accion.positivo ? { confirmar: accion.etiqueta, tono: 'positivo' } : { confirmar: accion.etiqueta }
    );
  };

  const aprobar = (k) => {
    const espera = esperaLegible(k.pedida_at);
    confirmar(
      `Aprobar ${k.nombre}`,
      'Queda listo para que el dueño lo publique cuando quiera. No lo publicamos nosotros: '
      + 'mientras no lo publique él, no aparece en el buscador.'
      + (espera ? ` Lo pidió ${espera}.` : ''),
      () => aplicar(k.id, () => aprobarRecinto(k.id), 'Recinto aprobado'),
      { confirmar: 'Aprobar', tono: 'positivo' }
    );
  };

  const reabrir = (d) => {
    const nota = notaDe(d.challenge_id).trim() || null;
    confirmar(
      'Reabrir el resultado',
      'Los dos clubes podrán proponer el marcador de nuevo. El rechazado se queda en el historial.',
      () => aplicar(d.challenge_id, () => reabrirResultado(d.challenge_id, nota), 'Resultado reabierto'),
      { confirmar: 'Reabrir', tono: 'positivo' }
    );
  };

  const resolverRep = (rep, decision, dias = null) => {
    const nota = notaDe(rep.id).trim() || null;
    if (!puedeResolverReporte({ decision, dias, nota })) return;
    const quien = rep.reportado ? `@${rep.reportado}` : 'la persona reportada';
    const textos = {
      descartar: 'El reporte se cierra sin medidas y nadie recibe aviso.',
      advertir: `${quien} recibe un aviso recordándole las reglas de convivencia, sin otra medida.`,
      quitar_contenido: `${queQuitaElContenido(rep.elemento)} ${quien} recibe un aviso. No se puede deshacer.`,
      suspender: `${quien} no podrá publicar partidos, escribir mensajes ni subir fotos durante ${dias} días, y recibe un aviso.`,
    };
    confirmar(
      decision === 'suspender'
        ? `Suspender ${dias} días`
        : DECISIONES_REPORTE[decision].titulo,
      textos[decision] + ' Los otros reportes pendientes sobre lo mismo se cierran con esta decisión.',
      () => aplicar(rep.id, () => resolverReporte(rep.id, decision, { dias, nota }), 'Reporte resuelto')
    );
  };

  const atenderSolicitud = (sol, decision) => {
    const d = DECISIONES_SOLICITUD[decision];
    confirmar(`${d.etiqueta}: ${sol.nombre}`, d.texto,
      () => aplicar(sol.id, () => resolverSolicitud(sol.id, decision), d.exito),
      { confirmar: d.etiqueta, ...(decision === 'descartada' ? {} : { tono: 'positivo' }) });
  };

  const total = totalPendiente(cola);
  const sinPermiso = sinPermisoDeModerar(error);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <View style={styles.cabecera}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={styles.volver}
        >
          <ArrowLeft color={C.textPrimary} size={20} strokeWidth={2.2} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.titulo}>Moderación</Text>
          <Text style={styles.subtitulo}>
            {cargando ? 'Cargando…' : sinPermiso ? 'Sin acceso' : error ? 'No se pudo cargar' : `${total} ${total === 1 ? 'cosa' : 'cosas'} esperando`}
          </Text>
        </View>
        <Gavel color={C.green} size={20} strokeWidth={2} />
      </View>

      {banner ? (
        <View style={styles.bannerWrap}>
          <Banner {...banner} onClose={() => setBanner(null)} />
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.contenido}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => { setRefrescando(true); cargar(); }}
            tintColor={C.green}
          />
        }
      >
        {sinPermiso ? (
          <View style={styles.aviso}>
            <TriangleAlert color={C.red} size={16} strokeWidth={2} />
            <Text style={styles.avisoTexto}>
              Tu cuenta no tiene acceso a Moderación. Solo la ve el equipo de FutFinder.
            </Text>
          </View>
        ) : null}
        {(sinPermiso ? [] : COLAS).map((def) => {
          const estado = estadoDeLaCola({ cargando, error, cola, clave: def.clave });
          const filas = filasDe(cola, def.clave);

          return (
            <View key={def.clave} style={styles.seccion}>
              <View style={styles.seccionCabecera}>
                <Text style={styles.seccionTitulo}>{def.titulo}</Text>
                {estado === 'con-filas' ? (
                  <View style={styles.contador}>
                    <Text style={styles.contadorTexto}>{filas.length}</Text>
                  </View>
                ) : null}
              </View>

              {def.nota ? <Text style={styles.seccionNota}>{def.nota}</Text> : null}

              {estado === 'cargando' ? (
                <ActivityIndicator color={C.green} style={{ marginVertical: 18 }} />
              ) : null}

              {/* «No se pudo leer» NO se dibuja como «no hay nada»: lo que
                  habría detrás son sanciones sin resolver. */}
              {estado === 'error' ? (
                <View style={styles.aviso}>
                  <TriangleAlert color={C.red} size={16} strokeWidth={2} />
                  <Text style={styles.avisoTexto}>
                    No se pudo leer esta cola. Desliza hacia abajo para reintentar.
                  </Text>
                </View>
              ) : null}

              {estado === 'vacia' ? <Text style={styles.vacio}>{def.vacio}</Text> : null}

              {estado === 'con-filas' && def.clave === 'revisiones_de_sancion'
                ? filas.map((rev) => (
                    <View key={rev.id} style={styles.fila}>
                      <Text style={styles.filaTitulo}>
                        {tipoSancionLegible(rev.tipo)} · {rev.club || 'Club'}
                      </Text>
                      <Text style={styles.filaFecha}>{fechaCorta(rev.created_at)}</Text>
                      {rev.motivo ? <Text style={styles.filaTexto}>{rev.motivo}</Text> : null}
                      {rev.contexto ? (
                        <Text style={styles.filaContexto}>
                          {expedienteLegible(rev.contexto, fechaCorta).join('\n')}
                        </Text>
                      ) : null}

                      <TextInput
                        value={notaDe(rev.id)}
                        onChangeText={(v) => setNota(rev.id, v)}
                        placeholder="Mensaje para los clubes (opcional)"
                        accessibilityLabel="Mensaje para los clubes"
                        placeholderTextColor={C.textDim}
                        maxLength={NOTA_MAX}
                        multiline
                        style={styles.nota}
                      />

                      <View style={styles.acciones}>
                        {accionesDeRevision(rev).map((a) => (
                          <Pressable
                            key={a.decision}
                            onPress={() => resolver(rev, a.decision)}
                            disabled={enCurso === rev.id}
                            accessibilityRole="button"
                            accessibilityLabel={a.titulo}
                            style={({ pressed }) => [
                              styles.btn,
                              a.principal ? styles.btnPrimario : styles.btnSecundario,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={a.principal ? styles.btnPrimarioTexto : styles.btnSecundarioTexto}>
                              {a.etiqueta}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))
                : null}

              {estado === 'con-filas' && def.clave === 'resultados_en_disputa'
                ? filas.map((d) => (
                    <View key={d.challenge_id} style={styles.fila}>
                      <Text style={styles.filaTitulo}>
                        {d.club_retador || 'Club'} vs {d.club_retado || 'Club'}
                      </Text>
                      <Text style={styles.filaTexto}>
                        Los dos clubes propusieron marcadores que no coinciden.
                      </Text>
                      <TextInput
                        value={notaDe(d.challenge_id)}
                        onChangeText={(v) => setNota(d.challenge_id, v)}
                        placeholder="Nota (opcional)"
                        placeholderTextColor={C.textDim}
                        maxLength={NOTA_MAX}
                        multiline
                        style={styles.nota}
                      />
                      <View style={styles.acciones}>
                        <Pressable
                          onPress={() => reabrir(d)}
                          disabled={enCurso === d.challenge_id}
                          accessibilityRole="button"
                          accessibilityLabel="Reabrir el resultado"
                          style={({ pressed }) => [styles.btn, styles.btnPrimario, pressed && styles.pressed]}
                        >
                          <RotateCcw color="#0B0D0B" size={15} strokeWidth={2.3} />
                          <Text style={styles.btnPrimarioTexto}>Reabrir resultado</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                : null}

              {estado === 'con-filas' && def.clave === 'reportes_sin_mirar'
                ? filas.map((rep) => (
                    <View key={rep.id} style={styles.fila}>
                      <View style={styles.filaIcono}>
                        <ShieldAlert color={C.amber} size={15} strokeWidth={2} />
                        <Text style={styles.filaTitulo}>{motivoLegible(rep.motivo)}</Text>
                      </View>
                      <Text style={styles.filaFecha}>{fechaCorta(rep.created_at)}</Text>
                      <Text style={styles.filaTexto}>
                        {elementoLegible(rep.elemento, rep.elemento_nombre, rep.elemento_hora)}
                        {rep.reportado ? ` · @${rep.reportado}` : ''}
                      </Text>
                      {rep.evidencia ? (
                        <Text style={styles.filaContexto}>Mensaje: «{rep.evidencia}»</Text>
                      ) : null}
                      {rep.descripcion ? (
                        <Text style={styles.filaContexto}>«{rep.descripcion}»</Text>
                      ) : null}
                      {Number(rep.reportes_previos) > 0 ? (
                        <Text style={styles.filaTexto}>
                          {Number(rep.reportes_previos) === 1
                            ? 'Tiene otro reporte'
                            : `Tiene ${Number(rep.reportes_previos)} reportes más`}
                        </Text>
                      ) : null}
                      {rep.suspendida_hasta ? (
                        <Text style={styles.filaTexto}>
                          Ya está suspendida hasta el {fechaCorta(rep.suspendida_hasta)}
                        </Text>
                      ) : null}

                      <TextInput
                        value={notaDe(rep.id)}
                        onChangeText={(v) => setNota(rep.id, v)}
                        placeholder="Nota interna (opcional)"
                        placeholderTextColor={C.textDim}
                        maxLength={NOTA_REPORTE_MAX}
                        multiline
                        style={styles.nota}
                      />

                      <View style={[styles.acciones, styles.accionesEnVarias]}>
                        {['descartar', 'advertir', 'quitar_contenido'].map((dec) => (
                          <Pressable
                            key={dec}
                            onPress={() => resolverRep(rep, dec)}
                            disabled={enCurso === rep.id}
                            accessibilityRole="button"
                            accessibilityLabel={DECISIONES_REPORTE[dec].titulo}
                            style={({ pressed }) => [
                              styles.btn,
                              dec === 'quitar_contenido' ? styles.btnPrimario : styles.btnSecundario,
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={dec === 'quitar_contenido' ? styles.btnPrimarioTexto : styles.btnSecundarioTexto}>
                              {DECISIONES_REPORTE[dec].etiqueta}
                            </Text>
                          </Pressable>
                        ))}
                        {DIAS_SUSPENSION.map((dias) => (
                          <Pressable
                            key={`s${dias}`}
                            onPress={() => resolverRep(rep, 'suspender', dias)}
                            disabled={enCurso === rep.id}
                            accessibilityRole="button"
                            accessibilityLabel={`Suspender ${dias} días`}
                            style={({ pressed }) => [styles.btn, styles.btnPeligro, pressed && styles.pressed]}
                          >
                            <Text style={styles.btnPeligroTexto}>Suspender {dias} días</Text>
                          </Pressable>
                        ))}
                      </View>
                    </View>
                  ))
                : null}

              {estado === 'con-filas' && def.clave === 'recintos_esperando'
                ? filas.map((k) => (
                    <View key={k.id} style={styles.fila}>
                      <View style={styles.filaIcono}>
                        <Building2 color={C.green} size={15} strokeWidth={2} />
                        <Text style={styles.filaTitulo}>{k.nombre}</Text>
                      </View>
                      {/* CUÁNTO LLEVA ESPERANDO va primero que la fecha: es
                          lo que hace que se mire. */}
                      <Text style={styles.filaFecha}>
                        Lo pidió {esperaLegible(k.pedida_at) || 'hace un tiempo'}
                        {' · '}{fechaCorta(k.pedida_at)}
                      </Text>
                      <Text style={styles.filaTexto}>
                        {[k.comuna, k.region].filter(Boolean).join(', ') || 'Sin comuna'}
                      </Text>
                      {k.direccion ? (
                        <Text style={styles.filaTexto} numberOfLines={2}>{k.direccion}</Text>
                      ) : null}
                      <Text style={styles.filaTexto}>
                        {Number(k.canchas) || 0}{' '}
                        {Number(k.canchas) === 1 ? 'cancha reservable' : 'canchas reservables'}
                        {k.precio_desde != null ? ` · desde ${formatCLP(k.precio_desde)}` : ''}
                      </Text>
                      {k.dueno ? <Text style={styles.filaTexto}>De @{k.dueno}</Text> : null}
                      {k.descripcion ? <Text style={styles.filaTexto}>{k.descripcion}</Text> : null}
                      {k.foto_url ? (
                        <Image
                          source={{ uri: k.foto_url }}
                          style={styles.fotoRecinto}
                          resizeMode="cover"
                          accessibilityLabel={`Portada de ${k.nombre}`}
                        />
                      ) : <Text style={styles.filaTexto}>Sin portada</Text>}
                      <Text style={styles.filaTexto}>
                        Revisa el punto antes de aprobar: después el recinto ya no lo puede mover.
                      </Text>

                      <View style={[styles.acciones, styles.accionesEnVarias]}>
                        <Pressable
                          onPress={() => Linking.openURL(enlaceComoLlegar(k, Platform.OS, { soloPunto: true }))}
                          disabled={!enlaceComoLlegar(k, Platform.OS, { soloPunto: true })}
                          accessibilityRole="button"
                          accessibilityLabel={`Ver ${k.nombre} en el mapa`}
                          style={({ pressed }) => [styles.btn, styles.btnSecundario, pressed && styles.pressed]}
                        >
                          <Text style={styles.btnSecundarioTexto}>Ver en el mapa</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => aprobar(k)}
                          disabled={enCurso === k.id}
                          accessibilityRole="button"
                          accessibilityLabel={`Aprobar ${k.nombre}`}
                          style={({ pressed }) => [styles.btn, styles.btnPrimario, pressed && styles.pressed]}
                        >
                          <Check color="#0B0D0B" size={15} strokeWidth={2.3} />
                          <Text style={styles.btnPrimarioTexto}>Aprobar recinto</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))
                : null}

              {estado === 'con-filas' && def.clave === 'solicitudes_recinto'
                ? filas.map((sol) => {
                    const contacto = enlacesDeContacto({
                      contacto_telefono: sol.telefono, contacto_nombre: sol.dueno,
                    });
                    return (
                      <View key={sol.id} style={styles.fila}>
                        <View style={styles.filaIcono}>
                          <Building2 color={C.green} size={15} strokeWidth={2} />
                          <Text style={styles.filaTitulo}>{sol.nombre}</Text>
                        </View>
                        <Text style={styles.filaFecha}>
                          {sol.estado === 'contactada' ? 'Ya la contactaste · ' : ''}
                          Llegó {esperaLegible(sol.created_at) || 'hace un tiempo'}
                        </Text>
                        <Text style={styles.filaTexto}>
                          {[sol.direccion, sol.comuna].filter(Boolean).join(', ')}
                        </Text>
                        <Text style={styles.filaTexto} selectable>
                          {[sol.dueno, contacto?.telefonoLegible, sol.correo].filter(Boolean).join(' · ')}
                        </Text>
                        <Text style={styles.filaTexto}>
                          {[
                            sol.n_canchas ? `${sol.n_canchas} ${sol.n_canchas === 1 ? 'cancha' : 'canchas'}` : null,
                            ...(sol.servicios || []).map(nombreDeServicio),
                          ].filter(Boolean).join(' · ') || 'No dijo cuántas canchas tiene'}
                        </Text>
                        {sol.mensaje ? <Text style={styles.filaContexto}>«{sol.mensaje}»</Text> : null}
                        {sol.fotos > 0 ? (
                          <Text style={styles.filaTexto}>
                            {sol.fotos === 1 ? 'Mandó 1 foto' : `Mandó ${sol.fotos} fotos`}: se ven en Supabase.
                          </Text>
                        ) : null}
                        {!sol.tiene_cuenta ? (
                          <Text style={styles.filaTexto}>
                            Ya no tiene cuenta en FutFinder: para autorizarla tiene que registrarse y pedirlo de nuevo.
                          </Text>
                        ) : null}

                        <View style={[styles.acciones, styles.accionesEnVarias]}>
                          {contacto ? (
                            <Pressable
                              onPress={() => Linking.openURL(contacto.whatsapp).catch(() => {})}
                              accessibilityRole="link"
                              accessibilityLabel={`Escribir por WhatsApp a ${sol.dueno}`}
                              style={({ pressed }) => [styles.btn, styles.btnSecundario, pressed && styles.pressed]}
                            >
                              <Text style={styles.btnSecundarioTexto}>WhatsApp</Text>
                            </Pressable>
                          ) : null}
                          {decisionesDeSolicitud(sol).map((dec) => (
                            <Pressable
                              key={dec}
                              onPress={() => atenderSolicitud(sol, dec)}
                              disabled={enCurso === sol.id}
                              accessibilityRole="button"
                              accessibilityLabel={`${DECISIONES_SOLICITUD[dec].etiqueta}: ${sol.nombre}`}
                              style={({ pressed }) => [
                                styles.btn,
                                dec === 'autorizar' ? styles.btnPrimario : styles.btnSecundario,
                                pressed && styles.pressed,
                              ]}
                            >
                              <Text style={dec === 'autorizar' ? styles.btnPrimarioTexto : styles.btnSecundarioTexto}>
                                {DECISIONES_SOLICITUD[dec].etiqueta}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      </View>
                    );
                  })
                : null}
            </View>
          );
        })}
      </ScrollView>

      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  cabecera: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  volver: { padding: 4 },
  titulo: { color: C.textPrimary, fontSize: 19, fontFamily: F.extraBold },
  subtitulo: { color: C.textSecondary, fontSize: 12, fontFamily: F.medium, marginTop: 1 },

  bannerWrap: { paddingHorizontal: 18, paddingTop: 12 },
  contenido: { padding: 18, gap: 22, paddingBottom: 48 },

  seccion: { gap: 10 },
  seccionCabecera: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  seccionTitulo: { color: C.textPrimary, fontSize: 15, fontFamily: F.bold },
  seccionNota: { color: C.textDim, fontSize: 12, lineHeight: 17, fontFamily: F.medium },
  contador: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: alfa(C.green, 0.16),
    alignItems: 'center',
  },
  contadorTexto: { color: C.green, fontSize: 11, fontFamily: F.extraBold },

  vacio: { color: C.textDim, fontSize: 13, fontFamily: F.medium },

  aviso: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: R.row,
    backgroundColor: alfa(C.red, 0.08),
    borderWidth: 1,
    borderColor: alfa(C.red, 0.25),
  },
  avisoTexto: { color: C.textSecondary, fontSize: 12, flex: 1, fontFamily: F.medium },

  fila: {
    padding: 14,
    borderRadius: R.lg,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    gap: 6,
  },
  filaIcono: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  filaTitulo: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  filaFecha: { color: C.textDim, fontSize: 11, fontFamily: F.medium },
  filaTexto: { color: C.textSecondary, fontSize: 13, lineHeight: 18, fontFamily: F.medium },
  fotoRecinto: { width: '100%', height: 150, borderRadius: R.row, backgroundColor: C.bg },
  filaContexto: {
    color: C.textDim,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: F.medium,
    padding: 8,
    borderRadius: R.row,
    backgroundColor: alfa(C.tinta, 0.04),
  },

  nota: {
    color: C.textPrimary,
    fontSize: 13,
    fontFamily: F.medium,
    minHeight: 44,
    padding: 10,
    marginTop: 4,
    borderRadius: R.row,
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    textAlignVertical: 'top',
  },

  acciones: { flexDirection: 'row', gap: 8, marginTop: 6 },
  accionesEnVarias: { flexWrap: 'wrap' },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: R.row,
  },
  btnPrimario: { backgroundColor: C.green },
  btnPrimarioTexto: { color: '#0B0D0B', fontSize: 13, fontFamily: F.extraBold },
  btnSecundario: { borderWidth: 1, borderColor: C.border },
  btnSecundarioTexto: { color: C.textSecondary, fontSize: 13, fontFamily: F.bold },
  btnPeligro: { borderWidth: 1, borderColor: alfa(C.red, 0.5), backgroundColor: alfa(C.red, 0.1) },
  btnPeligroTexto: { color: C.red, fontSize: 13, fontFamily: F.bold },
  pressed: { opacity: 0.85 },
});
