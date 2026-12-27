import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarDays, MapPin, UserRound, Users, Wallet } from 'lucide-react-native';

import FutFinderMark from '../components/FutFinderMark';
import { Card, Button, NoticeCard } from '../components/reservas/ui';
import { paleta as C, fuentes as F } from '../theme/colors';
import { direccionCorta } from '../utils/direccionCorta';
import { getPartidoPublico } from '../services/matches';
import { modalidadLabel, nivelLabel, cuotaLabel, categoriaLabel, motivoDeCierre, edadLabel } from '../services/matchRules';

/**
 * El partido compartido, para quien abre `futfinder.cl/p/<id>` SIN cuenta
 * (migración 234). Antes el enlace llevaba directo a iniciar sesión sin
 * mostrar nada, y la mitad del grupo de WhatsApp no seguía.
 *
 * La muestra `withAuthGuard` en lugar de `MatchDetailScreen` cuando no hay
 * sesión; la guarda ya dejó el destino pendiente, así que al crear la cuenta
 * (o entrar) se vuelve a este mismo partido, ya con la pantalla completa.
 * Los partidos de clubes no se muestran (`data` null): piden cuenta.
 */
export default function PartidoPublicoView({ navigation, route }) {
  const matchId = route?.params?.matchId;
  // Link de asiento reservado (`?inv=`): los cupos públicos ya descuentan las
  // reservas, así que sin esto el invitado leía «Completo».
  const conAsiento = !!route?.params?.inv;
  const [partido, setPartido] = useState(undefined); // undefined = cargando
  const [error, setError] = useState(false);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let vivo = true;
    setError(false);
    getPartidoPublico(matchId).then(({ data, error: e }) => {
      if (!vivo) return;
      setError(!!e);
      setPartido(data || null);
    });
    return () => { vivo = false; };
  }, [matchId, intento]);

  const crearCuenta = () => navigation.navigate('Register');
  const entrar = () => navigation.navigate('Login', { porEnlace: false });

  const d = partido?.hora ? new Date(partido.hora) : null;
  const cuando = d && !Number.isNaN(d.getTime())
    ? `${d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false })}`
    : null;
  const libres = Math.max(Number(partido?.cupos_disponibles ?? 0), 0);
  const cierre = partido ? motivoDeCierre(partido) : null;
  const cerrado = !!cierre;
  const etiquetas = partido
    ? [modalidadLabel(partido), categoriaLabel(partido.categoria), partido.nivel ? nivelLabel(partido.nivel) : null].filter(Boolean)
    : [];

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.marca}>
          <FutFinderMark size={26} />
        </View>

        {partido === undefined ? (
          <ActivityIndicator color={C.green} style={{ marginTop: 40 }} />
        ) : error ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning">No pudimos cargar el partido. Revisa tu conexión.</NoticeCard>
            <Button label="Reintentar" onPress={() => { setPartido(undefined); setIntento((n) => n + 1); }} />
          </View>
        ) : !partido ? (
          <View style={{ gap: 12 }}>
            <Text style={styles.titulo}>Te compartieron un partido</Text>
            <Text style={styles.texto}>
              Este partido es de un club o ya no está disponible. Entra a FutFinder para verlo.
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.kicker}>
              {cerrado
                ? partido.organizador ? `Partido de @${partido.organizador}` : 'Te compartieron un partido'
                : partido.organizador ? `@${partido.organizador} te invita a jugar` : 'Te invitaron a jugar'}
            </Text>
            <Text style={styles.titulo}>{partido.titulo || 'Partido'}</Text>
            {etiquetas.length ? <Text style={styles.etiquetas}>{etiquetas.join(' · ')}</Text> : null}

            <Card style={{ gap: 12, marginTop: 16 }}>
              {cuando ? <Fila icono={CalendarDays} texto={cuando} /> : null}
              <Fila
                icono={MapPin}
                texto={[partido.cancha_nombre, direccionCorta(partido.direccion, partido.cancha_nombre) || partido.comuna].filter(Boolean).join(' · ')}
              />
              <Fila
                icono={Users}
                texto={cerrado ? cierre : conAsiento ? 'Link de invitación: entra y toma un asiento, si queda' : libres > 0 ? `${libres} ${libres === 1 ? 'cupo libre' : 'cupos libres'}` : 'Completo · hay lista de espera'}
              />
              {partido.edad_min != null || partido.edad_max != null ? (
                <Fila icono={UserRound} texto={`Edad: ${edadLabel(partido).toLowerCase()}`} />
              ) : null}
              <Fila icono={Wallet} texto={`Cuota: ${cuotaLabel(partido.precio_cuota)}`} />
            </Card>
          </>
        )}

        {/* También con error: quien llega por el enlace siempre tiene cómo seguir. */}
        {partido !== undefined ? (
          <View style={{ gap: 10, marginTop: 22 }}>
            <Button label={partido && !cerrado ? 'Crear cuenta para unirme' : 'Crear cuenta'} onPress={crearCuenta} />
            <Button label="Ya tengo cuenta" variant="secondary" onPress={entrar} />
            <Text style={styles.pie}>Es gratis. Al terminar te traemos de vuelta a este partido.</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Fila({ icono: Icono, texto }) {
  if (!texto) return null;
  return (
    <View style={styles.fila}>
      <Icono color={C.green} size={17} strokeWidth={2} />
      <Text style={styles.filaTexto}>{texto}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 20, paddingBottom: 40, maxWidth: 560, width: '100%', alignSelf: 'center' },
  marca: { alignItems: 'center', marginBottom: 22 },
  kicker: { fontFamily: F.semiBold, fontSize: 13, color: C.green },
  titulo: { fontFamily: F.extraBold, fontSize: 24, color: C.textPrimary, marginTop: 4 },
  etiquetas: { fontFamily: F.semiBold, fontSize: 13, color: C.textSecondary, marginTop: 6 },
  texto: { fontFamily: F.medium, fontSize: 14, color: C.textSecondary, lineHeight: 20 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  filaTexto: { flex: 1, fontFamily: F.semiBold, fontSize: 14, color: C.textPrimary },
  pie: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, textAlign: 'center', marginTop: 4 },
});
