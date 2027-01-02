import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, Check, Search, Users } from 'lucide-react-native';

import { paleta as C, fuentes as F } from '../theme/colors';
import { IconButton, Card, NoticeCard, StickyFooter, Button, Foto, Chip } from '../components/reservas/ui';
import { TextField } from '../components/reservas/recintoUi';
import { listMyFriends } from '../services/friends';
import { searchPlayers } from '../services/profile';
import { invitarParticipante, detalleReserva } from '../services/reservas';
import { guardarCapitan } from '../utils/capitanElegido';
import { motivoLegible, textosDeModalidad } from '../utils/pagoDividido';

/**
 * A quién sumar a la reserva.
 *
 * DOS VÍAS, Y LA SEGUNDA NO ES UN EXTRA. Con quién uno juega a la pelota no
 * es lo mismo que a quién tiene agregado: se juega con el compañero de
 * trabajo, con el primo de alguien, con el que siempre completa el equipo.
 * Obligar a que sean amigos para poder invitarlos empujaría a la gente a
 * agregar a medio mundo solo para jugar junto, y eso ensucia la lista de
 * amigos mucho más de lo que protege a nadie.
 *
 * EL BUSCADOR ABIERTO NO EXPONE NADA NUEVO. `searchPlayers` es el mismo que
 * ya usa la búsqueda de jugadores y, desde la migración 142, la resuelve la
 * RPC `buscar_jugadores()`: es el SERVIDOR el que deja fuera a quien apagó
 * «Visible en búsquedas», no un filtro de este lado. La RLS de `profiles`
 * sigue permitiendo leer todos los perfiles, así que esto es comodidad, no
 * una puerta nueva.
 *
 * SE PUEDE ELEGIR A VARIOS Y SE MANDA UNA POR UNA, EN ORDEN. El servidor
 * corta cuando se acaban los cupos (`cupos_llenos`); en paralelo dos podrían
 * pasar el chequeo a la vez y dejar la reserva imposible de confirmar.
 *
 * LA SELECCIÓN SOBREVIVE AL CAMBIO DE PESTAÑA. Uno marca a dos amigos, se va
 * al buscador por el tercero y vuelve: perder los dos primeros ahí sería la
 * clase de detalle que obliga a empezar de nuevo sin entender por qué.
 */
/** Una sola lista vacía, para que no cambie en cada render. */
const SIN_NADIE = [];

export default function InvitarJugadoresScreen({ navigation, route }) {
  const params = route.params || {};
  const { reservaId } = params;
  // Modo «elegir» (2026-12-07): desde el resumen, ANTES de que exista la
  // reserva. No invita a nadie: guarda a quién se eligió y vuelve, y el
  // resumen crea la reserva, la invita y cobra la parte en un solo toque.
  const soloElegir = params.modo === 'elegir';
  // Desde «El grupo» llegan quiénes ya están y cuántos faltan. Abierta por
  // su dirección no llega la lista (no va en la URL) y los números vuelven
  // como texto: se le pregunta a la reserva.
  const traidos = Array.isArray(params.yaEstan);
  const [grupo, setGrupo] = useState(() => (traidos || soloElegir
    ? {
      faltan: Number(params.faltan ?? 1),
      yaEstan: Array.isArray(params.yaEstan) ? params.yaEstan : [],
      modalidad: params.modalidad || 'jugadores',
    }
    : null));
  useEffect(() => {
    if (traidos || soloElegir) return undefined;
    let vivo = true;
    detalleReserva(reservaId).then(({ data }) => {
      if (!vivo) return;
      setGrupo(data
        ? { faltan: data.faltanInvitar, yaEstan: data.participantes.map((p) => p.userId), modalidad: data.modalidad || 'jugadores' }
        : { faltan: Number(params.faltan ?? 1), yaEstan: [], modalidad: params.modalidad || 'jugadores' });
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservaId, traidos]);
  const faltan = grupo?.faltan ?? Number(params.faltan ?? 1);
  const yaEstan = grupo?.yaEstan ?? SIN_NADIE;
  const modalidad = grupo?.modalidad ?? params.modalidad ?? 'jugadores';
  const textos = textosDeModalidad(modalidad);
  const [pestana, setPestana] = useState('amigos');
  const [amigos, setAmigos] = useState([]);
  const [errorAmigos, setErrorAmigos] = useState(false);
  const [busca, setBusca] = useState('');
  const [hallados, setHallados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [errorBusqueda, setErrorBusqueda] = useState(null);
  const [intentoBusqueda, setIntentoBusqueda] = useState(0);
  const [elegidos, setElegidos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [enviando, setEnviando] = useState(false);
  // Guarda contra el doble toque: el estado tarda un render en llegar.
  const enviandoRef = useRef(false);
  const [aviso, setAviso] = useState(null);

  const cargarAmigos = useCallback(async () => {
    // Sin saber quiénes ya están, se ofrecería invitar a alguien del grupo.
    if (!grupo) return;
    const { data: lista, error } = await listMyFriends();
    setErrorAmigos(!!error);
    setAmigos((lista || []).filter((a) => !yaEstan.includes(a.user_id)));
    setLoading(false);
  }, [grupo, yaEstan]);

  useEffect(() => { cargarAmigos(); }, [cargarAmigos]);

  // El buscador espera a que la persona deje de escribir: una consulta por
  // tecla son diez viajes para una palabra de diez letras.
  useEffect(() => {
    if (pestana !== 'buscar') return undefined;
    const q = busca.trim();
    setErrorBusqueda(null);
    if (q.length < 2) { setHallados([]); setBuscando(false); return undefined; }
    setBuscando(true);
    let vigente = true;
    const t = setTimeout(async () => {
      const { data, error } = await searchPlayers(q, { limit: 25 });
      // Una respuesta lenta no pisa la búsqueda que vino después.
      if (!vigente) return;
      setErrorBusqueda(error ? error.message || 'Error' : null);
      setHallados((data || []).filter((p) => !yaEstan.includes(p.id)));
      setBuscando(false);
    }, 350);
    return () => { vigente = false; clearTimeout(t); };
  }, [busca, pestana, yaEstan, intentoBusqueda]);

  const amigosVisibles = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (pestana !== 'amigos' || !q) return amigos;
    return amigos.filter((a) => (a.username || '').toLowerCase().includes(q));
  }, [amigos, busca, pestana]);

  const alternar = (persona) => {
    setAviso(null);
    setElegidos((prev) => {
      if (prev.some((p) => p.userId === persona.userId)) {
        return prev.filter((p) => p.userId !== persona.userId);
      }
      // El tope es el de la reserva: dejar marcar de más sería prometer algo
      // que el servidor va a rechazar en la mitad del envío.
      if (prev.length >= faltan) return prev;
      return [...prev, persona];
    });
  };

  const invitar = async () => {
    if (soloElegir) {
      guardarCapitan(elegidos[0], params.para);
      navigation.goBack();
      return;
    }
    if (enviandoRef.current || !elegidos.length) return;
    enviandoRef.current = true;
    setEnviando(true);
    setAviso(null);
    const invitados = [];
    const fallidos = [];
    let fallo = null;
    try {
      for (const p of elegidos) {
        const { data, error } = await invitarParticipante(reservaId, p.userId, textos.rol);
        if (data?.ok) invitados.push(p);
        else {
          fallidos.push(p);
          fallo = motivoLegible(data?.reason || error?.message);
        }
      }
    } finally {
      enviandoRef.current = false;
      setEnviando(false);
    }
    const ok = invitados.length;

    if (ok > 0 && !fallidos.length) { navigation.goBack(); return; }
    // Si alguna pasó y otra no, se dice cuáles: volver atrás en silencio
    // haría pensar que se invitó a todos. Los que fallaron SIGUEN elegidos
    // para reintentar; antes se vaciaba la selección entera (auditoría de
    // flujos, 2026-12-20).
    const nombres = fallidos.map((p) => `@${p.nombre}`).join(', ');
    setAviso(ok > 0
      ? `Invitamos a ${ok}, pero no pudimos invitar a ${nombres}${fallo ? `: ${fallo}` : '.'}`
      : `No pudimos invitar a ${nombres}${fallo ? `: ${fallo}` : '.'}`);
    setElegidos(fallidos);
    if (ok > 0) {
      // Los ya invitados quedan en el grupo y descuentan cupos.
      const ids = invitados.map((p) => p.userId);
      setGrupo((g) => (g ? { ...g, faltan: Math.max(0, g.faltan - ok), yaEstan: [...g.yaEstan, ...ids] } : g));
    } else {
      cargarAmigos();
    }
  };

  // Función que devuelve JSX y NO un componente declarado acá adentro: un
  // componente definido dentro del render se vuelve a montar en cada tecla
  // que se escribe en el buscador.
  const fila = (persona) => {
    const on = elegidos.some((p) => p.userId === persona.userId);
    const tope = !on && elegidos.length >= faltan;
    return (
      <Pressable
        key={persona.userId}
        onPress={() => alternar(persona)}
        disabled={tope}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: tope }}
        style={({ pressed }) => [styles.fila, tope && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}
      >
        <Foto uri={persona.fotoUrl} style={styles.avatar} iconSize={16} alt={`Foto de ${persona.nombre}`} />
        <View style={{ flex: 1 }}>
          <Text style={styles.nombre} numberOfLines={1}>{persona.nombre}</Text>
          {persona.detalle ? (
            <Text style={styles.sub} numberOfLines={1}>{persona.detalle}</Text>
          ) : null}
        </View>
        <View style={[styles.check, on && styles.checkOn]}>
          {on ? <Check color={C.textOnGreen} size={14} strokeWidth={3} /> : null}
        </View>
      </Pressable>
    );
  };

  if (loading) {
    return (
      <SafeAreaView edges={['top']} style={styles.root}>
        <View style={styles.center}><ActivityIndicator color={C.green} /></View>
      </SafeAreaView>
    );
  }

  const enAmigos = pestana === 'amigos';
  const lista = enAmigos
    ? amigosVisibles.map((a) => ({
      userId: a.user_id, nombre: a.username, fotoUrl: a.foto_url, detalle: a.comuna,
    }))
    : hallados.map((p) => ({
      userId: p.id, nombre: p.username, fotoUrl: p.foto_url, detalle: p.comuna,
    }));

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>{textos.tituloInvitar}</Text>
          <Text style={styles.headerSub} numberOfLines={1}>
            {modalidad === 'capitanes'
              ? textos.ayudaInvitar
              : elegidos.length > 0
              ? `${elegidos.length} de ${faltan} ${faltan === 1 ? 'cupo' : 'cupos'}`
              : `${faltan === 1 ? 'Queda' : 'Quedan'} ${faltan} ${faltan === 1 ? 'cupo' : 'cupos'}`}
          </Text>
        </View>
      </View>

      <View style={styles.pestanas}>
        <Chip label="Mis amigos" active={enAmigos} onPress={() => setPestana('amigos')} icon={Users} />
        <Chip label="Buscar" active={!enAmigos} onPress={() => setPestana('buscar')} icon={Search} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <TextField
          value={busca}
          onChangeText={setBusca}
          placeholder={enAmigos ? 'Buscar entre tus amigos' : 'Nombre de usuario'}
        />

        {!enAmigos && busca.trim().length < 2 ? (
          <NoticeCard tone="info" icon={Search}>
            Escribe el nombre de usuario de quien quieres {modalidad === 'capitanes' ? 'elegir' : 'invitar'}.
            No hace falta que sea tu amigo: le llega la invitación igual, con tu nombre.
          </NoticeCard>
        ) : null}

        {!enAmigos && buscando ? (
          <View style={{ paddingVertical: 20 }}><ActivityIndicator color={C.green} /></View>
        ) : null}

        {enAmigos && errorAmigos ? (
          <View style={{ gap: 10 }}>
            <NoticeCard tone="warning">No pudimos cargar tus amigos. Revisa tu conexión.</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargarAmigos} />
          </View>
        ) : enAmigos && amigos.length === 0 ? (
          <NoticeCard tone="info" icon={Users}>
            Todavía no tienes amigos agregados, o ya están todos en esta reserva. Puedes invitar a
            cualquiera desde «Buscar».
          </NoticeCard>
        ) : null}

        {lista.length > 0 ? (
          <Card padded={false} style={{ paddingVertical: 4 }}>
            {lista.map(fila)}
          </Card>
        ) : null}

        {!enAmigos && errorBusqueda && !buscando ? (
          <View style={{ gap: 10 }}>
            <NoticeCard tone="warning">No pudimos buscar. Revisa tu conexión o espera un momento.</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={() => setIntentoBusqueda((n) => n + 1)} />
          </View>
        ) : lista.length === 0 && busca.trim().length >= 2 && !buscando && !(enAmigos && errorAmigos) ? (
          <View style={styles.vacio}>
            <Search color={C.textMuted} size={16} strokeWidth={2} />
            <Text style={styles.vacioTexto}>
              {enAmigos ? 'Ninguno de tus amigos con ese nombre.' : 'Nadie con ese nombre de usuario.'}
            </Text>
          </View>
        ) : null}

        {aviso ? <NoticeCard tone="warning">{aviso}</NoticeCard> : null}
      </ScrollView>

      {elegidos.length > 0 ? (
        <StickyFooter>
          <Button
            label={elegidos.length === 1
              ? `${modalidad === 'capitanes' ? 'Elegir a' : 'Invitar a'} ${elegidos[0].nombre}`
              : `Invitar a ${elegidos.length}`}
            loading={enviando}
            onPress={invitar}
          />
        </StickyFooter>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 17, letterSpacing: -0.2 },
  headerSub: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },

  pestanas: { flexDirection: 'row', gap: 8, paddingHorizontal: 20, paddingBottom: 4 },

  scroll: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 130, gap: 14 },

  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  avatar: {
    width: 38, height: 38, borderRadius: 999, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  nombre: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  sub: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, marginTop: 2 },
  check: {
    width: 24, height: 24, borderRadius: 999, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: C.border,
  },
  checkOn: { borderWidth: 0, backgroundColor: C.green },
  vacio: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 8 },
  vacioTexto: { fontFamily: F.medium, fontSize: 13, color: C.textMuted },
});
