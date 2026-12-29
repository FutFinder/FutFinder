import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, Clock } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { IconButton, StickyFooter, SlotHora, NoticeCard, Button } from '../components/reservas/ui';
import { getComplejoById, getDisponibilidad } from '../services/reservas';
import { formatCLP, buildFechaOptions, fechaLabel, addMinutesToHora } from '../services/reservasRules';
import BarraDelPartido from '../components/reservas/BarraDelPartido';
import { horaLibreMasCercana } from '../utils/canchaDelDesafio';
import { irAPestana } from '../utils/navigation';
import { DIAS_A_OFRECER } from '../utils/cuandoReservar';
import { hoyISO, desdeISO } from '../utils/recintoPantallas';


const ANCHO_FECHA = 62;
const SEPARACION_FECHAS = 9;
const PASO_FECHA = ANCHO_FECHA + SEPARACION_FECHAS;

/** Pantalla 7 del handoff `Reservas.dc.html`: elegir fecha y horario. */
export default function FechaHoraScreen({ navigation, route }) {
  // `fecha` y `cercaDe` llegan desde el chat de un desafío cuando el
  // horario conversado se ocupó: se abre ESE día, marcando la hora libre más
  // cercana, en vez de hoy a la primera hora.
  const { complejoId, canchaId, fecha: fechaInicial = null, cercaDe = null } = route.params || {};
  // Abierta sin recinto (enlace roto o recarga sin parámetros) no hay nada
  // que pedir: se dice y se ofrece salir, en vez de «undefined» y una grilla
  // vacía que parece un recinto sin horarios.
  const sinDatos = !complejoId;
  const [complejo, setComplejo] = useState(null);
  const [horas, setHoras] = useState([]);
  // Distingue «este día no tiene horario» de «hoy ya se acabó»: son dos
  // pantallas vacías por motivos muy distintos.
  const [todasPasaron, setTodasPasaron] = useState(false);
  const [loading, setLoading] = useState(true);
  // Sin red no se puede afirmar que el recinto desapareció ni que no tiene horas.
  const [errorCarga, setErrorCarga] = useState(false);

  // Si el día del partido queda fuera de los días desde hoy, la lista
  // parte dos días antes de él (nunca antes de hoy) para que aparezca.
  const fechas = useMemo(() => {
    // Hoy es el de Chile, no el del teléfono.
    const hoy = desdeISO(hoyISO());
    const desdeHoy = buildFechaOptions(hoy, DIAS_A_OFRECER);
    if (!fechaInicial || desdeHoy.some((f) => f.iso === fechaInicial)) return desdeHoy;
    const [a, m, d] = String(fechaInicial).split('-').map(Number);
    const inicio = new Date(a, m - 1, d - 2);
    return Number.isNaN(inicio.getTime()) || inicio <= hoy ? desdeHoy : buildFechaOptions(inicio, DIAS_A_OFRECER, { primeraEsHoy: false });
  }, [fechaInicial]);
  const [fechaIdx, setFechaIdx] = useState(() => {
    const i = fechaInicial ? fechas.findIndex((f) => f.iso === fechaInicial) : -1;
    return i >= 0 ? i : 0;
  });
  const [horaIdx, setHoraIdx] = useState(null);
  // Con dos semanas en la tira, el día que ya viene elegido («¿Cuándo?» o el
  // partido de un desafío) puede nacer fuera de la vista. Sólo al abrir: después
  // la tira es de quien la mueve.
  const tiraRef = useRef(null);
  const tiraUbicada = useRef(false);
  const ubicarTira = () => {
    if (tiraUbicada.current) return;
    tiraUbicada.current = true;
    if (fechaIdx > 1) tiraRef.current?.scrollTo({ x: (fechaIdx - 1) * PASO_FECHA, animated: false });
  };

  // La disponibilidad se vuelve a pedir CADA VEZ que cambia la fecha. Con los
  // datos de ejemplo daba lo mismo —la grilla era siempre la misma— pero
  // contra la base cada día tiene sus reservas y sus bloqueos.
  //
  // Token de la carga vigente: tocar varios días seguido rápido dispara
  // varios `load()` a la vez, y sin esto la respuesta de un día más lento
  // podía llegar DESPUÉS que la del día elegido después y pisar la grilla
  // con la disponibilidad de un día que ya no es el seleccionado.
  const loadTokenRef = useRef(0);
  const cargandoRef = useRef(false);
  const load = useCallback(async () => {
    if (sinDatos) { setLoading(false); return; }
    const token = ++loadTokenRef.current;
    cargandoRef.current = true;
    setLoading(true);
    // Sin cancha en los parámetros (enlace incompleto) se usa la primera del
    // recinto, la misma que muestra la cabecera: antes se pedía la
    // disponibilidad de `undefined` y la grilla salía vacía.
    let c;
    let disp;
    let eRecinto;
    let eHoras;
    if (canchaId) {
      [{ data: c, error: eRecinto }, { data: disp, error: eHoras }] = await Promise.all([
        getComplejoById(complejoId),
        getDisponibilidad(canchaId, fechas[fechaIdx].iso),
      ]);
    } else {
      ({ data: c, error: eRecinto } = await getComplejoById(complejoId));
      const primera = c?.canchas?.[0]?.id;
      if (primera) ({ data: disp, error: eHoras } = await getDisponibilidad(primera, fechas[fechaIdx].iso));
    }
    if (token !== loadTokenRef.current) return;
    cargandoRef.current = false;
    setErrorCarga(!!(eRecinto || eHoras));
    setComplejo(c);
    // LAS HORAS QUE YA PASARON NO SE MUESTRAN. Mostrarlas tachadas sería
    // media pantalla de ruido sobre algo que nadie puede elegir, y con la
    // etiqueta de no-disponible parecería que el recinto está copado
    // cuando en realidad el día se acabó (migración 97).
    const delDia = (disp?.horas || []).filter((h) => !h.pasada);
    setHoras(delDia);
    setTodasPasaron((disp?.horas || []).length > 0 && delDia.length === 0);
    const enElDiaConversado = cercaDe && fechas[fechaIdx].iso === fechaInicial;
    const marcada = enElDiaConversado
      ? horaLibreMasCercana(delDia, cercaDe)
      : delDia.findIndex((h) => h.disponible);
    setHoraIdx(marcada >= 0 ? marcada : null);
    setLoading(false);
  }, [complejoId, canchaId, fechas, fechaIdx, fechaInicial, cercaDe, sinDatos]);

  useEffect(() => { load(); }, [load]);

  // AL VOLVER (del Resumen, típicamente tras «otro grupo tomó esa hora») la
  // disponibilidad se vuelve a pedir en silencio: antes la hora tomada seguía
  // ofrecida y marcada, con «Continuar» activo hacia un pago que iba a fallar.
  // Se conserva la hora elegida si sigue libre; si no, se suelta.
  const primerFoco = useRef(true);
  // La hora elegida, en ref: `refrescar` no puede depender de la selección o
  // `useFocusEffect` volvería a correr con cada toque.
  const elegidaRef = useRef(null);
  const complejoRef = useRef(null);
  complejoRef.current = complejo;
  elegidaRef.current = horaIdx != null ? horas[horaIdx]?.hora ?? null : null;
  const refrescar = useCallback(async () => {
    // Con una carga en curso no hay nada que refrescar, y tomarle el turno la
    // descartaba sin que nadie apagara `loading`.
    if (sinDatos || cargandoRef.current) return;
    const id = canchaId || complejoRef.current?.canchas?.[0]?.id;
    if (!id) return;
    const token = ++loadTokenRef.current;
    const { data: disp, error } = await getDisponibilidad(id, fechas[fechaIdx].iso);
    if (token !== loadTokenRef.current || error || !disp) return;
    const delDia = (disp.horas || []).filter((h) => !h.pasada);
    setTodasPasaron((disp.horas || []).length > 0 && delDia.length === 0);
    const elegida = elegidaRef.current;
    const i = elegida ? delDia.findIndex((h) => h.hora === elegida) : -1;
    setHoras(delDia);
    setHoraIdx(i >= 0 && delDia[i].disponible ? i : null);
  }, [sinDatos, canchaId, fechas, fechaIdx]);
  // SÓLO AL VOLVER, y por eso va en ref y sin dependencias: con `[refrescar]`
  // corría también al cambiar de día, le quitaba el turno a `load` y la
  // pantalla quedaba girando para siempre (2026-12-20 a 2026-12-29).
  const refrescarRef = useRef(refrescar);
  refrescarRef.current = refrescar;
  useFocusEffect(useCallback(() => {
    if (primerFoco.current) { primerFoco.current = false; return; }
    refrescarRef.current();
  }, []));

  // Sin recinto tras cargar: lo despublicaron o ya no existe (la 230/231 hacen
  // que ya no se vea). Antes quedaba la grilla vacía, sin una palabra.
  const recintoPerdido = !sinDatos && !loading && !complejo;
  if (sinDatos || recintoPerdido || (errorCarga && !loading)) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
          <Text style={[styles.headerTitle, { flex: 1 }]}>Fecha y horario</Text>
        </View>
        <View style={{ padding: 20, gap: 12 }}>
          <NoticeCard tone="warning">
            {errorCarga
              ? 'No pudimos cargar los horarios. Revisa tu conexión e inténtalo de nuevo.'
              : sinDatos
              ? 'No encontramos el recinto de esta reserva. Vuelve a elegirlo desde Reservas.'
              : 'Este recinto ya no está disponible. Elige otro desde Reservas.'}
          </NoticeCard>
          {errorCarga ? <Button label="Reintentar" onPress={load} /> : null}
          <Button
            label="Ir a Reservas"
            variant={errorCarga ? 'secondary' : 'primary'}
            onPress={() => irAPestana(navigation, 'ReservasTab')}
          />
        </View>
      </SafeAreaView>
    );
  }

  // Al cambiar de día se quedan la cabecera y la tira: sólo esperan las horas.
  if (loading && !complejo) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.center}>
          <ActivityIndicator color={C.green} />
        </View>
      </SafeAreaView>
    );
  }

  const cancha = (complejo?.canchas || []).find((k) => k.id === canchaId) || complejo?.canchas?.[0] || null;
  const dispCount = horas.filter((h) => h.disponible).length;
  // Mientras carga, las horas en memoria son las del día anterior.
  const horaSel = !loading && horaIdx != null ? horas[horaIdx] : null;
  // El término lo dice el propio bloque: la duración es de la cancha, no algo
  // que el jugador elija.
  const horaFin = horaSel ? (horaSel.horaFin || addMinutesToHora(horaSel.hora, cancha?.duracionSlotMin || 60)) : null;
  const fechaTxt = fechaLabel(fechas[fechaIdx]);

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Fecha y horario</Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>{complejo?.nombre} · {cancha?.nombre}</Text>
        </View>
      </View>
      <BarraDelPartido navigation={navigation} />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Text style={styles.sectionLabel}>FECHA</Text>
        <ScrollView
          ref={tiraRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: SEPARACION_FECHAS }}
          onContentSizeChange={ubicarTira}
        >
          {fechas.map((f, i) => {
            const on = i === fechaIdx;
            return (
              <Pressable
                key={f.iso}
                onPress={() => setFechaIdx(i)}
                accessibilityRole="button"
                accessibilityLabel={fechaLabel(f)}
                accessibilityState={{ selected: on }}
                style={[styles.fechaPill, on && styles.fechaPillOn]}
              >
                <Text style={[styles.fechaDow, on && styles.fechaDowOn]}>{f.dow}</Text>
                <Text style={[styles.fechaNum, on && styles.fechaNumOn]}>{f.num}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.rowBetween}>
          <Text style={styles.sectionLabel}>HORARIOS DISPONIBLES</Text>
          {!loading && horas.length > 0 ? (
            <Text style={styles.dispCount}>{dispCount} de {horas.length} libres</Text>
          ) : null}
        </View>

        {loading ? (
          <View style={{ paddingVertical: 34 }}>
            <ActivityIndicator color={C.green} />
          </View>
        ) : todasPasaron ? (
          <View style={{ marginTop: 6 }}>
            <NoticeCard tone="info" icon={Clock}>
              Por hoy ya no quedan horas. Elige otro día arriba.
            </NoticeCard>
          </View>
        ) : horas.length === 0 ? (
          <View style={{ marginTop: 6 }}>
            <NoticeCard tone="info" icon={Clock}>
              La cancha no atiende este día. Elige otro arriba.
            </NoticeCard>
          </View>
        ) : null}

        <View style={styles.slotsGrid}>
          {(loading ? [] : horas).map((h, i) => (
            <SlotHora
              key={h.hora}
              hora={h.hora}
              precioTexto={h.precio ? formatCLP(h.precio) : null}
              disponible={h.disponible}
              seleccionado={i === horaIdx}
              onPress={() => setHoraIdx(i)}
            />
          ))}
        </View>

        {!loading && horas.length > 0 ? <View style={styles.legendRow}>
          <Legend color={C.surface} border={C.border} label="Disponible" />
          <Legend color={C.green} label="Seleccionado" />
          <Legend color={C.bg} border={C.dashedBorder} punteado label="Reservada" />
        </View> : null}
      </ScrollView>

      {horaSel ? (
        <StickyFooter>
          <View style={styles.footerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.resumenHora}>{horaSel.hora} – {horaFin}</Text>
              <Text style={styles.resumenFecha} numberOfLines={1}>
                {fechaTxt} · {horaSel.precio ? formatCLP(horaSel.precio) : ''}
              </Text>
            </View>
            <Pressable
              onPress={() => navigation.navigate('Resumen', {
                complejoId,
                canchaId: cancha?.id,
                fecha: fechas[fechaIdx].iso,
                fechaLabel: fechaTxt,
                horaInicio: horaSel.hora,
                horaFin,
                precioBloque: horaSel.precio,
              })}
              accessibilityRole="button"
              style={({ pressed }) => [styles.continuarBtn, pressed && { opacity: 0.9 }]}
            >
              <Text style={styles.continuarText}>Continuar</Text>
            </Pressable>
          </View>
        </StickyFooter>
      ) : null}
    </SafeAreaView>
  );
}

function Legend({ color, border, punteado, label }) {
  return (
    <View style={styles.legendItem}>
      <View style={[
        styles.legendSwatch,
        { backgroundColor: color, borderColor: border || color },
        // El punteado es la señal que distingue lo no disponible, así que la
        // leyenda tiene que mostrarlo también o explica otra cosa.
        punteado && { borderStyle: 'dashed' },
      ]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },
  headerSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },

  scroll: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 120 },
  sectionLabel: { fontFamily: F.bold, fontSize: 11, letterSpacing: 1.5, color: C.textSecondary, marginBottom: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 28 },
  dispCount: { fontFamily: F.semiBold, color: C.textSecondary, fontSize: 12 },

  fechaPill: {
    width: ANCHO_FECHA, height: 76, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: C.surface, borderWidth: 1, borderColor: C.border,
  },
  fechaPillOn: { backgroundColor: C.green, borderColor: C.green },
  fechaDow: { fontFamily: F.extraBold, fontSize: 10, letterSpacing: 1, color: C.textSecondary },
  fechaDowOn: { color: 'rgba(6,19,10,0.7)' },
  fechaNum: { fontFamily: F.extraBold, fontSize: 19, color: C.textPrimary },
  fechaNumOn: { color: C.textOnGreen },


  slotsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 },

  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 18 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  legendSwatch: { width: 10, height: 10, borderRadius: 3, borderWidth: 1 },
  legendText: { fontFamily: F.semiBold, color: C.textSecondary, fontSize: 11.5 },

  footerRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  resumenHora: { fontFamily: F.bold, color: C.textPrimary, fontSize: 13 },
  resumenFecha: { fontFamily: F.medium, color: C.textSecondary, fontSize: 11.5, marginTop: 3 },
  continuarBtn: {
    height: 54, paddingHorizontal: 26, borderRadius: 17, backgroundColor: C.green,
    alignItems: 'center', justifyContent: 'center',
  },
  continuarText: { fontFamily: F.extraBold, color: C.textOnGreen, fontSize: 16 },
});
