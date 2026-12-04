# Fotos de categorías, orden de datos y navegación por URL

Fecha: 2026-11-30. Estado: aprobado por Francisco: «Vamos con los cambios». Implementado en la rama de trabajo; revisión integral y publicación final pendientes; migración 0037 aplicada y verificada. Evidencia de integración: [verificación](../../verification-catalog-url-state.md).

## Objetivo

Francisco necesita administrar las fotos de categorías, encontrar datos en orden predecible y compartir o recuperar una pantalla con sus pestañas y filtros. El primer caso es Ventas: abrir Historial desde un enlace, filtrar por un rango de fechas comerciales y conservar ese contexto al consultar una venta o recargar.

## Base revisada

Repositorio `FranJarma/kybo-backoffice`, rama `codex/pos-category-navigation`, commit `dcd87f012d7e91dc8f2c316e30cabb8ad5711b05` (PR 22 abierto). Se trabajará sobre esta versión o su descendiente si el PR se integra antes de implementar.

- `SaleHistory` mantiene fecha, origen, estado, búsqueda y paginación únicamente en estado React. La API acepta `date` y ordena por `createdAt DESC, number DESC`.
- `SalesManager` ya usa `account` y `table`. Algunas acciones sustituyen toda la URL por `/sales`, por lo que hoy pueden perder parámetros adicionales.
- Categorías no tiene un campo de imagen. El POS obtiene su foto de un producto representativo y de recursos estáticos. Una imagen administrada deberá tener prioridad sobre ambos.
- `PhotoEditor` permite JPEG, PNG o WebP de hasta 4 MB. `readPhoto`, la vinculación y `cleanPhotos` solo reconocen referencias de productos. Extender únicamente el formulario dejaría incompleta la funcionalidad.
- Productos y Categorías tienen `sortOrder` y reordenamiento manual persistente. Los listados genéricos ya comparten `CatalogManager` y un servicio; los autocompletados comparten `SearchCombobox`.
- Se encontraron 69 selectores nativos distribuidos en 39 componentes, además de autocompletados. La lista exacta se confirmará durante la implementación; no basta cambiar los catálogos.
- Existen pestañas principales con Radix, pestañas de editores con botones accesibles y navegación de Ventas implementada en su propio gestor.

## Alcance y resultado visible

1. En Crear/Editar categoría se podrá subir o reemplazar una foto y volver a la imagen automática. La tarjeta y el listado mostrarán la imagen efectiva.
2. Las fotos automáticas actuales y los colores se conservarán cuando no exista una foto administrada. Gaseosas recibirá una foto apropiada de gaseosa del material existente de Kybo, seleccionada por identidad estable y sin depender del nombre de la categoría.
3. Los selectores de entidades y las opciones textuales se mostrarán por nombre visible ascendente. Los catálogos comenzarán por Nombre A–Z y permitirán cambiar el orden. Las ventas y otros historiales transaccionales comenzarán por creación más reciente.
4. Las pestañas, filtros de consulta, paginación y orden elegidos se restaurarán desde la URL. Cambiar una pestaña no borrará filtros de otras pestañas de la misma pantalla.
5. Historial de ventas tendrá Desde/Hasta sobre fecha comercial, incluyendo ambos extremos. Entrar a una venta y volver conservará la consulta.

No se cambia la jerarquía ni los nombres de categorías, precios, recetas, preparación ni reglas de caja. El orden de pasos de una receta, componentes de un combo, prioridades de trabajo, meses, cantidades y localizadores numéricos conserva su significado; no se aplica un orden alfabético a secuencias o valores numéricos.

## Alternativas

| Alternativa | Ventaja | Costo o límite |
| --- | --- | --- |
| Utilidad compartida sobre `useSearchParams` y la API nativa de History de Next.js | Reutiliza el stack y las URLs existentes, permite actualizar la consulta sin remontar el POS y mantiene un único contrato validado | Hay que cubrir serialización, navegación y cambios simultáneos con pruebas |
| Incorporar una biblioteca de estado en URL | Reduce parte del código de serialización y ofrece adaptadores | Agrega una dependencia y exige adaptar los enlaces y flujos actuales igualmente |
| Resolver cada pantalla por separado | Menor cambio inicial en Ventas | Duplica reglas y no satisface el patrón compartido pedido |

Recomendación del implementador: la primera alternativa. La documentación instalada de Next.js confirma que `pushState` y `replaceState` se integran con `useSearchParams` sin recargar la página. La aprobación de esta propuesta seleccionará este enfoque; todavía no se registra como una decisión de Francisco.

## Contrato de URL

Ejemplo canónico:

`/sales?selectedTab=history&dateFrom=2026-11-01&dateTo=2026-11-30&status=closed`

| Parámetro | Uso |
| --- | --- |
| `selectedTab` | Identificador estable de la pestaña principal; en Ventas, `new` o `history` |
| `dateFrom`, `dateTo` | Fechas comerciales ISO `YYYY-MM-DD`; rango inclusivo |
| `dateRange=all` | Consulta explícita sin límite de fechas; evita confundir limpiar fechas con el rango predeterminado |
| `status`, `origin`, `q` | Filtros existentes de ventas; valores internos estables, no etiquetas traducidas |
| `offset` | Desplazamiento de paginación validado y no negativo; se reinicia al cambiar filtros u orden |
| `sort`, `direction` | Columna permitida y dirección `asc`/`desc` en listados que admiten orden |
| `account`, `table` | Se conservan y continúan cumpliendo su función actual en Ventas |
| `record`, `editorTab` | Contexto e identificador de pestaña dentro de un editor o detalle; `record=new` representa una ficha nueva sin guardar |
| `workTab`, `stage` | Claves de grupos secundarios de Mi trabajo y etapas móviles de preparación cuando conviven con otra navegación |

Las pantallas añadirán sus filtros existentes con claves descriptivas, sin JSON opaco. Si hay más de un grupo de pestañas, `selectedTab` pertenece al grupo principal y `editorTab` al editor; no se sobrescriben entre sí. Los valores predeterminados pueden omitirse salvo cuando la omisión altere el significado de un filtro limpiado.

Sin parámetros, Ventas abre Nueva venta. Al abrir Historial sin rango explícito conserva la consulta actual de hoy, calculada en la zona horaria de la sucursal. El rango explícito o `dateRange=all` no se recalcula al recargar. La API conservará compatibilidad con el parámetro antiguo `date` mientras se migran sus consumidores; mezclar `date` con un rango se rechazará por ambiguo.

## Navegación y preservación del trabajo

- Un hook/adaptador común lee la URL y un esquema propio de cada pantalla valida pestañas, enumeraciones, fechas, paginación y columnas permitidas. Las actualizaciones parten de la URL más reciente y preservan claves ajenas y el hash.
- Cambios explícitos de pestaña, filtros confirmados, orden o página generan una entrada de historial. La búsqueda escrita usa reemplazo con una breve demora para no crear una entrada por letra. Las flechas de teclado de pestañas mantienen su comportamiento accesible y no disparan consultas innecesarias de paneles aún no activados.
- Recargar, abrir un enlace y Atrás/Adelante restauran el mismo estado de consulta. Se cancelan o ignoran respuestas anteriores; al cambiar filtros no se muestra una respuesta vieja como si correspondiera al nuevo rango.
- Los datos de formularios, carrito, pagos, acciones pendientes y permisos no se serializan en la URL. Los borradores existentes permanecen en su mecanismo actual. Cambiar la query no cambia claves de montaje ni ejecuta acciones de negocio.
- Abrir una ficha por `record` realiza una lectura autorizada de la entidad existente; `record=new` abre el formulario nuevo y nunca crea un registro por sí solo. `editorTab` solo se aplica a esa ficha; cerrar limpia ese contexto y conserva los filtros del listado. La URL permite volver a la pestaña de una ficha nueva, pero no comparte sus campos sin guardar ni agrega guardado automático. Las pestañas no disponibles antes del primer guardado siguen deshabilitadas.
- Una pestaña inexistente o no permitida vuelve a una opción permitida. Identificadores de fichas inexistentes producen el error habitual de lectura. Un rango inválido o invertido muestra validación y no ejecuta una consulta más amplia silenciosamente.
- Se mantienen los bloqueos y las protecciones ante operaciones pendientes. Navegar el historial no confirma, anula ni descarta una operación. La URL expresa navegación; nunca es autorización para mutar datos.

## Pantallas con pestañas

| Área/componente | Pestañas o contexto a cubrir |
| --- | --- |
| Ventas (`sales-manager`) | Nueva venta e Historial; cuenta abierta y retorno al historial con filtros |
| Caja (`cash/manager`) | Día e Historial; sesión y filtros existentes |
| Compras (`inventory/purchases-workspace`) | Para comprar, Pedidos y Recepciones; preservar enlaces de pedidos y solicitudes precargadas |
| Traslados (`inventory/transfers-manager`) | Nuevo, activos e historial; paginación y bloqueos de borrador |
| Producción (`production/production-manager`) | Planificación, registro e historial según los identificadores existentes |
| Operación del día (`daily-operations/manager`) | Tareas, Stock e Historial; conservar orden por urgencia en tareas activas |
| Gastos (`finance/expenses-manager`) | Gastos y punto de equilibrio; mes y filtros existentes |
| Asistencia (`attendance/manager`) | Mi jornada, registro del equipo y autorizaciones según permisos; rango existente |
| Sucursales (`branches/workspace`) | Ubicaciones, integrantes y productos en el contexto de una sucursal |
| Inventario (`inventory/inventory-manager`) | Lotes y movimientos de la ficha seleccionada; paginaciones independientes |
| Productos e insumos (`catalog-manager`) | Pestañas de la ficha, receta, costos, preparación, proveedores y compras según entidad |
| Recetas (`recipes/recipes-manager`, `editor-tabs`) | Receta, costeo y preparación en el contexto de una ficha existente |
| Editor de receta configurable (`recipes/modifier-editor`) | Mismas pestañas de receta, costeo y preparación, coordinadas con su ficha o formulario nuevo |
| Mi trabajo (`staff-work/personal`) | Mis tareas y Producción cuando se muestran sus controles; respetar la vista fija cuando el componente se incluye sin controles |
| Preparación (`preparation/board`) | Activas y Finalizadas; etapa de preparación en móvil y filtros existentes de venta, puesto y origen |

Antes de terminar se repetirá el inventario de pestañas, incluyendo botones propios que no usen `Tabs`, para detectar omisiones. Donde no haya filtros no se agregan controles nuevos; se sincroniza el estado de consulta que ya existe.

## Fotos de categorías

- Migración aditiva: `product_categories.image_asset_id`, opcional y con referencia a `media_assets`. No se sobrescriben imágenes actuales ni asociaciones de productos.
- Vinculación explícita para categorías: una carga se valida contra creador, estado de eliminación y propietario previo, con bloqueo transaccional y control de revisión. No se permite apropiarse de una imagen ajena no publicada.
- El modelo de propiedad de medios distinguirá producto y categoría, conservará las vinculaciones existentes y evitará propietarios incompatibles. La forma exacta de la columna o restricción queda al implementador, con migración y pruebas de concurrencia.
- Lectura autenticada reconoce una imagen publicada en categoría igual que una publicada en producto. Limpieza comprueba referencias de ambas entidades antes de marcar o borrar; una imagen en uso nunca se elimina. Reemplazar o retirar conserva la política actual de siete días para recursos desvinculados.
- Se reutiliza `PhotoEditor`, ajustando etiquetas y vista previa para categoría. El cambio se confirma al guardar la ficha; cancelar mantiene la foto publicada anterior. Para categorías, retirar la personalizada se presenta como volver a la imagen automática.
- La consulta del catálogo de venta entrega la imagen de categoría en sus metadatos, sin llamadas extra por tarjeta. Orden de prioridad: foto personalizada, imagen automática actual, indicador de imagen ausente. Un `photoSrc` estático no puede tapar la foto personalizada.
- Gaseosas usa una imagen real de gaseosa ya disponible entre los productos o materiales de Kybo. Si no está en los recursos estáticos del repositorio, se localizará en el catálogo o archivos existentes del proyecto. La selección concreta del recurso queda al implementador; no se usará la foto de un combo de comida como imagen de gaseosas.

## Orden de datos

- Comparador común para nombres y etiquetas en español, consistente con mayúsculas y tildes, con desempate estable por ID. No se mutan arrays recibidos como props.
- El servidor aplica el orden solicitado antes de paginar. No se ordena únicamente la página visible de un conjunto paginado. La elección de colación o expresión SQL compatible con la base y el motor de pruebas queda al implementador; se verifica con nombres con tildes, mayúsculas y eñes.
- `SearchCombobox` y sus adaptadores usan nombre ascendente por defecto tanto con opciones locales como remotas. Las búsquedas remotas devuelven el subconjunto correcto ya ordenado; los elementos elegidos conservan su valor aunque cambie su posición.
- Todos los `<select>` se revisan: entidades, ubicaciones, responsables, proveedores, grupos, categorías, productos y opciones textuales. Placeholder, Todos y Sin selección permanecen como opciones iniciales. Meses, valores numéricos y secuencias operativas tienen una excepción explícita por significado, no por preferencia accidental del componente.
- Proveedores, Clientes, Categorías, Productos, Insumos, Presentaciones y Medios de pago usan Nombre A–Z por defecto. Recetas, modificadores y otros listados maestros por nombre siguen el mismo criterio; los listados con paginación lo aplican en su servicio.
- Encabezados de columnas con datos ordenables permiten alternar ascendente/descendente y exponen `aria-sort`; en móvil existe el mismo control de orden. Acciones, foto y cálculos de costos no consultables en el servidor no se muestran como columnas ordenables.
- Productos y Categorías conservan la opción explícita Orden manual para administrar `sortOrder`; solo en ese modo se habilita arrastrar/reordenar. Abrir con Nombre A–Z no reescribe `sortOrder`. El orden visual del POS conserva su configuración manual actual: la solicitud de A–Z se aplica a selects y tablas, no modifica por inferencia la disposición comercial de tarjetas.
- Ventas continúa por creación descendente y número descendente como desempate. Se revisan los demás historiales transaccionales para aplicar creación descendente cuando no haya una secuencia de negocio explícita; lotes por vencimiento, prioridades y pasos de preparación conservan su orden operativo.

## Validación de aceptación

1. Crear categoría, cargar foto, guardar, reemplazar, cancelar y volver a automática. Comprobar lectura con otro usuario autorizado y limpieza de recursos sin borrar los publicados. Las fotos actuales siguen visibles y Gaseosas tiene una imagen pertinente.
2. Enlaces de Ventas abren Historial y restauran origen, estado, búsqueda, página y rango. Verificar extremos inclusivos, cambio de mes, fechas reales, rango invertido, query duplicada o desconocida y compatibilidad con `date` antiguo.
3. Abrir venta y volver mantiene la consulta; Nueva venta conserva filtros de Historial para volver a ellos y el carrito no cambia por una actualización de URL. Los flujos `account`, `table`, cobro y siguiente cliente siguen operativos.
4. Atrás/Adelante, recarga, enlace directo y cambio rápido de filtros se prueban con componentes reales. No hay bucles de sincronización, respuestas atrasadas visibles ni consultas del catálogo por cambiar únicamente pestaña o filtros del historial.
5. Verificar cada fila del inventario de pestañas, incluyendo permisos, carga diferida y fichas existentes. Cerrar una ficha no borra la consulta de su listado.
6. Probar A–Z y Z–A con más registros que una página, mayúsculas, tildes, eñes y nombres iguales; comprobar el orden de opciones remoto y local. El modo manual mantiene el orden guardado y sus controles.
7. Ejecutar pruebas focalizadas de servicios, medios, consulta y navegación; TypeScript, ESLint, formato y build. Comprobación visual acotada a móvil y tablet para rango de fechas, orden y editor de fotos.

La migración y pruebas de escritura se validan en una base aislada. Las previews actuales comparten datos con producción; no se usan ventas, pagos ni fotos del negocio como datos descartables de prueba.

## Decisiones propuestas y pendientes

Francisco aprobó este diseño y autorizó su implementación. Se adopta el adaptador nativo compartido, claves de fechas separadas, creación descendente para historiales y conservación del orden manual comercial del POS. Los detalles técnicos delegados arriba se resuelven al implementar sin pedir aprobaciones adicionales.
