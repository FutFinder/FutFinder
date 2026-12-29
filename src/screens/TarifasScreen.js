import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Plus, AlertTriangle, Trash2 } from 'lucide-react-native';

import { paleta as C, radios as R, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Button, Sheet, Badge, NoticeCard, StickyFooter } from '../components/reservas/ui';
import {
  Skeleton, FieldLabel, TextField, TimeField, ChoiceCard, DayToggleGroup,
} from '../components/reservas/recintoUi';
import {
  canchasDelRecinto, tarifasDeCancha, horariosDeCancha, misRecintos,
  guardarTarifa, eliminarTarifa,
} from '../services/recinto';
import {
  DIAS_SEMANA, horasDelReloj, rangoLegible, choqueDeTarifa, horaAMinutos,
  bloquesDeTarifa, preciosDelDia, tramosDelDia, horariosDelDia, diaParaPrevisualizar,
  empezarDespuesDe, precioSospechoso, quedaTarifaGeneral,
} from '../utils/recintoPantallas';
import { formatCLP } from '../services/reservasRules';
import { puedeEn } from '../utils/permisosAdmin';
import { precioPorBloque } from '../utils/reservasJugador';

const HORAS = horasDelReloj();
const HORAS_FIN = horasDelReloj({ incluirMedianoche: true });

/**
 * Tarifas por franja horaria de una cancha (artboards 4a, 4b, 4c y 4d).
 *
 * DOS REGLAS QUE LA PANTALLA TIENE QUE HACER EVIDENTES, porque las dos
 * confunden la primera vez y las dos vienen del servidor:
 *
 * 1. EL RANGO ES SEMIABIERTO. Una tarifa de 11:00 a 16:00 cubre los bloques
 *    que EMPIEZAN a las 11, 12, 13, 14 y 15. El de las 16:00 ya pertenece a
 *    la siguiente. No se explica con un texto: se muestran los bloques que
 *    quedan dentro mientras se carga, y el del borde aparte.
 *
 * 2. UNA TARIFA DE UN DÍA NO CHOCA CON LA DE TODOS LOS DÍAS: la pisa. Por eso
 *    el alcance se pregunta ANTES que las horas — con esa respuesta la
 *    pantalla sabe contra qué validar, y el cruce deja de ser una sorpresa.
 *
 * EL RECINTO NO PAGA COMISIÓN: la vista previa dice que recibe el precio completo;
 * el cargo por servicio lo paga el jugador y acá no se muestra.
 */
export default function TarifasScreen({ navigation, route }) {
  const { complejoId, canchaId } = route.params || {};
  const [cancha, setCancha] = useState(null);
  const [tarifas, setTarifas] = useState([]);
  const [horarios, setHorarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);

  const [hoja, setHoja] = useState(false);
  const [editando, setEditando] = useState(null);
  // La tarifa que se está por quitar: mientras no sea null, la hoja de
  // confirmación está abierta. Mismo patrón que «Cobros adicionales».
  const [porQuitar, setPorQuitar] = useState(null);
  const [quitando, setQuitando] = useState(false);
  // El error de quitar va DENTRO de su hoja: antes se escribía en el error
  // general, que queda detrás de la hoja abierta (y además reemplazaba la
  // lista entera). Auditoría 2026-12-20.
  const [errorQuitar, setErrorQuitar] = useState(null);
  const [alcance, setAlcance] = useState('todos'); // 'todos' | 'dia'
  const [dia, setDia] = useState(6);
  const [desde, setDesde] = useState('11:00');
  const [hasta, setHasta] = useState('16:00');
  const [precio, setPrecio] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [errorHoja, setErrorHoja] = useState(null);

  // Un administrador sin el permiso de canchas puede MIRAR las tarifas; el
  // disparador rechaza cualquier cambio. Si la lectura de permisos falla se
  // deja como estaba: el servidor sigue decidiendo.
  const [puedeEditar, setPuedeEditar] = useState(true);

  const cargar = useCallback(async () => {
    const [lista, tar, hor, mios] = await Promise.all([
      canchasDelRecinto(complejoId),
      tarifasDeCancha(canchaId),
      horariosDeCancha(canchaId),
      misRecintos(),
    ]);
    const recinto = (mios.data || []).find((r) => r.id === complejoId);
    setPuedeEditar(mios.error || !recinto ? true : puedeEn(recinto, 'canchas'));
    setCancha((lista.data || []).find((k) => k.id === canchaId) || null);
    setTarifas(tar.data || []);
    setHorarios(hor.data || []);
    setError(lista.error?.message || tar.error?.message || hor.error?.message || null);
    setCargando(false);
  }, [complejoId, canchaId]);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  // La vista previa usa las horas del día de la tarifa, no siempre las del
  // lunes, y dice de qué día son.
  const reglaDe = (d) => {
    const elegido = diaParaPrevisualizar(horarios, d);
    return elegido === null ? null : horariosDelDia(horarios, elegido)[0];
  };
  const nombreDeDia = (d) => DIAS_SEMANA.find((x) => x.dia === d)?.largo?.toLowerCase();
  const diaReferencia = diaParaPrevisualizar(horarios, null);
  const reglaDelDia = reglaDe(null);

  const bloquesDelDia = useMemo(() => {
    if (!reglaDelDia || !cancha) return [];
    return preciosDelDia({
      tarifas,
      diaSemana: diaReferencia,
      horaApertura: reglaDelDia.hora_apertura,
      horaCierre: reglaDelDia.hora_cierre,
      duracionSlotMin: cancha.duracion_slot_min,
      precioBase: cancha.precio_hora,
    });
  }, [tarifas, diaReferencia, reglaDelDia, cancha]);

  const tramos = useMemo(() => tramosDelDia(bloquesDelDia), [bloquesDelDia]);

  const abrirNueva = () => {
    setEditando(null);
    setAlcance('todos');
    setDia(6);
    setDesde(reglaDelDia ? String(reglaDelDia.hora_apertura).slice(0, 5) : '11:00');
    setHasta('16:00');
    setPrecio('');
    setErrorHoja(null);
    setHoja(true);
  };

  const abrirEdicion = (t) => {
    setEditando(t);
    setAlcance(t.dia_semana === null || t.dia_semana === undefined ? 'todos' : 'dia');
    setDia(t.dia_semana ?? 6);
    setDesde(String(t.hora_desde).slice(0, 5));
    setHasta(String(t.hora_hasta).slice(0, 5));
    setPrecio(String(t.precio ?? ''));
    setErrorHoja(null);
    setHoja(true);
  };

  /**
   * Quitar una tarifa, PREGUNTANDO ANTES.
   *
   * No hay deshacer y lo que se borra no es un adorno: esas horas vuelven de
   * inmediato al precio base, así que un toque sin querer en el basurero
   * cambia lo que paga el jugador esa misma noche y nadie se entera. La
   * pantalla hermana —«Cobros adicionales»— ya preguntaba; esta no.
   */
  const quitandoRef = useRef(false);
  const pedirQuitar = (t) => { setErrorQuitar(null); setPorQuitar(t); };
  const confirmarQuitar = async () => {
    if (!porQuitar || quitandoRef.current) return;
    quitandoRef.current = true;
    setQuitando(true);
    setErrorQuitar(null);
    const { error: err } = await eliminarTarifa(porQuitar.id);
    quitandoRef.current = false;
    setQuitando(false);
    if (err) { setErrorQuitar(err.message); return; }
    setPorQuitar(null);
    cargar();
  };

  const diaSemanaElegido = alcance === 'todos' ? null : dia;
  const precioNumero = Number(String(precio).replace(/\D/g, ''));
  // Mayor que cero: una tarifa de $0 regalaba la hora (auditoría 2026-12-20).
  const precioCero = String(precio).trim() !== '' && precioNumero === 0;
  const precioOk = String(precio).trim() !== '' && Number.isFinite(precioNumero) && precioNumero > 0;
  const rangoOk = horaAMinutos(hasta) > horaAMinutos(desde);
  const choque = choqueDeTarifa(tarifas, diaSemanaElegido, desde, hasta, editando?.id || null);
  const puedeGuardar = precioOk && rangoOk && !choque && !enviando;

  // Con ref: dos toques en el mismo frame creaban dos tarifas.
  const enviandoRef = useRef(false);
  const guardar = async () => {
    if (!puedeGuardar || enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    setErrorHoja(null);
    const { error: err } = await guardarTarifa(canchaId, {
      horaDesde: desde,
      horaHasta: hasta,
      precio: precioNumero,
      diaSemana: diaSemanaElegido,
      tarifaId: editando?.id || null,
    });
    enviandoRef.current = false;
    setEnviando(false);
    if (err) { setErrorHoja(err.message); return; }
    setHoja(false);
    cargar();
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Tarifas por horario</Text>
          {cancha ? (
            <Text style={styles.headerSub} numberOfLines={1}>
              {cancha.nombre} · bloques de {cancha.duracion_slot_min} min
            </Text>
          ) : null}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={cargar} tintColor={C.green} />}
      >
        {cargando ? (
          <View style={{ gap: S.cardGap }}>
            <Card><Skeleton height={40} /></Card>
            {[0, 1].map((i) => <Card key={i}><Skeleton height={16} width="55%" /><Skeleton height={12} width="70%" style={{ marginTop: 9 }} /></Card>)}
          </View>
        ) : error ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargar} />
          </View>
        ) : !cancha ? (
          /* La lista de canchas sale de una RPC de administración: si esta
             cancha no está ahí, no es de un recinto que esta persona
             administre (o ya no existe). Sin esto se veían sus tarifas y un
             «Agregar tarifa» que el servidor iba a rechazar. */
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>
              No encontramos esta cancha entre las de tus recintos.
            </NoticeCard>
            <Button label="Volver" variant="secondary" onPress={() => navigation.goBack()} />
          </View>
        ) : (
          <View style={{ gap: 16 }}>
            {!puedeEditar ? (
              <NoticeCard tone="warning" icon={AlertTriangle}>
                Puedes ver las tarifas, pero cambiarlas requiere el permiso de canchas. Pídeselo
                al dueño del recinto.
              </NoticeCard>
            ) : null}

            {bloquesDelDia.length > 0 ? (
              <Card>
                <Text style={styles.seccion}>Cómo queda el {nombreDeDia(diaReferencia)}</Text>
                <BarraDelDia bloques={bloquesDelDia} tramos={tramos} regla={reglaDelDia} />
              </Card>
            ) : null}

            {tarifas.length === 0 ? (
              <Vacio cancha={cancha} regla={reglaDelDia} />
            ) : (
              <View style={{ gap: S.cardGap }}>
                {tarifas.map((t) => (
                  <FilaTarifa
                    key={t.id}
                    tarifa={t}
                    cancha={cancha}
                    regla={reglaDe(t.dia_semana ?? null)}
                    onPress={puedeEditar ? () => abrirEdicion(t) : undefined}
                    onBorrar={puedeEditar ? () => pedirQuitar(t) : undefined}
                  />
                ))}
              </View>
            )}

            {cancha ? (
              <Card>
                <Text style={styles.baseTitulo}>
                  Precio base {formatCLP(cancha.precio_hora)} {precioPorBloque(cancha.duracion_slot_min)}
                </Text>
                <Text style={styles.baseTexto}>
                  Se usa en las horas que ninguna tarifa cubre. Por eso una cancha sin tarifas no se
                  rompe: se sigue arrendando a este precio.
                </Text>
              </Card>
            ) : null}
          </View>
        )}
      </ScrollView>

      {!cargando && !error && cancha && puedeEditar ? (
        <StickyFooter>
          <Button
            label={tarifas.length === 0 ? 'Crear mi primera tarifa' : 'Agregar tarifa'}
            icon={Plus}
            onPress={abrirNueva}
          />
        </StickyFooter>
      ) : null}

      <Sheet visible={hoja} onClose={() => setHoja(false)} title={editando ? 'Editar tarifa' : 'Nueva tarifa'}>
        <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 480 }}>
          <View style={{ gap: 15, paddingBottom: 6 }}>
            <View style={{ gap: 10 }}>
              <Text style={styles.seccion}>¿A qué días?</Text>
              <ChoiceCard
                titulo="Todos los días"
                descripcion="Una sola tarifa para la semana completa."
                seleccionado={alcance === 'todos'}
                onPress={() => setAlcance('todos')}
              />
              <ChoiceCard
                titulo="Un día en particular"
                descripcion="Manda sobre la de todos los días. Así se cobra distinto el sábado sin cargar siete tarifas."
                seleccionado={alcance === 'dia'}
                onPress={() => setAlcance('dia')}
              />
              {alcance === 'dia' ? (
                <DayToggleGroup dias={DIAS_SEMANA} seleccionados={[dia]} onToggle={setDia} />
              ) : null}
            </View>

            <View style={styles.horasFila}>
              <View style={{ flex: 1 }}>
                <FieldLabel>Desde</FieldLabel>
                <TimeField valor={desde} opciones={HORAS} onChange={setDesde} titulo="Desde qué hora" />
              </View>
              <View style={{ flex: 1 }}>
                <FieldLabel>Hasta</FieldLabel>
                <TimeField valor={hasta} opciones={HORAS_FIN} onChange={setHasta} titulo="Hasta qué hora" />
              </View>
            </View>

            <View>
              <FieldLabel>{`Precio ${precioPorBloque(cancha?.duracion_slot_min)}`}</FieldLabel>
              <TextField
                value={precio}
                onChangeText={(t) => setPrecio(t.replace(/\D/g, ''))}
                placeholder="14000"
                keyboardType="number-pad"
                maxLength={7}
              />
              {precioCero ? (
                <Text style={styles.errorCampo}>El precio tiene que ser mayor que $0.</Text>
              ) : null}
              {precioSospechoso(precioNumero) ? (
                <Text style={styles.errorCampo}>
                  Vas a cobrar {formatCLP(precioNumero)}. Si querías decir miles, escribe el precio completo: 14000, no 14.
                </Text>
              ) : null}
            </View>

            {!rangoOk ? (
              <NoticeCard tone="warning" icon={AlertTriangle}>
                La hora de término tiene que ser posterior a la de inicio.
              </NoticeCard>
            ) : null}

            {choque ? (
              <Card style={styles.choque}>
                <Text style={styles.choqueTitulo}>Ya hay una tarifa que se cruza con ese horario</Text>
                <Text style={styles.choqueTexto}>
                  {choque.dia_semana === null || choque.dia_semana === undefined
                    ? 'Todos los días'
                    : DIAS_SEMANA.find((d) => d.dia === choque.dia_semana)?.largo}
                  {' · '}{rangoLegible(choque.hora_desde, choque.hora_hasta)} a {formatCLP(choque.precio)}.
                </Text>
                <View style={{ gap: 8, marginTop: 12 }}>
                  {empezarDespuesDe(choque.hora_hasta, hasta) ? (
                    <Button
                      label={`Empezar a las ${String(choque.hora_hasta).slice(0, 5)}`}
                      variant="secondary"
                      onPress={() => {
                        const nuevo = empezarDespuesDe(choque.hora_hasta, hasta);
                        setDesde(nuevo.desde);
                        setHasta(nuevo.hasta);
                      }}
                    />
                  ) : null}
                  <Button label="Editar la que ya está" variant="secondary" onPress={() => abrirEdicion(choque)} />
                </View>
              </Card>
            ) : null}

            {rangoOk && !choque && cancha ? (
              <VistaPrevia
                desde={desde}
                hasta={hasta}
                precio={precioOk ? precioNumero : null}
                cancha={cancha}
                regla={reglaDe(diaSemanaElegido)}
              />
            ) : null}
            {rangoOk && !choque && cancha && reglaDelDia ? (
              <Text style={styles.baseTexto}>
                {reglaDe(diaSemanaElegido)
                  ? `Vista previa con el horario del ${nombreDeDia(diaParaPrevisualizar(horarios, diaSemanaElegido))}.`
                  : `La cancha no atiende el ${nombreDeDia(diaSemanaElegido)}.`}
              </Text>
            ) : null}

            {errorHoja ? <NoticeCard tone="warning" icon={AlertTriangle}>{errorHoja}</NoticeCard> : null}

            <Button
              label={editando ? 'Guardar tarifa' : 'Crear tarifa'}
              disabled={!puedeGuardar}
              loading={enviando}
              onPress={guardar}
            />
          </View>
        </ScrollView>
      </Sheet>

      <Sheet
        visible={!!porQuitar}
        onClose={() => setPorQuitar(null)}
        title={porQuitar ? `¿Quitar la tarifa de ${rangoLegible(porQuitar.hora_desde, porQuitar.hora_hasta)}?` : 'Quitar tarifa'}
      >
        <Text style={styles.quitarTexto}>
          {quedaTarifaGeneral(tarifas, porQuitar)
            ? 'Esas horas pasan a la tarifa de todos los días, y las que ella no cubra, al precio base de '
            : 'Esas horas vuelven al precio base de '}
          {cancha ? formatCLP(cancha.precio_hora) : 'la cancha'}{' '}
          desde ya, y quien reserve va a pagar eso. No se deshace: si la quieres de vuelta, hay que
          cargarla otra vez. Las reservas ya hechas mantienen el precio que pagaron.
        </Text>
        {errorQuitar ? (
          <View style={{ marginTop: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{errorQuitar}</NoticeCard>
          </View>
        ) : null}
        <Button
          label="Quitar tarifa"
          variant="destructive"
          style={{ marginTop: 16 }}
          loading={quitando}
          onPress={confirmarQuitar}
        />
        <Button
          label="Mejor no"
          variant="secondary"
          style={{ marginTop: 9 }}
          disabled={quitando}
          onPress={() => setPorQuitar(null)}
        />
      </Sheet>
    </SafeAreaView>
  );
}

/* ── La barra proporcional del día (artboard 4a) ────────────────────────── */

function BarraDelDia({ bloques, tramos, regla }) {
  const total = bloques.length || 1;
  return (
    <View>
      <View style={styles.barra}>
        {tramos.map((t, i) => (
          <View
            key={t.precio}
            style={[
              styles.barraTramo,
              {
                flex: t.bloques / total,
                backgroundColor: i === 0 ? C.shieldBg : C.green,
                borderTopLeftRadius: i === 0 ? 8 : 0,
                borderBottomLeftRadius: i === 0 ? 8 : 0,
                borderTopRightRadius: i === tramos.length - 1 ? 8 : 0,
                borderBottomRightRadius: i === tramos.length - 1 ? 8 : 0,
              },
            ]}
          >
            <Text style={[styles.barraPrecio, i > 0 && { color: C.textOnGreen }]} numberOfLines={1}>
              {formatCLP(t.precio)}
            </Text>
          </View>
        ))}
      </View>
      {regla ? (
        <Text style={styles.barraPie}>
          {String(regla.hora_apertura).slice(0, 5)} a {String(regla.hora_cierre).slice(0, 5)} ·{' '}
          {tramos.map((t) => `${t.bloques} ${t.bloques === 1 ? 'bloque' : 'bloques'} a ${formatCLP(t.precio)}`).join(' y ')}.
        </Text>
      ) : null}
    </View>
  );
}

/* ── Una tarifa de la lista ─────────────────────────────────────────────── */

function FilaTarifa({ tarifa, cancha, regla, onPress, onBorrar }) {
  const esDeUnDia = tarifa.dia_semana !== null && tarifa.dia_semana !== undefined;

  const { dentro } = bloquesDeTarifa({
    horaDesde: tarifa.hora_desde,
    horaHasta: tarifa.hora_hasta,
    horaApertura: regla?.hora_apertura,
    horaCierre: regla?.hora_cierre,
    duracionSlotMin: cancha?.duracion_slot_min,
  });

  const rango = rangoLegible(tarifa.hora_desde, tarifa.hora_hasta);

  // LA TARJETA NO ES EL BOTÓN, lo es su parte izquierda. El basurero vive
  // dentro de la fila, así que dándole el onPress a la tarjeta entera
  // quedaba un botón DENTRO de otro botón: en web eso es marcado inválido y
  // React lo avisa en consola («cannot contain a nested button»). Separando
  // los dos pulsables como hermanos se toca lo mismo y el marcado es válido.
  //
  // La cancha hace lo contrario y también sirve: en CanchasScreen la fila
  // deja de ser pulsable justo cuando aparecen los botones de adentro.
  return (
    <Card>
      <View style={styles.tarifaCabecera}>
        <Pressable
          onPress={onPress}
          disabled={!onPress}
          accessibilityRole="button"
          accessibilityLabel={`Editar la tarifa de ${rango}`}
          style={({ pressed }) => [styles.tarifaEditable, pressed && { opacity: 0.9 }]}
        >
          <View style={{ flex: 1 }}>
            <View style={styles.tarifaTituloFila}>
              <Text style={styles.tarifaRango}>{rango}</Text>
              {esDeUnDia ? (
                <Badge label={DIAS_SEMANA.find((d) => d.dia === tarifa.dia_semana)?.corto || ''} tone="green" />
              ) : (
                <Badge label="Todos los días" tone="neutral" />
              )}
            </View>
            {dentro.length > 0 ? (
              <Text style={styles.tarifaBloques} numberOfLines={2}>
                Bloques que empiezan {dentro.map((h) => h.slice(0, 5)).join(', ')}
              </Text>
            ) : null}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.tarifaPrecio}>{formatCLP(tarifa.precio)}</Text>
          </View>
        </Pressable>
        {onBorrar ? (
          <Pressable
            onPress={onBorrar}
            accessibilityRole="button"
            accessibilityLabel={`Quitar la tarifa de ${rango}`}
            style={({ pressed }) => [{ padding: 4 }, pressed && { opacity: 0.8 }]}
          >
            <Trash2 color={C.textSecondary} size={15} strokeWidth={2.2} />
          </Pressable>
        ) : null}
      </View>
      {esDeUnDia ? (
        <Text style={styles.tarifaManda}>Manda sobre la de todos los días.</Text>
      ) : null}
    </Card>
  );
}

/* ── Vista previa al cargar una tarifa (artboard 4c) ────────────────────── */

function VistaPrevia({ desde, hasta, precio, cancha, regla }) {
  const { dentro, elDelBorde } = bloquesDeTarifa({
    horaDesde: desde,
    horaHasta: hasta,
    horaApertura: regla?.hora_apertura,
    horaCierre: regla?.hora_cierre,
    duracionSlotMin: cancha?.duracion_slot_min,
  });

  if (!regla) {
    return (
      <NoticeCard tone="warning" icon={AlertTriangle}>
        Esta cancha todavía no tiene horario de atención, así que no se puede mostrar qué bloques
        quedan dentro. La tarifa se puede crear igual.
      </NoticeCard>
    );
  }

  return (
    <Card>
      <Text style={styles.previaTitulo}>
        {precio ? `Quedan a ${formatCLP(precio)}` : 'Bloques que quedan dentro'} · {dentro.length}{' '}
        {dentro.length === 1 ? 'bloque' : 'bloques'}
      </Text>
      <View style={styles.chips}>
        {dentro.map((h) => (
          <View key={h} style={styles.chipDentro}>
            <Text style={styles.chipDentroTexto}>{h}</Text>
          </View>
        ))}
        {dentro.length === 0 ? (
          <Text style={styles.previaVacio}>Ningún bloque cae en este rango.</Text>
        ) : null}
      </View>

      {elDelBorde ? (
        <View style={styles.borde}>
          <View style={styles.chipBorde}>
            <Text style={styles.chipBordeTexto}>{elDelBorde}</Text>
          </View>
          <Text style={styles.bordeTexto}>
            El bloque de las {elDelBorde} queda afuera: empieza justo en el borde, así que entra en
            la tarifa siguiente.
          </Text>
        </View>
      ) : null}

      {precio ? (
        <View style={styles.comisionCaja}>
          <View style={styles.comisionFila}>
            <Text style={styles.comisionEtiqueta}>{`Cobras ${precioPorBloque(cancha?.duracion_slot_min)}`}</Text>
            <Text style={styles.comisionMonto}>{formatCLP(precio)}</Text>
          </View>
          <View style={[styles.comisionFila, styles.comisionTotal]}>
            <Text style={styles.comisionEtiquetaFuerte}>Recibes</Text>
            <Text style={[styles.comisionMontoFuerte, { color: C.green }]}>{formatCLP(precio)}</Text>
          </View>
          <Text style={styles.comisionNota}>
            FutFinder no te descuenta nada: el cargo por servicio lo paga el jugador.
          </Text>
        </View>
      ) : null}
    </Card>
  );
}

/* ── Vacío (artboard 4b) ────────────────────────────────────────────────── */

function Vacio({ cancha, regla }) {
  return (
    <Card>
      <Text style={styles.vacioTitulo}>
        {cancha
          ? `${formatCLP(cancha.precio_hora)} ${precioPorBloque(cancha.duracion_slot_min)}, todo el día`
          : 'Precio único'}
      </Text>
      <Text style={styles.vacioSub}>
        Precio base{regla ? `, de ${String(regla.hora_apertura).slice(0, 5)} a ${String(regla.hora_cierre).slice(0, 5)}` : ''}.
      </Text>
      <Text style={styles.vacioTexto}>
        Un martes a las 13:00 no vale lo mismo que un viernes a las 21:00. Baja el precio de las
        horas muertas y llénalas: es dinero que hoy no entra.
      </Text>
      <Text style={styles.vacioPie}>
        Sin tarifas, la cancha se sigue arrendando a su precio base. No se rompe nada.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  errorCampo: { fontFamily: F.semiBold, fontSize: 11.5, color: C.red, marginTop: 7 },
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12,
  },
  headerTitle: { fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  headerSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 110 },

  seccion: { fontFamily: F.extraBold, fontSize: 15, color: C.textPrimary, marginBottom: 12 },

  barra: { flexDirection: 'row', height: 38, gap: 2 },
  barraTramo: { justifyContent: 'center', paddingHorizontal: 9 },
  barraPrecio: { fontFamily: F.extraBold, fontSize: 12, color: C.green },
  barraPie: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, lineHeight: 16.5, marginTop: 10 },

  quitarTexto: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 19 },
  tarifaCabecera: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  tarifaEditable: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  tarifaTituloFila: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tarifaRango: { fontFamily: F.extraBold, fontSize: 15, color: C.textPrimary },
  tarifaBloques: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, lineHeight: 16, marginTop: 5 },
  tarifaPrecio: { fontFamily: F.extraBold, fontSize: 15, color: C.textPrimary },
  tarifaManda: {
    fontFamily: F.medium, fontSize: 11, color: C.textAmber,
    marginTop: 10, paddingTop: 9, borderTopWidth: 1, borderTopColor: C.dividerInner,
  },

  baseTitulo: { fontFamily: F.bold, fontSize: 14.5, color: C.textPrimary },
  baseTexto: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, lineHeight: 17, marginTop: 6 },

  horasFila: { flexDirection: 'row', gap: 12 },

  choque: { borderColor: C.amberBorder, backgroundColor: C.amberSoft },
  choqueTitulo: { fontFamily: F.extraBold, fontSize: 14, color: C.textAmber },
  choqueTexto: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18, marginTop: 7 },

  previaTitulo: { fontFamily: F.extraBold, fontSize: 14, color: C.textPrimary, marginBottom: 10 },
  previaVacio: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chipDentro: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: R.chip,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
  },
  chipDentroTexto: { fontFamily: F.bold, fontSize: 12, color: C.green },
  borde: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginTop: 13 },
  chipBorde: {
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: R.chip,
    borderWidth: 1, borderColor: C.dashedBorderStrong, borderStyle: 'dashed',
  },
  chipBordeTexto: { fontFamily: F.bold, fontSize: 12, color: C.textSecondary },
  bordeTexto: { flex: 1, fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, lineHeight: 16 },

  comisionCaja: {
    marginTop: 14, paddingTop: 13,
    borderTopWidth: 1, borderTopColor: C.dividerInner, gap: 8,
  },
  comisionFila: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  comisionEtiqueta: { flex: 1, fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary },
  comisionMonto: { fontFamily: F.semiBold, fontSize: 13, color: C.textPrimary },
  comisionTotal: { borderTopWidth: 1, borderTopColor: C.dividerInner, paddingTop: 8 },
  comisionEtiquetaFuerte: { flex: 1, fontFamily: F.bold, fontSize: 13.5, color: C.textPrimary },
  comisionMontoFuerte: { fontFamily: F.extraBold, fontSize: 15 },
  comisionNota: { fontFamily: F.medium, fontSize: 11, color: C.textSecondary, lineHeight: 15.5, marginTop: 3 },

  vacioTitulo: { fontFamily: F.extraBold, fontSize: 18, color: C.textPrimary },
  vacioSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 4 },
  vacioTexto: { fontFamily: F.medium, fontSize: 13.5, color: C.textSecondary, lineHeight: 19, marginTop: 13 },
  vacioPie: { fontFamily: F.medium, fontSize: 11.5, color: C.textMuted, lineHeight: 16, marginTop: 12 },
});
