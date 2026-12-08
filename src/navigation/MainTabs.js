import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, AppState } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  Home as HomeIcon,
  Plus,
  Shield,
  Calendar,
  MessageSquare,
  User as UserIcon,
  Users,
  ChevronRight,
} from 'lucide-react-native';

import HomeScreen from '../screens/HomeScreen';
import PartidosScreen from '../screens/PartidosScreen';
import ClubsScreen from '../screens/ClubsScreen';
import ReservasScreen from '../screens/ReservasScreen';
import ChatScreen from '../screens/ChatScreen';
import ProfileScreen from '../screens/ProfileScreen';
import SearchFootballIcon from '../components/SearchFootballIcon';
import {
  paleta as C,
} from '../theme/colors';
import { countUnreadTotal, subscribeToMessages, subscribeToUnreadChanges } from '../services/messages';

import { ClubsHomeProvider, useClubsHome } from '../contexts/ClubsHomeContext';
import { SaldoProvider } from '../contexts/SaldoContext';
import { etiquetaBadge } from '../utils/clubsHomeTasks.js';
import { opcionesDelBotonCrear } from '../utils/botonCrear';
import { Sheet } from '../components/reservas/ui';
import { ALTO_BARRA } from './barraDePestanas';

const Tab = createBottomTabNavigator();

const ICON_SIZE = 21;
const ICON_STROKE = 1.9;
const LEFT_TABS = ['HomeTab', 'SearchTab', 'ClubsTab'];
// Avisos deja de ser una pestaña (decisión del handoff de Reservas: la
// campana de notificaciones pasa arriba a la derecha en cada pantalla, ver
// `NotificationBell`) y su lugar en la barra lo toma Reservas.
const RIGHT_TABS = ['ReservasTab', 'ChatTab', 'ProfileTab'];

/**
 * Componente "vacío" que nunca se monta — las pestañas Crear y
 * Notificaciones NO renderizan contenido propio: interceptan el press
 * y navegan a su pantalla del stack raíz (modal sobre las tabs).
 */
function PlaceholderTab() {
  return null;
}

/**
 * Tab bar custom estilo "Dark Tactical Pitch":
 *   - Fondo negro puro con borde superior tenue
 *   - Iconos Lucide con peso óptico uniforme, verde flúor cuando activos
 *   - Botón Crear flotante circular verde flúor en el centro
 *   - Badges sobre Chat (mensajes sin leer) y Clubes (pendientes con
 *     acción del club activo). El de Avisos ya no vive acá — ver
 *     `NotificationBell` en el header
 */
function CustomTabBar({ state, navigation }) {
  const insets = useSafeAreaInsets();
  const [chatUnread, setChatUnread] = useState(0);
  const [crearAbierto, setCrearAbierto] = useState(false);

  // El MISMO número que la sección «Pendiente para ti» de la portada: sale
  // del estado compartido, no de un conteo propio. Con dos cuentas del mismo
  // dato, la barra y la portada terminan discrepando y ninguna de las dos se
  // puede creer.
  const { badgeCount: clubPendientes, club: clubActivo, role: rolEnClubActivo } = useClubsHome();
  // Para «Desafiar a un club» del «+»: parte con el club activo si lo administro.
  const clubParaCrear = clubActivo
    ? { id: clubActivo.id, nombre: clubActivo.nombre, role: rolEnClubActivo === 'admin' ? 'admin' : 'member' }
    : null;

  // Mensajes sin leer del tab Chat. El total lo calcula el servidor
  // (`get_chat_unread_total`), que ya descuenta las conversaciones
  // silenciadas salvo que tengan un aviso /importante pendiente.
  //
  // CUÁNDO SE PIDE. Es la RPC más cara por llamada del cliente (43 ms de
  // promedio y hasta 3 s, medido el 2026-12-01) y crece con el total de
  // mensajes de la app. Antes se pedía en CADA cambio de navegación
  // (`navigation.addListener('state')`), es decir, en cada pantalla que se
  // abría o cerraba. Ahora sólo cuando el número puede haber cambiado:
  //   · llega o se borra un mensaje (Realtime, `subscribeToMessages`);
  //   · este usuario lee o silencia un hilo (`subscribeToUnreadChanges`);
  //   · la app vuelve a primer plano (pudo leer en otro dispositivo);
  //   · cambia la pestaña activa (red de seguridad para lo demás: entrar a
  //     un club o a un partido con mensajes previos).
  const recargarNoLeidosRef = useRef(() => {});
  useEffect(() => {
    let mounted = true;
    let pending = null;

    const reload = async () => {
      const n = await countUnreadTotal();
      if (mounted) setChatUnread(n || 0);
    };
    // Una ráfaga de mensajes o de lecturas no debe disparar una consulta por
    // cada una: se agrupan en una sola.
    const scheduleReload = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        reload();
      }, 1500);
    };
    recargarNoLeidosRef.current = scheduleReload;

    reload();
    const unsubscribe = subscribeToMessages(scheduleReload);
    const unsubLecturas = subscribeToUnreadChanges(scheduleReload);
    const alCambiarApp = AppState.addEventListener('change', (estado) => {
      if (estado === 'active') scheduleReload();
    });

    return () => {
      mounted = false;
      recargarNoLeidosRef.current = () => {};
      if (pending) clearTimeout(pending);
      try { unsubscribe(); } catch {}
      try { unsubLecturas(); } catch {}
      try { alCambiarApp?.remove?.(); } catch {}
    };
  }, []);

  const pestanaActiva = state.index;
  const primeraPestanaRef = useRef(true);
  useEffect(() => {
    // La carga inicial ya la hace el efecto de arriba.
    if (primeraPestanaRef.current) {
      primeraPestanaRef.current = false;
      return;
    }
    recargarNoLeidosRef.current();
  }, [pestanaActiva]);

  const renderTab = (route) => {
    const index = state.routes.indexOf(route);
    const isFocused = state.index === index;
    const color = isFocused ? C.green : C.textFaint;
    const Icon = iconFor(route.name);
    const badge =
      route.name === 'ChatTab'
        ? chatUnread
        : route.name === 'ClubsTab'
          ? clubPendientes
          : 0;

    const onPress = () => {
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (!isFocused && !event.defaultPrevented) {
        navigation.navigate(route.name, route.params);
      }
    };

    return (
      <Pressable
        key={route.key}
        onPress={onPress}
        hitSlop={6}
        accessibilityRole="tab"
        accessibilityState={{ selected: isFocused }}
        accessibilityLabel={
          badge > 0
            ? `${labelFor(route.name)}, ${badge} ${
                // Los pendientes del club son tareas por hacer, no mensajes
                // por leer: quien navega con lector de pantalla escuchaba
                // «Clubes, 3 sin leer» sobre desafíos sin responder.
                route.name === 'ClubsTab' ? 'pendientes' : 'sin leer'
              }`
            : labelFor(route.name)
        }
        className="flex-1 items-center gap-1 active:opacity-70"
      >
        <View>
          <Icon size={ICON_SIZE} color={color} strokeWidth={ICON_STROKE} />
          {badge > 0 ? (
            // Dos badges en la barra: mensajes sin leer del Chat y pendientes
            // con acción del club activo. El de Clubes sale del mismo
            // `badgeCount` que muestra «Pendiente para ti» en la portada, no
            // de un conteo aparte: dos cuentas del mismo número acaban
            // discrepando.
            <View
              className="absolute -right-2 -top-1.5 min-w-[15px] items-center justify-center rounded-full px-1"
              style={{ backgroundColor: C.green }}
            >
              <Text className="text-[9.5px] font-bold" style={{ color: C.greenInk }}>
                {etiquetaBadge(badge)}
              </Text>
            </View>
          ) : null}
        </View>
        <Text className="text-[10.5px] font-semibold" style={{ color }}>
          {labelFor(route.name)}
        </Text>
      </Pressable>
    );
  };

  const leftRoutes = LEFT_TABS.map((name) => state.routes.find((r) => r.name === name)).filter(Boolean);
  const rightRoutes = RIGHT_TABS.map((name) => state.routes.find((r) => r.name === name)).filter(Boolean);

  return (
    <View
      className="absolute inset-x-0 bottom-0 flex-row items-start border-t border-white/8 bg-fondo px-3.5 pt-3"
      style={{ height: ALTO_BARRA + insets.bottom, paddingBottom: insets.bottom }}
    >
      {leftRoutes.map(renderTab)}
      <View className="flex-1" />
      {rightRoutes.map(renderTab)}

      <Pressable
        onPress={() => setCrearAbierto(true)}
        accessibilityRole="button"
        accessibilityLabel="Crear: publicar partido, reservar cancha o desafiar a un club"
        hitSlop={6}
        className="absolute -top-5 left-1/2 h-[58px] w-[58px] -translate-x-[29px] items-center justify-center rounded-full border-4 border-fondo bg-verde active:opacity-85"
        style={{
          shadowColor: C.green,
          shadowOpacity: 0.45,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        <Plus size={28} color={C.greenInk} strokeWidth={3} />
      </Pressable>

      {/* Lo que se crea en la app: antes el «+» iba directo a publicar. */}
      <Sheet visible={crearAbierto} onClose={() => setCrearAbierto(false)} title="¿Qué quieres armar?">
        <View className="gap-2.5 pb-2">
          {opcionesDelBotonCrear(clubParaCrear).map((o) => {
            const Icono = ICONO_CREAR[o.clave];
            return (
              <Pressable
                key={o.clave}
                onPress={() => {
                  setCrearAbierto(false);
                  navigation.getParent()?.navigate(o.destino.screen, o.destino.params);
                }}
                accessibilityRole="button"
                className="flex-row items-center gap-3 rounded-2xl border border-white/8 bg-white/4 px-4 py-3.5 active:opacity-75"
              >
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-verde/14">
                  <Icono size={19} color={C.green} strokeWidth={2} />
                </View>
                <View className="flex-1">
                  <Text className="text-[15px] font-bold text-white">{o.titulo}</Text>
                  <Text className="mt-0.5 text-[12.5px] text-white/55">{o.detalle}</Text>
                </View>
                <ChevronRight size={18} color={C.textMuted} strokeWidth={2} />
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}

const ICONO_CREAR = { publicar: Plus, reservar: Calendar, desafiar: Users };

function iconFor(name) {
  switch (name) {
    case 'HomeTab': return HomeIcon;
    case 'SearchTab': return SearchFootballIcon;
    case 'ClubsTab': return Shield;
    case 'ReservasTab': return Calendar;
    case 'ChatTab': return MessageSquare;
    case 'ProfileTab': return UserIcon;
    default: return HomeIcon;
  }
}

function labelFor(name) {
  switch (name) {
    case 'HomeTab': return 'Inicio';
    case 'SearchTab': return 'Partidos';
    case 'ClubsTab': return 'Clubes';
    case 'ReservasTab': return 'Reservas';
    case 'ChatTab': return 'Chat';
    case 'ProfileTab': return 'Perfil';
    default: return '';
  }
}

/**
 * El proveedor de la portada de Clubes envuelve las pestañas enteras, no solo
 * `ClubsTab`: la barra inferior también lee de él para su badge, y montarlo
 * más adentro dejaría a la barra fuera. Más arriba tampoco sirve — acá ya
 * estamos detrás del guard de sesión, así que no se consulta sin usuario.
 */
export default function MainTabs() {
  return (
    <ClubsHomeProvider>
      <SaldoProvider>
        <Tab.Navigator
          screenOptions={{ headerShown: false }}
          tabBar={(props) => <CustomTabBar {...props} />}
        >
          <Tab.Screen name="HomeTab" component={HomeScreen} />
          <Tab.Screen name="SearchTab" component={PartidosScreen} />
          <Tab.Screen name="ClubsTab" component={ClubsScreen} />
          <Tab.Screen name="CreateTab" component={PlaceholderTab} />
          <Tab.Screen name="ReservasTab" component={ReservasScreen} />
          <Tab.Screen name="ChatTab" component={ChatScreen} />
          <Tab.Screen name="ProfileTab" component={ProfileScreen} />
        </Tab.Navigator>
      </SaldoProvider>
    </ClubsHomeProvider>
  );
}
