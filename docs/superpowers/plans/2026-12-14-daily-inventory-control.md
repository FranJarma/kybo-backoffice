# Control de Inventario Diario — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans when implementation is authorized. Steps use checkbox syntax. Implementation authorized by the user on 2026-12-14. Production activation and real stock corrections remain separate operational actions.

**Goal:** Que la encargada declare todos los insumos antes de abrir y que sólo administración pueda investigar diferencias contra ventas y movimientos, sin perder evidencia al corregir existencias.
**Architecture:** Sesiones de apertura y observaciones inmutables, comparación privada versionada sobre el ledger existente, conciliación explícita por administrador e integración con la jornada. No crear otro motor de stock.
**Tech Stack:** Next.js App Router, React/TypeScript, Drizzle/PostgreSQL/PGlite, Zod, componentes existentes, Vitest y Playwright. Usar versiones del repositorio y pnpm.
**Spec:** [Diseño propuesto completo](../specs/2026-12-14-daily-inventory-control-design.md).
**Base:** `ec48f8708e0c98d99ba1d703f5a0f056f0baadb3`, revisada el 2026-12-14. **Estado:** implementación autorizada el 2026-12-14; casillas pendientes hasta verificar cada entrega.

## Global Constraints

- Respetar `AGENTS.md` y `DESIGN.md`. Antes de escribir código Next, leer la documentación pertinente instalada en `node_modules/next/dist/docs/`. No actualizar dependencias como parte de esta funcionalidad.
- Este plan sustituye el alcance de conteos del plan histórico `2026-10-22-daily-operations-02-counts.md`: todos los insumos cada apertura y revisión sólo `admin`. No implementar apertura/cierre/semanal, acceso de staff o aprobación de manager por arrastre del documento antiguo.
- UI en español; código e identificadores en inglés. Nombre exacto: **Control de Inventario Diario**, área **Negocio**.
- No autoajustar stock al observar/enviar; no borrar declaraciones, comparaciones, investigaciones o movimientos previos.
- Admin personal para análisis, configuración, excepción y conciliación. Manager personal captura en su sucursal. `staff`/cuenta compartida no acceden en esta versión. El responsable nunca se acepta desde el formulario.
- DTO de captura y DTO administrativo separados; autorización en servidor antes de replay; sin datos privados en RSC, JSON, errores o eventos operativos compartidos.
- Cantidades exactas con utilidades de inventario; cero válido, vacío pendiente, costo desconocido distinto de cero. No truncar el catálogo a 100 filas.
- Un día de conteo es una jornada de apertura con zona horaria/política explícita. El análisis usa intervalos entre cortes físicos, no fecha de cobro ni receta vigente.
- Política aprobada: piloto en `monitor`, luego `required` con excepción admin cuando el piloto esté validado. Esquema inicialmente `disabled`; activación por configuración administrativa, sin modificar stock real como parte de instalar.
- Pruebas de DB exclusivamente descartables. PGlite: `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only`. Concurrencia real: `KYBO_TEST_DATABASE_URL` exclusivo con prefijo de base `kybo_test_`; nunca usar `DATABASE_URL` como fallback.
- El migrador genérico `scripts/migrate.ts` está deshabilitado. No habilitarlo ni ejecutar `pnpm db:migrate` sobre producción para esta tarea. Preparar/aplicar una migración aditiva verificada por el circuito específico.
- No mezclar con PR24 (`fix/pg-installation`). El presente trabajo entrega diseño/plan sin abrir otro PR de documentación. La futura implementación puede dividirse en cambios revisables, manteniendo la funcionalidad desactivada hasta completar las garantías.

## Review Focus

| Riesgo prioritario                                        | Prueba que debe impedir la regresión                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Una encargada obtiene diferencias por API o replay        | Matriz de acceso completa, revocación de admin antes de replay, inspección JSON/RSC y respuestas neutras.                               |
| Conciliar borra o vuelve a descontar una pérdida          | Secuencia 100−30→65; ajuste −5; 65−20→42 produce −3 y mantiene el −5 histórico.                                                         |
| Una venta/reserva durante el conteo desincroniza el corte | Dos conexiones PostgreSQL: escritor pendiente antes/durante snapshot, cambio de reserva sin revisión de lote y movimientos neto cero.   |
| Un conteo viejo reemplaza el saldo actual                 | Movimiento después de envío → conciliación rechazada sin cambios; recuento como evidencia nueva.                                        |
| Ventas/producción generan falsos faltantes                | Consumo por preparación/directo, devolución/cancelación física, recetas históricas, preparado intermedio y envases sin doble descuento. |

## Estructura prevista y límites

- `src/db/inventory-count-schema.ts`: tablas, FK, índices y restricciones de sesiones/evidencia.
- `src/modules/inventory-counts/{types,validation,access,settings,scope,schedule}.ts`: contratos, permisos, catálogo completo y política de jornada.
- `src/modules/inventory-counts/{snapshot,commands,capture-queries}.ts`: borradores, tokens/cortes y envío sin tocar balances.
- `src/modules/inventory-counts/{movement-classification,comparison,review-queries,reconciliation,review-commands}.ts`: cálculo reproducible, investigación y ajustes administrativos.
- `src/modules/inventory-counts/{http,opening-gate,readiness}.ts`: transporte, bloqueo opcional y diagnóstico previo de lectura.
- `src/components/inventory-counts/{count-page,count-form,count-history,review-list,review-detail,count-settings}.tsx`: superficies separadas por permiso, reutilizando componentes base.
- Rutas `/operations/inventory-control` y `/operations/inventory-control/reviews`; APIs de captura y revisión bajo `/api/inventory/daily-controls`.

Separar sólo responsabilidades que tengan contrato propio; se puede agrupar un archivo pequeño sin alterar estas fronteras de seguridad. No extraer un framework genérico de auditoría ni introducir un proveedor nuevo.

## Task 1. Sesiones completas y evidencia protegida

**Resultado revisable:** crear una sesión de apertura única de sucursal con todos los insumos y permisos correctos, sin cambiar stock.

**Files:** crear `src/db/inventory-count-schema.ts`, `src/modules/inventory-counts/{types,validation,access,settings,scope,schedule}.ts`, `tests/inventory-count-schema.integration.test.ts`, `tests/inventory-count-scope.integration.test.ts`, `tests/inventory-count-schedule.test.ts`; modificar `src/db/schema.ts`, `drizzle/meta/_journal.json`, `tests/helpers/data-model-database.ts`. Crear la siguiente migración libre: a la fecha sería `drizzle/0038_inventory_counts.sql`; confirmar el número al ejecutar, no reutilizar `0026`.

**Contracts:** `CountMode = "disabled" | "monitor" | "required"`; tipo `opening/recount`, captura `draft/submitted/cancelled`, revisión privada independiente. Una apertura por sucursal/fecha, recuentos complementarios autorizados con IDs propios. `ensureOpeningSession(db, actor, {requestId, expectedSettingsRevision})`; `saveCountSettings(...)` sólo admin. Usar la matriz de entidades y FK de §7 del diseño. La lista congelada incluye artículo/ubicación/unidad/conversión/revisión, además de excepciones explícitas.

- [x] Escribir primero casos fallidos: sesión duplicada de la misma apertura, FK cruzada entre sucursales, cantidad cero, inmutabilidad de observaciones enviadas, más de 100 artículos, insumos sin saldo, artículo archivado con saldo, insumo nuevo y artículo no controlado visible como no comparable.
- [x] Probar alcance que cambia durante borrador: manifiesto con nueva revisión y filas nuevas requeridas; revisión anterior no se envía. Después de enviado, la lista original permanece y el cambio rige para siguiente apertura/recuento complementario. Probar asignación inicial y relevo admin con autor por fila conservado.
- [x] Implementar schema/migración aditiva, contratos y consultas de alcance completo. No poblar cantidades reales ni reusar baselines de transición. Los borradores pueden cambiar; la evidencia enviada y sus decisiones se anexan.
- [x] Implementar configuración por sucursal: vigencia/días/horario de apertura y frontera de jornada, política, ubicaciones y exclusiones admin. No inventar horarios. Derivar día vigente y vencimiento sin bloquear al cruzar medianoche; una fecha cerrada no crea incumplimiento.
- [x] Probar rollback de migración, repetición segura del esquema y conservación de tablas previas. Garantizar que cambios de alcance posteriores no alteran el manifiesto de una sesión enviada.
- [x] Verificar: `pnpm test tests/inventory-count-schedule.test.ts`; luego `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only pnpm test tests/inventory-count-schema.integration.test.ts tests/inventory-count-scope.integration.test.ts`.
- [x] Commit acotado: `feat(inventory): add daily count sessions and immutable evidence`.

## Task 2. Captura con borradores y corte verificable

**Resultado revisable:** manager registra y envía un conteo completo, igual o diferente al esperado, sin recibir análisis ni modificar stock.

**Files:** crear `src/modules/inventory-counts/{snapshot,commands,capture-queries}.ts`, `tests/inventory-count-capture.integration.test.ts`, `tests/inventory-count.concurrency.test.ts`; extender `src/modules/operations/command.ts` con autorización previa a replay; adaptar `tests/helpers/postgres-data-model.ts` o crear helper exclusivo que aplique las migraciones nuevas a una DB vacía. Revisar, y sólo modificar si el protocolo lo exige, `inventory/{locking,ledger,reservation-batch,consume-reservations,scoped-adjustments}.ts` y `production/review-result.ts`; incluir `inventory/{reservations,reassignment}.ts` y `src/app/api/inventory/recalls/route.ts` en la verificación del protocolo.

**Contracts:** `getCountCapture(db, actor, sessionId)` con allowlist de campos neutros; `startCountEntry(tx, ctx, entryId)` devuelve token opaco; `saveCountDraft(...)` usa revisión; `submitCountSession(...)` devuelve sólo ID/estado/revisión/cobertura de captura. El cliente no manda esperado, actor ni tiempos confiables.

- [x] Escribir casos fallidos: cero válido, vacío incompleto, delta cero válido, actor falso rechazado, envío repetido idéntico, otra sucursal/otro responsable, borrador obsoleto y stock/reservas/valor/ledger idénticos antes y después de observar/enviar.
- [x] Implementar el contrato fijo del diseño: `READ COMMITTED` explícito; locks de filas de conteo, después todos los ámbitos mediante una sola llamada ordenada a `lockStock`; lectura de `MAX(sequence)` por `(branchId,itemId,locationId)` en sentencia posterior a adquirir locks. Persistir corte (0 si vacío) y calcular intervalo `A < sequence <= B` del mismo ámbito. Confirmar secuencia ascendente `CACHE 1`, sin ciclo/reinicio/preasignación. Si se viola, bloquear activación, no reemplazar por un timestamp. Ampliar de forma aditiva el tipo `transactionConfig` de `executeCommand` para permitir este aislamiento explícito.
- [x] Implementar snapshots internos por fila con lotes, físico, reservado, bloqueo/revisión global de lote y bloqueo/revisión de saldo local separados, configuración/conversión y frontera; incluir membresía y contadores allocated/consumed/released de todas las asignaciones, incluso liquidadas, para detectar reservar→liberar. Tokens aleatorios opacos que referencian snapshots del servidor, sin cantidades codificadas legibles para el cliente. Medir consulta histórica indexada sin truncarla; no adoptar una optimización que pierda cambios ABA. Envío bajo locks breves en orden estable, incluida detección de movimientos con neto cero.
- [x] Si hubo cambios, marcar únicamente filas afectadas para recuento, conservar texto como borrador y exigir nueva medición. Validar toda la lista al enviar; una fila omitida no se convierte en cero. Permitir cierre con exclusiones sólo por decisión admin, conservando cobertura parcial.
- [x] Ejecutar pruebas PGlite del primer paso. Ejecutar concurrencia real con dos conexiones a PostgreSQL descartable: transacción anterior pendiente con commit y rollback, writer posterior esperando locks, commit fuera de orden de otro artículo, reserva/liberación sin incremento de revisión, bloqueo/desbloqueo local y recall/liberación global con saldo final idéntico, primer movimiento en saldo cero y transferencias entre ubicaciones. No adquirir locks de documentos después del stock; retry por deadlock no duplica evidencia. Un pase en PGlite no prueba concurrencia multi conexión.
- [x] Commit acotado: `feat(inventory): capture opening counts without mutating stock`.

## Task 3. Comparación privada entre aperturas y ventas

**Resultado revisable:** admin puede explicar la diferencia de un insumo con su referencia física y los documentos que entraron en el cálculo.

**Files:** crear `src/modules/inventory-counts/{movement-classification,comparison,review-queries}.ts`, `tests/inventory-count-comparison.test.ts`, `tests/inventory-count-sales.integration.test.ts`; leer/reutilizar `src/modules/fulfillment/{service,quantities}.ts`, `src/modules/sales/reservation.ts`, `src/db/{modifier,fulfillment-event,stock-movement}-schema.ts`, `src/modules/inventory/{decimal,valuation}.ts`. No cambiar cuándo consume una venta como atajo para calcular el informe.

**Contracts:** `buildCountComparison(tx, adminCtx, observationId)` persiste versión reproducible; `getCountReview(...)` sólo admin. Campos distintos: `expectedFromPreviousObservation`, `bookPhysicalAtCutoff`, `observedQuantity`, `periodDifference`, `bookAdjustmentNeeded`, `coverage`, `limitations`, `movementIds`, `comparisonVersion` y costo/tolerancia de referencia.

- [x] Pruebas fallidas de fórmula: ejemplo 100+20−40−2→73 da −5; primer conteo sin pérdida diaria atribuida; salto de varios días; traslado dentro de sucursal neto cero; costo desconocido frente a costo real cero; ajuste libre previo no oculta faltante; merma sigue visible cuando diferencia final es cero.
- [x] Clasificar movimientos físicos y separar correcciones `count/opening`/conciliaciones. Guardar membresía/desglose y política de clasificación usada. Una reclasificación administrativa crea otra versión; no modifica el documento original.
- [x] Detectar indicios de registro tardío (fecha declarada anterior al baseline) y pendientes declarados al enviar; mantener resultado provisional. Probar A100 incluye recepción10 pendiente de registrar, +10 asentado después y B100: no tratar −10 como pérdida concluyente. La atribución admin `covered_by_observation` produce nueva comparación de 0 sin modificar ledger; mismo día sin hora no permite inferir momento físico.
- [x] Unir ventas con componentes históricos y cumplimiento físico: preparación de receta, despacho directo, porciones parciales, modificadores, combos, cancelación antes/después de preparar, devolución física frente a reembolso. Verificar coherencia de consumos y señalar pendientes/datos faltantes sin asumir robo.
- [x] Probar producción de preparado: materia prima sale al producir; preparado entra y después sale con la venta, sin nueva explosión de ingredientes. Agregar envase configurado y componente faltante/no controlado para validar cobertura, no inventar consumos.
- [x] Mantener diferencias bajo tolerancia para tendencias, valorar a costo de referencia conocido y mostrar cobertura. Una referencia pendiente de revisión es provisional. Cambiar la receta actual no cambia la comparación histórica.
- [x] Verificar `pnpm test tests/inventory-count-comparison.test.ts tests/fulfillment-quantities.unit.test.ts`; `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only pnpm test tests/inventory-count-sales.integration.test.ts`.
- [x] Commit: `feat(inventory): explain daily differences from physical movements`.

## Task 4. Revisión administrativa y conciliación que conserva evidencia

**Resultado revisable:** admin revisa, pide recuento o ajusta una observación vigente; no desaparecen faltantes ni se duplica su efecto al día siguiente.

**Files:** crear `src/modules/inventory-counts/{review-commands,reconciliation}.ts`, `tests/inventory-count-review.integration.test.ts`, `tests/inventory-count-reconciliation.integration.test.ts`; extraer helper transaccional de `src/modules/inventory/scoped-adjustments.ts` si es necesario, conservando API de usos legítimos; modificar `src/modules/operations/command.ts` y `inventory-counts/access.ts` para comandos admin antes de replay.

**Contracts:** `recordCountReview`, `requestCountCorrection`, `amendCountTranscription`, `assignCountSession`, `createRecountSession`, `classifyMovementTiming`, `reconcileCountEntry(tx, adminCtx, operationId, {observationId, expectedRevision, reason, lots, excess?})`. Revisar y ajustar son acciones distintas. `lots` contiene IDs/cantidades/revisiones explícitos; un excedente necesita información/origen de lote. Vínculo único observación→conciliación.

- [x] Pruebas fallidas: manager no revisa ni concilia; un admin degradado no recupera resultado por replay; igualdad se revisa sin movimiento; doble conciliación no duplica; falta en segundo lote revierte el primero; reservas protegidas y valor desconocido conservado.
- [x] Implementar eventos privados sin mutar evidencia. Separar enmienda de transcripción (admin, evidencia, conserva corte original y versiona comparaciones dependientes) de recuento físico (sesión complementaria asignable a manager, token/corte nuevos, nuevo baseline posterior). Un recuento de hoy no sobrescribe ayer ni cierra incidentes; un baseline en disputa produce resultado provisional. Probar ambos con movimientos intermedios.
- [x] Anexar atribuciones temporales de movimientos con ámbito, IDs, motivo/evidencia y versión; regenerar comparaciones afectadas preservando anteriores. Probar recepción tardía cubierta por baseline, ausencia de precisión intradía y prohibición de alterar el ledger.
- [x] Conciliar sólo contra snapshot vigente bajo locks; si hubo movimiento/reserva posterior, devolver conflicto neutro donde corresponda y pedir nuevo recuento. No aplicar como stock actual una cantidad observada horas antes. No liberar reservas ni adivinar reparto entre lotes.
- [x] Probar la cadena completa: A100−30→B65 (−5), conciliar −5, siguiente65−20→C42 (−3). Probar también que una conciliación pendiente cambia la brecha del libro pero no se cuenta como nueva pérdida cada mañana.
- [x] Verificar `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only pnpm test tests/inventory-count-review.integration.test.ts tests/inventory-count-reconciliation.integration.test.ts tests/stock-tracking.integration.test.ts`.
- [x] Commit: `feat(inventory): review and reconcile counts with preserved history`.

## Task 5. API privada y cierre de correcciones que eluden el control

**Resultado revisable:** ningún no administrador obtiene análisis; manager no compensa una diferencia mediante ajustes libres cuando el control está activado.

**Files:** crear `src/modules/inventory-counts/http.ts` y rutas `src/app/api/inventory/daily-controls/route.ts`, `[id]/route.ts`, `[id]/entries/[entryId]/route.ts`, `[id]/submit/route.ts`, `reviews/route.ts`, `[id]/review/route.ts`, `[id]/reconcile/route.ts`, `[id]/corrections/route.ts`, `settings/route.ts`, `overrides/route.ts`; crear `tests/inventory-count.http.test.ts`, `tests/inventory-count-access.integration.test.ts`; modificar `src/modules/operations/command.ts`, `src/modules/inventory/scoped-adjustments.ts`, `src/components/inventory/inventory-manager.tsx` según capacidades de la política.

**Contracts:** captura GET/POST/PATCH explícitos, acciones de fila `start/save`, envío POST neutro; revisión/configuración/conciliación admin, consultas por ID+sucursal. Reutilizar `requestInput` y `privateJson`. Todas las rutas devuelven tipos permitidos, no filas completas con propagación de objetos.

- [x] Pruebas fallidas de matriz admin/manager/staff/store: lectura directa de revisión, filtros privados, otra sucursal, roles revocados, replay de acciones administrativas y del ajuste legado, origen/tamaño inválido, esquema faltante con 503 seguro.
- [x] Integrar permisos antes de replay, incluyendo `adjust` con `kind=count/opening` si la política de sucursal está habilitada. No depender de ocultar el botón. Mantener lectura operativa existente y recepciones/mermas/producción/consumo interno con trazabilidad.
- [x] Permitir solicitudes neutras de corrección propias; la encargada no puede abrir nuevas versiones finales libremente ni resolver la investigación; sí puede capturar un recuento complementario autorizado y asignado por admin con DTO neutro. Datos administrativos nunca se incorporan a `stockOperations.result` de una acción de captura.
- [x] Inspeccionar todos los serializados: ningún esperado/delta/costo/tolerancia/`hasAlert`/estado privado en JSON, error, cache compartida, RSC o tarea. No reutilizar el DTO de `getDailyOperationSnapshot` para la planilla.
- [x] Separar razones públicas de movimientos de notas privadas de investigación; documentar el límite de inferencia desde inventario existente, sin prometer ceguera global.
- [x] Verificar `pnpm test tests/inventory-count.http.test.ts`; `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only pnpm test tests/inventory-count-access.integration.test.ts tests/inventory-count-capture.integration.test.ts`.
- [x] Commit: `feat(inventory): enforce private count review and controlled adjustments`.

## Task 6. Pantalla diaria táctil y revisión del dueño

**Resultado revisable:** encargada completa la planilla desde tablet; dueño inspecciona diferencias y documentos desde su vista privada.

**Files:** crear `src/app/(operations)/operations/inventory-control/page.tsx`, `src/app/(operations)/operations/inventory-control/reviews/page.tsx`, `src/components/inventory-counts/{count-page,count-form,count-history,review-list,review-detail,count-settings}.tsx`, `tests/inventory-count-ui.test.ts`, `tests/e2e/daily-inventory-control.spec.ts`; modificar `src/lib/navigation.ts`, extender `tests/navigation.unit.test.ts`. Si hace falta helper admin para página, añadirlo en `src/lib/page-access.ts` delegando autorización al servidor existente.

- [x] Probar primero navegación por rol, ausencia de revisión en RSC de manager, cero/vacío, grupos con más de 100 insumos, avance global con filtros, cambio de sucursal y limpieza de datos privados al cambiar usuario.
- [x] Implementar carga sin valores esperados/prellenado; búsqueda estable por nombre, ubicación, unidad y presentaciones versionadas, notas, declaración de movimientos físicos aún sin registrar, guardado en servidor, indicador de guardado y envío neutro. Conservar texto tras desconexión/conflicto, exigir revalidación antes de enviar. No anunciar guardado exitoso si falló.
- [x] Implementar revisión con pestañas/rutas realmente protegidas, rango de fechas/insumo/sucursal en query string siguiendo el patrón existente; distinguir brecha del período, del libro, pérdidas declaradas y datos no comparables. Enlazar documentos que explican cada fila.
- [x] Crear pruebas de navegador admin/manager: carga completa con un faltante, confirmación idéntica, revisión sólo admin, recuperación de borrador, recuento pedido y error por cambio de stock. Examinar respuestas de red además de texto visible.
- [x] Verificar a 768×1024, 1024×768 y móvil 390×844: objetivos 44–48px, teclado/foco, scroll, unidades, botón final y progreso. Reutilizar `SearchCombobox` y tokens; no instalar UI nueva.
- [x] Preparar un runner de E2E seguro si el actual sigue dependiendo del migrador genérico deshabilitado: `scripts/e2e-inventory-counts.ts`, con base/directorio y usuarios ficticios propios, migraciones explícitas y limpieza. No reactivar `scripts/migrate.ts` para hacer pasar el test.
- [x] Verificar `pnpm test tests/inventory-count-ui.test.ts tests/navigation.unit.test.ts`; E2E focalizado con el runner descartable creado; `pnpm typecheck`, lint sólo de archivos tocados y `pnpm build`.
- [x] Commit: `feat(inventory): add daily count and owner review screens`.

## Task 7. Jornada, recordatorio neutro y política de apertura

**Resultado revisable:** cada apertura tiene un control y el modo elegido se cumple en servidor para todos los canales.

**Files:** crear `src/modules/inventory-counts/opening-gate.ts`, `tests/inventory-count-opening.integration.test.ts`; modificar `src/modules/inventory-counts/schedule.ts`, `src/modules/sales/service.ts` (`create`, `addOrder`), `src/modules/cash/service.ts` (apertura), `src/modules/daily-operations/{reconcile,presentation,queries}.ts`, `src/components/daily-operations/manager.tsx` según recordatorio y `tests/daily-operation-presentation.test.ts`. Adaptar `daily-operations/{access,commands}.ts` sólo si necesitan reconocer la tarea neutra y su enlace; no inventar otro comando que ajuste stock desde esa tarea.

**Contract:** `assertDailyInventoryGate(tx, ctx, {instant, operationKind})`; `authorizeOpeningOverride(...)` sólo admin, motivo/vigencia por sucursal/jornada. Estado leído atómicamente con operación para evitar carreras con cambios de política. Orden de locks compatible con Caja/stock, sin invertirlo entre create/addOrder/apertura/reconciliación.

- [x] Implementar la política aprobada: piloto `monitor` y posterior `required` con excepción admin; conservar `disabled` al instalar. `monitor` informa pendiente al dueño; `required` exige envío completo o excepción. La revisión privada posterior nunca bloquea la apertura.
- [x] Probar modo obligatorio por mostrador/mesa/delivery y agregado de comandas, con Caja activa e inactiva. Cubrir directamente servicios, no sólo botones o apertura de Caja. Un replay de una venta ya existente no crea otra ni exige inventar un nuevo conteo.
- [x] Probar transición de jornada según frontera configurada, sesión posterior a medianoche, días cerrados, cambio de zona horaria/configuración, exclusión parcial, excepción admin y revocación antes de replay. No filtrar los movimientos del informe por `sales.businessDate`.
- [x] Permitir completar/preparar/entregar/cobrar pedidos existentes y resolver devoluciones/cancelaciones; si alteran stock durante un conteo se aplica el conflicto de T2. La excepción permite operar, no resuelve ni borra el incumplimiento.
- [x] Sincronizar una tarea neutra `count` por sesión y abrir su ruta desde el tablero. No usar `task.quantity` como observado ni exponer `awaiting_review` como señal de discrepancia. Avisos privados calculados al leer; no configurar notificaciones externas/cron en este alcance.
- [x] Verificar `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only pnpm test tests/inventory-count-opening.integration.test.ts tests/cash-sales.integration.test.ts`; `pnpm test tests/daily-operation-presentation.test.ts` y un E2E por cada modo configurado.
- [x] Commit: `feat(inventory): integrate opening controls with daily operations`.

## Task 8. Preflight, migración revisable y piloto

**Resultado revisable:** el dueño puede evaluar cobertura real y activar el control con una referencia física confiable, sin modificaciones silenciosas de inventario.

**Files:** crear `src/modules/inventory-counts/readiness.ts`, `scripts/inventory-count-readiness.ts`, `scripts/apply-inventory-counts.ts`, `tests/inventory-count-readiness.test.ts`, `docs/operations/daily-inventory-control.md`; actualizar el resultado de ejecución del presente plan con evidencia concreta, no casillas asumidas.

- [x] Implementar preflight de sólo lectura: insumos y ubicaciones requeridos, seguimiento, equivalencias, composiciones de ventas/envases, preparados, pendientes de cumplimiento, costos faltantes y usuarios/roles y condiciones del corte (protocolo de writers/secuencia). Separar configurable/incompleto de error estructural. No inferir que una receta está correcta sólo porque existe.
- [x] Preparar migración aditiva con verificación de historial/hash, próximo número real, transacción, timeout/lock, repetición segura y comparación de contenido previo. Ensayar en DB descartable; el script sin `--apply` informa el estado y no escribe. Mantener control deshabilitado al instalar esquema.
- [x] Revisión independiente de seguridad y contabilidad sobre el diff completo. Resolver hallazgos antes de habilitar la función; no ampliar pruebas por rutina si no hay riesgo pendiente.
- [x] Demostrar los 12 criterios de aceptación del diseño con pruebas focalizadas y recorridos de manager/admin. Registrar comando/resultado y limitaciones reales. Build/typecheck/lint pertinentes deben distinguir fallas previas de regresiones.
- [ ] Dejar migración, configuración y despliegue concretos y revisables. Aplicar sólo en el entorno/sucursal autorizado, sin usar datos reales para tests ni alterar cantidades como parte de instalar tablas.
- [ ] Configurar jornada/alcance con el dueño, corregir datos operativos por sus circuitos autorizados y tomar el primer conteo supervisado. Conservar brecha inicial; conciliarla mediante acción separada.
- [ ] Hacer piloto en `monitor`, revisar varios intervalos reales y pérdidas declaradas, calibrar tolerancias con evidencia y luego activar la política de apertura acordada. La funcionalidad se da por terminada cuando el conteo llega al dueño con una explicación verificable, no solamente cuando existe una pantalla.
- [x] Commit de diagnóstico/documentación: `docs(inventory): document daily control rollout and verification`.

## Resultado de la implementación — 2026-12-14

Las tareas 1–7 están implementadas y tienen revisión independiente, incluidas las correcciones de concurrencia, atribución temporal y cambio de identidad en la captura. Task 8 dispone de diagnóstico de sólo lectura, migración específica ensayada, guía de operación y validación técnica. La revisión independiente del conjunto y la revisión puntual de su corrección final están aprobadas, sin hallazgos críticos o importantes abiertos. Los pasos de instalación y piloto real permanecen abiertos.

- [Guía de operación y puesta en marcha](../../operations/daily-inventory-control.md).
- [Resultados, comandos y matriz de los doce criterios](../../operations/daily-inventory-control-validation.md).
- Código final reproducible publicado: `057fac368a243913ab1b3b290b744c896425bf18`, con el mismo árbol Git `74eedba8b7fec4bbc0cae03cd73e489c477d16e3` que la versión local comprobada `21075a4e1715a2c16fb1f449cbfb52f6f60c6e13`.

El único hallazgo importante de la revisión final fue la clasificación de un movimiento tardío cuando los conteos se envían en un orden distinto del de su medición física. La corrección usa primero el momento físico, publica la política de clasificación 2 y conserva legible la evidencia anterior. Las listas identifican comparaciones pendientes de actualizar sin escribir; abrir el detalle agrega una sola versión corregida y mantiene el historial. Se observaron fallos de regresión antes del arreglo y luego aprobaron los 76 casos relacionados de comparación, revisión y ventas, TypeScript, lint de los cuatro archivos corregidos y el build final. La revisión independiente de esa corrección está aprobada. Los resultados anteriores conservan sus propios commits; no se repitió ni se presenta como aprobada toda la suite general.

La validación distingue las pruebas aprobadas del módulo, las comprobaciones finales de compilación/tipos/lint y las fallas heredadas de preparación de fixtures. El costo medido del checkout pasa de 52 consultas en la base aprobada a 59 con las protecciones de apertura; el límite de la prueba se actualizó con esa justificación. El objetivo anterior de 50 queda registrado como deuda de rendimiento, sin afirmar una mejora de velocidad.

Las casillas de aplicación del esquema, configuración con datos reales, primer conteo supervisado y piloto en `monitor` siguen pendientes porque requieren la puesta en marcha en el entorno y la sucursal autorizados. No se aplicó una migración a una base real ni se modificó stock real durante la implementación.

## Entregas y dependencias

T1 → T2 → T3 → T4. T5 consolida permisos/API sobre esos contratos y debe terminar antes de habilitar rutas. T6 utiliza los DTO ya fijados; puede desarrollarse contra fixtures mientras se completa T4, sin publicar contenido administrativo a manager. T7 depende de T1/T2 y la política de jornada; T8 cierra pruebas/activación sobre el conjunto.

Recomendada ejecución con subagentes para revisión independiente de cálculo y permisos, manteniendo un responsable de schema/contratos. No paralelizar ediciones de `operations/command.ts`, schema o rutas compartidas sin acordar propiedad. No crear PRs que prometan el control completo si todavía sólo guardan cantidades o carecen de privacidad/conciliación.

## Auto revisión del plan

- Cobertura: nombre/menú, todos los insumos diarios, captura por encargada y alertas sólo dueño/admin están incluidos en T1/T2/T5/T6.
- Coherencia: todo envío es una observación; todo ajuste es una acción admin separada. Baseline físico y saldo contable tienen campos distintos.
- Privacidad: API/RSC/replay/configuración/tareas y ajustes libres tienen pruebas propias; no se promete ocultar todo stock existente.
- Riesgos contables: reservas, concurrencia, recetas históricas, preparados, ajustes tardíos, primer día y doble conteo tienen pruebas concretas.
- Builder-check: se resolvieron diferencias entre enmienda y recuento, contrato único de corte, registro físico tardío, relevo de encargada y vigencia del manifiesto. Las decisiones están incorporadas en T1–T4 y en el diseño.
- Política aprobada el 2026-12-14: piloto con avisos y posterior obligatoriedad con excepción admin; instalación deshabilitada y activación separada del despliegue de código.
- Alcance: sin nuevos proveedores, vigilancia, detección automática de culpables, mensajería externa ni refactor general de ventas/inventario.
