// Las pantallas que se capturan de la app real. Cada toma: nombre del PNG,
// ruta de la app ({partido:Título} y {club:slug} se resuelven contra la base
// local), cuenta demo (por omisión matias), pasos opcionales ({ clic: 'texto' }
// o { scroll: px }) y un texto que la pantalla DEBE mostrar, para que una
// captura no salga en blanco o de otra pantalla.
export const TOMAS = [
  { nombre: 'inicio', ruta: '/inicio', debeDecir: 'Partidos cerca de ti' },
  { nombre: 'partidos', ruta: '/partidos', debeDecir: 'quedan' },
  { nombre: 'partido-unirme', ruta: '/p/{partido:Futbolito después de la pega}', debeDecir: 'Unirme al partido' },
  { nombre: 'partido-propio', ruta: '/p/{partido:Pichanga del jueves}', debeDecir: 'Pichanga del jueves' },
  { nombre: 'publicar', ruta: '/publicar', espera: 7000, debeDecir: 'partido' },
  { nombre: 'avisos', ruta: '/avisos', debeDecir: 'se unió' },
  { nombre: 'perfil', ruta: '/perfil', debeDecir: 'TrueScore' },
  { nombre: 'truescore', ruta: '/perfil/historial', debeDecir: 'TrueScore' },
  { nombre: 'club', ruta: '/clubes', espera: 10000, debeDecir: 'Rivales cercanos' },
  { nombre: 'club-desafiar', ruta: '/clubes', espera: 10000, pasos: [{ clic: 'Desafiar', espera: 2500 }], debeDecir: 'Desaf' },
  { nombre: 'club-explorar', ruta: '/clubes/explorar', espera: 7000, debeDecir: 'club' },
  { nombre: 'chat', ruta: '/chat', espera: 7000, debeDecir: 'Chat' },
];

TOMAS.push(
  { nombre: 'avisos-partidos', ruta: '/avisos', pasos: [{ clic: 'PARTIDOS', espera: 2500 }], debeDecir: 'se unió a tu partido' },
  { nombre: 'chat-partido', ruta: '/chat', espera: 7000, pasos: [{ clic: 'Pichanga del jueves', espera: 4000 }], debeDecir: 'pechera' },
);

TOMAS.push(
  { nombre: 'inicio-cerca', ruta: '/inicio', pasos: [{ scroll: 420, espera: 1500 }], debeDecir: 'Partidos cerca de ti' },
);

TOMAS.push(
  { nombre: 'bienvenida', ruta: '/Welcome', sinSesion: true, debeDecir: 'Crear cuenta' },
);
