import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import FutFinderMark from '../components/FutFinderMark';
import ClubLogo from '../components/club/ClubLogo';
import { Card, Button, NoticeCard } from '../components/reservas/ui';
import { paleta as C, fuentes as F } from '../theme/colors';
import { clubPorEnlace, unirseAlClubPorEnlace, getClubById, getMyClubIds } from '../services/clubs';
import { impedimentoParaUnirse } from '../utils/clubAvisos';
import { categoriaLabel } from '../services/matchRules';
import { modalidadInline } from '../utils/clubModalidad';
import { useAuth } from '../contexts/AuthContext';
import { getOnboardingState } from '../services/profile';

/**
 * «Te invitaron a <club>»: lo que abre `futfinder.cl/unirse/<token>`
 * (migración 233). Se ve CON o SIN sesión:
 *   · con sesión, «Unirme al club» entra como jugador y lleva al club;
 *   · sin sesión, deja este mismo enlace como destino pendiente y manda a
 *     crear la cuenta (o entrar); al terminar se vuelve acá.
 * Va en `SIN_SESION` (direcciones.js): no lleva Main debajo, que pide sesión.
 */
export default function UnirseClubScreen({ navigation, route }) {
  const token = route?.params?.token;
  const { isAuthenticated, setPendingDestination, mfaPendiente } = useAuth();
  const [club, setClub] = useState(undefined); // undefined = cargando
  const [errorCarga, setErrorCarga] = useState(false);
  const [intento, setIntento] = useState(0);
  const [uniendo, setUniendo] = useState(false);
  const [error, setError] = useState(null);
  const uniendoRef = useRef(false);
  // Club lleno o ya en 3: se dice antes de ofrecer «Unirme» (y de mandar a
  // crear una cuenta). Si no se puede leer, queda como siempre.
  const [impedimento, setImpedimento] = useState(null);

  useEffect(() => {
    let vivo = true;
    setImpedimento(null);
    clubPorEnlace(token).then(async ({ data, error: e }) => {
      if (!vivo) return;
      if (data && !data.ya_soy_integrante) {
        const [{ data: ficha }, mios] = await Promise.all([
          getClubById(data.id),
          isAuthenticated ? getMyClubIds() : Promise.resolve({ data: [] }),
        ]);
        if (!vivo) return;
        setImpedimento(impedimentoParaUnirse({
          club: ficha, activos: data.integrantes, misClubes: (mios.data || []).length,
        }));
      }
      setErrorCarga(!!e);
      setClub(data || null);
    });
    return () => { vivo = false; };
  }, [token, intento, isAuthenticated]);

  const irAlClub = (clubId) => {
    navigation.reset({
      index: 1,
      routes: [{ name: 'Main', params: { screen: 'ClubsTab' } }, { name: 'ClubDetail', params: { clubId } }],
    });
  };

  const unirme = async () => {
    if (uniendoRef.current) return;
    if (mfaPendiente) {
      // Ya puso su contraseña: sólo falta el código de dos pasos.
      entrar();
      return;
    }
    if (!isAuthenticated) {
      setPendingDestination({ name: 'UnirseClub', params: { token } });
      navigation.navigate('Register');
      return;
    }
    uniendoRef.current = true;
    setUniendo(true);
    setError(null);
    // Con el alta a medias (sin edad ni términos) primero se termina; el
    // último paso trae de vuelta a esta invitación.
    const altaLista = await getOnboardingState({ siFalla: null });
    if (altaLista !== true) {
      uniendoRef.current = false;
      setUniendo(false);
      if (altaLista === false) {
        setPendingDestination({ name: 'UnirseClub', params: { token } });
        navigation.navigate('LocationPermission');
      } else {
        setError('No pudimos revisar tu cuenta. Revisa tu conexión e inténtalo de nuevo.');
      }
      return;
    }
    const { data, error: e } = await unirseAlClubPorEnlace(token);
    uniendoRef.current = false;
    setUniendo(false);
    if (e) {
      setError(e.message);
      return;
    }
    irAlClub(data.club_id);
  };

  const entrar = () => {
    setPendingDestination({ name: 'UnirseClub', params: { token } });
    navigation.navigate('Login', { porEnlace: false });
  };

  const detalle = club
    ? [club.comuna, modalidadInline(club.modalidad), categoriaLabel(club.categoria)].filter(Boolean).join(' · ')
    : '';

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.marca}>
          <FutFinderMark size={26} />
        </View>

        {club === undefined ? (
          <ActivityIndicator color={C.green} style={{ marginTop: 40 }} />
        ) : errorCarga ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning">No pudimos cargar la invitación. Revisa tu conexión.</NoticeCard>
            <Button label="Reintentar" onPress={() => { setClub(undefined); setIntento((n) => n + 1); }} />
          </View>
        ) : !club ? (
          <View style={{ gap: 12 }}>
            <Text style={styles.titulo}>Este enlace ya no sirve</Text>
            <Text style={styles.texto}>
              Puede que el club haya creado uno nuevo. Pídele el enlace actualizado a quien te invitó.
            </Text>
            <Button
              label="Ir a FutFinder"
              variant="secondary"
              onPress={() => navigation.reset({ index: 0, routes: [{ name: isAuthenticated ? 'Main' : 'Welcome' }] })}
            />
          </View>
        ) : (
          <>
            <Text style={styles.kicker}>Te invitaron a un club</Text>
            <Card style={styles.clubCard}>
              <ClubLogo uri={club.foto_url} size={56} borderRadius={28} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={styles.clubNombre} numberOfLines={2}>{club.nombre}</Text>
                {detalle ? <Text style={styles.texto}>{detalle}</Text> : null}
                <Text style={styles.texto}>
                  {club.integrantes} {Number(club.integrantes) === 1 ? 'integrante' : 'integrantes'}
                </Text>
              </View>
            </Card>

            {error ? <NoticeCard tone="warning">{error}</NoticeCard> : null}
            {impedimento ? <NoticeCard tone="warning">{impedimento}</NoticeCard> : null}

            <View style={{ gap: 10, marginTop: 18 }}>
              {club.ya_soy_integrante ? (
                <Button label="Ya eres parte · Ver el club" onPress={() => irAlClub(club.id)} />
              ) : impedimento ? null : (
                <Button
                  label={isAuthenticated ? (uniendo ? 'Uniéndote…' : 'Unirme al club') : mfaPendiente ? 'Ingresar mi código' : 'Crear cuenta para unirme'}
                  onPress={unirme}
                  loading={uniendo}
                />
              )}
              {isAuthenticated && !club.ya_soy_integrante ? (
                // Sin Main debajo (SIN_SESION) y sin encabezado: sin esto no
                // había cómo salir si decide no unirse.
                <Button
                  label="Ahora no"
                  variant="secondary"
                  onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Main' }] })}
                />
              ) : null}
              {!isAuthenticated && !mfaPendiente ? (
                <>
                  <Button label="Ya tengo cuenta" variant="secondary" onPress={entrar} />
                  {impedimento ? null : <Text style={styles.pie}>Es gratis. Al terminar te traemos de vuelta a esta invitación.</Text>}
                </>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 20, paddingBottom: 40, maxWidth: 560, width: '100%', alignSelf: 'center' },
  marca: { alignItems: 'center', marginBottom: 22 },
  kicker: { fontFamily: F.semiBold, fontSize: 13, color: C.green, marginBottom: 10 },
  titulo: { fontFamily: F.extraBold, fontSize: 22, color: C.textPrimary },
  texto: { fontFamily: F.medium, fontSize: 13.5, color: C.textSecondary, lineHeight: 19 },
  clubCard: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 },
  clubNombre: { fontFamily: F.extraBold, fontSize: 19, color: C.textPrimary },
  pie: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, textAlign: 'center', marginTop: 4 },
});
