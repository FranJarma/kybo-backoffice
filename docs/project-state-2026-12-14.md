# Estado del proyecto y revisión de continuidad

Fecha: 14 de diciembre de 2026. Base revisada: `main`, commit `ec48f8708e0c98d99ba1d703f5a0f056f0baadb3`.
Alcance: recuperar el contexto técnico y las directivas vigentes, revisar el error de resolución de `pg` y distinguir implementación, evidencia histórica y pendientes.
Esta revisión no certifica todas las funciones del sistema ni el comportamiento del despliegue productivo.

## Punto de partida

- El [PR 22](https://github.com/FranJarma/kybo-backoffice/pull/22), de navegación por categorías y controles compactos del pedido, está integrado.
- El [PR 23](https://github.com/FranJarma/kybo-backoffice/pull/23), de fotos de categorías, ordenamiento y estado de consulta en la URL, también está integrado en la base revisada.
- El check Vercel de `ec48f87` está en `success`; [despliegue asociado](https://vercel.com/franjarmaprojects/kybo-backoffice/5DjAMRohQcBoxGptyRrk3CgzPAan). Se consultó el estado, sin operar sobre datos del local.
- El último párrafo de [la verificación del PR 23](verification-catalog-url-state.md) conserva el estado histórico «borrador, sin integrar main». Para el estado de integración, prevalecen el merge y el commit indicados arriba.
- La recuperación del repositorio no implica acceso a la instalación de dependencias de la PC del usuario ni confirma qué commit ejecuta esa PC.

## Error de resolución de `pg`

El trace comunicado señala `src/db/client.ts`, importado desde el layout y la página de operaciones como Server Components.
Estos son los hechos comprobados al revisar la base:

| Comprobación             | Resultado                                                                                                            | Fuente                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Dependencia de ejecución | `pg` está declarada con versión `8.23.0`.                                                                            | [package.json](../package.json)               |
| Tipos para desarrollo    | `@types/pg` está declarado con versión `8.23.1`.                                                                     | [package.json](../package.json)               |
| Resolución versionada    | El lockfile de pnpm incluye ambos paquetes y las referencias de Drizzle.                                             | [pnpm-lock.yaml](../pnpm-lock.yaml)           |
| Cliente de datos         | Importa `Pool` de `pg` y lo utiliza cuando existe `DATABASE_URL`.                                                    | [client.ts](../src/db/client.ts)              |
| Desarrollo embebido      | PGlite requiere `KYBO_LOCAL_DB` explícito y se rechaza en producción.                                                | [client.ts](../src/db/client.ts)              |
| Imports desde cliente    | No se encontraron caminos estáticos de imports de ejecución desde las raíces `use client` hasta el cliente de datos. | Análisis descrito al final de este documento. |

Que una dependencia figure en el repositorio no demuestra que esté instalada o sea resoluble en la carpeta desde la que corre Next.js.
La hipótesis principal para la PC es una instalación incompleta, desactualizada o ejecutada en otro contexto; todavía requiere comprobar el entorno que produjo el error.
El prefijo `[browser]` del mensaje no demuestra por sí solo que el driver esté incluido en un bundle cliente.
No se identificó evidencia que justifique sustituir el driver o añadir polyfills para resolver este fallo.

La revisión encontró instrucciones de npm junto con `packageManager` y Docker configurados para pnpm, además de dos lockfiles con contenido divergente.
La guía vigente de arranque y recuperación se mantiene en [Ejecutar localmente](../README.md#ejecutar-localmente); evitar duplicar aquí sus comandos.
No ejecutar migraciones como reparación de una dependencia ausente.

## Directivas que deben conservarse

| Área                    | Criterio vigente                                                                                     | Referencia                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Next.js                 | Consultar las guías de la versión instalada antes de cambiar código.                                 | [AGENTS.md](../AGENTS.md)                                                                                           |
| Relaciones con búsqueda | Reutilizar `SearchCombobox`; no separar búsqueda y select.                                           | [AGENTS.md](../AGENTS.md), [componente](../src/components/ui/search-combobox.tsx)                                   |
| Toma de pedidos         | Controles en línea, pocas interacciones y espacio visible para el pedido.                            | [AGENTS.md](../AGENTS.md), [DESIGN.md](../DESIGN.md)                                                                |
| Tipografía              | Manrope en administración; Barlow en el POS y sus diálogos.                                          | [DESIGN.md](../DESIGN.md), [superficie POS](pos-ux-ui.md)                                                           |
| Accesibilidad           | Controles táctiles, foco visible, etiquetas explícitas y estados con texto.                          | [DESIGN.md](../DESIGN.md)                                                                                           |
| Formularios             | Conservar borradores, validaciones y bloqueo de envíos mientras hay una operación pendiente.         | [DESIGN.md](../DESIGN.md), [recuperación de operaciones](../src/components/inventory/shared.tsx)                    |
| Catálogo                | Ordenar antes de paginar; conservar por separado el orden comercial manual del POS.                  | [verificación de ordenamiento](verification-catalog-url-state.md)                                                   |
| Navegación              | URL para filtros, pestañas y paginación; los borradores y escrituras no se convierten en parámetros. | [adaptador de consulta](../src/components/ui/use-query-state.ts), [verificación](verification-catalog-url-state.md) |
| Datos y dinero          | Distinguir costos desconocidos de cero y conservar precisión decimal.                                | [aritmética y validación](../src/modules/inventory/decimal.ts)                                                      |
| Escrituras              | Mantener atomicidad, idempotencia, auditoría y autorización efectiva por sucursal.                   | [comandos](../src/modules/operations/command.ts), [contexto operativo](../src/modules/branches/context.ts)          |

Los planes históricos documentan restricciones de sus propias ejecuciones; no deben convertirse automáticamente en prohibiciones permanentes.
Por ejemplo, las restricciones de commits y ramas del [plan de rendimiento del 20 de noviembre](superpowers/plans/2026-11-20-speed-followup.md) corresponden a aquel trabajo.

## Arquitectura y alcance implementado

La aplicación mantiene un monolito modular: Next.js App Router para páginas y endpoints, servicios de dominio en `src/modules`, Drizzle/PostgreSQL y Better Auth.
El inventario estático de la base revisada contiene 663 archivos de código en `src`, 250 archivos en `src/modules`, 96 Route Handlers y 230 archivos `*.test.ts`.
Estos conteos describen estructura, no cobertura de comportamiento.

| Circuito             | Implementación presente                                                                    | Puntos de entrada                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Catálogo y recetas   | Productos, categorías, insumos, precios por canal, fotos, recetas, combos y modificadores. | [catalog](../src/modules/catalog), [recipes](../src/modules/recipes), [combos](../src/modules/combos)                                 |
| Compras e inventario | Recepciones, órdenes, pagos, lotes, reservas, transferencias, reposición y alertas.        | [procurement](../src/modules/procurement), [inventory](../src/modules/inventory), [transfers](../src/modules/transfers)               |
| Venta y entrega      | POS, cobros, caja, preparación, localizadores y consumo físico asociado.                   | [sales](../src/modules/sales), [cash](../src/modules/cash), [fulfillment](../src/modules/fulfillment)                                 |
| Operación y equipo   | Producción, tareas diarias, asistencia, identidad y cuentas del local.                     | [production](../src/modules/production), [daily-operations](../src/modules/daily-operations), [attendance](../src/modules/attendance) |
| Acceso               | Usuarios, roles, sucursales, invitaciones, políticas y recuperación de contraseña.         | [auth.ts](../src/lib/auth.ts), [branches](../src/modules/branches), [password-recovery](../src/modules/password-recovery)             |
| Impresión            | Cola de trabajos y conector Windows para impresoras RAW ESC/POS.                           | [printing](../src/modules/printing), [guía del conector](../connector/windows/README.md)                                              |

### Autorización y separación por sucursal

Los roles internos son `admin`, `manager` y `staff`; el catálogo compartido tiene un permiso propio.
[El contexto operativo](../src/modules/branches/context.ts) comprueba sucursal, membresía vigente, cuenta habilitada, activación y restricciones de cuentas compartidas.
[La autorización](../src/modules/branches/authorization.ts) diferencia administración global, rol operativo por sucursal y gestión de catálogo.
La protección no se limita a los controles visibles en pantalla.

### Transacciones, reservas e importes

[executeCommand](../src/modules/operations/command.ts) controla transacción, fingerprint y clave de idempotencia; vuelve a validar permisos al reproducir una operación.
Ventas también conserva sus [transacciones e idempotencia específicas](../src/modules/sales/service.ts).
[reserveOrder](../src/modules/sales/reservation.ts) reserva la composición física de los renglones y [fulfillment](../src/modules/fulfillment/service.ts) consume reservas según el avance correspondiente.
[lockStock](../src/modules/inventory/locking.ts) ordena bloqueos y valida ubicaciones de la sucursal.
[La aritmética](../src/modules/inventory/decimal.ts) usa enteros escalados `bigint` y entrada argentina con coma decimal; no sustituirla por cálculos monetarios de coma flotante.

## Documentación y límites operativos

- La revisión encontró secciones históricas del README que describían caja, asistencia, impresión y consumo por ventas como futuros. Los módulos anteriores demuestran que ese texto ya no representa todo el alcance actual.
- [El migrador genérico](../scripts/migrate.ts) está deshabilitado intencionalmente. La transición requiere preflight, mapeo y procedimiento revisados; ver [transición de datos](superpowers/data-model-transition.md).
- Existe [manifest PWA](../src/app/manifest.ts), pero no se encontró un service worker ni una cola durable para vender sin red. La recuperación mediante `sessionStorage` no cubre la pérdida de la pestaña o el dispositivo.
- En los módulos y endpoints revisados no se identificó integración transaccional con Mercado Pago, Fudo, PedidosYa o ARCA. Un canal comercial o un cobro registrado no acredita procesamiento o conciliación externa.
- El conector de impresión existe; [su guía](../connector/windows/README.md) mantiene pendiente la aceptación con la impresora física: ancho, caracteres, logo, corte y recuperación.
- No se encontraron archivos de CI ni endpoints específicos de health/readiness en el árbol revisado. Esto no demuestra ausencia de controles configurados en los proveedores.

## Riesgos concretos para siguientes trabajos

1. **Reproducibilidad de instalación.** Unificar instrucciones y gestor, instalar con el lockfile elegido y verificar la resolución de dependencias antes de atribuir el fallo a la lógica de datos.
2. **Diagnóstico de conexión.** [getDb](../src/db/client.ts) transforma cualquier error de la consulta a `data_model_state` en un mensaje de transición pendiente. Si aparece después de resolver `pg`, investigar la causa original antes de tocar el esquema.
3. **Espera de base de datos.** El pool de [client.ts](../src/db/client.ts) no fija presupuestos explícitos de conexión, consultas o locks. Evaluarlos con mediciones y condiciones operativas; no son la causa demostrada del error de importación.
4. **Fixtures y concurrencia.** Corregir los fixtures heredados pendientes y disponer de PostgreSQL exclusivo para las pruebas que necesitan conexiones independientes. PGlite no demuestra concurrencia de PostgreSQL remoto.
5. **Evidencia productiva.** Identificar el artefacto desplegado y medir desde los dispositivos y la red del local. Una revisión estática no acredita latencia, recuperación ante incidentes ni aceptación de hardware.

## Pruebas históricas: alcance de la evidencia

[La verificación de fotos y estado de consulta](verification-catalog-url-state.md) conserva una corrida completa anterior de 230 archivos con fallas y reejecuciones puntuales posteriores.
Registra fixtures legados detenidos por el guard de transición, falta de PostgreSQL dedicado y un presupuesto de checkout de 52 consultas frente al límite de 50, reproducido también en la base aprobada.
También documenta pruebas puntuales de navegador y un build remoto de un árbol anterior; esos resultados no acreditan una nueva ejecución sobre esta revisión.
[El informe de rendimiento](speed-improvements.md) distingue mediciones sintéticas, fallas de base y trabajo pendiente de medición remota.
No presentar esas suites históricas como totalmente verdes ni extrapolar su resultado a producción.

## Validación de esta revisión

- Lectura de directivas, configuración, módulos de dominio, endpoints y documentación relacionada en la base `ec48f87`.
- Inventario estático de archivos, rutas y pruebas; inspección de código de permisos, comandos, reservas, importes y migración.
- Recorrido del grafo de imports estáticos de 663 archivos mediante transpilación TypeScript, excluyendo imports de tipos y respetando módulos `use server`: 159 raíces `use client`, cero caminos de ejecución hasta `src/db/client.ts`.
- Este recorrido no sustituye la compilación ni cubre imports dinámicos construidos arbitrariamente.
- Sin consultas ni escrituras en bases externas durante este análisis; sin pruebas comerciales sobre datos del local.

Comprobaciones ejecutadas el 14 de diciembre de 2026 en un worktree Linux desde `ec48f87`, con Node 24.24.0 y pnpm 10.33.2. El worktree comenzó sin `node_modules` y sin archivos `.env`:

| Verificación nueva                                                                                                       | Resultado y alcance                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `corepack pnpm install --frozen-lockfile --prefer-offline`                                                               | Salida 0; 602 paquetes instalados, incluido `pg` 8.23.0. La resolución del lock estaba actualizada y `pnpm-lock.yaml` quedó intacto.                                    |
| `corepack pnpm exec node --input-type=module -e "import { Pool } from 'pg'; console.log('pg disponible:', typeof Pool)"` | Salida 0; imprime `pg disponible: function`. No abre una conexión a PostgreSQL.                                                                                         |
| `corepack pnpm build`                                                                                                    | Salida 0; Next.js 16.3.6 con Turbopack, compilación y comprobación TypeScript completas. No se reprodujo el error de resolución de `pg`.                                |
| Vitest focal, ocho archivos                                                                                              | 45/45 pruebas aprobadas, cero fallidas u omitidas; 15,77 s. Incluye query state, navegación, historial de ventas, orden de nombres/catálogos y frontera HTTP de ventas. |
| Comparación del código de ejecución                                                                                      | `package.json`, `pnpm-lock.yaml`, `src/db/client.ts` y `next.config.ts` permanecieron iguales a la base revisada.                                                       |

La instalación informó scripts de construcción omitidos para esbuild y unrs-resolver; la compilación y la selección de pruebas completaron correctamente sin habilitar scripts adicionales.
Build y pruebas se ejecutaron con `DATABASE_URL`, `KYBO_LOCAL_DB`, `KYBO_TEST_DATABASE_URL` y `BETTER_AUTH_SECRET` vacíos en sus procesos y telemetría deshabilitada. Vitest agregó `NODE_ENV=test` y `KYBO_ALLOW_TEST_MIGRATIONS=disposable-only` para sus fixtures desechables.
Durante la recopilación de páginas, `/account/password` registró mensajes de configuración de autenticación/base ausente por ese entorno vacío; Next completó las 100 páginas y finalizó con salida 0. Ese build verifica compilación y tipos, no autenticación ni acceso a la base en ejecución.

La selección reproducible fue:

```bash
pnpm exec vitest run --configLoader native --maxWorkers=2 \
  tests/query-state.test.ts tests/workspace-query-navigation.test.ts \
  tests/sales-history-query.test.ts tests/name-order.test.ts \
  tests/catalog-list-order.test.ts tests/sales-list-filters.test.ts \
  tests/catalog-ordering.integration.test.ts tests/sales-http.test.ts
```

Estos resultados no reemplazan una prueba en la PC del usuario, una sesión autenticada en navegador ni la suite completa. El incidente se informó al ejecutar `pnpm dev` en esa PC; su instalación específica y el resultado de reinstalar siguen sin inspeccionarse directamente.

## Correcciones de continuidad

- README alineado con pnpm: arranque de una instalación existente, configuración inicial separada, diagnóstico de dependencias y reparación de caché para PowerShell.
- Retirado `package-lock.json`, que no incluía seis dependencias actuales presentes en el manifiesto y el lockfile de pnpm. Docker ya instala con `pnpm install --frozen-lockfile`; no se alteraron versiones de paquetes.
- Retiradas del README las instrucciones de ejecutar el migrador genérico durante una instalación y explicitado el bloqueo actual del runner E2E.
- Registro del estado actual y de la evidencia nueva en este documento. No se cambiaron driver, consultas, configuración de Next, esquema ni datos comerciales.

## Orden de continuidad

1. Reinstalar con pnpm en la PC que presenta el error y verificar allí la importación de `pg`; la instalación y compilación aisladas de esta revisión ya terminaron correctamente.
2. Mantener README y este registro alineados con el gestor, las directivas y el procedimiento real de migración.
3. Atender por separado los fixtures heredados, la concurrencia dedicada y el presupuesto de consultas demostrado.
4. Continuar la aceptación operativa de POS, caja, preparación, inventario e impresión con evidencia del despliegue y dispositivos utilizados.
