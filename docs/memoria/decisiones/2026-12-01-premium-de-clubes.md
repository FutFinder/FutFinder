# 2026-12-01 — Premium de clubes

Estado: **en construcción**. Etapa 1 (plan y topes, migración 208) en
producción desde el 2026-12-01. Etapa 2 (nómina final y estadísticas,
migración 209) en producción desde el 2026-12-01. Etapa 3 (pagó/no pagó,
deuda y recordatorios, migración 210) en producción desde el 2026-12-01.
Etapa 4 (resumen en el chat, logros y racha, migración 211) en producción
desde el 2026-12-01. Etapa 5 (Galería de Trofeos, migración 212) en producción
desde el 2026-12-01. Pantalla Premium (precio por persona y advertencia) en
el cliente, con el botón de pago deshabilitado hasta la pasarela. Congelación al dejar de pagar
(migración 213) escrita y probada. Falta: el cobro de la suscripción (espera
la pasarela). Recordatorio: tope de uno cada 12 h por
pareja (contra el hostigamiento; sigue siendo manual).

## Contexto

- Se busca un ingreso mensual propio de FutFinder, que no dependa de los
  recintos ni del cargo por servicio de las reservas.
- Los clubes tuvieron planes Estándar y Premium hasta la migración 152
  (2026-10-02). Se retiraron porque lo único que el plan hacía era cambiar el
  tope de `check_club_limits()`; desde entonces todos tienen 26 integrantes y
  3 administradores, y los capitanes no tienen tope
  (`src/utils/clubLimits.js`).
- El campo `clubs.verificado` existe desde la migración 11, sólo lo puede
  escribir la plataforma (129) y ordena «Buscar rivales» y el buscador
  (verificados primero). Al 2026-12-01 ningún club de producción lo tiene.
- Al 2026-12-01 el club más grande de producción tiene 3 integrantes y
  ninguno pasa de 1 administrador: bajar los topes no afecta a nadie.
- El cargo por servicio de la 205 (5 %, piso $1.000, techo $3.000 por
  reserva) es otra fuente de ingreso y se decidió no tocarlo.

## Decisión

**Principio:** Premium le ahorra trabajo al administrador y le da presencia al
club. Nunca limita quién juega ni con quién.

**Precio:** $10.000 al mes por club. En la pantalla de contratación se muestra
también el monto por integrante ($10.000 ÷ integrantes, redondeado hacia
arriba a la centena: con 10 integrantes, $1.000 cada uno).

**Topes**

| | Gratis | Premium |
|---|---|---|
| Integrantes | 15 | 26 |
| Administradores | 2 | 5 |
| Capitanes | 2 | 5 |

**Lo que incluye**

1. **Sello Premium:** el check de `verificado` pasa a significar Premium y
   sólo lo tienen clubes Premium. Conserva el orden de «Buscar rivales»
   (Premium primero). El rótulo accesible deja de decir «Club verificado».
2. **Nómina de fin de partido:** al terminar un partido del club, la nómina
   muestra a la derecha de cada nombre: asistió, goles (+/−), asistencias
   (+/−), amarillas y rojas (opcionales), MVP del partido (uno) y pagó / no
   pagó. La marcan **administradores y capitanes**. Al cerrarla, todo queda
   guardado.
3. **Estadísticas acumuladas:** goleador, asistidor, MVP, asistencia y
   tarjetas del club. **No alimentan TrueScore ni la reputación:** pagar no
   puede dar poder sobre la reputación de otros.
4. **Deuda acumulada:** el «no pagó» de cada nómina se acumula a favor de
   **quien puso la plata** de ese partido. Esa persona ve:

   > **Te deben**
   > Diego — $8.000 (2 partidos)
   > Matías — $4.000 (1 partido)

   El monto por persona se propone desde la cuota del partido y quien pagó
   puede corregirlo al cerrar la nómina. FutFinder no mueve esa plata: sólo
   lleva la cuenta.
5. **Recordatorio de cobro:** manual, nunca automático. Sólo quien puso la
   plata se lo manda a su deudor con un toque, y le llega como push al
   teléfono.
6. **Resumen automático:** al cerrar la nómina llega al chat del club una
   tarjeta con resultado, goleadores y MVP («Ganamos 5-3 · Goles: Pedro 2,
   Juan 2, Diego 1 · MVP: Pedro»).
7. **Logros del club:** insignias como racha de 3 victorias (con fueguito),
   primera victoria, 10 partidos o valla invicta; se muestran en el club y se
   anuncian en el chat.
8. **Galería de Trofeos:** fotos de los trofeos reales que ganó el club.

**Si el club deja de pagar**

- Nada se borra: estadísticas, deuda, logros y galería se ocultan y vuelven
  al reactivar.
- El club vuelve a los topes gratis. Los integrantes que sobran quedan
  **congelados**, elegidos por menor actividad: partidos del club a los que
  asistió en los últimos 60 días según la nómina (si no hay nómina, las
  inscripciones a partidos del club); en empate, el que entró más reciente.
- Los administradores y capitanes que sobran no se congelan: vuelven a ser
  jugadores; se quedan los más activos de cada rol.
- 7 días de gracia desde que falla el pago: el administrador ve quiénes
  quedarían congelados, recibe avisos y puede cambiar a mano la selección.
- Un congelado sigue apareciendo en el club como «en pausa», conserva sus
  datos, no escribe en el chat ni se inscribe en partidos del club, no ocupa
  cupo y puede irse a otro club. Recibe un aviso que explica el porqué.
- Se descongela al renovar (todos) o cuando se libera un cupo (el congelado
  más activo primero).
- La pantalla de contratación lo dice antes de pagar: «Si el club deja de
  pagar, vuelve a 15 integrantes: los menos activos quedarán en pausa hasta
  que renueven».

**Lanzamiento:** al abrir la app se regala un mes de Premium. Antes del
lanzamiento, no.

## Consecuencias

- Hay que reintroducir el plan del club (lo que la 152 borró), con su estado
  de pago y vencimiento, y que `check_club_limits()` vuelva a depender de él.
  Las columnas de plan y `verificado` siguen fuera del alcance del cliente
  (129): sólo el servidor las cambia.
- El check deja de poder usarse como verificación de identidad del club. Si
  algún día hace falta, será otra insignia.
- Las estadísticas, la deuda y los congelados son datos nuevos con RLS propia;
  la deuda sólo la ven quien pagó y el deudor.
- El cobro de la suscripción depende de la pasarela, que espera a que exista
  la empresa (Flow y Apple Developer a nombre de la empresa). Falta confirmar
  si en iOS/Android debe ir por la compra integrada de Apple y Google o puede
  cobrarse desde la web.
- Orden sugerido de implementación: topes y pago; nómina y estadísticas;
  deuda y recordatorios; resumen, logros y galería; congelación al dejar de
  pagar.

## Documentos relacionados

- [Clubes](../funcionalidades/clubes.md)
- [Reservas](../funcionalidades/reservas.md)
- [Avisos y push](../funcionalidades/avisos-y-push.md)
- [Lanzamiento](../operacion/lanzamiento.md)
