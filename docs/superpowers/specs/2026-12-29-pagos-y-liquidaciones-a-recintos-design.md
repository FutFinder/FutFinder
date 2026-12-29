# Pagos y liquidaciones a los recintos

Fecha: 2026-12-29 · Estado: **propuesta, falta la aprobación de Vicente**

## Intención

El jugador paga $31.500: $30.000 de la cancha y $1.500 del cargo por servicio.
Todo entra por Flow a FutFinder. Vicente necesita:

1. entregarle al recinto sus $30.000 **menos la comisión de la pasarela**;
2. que FutFinder tribute **sólo por su comisión**, no por los $31.500;
3. que el recinto se haga cargo de los impuestos de su parte.

Hoy la app cobra y guarda cuánto le toca al recinto (`reservas.precio_total`),
pero no sabe a qué cuenta pagarle, no calcula cuánto se le debe ni registra que
se le pagó. Además promete otra cosa: «recibes el total completo».

**Vicente no tiene contador.** El diseño parte de lo que el SII ya respondió por
escrito, marca lo que no está confirmado y exige resolverlo antes del primer
cobro real. Este documento no reemplaza a un contador.

## Metas

- Cada semana se sabe, sin planilla aparte, cuánto transferir y a quién.
- El recinto ve cada reserva, el descuento y lo que recibió.
- Ninguna reserva se paga dos veces ni queda sin pagar.
- Queda un respaldo que muestra qué dinero era de terceros y cuál de FutFinder.
- Ningún recinto recibe reservas pagadas sin haber aceptado el mandato.

## No metas

- Transferir automáticamente. Vicente transfiere desde el banco.
- Emitir boletas o facturas desde la app. Al principio se emiten en el SII.
- Cambiar Flow, el cargo al jugador (5 %, entre $1.000 y $3.000) o el saldo.
- Permitir retiros de saldo.
- Recalcular reservas anteriores.

## Antimetas (sería un fracaso aunque funcione)

- Pagar a una cuenta bancaria cambiada por alguien que entró a la cuenta del dueño.
- Que un administrador sin permiso o un jugador vea el RUT o la cuenta bancaria.
- Que una liquidación ya pagada cambie de números.
- Que la app siga prometiendo «el total completo».

## Base tributaria

### Lo que respalda el modelo

| Punto | Fuente |
|---|---|
| Quien cobra por cuenta de otro no declara ese dinero como venta propia | SII, oficio 2282 de 2026 |
| La plataforma paga IVA sólo por su comisión: lo que pagó el cliente menos lo que se entrega al tercero, sin rebajar antes la pasarela | SII, oficio 2278 de 2026 |
| Si la plataforma sólo intermedia, el vendedor documenta directamente su venta | SII, oficio 145 de 2026 |
| Arrendar una cancha **sólo para hacer deporte** no paga IVA; sí puede pagarlo si tiene graderías u otras instalaciones comerciales | SII, oficio 2769 de 2022 |
| Para dinero que no es ingreso propio, Flow permite declarar «exentas» y «Otro (Cod. 99)» | Ayuda de Flow, pregunta 45, caso 3 |

Ninguno de los oficios de 2026 trata de canchas: aplicarlos acá es una inferencia.

### Quién emite qué

- **El recinto → jugador:** el documento por los $30.000. Si va con IVA o sin
  IVA depende de sus instalaciones y lo determina el recinto.
- **FutFinder → jugador:** boleta por los $1.500, IVA incluido.
- **FutFinder → recinto:** factura mensual por la suma de los descuentos de
  pasarela, IVA incluido.
- **Flow → FutFinder:** factura por su comisión.

### El ejemplo

Con una tarifa de Flow de 3,19 % + IVA (3,7961 %). La tarifa real se lee en el
panel de Flow antes de activar.

| | Monto |
|---|---:|
| Paga el jugador | $31.500 |
| Flow descuenta sobre el total | −$1.196 |
| Se transfiere al recinto: $30.000 − $1.139 | −$28.861 |
| Queda en FutFinder antes de impuestos | $1.443 |
| IVA de las comisiones ($1.500 + $1.139), menos el crédito de la factura de Flow | −$230 |
| **Queda antes del impuesto a la renta** | **$1.213** |

El recinto paga la pasarela de **su** precio; FutFinder paga la de su cargo
($57). Si el recinto pagara también esos $57, estaría costeando la comisión de
FutFinder.

### Lo que falta confirmar

Mientras no se confirme, se usa el valor de la derecha. **Las cuatro respuestas
son requisito para cargar las llaves de producción de Flow.**

| # | Duda | Se usa mientras tanto |
|---|---|---|
| 1 | ¿Basta que el recinto documente su arriendo y FutFinder sólo su cargo? | Sí |
| 2 | ¿El descuento de pasarela se factura al recinto como comisión afecta a IVA? | Sí |
| 3 | ¿Es correcto «exentas / Cod. 99» en Flow si el cargo de FutFinder lleva IVA y se documenta aparte? | Sí, con «siempre emito boleta» en el SII |
| 4 | ¿Cuándo se emite la boleta de los $1.500 si el jugador cargó saldo antes? | Al confirmarse la reserva; si se cancela y se devuelve, nota de crédito |

**Cómo confirmarlo sin contador**, en este orden:

1. Centro de Negocios de Sercotec o Núcleo de Apoyo Fiscal (NAF) de una
   universidad: orientan gratis a empresas chicas.
2. Una consulta pagada, por una vez, con un contador tributario.
3. Consulta escrita al SII, si las respuestas no coinciden. Puede demorar.

Desde el primer cobro real conviene tener un contador mensual: hay que declarar
IVA todos los meses.

## Enfoques considerados

1. **Liquidación semanal calculada por la app y transferencia a mano
   (elegido).** Con pocos recintos son unos minutos por semana, no depende de
   terceros y una persona mira cada pago. Deja de servir con decenas de recintos.
2. **Transferencia automática con un proveedor de pagos masivos.** Quita el
   trabajo manual, pero agrega contrato, costo y el riesgo de mandar dinero mal
   sin que nadie lo vea. Puede reemplazar sólo el último paso más adelante.
3. **Dividir el pago en la pasarela.** No calza con el saldo: una carga puede
   pagar varias reservas en recintos distintos. Vicente decidió mantener Flow.

## Cómo funciona

### 1. El recinto entrega sus datos

En el panel del recinto aparece «Datos de pago», **sólo para el dueño**: RUT,
razón social, correo de facturación, banco, tipo y número de cuenta. La cuenta
debe estar a nombre del mismo RUT.

En la misma pantalla acepta el mandato: FutFinder cobra en su nombre, descuenta
la pasarela y le transfiere el resto; el recinto documenta su arriendo y responde
por sus impuestos. Se guarda versión, persona y fecha.

**Sin cuenta confirmada y mandato vigente no se puede publicar ni recibir
reservas nuevas.** El servidor lo revisa al publicar, al crear y al confirmar.
Este control nace apagado y se enciende antes del primer cobro real, para no
cortar las pruebas con el recinto de muestra. Las reservas ya confirmadas siguen.

**Toda cuenta bancaria, la primera y cada cambio, la confirma Vicente por
teléfono** antes de recibir pagos. Se llama a un «teléfono de pagos» que Vicente
verifica y registra al aprobar el recinto; el dueño lo ve, pero no puede
cambiarlo desde la app. Cada cambio detiene los pagos y avisa a todos los dueños.

**Ver o cambiar estos datos exige verificación en dos pasos**, aunque la
exigencia general para el personal de recintos siga apagada.

**Si cambia el mandato**, se avisa con 30 días. Pasado el plazo sin aceptar, el
recinto deja de recibir reservas nuevas; lo que ya se le debe se paga igual.

**Si se va el dueño:** el último dueño no puede borrar su cuenta mientras queden
administradores o pagos pendientes; primero traspasa el recinto. El dueño nuevo
acepta el mandato y confirma la cuenta otra vez.

### 2. La reserva congela su descuento

Al confirmarse la reserva se guardan la base (`precio_total`: cancha y
adicionales), la tasa y el monto del descuento. Se aplica siempre, porque todo
pago pasa por el saldo y no se puede saber qué carga financió qué reserva.

La tasa vive en un solo lugar del servidor. Cambiarla afecta sólo a reservas
nuevas y exige avisar antes a los recintos.

### 3. Cada lunes se arma la liquidación

Entran las reservas confirmadas **que ya se jugaron** hasta el domingo a las
23:59, hora de Chile. Se transfiere el **jueves**, o el día hábil siguiente,
para que Flow alcance a depositar las cargas del fin de semana.

```
Liquidación · 5 al 11 de enero              Por pagar
Lun 5  20:00  Cancha 1     $30.000   −$1.139   $28.861
Mié 7  21:00  Cancha 2     $28.000   −$1.063   $26.937
                           $58.000   −$2.202   $55.798
```

- Una reserva puede estar en una sola liquidación; lo garantiza la base.
- La reserva cancelada antes de jugarse no entra: el jugador recupera todo y el
  recinto no paga descuento.
- **Retener:** Vicente puede retener una reserva jugada, con un motivo, hasta que
  marque la liquidación como pagada. Sale de esa liquidación y el recinto ve por
  qué. Termina de una de dos formas: se libera y entra en la siguiente, o se anula.
- **Anular una reserva ya jugada** no existe hoy: se agrega sólo para Vicente,
  para casos como una cancha cerrada. Quienes pagaron recuperan el 100 % en su
  saldo, con el cargo incluido, y el recinto no recibe nada por ella.
- Si esa reserva ya se había pagado, la liquidación no se toca: la siguiente
  lleva un ajuste negativo por lo transferido, con su motivo.
- Una liquidación puede cambiar mientras está «por pagar»; pagada, queda fija.
- Si el neto queda en cero o negativo, no se paga y el monto pasa a la siguiente.
  Si el recinto deja de operar con saldo en contra, lo asume FutFinder.
- Si un banco desconoce una tarjeta después de pagado el recinto, la pérdida es
  de FutFinder. No se le descuenta al recinto, que sí prestó la cancha.

### 4. Vicente transfiere y lo registra

En la app, una vista de «Pagos a recintos» muestra lo pendiente, con botón para
copiar los datos de cada transferencia. Al terminar se marca pagada con el
número de operación del banco. Se guarda a qué cuenta se pagó y ya no se edita.

El permiso para ver esta pantalla es **distinto del de moderador**: quien revisa
reportes no tiene por qué ver cuentas bancarias.

### 5. El recinto lo ve en «Ingresos»

```
Ingresos
Próximo pago · jueves 15 de enero          $55.798
Pagado · 8 de enero · operación 48213      $84.120
```

Al abrir una se ve el detalle por reserva y se puede descargar. Entra el dueño;
un administrador sólo si el dueño le da el permiso nuevo «Ver ingresos». El
recinto recibe un aviso cuando se le paga.

### 6. Resumen mensual

Un archivo para declarar: cargos cobrados a jugadores (boletas), descuentos por
recinto (facturas), dinero de terceros recibido, transferido y pendiente, y
cargos devueltos. Es un respaldo, no una declaración hecha.

## Textos que cambian

- `src/data/legal.js`: «El recinto recibe el precio completo de su cancha» pasa
  a explicar el descuento de pasarela; se agregan el mandato y el tratamiento de
  los datos bancarios. Sube `VERSION_LEGAL`: todos vuelven a aceptar.
- `ReservaRecintoScreen` y `CobrosScreen`: dejan de decir «recibes el total
  completo» y muestran descuento y neto.
- `ReservasScreen`: la invitación a sumar un recinto promete el precio completo.
- `ReservaRecintoScreen` y `recintoPantallas.js` (y su prueba): el plazo antiguo
  de «1 a 2 días hábiles» pasa a «el jueves siguiente».
- El jugador no ve cambios de precio.

## Restricciones

- Los cálculos de dinero viven en el servidor; la app sólo los muestra.
- Montos enteros en pesos. El descuento se redondea por reserva y el total es la
  suma de las filas.
- Los datos bancarios no aparecen en registros, avisos, correos ni en el
  repositorio, que es público.
- Cada paso de dinero se prueba con roles reales, no sólo como `postgres`.
- Toda migración a producción requiere el sí explícito de Vicente, y va antes que
  la versión de la app que la usa.

## Orden de entrega

1. **Datos de pago, mandato y descuento congelado**, con los textos nuevos.
2. **Liquidaciones, «Pagos a recintos» e «Ingresos».**
3. **Resumen mensual.**

Las entregas 1 y 2 deben estar listas antes del primer cobro real; la 3, antes
de que termine ese mes.

## Antes del primer cobro real

- [ ] Las cuatro dudas tributarias, respondidas.
- [ ] Mandato aceptado y cuenta confirmada en cada recinto publicado.
- [ ] Control de mandato encendido en el servidor.
- [ ] Tarifa real de Flow confirmada en el panel y cargada en el servidor.
- [ ] Flow en «exentas / Cod. 99» y modelo del SII en «siempre emito boleta».
      Flow no corrige lo que ya informó, así que va **antes** de cobrar.
- [ ] Cuenta separada para el dinero de los recintos.
- [ ] «Complejo Deportivo Alameda» despublicado (no borrado): es de muestra.
- [ ] Prueba completa: carga, reserva, partido jugado, liquidación y transferencia.

## Queda a criterio de quien construye

Nombres de tablas y funciones, numeración de migraciones, formato del archivo
descargable, validación del RUT y componentes de pantalla, siguiendo los que ya
usa el panel del recinto.

## Anexo: consulta lista para enviar

> Hola. Tengo una SpA en Chile con una app para reservar canchas de fútbol. El
> jugador paga $31.500 por Flow: $30.000 son del recinto y $1.500 son nuestra
> comisión. Actuamos por mandato del recinto y le transferimos los $30.000 menos
> $1.139 por el costo de la pasarela. Quiero confirmar:
>
> 1. ¿Basta que el recinto documente los $30.000 y nosotros sólo nuestros $1.500?
> 2. ¿Los $1.139 se los facturamos al recinto como comisión afecta a IVA?
> 3. En Flow, ¿corresponde declarar las operaciones como «exentas / Otro (Cod. 99)»
>    y en el SII «siempre emito boleta», si nuestra boleta va aparte?
> 4. El jugador puede cargar saldo y reservar otro día. ¿Emitimos la boleta al
>    cargar, al reservar o al jugarse el partido?
>
> Revisamos los oficios del SII 2278 y 2282 de 2026, 145 de 2026 y 2769 de 2022.
