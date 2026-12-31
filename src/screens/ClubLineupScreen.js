import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  Image,
  ScrollView,
  ActivityIndicator,
  PanResponder,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeft, Shield } from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
  alfa,
} from '../theme/colors';
import { etiquetaPosiciones } from '../utils/playerMeta';
import { haceCuanto } from '../utils/tiempoRelativo.js';
import {
  F7,
  formacionesDe,
  modoInicialDeClub,
  MODOS,
  layoutSlots,
  fitsForMember,
  autocompletarAsignaciones,
  asignacionesVigentes,
  conservarAsignaciones,
  hayCambiosSinGuardar,
  resumenAutocompletar,
  zoneLabel,
} from '../utils/formacionClub';
import useConfirmacion from '../components/useConfirmacion';
import EmptyStateCard from '../components/ds/EmptyStateCard';
import { getCurrentUser } from '../services/auth';
import { getClubById, listMembers } from '../services/clubs';
import { getClubLineup, saveClubLineup } from '../services/clubLineup';
import { getMisPermisosEnClub } from '../services/clubPermissions';

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/**
 * Alineación del club (migraciones 92/93): un tablero por club, no por
 * partido. Admin y capitán arman la formación tocando un integrante de la
 * banca y después el puesto (o tocando un puesto ocupado para devolverlo a
 * la banca), y además pueden ARRASTRAR un puesto por la cancha para
 * reubicarlo a mano — eso vuelve la alineación «personalizada» y recalcula
 * la etiqueta del puesto según la zona donde queda (un mediocampista
 * arrastrado al fondo pasa a ser DFC de verdad, no un MC mal puesto). El
 * resto del club sólo la ve.
 *
 * «Personalizada» se avisa una sola vez, al momento en que deja de ser una
 * formación establecida — no en cada arrastre siguiente — porque lo que
 * importa comunicar es el cambio de estado, no cada micro-ajuste.
 *
 * ES DEL CLUB, NO DE UN PARTIDO, Y HAY QUE DECIRLO. `club_lineups` no tiene
 * `match_id`: esto es el once base del club y no inscribe a nadie en ninguna
 * nómina. La pantalla se abría sin nombrar el club ni el alcance, así que
 * parecía que se estaba armando el equipo de un encuentro concreto.
 *
 * Y LA INSTRUCCIÓN VISIBLE ERA LA DEL GESTO AVANZADO. La única línea de
 * ayuda explicaba arrastrar puestos; cómo ubicar a alguien —tocar la banca y
 * después el puesto— no estaba escrito en ninguna parte, que es justo lo
 * primero que hay que descubrir.
 */
export default function ClubLineupScreen({ navigation, route }) {
  const { clubId } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [club, setClub] = useState(null);
  const [members, setMembers] = useState([]);
  const [me, setMe] = useState(null);
  const [lineup, setLineup] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);

  // Estado editable, sólo lo usa quien puede guardar.
  const [modo, setModo] = useState(7);
  const [formacion, setFormacion] = useState(F7[0]);
  const [asignaciones, setAsignaciones] = useState({});
  const [picked, setPicked] = useState(null);
  const [custom, setCustom] = useState({}); // puesto → {left, top, label} arrastrado a mano
  const [personalizado, setPersonalizado] = useState(false);
  const [misPermisos, setMisPermisos] = useState(null);
  // Lo último que se vació con «Limpiar», para poder devolverlo. Se descarta
  // en cuanto el aviso desaparece: un deshacer que sigue vivo cinco minutos
  // después deshace algo que ya nadie recuerda haber hecho.
  const [deshacerLimpiar, setDeshacerLimpiar] = useState(null);
  const { confirmar, dialogo } = useConfirmacion();

  const flash = useCallback((msg) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => {
      setToast('');
      setDeshacerLimpiar(null);
    }, 4200);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const [errorCarga, setErrorCarga] = useState(false);
  const load = useCallback(async () => {
    const user = await getCurrentUser();
    const myId = user?.id || null;
    setMe(myId);

    const [{ data: c, error: eClub }, { data: ms, error: eMs }, { data: lu, error: eLu }] = await Promise.all([
      getClubById(clubId),
      listMembers(clubId),
      getClubLineup(clubId),
    ]);
    // Sin el club (o sin saber qué alineación hay) no se dibuja nada: antes el
    // spinner quedaba para siempre, o salía la formación por defecto como si
    // no hubiera alineación y guardar fallaba con «Alguien más guardó…».
    // Sin la nómina no se sabe si soy del club: tampoco se afirma que no.
    if (eClub || !c || eMs || eLu) {
      setErrorCarga(true);
      setLoading(false);
      return;
    }
    setErrorCarga(false);
    setClub(c);
    setMembers(ms || []);
    setLineup(lu);

    if ((ms || []).some((m) => m.user_id === myId)) {
      const { data: permisos } = await getMisPermisosEnClub(clubId);
      setMisPermisos(permisos?.permisos || null);
    } else {
      setMisPermisos(null);
    }

    if (lu) {
      setModo(lu.modo);
      setFormacion(lu.formacion);
      setAsignaciones(lu.asignaciones || {});
      setCustom(lu.puestos_personalizados || {});
      setPersonalizado(!!lu.personalizado);
    } else {
      const modoInicial = modoInicialDeClub(c?.modalidad);
      setModo(modoInicial);
      setFormacion(formacionesDe(modoInicial)[0]);
      setAsignaciones({});
      setCustom({});
      setPersonalizado(false);
    }
    setPicked(null);
    setLoading(false);
  }, [clubId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const miMembresia = members.find((m) => m.user_id === me);
  // Delegable (migración 119): el default sigue siendo sólo capitán, pero
  // el admin puede conceder o quitar `lineup` a cualquier rol o integrante.
  const canEdit = miMembresia?.rol === 'admin' || !!misPermisos?.lineup;

  const membersById = useMemo(() => new Map(members.map((m) => [m.member_id, m])), [members]);
  const baseSlots = useMemo(() => layoutSlots(formacion), [formacion]);
  const slots = useMemo(
    () => baseSlots.map((s) => (custom[s.key] ? { ...s, ...custom[s.key] } : s)),
    [baseSlots, custom]
  );
  /**
   * Las asignaciones que quedan en pie con la nómina de ahora.
   *
   * Un integrante expulsado seguía dentro del JSON guardado: el tablero lo
   * dibujaba vacío —el render busca al integrante— pero el contador y la
   * búsqueda de puestos libres sólo miraban la clave, así que decía «7/7» con
   * un puesto vacío y «no queda banca» con gente en la banca. Todo lo que
   * cuenta puestos usa esta lista, que aplica la MISMA regla que el dibujo.
   */
  const asignacionesVivas = useMemo(
    () => asignacionesVigentes(asignaciones, members),
    [asignaciones, members]
  );
  const assignedIds = useMemo(() => new Set(Object.values(asignacionesVivas)), [asignacionesVivas]);
  const bench = useMemo(
    () => members.filter((m) => !assignedIds.has(m.member_id)),
    [members, assignedIds]
  );
  const placedCount = Object.keys(asignacionesVivas).length;

  /**
   * ¿Hay trabajo que se perdería al salir?
   *
   * Lo guardado se compara YA DEPURADO con `asignacionesVigentes()`: si no,
   * un integrante expulsado hace meses bastaría para declarar cambios en
   * cuanto se abre la pantalla, y una advertencia que salta siempre se
   * aprende a ignorar. La regla se prueba en `formacionClub`.
   */
  const hayCambios = useMemo(() => {
    if (!canEdit) return false;
    return hayCambiosSinGuardar(
      { modo, formacion, personalizado, asignaciones: asignacionesVivas, custom },
      lineup
        ? {
            modo: lineup.modo,
            formacion: lineup.formacion,
            personalizado: !!lineup.personalizado,
            asignaciones: asignacionesVigentes(lineup.asignaciones || {}, members),
            custom: lineup.puestos_personalizados || {},
          }
        : null
    );
  }, [canEdit, modo, formacion, personalizado, asignacionesVivas, custom, lineup, members]);
  const pickedMember = picked ? membersById.get(picked) : null;
  const fits = pickedMember ? fitsForMember(pickedMember) : [];

  // Refs "instantánea" para que los gestos de arrastre (creados una sola
  // vez por puesto) lean siempre el valor más reciente sin quedar pegados
  // al closure del render en que nacieron.
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const customizadoRef = useRef(personalizado);
  customizadoRef.current = personalizado;
  const pitchSizeRef = useRef({ width: 0, height: 0 });
  const slotPosRef = useRef({});
  slotPosRef.current = Object.fromEntries(slots.map((s) => [s.key, { left: s.left, top: s.top }]));
  const tapActionRef = useRef(() => {});
  const respondersRef = useRef(new Map());

  const place = (slotKey, memberId) => {
    setAsignaciones((prev) => {
      const next = {};
      Object.keys(prev).forEach((k) => {
        if (prev[k] !== memberId) next[k] = prev[k];
      });
      next[slotKey] = memberId;
      return next;
    });
    setPicked(null);
  };

  const onSlotPress = (slot, occupant) => {
    if (!canEdit) return;
    if (occupant) {
      setAsignaciones((prev) => {
        const next = { ...prev };
        delete next[slot.key];
        return next;
      });
      if (picked === occupant.member_id) setPicked(null);
      return;
    }
    if (picked) place(slot.key, picked);
  };

  tapActionRef.current = (slotKey) => {
    const slot = slots.find((s) => s.key === slotKey);
    if (!slot) return;
    const occupant = asignacionesVivas[slotKey]
      ? membersById.get(asignacionesVivas[slotKey]) || null
      : null;
    onSlotPress(slot, occupant);
  };

  /** Un `PanResponder` por puesto, creado una sola vez y cacheado por clave. */
  const getResponder = (slotKey) => {
    if (respondersRef.current.has(slotKey)) return respondersRef.current.get(slotKey);
    let drag = null;
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => canEditRef.current,
      onMoveShouldSetPanResponder: (evt, g) =>
        canEditRef.current && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const cur = slotPosRef.current[slotKey] || { left: 50, top: 50 };
        drag = { startLeft: cur.left, startTop: cur.top, wasCustomized: customizadoRef.current, moved: false };
      },
      onPanResponderMove: (evt, g) => {
        if (!drag) return;
        const { width, height } = pitchSizeRef.current;
        if (!width || !height) return;
        if (!drag.moved && (Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4)) drag.moved = true;
        if (!drag.moved) return;
        const left = clamp(drag.startLeft + (g.dx / width) * 100, 6, 94);
        const top = clamp(drag.startTop + (g.dy / height) * 100, 5, 95);
        const label = zoneLabel(left, top);
        setCustom((prev) => ({ ...prev, [slotKey]: { left, top, label } }));
        setPersonalizado(true);
      },
      onPanResponderRelease: () => {
        if (!drag) return;
        const { moved, wasCustomized } = drag;
        drag = null;
        if (!moved) {
          tapActionRef.current(slotKey);
          return;
        }
        // Sólo se avisa la PRIMERA vez que una formación establecida pasa a
        // ser personalizada — no en cada arrastre siguiente.
        if (!wasCustomized) flash('Alineación personalizada');
      },
      onPanResponderTerminate: () => {
        drag = null;
      },
    });
    respondersRef.current.set(slotKey, responder);
    return responder;
  };

  const onBenchPress = (member) => {
    if (!canEdit) return;
    setPicked((prev) => (prev === member.member_id ? null : member.member_id));
  };

  /**
   * Pasar el tablero a otra formación sin tirar el trabajo.
   *
   * ANTES VACIABA TODO SIN PREGUNTAR: tocar un chip para ver cómo quedaría un
   * 3-2-1 borraba las siete asignaciones. Ahora cada jugador conserva su
   * puesto si la formación nueva lo tiene, y quien se queda sin puesto
   * equivalente vuelve a la banca — donde de verdad queda— y se dice cuántos
   * son. La regla la decide `conservarAsignaciones()`, que está probada.
   *
   * Los puestos arrastrados a mano sí se sueltan: son coordenadas de OTRA
   * disposición de la cancha y conservarlas dejaría la formación nueva
   * dibujada con la silueta de la anterior.
   */
  const aplicarFormacion = (nuevoModo, f) => {
    const slotsNuevos = layoutSlots(f);
    const conservadas = conservarAsignaciones(asignacionesVivas, slots, slotsNuevos);
    const antes = Object.keys(asignacionesVivas).length;
    const despues = Object.keys(conservadas).length;

    setModo(nuevoModo);
    setFormacion(f);
    setAsignaciones(conservadas);
    setCustom({});
    setPersonalizado(false);
    setPicked(null);
    setDeshacerLimpiar(null);
    respondersRef.current.clear();

    const sueltos = antes - despues;
    if (sueltos > 0) {
      flash(
        sueltos === 1
          ? '1 jugador volvió a la banca'
          : `${sueltos} jugadores volvieron a la banca`
      );
    }
  };

  const cambiarModo = (nuevoModo) => {
    if (!canEdit || nuevoModo === modo) return;
    aplicarFormacion(nuevoModo, formacionesDe(nuevoModo)[0]);
  };

  const cambiarFormacion = (f) => {
    if (!canEdit || (f === formacion && !personalizado)) return;
    aplicarFormacion(modo, f);
  };

  const quitarPersonalizacion = () => {
    setCustom({});
    setPersonalizado(false);
    respondersRef.current.clear();
  };

  /**
   * Autocompletar dice lo que PASÓ, no lo que se pretendía.
   *
   * Con un integrante y siete puestos el contador quedaba en 1/7 y el aviso
   * decía «Alineación completada». Y la cancha llena y la banca vacía —dos
   * situaciones opuestas— compartían el texto «No queda banca disponible».
   * Las tres cuentas se calculan de verdad y `resumenAutocompletar()` las
   * redacta.
   */
  const onAutocompletar = () => {
    // Un puesto cuyo integrante ya no está en el club está LIBRE, aunque su
    // clave siga en el JSON guardado.
    const libres = slots.filter((s) => !asignacionesVivas[s.key]);
    const nuevas = libres.length > 0 && bench.length > 0
      ? autocompletarAsignaciones(libres, bench)
      : {};
    const ubicados = Object.keys(nuevas).length;

    if (ubicados > 0) {
      setAsignaciones({ ...asignacionesVivas, ...nuevas });
      setPicked(null);
      setDeshacerLimpiar(null);
    }

    flash(
      resumenAutocompletar({
        puestosLibres: libres.length,
        jugadoresEnBanca: bench.length,
        ubicados,
      }).mensaje
    );
  };

  /** Vaciar el tablero se puede deshacer: es un botón fácil de pulsar sin querer. */
  const onLimpiar = () => {
    if (Object.keys(asignacionesVivas).length === 0) {
      flash('El tablero ya está vacío');
      return;
    }
    setDeshacerLimpiar(asignacionesVivas);
    setAsignaciones({});
    setPicked(null);
    flash('Tablero vaciado');
  };

  const onDeshacerLimpiar = () => {
    if (!deshacerLimpiar) return;
    setAsignaciones(deshacerLimpiar);
    setDeshacerLimpiar(null);
    clearTimeout(toastTimer.current);
    setToast('');
  };

  /**
   * Guarda y devuelve si lo consiguió.
   *
   * El booleano lo necesita «Guardar y salir» del aviso de cambios sin
   * guardar: si el guardado choca con otra edición, hay que quedarse en la
   * pantalla con la alineación real delante, no salir creyendo que se guardó.
   */
  const onGuardar = async () => {
    setSaving(true);
    const { data, error } = await saveClubLineup(clubId, {
      modo,
      formacion,
      personalizado,
      // Se guarda lo vigente: si no, el id del expulsado vuelve al JSON y el
      // problema renace en la próxima carga.
      asignaciones: asignacionesVivas,
      puestosPersonalizados: custom,
      expectedUpdatedAt: lineup?.updated_at ?? null,
    });
    setSaving(false);
    if (error) {
      if (error.conflict) {
        // No se guardó nada: recargamos para que la pantalla muestre la
        // alineación real antes de que el admin decida qué hacer, en vez de
        // dejarlo mirando su versión vieja con el error encima.
        await load();
      }
      flash(error.message || 'No se pudo guardar');
      return false;
    }
    setLineup(data);
    setDeshacerLimpiar(null);
    flash(`Alineación ${personalizado ? 'personalizada' : formacion} guardada`);
    return true;
  };

  /**
   * Salir con cambios sin guardar pregunta antes.
   *
   * `beforeRemove` cubre las TRES formas de salir —el botón de la pantalla,
   * el gesto del sistema y el botón físico de Android—, así que no hace falta
   * envolver cada una por su cuenta.
   *
   * Los valores viajan por ref porque el oyente se registra una vez y, con
   * ellos en las dependencias, se volvería a suscribir en cada toque del
   * tablero.
   */
  const hayCambiosRef = useRef(hayCambios);
  hayCambiosRef.current = hayCambios;
  const guardarRef = useRef(onGuardar);
  guardarRef.current = onGuardar;
  const saliendoRef = useRef(false);

  useEffect(() => {
    const quitar = navigation.addListener('beforeRemove', (e) => {
      if (!hayCambiosRef.current || saliendoRef.current) return;
      e.preventDefault();
      const salir = () => {
        saliendoRef.current = true;
        navigation.dispatch(e.data.action);
      };
      confirmar(
        'Tienes cambios sin guardar',
        'Si sales ahora, la alineación vuelve a la última guardada.',
        salir,
        {
          confirmar: 'Salir sin guardar',
          alternativa: {
            label: 'Guardar y salir',
            // Sólo sale si el guardado salió bien: con un choque de
            // ediciones hay que quedarse a mirar la alineación real.
            onPress: async () => {
              if (await guardarRef.current()) salir();
            },
          },
          cancelar: 'Seguir editando',
        }
      );
    });
    return quitar;
  }, [navigation, confirmar]);

  if (loading || !club) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.header}>
          <Pressable
            onPress={() => navigation.goBack()}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Volver"
            style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}
          >
            <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
          </Pressable>
        </View>
        {errorCarga && !loading ? (
          <View style={{ padding: 20 }}>
            <EmptyStateCard
              title="No pudimos cargar la alineación"
              subtitle="Revisa tu conexión y vuelve a intentarlo"
              actionLabel="Reintentar"
              onAction={() => {
                setLoading(true);
                load();
              }}
            />
          </View>
        ) : (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={C.green} />
          </View>
        )}
      </SafeAreaView>
    );
  }

  const soyIntegrante = Boolean(miMembresia);
  const formacionMostrada = (esPersonalizado, base) =>
    esPersonalizado ? `Personalizado · base ${base}` : base;

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={({ pressed }) => [styles.iconBtn, pressed && styles.iconBtnPressed]}
        >
          <ArrowLeft color={C.textPrimary} size={18} strokeWidth={2.2} />
        </Pressable>
        <View style={styles.headerTitles}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Alineación
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {/* EL NOMBRE DEL CLUB VA SIEMPRE: quien administra dos clubes no
                tenía cómo saber cuál de los dos estaba editando. */}
            {canEdit
              ? `${placedCount}/${slots.length} · ${formacionMostrada(personalizado, formacion)} · ${club.nombre}`
              : lineup
                ? `${formacionMostrada(lineup.personalizado, lineup.formacion)} · ${club.nombre}`
                : club.nombre}
          </Text>
        </View>
        {canEdit && (
          <Pressable
            onPress={onGuardar}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel="Guardar la alineación"
            style={({ pressed }) => [
              styles.saveBtn,
              pressed && !saving && { opacity: 0.85 },
              saving && { opacity: 0.6 },
            ]}
          >
            {saving ? (
              <ActivityIndicator color={C.greenInk} size="small" />
            ) : (
              <Text style={styles.saveBtnText}>Guardar</Text>
            )}
          </Pressable>
        )}
      </View>

      {!soyIntegrante ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>Sólo para integrantes</Text>
          <Text style={styles.emptyText}>Únete al club para ver su alineación.</Text>
        </View>
      ) : (
        <>
          {/* QUÉ ES ESTO, ANTES DE CÓMO SE USA. Sin esta línea la pantalla se
              leía como la nómina de un partido: se podía creer que acá se
              inscribe gente en un encuentro o se cambia quién juega. */}
          <Text style={styles.alcance}>
            Alineación general del club. No inscribe jugadores en ningún partido.
          </Text>

          {canEdit && (
            <>
              <View style={styles.modeRow}>
                {MODOS.map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => cambiarModo(m)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: modo === m }}
                    style={[styles.modeBtn, modo === m && styles.modeBtnActive]}
                  >
                    <Text style={[styles.modeLabel, modo === m && styles.modeLabelActive]}>
                      Fútbol {m}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.formationRow}
                contentContainerStyle={styles.formationRowContent}
              >
                {personalizado && (
                  <Pressable
                    onPress={quitarPersonalizacion}
                    accessibilityRole="button"
                    accessibilityState={{ selected: true }}
                    style={[styles.formationChip, styles.formationChipActive]}
                  >
                    <Text style={[styles.formationChipText, styles.formationChipTextActive]}>
                      Personalizado
                    </Text>
                  </Pressable>
                )}
                {formacionesDe(modo).map((f) => {
                  const activa = !personalizado && f === formacion;
                  return (
                    <Pressable
                      key={f}
                      onPress={() => cambiarFormacion(f)}
                      accessibilityRole="button"
                      accessibilityLabel={`Formación ${f}`}
                      accessibilityState={{ selected: activa }}
                      style={[styles.formationChip, activa && styles.formationChipActive]}
                    >
                      <Text style={[styles.formationChipText, activa && styles.formationChipTextActive]}>
                        {f}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}

          <View style={styles.pitchWrap}>
            {!canEdit && !lineup ? (
              <View style={styles.emptyBox}>
                <Shield color={C.textMuted} size={32} strokeWidth={1.6} />
                <Text style={styles.emptyTitle}>Aún no hay alineación</Text>
                <Text style={styles.emptyText}>
                  Un administrador o capitán del club puede armarla.
                </Text>
              </View>
            ) : (
              <LinearGradient
                colors={['#0C1A0E', '#08130A']}
                style={styles.pitch}
                onLayout={(e) => {
                  pitchSizeRef.current = {
                    width: e.nativeEvent.layout.width,
                    height: e.nativeEvent.layout.height,
                  };
                }}
              >
                <View style={styles.pitchBorder} pointerEvents="none" />
                <View style={styles.pitchHalfway} pointerEvents="none" />
                <View style={styles.pitchCircle} pointerEvents="none" />
                <View style={styles.pitchBoxBottom} pointerEvents="none" />
                <View style={styles.pitchBoxTop} pointerEvents="none" />

                {slots.map((slot) => {
                  const occupant = asignacionesVivas[slot.key]
                    ? membersById.get(asignacionesVivas[slot.key]) || null
                    : null;
                  const isFit = Boolean(pickedMember) && !occupant && fits.includes(slot.label);
                  const isCaptain = occupant?.rol === 'capitan';
                  const responder = canEdit ? getResponder(slot.key) : null;

                  return (
                    <View
                      key={slot.key}
                      {...(responder ? responder.panHandlers : {})}
                      style={[styles.slot, { left: `${slot.left}%`, top: `${slot.top}%` }]}
                    >
                      <View
                        style={[
                          styles.slotCircle,
                          occupant
                            ? [styles.slotCircleFilled, isCaptain && styles.slotCircleCaptain]
                            : isFit
                              ? styles.slotCircleFit
                              : styles.slotCircleEmpty,
                        ]}
                      >
                        {occupant?.foto_url ? (
                          <Image source={{ uri: occupant.foto_url }} style={styles.slotAvatar} />
                        ) : (
                          <Text style={[styles.slotFace, !occupant && isFit && { color: C.green }]}>
                            {occupant ? (occupant.username || '?')[0]?.toUpperCase() : slot.label[0]}
                          </Text>
                        )}
                        {isCaptain && (
                          <View style={styles.captainBadge}>
                            <Text style={styles.captainBadgeText}>C</Text>
                          </View>
                        )}
                      </View>
                      <Text
                        style={[styles.slotLabel, isCaptain && styles.slotLabelCaptain]}
                        numberOfLines={1}
                      >
                        {occupant ? occupant.username : slot.label}
                      </Text>
                    </View>
                  );
                })}
              </LinearGradient>
            )}
          </View>
          {canEdit && (
            <View style={styles.instrucciones}>
              {/* Lo primero que hay que descubrir es esto, y era lo único que
                  no estaba escrito en ninguna parte. */}
              <Text style={styles.dragHint}>
                Toca a alguien de la banca y después un puesto para ubicarlo. Toca un
                puesto ocupado para devolverlo a la banca.
              </Text>
              <Text style={styles.dragHint}>
                Y si quieres mover el puesto mismo, arrástralo por la cancha.
              </Text>
            </View>
          )}

          {canEdit && (
            <View style={styles.benchWrap}>
              <View style={styles.benchHeader}>
                <Text style={styles.benchTitle}>BANCA ({bench.length})</Text>
                <View style={styles.benchActions}>
                  <Pressable
                    onPress={onAutocompletar}
                    accessibilityRole="button"
                    accessibilityLabel="Autocompletar la alineación con la banca"
                    style={styles.benchActionBtn}
                  >
                    <Text style={styles.benchActionText}>Autocompletar</Text>
                  </Pressable>
                  <Pressable
                    onPress={onLimpiar}
                    accessibilityRole="button"
                    accessibilityLabel="Vaciar el tablero"
                    style={styles.benchActionBtnMuted}
                  >
                    <Text style={styles.benchActionTextMuted}>Limpiar</Text>
                  </Pressable>
                </View>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.benchList}
              >
                {bench.length === 0 ? (
                  <View style={styles.benchEmpty}>
                    <Text style={styles.benchEmptyText}>Todos en cancha</Text>
                  </View>
                ) : (
                  bench.map((m) => {
                    const seleccionado = picked === m.member_id;
                    const esCapitan = m.rol === 'capitan';
                    return (
                      <Pressable
                        key={m.member_id}
                        onPress={() => onBenchPress(m)}
                        accessibilityRole="button"
                        accessibilityLabel={`${m.username}, en la banca`}
                        accessibilityState={{ selected: seleccionado }}
                        style={[styles.benchCard, seleccionado && styles.benchCardSelected]}
                      >
                        <View style={styles.benchAvatarWrap}>
                          {m.foto_url ? (
                            <Image
                              source={{ uri: m.foto_url }}
                              style={[styles.benchAvatar, esCapitan && styles.benchAvatarCaptain]}
                            />
                          ) : (
                            <View
                              style={[
                                styles.benchAvatar,
                                styles.benchAvatarFallback,
                                esCapitan && styles.benchAvatarCaptain,
                              ]}
                            >
                              <Text style={styles.benchAvatarInitial}>
                                {(m.username || '?')[0]?.toUpperCase()}
                              </Text>
                            </View>
                          )}
                          {esCapitan && (
                            <View style={styles.captainBadgeSmall}>
                              <Text style={styles.captainBadgeText}>C</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.benchName} numberOfLines={1}>
                          {m.username}
                        </Text>
                        <Text style={styles.benchPos} numberOfLines={1}>
                          {etiquetaPosiciones(m.posicion_preferida) || 'Sin posición'}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </View>
          )}

          {!canEdit && lineup && (
            <Text style={styles.savedCaption}>
              Guardada por{' '}
              {members.find((m) => m.user_id === lineup.updated_by)?.username || 'un administrador'}
              {haceCuanto(lineup.updated_at) ? ` · hace ${haceCuanto(lineup.updated_at)}` : ''}
            </Text>
          )}
        </>
      )}

      {!!toast && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
          {/* «Limpiar» está al lado de «Autocompletar» y borra el tablero
              entero de un toque: mientras el aviso está en pantalla se puede
              devolver lo que había. */}
          {deshacerLimpiar ? (
            <Pressable
              onPress={onDeshacerLimpiar}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Deshacer: devolver los jugadores al tablero"
              style={({ pressed }) => [styles.toastAccion, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.toastAccionTexto}>Deshacer</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {dialogo}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: S.screenPadding,
    paddingTop: 4,
    paddingBottom: 12,
    gap: 8,
  },
  iconBtn: {
    width: S.iconBtn,
    height: S.iconBtn,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnPressed: { backgroundColor: C.chipStrong },
  headerTitles: { flex: 1, minWidth: 0 },
  headerTitle: {
    color: C.textPrimary,
    fontSize: 17,
    fontFamily: F.bold,
    letterSpacing: -0.2,
  },
  headerSubtitle: { color: C.textSecondary, fontSize: 12.5, marginTop: 1 },
  saveBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: R.iconBtn,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: C.greenInk, fontSize: 13, fontFamily: F.extraBold },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  modeRow: { flexDirection: 'row', gap: 8, paddingHorizontal: S.screenPadding, paddingBottom: 10 },
  modeBtn: {
    flex: 1,
    height: 42,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: { backgroundColor: C.greenSoft, borderColor: C.greenBorder },
  modeLabel: { color: C.textSecondary, fontSize: 13, fontFamily: F.extraBold },
  modeLabelActive: { color: C.green },

  formationRow: { flexGrow: 0, marginBottom: 11 },
  formationRowContent: { paddingHorizontal: S.screenPadding, gap: 8 },
  formationChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  formationChipActive: { backgroundColor: C.green, borderColor: C.green },
  formationChipText: { color: C.textSecondary, fontSize: 12.5, fontFamily: F.bold },
  formationChipTextActive: { color: C.greenInk },

  pitchWrap: { flex: 1, paddingHorizontal: S.screenPadding, paddingTop: 2 },
  pitch: {
    flex: 1,
    borderRadius: R.cardSm,
    borderWidth: 1,
    borderColor: C.greenBorder,
    overflow: 'hidden',
  },
  pitchBorder: {
    position: 'absolute',
    left: '8%',
    right: '8%',
    top: 5,
    bottom: 5,
    borderWidth: 1.5,
    borderColor: alfa(C.green, 0.16),
    borderRadius: 10,
  },
  pitchHalfway: {
    position: 'absolute',
    left: '8%',
    right: '8%',
    top: '50%',
    height: 1.5,
    backgroundColor: alfa(C.green, 0.16),
  },
  pitchCircle: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 74,
    height: 74,
    marginLeft: -37,
    marginTop: -37,
    borderWidth: 1.5,
    borderColor: alfa(C.green, 0.16),
    borderRadius: 37,
  },
  pitchBoxBottom: {
    position: 'absolute',
    left: '28%',
    right: '28%',
    bottom: 5,
    height: 52,
    borderWidth: 1.5,
    borderColor: alfa(C.green, 0.16),
    borderBottomWidth: 0,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
  },
  pitchBoxTop: {
    position: 'absolute',
    left: '28%',
    right: '28%',
    top: 5,
    height: 52,
    borderWidth: 1.5,
    borderColor: alfa(C.green, 0.16),
    borderTopWidth: 0,
    borderBottomLeftRadius: 8,
    borderBottomRightRadius: 8,
  },

  alcance: {
    color: C.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: S.screenPadding,
    paddingTop: 10,
    paddingBottom: 10,
  },

  instrucciones: { gap: 2 },
  dragHint: {
    color: C.textFaint,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
    paddingHorizontal: S.screenPadding,
    paddingTop: 8,
  },

  slot: {
    position: 'absolute',
    width: 62,
    marginLeft: -31,
    marginTop: -31,
    alignItems: 'center',
    gap: 5,
  },
  slotCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotCircleFilled: { backgroundColor: '#1E231E', borderWidth: 2, borderColor: C.green },
  slotCircleCaptain: { borderColor: C.gold },
  slotCircleEmpty: {
    backgroundColor: 'rgba(5,6,5,.55)',
    borderWidth: 2,
    borderColor: alfa(C.tinta, .2),
    borderStyle: 'dashed',
  },
  slotCircleFit: { backgroundColor: alfa(C.green, 0.3), borderWidth: 2.5, borderColor: C.green },
  slotAvatar: { width: 44, height: 44, borderRadius: 22 },
  slotFace: { color: C.textGhost, fontSize: 14, fontFamily: F.extraBold },
  slotLabel: {
    fontSize: 10,
    fontFamily: F.bold,
    color: C.textSecondary,
    backgroundColor: 'rgba(5,6,5,.6)',
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    maxWidth: 62,
  },
  slotLabelCaptain: { color: C.gold, backgroundColor: 'rgba(240,200,90,.16)' },
  captainBadge: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: C.gold,
    borderWidth: 2,
    borderColor: '#0A140B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captainBadgeSmall: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: C.gold,
    borderWidth: 2,
    borderColor: C.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  captainBadgeText: { color: C.bg, fontSize: 9, fontFamily: F.extraBold },

  benchWrap: { paddingHorizontal: S.screenPadding, paddingVertical: 12 },
  benchHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  benchTitle: {
    fontSize: 10.5,
    letterSpacing: 1.4,
    color: C.textMuted,
    fontFamily: F.bold,
  },
  benchActions: { flexDirection: 'row', gap: 8 },
  benchActionBtn: {
    borderRadius: R.chip,
    borderWidth: 1,
    borderColor: C.greenBorder,
    backgroundColor: C.greenSoft,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  benchActionText: { color: C.green, fontSize: 11.5, fontFamily: F.bold },
  benchActionBtnMuted: {
    borderRadius: R.chip,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  benchActionTextMuted: { color: C.textSecondary, fontSize: 11.5, fontFamily: F.bold },
  benchList: { gap: 9, paddingTop: 10, paddingBottom: 2, minHeight: 84 },
  benchEmpty: {
    flex: 1,
    minWidth: 260,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.border,
    borderRadius: R.iconBtn,
  },
  benchEmptyText: { color: C.textMuted, fontSize: 12, fontFamily: F.semiBold },
  benchCard: {
    width: 74,
    borderRadius: R.iconBtn,
    borderWidth: 1,
    borderColor: C.borderSoft,
    backgroundColor: C.surfaceAlt,
    paddingVertical: 9,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 5,
  },
  benchCardSelected: { borderColor: C.green, backgroundColor: C.greenSoft },
  benchAvatarWrap: { position: 'relative' },
  benchAvatar: { width: 36, height: 36, borderRadius: 18 },
  benchAvatarCaptain: { borderWidth: 2, borderColor: C.gold },
  benchAvatarFallback: { backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' },
  benchAvatarInitial: { color: C.textPrimary, fontSize: 13, fontFamily: F.extraBold },
  benchName: { color: C.textPrimary, fontSize: 11, fontFamily: F.bold, maxWidth: 64 },
  benchPos: { color: C.textMuted, fontSize: 9.5, maxWidth: 64 },

  emptyBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 },
  emptyTitle: { color: C.textPrimary, fontSize: 15, fontFamily: F.extraBold },
  emptyText: { color: C.textMuted, fontSize: 13, textAlign: 'center' },

  savedCaption: {
    textAlign: 'center',
    color: C.textMuted,
    fontSize: 12,
    paddingBottom: 16,
  },

  toast: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 30,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.greenBorder,
    borderRadius: R.iconBtn,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  toastText: { color: C.textPrimary, fontSize: 13, fontFamily: F.bold, textAlign: 'center' },
  toastAccion: { alignSelf: 'center', paddingTop: 9 },
  toastAccionTexto: { color: C.green, fontSize: 13, fontFamily: F.extraBold },
});
