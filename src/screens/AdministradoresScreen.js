import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  ArrowLeft, Plus, AlertTriangle, UserX, Search, SlidersHorizontal, Check,
} from 'lucide-react-native';

import { paleta as C, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Button, Badge, Sheet, NoticeCard, StickyFooter } from '../components/reservas/ui';
import { Switch } from '../components/reservas/recintoUi';
import {
  PERMISOS, SIEMPRE_PUEDE, permisosCambiaron, permisosDe, resumenDePermisos,
} from '../utils/permisosAdmin';
import { Skeleton, FieldLabel, TextField } from '../components/reservas/recintoUi';
import { useAuth } from '../contexts/AuthContext';
import {
  administradoresDelRecinto, buscarUsuarioPorUsername,
  agregarAdministrador, quitarAdministrador, guardarPermisosAdmin,
} from '../services/recinto';

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** 'marzo 2025', para decir desde cuándo está esa persona en FutFinder. */
function desdeCuando(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${MESES[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Administradores del recinto (artboard 1s). Solo el dueño llega acá.
 *
 * LOS PERMISOS SON TRES Y LOS REPARTE EL DUEÑO (migración 83): canchas,
 * cobros y ficha. Un administrador nuevo nace SIN NINGUNO y aun así sirve:
 * el día a día —agenda, calendario, ocupar una hora, cancelar una reserva—
 * no es un permiso y no se puede apagar. Es para lo que se suma a alguien.
 *
 * LAS CASILLAS NO SON UN ADORNO: quien manda es el servidor. Cada permiso se
 * aplica en disparadores sobre las tablas, así que apagarlo acá lo apaga de
 * verdad, incluso para una RPC que se agregue mañana.
 *
 * SE AGREGA A ALGUIEN QUE YA TIENE CUENTA, buscándolo por su `@usuario`. No
 * se crean cuentas ni se piden contraseñas: crear una cuenta a nombre de otra
 * persona, sin que la pida, no corresponde. El vacío de la búsqueda explica
 * esa fricción real en vez de dejarla como un error.
 *
 * LAS FILAS DE DUEÑO NO TRAEN ACCIÓN, ni la de otro dueño ni la propia. Para
 * cambiar un dueño hay que escribirle a FutFinder — es la única forma de que
 * un recinto no se quede sin nadie a cargo por accidente.
 */
export default function AdministradoresScreen({ navigation, route }) {
  const { complejoId, nombre } = route.params || {};
  const { user } = useAuth();
  const yo = user?.id || null;

  const [admins, setAdmins] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);

  const [hoja, setHoja] = useState(false);
  // A quién se le están editando los permisos, y cómo quedaron las casillas.
  const [permisosDe_, setPermisosDe] = useState(null);
  const [casillas, setCasillas] = useState({});
  const [guardandoPermisos, setGuardandoPermisos] = useState(false);
  const [texto, setTexto] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [encontrado, setEncontrado] = useState(null);
  const [busco, setBusco] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [errorHoja, setErrorHoja] = useState(null);

  const [quitar, setQuitar] = useState(null);
  const [quitando, setQuitando] = useState(false);
  // Los errores de las hojas van DENTRO de cada hoja (auditoría 2026-12-20):
  // antes se escribían en el error general, que queda detrás de la hoja
  // abierta — la persona tocaba «Guardar» y no veía nada.
  const [errorPermisos, setErrorPermisos] = useState(null);
  const [errorQuitar, setErrorQuitar] = useState(null);
  const ocupadoRef = useRef(false);

  const cargar = useCallback(async () => {
    const { data, error: err } = await administradoresDelRecinto(complejoId);
    setAdmins(data || []);
    setError(err?.message || null);
    setCargando(false);
  }, [complejoId]);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  // Búsqueda con debounce: es coincidencia exacta, así que no tiene sentido
  // consultar en cada tecla mientras alguien escribe un usuario completo.
  useEffect(() => {
    const u = texto.trim().replace(/^@/, '');
    if (u.length < 2) { setEncontrado(null); setBusco(false); return undefined; }
    setBuscando(true);
    let vivo = true;
    const t = setTimeout(async () => {
      const { data } = await buscarUsuarioPorUsername(u);
      if (!vivo) return;
      setEncontrado(data);
      setBusco(true);
      setBuscando(false);
    }, 400);
    return () => { vivo = false; clearTimeout(t); };
  }, [texto]);

  const yaEsta = encontrado && admins.some((a) => a.userId === encontrado.id);
  // Desde el panel sólo llega el dueño, pero la pantalla tiene dirección
  // propia y cualquier admin del recinto puede escribirla. A ése se le
  // muestra la lista, que la RLS ya le deja ver, sin botones: el servidor le
  // rechaza agregar, quitar y repartir permisos.
  const soyDueno = admins.some((a) => a.userId === yo && a.rol === 'dueño');
  // Quien no administra este recinto y llega por la dirección: la RLS de
  // `complejo_admins` (migración 83) no le devuelve ninguna fila, y antes veía
  // una lista vacía sin explicación.
  const soyDelEquipo = admins.some((a) => a.userId === yo);

  const abrirPermisos = (a) => {
    setErrorPermisos(null);
    setPermisosDe(a);
    setCasillas(permisosDe(a));
  };

  const guardarPermisos = async () => {
    if (!permisosDe_ || ocupadoRef.current) return;
    ocupadoRef.current = true;
    setGuardandoPermisos(true);
    setErrorPermisos(null);
    const { data, error: err } = await guardarPermisosAdmin(
      complejoId, permisosDe_.userId, casillas,
    );
    ocupadoRef.current = false;
    setGuardandoPermisos(false);
    if (err || !data?.ok) {
      setErrorPermisos(err?.message || data?.reason || 'No pudimos guardar los permisos.');
      return;
    }
    setPermisosDe(null);
    cargar();
  };

  const agregar = async () => {
    if (!encontrado || ocupadoRef.current) return;
    ocupadoRef.current = true;
    setEnviando(true);
    setErrorHoja(null);
    const { error: err } = await agregarAdministrador(complejoId, encontrado.id, 'admin');
    ocupadoRef.current = false;
    setEnviando(false);
    if (err) { setErrorHoja(err.message); return; }
    setHoja(false);
    setTexto('');
    setEncontrado(null);
    setBusco(false);
    cargar();
  };

  const confirmarQuitar = async () => {
    if (!quitar || ocupadoRef.current) return;
    ocupadoRef.current = true;
    setQuitando(true);
    setErrorQuitar(null);
    const { error: err } = await quitarAdministrador(complejoId, quitar.userId);
    ocupadoRef.current = false;
    setQuitando(false);
    if (err) { setErrorQuitar(err.message); return; }
    setQuitar(null);
    // Quien se sale ya no puede ver esta lista.
    if (quitar.userId === yo) { navigation.navigate('MisRecintos'); return; }
    cargar();
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Administradores</Text>
          {nombre ? <Text style={styles.headerSub} numberOfLines={1}>{nombre}</Text> : null}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={cargar} tintColor={C.green} />}
      >
        {cargando ? (
          <View style={{ gap: S.cardGap }}>
            {[0, 1, 2].map((i) => <Card key={i}><Skeleton height={16} width="45%" /></Card>)}
          </View>
        ) : error ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargar} />
          </View>
        ) : !soyDelEquipo ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>
              No tienes acceso a este recinto. Su lista de administradores solo la ven su dueño y
              las personas que él suma.
            </NoticeCard>
            <Button label="Volver" variant="secondary" onPress={() => navigation.goBack()} />
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            {soyDueno ? (
              <NoticeCard tone="info">
                Un administrador entra al día a día —la agenda, el calendario y los bloqueos— y
                nada más. Lo que puede CAMBIAR —las canchas, los horarios y tarifas, los cobros y la
                ficha— se lo enciendes tú, uno por uno. Esta lista es solo tuya.
              </NoticeCard>
            ) : (
              <NoticeCard tone="info">
                Esta lista la cambia solo quien es dueño del recinto. Si necesitas cambiar algo que hoy
                no puedes, pídeselo. Si no quieres seguir, puedes dejar de administrar cuando quieras.
              </NoticeCard>
            )}

            <View style={{ gap: S.cardGap }}>
              {admins.map((a) => {
                const esDueno = a.rol === 'dueño';
                const soyYo = a.userId === yo;
                return (
                  <Card key={a.id}>
                    <View style={styles.fila}>
                      <View style={styles.avatar}>
                        <Text style={styles.avatarTexto}>
                          {String(a.username || '?').slice(0, 2).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.usuario} numberOfLines={1}>
                          @{a.username}{soyYo ? ' · tú' : ''}
                        </Text>
                        {a.enFutFinderDesde ? (
                          <Text style={styles.desde}>En FutFinder desde {desdeCuando(a.enFutFinderDesde)}</Text>
                        ) : null}
                      </View>
                      <Badge label={esDueno ? 'Dueño' : 'Admin'} tone={esDueno ? 'green' : 'neutral'} />
                      {soyDueno && !esDueno ? (
                        <IconButton
                          icon={UserX}
                          onPress={() => { setErrorQuitar(null); setQuitar(a); }}
                          accessibilityLabel={`Quitar a @${a.username}`}
                        />
                      ) : null}
                    </View>

                    <Text style={styles.resumenPermisos}>{resumenDePermisos(a)}</Text>

                    {/* El dueño no tiene permisos que editar: los tiene por
                        ser dueño, y ofrecer casillas que no hacen nada sería
                        peor que no ofrecerlas. */}
                    {soyDueno && !esDueno ? (
                      <Button
                        label="Editar permisos"
                        variant="secondary"
                        icon={SlidersHorizontal}
                        style={{ marginTop: 11 }}
                        onPress={() => abrirPermisos(a)}
                      />
                    ) : null}
                    {soyYo && !esDueno ? (
                      <Button
                        label="Dejar de administrar"
                        variant="secondary"
                        icon={UserX}
                        style={{ marginTop: 11 }}
                        onPress={() => { setErrorQuitar(null); setQuitar(a); }}
                      />
                    ) : null}
                  </Card>
                );
              })}
            </View>

            {soyDueno ? (
              <Text style={styles.pie}>
                A los dueños no se les cambian los permisos desde acá. Para agregar o quitar un dueño,
                escríbenos desde «Reportar un problema», en Ajustes.
              </Text>
            ) : null}
          </View>
        )}
      </ScrollView>

      {!cargando && !error && soyDueno ? (
        <StickyFooter>
          <Button label="Agregar administrador" icon={Plus} onPress={() => setHoja(true)} />
        </StickyFooter>
      ) : null}

      {/* Agregar */}
      <Sheet
        visible={!!permisosDe_}
        onClose={() => setPermisosDe(null)}
        title={permisosDe_ ? `Permisos de @${permisosDe_.username}` : 'Permisos'}
      >
        <Text style={styles.permisoAyuda}>
          Enciende solo lo que quieras que pueda cambiar. Lo demás lo va a ver, pero no lo va a
          poder tocar.
        </Text>

        <View style={{ gap: 14, marginTop: 16 }}>
          {PERMISOS.map((permiso) => (
            <Switch
              key={permiso.clave}
              valor={!!casillas[permiso.clave]}
              onChange={(v) => setCasillas((prev) => ({ ...prev, [permiso.clave]: v }))}
              etiqueta={permiso.nombre}
              descripcion={permiso.descripcion}
              deshabilitado={guardandoPermisos}
            />
          ))}
        </View>

        {/* Lo que no se puede apagar, dicho acá mismo: si no, la pregunta
            «¿y entonces para qué sirve un admin sin permisos?» queda sin
            respuesta justo donde se está decidiendo. */}
        <View style={styles.siemprePuede}>
          <Text style={styles.siempreTitulo}>Sin encender nada, igual puede</Text>
          {SIEMPRE_PUEDE.map((linea) => (
            <View key={linea} style={styles.siempreFila}>
              <Check color={C.green} size={13} strokeWidth={2.6} />
              <Text style={styles.siempreTexto}>{linea}</Text>
            </View>
          ))}
        </View>

        {errorPermisos ? (
          <View style={{ marginTop: 14 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>{errorPermisos}</NoticeCard>
          </View>
        ) : null}

        <Button
          label="Guardar permisos"
          style={{ marginTop: 16 }}
          loading={guardandoPermisos}
          disabled={!permisosCambiaron(permisosDe_, casillas)}
          onPress={guardarPermisos}
        />
      </Sheet>

      <Sheet visible={hoja} onClose={() => setHoja(false)} title="Agregar administrador">
        <View style={{ gap: 15 }}>
          <View>
            <FieldLabel>Busca su usuario de FutFinder</FieldLabel>
            <TextField
              value={texto}
              onChangeText={setTexto}
              placeholder="@usuario"
              maxLength={40}
            />
          </View>

          {buscando ? (
            <Card><Skeleton height={16} width="55%" /></Card>
          ) : encontrado ? (
            <Card>
              <View style={styles.fila}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarTexto}>
                    {String(encontrado.username || '?').slice(0, 2).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.usuario}>@{encontrado.username}</Text>
                  {encontrado.created_at ? (
                    <Text style={styles.desde}>En FutFinder desde {desdeCuando(encontrado.created_at)}</Text>
                  ) : null}
                </View>
              </View>
              {yaEsta ? (
                <Text style={styles.yaEsta}>Ya administra este recinto.</Text>
              ) : (
                <Text style={styles.ayuda}>
                  Va a quedar como <Text style={styles.fuerte}>admin</Text>: entra a la agenda y al
                  calendario. Lo que puede cambiar se lo enciendes después, en «Editar permisos».
                </Text>
              )}
            </Card>
          ) : busco ? (
            <Card>
              <View style={styles.vacioFila}>
                <Search color={C.textSecondary} size={16} strokeWidth={2.2} />
                <Text style={styles.vacioTitulo}>No encontramos a nadie con ese usuario</Text>
              </View>
              <Text style={styles.ayuda}>
                Solo puedes agregar a alguien que ya tenga cuenta en FutFinder. Si es alguien de tu
                equipo, pídele que se registre y te pase su @usuario.
              </Text>
            </Card>
          ) : null}

          {errorHoja ? <NoticeCard tone="warning" icon={AlertTriangle}>{errorHoja}</NoticeCard> : null}

          <View style={{ gap: 9 }}>
            <Button
              label="Agregar como admin"
              disabled={!encontrado || yaEsta || enviando}
              loading={enviando}
              onPress={agregar}
            />
            <Button label="Cancelar" variant="secondary" onPress={() => setHoja(false)} />
          </View>
        </View>
      </Sheet>

      {/* Quitar */}
      <Sheet
        visible={!!quitar}
        onClose={() => setQuitar(null)}
        title={!quitar ? '' : quitar.userId === yo ? '¿Dejar de administrar este recinto?' : `¿Quitar a @${quitar.username}?`}
      >
        <View style={{ gap: 15 }}>
          <Text style={styles.quitarTexto}>
            {quitar?.userId === yo
              ? 'Dejas de ver la agenda y las reservas, y de recibir sus avisos. Tu cuenta de jugador '
                + 'queda intacta. Para volver, tiene que agregarte quien es dueño.'
              : 'Pierde el acceso a este recinto: deja de ver la agenda, las reservas y los datos de '
                + 'contacto de los jugadores. Su cuenta de jugador queda intacta y lo puedes volver a '
                + 'agregar cuando quieras.'}
          </Text>
          {errorQuitar ? <NoticeCard tone="warning" icon={AlertTriangle}>{errorQuitar}</NoticeCard> : null}
          <View style={{ gap: 9 }}>
            <Button
              label={quitar?.userId === yo ? 'Dejar de administrar' : 'Quitar administrador'}
              variant="destructive"
              loading={quitando}
              onPress={confirmarQuitar}
            />
            <Button label={quitar?.userId === yo ? 'Seguir administrando' : 'No quitar'} variant="secondary" onPress={() => setQuitar(null)} />
          </View>
        </View>
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  resumenPermisos: { fontFamily: F.semiBold, fontSize: 12, color: C.textSecondary, marginTop: 11 },
  permisoAyuda: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18 },
  siemprePuede: {
    marginTop: 18, padding: 14, borderRadius: 16,
    backgroundColor: C.surfaceAlt, borderWidth: 1, borderColor: C.border,
  },
  siempreTitulo: { fontFamily: F.extraBold, fontSize: 12.5, color: C.textPrimary, marginBottom: 9 },
  siempreFila: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 },
  siempreTexto: { flex: 1, fontFamily: F.medium, fontSize: 12, color: C.textSecondary },

  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: S.screenPadding, paddingTop: 6, paddingBottom: 12,
  },
  headerTitle: { fontFamily: F.extraBold, fontSize: 20, color: C.textPrimary },
  headerSub: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, marginTop: 2 },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 110 },

  fila: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: C.shieldBg, borderWidth: 1, borderColor: C.greenDeepBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarTexto: { fontFamily: F.extraBold, fontSize: 13, color: C.green },
  usuario: { fontFamily: F.bold, fontSize: 14.5, color: C.textPrimary },
  desde: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, marginTop: 3 },
  pie: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary, lineHeight: 16.5 },

  ayuda: { fontFamily: F.medium, fontSize: 12, color: C.textSecondary, lineHeight: 17, marginTop: 11 },
  fuerte: { fontFamily: F.extraBold, color: C.green },
  yaEsta: { fontFamily: F.semiBold, fontSize: 12, color: C.textAmber, marginTop: 11 },
  vacioFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  vacioTitulo: { flex: 1, fontFamily: F.bold, fontSize: 14, color: C.textPrimary },
  quitarTexto: { fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 19 },
});
