import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  Image,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, ShieldOff, AlertTriangle } from 'lucide-react-native';

import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { listBlockedUsers, unblockUser } from '../services/blockedUsers';
import { notify } from '../utils/notify';
import { textoDeFalloDeCarga } from '../utils/errorDeCarga';

function inicialDe(profile) {
  const base = profile?.nombre || profile?.username || '';
  return base.trim().charAt(0).toUpperCase() || '?';
}

function BlockedRow({ item, busy, onUnblock }) {
  const profile = item.profile;
  return (
    <View style={styles.row}>
      {profile?.foto_url ? (
        <Image source={{ uri: profile.foto_url }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Text style={styles.avatarInitial}>{inicialDe(profile)}</Text>
        </View>
      )}
      <View style={styles.rowInfo}>
        <Text style={styles.rowName} numberOfLines={1}>
          {profile?.nombre || profile?.username || 'Cuenta eliminada'}
        </Text>
        {profile?.username ? (
          <Text style={styles.rowUsername} numberOfLines={1}>@{profile.username}</Text>
        ) : null}
      </View>
      <Pressable
        onPress={onUnblock}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`Desbloquear a ${profile?.username || 'este usuario'}`}
        style={({ pressed }) => [
          styles.unblockBtn,
          busy && { opacity: 0.5 },
          pressed && { opacity: 0.85 },
        ]}
      >
        <Text style={styles.unblockText}>{busy ? 'Desbloqueando...' : 'Desbloquear'}</Text>
      </Pressable>
    </View>
  );
}

export default function BlockedUsersScreen({ navigation }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: err } = await listBlockedUsers();
    setItems(data || []);
    setError(err);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  /**
   * Desbloquear fallaba EN SILENCIO: sin banner, sin aviso y sin reintento,
   * la fila se quedaba y el botón dejaba de girar. El caso más probable —la
   * migración 51 sin aplicar— tiene un mensaje escrito en el servicio que
   * nadie llegaba a leer.
   */
  const handleUnblock = async (row) => {
    setBusyId(row.id);
    const { error: err } = await unblockUser(row.blockedId);
    setBusyId(null);
    if (err) {
      // `notify` y no `setError`: el error de carga ocupa la pantalla entera,
      // y acá la lista sigue siendo válida — lo que falló es una acción.
      notify('No pudimos desbloquear', err.message || 'Intenta de nuevo.', 'error');
      return;
    }
    setItems((prev) => prev.filter((r) => r.id !== row.id));
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
        >
          <ArrowLeft color={C.textPrimary} size={20} />
        </Pressable>
        <Text style={styles.headerTitle}>Bloqueados</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={C.green} />
        </View>
      ) : error ? (
        <View style={styles.loadingBox}>
          <AlertTriangle color={C.red} size={30} strokeWidth={1.8} />
          <Text style={styles.errorTitle}>No pudimos cargar tu lista</Text>
          <Text style={styles.errorMsg}>{textoDeFalloDeCarga(error)}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={load}
            style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.retryLabel}>Reintentar</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <ShieldOff color={C.textMuted} size={40} />
          <Text style={styles.emptyTitle}>No has bloqueado a nadie</Text>
          <Text style={styles.emptyText}>
            Cuando bloqueas a alguien desde su perfil, aparece en esta lista y puedes desbloquearlo cuando quieras.
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <BlockedRow item={item} busy={busyId === item.id} onUnblock={() => handleUnblock(item)} />
          )}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: C.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: {
    color: C.textPrimary,
    fontSize: 18, fontFamily: F.extraBold, letterSpacing: -0.3,
  },

  loadingBox: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 30,
  },
  errorTitle: { color: C.textPrimary, fontSize: 16, fontFamily: F.extraBold, textAlign: 'center' },
  errorMsg: { color: C.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  retryBtn: {
    marginTop: 4,
    height: 44,
    paddingHorizontal: 24,
    borderRadius: R.pill,
    backgroundColor: C.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryLabel: { color: '#0E0E0D', fontSize: 14, fontFamily: F.extraBold },

  empty: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 40, gap: 12,
  },
  emptyTitle: { color: C.textPrimary, fontSize: 17, fontFamily: F.bold },
  emptyText: { color: C.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },

  list: { paddingHorizontal: 16, paddingBottom: 32 },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.surfaceAlt,
    borderRadius: R.row,
    padding: 12,
    gap: 12,
  },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarFallback: {
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.borderSoft,
  },
  avatarInitial: { color: C.textSecondary, fontSize: 16, fontFamily: F.bold },
  rowInfo: { flex: 1 },
  rowName: { color: C.textPrimary, fontSize: 14, fontFamily: F.bold },
  rowUsername: { color: C.textMuted, fontSize: 12, marginTop: 2 },

  unblockBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unblockText: { color: C.textPrimary, fontSize: 12.5, fontFamily: F.bold },

  separator: { height: 8 },
});
