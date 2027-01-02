# Entregas 2 y 3: liquidaciones, «Ingresos» y resumen mensual

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Vicente pidió avanzar sin confirmaciones intermedias: se ejecuta en la misma sesión, con una revisión independiente al final.

**Goal:** saber cada lunes cuánto transferir y a quién, registrar la transferencia y que el recinto lo vea.

**Architecture:** la migración 291 agrega liquidaciones con líneas (reserva o ajuste), retenciones y RPC `security definer`. Un cron arma los lunes. La app suma una vista de pagos para tesorería y «Ingresos» para el recinto.

**Spec:** `docs/superpowers/specs/2026-12-29-pagos-y-liquidaciones-a-recintos-design.md`

## Global Constraints

- Los montos se calculan en el servidor; enteros en pesos; el total es la suma de las filas.
- Tesorería exige `aal2` siempre. Ningún dato bancario en avisos, registros ni errores.
- Español de Chile; nunca «plata»; sin nombres reales.
- Producción: sólo con el sí explícito de Vicente; migración antes que cliente.

## Decisiones

- **Desde cuándo se paga:** sólo reservas confirmadas desde que se encendió `mandato_recinto_obligatorio` por primera vez (`activado_at`). Así las reservas de prueba con saldo regalado nunca se liquidan, y apagar la bandera después no detiene los pagos.
- **Neto cero o negativo:** la liquidación no se crea; reservas y ajustes quedan pendientes y entran en la siguiente. Una que baja a cero por una retención se deshace igual.
- **Sacar una reserva de una liquidación** vive en un disparador de `reservas`: vale para la anulación y para cualquier otro camino que la cancele.
- **Pagar** exige la versión de la cuenta y el neto que se estaban viendo.
- **Resumen mensual:** cargos por fecha de confirmación; descuentos y transferencias por fecha de pago. El archivo lo dice: el criterio lo valida un contador.

## Review Focus

- Retener o anular mientras se marca pagada → no se paga un total distinto al visto.
- Doble toque en «Marcar pagada» → un pago y un aviso.
- El dueño cambia la cuenta entre armar y pagar → no se puede marcar pagada.
- Una reserva que termina el lunes a las 00:30 → cuenta para el domingo, ya jugada.
- Quien pagó borró su cuenta y la reserva se anula → no falla.

## Tareas

### 1. Servidor
- Create: `supabase/migrations/291_liquidaciones_a_recintos.sql` · Test: `supabase/tests/291_liquidaciones_a_recintos_test.sql`
- Produces (recinto): `admin_ingresos(uuid)`, `admin_liquidacion(uuid)`; permiso `ingresos`.
- Produces (tesorería): `tesoreria_pagos()`, `tesoreria_liquidacion(uuid)`, `tesoreria_por_liquidar(uuid)`, `tesoreria_retener(uuid,text)`, `tesoreria_liberar(uuid)`, `tesoreria_anular_reserva(uuid,text)`, `tesoreria_marcar_pagada(uuid,integer,integer,text)`, `tesoreria_resumen_mes(date)`.
- [ ] Arnés que falla sin la migración · [ ] migración · [ ] arnés verde · [ ] todos los arneses verdes

### 2. Reglas y servicios del cliente
- Create: `src/utils/liquidaciones.js` · Modify: `pagosRecinto.js`, `permisosAdmin.js`, `recinto.js`, `notificationTargets.js`
- [ ] Pruebas que fallan · [ ] código · [ ] verdes

### 3. Pantallas
- Create: `IngresosRecintoScreen.js`, `LiquidacionScreen.js`, `ResumenMensualScreen.js` · Modify: `PagosRecintosScreen`, `PanelRecintoScreen`, rutas y títulos
- [ ] Rutas con sus pruebas · [ ] recorrido real contra la base local

### 4. Cierre
- [ ] `npm run verify` · [ ] revisión independiente · [ ] notas de memoria
