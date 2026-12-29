# Aprobar recintos

Cómo se pasa de «alguien quiere sumar su complejo» a «su recinto está en el buscador».

**El segundo paso ya tiene pantalla** (migración 164): los recintos que piden revisión aparecen en la cola de moderación, dentro de la app, y se aprueban desde ahí. Desde la migración 275 el primero también: las solicitudes son la quinta cola, con el contacto y los botones «Autorizar», «Ya la contacté» y «Descartar». Las consultas de acá quedan para hacerlo a mano.

**Son dos permisos distintos y conviene no confundirlos.** El primero deja CREAR el recinto; el segundo deja PUBLICARLO. Tener el primero no acerca al segundo, y los dos los da FutFinder a mano.

## 1. Habilitar a alguien para crear su recinto

Llega una fila a `solicitudes_recinto` (la manda la persona desde la app, pestaña Reservas → «Quiero sumar mi recinto»). Trae nombre del recinto, dirección, comuna, nombre del dueño, teléfono, correo y —desde la migración 110— **cuántas canchas tiene, hasta seis fotos y los servicios que ofrece**.

**Las fotos están en el bucket privado `solicitud-fotos`** y la columna `fotos` guarda su RUTA, no una URL: se miran desde Supabase → Storage, o por el enlace firmado que trae el correo del aviso (vence a los 7 días). No son públicas porque el recinto todavía no entró.

**Los servicios usan el mismo catálogo cerrado que `complejo_servicios`**, así que al cargar el recinto se copian tal cual:

```sql
-- Con el complejo ya creado, copia lo que marcó el dueño en su solicitud.
-- Va directo a la tabla y no por `admin_actualizar_servicios`: esa RPC exige
-- `auth.uid()` y ser administrador del complejo, y en el editor de SQL no hay
-- sesión. Desde ahí se escribe como postgres, que no pasa por la RLS.
insert into public.complejo_servicios (complejo_id, servicio)
select '<complejo_id>', s
  from public.solicitudes_recinto sr, unnest(sr.servicios) as s
 where sr.id = '<solicitud_id>'
    on conflict (complejo_id, servicio) do nothing;
```

Los tres campos **pueden venir vacíos**: las solicitudes anteriores a la 110 no los tienen, y una app vieja tampoco los manda. `n_canchas` en `null` significa «no lo dijo», no «cero».

Lo que hay que mirar antes de aprobar sigue siendo lo que no está en la tabla: que el complejo exista, que quien escribe tenga que ver con él, y que vaya a trabajar en serio. Eso es una llamada, no una consulta.

```sql
-- Reemplaza el id por el de la solicitud.
begin;

update public.solicitudes_recinto
   set estado = 'aprobada', avisada_at = now()
 where id = '00000000-0000-0000-0000-000000000000'
returning solicitante_id, nombre_recinto, telefono;

-- Con el `solicitante_id` que devolvió la línea de arriba:
insert into public.autorizaciones_recinto (user_id, solicitud_id, nota)
values (
  '<solicitante_id>',
  '00000000-0000-0000-0000-000000000000',
  'Hablé con el dueño el <fecha>'
);

commit;
```

**La autorización es de un solo uso.** Se gasta en el momento en que la persona crea su recinto, en la misma transacción, así que dos toques del botón no pueden dar dos recintos. Quien tiene dos sedes manda dos solicitudes y se ven las dos.

Un índice único impide crear dos autorizaciones para la misma solicitud: aprobar dos veces por error no entrega dos recintos.

Desde ese momento, en «Mis recintos» esa persona ve **«Ya puedes crear tu recinto»** en vez del vacío de siempre.

## 2. Aprobar la publicación

El dueño carga sus canchas, horarios y precios, y cuando tiene al menos una cancha activa con horario puede apretar **«Mandar a revisión»**. Eso escribe `complejos.revision_pedida_at`.

**Se mira desde la app**, en Ajustes → Moderación, cuarta cola: «Recintos esperando revisión». Trae el nombre, la comuna, la dirección, cuántas canchas reservables tiene (sólo cuentan las activas y con horario, que es lo que exige la 82 para pedir la revisión) y **cuánto lleva esperando**, y se aprueba con un botón. Sólo la ve quien está en `public.moderadores`.

**Esto nació de un fallo y conviene recordar cuál.** Hasta la migración 164, apretar «Mandar a revisión» escribía la fecha y nada más: ni disparador, ni correo, ni cola. La app le decía al dueño «te avisamos» y no había dónde verlo. En producción, «los mojojo» lo apretó el 2026-09-14 y seguía esperando 35 días después. La otra puerta —«quiero sumar mi recinto»— sí está pensada para avisar, porque pasa por una Edge Function que manda un correo (la clave del proveedor se cargó el 2026-09-19; que el aviso llegue de punta a punta no está confirmado, ver [Reservas](../funcionalidades/reservas.md)); esta segunda, la de quien YA tiene recinto cargado, nació sin aviso.

Antes de aprobar conviene mirar la ficha como la va a ver un jugador: nombre, dirección, foto, precios. **Y sobre todo el punto del mapa** — es lo único que el dueño fija por su cuenta y lo que más rompe el buscador si está mal.

**Rechazar todavía no existe**, y es a propósito: hace falta decidir el motivo, si se puede volver a pedir y qué ve el dueño. Es la misma decisión que dejó los reportes de usuario sin resolver en la 151.

**Al dueño no se le avisa cuando lo aprueban.** Lo ve al abrir su panel, que pasa a decir «Aprobado, y todavía sin publicar». Avisarle necesitaría un tipo nuevo en `notifications_type_check` y un texto que alguien tiene que escribir.

Si hace falta hacerlo a mano —sin estar en el padrón, o desde el editor de SQL— sigue siendo lo de siempre (la misma consulta de la cola está en [Revisión diaria](revision-diaria.md)):

```sql
-- Lo que está esperando revisión.
select c.id, c.nombre, c.comuna, c.revision_pedida_at,
       (select count(*) from public.canchas_reservables k
         where k.complejo_id = c.id and k.activa) as canchas_activas
  from public.complejos c
 where c.revision_pedida_at is not null
   and not c.aprobado_futfinder
 order by c.revision_pedida_at;

update public.complejos
   set aprobado_futfinder = true
 where id = '<complejo_id>';
```

**Con `mandato_recinto_obligatorio` encendido (279)** falta un paso para publicar: la cuenta confirmada y el acuerdo aceptado. Tesorería anota el teléfono y confirma la cuenta en Ajustes → «Pagos a recintos», **llamando al número que ya se conocía**, no a uno que llegó junto con la cuenta.

Aprobar **no publica**: habilita al dueño a publicar cuando quiera. Publicar y despublicar siguen siendo suyos. Despublicar nunca exige nada — si un recinto tiene que salir del buscador, sale.

Quitar la aprobación (`aprobado_futfinder = false`) **no despublica** lo que ya está publicado; solo impide volver a publicar. Para bajar un recinto del buscador hay que poner `publicado = false`.

## Lo que no se hace por acá

`verificado_futfinder` es otra cosa: es la insignia que ve el jugador, y no tiene nada que ver con poder publicar. Un recinto aprobado y publicado puede no estar verificado.

## Cambiar el nombre o la dirección de un recinto aprobado

Desde la migración 272 el recinto no puede: la aprobación vale para lo que se revisó. Escriben por «Reportar un problema» y se cambia acá (sin sesión, el disparador `tg_recinto_aprobado` deja pasar). Antes de aprobarse lo editan ellos. Si cambia de lugar, van juntos dirección, comuna, región y coordenadas.

```sql
update public.complejos
   set nombre = '<nombre>', direccion = '<dirección>', updated_at = now()
 where id = '<complejo_id>'
returning nombre, direccion, comuna, latitud, longitud;
```

## Solicitudes que llegaron sin correo

Los avisos por correo tienen tope diario (272), para no gastar el cupo de los códigos de registro. La solicitud se guarda siempre y aparece igual en Moderación. Las que nadie atiende en 24 horas salen en el aviso diario de salud (274 y 275).

## Notas relacionadas

- [Reservas](../funcionalidades/reservas.md)
- [Base de datos](../arquitectura/base-de-datos.md)
