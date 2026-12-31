import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  FlatList,
  Pressable,
  Image,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Search as SearchIcon,
  User,
  Link2,
} from 'lucide-react-native';

import {
  paleta as C,
  radios as R,
  medidas as S,
  fuentes as F,
} from '../theme/colors';
import Banner from '../components/Banner';
import { IconButton } from '../components/reservas/ui';
import { searchPlayers } from '../services/profile';
import { inviteToClub, retirarInvitacion, listMembers, listPendingInvitations, obtenerEnlaceDelClub, getClubById } from '../services/clubs';
import { compartirTexto } from '../utils/compartirTexto';
import { clubLleno } from '../utils/clubAvisos';
import { limitesDelClub } from '../utils/clubLimits';
import useConfirmacion from '../components/useConfirmacion';

/**
 * Invitar jugadores al club (vista de admin).
 * Busca por username y envía invitaciones (tipo 'invitacion'):
 * el jugador las ve en su pestaña Clubes y decide si acepta.
 */
export default function ClubInviteScreen({ navigation, route }) {
  const { clubId, clubNombre } = route.params || {};

  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [players, setPlayers] = useState([]);
  const [memberIds, setMemberIds] = useState(new Set());
  const [invitedIds, setInvitedIds] = useState(new Set());
  const [sendingId, setSendingId] = useState(null);
  // Con el cupo completo la invitación sólo fallaría al aceptarla.
  const [club, setClub] = useState(null);
  const [activos, setActivos] = useState(0);
  const lleno = !!club && clubLleno(club, activos);
  const [banner, setBanner] = useState(null);
  const [falloBusqueda, setFalloBusqueda] = useState(false);

  // ── Invitar con un enlace (migración 233) ──
  // Un plantel entero no se invita de a uno por @usuario: el enlace va al
  // grupo de WhatsApp y cada uno entra con un toque (crea su cuenta si no
  // tiene). Se pide al abrir; si no hay permiso, la tarjeta no aparece.
  const [enlace, setEnlace] = useState(null);
  const [enlaceError, setEnlaceError] = useState(null);
  const [regenerando, setRegenerando] = useState(false);
  const { confirmar, dialogo } = useConfirmacion();
  const [intentoEnlace, setIntentoEnlace] = useState(0);
  useEffect(() => {
    let vivo = true;
    setEnlaceError(null);
    obtenerEnlaceDelClub(clubId).then(({ data, error }) => {
      if (!vivo) return;
      setEnlace(data);
      setEnlaceError(error?.code === '42501' ? 'sin-permiso' : error ? error.message : null);
    });
    return () => { vivo = false; };
  }, [clubId, intentoEnlace]);

  const compartirEnlace = async () => {
    if (!enlace) return;
    const mensaje = `Únete a ${clubNombre || 'nuestro club'} en FutFinder: ${enlace}`;
    const como = await compartirTexto(mensaje, enlace);
    if (como === 'copiado') {
      setBanner({ type: 'success', title: 'Enlace copiado', message: 'Pégalo en el grupo del club.' });
    } else if (como === 'error') {
      setBanner({ type: 'error', title: 'No se pudo compartir', message: 'Mantén apretado el enlace para copiarlo.' });
    }
  };

  const regenerarEnlace = () => {
    confirmar(
      '¿Crear un enlace nuevo?',
      'El enlace anterior deja de servir. Úsalo si se compartió donde no debía.',
      async () => {
        setRegenerando(true);
        const { data, error } = await obtenerEnlaceDelClub(clubId, { regenerar: true });
        setRegenerando(false);
        if (error) {
          setBanner({ type: 'error', title: 'No se pudo crear', message: error.message });
          return;
        }
        setEnlace(data);
        setBanner({ type: 'success', title: 'Enlace nuevo listo', message: 'El anterior ya no sirve.' });
      },
      { confirmar: 'Crear uno nuevo', cancelar: 'Cancelar' }
    );
  };

  // Ignora una respuesta vieja que llegue después que una más nueva: sin
  // esto, buscar "j" y de inmediato "juan" podía mostrar los resultados de
  // "j" si esa consulta (más resultados) tardaba más en volver que la de
  // "juan", sin que el cuadro de texto lo reflejara.
  const searchTokenRef = useRef(0);

  const search = useCallback(async (text) => {
    const token = ++searchTokenRef.current;
    const { data, error } = await searchPlayers(text, { limit: 30 });
    if (token !== searchTokenRef.current) return;
    setFalloBusqueda(!!error);
    setPlayers(data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    (async () => {
      // Las invitaciones pendientes se leen del servidor: antes «Invitado»
      // vivía sólo en memoria y al volver a entrar se podía invitar de nuevo
      // a la misma persona (y chocar con el error del servidor).
      const [{ data: members, error: membersErr }, { data: pendientes }, { data: ficha }] = await Promise.all([
        listMembers(clubId),
        listPendingInvitations(clubId),
        getClubById(clubId),
      ]);
      setClub(ficha || null);
      setActivos((members || []).filter((m) => !m.congelado).length);
      setMemberIds(new Set((members || []).map((m) => m.user_id)));
      setInvitedIds((prev) => new Set([...prev, ...(pendientes || [])]));
      // Sin la nómina no se puede marcar «Ya es del club»: se avisa en vez
      // de mostrar un «Invitar» que el servidor va a rechazar.
      if (membersErr) {
        setBanner({
          type: 'error',
          title: 'No pudimos cargar los integrantes',
          message: 'Puede que aparezca «Invitar» junto a alguien que ya es del club.',
        });
      }
      await search('');
    })();
  }, [clubId, search]);

  // El texto se deja reposar antes de preguntar: si no, cada tecla sería
  // una consulta. La primera vuelta se salta: el efecto de arriba ya pidió
  // la lista inicial con texto vacío.
  const yaPregunto = useRef(false);
  useEffect(() => {
    if (!yaPregunto.current) {
      yaPregunto.current = true;
      return undefined;
    }
    const t = setTimeout(() => search(query), query.trim() ? 350 : 0);
    return () => clearTimeout(t);
  }, [query, search]);

  const onSearch = (text) => setQuery(text);

  // Guarda contra el doble toque: `sendingId` tarda un render en bloquear.
  const enviandoRef = useRef(false);
  const handleInvite = async (player) => {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setSendingId(player.id);
    const { error } = await inviteToClub(clubId, player.id);
    enviandoRef.current = false;
    setSendingId(null);
    // Ya tenía una invitación pendiente (por ejemplo de otro integrante con
    // permiso, cuya lista no se alcanza a leer): es el estado, no un error.
    if (error && /invitación o solicitud pendiente/.test(error.message || '')) {
      setInvitedIds((prev) => new Set(prev).add(player.id));
      setBanner({
        type: 'info',
        title: 'Ya estaba invitado',
        message: `${player.username} ya tiene una invitación o solicitud pendiente con el club.`,
      });
      return;
    }
    if (error) {
      setBanner({ type: 'error', title: 'No se pudo invitar', message: error.message });
      return;
    }
    setInvitedIds((prev) => new Set(prev).add(player.id));
    setBanner({
      type: 'success',
      title: 'Invitación enviada',
      message: `A ${player.username} le llegó un aviso, y la verá también en su pestaña Clubes.`,
    });
  };

  const pedirRetiro = (player) => {
    confirmar(
      '¿Retirar la invitación?',
      `@${player.username} ya no podrá aceptarla. Después lo puedes volver a invitar.`,
      async () => {
        setSendingId(player.id);
        const { error } = await retirarInvitacion(clubId, player.id);
        setSendingId(null);
        if (error) {
          setBanner({ type: 'error', title: 'No se pudo retirar', message: error.message });
          return;
        }
        setInvitedIds((prev) => {
          const sin = new Set(prev);
          sin.delete(player.id);
          return sin;
        });
        setBanner({ type: 'success', title: 'Invitación retirada', message: '' });
      },
      { confirmar: 'Retirar invitación', cancelar: 'Volver' }
    );
  };

  // Quienes ya son del club se muestran con «Ya es del club» en vez de
  // desaparecer: buscar a alguien y no encontrarlo se lee como un error.
  const candidates = players;

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Invitar jugadores</Text>
          {clubNombre ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {clubNombre}
            </Text>
          ) : null}
        </View>
      </View>

      {enlaceError !== 'sin-permiso' ? (
        <View style={styles.enlaceCard}>
          <View style={styles.enlaceTitulo}>
            <Link2 color={C.green} size={16} strokeWidth={2.2} />
            <Text style={styles.enlaceTituloTexto}>Invitar con un enlace</Text>
          </View>
          <Text style={styles.enlaceTexto}>
            Mándalo al grupo del club. Quien lo abra entra como jugador (si no tiene cuenta, la crea ahí mismo).
          </Text>
          {enlace ? (
            <Text style={styles.enlaceUrl} selectable numberOfLines={1}>{enlace}</Text>
          ) : enlaceError ? (
            <Text style={styles.enlaceTexto}>{enlaceError}</Text>
          ) : (
            <ActivityIndicator color={C.green} />
          )}
          <View style={styles.enlaceBotones}>
            <Pressable
              onPress={enlaceError ? () => setIntentoEnlace((n) => n + 1) : compartirEnlace}
              disabled={!enlace && !enlaceError}
              accessibilityRole="button"
              style={({ pressed }) => [styles.inviteBtn, styles.enlaceBtn, ((!enlace && !enlaceError) || pressed) && { opacity: 0.7 }]}
            >
              <Text style={styles.inviteBtnText}>{enlaceError ? 'Reintentar' : 'Compartir enlace'}</Text>
            </Pressable>
            {enlace ? (
              <Pressable onPress={regenerarEnlace} disabled={regenerando} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.enlaceRegenerar}>{regenerando ? 'Creando…' : 'Crear uno nuevo'}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <Text style={styles.label}>Nombre de usuario</Text>
      <View style={styles.searchBox}>
        <SearchIcon color={C.textSecondary} size={18} strokeWidth={2} />
        <TextInput
          style={styles.searchInput}
          placeholder="@usuario"
          placeholderTextColor={C.textSecondary}
          value={query}
          onChangeText={onSearch}
          autoCapitalize="none"
        />
      </View>

      {banner && (
        <View style={styles.bannerWrap}>
          <Banner {...banner} onClose={() => setBanner(null)} />
        </View>
      )}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={C.green} />
        </View>
      ) : (
        <FlatList
          ListHeaderComponent={
            lleno ? (
              <Text style={styles.footNote}>
                El club está lleno ({activos} de {limitesDelClub(club).miembros}). No entra nadie más, ni con
                invitación ni con el enlace, hasta que se libere un cupo.
              </Text>
            ) : null
          }
          data={candidates}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const invited = invitedIds.has(item.id);
            const esDelClub = memberIds.has(item.id);
            return (
              <Pressable
                onPress={() => navigation.navigate('UserProfile', { userId: item.id })}
                style={({ pressed }) => [styles.playerRow, pressed && { opacity: 0.85 }]}
              >
                {item.foto_url ? (
                  <Image source={{ uri: item.foto_url }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <User color={C.textMuted} size={18} strokeWidth={1.8} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.playerName}>@{item.username}</Text>
                  {item.comuna ? <Text style={styles.playerMeta}>{item.comuna}</Text> : null}
                </View>
                {esDelClub ? (
                  <View style={styles.chipNeutro}>
                    <Text style={styles.chipNeutroText}>Ya es del club</Text>
                  </View>
                ) : sendingId === item.id ? (
                  <ActivityIndicator color={C.green} size="small" />
                ) : invited ? (
                  <Pressable
                    onPress={() => pedirRetiro(item)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Invitado. Retirar la invitación a ${item.username}`}
                    style={({ pressed }) => [styles.chipNeutro, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.chipNeutroText}>Invitado · Retirar</Text>
                  </Pressable>
                ) : lleno ? (
                  <View style={styles.chipNeutro}>
                    <Text style={styles.chipNeutroText}>Club lleno</Text>
                  </View>
                ) : (
                  <Pressable
                    onPress={() => handleInvite(item)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Invitar a ${item.username}`}
                    style={({ pressed }) => [styles.inviteBtn, pressed && { backgroundColor: C.greenSoftStrong }]}
                  >
                    <Text style={styles.inviteBtnText}>Invitar</Text>
                  </Pressable>
                )}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => <View style={styles.separador} />}
          ListFooterComponent={
            candidates.length > 0 ? (
              <Text style={styles.footNote}>
                La invitación llega a su portada de Clubes. Una persona puede estar en hasta 3 clubes.
              </Text>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <SearchIcon color={C.textMuted} size={36} strokeWidth={1.5} />
              <Text style={styles.emptyTitle}>
                {falloBusqueda ? 'No pudimos buscar' : query.trim() ? 'Sin resultados' : 'Busca jugadores'}
              </Text>
              <Text style={styles.emptyText}>
                {falloBusqueda
                  ? 'Revisa tu conexión y vuelve a intentarlo.'
                  : 'Escribe el nombre de usuario del jugador que quieres sumar a tu club.'}
              </Text>
              {falloBusqueda ? (
                <Pressable onPress={() => search(query)} accessibilityRole="button" hitSlop={8}>
                  <Text style={[styles.emptyTitle, { color: C.green }]}>Reintentar</Text>
                </Pressable>
              ) : null}
            </View>
          }
        />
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
    gap: 12,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 12,
  },
  headerTitle: { fontFamily: F.extraBold, fontSize: 19, color: C.textPrimary, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },

  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 48,
    paddingHorizontal: 14,
    marginHorizontal: S.screenPadding,
    marginBottom: 12,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  searchInput: {
    flex: 1,
    fontFamily: F.medium,
    fontSize: 14.5,
    color: C.textPrimary,
    // La caja ya marca el campo; el contorno naranjo del navegador no va.
    ...Platform.select({ web: { outlineStyle: 'none' } }),
  },

  bannerWrap: { paddingHorizontal: S.screenPadding },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },

  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 12,
    paddingHorizontal: 2,
  },
  avatar: { width: 42, height: 42, borderRadius: 21 },
  avatarFallback: {
    backgroundColor: C.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  playerName: { fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  playerMeta: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },

  inviteBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.greenBorderStrong,
    backgroundColor: C.greenSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },

  inviteBtnText: { fontFamily: F.bold, fontSize: 13, color: C.green },
  chipNeutro: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surfaceAlt,
    justifyContent: 'center',
  },
  chipNeutroText: { fontFamily: F.bold, fontSize: 12.5, color: C.textSoft },
  separador: { height: 1, backgroundColor: C.borderSoft, marginLeft: 55 },
  enlaceCard: {
    marginHorizontal: S.screenPadding,
    marginBottom: 18,
    padding: 14,
    gap: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.greenBorderStrong,
    backgroundColor: C.greenSoft,
  },
  enlaceTitulo: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  enlaceTituloTexto: { fontFamily: F.extraBold, fontSize: 14.5, color: C.textPrimary },
  enlaceTexto: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 17.5 },
  enlaceUrl: { fontFamily: F.semiBold, fontSize: 12.5, color: C.green },
  enlaceBotones: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 },
  enlaceBtn: { height: 36, paddingHorizontal: 16 },
  enlaceRegenerar: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textSecondary },
  footNote: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, lineHeight: 17, marginTop: 14 },
  label: {
    fontFamily: F.semiBold,
    fontSize: 12.5,
    color: C.textSecondary,
    marginHorizontal: S.screenPadding,
    marginBottom: 6,
  },
  emptyBox: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  emptyTitle: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  emptyText: {
    fontFamily: F.medium,
    fontSize: 13,
    color: C.textSecondary,
    textAlign: 'center',
    maxWidth: 260,
    lineHeight: 18.5,
  },
});
