// Guiones para grabar la app real (grabar.mjs). Cada paso usa lo que la app
// muestra de verdad: textos, etiquetas de accesibilidad y placeholders.
// Las marcas dicen en qué segundo empieza cada parte, para montar el Reel.
export const GUIONES = {
  publicar: {
    ruta: '/publicar',
    espera: 8000,
    async pasos({ espera, centrar, tocar, escribir, buscar, exacto, porEtiqueta, porPlaceholder, existe, marca }) {
      // ── Paso 1: formato y cupos ──
      await marca('modalidad');
      await espera(900);
      await tocar(buscar('Fútbol 5'), 'Fútbol 5');
      await espera(900);
      if (await existe(buscar('Cambiar a 10 jugadores'))) {
        await tocar(buscar('Cambiar a 10 jugadores'), 'la sugerencia de 10');
        await espera(900);
      }
      await centrar(buscar('¿Cuántos te faltan?'));
      await marca('faltan');
      for (let i = 0; i < 5; i++) { await tocar(porEtiqueta('Agregar un cupo', 1), '+ cupo'); await espera(380); }
      await espera(700);
      await centrar(buscar('Cuota por jugador'));
      await marca('cuota');
      await escribir(porPlaceholder('0'), '3000', { reemplazar: true });
      await espera(700);
      await centrar(buscar('Nivel del encuentro'));
      await marca('nivel');
      await tocar(buscar('Recreativo'), 'Recreativo');
      await espera(900);
      await centrar(buscar('Duración del partido'));
      await marca('duracion');
      await tocar(buscar('60 min'), '60 min');
      await espera(900);
      await centrar(buscar('TrueScore mínimo para unirse'));
      await marca('truescore');
      await tocar(buscar('75 o más'), '75 o más');
      await espera(1000);
      await centrar(buscar('Rango de edad'));
      await marca('edad');
      await tocar(buscar('18 a 35'), '18 a 35');
      await espera(900);
      await centrar(porPlaceholder('Agrega información sobre la cancha, el ambiente o lo que deben llevar'));
      await marca('descripcion');
      await escribir(porPlaceholder('Agrega información sobre la cancha, el ambiente o lo que deben llevar'), 'Traigan pechera clara y oscura ⚽');
      await espera(800);
      await tocar(buscar('Continuar'), 'Continuar');
      await espera(1400);

      // ── Paso 2: dónde y cuándo ──
      await marca('donde');
      await escribir(porPlaceholder('Ej: Pichanga del jueves'), 'Pichanga del viernes');
      await espera(500);
      await escribir(porPlaceholder('Ej: Cancha Los Olivos'), 'Cancha Los Robles');
      await espera(600);
      await tocar(buscar('Usar mi ubicación'), 'Usar mi ubicación');
      await espera(2200);
      // «Usar mi ubicación» completa la dirección y la comuna. Si no la
      // completó, se elige a mano.
      await marca('comuna');
      if (await existe(buscar('Elige una comuna'))) {
        await tocar(buscar('Elige una comuna'), 'Elige una comuna');
        await espera(1400);
        await centrar(buscar('Ñuñoa'));
        await tocar(buscar('Ñuñoa'), 'Ñuñoa');
        await espera(1200);
      }
      await centrar(buscar('Fecha'));
      await marca('cuando');
      await tocar(buscar('Mañana'), 'Mañana');
      await espera(700);
      await tocar(buscar('21:00'), '21:00');
      await espera(1000);
      await tocar(buscar('Continuar'), 'Continuar');
      await espera(1500);

      // ── Paso 3: aprobación, recordatorios y resumen ──
      await marca('paso3');
      await espera(900);
      await tocar(buscar('Manual'), 'Manual');
      await espera(1100);
      await tocar(buscar('Inmediata'), 'Inmediata');
      await espera(900);
      await centrar(buscar('Resumen antes de publicar'));
      await marca('resumen');
      await espera(1800);
      await centrar(buscar('Tus jugadores'));
      await marca('nomina');
      await espera(1000);
      // Dos asientos reservados pasan a cuentas de amigos y uno a un nombre.
      await tocar(porEtiqueta('Reemplazar por la cuenta de un amigo', 0), 'el + del asiento 2');
      await espera(1500);
      await marca('amigos');
      await tocar(porEtiqueta('Agregar a Camila Torres'), 'Camila Torres');
      await espera(1300);
      await tocar(porEtiqueta('Reemplazar por la cuenta de un amigo', 0), 'el + del asiento 3');
      await espera(1300);
      await tocar(porEtiqueta('Agregar a Felipe Soto'), 'Felipe Soto');
      await espera(1300);
      await tocar(porEtiqueta('Escribir un nombre', 0), 'el lápiz del asiento 4');
      await espera(1300);
      await marca('nombre');
      await escribir(porPlaceholder('Nombre'), 'Pancho');
      await espera(600);
      await tocar(exacto('Guardar'), 'Guardar');
      await espera(1500);
      await marca('nomina-lista');
      await espera(1200);
      await tocar(exacto('Publicar partido'), 'Publicar partido');
      await espera(3500);
      await marca('publicado');
      await espera(2500);
    },
  },
};
