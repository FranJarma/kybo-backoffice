# Verificación de fotos de categorías, orden y estado de consulta

## Comportamiento implementado

- Las categorías admiten una foto propia (JPEG, PNG o WebP hasta 4 MB), que se publica únicamente al guardar la ficha. Cancelar conserva la imagen anterior; restablecer y guardar vuelve a la automática. La categoría Gaseosas dispone de la foto de Mirinda por identidad estable, sin alterar nombres, colores, jerarquía ni orden comercial del POS.
- Los selectores textuales y catálogos parten de Nombre A–Z; los historiales transaccionales, de la creación más reciente. El servidor ordena antes de paginar. El reordenamiento comercial de productos y categorías permanece disponible en el modo manual, no en los modos alfabéticos. Las secuencias semánticas (pasos, cantidades, prioridades y localizadores) conservan su orden.
- Pestañas, filtros, búsquedas, paginación, orden y contexto de editores restauran su estado desde la URL. Se preservan otros parámetros y el fragmento. Cambiar filtros u orden reinicia la paginación. La navegación no equivale a guardar, confirmar, cancelar ni descartar: los borradores se retienen por contexto y una operación pendiente sigue perteneciendo al formulario que la originó.
- Ventas consulta fechas comerciales inclusivas en la zona de la sucursal; Historial sin fechas explícitas consulta hoy, mientras que `dateRange=all` elimina el límite. Un rango incompleto o inválido no dispara una consulta inválida. Se preservan filtros y contexto al abrir una venta o volver al historial.

Ejemplo: `/sales?selectedTab=history&dateFrom=2026-11-01&dateTo=2026-11-30&status=closed&origin=counter&q=Martina#details`.

## Decisiones técnicas y alcance

Se usa el adaptador común de URL sobre la API nativa de History de Next.js, sin nueva dependencia y con claves separadas para tabs secundarios. Los borradores no se serializan en el enlace; sus campos permanecen en memoria por ámbito de edición, junto con el contexto del comando pendiente. Los autocompletados reutilizan SearchCombobox; la toma de pedidos mantiene sus controles en línea.

La comparación de nombres usa pesos primarios latinos fijados para español, compartidos entre JS y SQL, incluidas mayúsculas, tildes, eñes y expansiones latinas. Caracteres no cubiertos siguen orden escalar determinista; no se promete paridad universal con Intl.Collator para todos los alfabetos y signos. Los empates usan ID estable. En traslados, los registros existentes tienen operación de creación vinculada (7/7 en verificación previa de solo lectura); las importaciones sin fecha quedan al final, con ID estable, sin inventar fechas.

Las fotos publicadas de categoría son legibles por otros usuarios autorizados y se protegen en limpieza de medios junto a las de producto. La vinculación valida propietario, creador y marca de eliminación con bloqueo transaccional. Se verificó en PGlite el ganador único y la interacción determinista con una eliminación pausada; no se midió contención entre conexiones PostgreSQL independientes.

## Validación de integración

Vitest completo: 230 archivos en 1161,14 s (19,35 min): 213 aprobados, 16 fallidos y 1 omitido; 1255 pruebas aprobadas, 13 fallidas y 85 omitidas. Comando: `vitest run --configLoader native --maxWorkers=2 --reporter=verbose`. Las 11 fallas de transporte Chromium quedaron verificadas en las reejecuciones puntuales de abajo; no se volvió a correr el conjunto completo.

| Falla medida | Causa y situación |
| --- | --- |
| `catalog.test.ts`, `inventory.test.ts`, `modifiers-schema.test.ts`, `modifiers.test.ts`, `preparation.test.ts`, `production.test.ts`, `recipes.test.ts`, `sales.test.ts` | El fixture PGlite legado, sin cambios desde la base aprobada, usa un migrador que llega a 0008 sin aplicar el mapeo explícito de transición. El guard aborta con "Explicit transition mapping must be applied before finalization". No se desactivó la protección. |
| `data-model.concurrency.test.ts` | Requiere una base PostgreSQL de pruebas dedicada y `KYBO_TEST_DATABASE_URL`, no configurada; no se sustituyó por la base productiva. |
| `checkout-performance.integration.test.ts` — confirms two recipe drinks with bounded database round trips and intact reservations | 52 consultas frente al límite de 50. Reproducción de esa prueba en el árbol aprobado `dcd87f0` y la rama actual con `KYBO_PROFILE_CHECKOUT=1`: ambas dieron exactamente 52, con idénticos recuentos por tabla. Es una falla de base, no una nueva regresión. |
| `manual-day-isolation.test.ts` — rejects a database directory redirected outside its run | EPERM de Windows al crear junction/symlink; fixture sin cambios desde la base. |
| 11 casos de `pos-category-browser.test.ts`, `pos-loading-browser.test.ts`, `preparation-feed-browser.test.ts`, `product-photo-browser.test.ts`, `query-state-browser.test.ts` | Resolver DNS bloqueaba también la IP literal de loopback. Se corrigió la excepción exclusivamente local, manteniendo proxy cerrado, DNS denegado por defecto y service workers bloqueados. Reejecución: 8 aprobados, 3 fallaban por ruta Unix `/tmp` de capturas preexistente; ruta ahora portable y tres casos reejecutados: 3/3 aprobados. Los 11 casos están aprobados en sus reejecuciones pertinentes. |

Otros checks:

- `tsc --noEmit --incremental false`, `eslint --max-warnings=0` y `prettier --check`: typecheck completo aprobado; lint y formato aprobados sobre los 189 archivos TS/TSX/MJS modificados, y nuevamente aprobados en los dos archivos de pruebas corregidos después.
- Playwright Chrome, configuración loopback, 35/35 casos aprobados (1,7 min): los 32 de sale-detail más foto de categoría, orden del catálogo (incluido Forward, hash y cero escrituras) y reintento de consulta tras fallo de orden. No se cuentan los cuatro casos antiguos de pos-surface que esperan un botón de Oreo antes de abrir categoría; eran anteriores a la navegación por categorías.
- `next build --webpack` con entorno dummy de producción intentado dos veces: EPERM de Windows creando directorios de salida distintos. No se obtuvo un build local. Vercel Linux confirmó el build de la implementación central: deployment `dpl_3yEdePHzXp49Xaw1rG2PnDxDsgcE` READY y check exitoso para remoto `59d1126bdf1ceb2fec675bf54669cf387eea51a5`, árbol exacto `ea1ddfa980a59ecdaa7f00f032199ed1522209b4` de `7bb8eb8`. El commit final de integración debe pasar su propio build.

Todos los checks locales usaron Node 24.21.0 explícito, base dummy de loopback, fixtures PGlite desechables para escrituras y telemetría deshabilitada. Las pruebas con navegador usaron Chrome local y fixtures sintéticos de transporte restringido. Fuera de Windows sigue siendo necesario indicar `E2E_BROWSER_PATH`.

## Revisión visual acotada

Inspección de cinco capturas de los mismos componentes reales montados en fixtures locales:

- Historial de ventas, 390×900 y 768×900: fechas y filtros apilados en móvil, dos columnas en tablet, botón Todas las fechas, resultados y paginación visibles sin desbordamiento.
- Editor de categoría, 390×844 y 768×900: vista previa real de Mirinda, selector de archivo y ayuda JPEG/PNG/WebP 4 MB legibles, botones Cancelar y Guardar visibles. Composición vertical en móvil, horizontal en tablet.
- Orden móvil del catálogo, 390×844: selector Nombre y dirección descendente visibles por encima de las tarjetas, sin recortes. La prueba valida modo manual, recarga, Back y Forward con cero escrituras.

Las capturas son evidencia puntual del fixture, no una verificación visual de producción.

## Activación

La migración aditiva `0037_category_photos.sql` (SHA-256 `c096d1dea6e76812e7d657b0e7657f967503008607185d6cdf151802aaf500e0`) se validó primero en una copia aislada de PostgreSQL, con el asiento de journal y el predecesor exacto 0036. Después del build del árbol funcional revisado, se aplicaron los mismos cuatro cambios a la base compartida en una transacción con tiempos de espera acotados y guardas de versión.

La lectura posterior confirmó las dos columnas UUID opcionales, FK con DELETE RESTRICT, índice único `category_image_unique`, CHECK `media_single_owner`, hash y fecha del journal de 0037, y transición en estado ready. La migración no reescribió precios, recetas, fotos, usuarios, ventas ni pagos. La rama aislada de validación se conserva; no se ejecutó limpieza destructiva ni el migrador genérico.

El [PR 23](https://github.com/FranJarma/kybo-backoffice/pull/23) permanece en borrador, sin integrar main. El árbol funcional revisado pasó el build de Vercel/Linux y la página de acceso de la preview respondió HTTP 200 con el formulario de Kybo. La actualización de integración y su revisión final deben quedar reflejadas en la última revisión del PR y su build correspondiente.

La preview comparte la base existente según la configuración elegida. Las pruebas de escritura se hicieron con fixtures desechables y respuestas sintéticas; la comprobación remota fue únicamente una lectura de la página de acceso, sin realizar operaciones comerciales.
