# Entrega 1: datos de pago, mandato y descuento congelado

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Vicente pidió avanzar sin confirmaciones intermedias: se ejecuta en la misma sesión, con una revisión independiente al final.

**Goal:** que el dueño entregue su cuenta y acepte el mandato, que Vicente la confirme, y que cada reserva confirmada congele su descuento de pasarela.

**Architecture:** la migración 279 trae tablas sin políticas de cliente y RPC `security definer`. El control que exige mandato y cuenta nace apagado (`mandato_recinto_obligatorio`). La app agrega dos pantallas: «Datos de pago» (dueño) y «Pagos a recintos» (tesorería).

**Spec:** `docs/superpowers/specs/2026-12-29-pagos-y-liquidaciones-a-recintos-design.md`

## Global Constraints

- Español de Chile; nunca «plata»; sin nombres reales en ejemplos.
- Los montos se calculan en el servidor. Descuento: `round(base * 0.0319 * 1.19)`; $30.000 → $1.139.
- RUT y cuenta nunca van en avisos, registros ni errores.
- Datos de pago y tesorería exigen `aal2` siempre, sin mirar `mfa_obligatoria_staff`.
- Producción: sólo con el sí explícito de Vicente, migración antes que cliente.

## Review Focus

- Vicente confirma mientras el dueño cambia la cuenta → no se confirma la cuenta nueva sin verla.
- RUT con puntos, sin guion o con `k` minúscula → se acepta y se guarda igual.
- Doble toque en Guardar o Aceptar → un solo cambio y un solo aviso.
- Dueño sin verificación en dos pasos → se le lleva a activarla y vuelve, no un error seco.
- Falla la red al leer los datos → reintentar, nunca un formulario vacío que invite a sobrescribir.

## Tareas

### 1. Servidor
- Create: `supabase/migrations/279_datos_de_pago_y_mandato_del_recinto.sql`
- Test: `supabase/tests/279_datos_de_pago_y_mandato_del_recinto_test.sql`
- Produces: `admin_datos_pago(uuid)`, `admin_estado_pago(uuid)`, `admin_guardar_datos_pago(uuid,text,text,text,text,text,text)`, `admin_aceptar_mandato(uuid,text)`, `soy_tesorero()`, `tesoreria_recintos()`, `tesoreria_fijar_telefono(uuid,text)`, `tesoreria_confirmar_cuenta(uuid,integer)`, `calcular_descuento_pasarela(integer)`; `descuento_pasarela` y `neto` en agenda y detalle.
- [x] Arnés que falla sin la migración · [x] migración · [x] arnés verde · [x] todos los arneses verdes

### 2. Reglas y servicios del cliente
- Create: `src/utils/datosDePago.js` (RUT, bancos, validación, estados), `src/services/pagosRecinto.js`
- Modify: `recintoAgenda.js` (`desgloseComision` suma `descuento`), `recintoPantallas.js` (`textoDineroDelDia`, jueves)
- [x] Pruebas de Node que fallan · [x] código · [x] verdes

### 3. Pantallas
- Create: `DatosPagoRecintoScreen.js`, `PagosRecintosScreen.js`
- Modify: `PanelRecintoScreen`, `SettingsScreen`, `AppNavigator`, `direcciones`, `titulos`, avisos
- [x] Rutas con sus pruebas · [x] recorrido real en el navegador contra la base local

### 4. Textos
- Modify: `legal.js` (sube `VERSION_LEGAL`), `ReservaRecintoScreen`, `CobrosScreen`, `ReservasScreen`
- [x] Ningún texto promete «precio completo» ni «1 a 2 días hábiles»

### 5. Cierre
- [x] `npm run verify` · [x] revisión independiente · [x] notas de memoria · [ ] commit y push cuando la migración esté en producción
