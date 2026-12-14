# Control de Inventario Diario — diseño propuesto

**Fecha:** 2026-12-14. **Estado:** diseño e implementación aprobados por el usuario el 2026-12-14; la activación operativa se realiza después de verificar el piloto.
**Proyecto:** Sistema de Gestión de Kybo. **Base inspeccionada:** `origin/main` en `ec48f8708e0c98d99ba1d703f5a0f056f0baadb3`.
**Plan asociado:** [Plan de implementación](../plans/2026-12-14-daily-inventory-control.md).

## 1. Objetivo y requisitos del usuario

Agregar **Negocio → Control de Inventario Diario**. La encargada debe registrar, antes de comenzar la jornada, el stock físico disponible de **todos los insumos del negocio**. El administrador/dueño debe comparar esa declaración con ventas y movimientos para investigar faltantes. Las encargadas no deben ver las alertas ni el análisis de diferencias.

La aplicación debe aportar evidencia de diferencias sin atribuir automáticamente un robo o una responsabilidad individual. El intervalo entre aperturas puede incluir varios turnos, reposición y acceso fuera del horario de atención. Un faltante también puede provenir de recetas, porciones, compras, mermas o conteos incorrectos.

### Requisitos confirmados

- Nombre y ubicación del menú exactamente como fueron pedidos.
- Frecuencia diaria; conteo de apertura realizado inicialmente por una encargada.
- Cobertura de todos los insumos, no sólo una selección de alto costo.
- Cruce con la información operativa y de ventas existente.
- Comparaciones, alertas y resolución exclusivas de administración.

### Decisiones propuestas

- Reutilizar el inventario por sucursal/ubicación, el ledger, las composiciones históricas de ventas y los roles existentes.
- Guardar declaraciones físicas separadas de los ajustes. Enviar un conteo nunca cambia automáticamente stock ni borra una diferencia.
- Usar cuentas personales `manager`/`admin`; la cuenta compartida del local no obtiene estos permisos.
- Restringir los ajustes libres `count` y `opening` a administradores cuando el control esté habilitado en esa sucursal. Las recepciones documentadas, mermas, producción y consumos internos siguen sus circuitos, con trazabilidad visible al dueño.
- Comenzar con avisos privados dentro de la aplicación; no incluir correo, WhatsApp, fotografías obligatorias ni otra integración externa en esta versión.
- Hacer un piloto con información real y configurar recetas/unidades antes de considerar confiables los indicadores. El primer conteo fija una referencia; no inventa pérdidas anteriores.

### Política operativa aprobada

El usuario aprobó avanzar el 2026-12-14. Se implementa piloto con avisos privados (`monitor`) y posterior obligatoriedad de envío completo antes de nuevas ventas (`required`), con excepción administrativa motivada. La instalación del esquema queda deshabilitada; activar/configurar una sucursal y corregir su stock son acciones operativas separadas.

La revisión administrativa de diferencias nunca es requisito para comenzar a trabajar después de enviar el conteo. No esperar otra confirmación para construir y verificar estas capacidades.

## 2. Qué existe realmente

| Capacidad                                     | Evidencia del repositorio                                                                                    | Implicación                                                                                                                       |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Stock físico, reservas, ubicaciones y lotes   | `src/db/stock-schema.ts`; `src/modules/inventory/availability.ts`                                            | Comparar físico con físico; reservado o bloqueado puede seguir en el local.                                                       |
| Movimientos inmutables y documentos de origen | `src/db/stock-movement-schema.ts`; `src/modules/inventory/ledger.ts`; `drizzle/0008_data_model_finalize.sql` | Reutilizar la trazabilidad; no construir un segundo stock paralelo.                                                               |
| Conteo correctivo actual                      | `src/modules/inventory/scoped-adjustments.ts`                                                                | Trabaja por lote, rechaza igualdad y modifica el stock inmediatamente. No sirve como declaración diaria.                          |
| Composición histórica de la venta             | `src/db/modifier-schema.ts` (`saleLineComponents`); `src/modules/sales/service.ts`                           | Usar receta/modificadores de esa venta, no la receta vigente hoy.                                                                 |
| Consumo según preparación/entrega             | `src/modules/fulfillment/service.ts`; `quantities.ts`; `sales/reservation.ts`                                | Un cobro o una reserva no es necesariamente consumo físico.                                                                       |
| Tareas diarias                                | `src/modules/daily-operations/*`                                                                             | Reutilizar navegación y recordatorios neutros; `count` es un tipo previsto, sin sesiones de conteo implementadas.                 |
| Plan histórico de conteos                     | `docs/superpowers/plans/2026-10-22-daily-operations-02-counts.md`                                            | Sus tareas siguen pendientes. Este diseño sustituye sus permisos de revisión para encargados y su cobertura parcial diaria.       |
| Roles reales                                  | `src/lib/access.ts`; `src/modules/branches/context.ts`                                                       | Hay `admin`, `manager`, `staff`; no existe un rol separado de dueño.                                                              |
| Accesos actuales de encargados                | `inventory/scoped-queries.ts`; `daily-operations/queries.ts`                                                 | Pueden consultar existencias, costos y movimientos. La confidencialidad nueva no equivale a ocultar todo el inventario existente. |
| Fecha operativa existente                     | `src/modules/operations/business-date.ts`                                                                    | Devuelve fecha calendario local. El análisis nuevo no puede limitarse a ventas de “ayer”.                                         |

Se revisó código y documentación. **No se consultó ni modificó la base real de Kybo**; cantidad de insumos, recetas efectivas, costos, saldos y usuarios actuales requieren verificación al activar.

## 3. Alternativas evaluadas

| Alternativa                                                     | Utilidad y límite                                                                               | Decisión                                              |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Ampliar el ajuste manual actual                                 | Poca UI nueva, pero mezcla observar con corregir y no conserva la comparación independiente.    | Descartada para este objetivo.                        |
| Planilla aislada con cruce posterior                            | Permite empezar a contar; exige conciliación manual y duplica catálogo, unidades y movimientos. | Sólo recurso transitorio, no arquitectura del módulo. |
| Declaración diaria + revisión privada sobre el ledger existente | Conserva evidencia, permite explicar cada diferencia y reaprovecha ventas, producción y stock.  | Recomendada.                                          |

## 4. Experiencia de la encargada

Ruta propuesta: `/operations/inventory-control`. Entrada `daily-inventory`, `area: "Negocio"`, `access: "manager"` en `src/lib/navigation.ts`.

1. Inicia sesión con su cuenta personal y abre el control de su sucursal/jornada. El servidor determina responsable y hora; no hay un selector libre de nombre. La primera manager que crea la apertura queda asignada; si la crea un admin, queda asignado a sí mismo hasta designar una manager activa de esa sucursal.
2. Ve fecha de apertura, sucursal, ubicaciones y avance, por ejemplo “18 de 42 insumos registrados”. Los números de ejemplo no describen el catálogo real.
3. Recorre grupos y ubicaciones con orden estable por nombre ascendente. Los campos comienzan vacíos. No se muestran stock esperado, conteo anterior para copiar, costos, tolerancias o diferencias.
4. Ingresa cantidades físicas con unidad explícita. Cero se escribe como cero; vacío sigue pendiente. Guarda un borrador en servidor, puede reabrirlo y conserva texto al perder conexión. Sin conexión no hay envío final ni confirmación falsa de guardado.
5. Puede dejar una observación objetiva, por ejemplo “bolsa abierta” o “material fuera del depósito”. No se le pide justificar una diferencia que no puede ver.
6. Confirma si quedan compras, producción, mermas u otros movimientos físicos sin registrar y deja una nota si los hay; esta declaración no revela diferencias. Envía cuando todas las filas requeridas están completas. La respuesta siempre es neutra: **“Control enviado”**. No cambia según haya faltantes, sobrantes o igualdad.
7. Consulta sus declaraciones enviadas, sin alertas ni estado privado de revisión. Después del envío no puede reemplazar cantidades; solicita una corrección/recuento y queda conservada la declaración original.

Sólo el responsable vigente y admin pueden modificar el borrador. Admin puede reasignarlo con motivo; el relevo ve las cantidades ya declaradas en ese borrador y continúa las pendientes. Cada fila conserva quién la midió; editarla exige una medición nueva con autor y token nuevos. El envío final valida todos los tokens aunque hayan participado dos personas. Quien dejó de estar asignado conserva acceso a sus propias declaraciones, sin editar el control ni ver análisis.

Controles táctiles de 44–48 px, teclado numérico, encabezado y avance visibles, acción final clara. Reutilizar `SearchCombobox`, componentes y tokens de `DESIGN.md`; Manrope en administración. Filtrado/búsqueda no deben excluir filas pendientes al validar el envío.

### Cobertura completa y unidades

- Materializar la lista completa de insumos activos aplicables a la sucursal y sus ubicaciones de control, con revisión de manifiesto. Incluir alimentos, bebidas, envases, limpieza y preparaciones que se guardan como stock. El manifiesto queda inmutable al enviar.
- En la activación, administración confirma la aplicación de cada artículo a la sucursal. Todo nuevo insumo activo queda requerido por defecto hasta una exclusión administrativa motivada. Una encargada no puede quitarlo ni modificar esa configuración. Si cambia el alcance durante un borrador, versionar su manifiesto, añadir nuevas filas requeridas y revalidar sólo las afectadas; el envío comprueba el catálogo/alcance vigente y no acepta una revisión vieja. Nunca quitar filas contadas silenciosamente. Si la sesión ya fue enviada, mantener su cobertura original, aplicar el nuevo alcance a la siguiente apertura y mostrar el cambio posterior en la revisión privada. Admin puede pedir un recuento complementario del artículo nuevo; no reescribir la apertura enviada.
- Los artículos sin saldo teórico también deben aparecer. No usar como origen la consulta actual `stockByBranch`, que corta en 100 filas. Paginación completa y una prueba con más de 100 artículos son obligatorias.
- Para las ubicaciones, usar el conjunto explícito configurado de control y agregar cualquier ubicación con saldo existente del artículo; no permitir que una configuración o archivado oculte saldo. Excluir una ubicación exige verificar y resolver su saldo previamente.
- Incluir artículos archivados con saldo pendiente de resolver y señalar incidencias de configuración al administrador. El listado visible no se ordena ni cambia por tamaño de discrepancia.
- Si `stockTracked=false`, permitir la observación y mostrar al administrador “sin comparación automática”. No presentarlo como conciliado; activar su seguimiento requiere el circuito existente y una referencia válida.
- Unidades base actuales: g, ml y unit. Admitir kg/l mediante conversión compatible; cantidades exactas con aritmética decimal existente. La UI acepta coma decimal y normaliza antes de validar. No convertir gramos a ml sin una conversión física definida.
- Admitir presentaciones cerradas sólo cuando exista una equivalencia explícita y versionada (por ejemplo, paquete de 100 unidades) y un remanente en unidad base. Nunca inventar contenido de envases. Retener en la observación la conversión utilizada.
- Contar por artículo/ubicación para no exigir elegir lotes a la encargada. La asignación de un ajuste a lotes pertenece a la revisión administrativa.
- Vencidos, bloqueados y reservas siguen siendo físicos hasta registrar su salida. Identificarlos en el proceso operativo; no descontarlos automáticamente del conteo. Insumos en preparación requieren identificar ese estado antes de afirmar una diferencia concluyente.

## 5. Experiencia del administrador

La misma entrada permite una vista privada de revisión y un historial filtrable por sucursal, período e insumo. Una ruta de revisión separada (`/operations/inventory-control/reviews`) y sus APIs vuelven a comprobar `requireAdministrator()`.

El resumen privado muestra: controles pendientes/enviados, cobertura comparable, faltantes y sobrantes, costo estimado conocido, pérdidas declaradas por merma/consumo interno y recurrencias por insumo. No presentar una lista de “empleados sospechosos”. El autor del registro no equivale a autor de una pérdida.

Cada fila explica:

- Último conteo físico de referencia, autor y hora.
- Movimientos físicos documentados del intervalo: entradas, consumos de ventas, producción, traslados, devoluciones físicas, mermas y consumo interno.
- Esperado del período, observado y diferencia.
- Saldo contable al corte y ajuste necesario para el libro, que pueden diferir del faltante nuevo del período.
- Ventas/pedidos y documentos de origen; pendientes de preparación, cancelaciones o datos faltantes que limitan la comparación.
- Ajustes libres, cambios de seguimiento/unidad/receta y demás intervenciones relevantes, aunque la diferencia final sea cero.
- Estado de la investigación, observaciones posteriores y conciliaciones vinculadas.

Acciones: revisar documentos, solicitar recuento neutro a una manager o hacerlo personalmente, registrar explicación, clasificar diferencia como resuelta/no resuelta y aplicar una conciliación cuando corresponda. Resolver una revisión conserva su cantidad original y el historial. Una merma registrada explica una salida; no la vuelve invisible en el informe de pérdidas.

Los avisos usan “faltante sin explicar”, “sobrante”, “control pendiente” y “datos insuficientes para comparar”. Tolerancias por insumo son configurables sólo por admin, siempre versionadas; unidades discretas admiten tolerancia cero. No aplicar un porcentaje universal a polvos, líquidos y envases. Registrar también diferencias bajo tolerancia para observar repetición.

La valoración es **costo estimado**, no precio de venta ni ganancia perdida. Conservar el costo de referencia y su método/fecha; costo desconocido es `null`, nunca cero. El total indica cuánto está valuado y cuánto no.

## 6. Reglas de comparación

Para el mismo insumo, ubicación y unidad:

`Esperado B = observado A + entradas físicas − salidas físicas del intervalo A→B`.

`Diferencia del período B = observado B − esperado B`.

`Ajuste contable necesario B = observado B − saldo contable al corte B`.

Entradas: recepciones, traslados entrantes, productos de producción y devoluciones físicas. Salidas: consumos reales de ventas, ingredientes consumidos en producción, traslados salientes, mermas y consumo interno. Traslados dentro de las ubicaciones incluidas tienen efecto neto cero al consolidar la sucursal.

**Las correcciones contables `count`, conciliaciones y cargas manuales `opening` no son evidencia de movimiento físico.** Se muestran separadas y no se suman automáticamente al esperado del período. Un ingreso manual sólo puede reclasificarse como recepción real mediante una decisión administrativa documentada que produce una nueva versión de comparación. No modificar ni borrar el movimiento original.

Ejemplo ficticio: apertura A con 100 tapas, entradas 20, consumo por ventas 40, merma documentada 2. Esperado B: 78. Declarado B: 73. Diferencia: −5. La revisión conserva también las 2 unidades de merma.

### Ajustar no elimina ni duplica el faltante

Ejemplo ficticio: A=100, ventas=30, B=65 → faltan 5. Si se aplica un ajuste contable −5, el resultado de B sigue siendo −5. La siguiente referencia física es 65. Con nuevas salidas de 20, se espera 45; si C=42, el faltante nuevo es 3, no 8 ni una segunda pérdida de 5.

Conservar un vínculo único de conciliación con observación/operación. Excluir esa corrección del flujo físico siguiente. No sumar brechas acumuladas del libro como si fueran pérdidas nuevas de cada día.

### Qué significa cruzar con ventas

- Usar componentes históricos por línea, modificadores y cantidades físicas consumidas conforme a preparación/entrega. No recalcular ventas antiguas con recetas actuales.
- Una receta consume al completar preparación; un producto directo, al entregarse. Cobrado, reservado y consumido son hechos distintos en el código actual.
- La entrega de una receta ya preparada no consume por segunda vez. Cancelar/reembolsar no implica que el ingrediente haya regresado físicamente.
- Relacionar movimientos con ventas/comandas y verificar coherencia de su ejecución. Pedidos en curso o cancelaciones sin resolver generan una advertencia privada de calidad del dato, no una acusación de pérdida.
- La producción de tapioca cocida consume la materia prima y crea el preparado; vender el preparado consume ese preparado. No descontar la materia prima otra vez al vender.
- Vasos, tapas, sorbetes y demás consumibles sólo se explican automáticamente si forman parte de la composición correspondiente. Esa cobertura se verifica antes de activar el control.
- Limpieza u otros insumos sin consumo por venta se comparan contra consumos internos/mermas documentados; la aplicación no puede inventar su uso.
- Esta conciliación no certifica que todo dinero cobrado haya ingresado: utiliza ventas registradas y puede enlazarlas con caja. Cobros externos o ventas no registradas requieren otras verificaciones.

### Registro tardío de movimientos físicos

El corte del ledger representa el momento de registro, no prueba cuándo se movió físicamente la mercadería. Antes del envío se declara si quedan movimientos sin registrar. Los pendientes declarados, documentos fechados antes del baseline o inconsistencias temporales ponen las filas afectadas en estado privado provisional/no concluyente, aunque exista un resultado numérico.

`receivedOn` es una fecha declarada, sin hora: un día anterior a A es un indicio de recepción tardía; el mismo día de A no permite decidir si ocurrió antes o después del conteo. No inventar esa precisión ni afirmar que el sistema detecta todas las cargas tardías.

Admin puede anexar un evento `movement_timing_classified` con IDs de movimientos, ámbito, motivo/evidencia y asignación: `covered_by_observation` (la mercadería ya estaba incluida en una observación identificada) o intervalo físico identificado. La comparación conserva la versión de esa atribución y se recalcula como nueva versión. El ledger y sus fechas no se modifican; un movimiento absorbido por un baseline no se suma otra vez después de ese baseline. Si no hay evidencia suficiente, permanece provisional.

Ejemplo ficticio: A cuenta 100, incluidos 10 recién recibidos, pero el libro aún tiene 90. Se registra +10 después de A y B vuelve a contar 100. El esperado por registro daría 110. Una atribución administrativa respaldada que identifica esos 10 como ya incluidos en A corrige la explicación a esperado 100, diferencia 0, conservando la versión anterior. No corresponde agregar otra entrada física ni ajustar stock para compensar ese problema temporal.

### Primer día, ausencias y correcciones

El primer conteo completo es referencia física inicial; cualquier diferencia contra el libro se etiqueta como inicial, sin atribuirla a “ayer”. Cada fila conserva su último baseline válido, su estado de revisión y el período real. Si faltó un día, el siguiente resultado abarca desde la última observación válida. Una fila omitida o exceptuada nunca se convierte en cero ni avanza el baseline.

Una referencia enviada pero aún no revisada puede usarse provisionalmente para continuar la operación; la UI privada lo indica. Se distinguen dos acciones, nunca intercambiables:

- **Corrección de transcripción:** sólo admin, con motivo y evidencia de la cantidad que realmente se midió. Anexar una enmienda que conserva el corte, snapshot, fecha física y autor de la observación original, y registra además al autor/fecha de la enmienda. Sustituye la cantidad efectiva de ese corte para análisis, preserva el original y genera nuevas versiones de comparaciones dependientes. No justificarla únicamente con un conteo realizado horas después.
- **Recuento físico nuevo:** admin crea una sesión complementaria `recount` referida a la apertura/filas originales y la asigna a sí mismo o a una manager de la sucursal. Quien cuenta captura sin esperado ni alerta, con token y corte nuevos. Se convierte en la referencia física posterior de esas filas, nunca toma el corte de ayer ni altera automáticamente cantidades históricas. Si el conteo anterior está en disputa, el nuevo intervalo queda marcado como provisional hasta que admin explique la diferencia.

La apertura canónica sigue siendo única; puede tener varios recuentos complementarios con IDs/autorías propios. Una nueva observación o versión no cierra investigaciones anteriores ni autoriza automáticamente una conciliación.

## 7. Modelo y contratos de dominio

Nuevo módulo `src/modules/inventory-counts`, sin duplicar balances ni reutilizar `stock_transition_baselines` (éstos pertenecen a la migración histórica y están protegidos).

| Entidad propuesta                 | Contenido y restricciones                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory_count_branch_settings` | Modo `disabled/monitor/required`, vigencia, zona horaria, días de apertura, hora límite, límite de jornada, política versionada y revisión. Configuración sólo admin.                                                                                                                                                                                |
| `inventory_count_scope`           | Artículos/ubicaciones aplicables y exclusiones justificadas; cambios auditados, nuevos insumos requeridos por defecto.                                                                                                                                                                                                                               |
| `inventory_count_sessions`        | Sucursal, fecha de apertura, tipo `opening/recount`, referencia a sesión original si es recuento, manifiesto versionado hasta el envío y después inmutable, política, responsable y revisión. Única apertura canónica por sucursal/fecha; recuentos complementarios con IDs propios. Captura `draft/submitted/cancelled`; revisión privada separada. |
| `inventory_count_entries`         | Identidad congelada del artículo/ubicación/unidad y borrador propio. Unicidad por sesión+artículo+ubicación; una exclusión requiere admin y motivo.                                                                                                                                                                                                  |
| `inventory_count_observations`    | Cantidad base, entrada original/conversión, autor, tiempos del servidor, token/snapshot privado, corte y referencia previa. Una enmienda de transcripción referencia el corte original; un recuento físico lleva corte nuevo. Enviadas son append-only.                                                                                              |
| `inventory_count_comparisons`     | Versiones privadas: baseline, movimientos incluidos, esperado, observado, brecha del período/libro, cobertura, costos/tolerancias y limitaciones. Publicadas son append-only.                                                                                                                                                                        |
| `inventory_count_review_events`   | Decisiones/explicaciones, asignaciones y relevos, enmiendas, recuentos, atribuciones temporales de movimientos, cambios de configuración relevantes y excepciones de apertura; autor/fecha/motivo. Append-only.                                                                                                                                      |
| `inventory_count_reconciliations` | Vínculo único observación→operación/documento de ajuste y distribución por lotes. Integridad de sucursal y protección contra doble aplicación.                                                                                                                                                                                                       |

Las FK compuestas deben impedir cruces de sucursal/ubicación. Cantidades no negativas en observaciones y precisión 18,6 compatible. Un resultado igual a cero es válido y no crea movimientos. Protección de inmutabilidad en DB además del servicio, siguiendo el patrón del ledger. No guardar observaciones en `daily_operation_tasks.quantity` (exige cantidad positiva y tiene otra finalidad).

Interfaces propuestas: `ensureOpeningSession`, `getCountCapture`, `saveCountDraft`, `startCountEntry`, `submitCountSession`, `getCountReview`, `buildCountComparison`, `requestCountCorrection`, `amendCountTranscription`, `assignCountSession`, `createRecountSession`, `classifyMovementTiming`, `recordCountReview`, `reconcileCountEntry`, `authorizeOpeningOverride`, `assertDailyInventoryGate`. Comandos reciben `requestId` y revisiones; actor, corte y esperado se resuelven en servidor. Los DTO de captura y revisión son tipos distintos con campos permitidos explícitamente.

## 8. Corte temporal, concurrencia y conciliación segura

- No mantener una transacción SQL abierta mientras una persona cuenta.
- El servidor emite un token aleatorio opaco por fila asociado a sesión/autor, snapshot de lotes, cantidades físicas/reservadas, ubicación y conversión. Para cada lote/ubicación conservar separados `inventoryLots.revision`, `inventoryLots.blocked`, `lotLocationBalances.revision` y `lotLocationBalances.blocked`; las revisiones detectan bloquear→desbloquear aunque vuelva el mismo booleano. El snapshot incluye la membresía y contadores `allocated/consumed/released` de todas las asignaciones de reserva del ámbito, incluidas las liquidadas, con lectura indexada sin truncar. Así detecta reservar→liberar que vuelve al mismo saldo. No publicar un hash sin clave que permita adivinar cantidades. Medir el costo de esta lectura antes de optimizar; cualquier optimización debe conservar la detección de cambios.
- **Contrato único de corte:** transacción explícita `READ COMMITTED`; bloquear primero filas propias del conteo y luego todos los ámbitos en una sola llamada ordenada a `lockStock`. En una sentencia posterior a adquirir los locks, leer y persistir `max(stockMovements.sequence)` filtrado por `(branchId, itemId, locationId)` (cero si no hay movimientos). El intervalo físico registrado es `cutoffA < sequence <= cutoffB` con esos mismos filtros; la comparación guarda además los IDs concretos usados y sus atribuciones temporales.
- Los tres escritores actuales (`ledger`, `consume-reservations`, `production/review-result`) adquieren el lock común de `items` antes de insertar movimientos. Todo escritor futuro debe cumplirlo. Preflight debe confirmar secuencia ascendente `CACHE 1`, sin ciclo/reinicio/preasignación, y que no hay escrituras externas que eludan ese contrato. Si falla la comprobación, impedir activación y resolver el protocolo; no sustituirlo silenciosamente por timestamps.
- No usar máximo global ni `createdAt <= hora`. Una lectura `repeatable read` tomada antes de esperar un lock puede conservar un snapshot obsoleto. El conteo no debe adquirir locks de documentos operativos después del stock: las consultas explicativas de ventas/producción son lecturas, porque esos servicios bloquean sus documentos antes de stock. Incluir pruebas con dos conexiones y barreras de commit/rollback.
- Al enviar, locks breves y ordenados sobre el ámbito requerido, autorización vigente y validación de tokens. Comparar también frontera de movimientos: movimientos compensados con neto cero no deben pasar inadvertidos. Cambios de cantidades, reservas, lotes, estado o configuración invalidan las filas afectadas.
- Preservar su texto como borrador y pedir un recuento real. No renovar el token silenciosamente para enviar el mismo número.
- Guardar tiempos del servidor por fila y cobertura del intervalo. Sólo afirmar un corte único si el protocolo acredita ausencia de cambios entre medición y cierre de sesión. Borradores viejos no equivalen a un conteo de hoy.
- El envío completo congela observaciones y activa la referencia provisional. No modifica ledger/reservas. Idempotencia y unicidad impiden duplicados de sesión/envío.
- Revisar no modifica stock. Enmiendas y atribuciones temporales nuevas actualizan versiones analíticas, no el ledger. Para conciliar, volver a validar snapshot, reservas y revisión de lotes bajo locks. Si hubo movimiento desde la observación, pedir recuento vigente; no sobrescribir el saldo actual con una cifra de hace horas. La investigación original permanece abierta o se resuelve con evidencia independiente.
- Distribuir una conciliación entre lotes explícitamente y de forma atómica. No asignar automáticamente faltantes al lote que convenga, liberar reservas ni inventar caducidad de sobrantes. Un sobrante requiere origen/motivo y datos suficientes de lote; costo desconocido permanece desconocido.
- Una falla en cualquier lote revierte toda la conciliación. Reutilizar helpers transaccionales de `adjustAt`/`postMovement`, no múltiples llamadas con transacciones separadas.

## 9. Permisos y confidencialidad

| Acción                                                              | Manager personal de la sucursal | Admin personal | Staff / cuenta compartida |
| ------------------------------------------------------------------- | ------------------------------- | -------------- | ------------------------- |
| Capturar y enviar                                                   | Sí                              | Sí             | No en esta versión        |
| Ver declaraciones propias sin análisis                              | Sí                              | Sí, todas      | No                        |
| Ver esperado, diferencias, alertas y costos de revisión             | No                              | Sí             | No                        |
| Revisión, tolerancias, exclusiones, ajustes y excepción de apertura | No                              | Sí             | No                        |

“Dueño” usa hoy el rol `admin`: cualquier administrador personal vigente tendría acceso. No afirmar exclusividad de Francisco frente a otros admins sin una política adicional.

- Rutas propuestas de captura: `/api/inventory/daily-controls`, `/[id]`, `/[id]/entries/[entryId]`, `/[id]/submit`. Las acciones de fila son discriminadas `start/save`; nunca permiten aportar esperado ni identidad.
- Rutas privadas: `/api/inventory/daily-controls/reviews`, `/[id]/review`, `/[id]/reconcile`, `/[id]/corrections`, `/settings`, `/overrides`. Una solicitud de corrección de la propia declaración puede aceptarse por la ruta de captura, sin contenido de revisión; administración autoriza y asigna el recuento; la manager designada puede ejecutar su captura neutra, y sólo admin revisa/concilia su resultado.
- Usar `operationalContext`, `requireAdministrator`, `privateJson` y `requestInput`; todas las consultas por ID incluyen sucursal autorizada. No cachear respuestas privadas públicamente.
- Autorizar nuevas acciones administrativas **antes del replay en `executeCommand`**. El callback no basta: el replay devuelve resultados antes de ejecutarlo. Lo mismo rige para `adjust` con `kind=count/opening` bajo la política habilitada. Revocación de rol/membresía debe impedir reintentos previamente válidos.
- Respuestas de captura y su resultado persistido sólo contienen información neutra. No enviar diferencia ni indicadores como `hasAlert`, `needsReview`, conteos de alertas, orden por gravedad o estado de investigación a encargadas.
- Proteger también RSC/props, errores, hidratación, exports, URL, filtros, cachés de navegador y eventos compartidos. Al cambiar usuario/sucursal, limpiar datos privados y borradores fuera de su ámbito.
- No inyectar análisis privado en Inicio/Operación del día/reposición ni en razones públicas de documentos. Las tareas compartidas sólo expresan pendiente/enviado y eventualmente solicitud neutra de recuento.
- Las lecturas operativas actuales de stock no se cierran globalmente en este alcance. Un manager puede inferir parte del saldo o de una corrección desde el inventario/movimientos existentes; por eso la promesa es **análisis y alertas privados**, no desconocimiento absoluto del stock teórico. Si se exige esto último, requiere otro cambio explícito de permisos, informes y agregados.

## 10. Jornada, recordatorios y eventual bloqueo

Configuración por sucursal y zona horaria: vigencia, días de apertura, hora límite de conteo y frontera de jornada que ubique la atención posterior a medianoche en la jornada correspondiente. No adivinar horarios de Kybo ni modificar el significado histórico de `sales.businessDate`. El análisis usa los cortes reales entre observaciones, no igualdad de fechas en ventas.

En modo `monitor`, puede operar el local; admin ve pendiente/vencido según horario configurado. En modo `required`, nuevas ventas y nuevas comandas necesitan control enviado completo o excepción administrativa para esa jornada. Un control exceptuado parcialmente nunca figura como completo. Motivo, autor, alcance y vigencia de la excepción quedan auditados.

El bloqueo debe cubrir los servicios de creación/agregado de pedidos de todos los canales, incluso cuando Caja no esté activada. Revisar la apertura de Caja para orientar a la encargada, sin depender de ella como única barrera. Una jornada posterior a medianoche no se bloquea a mitad de servicio. Se permiten entregas/preparaciones/cobros de pedidos existentes, devoluciones y resoluciones necesarias para completar la jornada; esas operaciones pueden invalidar un conteo en curso si alteran su stock.

El estado de apertura se consulta también en servidor; no depender de botón deshabilitado. Guardar una excepción no permite acceder al análisis privado desde una sesión de manager.

Los avisos de esta versión se calculan al consultar las vistas/servicios, sin crear un cron por defecto. Días cerrados no generan incumplimientos. No prometer mensajes mientras la aplicación está cerrada. Incorporar una tarea neutra `count` al tablero sólo una vez por sesión; el estado privado no viaja en esa tarea.

## 11. Activación y límites

Antes del primer día útil: verificar catálogo completo, ubicaciones, stockTracked, unidades/presentaciones, recetas y modificadores, envases incluidos, producción de preparados, compras/traslados/mermas y cierre de pedidos. Un preflight de lectura produce incidencias con cobertura explícita; no las corrige silenciosamente ni inventa cantidades.

Tomar el primer conteo con supervisión del dueño, conservar la brecha inicial y decidir separadamente su conciliación. Hacer algunos días de piloto para comprobar que las alertas reflejan hechos y ajustar tolerancias con evidencia. Luego habilitar la política de apertura acordada. Un conteo al cambio de turno o recuentos sorpresa pueden mejorar la investigación más adelante, pero no se incluyen como obligación nueva.

Limitaciones: conteos falsos, movimientos no registrados, recetas incompletas o uso externo a este sistema impiden conclusiones firmes. El sistema facilita detectar y explicar diferencias; no identifica por sí solo un robo ni a una persona responsable. También hay que revisar salidas documentadas poco usuales: un saldo conciliado no demuestra que no hubo pérdida.

## 12. Criterios de aceptación

1. Manager ve la opción exacta en Negocio y captura todos los insumos; un catálogo de más de 100 filas no queda truncado.
2. Vacío y cero se distinguen; conteos iguales se aceptan sin movimiento; borradores sobreviven recarga y caída de conexión sin enviar datos antiguos automáticamente.
3. Enviar no cambia stock, reservas, valuación ni movimientos. Dos envíos con la misma clave no duplican evidencia.
4. Ningún resultado de comparación aparece en JSON/RSC/error/replay/export/tarea de una sesión no admin, aun accediendo por URL directa o cambiando parámetros de sucursal.
5. Se verifican físicamente las ventas preparadas/directas, cancelaciones, devoluciones, producción y envases; no hay doble consumo ni uso retroactivo de recetas actuales.
6. El ejemplo 100→65 con salidas30 conserva −5 después del ajuste; el siguiente intervalo 65−20→42 produce −3.
7. Cambios de stock/reservas y movimientos neto cero entre medición y envío requieren recuento; conciliación posterior a movimientos no sobrescribe el presente.
8. Reconciliación por lotes es atómica e idempotente, preserva reservas/costo desconocido y no elimina alertas históricas.
9. Correcciones y rebaselines generan nuevas versiones auditables. Omisiones, primer día, días cerrados y períodos sin conteo se muestran con su cobertura real.
10. Recepciones/otras operaciones registradas tarde se presentan como provisionales y admiten atribución temporal administrativa versionada; no generan automáticamente una pérdida concluyente. Manager no ejecuta ajustes libres restringidos ni obtiene resultados administrativos por replay; mermas y otras intervenciones siguen visibles al dueño incluso con diferencia cero.
11. Si se elige modo obligatorio, todas las altas de ventas/comandas quedan cubiertas y una excepción admin permite operar; no exige revisión del dueño para abrir ni bloquea la atención después de medianoche.
12. Migración ensayada en base descartable, datos previos preservados, build y pruebas focalizadas satisfactorios antes de activar en la sucursal.
