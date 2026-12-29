import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, Shield, Swords, Check } from 'lucide-react-native';

import Banner from '../components/Banner';
import { Button, IconButton, Chip } from '../components/reservas/ui';
import { paleta as C, radios as R, fuentes as F } from '../theme/colors';
import { temaDeClub } from '../theme/clubThemes';
import { getMyClubs, getClubById } from '../services/clubs';
import { getMisClubesConPermiso } from '../services/clubPermissions';
import { modalidadInline } from '../utils/clubModalidad';
import NivelChip from '../components/club/NivelChip';
import { createChallenge } from '../services/clubChallenges';
import { getSancionVigente } from '../services/clubSanctions';
import { textoDeSancion } from '../utils/cancelacionEncuentro';
import { parseFechaHora } from '../utils/openChallengeBoard';

function formatDate(d) {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}
function formatTime(d) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}
// Parsea "DD/MM/YYYY" + "HH:MM" → Date (o null si inválido)
// Fechas: `parseFechaHora` (utils/openChallengeBoard) rechaza las imposibles
// como 31/02; la copia local las corría al día siguiente sin avisar.
const parseDateTime = parseFechaHora;

const FORMATOS = ['futbol5', 'futbol7', 'futbol11'];

/** «2026-12-24» → Date de ese día a las 20:00 (o null si no sirve). */
function fechaDesdeIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 20, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Enviar un desafío a otro club. Se llega desde el ClubDetail del rival.
 * params: { rivalClubId, rivalNombre, rivalFotoUrl, retadorClubId?, fechaPropuesta? }
 *
 * `retadorClubId` y `fechaPropuesta` (AAAA-MM-DD) llegan cuando se viene de
 * «Buscar rival para este día» en el calendario del club: se desafía con ese
 * club y ese día, en vez de con el primero de la lista y mañana.
 *
 * Desafío AS uno de mis clubes donde soy admin (si tengo varios, elijo).
 *
 * Rediseño visual (handoff «Desafío entre clubes», comparte tokens con
 * Reservas) — `createChallenge`/`getMyClubs` y toda su validación quedan
 * exactamente como estaban.
 */
export default function ClubChallengeScreen({ navigation, route }) {
  const { rivalClubId, rivalNombre, rivalFotoUrl, retadorClubId, fechaPropuesta } = route.params || {};

  const defaultDate = (() => {
    const pedida = fechaDesdeIso(fechaPropuesta);
    if (pedida && pedida.getTime() > Date.now()) return pedida;
    const manana = new Date(Date.now() + 24 * 60 * 60 * 1000);
    manana.setHours(20, 0, 0, 0);
    return manana;
  })();

  const [loading, setLoading] = useState(true);
  const [misClubs, setMisClubs] = useState([]); // clubs donde soy admin (≠ rival)
  const [adminEn, setAdminEn] = useState(new Set()); // donde soy administrador, no sólo delegado
  const [retadorId, setRetadorId] = useState(null);
  const [fechaStr, setFechaStr] = useState(formatDate(defaultDate));
  const [horaStr, setHoraStr] = useState(formatTime(defaultDate));
  const [zona, setZona] = useState('');
  const [formatoElegido, setFormatoElegido] = useState(null);
  const [mensaje, setMensaje] = useState('');
  const [banner, setBanner] = useState(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  // Un solo envío y una sola salida: el ref corta el doble toque y el timer
  // se limpia si la pantalla se cierra antes (si no, hacía un goBack de más).
  const enviandoRef = useRef(false);
  const salidaRef = useRef(null);
  useEffect(() => () => clearTimeout(salidaRef.current), []);

  // El rival se lee entero para la cabecera: comuna, modalidad, tema y nivel
  // (rediseño de Clubes, 2026-11-26). Los params sólo traen nombre y escudo.
  const [rival, setRival] = useState(null);
  useEffect(() => {
    if (!rivalClubId) return;
    getClubById(rivalClubId).then(({ data }) => setRival(data || null));
  }, [rivalClubId]);

  useEffect(() => {
    (async () => {
      // Admin o con el permiso delegado `pubChallenge` (migración 119).
      const [{ data }, permiso] = await Promise.all([
        getMyClubs(),
        getMisClubesConPermiso(['pubChallenge']),
      ]);
      const conPermiso = new Set(permiso.data || []);
      const admin = (data || [])
        .filter((m) => conPermiso.has(m.club?.id) && m.club?.id !== rivalClubId)
        .map((m) => m.club);
      setMisClubs(admin);
      setAdminEn(new Set((data || []).filter((m) => m.miRol === 'admin').map((m) => m.club?.id)));
      const pedido = retadorClubId && admin.find((c) => c.id === retadorClubId);
      setRetadorId(pedido ? pedido.id : admin[0]?.id || null);
      setLoading(false);
    })();
  }, [rivalClubId, retadorClubId]);

  // Un club sancionado no puede desafiar. El servidor lo dice, pero después
  // de llenar el formulario entero: se avisa al abrir.
  const [sancion, setSancion] = useState(null);
  useEffect(() => {
    let vivo = true;
    setSancion(null);
    if (retadorId) {
      getSancionVigente([retadorId])
        .then(({ data }) => { if (vivo) setSancion(data || null); })
        .catch(() => {});
    }
    return () => { vivo = false; };
  }, [retadorId]);

  // Mientras no se elija, la modalidad del rival (o fútbol 7).
  const formato = formatoElegido || (FORMATOS.includes(rival?.modalidad) ? rival.modalidad : 'futbol7');

  const handleSend = async () => {
    if (enviandoRef.current || sent) return;
    if (!retadorId) {
      setBanner({ type: 'error', title: 'Sin club', message: 'No tienes un club para desafiar.' });
      return;
    }
    const fecha = parseDateTime(fechaStr, horaStr);
    if (!fecha) {
      setBanner({ type: 'error', title: 'Fecha inválida', message: 'Usa el formato DD/MM/AAAA y HH:MM.' });
      return;
    }
    if (fecha.getTime() < Date.now()) {
      setBanner({ type: 'error', title: 'Fecha pasada', message: 'La fecha propuesta debe ser futura.' });
      return;
    }

    enviandoRef.current = true;
    setSending(true);
    const { data: creado, error } = await createChallenge({
      retadorClubId: retadorId,
      retadoClubId: rivalClubId,
      fechaPropuesta: fecha,
      zona,
      mensaje,
      modalidad: formato,
    });
    setSending(false);
    if (error) {
      enviandoRef.current = false;
      setBanner({ type: 'error', title: 'No se pudo enviar', message: error.message });
      return;
    }
    // Feedback acá y al hilo del desafío: ahí quedan la espera, lo que se
    // propuso y el botón para cancelarlo. Sin eso, enviarlo no dejaba rastro
    // hasta que respondieran. Quien no administra el club puede no tener
    // acceso al hilo, así que vuelve atrás como siempre.
    setSent(true);
    setBanner({
      type: 'success',
      title: 'Desafío enviado',
      message: `Se avisó a ${rival?.nombre || rivalNombre || 'el club rival'}. Te notificaremos cuando respondan.`,
    });
    salidaRef.current = setTimeout(() => {
      salidaRef.current = null;
      if (navigation.isFocused?.() === false) return;
      if (creado?.id && adminEn.has(retadorId)) {
        navigation.replace('ChatThread', { threadKey: `challenge:${creado.id}` });
      } else if (navigation.canGoBack()) navigation.goBack();
    }, 1200);
  };

  // El club propio es con el que se desafía (el retador elegido, o el único
  // admin si no hay que elegir): de ahí sale el acento de esta pantalla.
  const clubRetador = misClubs.find((c) => c.id === retadorId) || null;
  const tema = temaDeClub(clubRetador);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Desafiar club</Text>
          <Text style={styles.headerSubtitle}>Reta a otro equipo a un partido</Text>
        </View>
        <IconButton icon={X} onPress={() => navigation.goBack()} accessibilityLabel="Cerrar" />
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={tema.main} />
        </View>
      ) : misClubs.length === 0 ? (
        <View style={styles.content}>
          <Banner
            type="info"
            title="No puedes desafiar desde tus clubes"
            message="Para desafiar tienes que ser admin de un club o tener el permiso para publicar desafíos."
          />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {/* Rival */}
            <View style={styles.rivalCard} accessibilityLabel={`Desafías a ${rivalNombre || 'el club rival'}`}>
              <View style={[styles.rivalAro, { borderColor: temaDeClub(rival).main }]}>
                {rival?.foto_url || rivalFotoUrl ? (
                  <Image source={{ uri: rival?.foto_url || rivalFotoUrl }} style={styles.rivalLogo} />
                ) : (
                  <View style={[styles.rivalLogo, styles.rivalLogoFallback]}>
                    <Shield color={C.textMuted} size={16} strokeWidth={1.7} />
                  </View>
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.rivalName} numberOfLines={1}>
                  {rival?.nombre || rivalNombre || 'Club rival'}
                </Text>
                {rival ? (
                  <Text style={styles.rivalLabel} numberOfLines={1}>
                    {[rival.comuna, modalidadInline(rival.modalidad)].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
              <NivelChip nivel={rival?.nivel} compacto />
            </View>

            {/* Retador (si tengo más de un club admin) */}
            {misClubs.length > 1 && (
              <>
                <Text style={styles.label}>Desafías con tu club</Text>
                <View style={styles.optionsBox}>
                  {misClubs.map((c) => (
                    <Pressable
                      accessibilityRole="button" accessibilityState={{ selected: c.id === retadorId }}
                      key={c.id}
                      onPress={() => setRetadorId(c.id)}
                      style={({ pressed }) => [
                        styles.option,
                        c.id === retadorId && styles.optionActive,
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          c.id === retadorId && styles.optionTextActive,
                          c.id === retadorId && { color: tema.main },
                        ]}
                      >
                        {c.nombre}
                      </Text>
                      {c.id === retadorId && <Check color={tema.main} size={16} strokeWidth={2.4} />}
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {sancion ? (
              <Banner type="error" title="Tu club está sancionado" message={textoDeSancion(sancion)} />
            ) : null}

            {/* Fecha y hora */}
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Fecha propuesta</Text>
                <TextInput
                  style={styles.input}
                  placeholder="DD/MM/AAAA"
                  placeholderTextColor={C.textMuted}
                  value={fechaStr}
                  onChangeText={setFechaStr}
                  keyboardType="numbers-and-punctuation"
                />
              </View>
              <View style={{ width: 110 }}>
                <Text style={styles.label}>Hora</Text>
                <TextInput
                  style={styles.input}
                  placeholder="HH:MM"
                  placeholderTextColor={C.textMuted}
                  value={horaStr}
                  onChangeText={setHoraStr}
                  keyboardType="numbers-and-punctuation"
                />
              </View>
            </View>
            <View style={[styles.chipsRow, styles.chipsDeHora]}>
              <Chip label="20:00" onPress={() => setHoraStr('20:00')} />
              <Chip label="21:00" onPress={() => setHoraStr('21:00')} />
              <Chip label="22:00" onPress={() => setHoraStr('22:00')} />
            </View>

            <Text style={styles.label}>Formato</Text>
            <View style={styles.chipsRow}>
              {FORMATOS.map((f) => (
                <Chip key={f} label={modalidadInline(f)} active={formato === f} onPress={() => setFormatoElegido(f)} />
              ))}
            </View>

            {/* Zona (opcional) */}
            <Text style={styles.label}>Zona / cancha (opcional)</Text>
            <TextInput
              style={styles.input}
              placeholder="Ej: Cancha La Reina — o déjalo para acordar por chat"
              placeholderTextColor={C.textMuted}
              value={zona}
              onChangeText={setZona}
              maxLength={120}
            />

            {/* Mensaje (opcional) */}
            <Text style={styles.label}>Mensaje (opcional)</Text>
            <TextInput
              style={[styles.input, styles.inputMultiline]}
              placeholder="Un saludo o detalles del reto..."
              placeholderTextColor={C.textMuted}
              value={mensaje}
              onChangeText={setMensaje}
              multiline
              maxLength={300}
            />

            {/*
              EL AVISO VA JUNTO AL BOTÓN, no arriba del formulario. Estaba
              arriba, y como el botón queda al final de una pantalla que se
              desplaza, mandar dos veces el mismo desafío se veía como que no
              pasaba nada: el «ya tienes un desafío pendiente con este club»
              se dibujaba fuera de la vista. Un error que hay que ir a buscar
              es un error que nadie lee.
            */}
            {banner && <Banner {...banner} onClose={() => setBanner(null)} />}

            <Button
              label={sent ? 'Desafío enviado' : 'Enviar desafío'}
              icon={Swords}
              onPress={handleSend}
              loading={sending}
              disabled={sent || !!sancion}
              style={styles.submitBtn}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 12,
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 19, letterSpacing: -0.3 },
  headerSubtitle: { fontFamily: F.medium, color: C.textSecondary, fontSize: 12, marginTop: 2 },
  content: { padding: 20, paddingBottom: 40 },

  rivalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 16,
    padding: 14,
    marginBottom: 20,
  },
  rivalLabel: { fontFamily: F.medium, color: C.textSecondary, fontSize: 13 },
  rivalAro: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rivalLogo: { width: 38, height: 38, borderRadius: 19 },
  rivalLogoFallback: {
    backgroundColor: C.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rivalName: { fontFamily: F.extraBold, color: C.textPrimary, fontSize: 15, flexShrink: 1 },

  label: {
    fontFamily: F.bold,
    color: C.textSecondary,
    fontSize: 12,
    marginBottom: 8,
    marginTop: 4,
  },
  input: {
    backgroundColor: C.surface,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    color: C.textPrimary,
    fontFamily: F.semiBold,
    fontSize: 15,
    paddingHorizontal: 14,
    height: 50,
    marginBottom: 16,
  },
  inputMultiline: { height: 90, paddingTop: 14, textAlignVertical: 'top' },
  row2: { flexDirection: 'row', gap: 12 },
  chipsRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  // Los atajos de hora van pegados a su campo; el formato, bajo su título.
  chipsDeHora: { marginTop: -8 },

  optionsBox: {
    backgroundColor: C.surfaceAlt,
    borderRadius: R.row,
    borderWidth: 1,
    borderColor: C.border,
    marginBottom: 16,
    overflow: 'hidden',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: C.dividerInner,
  },
  optionActive: { backgroundColor: C.shieldBg },
  optionText: { fontFamily: F.medium, color: C.textPrimary, fontSize: 14 },
  // El color activo es el acento del club: sale por estilo en línea en el JSX.
  optionTextActive: { fontFamily: F.extraBold },

  submitBtn: { marginTop: 8 },
});
