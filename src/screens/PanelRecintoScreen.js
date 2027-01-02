import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import {
  ArrowLeft, MapPin, Star, ShieldCheck, CalendarDays, CalendarClock,
  ChevronRight, AlertTriangle, LayoutGrid, Clock, ShoppingBag,
  FileText, Users, Globe, EyeOff, Banknote, Wallet,
} from 'lucide-react-native';

import { direccionCorta } from '../utils/direccionCorta';
import { paleta as C, medidas as S, fuentes as F } from '../theme/colors';
import { Card, IconButton, Button, Badge, ListRow, SectionLabel, Sheet, NoticeCard } from '../components/reservas/ui';
import { Skeleton, StatTrio, StatusBanner, HojaBienvenida } from '../components/reservas/recintoUi';
import NotificationBell from '../components/NotificationBell';
import {
  misRecintos, agendaDelDia, reservasProximas, canchasDelRecinto, publicarRecinto,
  solicitarRevisionRecinto,
} from '../services/recinto';
import {
  estadoDePublicacion, textoDeEstado, pasosParaPublicar, debeMostrarBienvenida,
  avisoDePublicado,
} from '../utils/crearRecinto';
import { bienvenidaVista, marcarBienvenidaVista } from '../utils/avisoPanelRecinto';
import { resumenDelPanel, organizadorVisible } from '../utils/recintoAgenda';
import { hoyISO, fechaRelativa, pluraliza, textoDineroDelDia } from '../utils/recintoPantallas';
import { formatCLP } from '../services/reservasRules';
import { puedeEn } from '../utils/permisosAdmin';
import PuertaDosPasos from '../components/reservas/PuertaDosPasos';
import { estadoDePago } from '../services/pagosRecinto';
import { textoEstadoPago } from '../utils/datosDePago';

/**
 * Panel del recinto (artboards 1f, 1h, 4g y 4i).
 *
 * EL PANEL NO MIRA LOS PERMISOS, PERO EL SERVIDOR SÍ. Este comentario decía
 * que no había permisos parciales y que las funciones del servidor no miraban
 * si quien llama es dueño o admin; **es falso desde la migración 83**. Medido
 * el 2026-09-21 contra producción: siete disparadores sobre las tablas
 * (`tg_permiso_canchas`, `tg_permiso_tarifas`, `tg_permiso_horarios`,
 * `tg_permiso_cobros`, `tg_permiso_fotos`, `tg_permiso_servicios` y
 * `tg_permiso_ficha`) llaman a `puede_en_complejo()` y rechazan con «No
 * tienes permiso para esto en este recinto». El dueño puede todo siempre; un
 * admin sólo lo que el dueño le encendió.
 *
 * ASÍ QUE EL PANEL NO OFRECE LO QUE EL SERVIDOR VA A RECHAZAR (migración
 * 121, que es la que le pasa las tres banderas junto al recinto). Un
 * administrador ve las filas de Canchas, Horarios y tarifas, Cobros y Ficha
 * sólo si tiene el permiso de esa área, y lo mismo vale para los atajos que
 * llevan ahí: el botón «Activar» de la franja roja, el de «Crear la primera
 * cancha» y el de la hoja de bienvenida. Los AVISOS se quedan —quien
 * administra tiene que saber que el recinto no está recibiendo reservas—; lo
 * que se va es el botón que terminaría en un error.
 *
 * EL DÍA A DÍA NUNCA SE ESCONDE. Agenda y calendario no son permisos y no se
 * pueden apagar: es para lo que se suma a alguien. Un administrador sin
 * ningún permiso encendido ve esas dos filas y nada más, que es exactamente
 * lo que puede hacer — no un panel vacío.
 *
 * Y lo del dueño sigue siendo del dueño: Administradores, publicar y
 * despublicar.
 *
 * EL ESTADO «NO PUBLICADO» VA EN UNA FRANJA FIJA, no en un badge más: es la
 * diferencia entre estar recibiendo reservas y no, y tiene que notarse antes
 * de leer nada.
 *
 * De las secciones de configuración ya están todas menos una: canchas,
 * horarios, tarifas, cobros adicionales, ficha y administradores. **Falta
 * ingresos**, que es la única fila que este comentario sigue debiendo.
 * Se listan solo las que existen: una fila que no lleva a ninguna parte es
 * peor que una fila que todavía no está.
 */
export default function PanelRecintoScreen({ navigation, route }) {
  const { complejoId } = route.params || {};
  const [recinto, setRecinto] = useState(null);
  const [varios, setVarios] = useState(false);
  const [resumen, setResumen] = useState(null);
  const [proximas, setProximas] = useState(null);
  const [canchas, setCanchas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [hoja, setHoja] = useState(false);
  // El aviso de bienvenida. Arranca cerrado y se abre recién cuando se sabe
  // que el recinto está en preparación Y que no se vio antes: abrirlo por
  // omisión lo haría parpadear en un panel que ya estaba andando.
  const [bienvenida, setBienvenida] = useState(false);
  const [publicando, setPublicando] = useState(false);
  const [errorPublicar, setErrorPublicar] = useState(null);
  // Qué partes fallaron en la última carga. UN FALLO YA NO ESCONDE EL PANEL
  // ENTERO (auditoría 2026-12-20): antes cualquier error de las cuatro
  // consultas reemplazaba todo por un aviso, aunque el recinto sí hubiera
  // cargado. Ahora se muestra lo que llegó, se dice qué faltó y se ofrece
  // reintentar. Una parte que falla conserva lo último que se supo de ella.
  const [fallas, setFallas] = useState({});
  // Qué falta para pagarle (279). Sólo lo pregunta el dueño, y si falla se
  // conserva lo último: la fila sigue ahí con su texto general.
  const [pago, setPago] = useState(null);
  const [dosPasos, setDosPasos] = useState(false);
  // Las canchas deciden el estado de publicación: sin haberlas leído nunca,
  // la tarjeta de publicar diría «Todavía no tienes canchas», que es falso.
  const [canchasConocidas, setCanchasConocidas] = useState(false);

  const cargar = useCallback(async () => {
    const hoy = hoyISO();
    const [lista, agenda, prox, ks] = await Promise.all([
      misRecintos(),
      agendaDelDia(complejoId, hoy),
      reservasProximas(complejoId, 20),
      canchasDelRecinto(complejoId),
    ]);
    if (!lista.error) {
      const mio = (lista.data || []).find((r) => r.id === complejoId) || null;
      setRecinto(mio);
      setVarios((lista.data || []).length > 1);
      if (mio) estadoDePago(complejoId).then(({ data }) => { if (data) setPago(data); });
    }
    if (!agenda.error) setResumen(resumenDelPanel(agenda.data?.resumen));
    if (!prox.error) setProximas(prox.data || null);
    if (!ks.error) { setCanchas(ks.data || []); setCanchasConocidas(true); }
    setError(lista.error?.message || null);
    setDosPasos([lista, agenda, prox, ks].some((r) => r.error?.pideDosPasos));
    setFallas({ agenda: !!agenda.error, proximas: !!prox.error, canchas: !!ks.error });
    setCargando(false);
  }, [complejoId]);

  useFocusEffect(useCallback(() => { cargar(); }, [cargar]));

  const publicado = recinto?.publicado;
  const esDueno = recinto?.rol === 'dueño';
  // Lo que este administrador puede tocar. Mismas tres áreas que reparte el
  // dueño y que hacen cumplir los disparadores de la 83; el dueño las tiene
  // todas. Ver `puedeEn` para por qué se pregunta y no se deduce del rol.
  const puedeCanchas = puedeEn(recinto, 'canchas');
  const puedeCobros = puedeEn(recinto, 'cobros');
  const puedeFicha = puedeEn(recinto, 'ficha');
  const puedeIngresos = puedeEn(recinto, 'ingresos');

  /**
   * Las filas de configuración que esta persona SÍ puede usar.
   *
   * El día a día —agenda y calendario— no es un permiso y nunca se esconde:
   * es justamente para lo que se suma a alguien. Las demás se muestran solo
   * si el servidor las va a dejar pasar.
   */
  const configurables = useMemo(() => {
    if (!recinto) return [];
    const filas = [
      {
        key: 'canchas',
        puede: puedeCanchas,
        icon: LayoutGrid,
        title: 'Canchas',
        subtitle: resumen
          ? `${pluraliza(resumen.canchasTotal, 'cancha', 'canchas')} · nombre, tipo, precio y foto`
          : 'Crear, editar y apagar canchas',
        onPress: () => navigation.navigate('Canchas', { complejoId, nombre: recinto.nombre }),
      },
      {
        // Misma lista que «Canchas» pero en otro modo: de acá se entra
        // DIRECTO al horario o a las tarifas de una cancha, sin pasar por su
        // edición. Va con el permiso `canchas` porque es lo que miran
        // `tg_permiso_horarios` y `tg_permiso_tarifas` — comprobado en el
        // catálogo, los dos disparadores pasan 'canchas'.
        key: 'horarios',
        puede: puedeCanchas,
        icon: Clock,
        title: 'Horarios y tarifas',
        subtitle: 'Cuándo abre cada cancha y cuánto cobra',
        onPress: () => navigation.navigate('Canchas', {
          complejoId, nombre: recinto.nombre, modo: 'horarios',
        }),
      },
      {
        key: 'cobros',
        puede: puedeCobros,
        icon: ShoppingBag,
        title: 'Cobros adicionales',
        subtitle: 'Balón, petos, árbitro · opcionales para el jugador',
        onPress: () => navigation.navigate('Cobros', { complejoId, nombre: recinto.nombre }),
      },
      {
        key: 'ficha',
        puede: puedeFicha,
        icon: FileText,
        title: 'Ficha del recinto',
        subtitle: 'Nombre, descripción, dirección y foto',
        onPress: () => navigation.navigate('FichaRecinto', { complejoId }),
      },
      {
        key: 'ingresos',
        puede: puedeIngresos,
        icon: Banknote,
        title: 'Ingresos',
        subtitle: 'Tu próximo pago y las transferencias',
        onPress: () => navigation.navigate('IngresosRecinto', { complejoId }),
      },
      {
        key: 'pago',
        puede: esDueno,
        icon: Wallet,
        title: 'Datos de pago',
        subtitle: textoEstadoPago(pago)?.fila || 'Tu cuenta y el acuerdo de pagos',
        onPress: () => navigation.navigate('DatosPagoRecinto', { complejoId }),
      },
      {
        // La lista de administradores no es un permiso que se pueda repartir:
        // es del dueño y sólo de él (`admin_agregar_admin` lo exige).
        key: 'administradores',
        puede: esDueno,
        icon: Users,
        title: 'Administradores',
        subtitle: 'Solo tú puedes cambiar esta lista',
        onPress: () => navigation.navigate('Administradores', { complejoId, nombre: recinto.nombre }),
      },
    ];
    return filas.filter((f) => f.puede);
  }, [recinto, resumen, complejoId, navigation, puedeCanchas, puedeCobros, puedeFicha, puedeIngresos, esDueno, pago]);

  // El camino a publicar tiene cinco estados desde la 82 —falta cancha,
  // falta horario, listo para revisión, en revisión, aprobado— y la pantalla
  // dice algo distinto en cada uno. Con banderas sueltas se terminan
  // mostrando dos mensajes que se contradicen, así que la decisión vive en
  // una función pura con pruebas.
  const estadoPub = estadoDePublicacion(recinto, canchas);
  const textoPub = textoDeEstado(estadoPub);
  const pasos = pasosParaPublicar(recinto, canchas, esDueno ? pago : null);
  // El servidor PERMITE estar publicado con todas las canchas apagadas, así
  // que la app tiene que empujar a salir de ahí: el jugador te encuentra y ve
  // el recinto vacío, que se lee peor que no aparecer.
  // Lo mismo con canchas activas pero sin horario cargado.
  const sinHoras = avisoDePublicado(recinto, canchas);

  useEffect(() => {
    if (cargando || !recinto || !canchasConocidas) return undefined;
    let vivo = true;
    (async () => {
      const vista = await bienvenidaVista(complejoId);
      if (vivo && debeMostrarBienvenida(estadoPub, vista)) setBienvenida(true);
    })();
    return () => { vivo = false; };
  }, [cargando, recinto, estadoPub, complejoId, canchasConocidas]);

  const partesQueFallaron = [
    fallas.agenda ? 'el resumen de hoy' : null,
    fallas.proximas ? 'las próximas reservas' : null,
    fallas.canchas ? 'las canchas' : null,
  ].filter(Boolean);

  const cerrarBienvenida = () => {
    setBienvenida(false);
    // Se marca al cerrar y no al abrir: si la app se cae entremedio, el aviso
    // vuelve, que es el lado correcto del error.
    marcarBienvenidaVista(complejoId);
  };

  const cambiarPublicado = async (aPublicar) => {
    setPublicando(true);
    setErrorPublicar(null);
    const { error: err } = await publicarRecinto(complejoId, aPublicar);
    setPublicando(false);
    if (err) { setErrorPublicar(err.message); return; }
    setHoja(false);
    cargar();
  };

  const pedirRevision = async () => {
    setPublicando(true);
    setErrorPublicar(null);
    const { data, error: err } = await solicitarRevisionRecinto(complejoId);
    setPublicando(false);
    if (err || !data?.ok) {
      setErrorPublicar(err?.message || data?.reason || 'No pudimos mandar el recinto a revisión.');
      return;
    }
    cargar();
  };

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      {!cargando && recinto && !publicado ? (
        <StatusBanner texto="No estás publicado · nadie puede reservarte" tono="amber" />
      ) : !cargando && sinHoras ? (
        /* El aviso se muestra siempre —quien administra tiene que saber que
           el recinto no está recibiendo reservas— pero el atajo «Activar»
           sólo a quien puede activar. Para el resto, el aviso sin botón dice
           la verdad; con botón sería una promesa que termina en un error. */
        <StatusBanner
          texto={sinHoras === 'inactivas'
            ? 'Apareces, pero sin ninguna hora para reservar: todas tus canchas están inactivas'
            : 'Apareces, pero sin ninguna hora para reservar: faltan los horarios de tus canchas'}
          tono="red"
          accion={puedeCanchas ? (sinHoras === 'inactivas' ? 'Activar' : 'Cargar horarios') : undefined}
          onPress={puedeCanchas
            ? () => navigation.navigate('Canchas', { complejoId, nombre: recinto?.nombre })
            : undefined}
        />
      ) : !cargando && publicado && pago?.recibe === false ? (
        /* 279: sin cuenta confirmada y acuerdo vigente, no aparece en la búsqueda. */
        <StatusBanner
          texto={`No estás recibiendo reservas · ${esDueno ? textoEstadoPago(pago)?.fila || 'revisa tus datos de pago' : 'quien es dueño tiene que revisar los datos de pago'}`}
          tono="red"
          accion={esDueno ? 'Ver' : undefined}
          onPress={esDueno ? () => navigation.navigate('DatosPagoRecinto', { complejoId }) : undefined}
        />
      ) : null}

      <View style={styles.header}>
        <IconButton icon={ArrowLeft} onPress={() => navigation.goBack()} accessibilityLabel="Volver" />
        {/* Dos líneas: el nombre de un recinto puede ser largo y con
            «Cambiar» y la campana al lado, en una sola se corta siempre. */}
        <Text style={styles.headerTitle} numberOfLines={2}>
          {recinto?.nombre || route.params?.nombre || 'Mi recinto'}
        </Text>
        {varios ? (
          <Text
            style={styles.cambiar}
            accessibilityRole="button"
            onPress={() => navigation.navigate('MisRecintos')}
          >
            Cambiar
          </Text>
        ) : null}
        <NotificationBell />
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={false} onRefresh={cargar} tintColor={C.green} />}
      >
        {cargando ? (
          <View style={{ gap: S.cardGap }}>
            <Card><Skeleton height={18} width="70%" /><Skeleton height={12} width="45%" style={{ marginTop: 10 }} /></Card>
            <Card><Skeleton height={54} /></Card>
            <Card><Skeleton height={90} /></Card>
          </View>
        ) : dosPasos ? (
          <PuertaDosPasos
            navigation={navigation}
            onListo={cargar}
            titulo="Confirma que eres tú"
            motivo="Para administrar un recinto necesitas"
          />
        ) : error && !recinto ? (
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>
              No pudimos cargar tu recinto. Revisa tu conexión e inténtalo de nuevo.
            </NoticeCard>
            <Button label="Reintentar" variant="secondary" onPress={cargar} />
          </View>
        ) : !recinto ? (
          /* Quien llega por un enlace a un recinto que no administra: el
             servidor no le devuelve nada (la lista sale de `misRecintos`), y
             se le dice de frente en vez de mostrarle un panel vacío. */
          <View style={{ gap: 12 }}>
            <NoticeCard tone="warning" icon={AlertTriangle}>
              No tienes acceso a este recinto. Solo lo ven su dueño y las personas que él suma
              como administradoras.
            </NoticeCard>
            <Button label="Volver" variant="secondary" onPress={() => navigation.goBack()} />
          </View>
        ) : (
          <View style={{ gap: 16 }}>
            {error || partesQueFallaron.length ? (
              <View style={{ gap: 10 }}>
                <NoticeCard tone="warning" icon={AlertTriangle}>
                  {partesQueFallaron.length
                    ? `No pudimos cargar ${partesQueFallaron.join(', ')}. Lo demás está al día.`
                    : 'No pudimos actualizar el panel. Lo que ves puede estar desactualizado.'}
                </NoticeCard>
                <Button label="Reintentar" variant="secondary" onPress={cargar} />
              </View>
            ) : null}

            <Cabecera recinto={recinto} />

            <StatTrio
              items={[
                // Sin resumen porque falló la carga, «—» y no un cero que
                // se lee como «hoy no hay nada».
                { valor: resumen ? (resumen.reservasConfirmadas ?? 0) : '—', rotulo: 'reservas hoy' },
                { valor: resumen ? `${resumen.canchasActivas ?? 0}/${resumen.canchasTotal ?? 0}` : '—', rotulo: 'canchas activas' },
                { valor: resumen ? (resumen.bloqueos ?? 0) : '—', rotulo: 'horas ocupadas hoy' },
              ]}
            />

            <View style={{ gap: 10 }}>
              <SectionLabel right={proximas?.total ? `${proximas.total} por jugar` : undefined}>
                Próximas reservas
              </SectionLabel>
              <Card padded={false} style={styles.lista}>
                {fallas.proximas && !proximas ? (
                  <Text style={styles.sinProximas}>
                    No pudimos cargar las próximas reservas.
                  </Text>
                ) : (proximas?.reservas || []).length === 0 ? (
                  <Text style={styles.sinProximas}>
                    No tienes reservas por jugar. Cuando alguien reserve, aparece acá.
                  </Text>
                ) : (
                  (proximas.reservas || []).map((r, i, arr) => (
                    <ListRow
                      key={r.id}
                      title={`${r.hora_inicio} · ${r.cancha_nombre}`}
                      subtitle={`${fechaRelativa(r.fecha)} · ${organizadorVisible(r)} · ${formatCLP(r.precio_total)}`}
                      right={<ChevronRight color={C.textSecondary} size={17} strokeWidth={2.2} />}
                      last={i === arr.length - 1}
                      onPress={() => navigation.navigate('ReservaRecinto', { reservaId: r.id, complejoId })}
                    />
                  ))
                )}
              </Card>
            </View>

            <View style={{ gap: 10 }}>
              <SectionLabel>Administrar</SectionLabel>
              <Card padded={false} style={styles.lista}>
                <ListRow
                  icon={CalendarDays}
                  title="Agenda del día"
                  subtitle="Lo que pasa hoy en todo el recinto"
                  right={<ChevronRight color={C.textSecondary} size={17} strokeWidth={2.2} />}
                  onPress={() => navigation.navigate('AgendaRecinto', { complejoId, nombre: recinto.nombre })}
                />
                <ListRow
                  icon={CalendarClock}
                  title="Calendario y bloqueos"
                  subtitle={resumen?.bloqueos ? `${pluraliza(resumen.bloqueos, 'hora ocupada', 'horas ocupadas')} hoy` : 'Ocupar horas cancha por cancha'}
                  right={<ChevronRight color={C.textSecondary} size={17} strokeWidth={2.2} />}
                  {...(configurables.length === 0 ? { last: true } : {})}
                  onPress={() => navigation.navigate('CalendarioCancha', { complejoId, nombre: recinto.nombre })}
                />
                {/* Las filas de configuración se arman como lista y se
                    filtran por permiso, en vez de escribir un `?:` en cada
                    una: así `last` —la que no lleva separador abajo— la
                    calcula el índice y no queda escrito a mano un «la última
                    es la ficha» que deja de ser verdad en cuanto se esconde
                    una. */}
                {configurables.map((fila, i) => (
                  <ListRow
                    key={fila.key}
                    icon={fila.icon}
                    title={fila.title}
                    subtitle={fila.subtitle}
                    right={<ChevronRight color={C.textSecondary} size={17} strokeWidth={2.2} />}
                    last={i === configurables.length - 1}
                    onPress={fila.onPress}
                  />
                ))}
              </Card>
            </View>

            {canchasConocidas ? (
              <Card>
                <Text style={styles.publicarTitulo}>{textoPub.titulo}</Text>
                <Text style={styles.publicarTexto}>{textoPub.cuerpo}</Text>

                {/* Falta cancha o falta horario: el atajo lleva a donde se
                    arregla, en vez de dejar a alguien buscando. */}
                {(estadoPub === 'sin_canchas' || estadoPub === 'sin_horario') ? (
                  <View style={styles.faltaCaja}>
                    <Text style={styles.faltaTexto}>
                      {canchas.length === 0
                        ? 'Todavía no tienes canchas.'
                        : `${canchas.filter((k) => k.activa).length} de ${canchas.length} canchas activas, y ninguna con horario cargado.`}
                    </Text>
                    {/* El texto de arriba dice qué falta y lo lee cualquiera;
                        el botón para arreglarlo es de quien puede arreglarlo. */}
                    {puedeCanchas ? (
                      <Button
                        label={canchas.length === 0 ? 'Crear la primera cancha' : 'Cargar horarios'}
                        variant="secondary"
                        onPress={() => navigation.navigate('Canchas', { complejoId, nombre: recinto.nombre })}
                      />
                    ) : null}
                  </View>
                ) : null}

                {/* Desde la migración 83 mandar a revisión, publicar y
                    despublicar son del dueño. Mostrarle el botón a un
                    administrador sería ofrecerle algo que el servidor le va a
                    rechazar — y ese rechazo llega como un error, que se lee
                    como que la app está rota. */}
                {estadoPub === 'listo_para_revision' && esDueno ? (
                  <Button
                    label="Mandar a revisión"
                    icon={ShieldCheck}
                    style={{ marginTop: 13 }}
                    loading={publicando}
                    onPress={pedirRevision}
                  />
                ) : null}

                {/* En revisión no hay botón: la pelota la tenemos nosotros, y
                    un botón que no hace nada solo invita a tocarlo. */}

                {estadoPub === 'listo_para_publicar' && esDueno ? (
                  <Button
                    label="Publicar recinto"
                    icon={Globe}
                    style={{ marginTop: 13 }}
                    loading={publicando}
                    onPress={() => cambiarPublicado(true)}
                  />
                ) : null}

                {estadoPub === 'publicado' && esDueno ? (
                  <Button
                    label="Dejar de recibir reservas"
                    variant="secondary"
                    icon={EyeOff}
                    style={{ marginTop: 13 }}
                    onPress={() => { setErrorPublicar(null); setHoja(true); }}
                  />
                ) : null}

                {/* Y se dice de quién es la decisión, en vez de dejar un hueco
                    donde el dueño ve un botón. */}
                {!esDueno && estadoPub !== 'sin_canchas' && estadoPub !== 'sin_horario' ? (
                  <Text style={styles.soloDueno}>
                    Publicar y mandar a revisión los decide quien es dueño del recinto.
                  </Text>
                ) : null}

                {errorPublicar ? (
                  <View style={{ marginTop: 12 }}>
                    <NoticeCard tone="warning" icon={AlertTriangle}>{errorPublicar}</NoticeCard>
                  </View>
                ) : null}
              </Card>
            ) : null}

            {resumen?.bruto ? (
              <Card>
                <Text style={styles.dineroTitulo}>Hoy llevas {formatCLP(resumen.neto)}</Text>
                <Text style={styles.dineroDetalle}>
                  {textoDineroDelDia(resumen)}
                </Text>
              </Card>
            ) : null}
          </View>
        )}
      </ScrollView>

      <HojaBienvenida
        visible={bienvenida}
        nombre={recinto?.nombre}
        pasos={pasos}
        onCerrar={cerrarBienvenida}
        onCargarCanchas={puedeCanchas ? () => {
          cerrarBienvenida();
          navigation.navigate('Canchas', { complejoId, nombre: recinto?.nombre });
        } : undefined}
      />

      <HojaDespublicar
        visible={hoja}
        nombre={recinto?.nombre}
        proximas={proximas}
        enviando={publicando}
        error={errorPublicar}
        onCerrar={() => setHoja(false)}
        onConfirmar={() => cambiarPublicado(false)}
      />
    </SafeAreaView>
  );
}

/**
 * La hoja de despublicar (artboard 4h). Es donde el dueño decide si confía en
 * la app, así que dice exactamente qué pasa — y sobre todo qué NO pasa.
 *
 * DESPUBLICAR NO CANCELA NADA. Es justo lo que se teme al apretar el
 * interruptor, y lista las reservas que quedan por jugar con su monto: el dato
 * que decide no es «tienes 3 pendientes», es cuáles y cuánto.
 */
function HojaDespublicar({ visible, nombre, proximas, enviando, error, onCerrar, onConfirmar }) {
  const reservas = proximas?.reservas || [];
  const total = Number(proximas?.total) || 0;

  return (
    <Sheet visible={visible} onClose={onCerrar} title="¿Dejar de recibir reservas?">
      <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
        <View style={{ gap: 15, paddingBottom: 6 }}>
          <View style={{ gap: 9 }}>
            <Consecuencia>{nombre} deja de aparecer en el buscador</Consecuencia>
            <Consecuencia>No entran reservas nuevas en ninguna cancha</Consecuencia>
            <Consecuencia fuerte>Las reservas ya confirmadas se respetan tal cual</Consecuencia>
          </View>

          {total > 0 ? (
            <Card>
              <Text style={styles.porJugarTitulo}>
                Tienes por jugar {total} {total === 1 ? 'reserva' : 'reservas'}
              </Text>
              <View style={{ gap: 9, marginTop: 11 }}>
                {reservas.slice(0, 5).map((r) => (
                  <View key={r.id} style={styles.porJugarFila}>
                    <Text style={styles.porJugarHora}>
                      {fechaRelativa(r.fecha).toLowerCase()} {r.hora_inicio}
                    </Text>
                    <Text style={styles.porJugarQuien} numberOfLines={1}>
                      {r.cancha_nombre} · {organizadorVisible(r)}
                    </Text>
                    <Text style={styles.porJugarMonto}>{formatCLP(r.precio_total)}</Text>
                  </View>
                ))}
                {total > 5 ? (
                  <Text style={styles.porJugarMas}>y {total - 5} más</Text>
                ) : null}
              </View>
              <Text style={styles.porJugarNota}>
                Las vas a seguir viendo en tu agenda y el jugador también. Si necesitas liberar una de
                esas horas, tienes que cancelar esa reserva, que es otra cosa.
              </Text>
            </Card>
          ) : null}

          <NoticeCard tone="info">
            Desactivar una cancha saca esa cancha y las otras siguen recibiendo. Despublicar saca el
            recinto completo del buscador.
          </NoticeCard>

          {error ? <NoticeCard tone="warning" icon={AlertTriangle}>{error}</NoticeCard> : null}

          <View style={{ gap: 9 }}>
            <Button label="Despublicar" variant="destructive" loading={enviando} onPress={onConfirmar} />
            <Button label="Seguir publicado" variant="secondary" onPress={onCerrar} />
          </View>
          <Text style={styles.volverNota}>Puedes volver a publicar cuando quieras, con un toque.</Text>
        </View>
      </ScrollView>
    </Sheet>
  );
}

function Consecuencia({ children, fuerte }) {
  return (
    <View style={styles.consecuencia}>
      <View style={[styles.punto, fuerte && { backgroundColor: C.green }]} />
      <Text style={[styles.consecuenciaTexto, fuerte && styles.consecuenciaFuerte]}>{children}</Text>
    </View>
  );
}

function Cabecera({ recinto }) {
  const tieneRating = Number(recinto.rating_count) > 0;
  return (
    <Card>
      <Text style={styles.nombre}>{recinto.nombre}</Text>
      {recinto.direccion ? (
        <View style={styles.filaIcono}>
          <MapPin color={C.textSecondary} size={12.5} strokeWidth={2.2} />
          <Text style={styles.direccion} numberOfLines={2}>{direccionCorta(recinto.direccion, recinto.nombre)}</Text>
        </View>
      ) : null}
      {tieneRating ? (
        <View style={styles.filaIcono}>
          <Star color={C.green} size={12.5} strokeWidth={2.4} />
          <Text style={styles.direccion}>
            {Number(recinto.rating_avg).toFixed(1)} · {recinto.rating_count} calificaciones
          </Text>
        </View>
      ) : null}
      <View style={styles.badges}>
        <Badge label={recinto.publicado ? 'Publicado' : 'No publicado'} tone={recinto.publicado ? 'green' : 'amber'} />
        {recinto.verificado_futfinder ? <Badge label="Verificado" tone="green" /> : null}
        <Badge label={recinto.rol === 'dueño' ? 'Eres dueño' : 'Eres administrador'} tone="neutral" />
      </View>
      {!recinto.publicado ? (
        <View style={styles.avisoPublicar}>
          <ShieldCheck color={C.textAmber} size={15} strokeWidth={2.2} style={{ marginTop: 1 }} />
          <Text style={styles.avisoPublicarTexto}>
            No apareces en el buscador y no entran reservas nuevas. Las que ya tienes siguen en pie.
          </Text>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  // Las filas traen su aire arriba y abajo, no a los lados.
  lista: { paddingHorizontal: 16 },
  soloDueno: { fontFamily: F.medium, fontSize: 12, color: C.textMuted, marginTop: 13, lineHeight: 17 },


  root: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: S.screenPadding,
    paddingTop: 6,
    paddingBottom: 12,
  },
  headerTitle: { flex: 1, fontFamily: F.extraBold, fontSize: 18.5, lineHeight: 23, color: C.textPrimary },
  cambiar: { flexShrink: 0, fontFamily: F.bold, fontSize: 13, color: C.green },
  scroll: { paddingHorizontal: S.screenPadding, paddingBottom: 40 },

  nombre: { fontFamily: F.extraBold, fontSize: 19, color: C.textPrimary },
  filaIcono: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 7 },
  direccion: { flex: 1, fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 17 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  avisoPublicar: { flexDirection: 'row', gap: 7, marginTop: 12 },
  avisoPublicarTexto: { flex: 1, fontFamily: F.medium, fontSize: 12, color: C.textAmber, lineHeight: 16.5 },

  sinProximas: {
    fontFamily: F.medium, fontSize: 13, color: C.textSecondary,
    lineHeight: 18, paddingHorizontal: 15, paddingVertical: 18,
  },
  publicarTitulo: { fontFamily: F.extraBold, fontSize: 15.5, color: C.textPrimary },
  publicarTexto: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18, marginTop: 6 },
  faltaCaja: {
    marginTop: 13, padding: 12, gap: 11,
    borderRadius: 18, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: C.amberBorder,
  },
  faltaTexto: { fontFamily: F.semiBold, fontSize: 12.5, color: C.textAmber, lineHeight: 17.5 },

  consecuencia: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  punto: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.textSecondary, marginTop: 6 },
  consecuenciaTexto: { flex: 1, fontFamily: F.medium, fontSize: 13, color: C.textSecondary, lineHeight: 18.5 },
  consecuenciaFuerte: { fontFamily: F.bold, color: C.textPrimary },

  porJugarTitulo: { fontFamily: F.extraBold, fontSize: 14, color: C.textPrimary },
  porJugarFila: { flexDirection: 'row', alignItems: 'baseline', gap: 9 },
  porJugarHora: { width: 78, fontFamily: F.bold, fontSize: 12, color: C.textPrimary },
  porJugarQuien: { flex: 1, fontFamily: F.medium, fontSize: 12, color: C.textSecondary },
  porJugarMonto: { fontFamily: F.semiBold, fontSize: 12, color: C.textPrimary },
  porJugarMas: { fontFamily: F.medium, fontSize: 11.5, color: C.textSecondary },
  porJugarNota: {
    fontFamily: F.medium, fontSize: 11, color: C.textSecondary, lineHeight: 15.5,
    marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: C.dividerInner,
  },
  volverNota: { fontFamily: F.medium, fontSize: 11, color: C.textMuted, textAlign: 'center' },

  dineroTitulo: { fontFamily: F.extraBold, fontSize: 16, color: C.textPrimary },
  dineroDetalle: { fontFamily: F.medium, fontSize: 12.5, color: C.textSecondary, lineHeight: 18, marginTop: 6 },
});
