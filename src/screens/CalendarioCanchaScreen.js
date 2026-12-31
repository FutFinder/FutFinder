import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { ArrowLeft, AlertTriangle, Plus, ChevronDown, ChevronUp } from 'lucide-react-native';

import { paleta as C, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Chip, Button, NoticeCard, StickyFooter } from '../components/reservas/ui';
import { Skeleton, SemanaNavegable, BloqueFila } from '../components/reservas/recintoUi';
import { canchasDelRecinto, calendarioDeCancha, agendaDelDia, eliminarBloqueo } from '../services/recinto';
import { estadoDeBloque, reservasFueraDeHorario, organizadorVisible } from '../utils/recintoAgenda';
import { hoyISO, fechaRelativa, enFrase, bloqueYaPaso } from '../utils/recintoPantallas';
import { formatCLP } from '../services/reservasRules';
import useConfirmacion from '../components/useConfirmacion';

/**
 * Calendario del día de una cancha (artboards 1p, 3c y 4e).
 *
 * TRES ESTADOS Y NO CUATRO. Un bloque está libre, reservado por un jugador, u
 * ocupado por el recinto. Un bloque con gente juntando la plata sigue LIBRE:
 * se le agrega el aviso de que hay un grupo armando, pero se puede ocupar y
 * cualquier otro grupo puede llevárselo. Es la regla central del vertical y
 * `estadoDeBloque()` es la que la traduce.
 *
 * El calendario cuelga de la CANCHA y no del recinto porque así está el modelo
 * de datos: horarios, tarifas y bloqueos son todos por cancha. Por eso lo
 * primero de la pantalla es elegir cuál, cuando hay más de una.
 */
export default function CalendarioCanchaScreen({ navigation, route }) {
  const { complejoId, canchaId: canchaInicial } = route.params || {};
  const hoy = hoyISO();
  const { confirmar, dialogo } = useConfirmacion();
  const [canchas, setCanchas] = useState([]);
  const [canchaId, setCanchaId] = useState(canchaInicial || null);
  const [fecha, setFecha] = useState(hoy);
  const [calendario, setCalendario] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  // Un «liberar» fallido iba al `error` de la carga y escondía el calendario
  // entero: va aparte, como aviso sobre la lista.
  const [errorAccion, setErrorAccion] = useState(null);
  // Las horas de hoy que ya terminaron van plegadas: a las 21:00 la lista
  // empezaba con doce filas de la mañana y lo vigente quedaba abajo.
  const [verPasadas, setVerPasadas] = useState(false);

  const [intento, setIntento] = useState(0);
  // Las canchas se piden UNA vez por recinto (y otra si se reintenta). `canchaId` no va en las
  // dependencias a propósito: si fuera, cambiar de cancha con los chips
  // volvería a pedir la lista entera en cada toque.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data, error: err } = await canchasDelRecinto(complejoId);
      if (!vivo) return;
      setCanchas(data || []);
      setError(err?.message || null);
      if (data?.length) setCanchaId((actual) => actual || data[0].id);
      else setCargando(false);
    })();
    return () => { vivo = false; };
  }, [complejoId, intento]);

  // LA RESPUESTA VIEJA NO PISA EL DÍA ELEGIDO (auditoría 2026-12-20). Con
  // dos toques rápidos en la tira de días, la respuesta del primer día podía
  // llegar DESPUÉS de la del segundo y quedar en pantalla con la fecha nueva
  // en el título: «Ocupar» cerraba entonces la hora en la fecha equivocada.
  // Cada petición lleva un número y sólo la última se aplica; además el
  // calendario guarda de qué cancha y fecha es, y sólo se usa si coincide.
  const peticionRef = useRef(0);
  const cargar = useCallback(async () => {
    if (!canchaId) return;
    const n = ++peticionRef.current;
    // Sin `setCargando(true)`: al volver a enfocar el mismo día el esqueleto
    // tapaba lo que ya se veía. Un día o cancha nuevos ya muestran espera
    // porque `vigente` no coincide (ver `enEspera`).
    // La agenda del día va aparte: trae las reservas que quedaron fuera del
    // horario de atención y que ningún bloque mostraría.
    const [{ data, error: err }, { data: agenda, error: errAgenda }] = await Promise.all([
      calendarioDeCancha(canchaId, fecha),
      agendaDelDia(complejoId, fecha),
    ]);
    if (n !== peticionRef.current) return;
    setCalendario(data ? { ...data, agenda, deFecha: fecha, deCancha: canchaId } : null);
    setErrorAccion(errAgenda ? 'No pudimos revisar si hay reservas fuera del horario. Revisa la agenda.' : null);
    setError(err?.message || null);
    setCargando(false);
  }, [complejoId, canchaId, fecha]);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  // Sin cancha elegida lo que falló fue la lista de canchas: se pide de nuevo.
  const refrescar = () => {
    if (canchaId && canchas.length > 0) { cargar(); return; }
    setError(null);
    setCargando(true);
    setIntento((n) => n + 1);
    if (canchaId) cargar();
  };

  const cancha = useMemo(() => canchas.find((k) => k.id === canchaId) || null, [canchas, canchaId]);
  const vigente = calendario && calendario.deFecha === fecha && calendario.deCancha === canchaId
    ? calendario : null;
  // Mientras llega el día recién elegido se muestra cargando, no los bloques
  // del anterior ni un «Cerrado este día» de un instante.
  const enEspera = cargando || (!!canchaId && !vigente && !error);
  const slots = vigente?.slots || [];
  const fueraDeHorario = reservasFueraDeHorario(slots, vigente?.agenda, canchaId);
  // Lo que todavía se puede ocupar: un bloque que ya terminó no tiene sentido
  // cerrarlo, y antes se ofrecía «Ocupar» en las 09:00 a las 21:00.
  const primeroVigente = slots.find((s) => !bloqueYaPaso(fecha, s.hora_fin));
  // Solo se pliega hoy: un día ya pasado entero se mira completo.
  const pasadasDeHoy = fecha === hoy ? slots.filter((s) => bloqueYaPaso(fecha, s.hora_fin)).length : 0;
  const visibles = verPasadas ? slots : slots.slice(pasadasDeHoy);

  // Se pregunta antes: un toque de más borraba una reserva tomada por
  // teléfono sin aviso, y la hora quedaba libre para que otro la tomara.
  const quitar = (bloqueoId) => {
    confirmar(
      '¿Liberar esta hora?',
      'Vuelve a quedar disponible para reservar en FutFinder.',
      async () => {
        setErrorAccion(null);
        const { error: err } = await eliminarBloqueo(bloqueoId);
        if (err) { setErrorAccion(`No pudimos liberar la hora: ${err.message}`); return; }
        cargar();
      },
      { confirmar: 'Liberar', cancelar: 'No' },
    );
  };

  const ocupar = (desde) => {
    // Segunda barrera: nunca ocupar con bloques de otro día u otra cancha.
    if (!vigente || enEspera) return;
    navigation.navigate('OcuparHorario', {
      complejoId,
      canchaId,
      canchaNombre: cancha?.nombre,
      fecha,
      desde,
      slots,
    });
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Calendario</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {[route.params?.nombre, cancha?.nombre].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </View>

      {canchas.length > 1 ? (
        // `flexGrow: 0` es obligatorio: un ScrollView horizontal dentro de una
        // columna se estira a lo alto de todo el espacio libre y se come lo
        // que viene abajo — acá, la tira de días.
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.canchasScroll}
          contentContainerStyle={styles.canchasTira}
        >
          {canchas.map((k) => (
            <Chip
              key={k.id}
              label={k.activa ? k.nombre : `${k.nombre} · inactiva`}
              active={k.id === canchaId}
              onPress={() => setCanchaId(k.id)}
            />
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.semanaWrap}>
        <SemanaNavegable fecha={fecha} onSelect={setFecha} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={refrescar} tintColor={C.green} />}
      >
        {errorAccion && !error ? (
          <View style={{ marginBottom: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{errorAccion}</NoticeCard>
          </View>
        ) : null}
        {error ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={refrescar} />
          </View>
        ) : enEspera ? (
          <View style={{ gap: 9 }}>
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={58} radius={18} />)}
          </View>
        ) : canchas.length === 0 ? (
          <Card>
            <Text style={styles.vacioTitulo}>Este recinto todavía no tiene canchas</Text>
            <Text style={styles.vacioTexto}>
              Sin canchas no hay calendario. Las canchas se cargan desde la administración del recinto.
            </Text>
          </Card>
        ) : slots.length === 0 ? (
          <View style={{ gap: 9 }}>
          <FueraDeHorario reservas={fueraDeHorario} onAbrir={(id) => navigation.navigate('ReservaRecinto', { reservaId: id, complejoId })} />
          <Card>
            <Text style={styles.vacioTitulo}>
              {cancha?.tiene_horario ? 'Cerrado este día' : 'Esta cancha no tiene horario cargado'}
            </Text>
            <Text style={styles.vacioTexto}>
              {cancha?.tiene_horario
                ? `La cancha no atiende ${enFrase(fecha)}. El horario de atención se define por día de la semana.`
                : 'Mientras no tenga horario de atención no se puede reservar ni ocupar ninguna hora.'}
            </Text>
          </Card>
          </View>
        ) : (
          <View style={{ gap: 9 }}>
            <Text style={styles.diaRotulo}>
              {fechaRelativa(fecha)} · {slots[0].hora_inicio} a {slots[slots.length - 1].hora_fin}
              {vigente?.duracion_slot_min ? ` · bloques de ${vigente.duracion_slot_min} min` : ''}
            </Text>
            {pasadasDeHoy > 0 ? (
              <Pressable
                onPress={() => setVerPasadas((v) => !v)}
                style={({ pressed }) => [styles.pasadas, pressed && { opacity: 0.8 }]}
                accessibilityRole="button"
              >
                {verPasadas
                  ? <ChevronUp color={C.textSecondary} size={16} strokeWidth={2.2} />
                  : <ChevronDown color={C.textSecondary} size={16} strokeWidth={2.2} />}
                <Text style={styles.pasadasTexto}>
                  {verPasadas
                    ? 'Ocultar las horas que ya pasaron'
                    : `Ver ${pasadasDeHoy === 1 ? 'la hora que ya pasó' : `las ${pasadasDeHoy} horas que ya pasaron`}`}
                </Text>
              </Pressable>
            ) : null}
            {visibles.map((s, i) => (
              <Slot
                key={s.hora_inicio}
                slot={s}
                anterior={visibles[i - 1]}
                yaPaso={bloqueYaPaso(fecha, s.hora_fin)}
                onOcupar={() => ocupar(s.hora_inicio)}
                onQuitar={quitar}
                onAbrirReserva={(id) => navigation.navigate('ReservaRecinto', { reservaId: id, complejoId })}
              />
            ))}
            <FueraDeHorario reservas={fueraDeHorario} onAbrir={(id) => navigation.navigate('ReservaRecinto', { reservaId: id, complejoId })} />
          </View>
        )}
      </ScrollView>

      {primeroVigente && !enEspera ? (
        <StickyFooter>
          <Button label="Ocupar un horario" icon={Plus} onPress={() => ocupar(primeroVigente.hora_inicio)} />
        </StickyFooter>
      ) : null}
      {dialogo}
    </SafeAreaView>
  );
}

/** Reservas confirmadas que el horario actual ya no cubre. Se juegan igual. */
function FueraDeHorario({ reservas, onAbrir }) {
  if (reservas.length === 0) return null;
  return (
    <View style={{ gap: 9 }}>
      <Text style={styles.diaRotulo}>Reservas fuera del horario de atención</Text>
      {reservas.map((r) => (
        <BloqueFila
          key={r.id}
          hora={r.hora_inicio}
          titulo="Reservada"
          detalle={[organizadorVisible(r), `${r.hora_inicio} a ${r.hora_fin}`].join(' · ')}
          onPress={() => onAbrir(r.id)}
        />
      ))}
    </View>
  );
}

/** Una fila del día. `anterior` sirve para no repetir un bloqueo de varias horas. */
function Slot({ slot, anterior, yaPaso, onOcupar, onQuitar, onAbrirReserva }) {
  const b = estadoDeBloque(slot);
  const precio = slot.precio ? formatCLP(slot.precio) : null;

  if (b.estado === 'bloqueada' && b.bloqueo) {
    const externo = b.bloqueo.tipo === 'externo';
    const continuacion = anterior?.bloqueo?.id === b.bloqueo.id;
    if (continuacion) {
      return (
        <BloqueFila
          hora={slot.hora_inicio}
          titulo={`Sigue lo de las ${b.bloqueo.hora_inicio}`}
          tono="amber"
          continuacion
        />
      );
    }
    return (
      <BloqueFila
        hora={slot.hora_inicio}
        tono="amber"
        titulo={externo
          ? (b.bloqueo.contacto_nombre || 'Reservado por fuera')
          : 'Ocupada por ti'}
        detalle={[
          b.bloqueo.motivo,
          `${b.bloqueo.hora_inicio} a ${b.bloqueo.hora_fin}`,
          externo && b.bloqueo.contacto_telefono ? b.bloqueo.contacto_telefono : null,
        ].filter(Boolean).join(' · ')}
        accion="Quitar"
        onAccion={() => onQuitar(b.bloqueo.id)}
      />
    );
  }

  if (b.estado === 'reservada' && b.reserva) {
    return (
      <BloqueFila
        hora={slot.hora_inicio}
        titulo="Reservada"
        detalle={[
          organizadorVisible(b.reserva),
          b.reserva.medio_pago === 'tarjeta' ? 'pagada con tarjeta' : 'pagada',
          precio,
        ].filter(Boolean).join(' · ')}
        onPress={() => onAbrirReserva(b.reserva.id)}
      />
    );
  }

  if (yaPaso) {
    return <BloqueFila hora={slot.hora_inicio} titulo="Ya pasó" detalle={precio} />;
  }

  return (
    <BloqueFila
      hora={slot.hora_inicio}
      tono="green"
      titulo="Libre"
      detalle={[
        precio,
        // La hora sigue disponible aunque haya gente juntando la plata: el
        // primero que confirma se la lleva.
        b.hayGrupoArmando
          ? `${b.gruposEnCurso} ${b.gruposEnCurso === 1 ? 'grupo está armando' : 'grupos están armando'} — sigue disponible`
          : null,
      ].filter(Boolean).join(' · ')}
      accion="Ocupar"
      onAccion={onOcupar}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 10,
  },
  headerTitle: { fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  headerSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },
  canchasScroll: { flexGrow: 0, flexShrink: 0 },
  canchasTira: { paddingHorizontal: S.screenPadding, gap: 8, paddingBottom: 12, alignItems: 'center' },
  semanaWrap: { paddingHorizontal: S.screenPadding, paddingBottom: 12 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 110 },
  pasadas: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    borderStyle: 'dashed',
  },
  pasadasTexto: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textSecondary },
  diaRotulo: { fontFamily: F.semiBold, fontSize: 12, color: C.textSecondary, marginBottom: 3 },
  vacioTitulo: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  vacioTexto: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 18.5, marginTop: 7 },
});
