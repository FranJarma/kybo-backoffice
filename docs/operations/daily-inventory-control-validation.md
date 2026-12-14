# Control de Inventario Diario — validación técnica

## Estado de esta evidencia

**El checkpoint publicado actual `057fac368a243913ab1b3b290b744c896425bf18` tiene la implementación aprobada por la revisión integral y su re-revisión acotada, sin hallazgos críticos o importantes abiertos.** La corrección final de cronología física tiene 76 pruebas afectadas, TypeScript, lint acotado y build aprobados; las correcciones anteriores conservan sus propios resultados. Permanecen dos mejoras menores diferidas y los límites de ejecución documentados. La pasada general inicial salió 1 por una aserción de consultas y ocho fixtures heredados; otros dos fixtures nativos quedaron bloqueados. No hubo una segunda pasada general ni se declara una suite global sin fallos. Los 251 casos iniciales identificados del módulo aprobaron antes de descubrir la brecha de cronología ahora corregida. La instalación, activación y el piloto físico siguen pendientes.

Este documento acompaña la [guía de operación y puesta en marcha](daily-inventory-control.md) y los [doce criterios del diseño aprobado](../superpowers/specs/2026-12-14-daily-inventory-control-design.md). La aceptación técnica y el piloto físico tienen resultados separados. No se aplicó una migración a una base real, no se activó una sucursal y no se modificó stock real durante esta validación.

| Referencia                                          | Valor                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Base aprobada del cambio                            | `ec48f8708e0c98d99ba1d703f5a0f056f0baadb3`                                                                     |
| Commit local del backend para pruebas nativas       | `39990f028de2d93bd72aea6fbfeb0f96b3e77e13`                                                                     |
| Commit local del cierre inicial de aplicación       | `a68ca23dce0d4ea56ab669cab9f9c4105cd1cdf2`                                                                     |
| Checkpoint publicado equivalente al cierre inicial  | `30378082b71155f05ca1ac501c9e84a30406bd02`, con árbol Git idéntico `8e94cb2214e945f9cb928e971f6f541501640bd6`. |
| Corrección local de presupuesto y lint              | `27710d995ebb6cdf5a5896f29925318cf56efc53`.                                                                    |
| Commit local de captura/runner y gates de esa etapa | `4e44c3d9af3d5685f3d02663074277e672277ea8`.                                                                    |
| Checkpoint publicado de la corrección de identidad  | `bfd6102c2487fe40df9f106c71ec41d9926c95d1`, con árbol Git idéntico `876054847bc6ce2e2735cfed806b13735dc4c951`. |
| Gates estáticos tras la corrección de identidad     | 14 de diciembre de 2026, 17:59–18:00 de Argentina (UTC−3).                                                     |
| Commit de documentación revisado integralmente      | `7f89ecf8a1cb497e16ee13f7fab8af6aadb333b4`; conserva los resultados anteriores y no cambia runtime.            |
| Commit local de cronología/política y build actual  | `21075a4e1715a2c16fb1f449cbfb52f6f60c6e13`.                                                                    |
| Checkpoint publicado actual                         | `057fac368a243913ab1b3b290b744c896425bf18`, con árbol Git idéntico `74eedba8b7fec4bbc0cae03cd73e489c477d16e3`. |
| Build posterior a la corrección de cronología       | 14 de diciembre de 2026, 18:55:02–18:55:24 de Argentina (UTC−3).                                               |
| Ejecución nativa                                    | 14 de diciembre de 2026, 17:06–17:08 de Argentina (UTC−3); PostgreSQL 18.7.                                    |
| Pruebas de base de datos                            | Exclusivamente bases descartables con datos ficticios.                                                         |
| Puesta en marcha                                    | Pendiente de entorno/sucursal autorizados, configuración con el dueño y piloto físico en `monitor`.            |

## Corrección final: cronología física y política de clasificación

La revisión integral de `7f89ecf` encontró un hallazgo importante en el cálculo de movimientos ya incluidos en un conteo. La secuencia de una observación indica cuándo se envió; no indica cuándo se midió físicamente. Si A mide 100 antes que X, pero se envía después, su secuencia puede ser mayor. Una recepción de 10 ya incluida en A y X, registrada tarde entre X y B, no debe sumarse otra vez al explicar X→B. La regla anterior prefería la secuencia de envío y producía esperado **110 / diferencia −10**, marcado como provisional, aunque la evidencia administrativa requería **100 / 0**. Ese cálculo no modificaba stock por sí mismo.

El commit local **`21075a4e1715a2c16fb1f449cbfb52f6f60c6e13`**, equivalente al checkpoint publicado actual, cambia dos archivos de producción y dos de pruebas. La comparación usa primero tiempos físicos válidos; la secuencia original sólo desempata tiempos iguales. Conserva la identidad de la medición original detrás de una enmienda y no permite inferir anterioridad a partir de fechas inválidas o vacías. La secuencia del ledger sigue definiendo qué movimientos pertenecen al intervalo registrado; los timestamps no sustituyen ese protocolo.

La política de clasificación pasa a **2**. El lector admite explícitamente evidencia histórica de política **1** y actual de política **2**, y rechaza políticas desconocidas. Un listado identifica un análisis antiguo como pendiente sin publicar ni modificar comparaciones. El detalle administrativo usa su mecanismo de publicación bloqueado para agregar una sola versión actual; las lecturas siguientes la reutilizan. La fila histórica, sus miembros normalizados y su interpretación anterior permanecen intactos. No se agregó una migración de esquema ni se alteraron permisos, bloqueos, cortes físicos, APIs, UI o configuración.

| Comprobación de esta corrección                      | Resultado observado                                                                           | Alcance                                                                                                                                                                           |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regresiones focalizadas finales                      | **12 aprobadas; 46 filtradas por nombre; salida 0; 8,550 s.**                                 | Cronología, identidad canónica, servicios reales y conservación/actualización de evidencia histórica. Las omisiones son de selección, no fallos de preparación.                   |
| Archivos afectados y ventas                          | **76/76; salida 0; 25,153 s; sin omisiones ni advertencias.**                                 | Comparación: 44; revisión integrada: 14; ventas integradas: 18. El archivo de ventas se ejecutó sin modificarlo.                                                                  |
| TypeScript de todo el proyecto                       | **Salida 0; sin diagnósticos; 27,126 s.**                                                     | Ejecutado una vez por el responsable de la corrección, después de sus cambios finales, con la configuración raíz.                                                                 |
| ESLint de los cuatro archivos modificados            | **Salida 0; 0 errores y 0 advertencias; 3,248 s.**                                            | `--max-warnings=0`; no es una nueva pasada de los 110 archivos del cierre anterior.                                                                                               |
| Formato y espacios de esos cuatro archivos           | **Ambos salida 0.**                                                                           | Prettier: 0,945 s; comprobación de Git: 0,013 s.                                                                                                                                  |
| Build de producción posterior al commit              | **Salida 0; 22,008 s.**                                                                       | Ejecutado por el verificador de cierre el 14 de diciembre, **18:55:02–18:55:24 de Argentina (UTC−3)**. Compilación: 8,3 s; TypeScript interno: 9,6 s; 103 unidades de generación. |
| Re-revisión independiente del hallazgo de cronología | **Aprobada; todos los requisitos de I1 cerrados; sin roturas críticas o importantes nuevas.** | Dictamen combinado de implementación aprobado, con dos menores diferidos. El revisor leyó el delta completo de cuatro archivos, RED/GREEN, 76 casos, estáticos y el build final.  |

El caso de servicio usa captura, guardado, envío, recuento, recepción y atribución temporal reales sobre PGlite descartable. Afirma que A se midió antes que X pero se insertó después, que ambos cortes son iguales y que B selecciona X como referencia física. Después de atribuir la recepción a A, la nueva explicación pasa de **110/−10 a 100/0**, mientras el ledger, saldos, lotes y explicación anterior permanecen iguales a sus valores capturados.

La regresión histórica conserva deliberadamente una publicación sellada de política 1 con el resultado erróneo **110/−10**. Verifica que la lista siga sin escribir, el primer detalle agregue exactamente una política 2 con **100/0**, el historial mantenga la política 1 y las lecturas repetidas no creen duplicados. La política `999` es rechazada. La preparación respeta las restricciones reales de auditoría y publicación; no modifica una fila ya sellada ni deriva la evidencia antigua del cálculo nuevo.

La evidencia RED distingue los fallos de comportamiento de un error de fixture: la primera ejecución tuvo ocho aserciones fallidas y cuatro aprobadas; la preparación histórica reforzada omitió inicialmente el `operation_id` obligatorio y falló antes de sus aserciones. Ese error no se cuenta como RED funcional. Después de agregar la operación de auditoría requerida, el ensayo contra los bytes de producción anteriores volvió a fallar por conservar la política 1 y **110/−10**. Los resultados finales indicados usan el fixture reforzado y el código corregido.

El build se ejecutó una sola vez en `21075a4`, con las URL de base vacías y sin supervisor de aplicación concurrente. Se compararon **1.261 archivos de código/configuración/recursos** antes y después: ninguno cambió; tampoco cambiaron índice ni HEAD. Se conservaron los diagnósticos anteriores de `/account/password` sobre configuración ausente. El verificador no repitió TypeScript, lint de código, suites generales, concurrencia nativa ni navegador. Los 76 casos son el alcance afectado y se superponen con casos anteriores; no se suman como una nueva suite global.

## Verificación posterior a la corrección de identidad

Los gates de esta etapa se ejecutaron una vez sobre el commit local `4e44c3d`, equivalente al checkpoint publicado `bfd6102c`. Son anteriores a la corrección de cronología. Los resultados focalizados pertenecen al responsable de cada corrección y se reutilizan con sus límites; no se suman como si fueran una nueva suite completa.

| Comprobación                                      | Resultado observado                                        | Alcance y referencia                                                                                                                                                   |
| ------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript de todo el proyecto                    | **Salida 0, sin diagnósticos; 28,86 s.**                   | Configuración raíz, `--noEmit --incremental false`, sobre `4e44c3d`.                                                                                                   |
| ESLint de archivos modificados                    | **Salida 0; 0 errores y 0 advertencias; 8,61 s.**          | 110 archivos de código, scripts y pruebas desde la base aprobada; `--max-warnings=0`.                                                                                  |
| Build de producción de Next                       | **Salida 0; 40,45 s.**                                     | Compilación de 8,5 s, fase interna de TypeScript de 27,7 s y 103 unidades de generación. Conserva los diagnósticos de configuración de la ruta previa descritos abajo. |
| Checkout después del ajuste de presupuesto        | **6/6, salida 0; 7,28 s.**                                 | Commit `27710d9`; perfil medido de 59 consultas. Se acepta el costo documentado y se conserva la deuda frente al objetivo antiguo de 50.                               |
| Captura al cambiar de cuenta/sucursal y recuperar | **3/3, salida 0; 24,0 s.**                                 | Next, sesiones y PostgreSQL reales sobre la corrección `4e44c3d`; cambio de cuenta, cambio de sucursal y reanudación con la misma identidad.                           |
| Privacidad de Next después de la corrección       | **9/9, salida 0; 21,7 s.**                                 | Cuatro roles reales, HTML/RSC, respuestas privadas y reanudación de las páginas administrativas.                                                                       |
| Componentes aislados después de la corrección     | **10/10, salida 0; 10,7 s.**                               | Transporte interceptado; regresión de componentes, no prueba de autenticación o persistencia.                                                                          |
| UI y navegación después de la corrección          | **40/40, salida 0; 2,39 s.**                               | Dos archivos: los 34 casos anteriores y seis nuevos de identidad/generación/recuperación.                                                                              |
| Interrupción ordinaria del runner                 | **Comprobación aprobada; salida esperada 143 del runner.** | Un ensayo real de `SIGTERM` verifica cierre de puertos, restauración exacta de la configuración Next y eliminación de sus directorios temporales.                      |

En esa etapa se compararon **1.261 archivos de código/configuración/recursos** antes y después de los gates: ninguno cambió, y el índice y HEAD conservaron su estado. El E2E principal de **125 insumos y cuatro casos corresponde al cierre inicial a68ca23**; no se volvió a ejecutar después de las correcciones de identidad o cronología. Tampoco se repitieron la pasada general de 243 archivos ni los ocho grupos nativos. La re-revisión de los nueve archivos de UI aprobó sus hallazgos de identidad y cierre del runner y no encontró roturas nuevas. La revisión integral posterior encontró el hallazgo distinto de cronología descrito arriba.

## Resultados del cierre inicial

Los resultados de esta tabla se registran después de observar la salida y el código de cada proceso. Un caso omitido por necesitar PostgreSQL se contabiliza por separado de los casos aprobados.

| Comprobación                                       | Resultado observado en el cierre inicial                                                                                  | Alcance                                                                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suite general de Vitest con las URL de base vacías | **Salida 1; 228 archivos aprobados, 9 fallidos y 6 omitidos. 1.458 casos aprobados, 1 fallido y 116 omitidos; 583,59 s.** | 243 archivos / 1.575 casos descubiertos. Se excluyen explícitamente cuatro archivos nativos que se ejecutan por separado.                                                     |
| Concurrencia y migración en PostgreSQL 18          | Funcionalidad: **51 casos nativos y 1 de PGlite aprobados**. Dos suites heredadas fallan antes de sus 5 casos.            | Ocho clústeres nuevos, uno por archivo. Las causas heredadas se explican abajo; esos cinco casos no se cuentan como aprobados.                                                |
| TypeScript de todo el proyecto                     | **Salida 0, sin diagnósticos; 31,36 s.**                                                                                  | `--noEmit --incremental false`, configuración del repositorio.                                                                                                                |
| ESLint del cambio                                  | **Salida 0; 0 errores y 3 advertencias; 8,13 s.**                                                                         | 107 archivos de código, scripts y pruebas modificados desde la base aprobada.                                                                                                 |
| Build de producción de Next                        | **Salida 0; 64,99 s**, con diagnósticos de configuración ausente en una ruta previa.                                      | Next 16.3.6/Turbopack; variables de base explícitamente vacías. Las tres páginas y las doce APIs del control quedan dinámicas.                                                |
| Navegador: captura y acciones del dueño            | **4/4, 1,8 min; salida 0.**                                                                                               | Next real, autenticación real, PostgreSQL descartable y catálogo de 125 insumos. Ejecución final del responsable de integración sobre el código fijado en el commit indicado. |
| Navegador: privacidad                              | **9/9, 22,5 s; salida 0.**                                                                                                | Roles reales, HTML/RSC, respuestas privadas, cambio de identidad y retorno a la página. Ejecución final del responsable de integración.                                       |
| Navegador: componentes aislados                    | **10/10, 8,9 s; salida 0.**                                                                                               | Regresión de componentes con transporte interceptado; se distingue de los recorridos contra Next real.                                                                        |

### Qué significan los fallos y las omisiones

La pasada general se ejecutó una vez entre las **17:13:16 y las 17:23:00 de Argentina (UTC−3) del 14 de diciembre de 2026**. Su única aserción fallida fue la cantidad de consultas al confirmar dos bebidas: **59 frente al límite histórico de 50**, en `tests/checkout-performance.integration.test.ts`. Un diagnóstico independiente sobre la base aprobada midió **52**. Por tanto, el incumplimiento previo era de dos consultas y la funcionalidad agrega siete: no corresponde atribuir todo el fallo a deuda anterior ni describirlo como una mejora de rendimiento.

Se autorizó ajustar ese presupuesto de prueba a **52 + 7 = 59**, conservando la deuda del límite anterior y los controles de autoridad/política. El commit local **`27710d995ebb6cdf5a5896f29925318cf56efc53`** aplica el presupuesto documentado y elimina las tres advertencias de lint. La repetición focalizada de los seis casos de checkout aprobó **6/6, salida 0, 7,28 s**, con **59 consultas reales medidas**. No se debilitó una guarda ni se redujo el número de consultas: se aceptó explícitamente un costo fijo de admisión. El objetivo histórico de 50 sigue pendiente de optimización.

Las siete consultas agregadas corresponden a dos bloqueos de autoridad, un bloqueo de política, dos lecturas de contexto actualizado, una inspección de presencia del esquema y una lectura de configuración. Combinarlas antes de esperar un bloqueo puede usar un snapshot anterior al cambio concurrente, por lo que esta entrega conserva el protocolo verificado. El lint de los tres archivos de esa corrección salió 0 sin advertencias; el gate de 110 archivos confirmó el mismo resultado en `4e44c3d`. El revisor integral aceptó independientemente el presupuesto acotado y mantuvo el objetivo de 50 como deuda de rendimiento.

Los otros ocho archivos fallan en `beforeAll`, antes de las aserciones. Todos llaman a `tests/helpers/database.ts`, que reproduce las migraciones sin ejecutar la transición explícita entre `0007` y `0008`. La guarda de `0008` rechaza esa preparación con `Explicit transition mapping must be applied before finalization`. Los ocho archivos, el helper y ambas migraciones son idénticos a la base aprobada, y el fallo ocurre antes de llegar a `0038`.

| Fixture heredado bloqueado                      | Casos sin ejecutar |
| ----------------------------------------------- | -----------------: |
| `catalog.test.ts`                               |                  8 |
| `inventory.test.ts`                             |                 23 |
| `modifiers-schema.test.ts`                      |                  3 |
| `modifiers.test.ts`                             |                 13 |
| `preparation.test.ts`                           |                 10 |
| `production.test.ts`                            |                  6 |
| `recipes.test.ts`                               |                  5 |
| `sales.test.ts`                                 |                 12 |
| **Subtotal de la suite general**                |             **80** |
| `data-model.concurrency.test.ts`, ensayo nativo |                  2 |
| `modifiers-concurrency.test.ts`, ensayo nativo  |                  3 |
| **Total heredado bloqueado**                    |             **85** |

Las 116 omisiones de la pasada general se distribuyen en **80 bloqueadas por esos fixtures, 25 condicionadas a PostgreSQL y 11 condicionadas a un navegador configurado**. De las 25 nativas, 22 aprobaron en sus clústeres separados; las tres de modificadores son parte del bloqueo heredado. A ello se agregan los cuatro archivos excluidos de la pasada general: 29 casos nativos del control aprobados y dos casos heredados del modelo de datos bloqueados.

Los once casos de navegador omitidos pertenecen a `pos-category-browser.test.ts` (5), `pos-loading-browser.test.ts` (2), `preparation-feed-browser.test.ts` (2), `query-state-browser.test.ts` (1) y `product-photo-browser.test.ts` (1). La pasada general no recibió `E2E_BROWSER_PATH` y no encontró su alternativa local de Chrome. Estos casos previos quedan sin ejecutar; los recorridos específicos de inventario se ejecutaron con Chromium mediante su runner y tienen resultados separados.

| Unión de casos distintos de Vitest, general y nativos |  Cantidad |
| ----------------------------------------------------- | --------: |
| Aprobados                                             |     1.509 |
| Aserción fallida de consultas                         |         1 |
| Bloqueados antes de las aserciones                    |        85 |
| Casos de navegador previo sin ejecutar                |        11 |
| **Total del alcance combinado**                       | **1.606** |

La prueba de migración de PGlite que aparece en ambas ejecuciones se cuenta una sola vez. Los archivos cuyo nombre comienza por `inventory-count` aportan **200 casos generales y 51 nativos, 251 aprobados distintos en 17 archivos**. Este resultado no sustituye la evaluación del camino compartido de ventas ni de la revisión de UI.

### Correcciones posteriores a la pasada general

La revisión de UI identificó que las props de identidad de la página no cambian cuando otra pestaña reemplaza la sesión o la sucursal. La captura podía conservar borradores/historial anteriores y comenzar la recuperación de una solicitud incierta sin comprobar esa identidad. Las pruebas de privacidad iniciales cubrían el retorno a las páginas administrativas; no demostraban ese límite de captura. La corrección **`4e44c3d`** oculta la captura al pausar/reanudar, invalida sincrónicamente las respuestas anteriores y comprueba cuenta, sucursal y rol antes de mostrar contenido o recuperar un comando incierto. Un cambio confirmado descarta borradores, historial, tokens y solicitudes pendientes; la misma identidad conserva el formulario mientras está oculto y recupera los mismos bytes y clave. Los tres casos nuevos fallaron primero por el comportamiento observado y aprobaron después contra sesiones y guardados reales. La ejecución final de 24,0 s es posterior al último ajuste de selección; la pasada anterior de 25,6 s queda como historia de la corrección.

El runner dispone ahora de una ruta idempotente para `SIGINT`/`SIGTERM`: detiene sus procesos, cancela esperas, cierra PostgreSQL, restaura la configuración y elimina sus recursos temporales. El ensayo de `SIGTERM` verificó puertos abiertos antes y cerrados después, salida 143, restauración byte a byte de `next-env.d.ts`/`tsconfig.json` y ausencia de sus directorios. `SIGINT` comparte el manejador y tiene salida 130, pero no recibió otro ensayo real. Esta evidencia cubre señales cooperativas en POSIX; no acredita `SIGKILL`, fallos del sistema operativo ni descendientes de procesos en Windows. Se conserva como mejora menor diferida la eliminación de formularios opcionales antiguos del renderer de detalle, que la pantalla administrativa real ya no usa.

Esas dos correcciones quedaron registradas en commits y la re-revisión aprobó la implementación de UI. La revisión integral posterior de `7f89ecf` encontró un único hallazgo importante de cronología, corregido en `21075a4` y cerrado por su re-revisión independiente. El dictamen combinado aprueba la implementación, conservando como menores diferidos la matriz HTTP con aserciones amplias y los formularios opcionales de detalle sin uso en la pantalla real. No se repitió la pasada completa de 243 archivos: cada etapa conserva sus propios commits y resultados. Los 85 casos heredados bloqueados y los once casos previos de navegador sin ejecutar permanecen como límites del cierre.

## Matriz de los doce criterios

La columna de evidencia distingue cálculo puro, servicios con base descartable, concurrencia nativa y navegador contra Next real. La columna de límites conserva las verificaciones que necesitan observar la operación física del local.

| Criterio del diseño aprobado                                                                                                                                                          | Evidencia automática y comportamiento comprobable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Límite o comprobación pendiente                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Menú y catálogo completo.** La manager ve **Negocio → Control de Inventario Diario** y captura más de cien filas.                                                                | [Navegación](../../tests/navigation.unit.test.ts), [alcance del catálogo](../../tests/inventory-count-scope.integration.test.ts), [diagnóstico](../../tests/inventory-count-readiness.test.ts), [HTTP](../../tests/inventory-count.http.test.ts) y [recorrido de captura](../../tests/e2e/daily-inventory-control.spec.ts). El diagnóstico usa 271 insumos; el HTTP verifica 130 opciones/configuraciones. El E2E integrado aprobado recorre 125 filas, filtros y avance global.                                                                                                                                                                                                    | Confirmar con el dueño que ubicaciones, equivalencias y exclusiones representan el local real.                                                                                                                                                          |
| **2. Vacío, cero y borradores.** La recarga y la caída de conexión conservan texto sin enviar mediciones antiguas automáticamente.                                                    | [Unidades y jornada](../../tests/inventory-count-schedule.test.ts), [captura](../../tests/inventory-count-capture.integration.test.ts), [estado de UI](../../tests/inventory-count-ui.test.ts) y E2E integrado aprobado. Se prueban cero explícito, coma decimal, presentaciones con resto, igualdad sin movimiento y medición nueva después de un conflicto; se pierde deliberadamente la respuesta de un guardado confirmado por PostgreSQL y se recupera con la misma clave y bytes. Los [tres casos de identidad](../../tests/e2e/daily-inventory-control-capture-identity.spec.ts) comprueban conservación para la misma cuenta/sucursal y descarte ante un cambio confirmado. | Una avería de red inducida prueba recuperación de la aplicación; no certifica la conectividad de un local.                                                                                                                                              |
| **3. Envío sin ajuste e idempotencia.** Enviar no altera existencias, reservas, valuación ni ledger.                                                                                  | [Captura con base real descartable](../../tests/inventory-count-capture.integration.test.ts), [esquema e inmutabilidad](../../tests/inventory-count-schema.integration.test.ts) y HTTP comparan contenido antes/después, guardan observaciones inmutables y comprueban replay de la misma clave sin duplicación.                                                                                                                                                                                                                                                                                                                                                                    | La conciliación posterior es una acción administrativa explícita y distinta. La puesta en marcha debe conservar esa separación.                                                                                                                         |
| **4. Confidencialidad.** Una sesión sin permiso administrativo no recibe diferencias por JSON, RSC, error, replay, URL o sucursal ajena.                                              | Matrices de [HTTP](../../tests/inventory-count.http.test.ts) y [acceso](../../tests/inventory-count-access.integration.test.ts); concurrencia de reasignación, revocación e idempotencia; [nueve casos de privacidad de Next](../../tests/e2e/daily-inventory-control-privacy.spec.ts) con administrador, manager, staff y cuenta compartida autenticados. La corrección final agrega tres casos reales de limpieza/reanudación de captura y evita repetir solicitudes anteriores bajo otra identidad. El tablero usa recordatorios neutros.                                                                                                                                        | La visibilidad operativa de inventario ya existente permite deducciones fuera de estos DTO; no hay un nuevo exportador ni una tarea que distribuya comparaciones. La prueba de retorno no acredita la caché nativa de avance/retroceso del navegador.   |
| **5. Ventas y movimientos físicos.** Preparación, entrega directa, cancelación, devolución, preparado intermedio y envases no duplican consumo ni aplican recetas actuales al pasado. | [Cálculo y coherencia](../../tests/inventory-count-comparison.test.ts) y [servicios de ventas/producción](../../tests/inventory-count-sales.integration.test.ts) usan composición histórica, ejecución, movimientos y reservas congeladas. Separan devolución financiera de retorno físico y distinguen registro contable de intervalo físico atribuido.                                                                                                                                                                                                                                                                                                                            | **Pendiente de recorrido físico supervisado** con los productos, envases, recetas, mermas y preparados reales. La existencia de una receta no certifica su corrección.                                                                                  |
| **6. Historia del faltante.** `100 − 30 → 65` conserva `−5` después de conciliar; `65 − 20 → 42` produce `−3`.                                                                        | [Cálculo puro](../../tests/inventory-count-comparison.test.ts) y [conciliación integrada](../../tests/inventory-count-reconciliation.integration.test.ts) ejecutan la secuencia con movimientos y documentos reales de la base descartable. El ajuste no borra la pérdida anterior ni la vuelve a descontar.                                                                                                                                                                                                                                                                                                                                                                        | El ejemplo usa datos ficticios; el piloto deberá producir una explicación equivalente con documentos físicos verificables.                                                                                                                              |
| **7. Concurrencia y cortes.** Movimientos, reservas y cambios de efecto neto cero invalidan la medición; un conteo viejo no reemplaza el presente.                                    | [Captura concurrente nativa](../../tests/inventory-count.concurrency.test.ts), [conciliación](../../tests/inventory-count-reconciliation.integration.test.ts) y pruebas de captura. Observan conexiones y bloqueos PostgreSQL, commit/rollback del escritor, reserva/liberación, bloqueo/desbloqueo, traslados, primer movimiento, reintento tras deadlock y cortes por ámbito.                                                                                                                                                                                                                                                                                                     | Los bloqueos del repositorio no certifican escritores externos ni permisos SQL del entorno. Ese inventario de escritores sigue siendo una condición operativa.                                                                                          |
| **8. Conciliación por lotes.** Atomicidad, idempotencia, reservas, costo desconocido y alertas históricas.                                                                            | [Conciliación integrada y nativa](../../tests/inventory-count-reconciliation.integration.test.ts) valida distribución explícita, origen del exceso, reservas intocables, costo nulo distinto de cero, unicidad por medición y rollback completo cuando falla el segundo lote. El E2E del dueño usa la acción administrativa real.                                                                                                                                                                                                                                                                                                                                                   | La asignación física a lotes requiere evidencia del dueño; el sistema no infiere cómo repartir una diferencia.                                                                                                                                          |
| **9. Correcciones, nuevas referencias y cobertura real.** Las versiones anteriores permanecen.                                                                                        | [Revisión](../../tests/inventory-count-review.integration.test.ts), [comparaciones](../../tests/inventory-count-comparison.test.ts), alcance y jornada verifican enmienda, recuento parcial, insumos agregados, primer día sin pérdida diaria inventada, días cerrados, ausencias y períodos entre cortes reales. La corrección de cronología conserva la política 1 sellada y su interpretación histórica, deja la lista sin escrituras y agrega una sola comparación de política 2 desde el detalle; las lecturas siguientes reutilizan esa versión.                                                                                                                              | La primera referencia de la sucursal debe ser un conteo físico supervisado. Una brecha inicial no se presenta como pérdida de una jornada anterior desconocida.                                                                                         |
| **10. Registro tardío, ajustes restringidos y pérdidas declaradas.** La incertidumbre permanece visible y las atribuciones se versionan.                                              | Revisión, ventas, acceso y HTTP verifican atribución con evidencia, recetas históricas, intervalos físicos separados del registro, cambios de permisos antes del replay y mermas/consumos internos visibles aun con diferencia cero. La regresión final de revisión rechaza una corrección del sujeto que antes podía quedar oculta al combinar tokens de lecturas administrativas independientes. La regresión nueva de servicios guarda una medición anterior, envía primero una posterior y atribuye después una recepción tardía: el resultado corregido es 100/0, con la cronología física por delante del orden de inserción y la versión anterior preservada.                | Los documentos tardíos y las pérdidas reales deben revisarse durante el piloto. No se inventa una hora física a partir de una fecha de recepción.                                                                                                       |
| **11. Apertura requerida.** Nuevas ventas/comandas y Caja respetan la política; la excepción es administrativa y la atención existente continúa.                                      | [Política integrada](../../tests/inventory-count-opening.integration.test.ts), [concurrencia de apertura](../../tests/inventory-count-opening-concurrency.integration.test.ts), jornada, servicios de ventas/Caja y E2E de configuración. Se prueban `disabled`, `monitor`, `required`, excepción versionada, envío completo sin revisión del dueño y cambio de jornada tras una espera.                                                                                                                                                                                                                                                                                            | Confirmar horarios, zona, canales y límite de jornada con el dueño. El modo `required` se activa después de varios intervalos reales en `monitor`.                                                                                                      |
| **12. Instalación y validación antes de activar.** Migración descartable, contenido previo conservado y gates técnicos.                                                               | [Migración específica](../../tests/inventory-count-migration.test.ts) ejecuta el CLI real, verifica historial/hash, esquema semántico, triggers de integridad, contenido completo y secuencias; prueba rollback, repetición y conservación de declaraciones/política. Las tablas conservan el cierre inicial con fallos heredados, las correcciones focalizadas y los gates estáticos finales.                                                                                                                                                                                                                                                                                      | **Pendientes la instalación/despliegue y el piloto reales autorizados.** Los 85 casos heredados bloqueados y once casos previos de navegador sin ejecutar siguen documentados. Un preflight favorable y una compilación correcta no activan el control. |

## Cómo repetir las comprobaciones

Ejecutar con las dependencias del repositorio ya instaladas y desde el **checkpoint publicado** que corresponda a la evidencia que se quiere repetir. El código actual está en **`057fac368a243913ab1b3b290b744c896425bf18`**, cuyo árbol coincide exactamente con `21075a4`. La etapa de identidad y su lint de 110 archivos corresponden a **`bfd6102c2487fe40df9f106c71ec41d9926c95d1`**, equivalente a `4e44c3d`. Los hashes locales identifican la ejecución; no se supone que estén disponibles para descargar del remoto. Para reproducir la pasada general inicial o el E2E principal de 125 insumos en su revisión original, usar `30378082b71155f05ca1ac501c9e84a30406bd02`, equivalente a a68ca23. Una publicación posterior que cambie sólo documentación no altera el código probado.

No se necesita actualizar paquetes. Los comandos invocan directamente los CLI instalados. La aplicación de Next, el build y el typecheck deben disponer del entorno de ejecución sin otro supervisor de E2E modificando `next-env.d.ts`, `tsconfig.json` o los directorios generados.

### Suite, tipos y build

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_LOCAL_DB= \
  KYBO_ALLOW_TEST_MIGRATIONS=disposable-only \
  node node_modules/vitest/vitest.mjs run \
  --exclude tests/inventory-count-assignment-concurrency.integration.test.ts \
  --exclude tests/inventory-count.concurrency.test.ts \
  --exclude tests/inventory-count-opening-concurrency.integration.test.ts \
  --exclude tests/data-model.concurrency.test.ts

node node_modules/typescript/bin/tsc --noEmit --pretty false --incremental false

DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_LOCAL_DB= \
  NODE_ENV=production E2E_MANAGED=0 \
  node node_modules/next/dist/bin/next build
```

Los cuatro archivos excluidos inicializan PostgreSQL de forma obligatoria y no registran una omisión automática cuando falta la URL. Su separación permite intentar cada archivo en una base nueva y registrar tanto sus casos aprobados como los bloqueos de preparación. Las omisiones nativas de archivos mixtos y los tres casos del archivo heredado `modifiers-concurrency.test.ts` tienen su ensayo en los grupos correspondientes. El informe cuenta la unión de casos aprobados y conserva los bloqueados, sin duplicar la prueba de migración de PGlite que también se ejecuta en su grupo nativo.

El build no debe recibir una URL de producción. En producción, `getDb` requiere `DATABASE_URL` explícita y no tiene un respaldo implícito a PGlite. La compilación verifica que las rutas dinámicas puedan construirse sin consultar una base real; no certifica la conexión del entorno que se desplegará.

ESLint se limita al alcance declarado en cada etapa. Para repetir la pasada histórica de 110 archivos, situar el checkout en `bfd6102c` y usar la selección entre la base aprobada y ese commit. El siguiente comando no representa una nueva ejecución de 110 archivos después de la corrección de cronología:

```sh
VALIDATION_BASE=ec48f8708e0c98d99ba1d703f5a0f056f0baadb3 \
  VALIDATION_COMMIT=bfd6102c2487fe40df9f106c71ec41d9926c95d1 \
  node --input-type=module <<'NODE'
import { existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
const changed = execFileSync('git', [
  'diff', '--name-only', '--diff-filter=ACMR', '-z',
  process.env.VALIDATION_BASE, process.env.VALIDATION_COMMIT, '--',
  'src', 'scripts', 'tests', 'next.config.ts', 'playwright.config.ts',
  'vitest.config.ts'
], { encoding: 'utf8' });
const files = changed.split('\0').filter(path =>
  /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(path) && existsSync(path)
);
const result = spawnSync(process.execPath, [
  'node_modules/eslint/bin/eslint.js', '--max-warnings=0', ...files
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
NODE
```

Conservar el listado junto con el resultado. No sustituir esta comprobación por un lint de todo el repositorio heredado ni omitir advertencias de los archivos del cambio.

La verificación afectada por la corrección de cronología se reproduce desde `057fac368a243913ab1b3b290b744c896425bf18` con estos comandos. Su TypeScript completo usa el comando general anterior; el build final se ejecutó separadamente después de fijar el commit.

```sh
DATABASE_URL= KYBO_TEST_DATABASE_URL= KYBO_LOCAL_DB= \
  KYBO_ALLOW_TEST_MIGRATIONS=disposable-only \
  node node_modules/vitest/vitest.mjs run \
  tests/inventory-count-comparison.test.ts \
  tests/inventory-count-review.integration.test.ts \
  tests/inventory-count-sales.integration.test.ts --reporter=verbose

node node_modules/eslint/bin/eslint.js --max-warnings=0 \
  src/modules/inventory-counts/movement-classification.ts \
  src/modules/inventory-counts/review-queries.ts \
  tests/inventory-count-comparison.test.ts \
  tests/inventory-count-review.integration.test.ts
```

### PostgreSQL nativo

Cada fila de esta tabla se ejecuta con **un clúster nuevo y una base vacía exclusiva** cuyo nombre empiece por `kybo_test_`. Proporcionar la URL únicamente mediante `KYBO_TEST_DATABASE_URL`; mantener `DATABASE_URL` vacía. Nunca reutilizar la base de una fila anterior: el fixture verifica que esté vacía antes de aplicar su historia de prueba.

| Archivo                                                            | Selección        | Resultado observado en el backend indicado                                             |
| ------------------------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------------- |
| `tests/inventory-count-assignment-concurrency.integration.test.ts` | Archivo completo | **4/4**, salida 0, 3,37 s.                                                             |
| `tests/inventory-count.concurrency.test.ts`                        | Archivo completo | **17/17**, salida 0, 5,24 s.                                                           |
| `tests/inventory-count-opening-concurrency.integration.test.ts`    | Archivo completo | **8/8**, salida 0, 4,72 s.                                                             |
| `tests/inventory-count-reconciliation.integration.test.ts`         | `-t PostgreSQL`  | **2/2 nativos**, salida 0, 7,44 s; 11 casos de PGlite filtrados para la suite general. |
| `tests/inventory-count-access.integration.test.ts`                 | `-t PostgreSQL`  | **4/4 nativos**, salida 0, 5,99 s; 8 casos de PGlite filtrados para la suite general.  |
| `tests/inventory-count-migration.test.ts`                          | Archivo completo | **17/17**, salida 0, 20,30 s: 16 nativos y 1 de PGlite.                                |
| `tests/data-model.concurrency.test.ts`                             | Archivo completo | **Suite fallida**, salida 1, 1,77 s; 2 casos no ejecutados por fallo del fixture.      |
| `tests/modifiers-concurrency.test.ts`                              | Archivo completo | **Suite fallida**, salida 1, 3,42 s; 3 casos no ejecutados por fallo del fixture.      |

Ejemplo para un único archivo, después de crear el clúster/base descartables mediante el supervisor del entorno:

```sh
DATABASE_URL= KYBO_LOCAL_DB= \
  KYBO_TEST_DATABASE_URL='postgresql://test_user@127.0.0.1:55432/kybo_test_count_capture' \
  KYBO_ALLOW_TEST_MIGRATIONS=disposable-only \
  node node_modules/vitest/vitest.mjs run tests/inventory-count.concurrency.test.ts
```

La URL del ejemplo es un marcador que debe sustituirse por la base descartable recién creada. El supervisor debe mantener servidor y clientes dentro de la misma sesión, conservar su salida y cerrar/eliminar el clúster al terminar, también cuando una prueba falla. El cierre de esta entrega usa PostgreSQL 18. El ensayo específico anterior también obtuvo 17/17 en PostgreSQL 16.2; no se presenta esa ejecución previa como una nueva prueba sobre el commit final.

En la ejecución indicada se conservaron todos los resultados y códigos de salida. Los seis grupos de la funcionalidad no emitieron advertencias. Se verificaron 397 archivos de backend, migraciones y fixtures antes/después y contra el cierre inicial a68ca23; ninguno cambió. La comparación hasta `4e44c3d` confirmó únicamente los dos cambios de 27710d9: eliminar una importación sólo de tipos y reutilizar las mismas variables de configuración sin alterar SQL, proyección ni orden de bloqueos. Esa comprobación de bytes pertenece a esa etapa. La corrección posterior `21075a4` sí cambia la clasificación y su lector/frescura, con regresiones puras y de servicio nuevas; no se presenta como idéntica al backend nativo original. Los resultados nativos conservan su ancla y no se repitieron. No se modificaron los mecanismos de autoridad, bloqueo, corte o migración en la corrección de cronología.

Los fixtures compartidos de servicios en PGlite y concurrencia nativa omiten expresamente la antigua migración `0011`. El seed del navegador la agrega para el recorrido real de la aplicación. **El ensayo del CLI de migración usa los archivos reales de toda la historia previa, incluida `0011`**, y comprueba sus hashes. La omisión del fixture no autoriza a omitir esa migración ni a fabricar historial en una instalación real.

### Recorridos del navegador

El runner [scripts/e2e-inventory-counts.ts](../../scripts/e2e-inventory-counts.ts) crea su propio clúster de loopback, base nueva, usuarios ficticios y servidor Next. Acepta los binarios de PostgreSQL en `PATH` o mediante `KYBO_TEST_POSTGRES_BIN`, y el Chromium del entorno mediante `E2E_BROWSER_PATH` cuando no se usa la instalación habitual de Playwright.

```sh
# Sustituir los marcadores por binarios ya instalados en el entorno.
KYBO_TEST_POSTGRES_BIN='<directorio de binarios PostgreSQL 18>' \
  E2E_BROWSER_PATH='<ejecutable de Chromium>' E2E_COUNT_ITEMS=125 \
  node --import tsx scripts/e2e-inventory-counts.ts

KYBO_TEST_POSTGRES_BIN='<directorio de binarios PostgreSQL 18>' \
  E2E_BROWSER_PATH='<ejecutable de Chromium>' E2E_COUNT_ITEMS=3 \
  E2E_COUNT_SPEC=tests/e2e/daily-inventory-control-privacy.spec.ts \
  node --import tsx scripts/e2e-inventory-counts.ts

KYBO_TEST_POSTGRES_BIN='<directorio de binarios PostgreSQL 18>' \
  E2E_BROWSER_PATH='<ejecutable de Chromium>' E2E_COUNT_ITEMS=3 \
  E2E_COUNT_SPEC=tests/e2e/daily-inventory-control-capture-identity.spec.ts \
  node --import tsx scripts/e2e-inventory-counts.ts
```

El recorrido de privacidad usa autenticación, handlers, HTML y RSC reales. El retorno de identidad se comprueba con navegación atrás real y notificaciones explícitas de `focus` y `pageshow` persistido; la nueva regresión de captura también entrega explícitamente las notificaciones de foco/pausa. **No demuestra que Chromium haya restaurado una página desde su caché nativa de avance/retroceso.** El recorrido principal y la regresión de captura registran por separado la pérdida deliberada de una respuesta después de que el servidor confirmó el guardado; esa inyección no sustituye los servicios del servidor.

Los cuatro casos integrados cubren los tres modos y la excepción de apertura; captura completa, recarga, respuesta perdida, corrección y medición explícita después de un movimiento; filtros y decisiones privadas, enmienda y conciliación negativa por lotes; y recuento asignado, atribución temporal y exceso identificado con costo desconocido. El exceso de la fixture se registra con valor `NULL`; sólo las acciones explícitas de conciliación cambian el saldo. El recorrido incluye 390×844, 768×1024 y 1024×768, sin desborde horizontal y con acciones accesibles. No se simula un teclado virtual del sistema operativo.

## Advertencias y límites que deben conservarse

- **Dos suites nativas heredadas no pudieron iniciar sus casos.** `data-model.concurrency.test.ts` aplica la transición sólo hasta `0008`, pero el esquema de usuarios ya incluye `username`, agregado por `0017`; su inserción inicial falla con PostgreSQL `42703`. `modifiers-concurrency.test.ts` reproduce los SQL del journal sin la asignación/transición explícita que `0008` exige y falla con `Explicit transition mapping must be applied before finalization`. Los tests, fixtures y migraciones que explican ambos fallos son idénticos a la base aprobada. Son bloqueos previos de los ensayos, no cinco pruebas aprobadas ni cinco aserciones funcionales fallidas. No se modificaron ni se repitieron durante este cierre.
- El ESLint inicial registró tres advertencias: importación `CountSchedulePolicy` sin uso en `src/db/inventory-count-schema.ts` y desestructuraciones `_locations`/`_exclusions` sin uso en `src/modules/inventory-counts/settings.ts`. La corrección 27710d9 las elimina y el gate de 110 archivos en `4e44c3d` confirma cero errores y cero advertencias. La corrección de cronología tiene su propio lint sin advertencias sobre cuatro archivos. Se conserva cada resultado con su alcance.
- Los tres builds registrados completaron con salida 0, pero la exploración de la ruta existente `/account/password` imprimió que faltan `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL` y `DATABASE_URL`. La página terminó como dinámica. Esa ruta y sus módulos de autenticación/conexión son idénticos a la base aprobada; los builds se hicieron deliberadamente sin configuración de ejecución ni una URL de datos. Su salida 0 no certifica la configuración de un despliegue real.
- La revisión integral conserva un hallazgo menor de la matriz HTTP: algunos GET administrativos sólo exigen una respuesta distinta de 403. Eso puede aceptar un error 500/503 en ese punto. Existen otros recorridos positivos y no se encontró un fallo funcional asociado; no se presenta esa aserción aislada como prueba completa de éxito administrativo.
- La segunda mejora menor diferida elimina formularios opcionales antiguos de `ReviewDetail`. La pantalla real usa `ReviewActions`; el fixture aislado aún ejercita la interfaz anterior. Esa evidencia de componentes se mantiene separada del recorrido administrativo real.
- Las pruebas nativas observan conexiones y bloqueos reales de PostgreSQL. PGlite cubre integridad y servicios, pero no sustituye esa evidencia de concurrencia.
- Los ensayos usan datos ficticios y no acreditan exactitud de recetas, conteos, lotes, costos, movimientos tardíos o disciplina de escritores externos del negocio real.
- El piloto requiere configurar la jornada/alcance con el dueño, tomar la primera referencia física, conservar la brecha inicial, revisar varios intervalos en `monitor` y decidir tolerancias con evidencia. La conciliación de una brecha y el paso a `required` son acciones posteriores explícitas.
