# Preparación de la preview del Control de Inventario Diario

## Solicitud y alcance

El 15 de diciembre de 2026 el dueño pidió dejar funcionando la preview, que mostraba «No pudimos consultar el control. Conservamos lo que escribiste; volvé a intentarlo». El objetivo es instalar y verificar el módulo en la rama de prueba `feat/daily-inventory-control`. La activación de la operación real y el piloto físico conservan el circuito de la [guía operativa](daily-inventory-control.md).

La preview original correspondía al commit `b24289effdd18acf6d91d36c26402d0c0c3b08c9`. Vercel no tenía una variable `DATABASE_URL` específica para esa rama: heredaba la variable configurada para `production` y `preview`. La base de origen tenía las 38 migraciones anteriores, estado de transición `ready` y ninguna tabla del control diario. Se creó una rama de Neon separada, `preview/daily-inventory-control-20261215`, para preparar la instalación sin alterar el origen.

En esa copia, la llamada real a `getCountCaptureIndex()` con el administrador personal vigente reprodujo SQLSTATE `42P01`. El transporte convierte el fallo de consulta en el mensaje neutral reportado. El preflight original de `0038` se detuvo antes de escribir con `MIGRATION_HISTORY_HASH` en `0008`.

## Procedencia de las diferencias del historial

Los 38 timestamps coinciden con el journal. Sólo cinco hashes difieren. Se reprodujeron exactamente desde los blobs de Git con los cambios de terminadores siguientes; no se modificó una sentencia SQL ni el historial de la base.

| Migración                          | Transformación histórica reproducida                                        | Commit que incorporó el SQL                |
| ---------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| `0008_data_model_finalize`         | Sólo el LF de la línea 24, después de `$$;`, pasa a CRLF; offset cero 1344. | `19a4a8588daaa782236a0e05d6ac8342afd0f27d` |
| `0016_production_result_review`    | Sólo el LF final, después de `$$;`, pasa a CRLF; offset cero 1820.          | `f9b6c4712f928d031881d8829853c044570a80fc` |
| `0026_supply_alerts`               | Todos los LF pasan a CRLF.                                                  | `00e2823b050f85755b9b056598e866970b6c0a7a` |
| `0027_purchase_orders`             | Todos los LF pasan a CRLF.                                                  | `dbaf53f377d5a7e72a6aed967f756115b8125622` |
| `0032_attendance_workplace_access` | Todos los LF pasan a CRLF.                                                  | `883d1ba238969e22633a058f00e223f2b1c64d3d` |

Los dos cambios aislados están fuera de los cuerpos delimitados por dollar quotes. Los otros tres archivos no contienen funciones ni literales multilínea afectados. Los instaladores anteriores registraban el hash de los bytes leídos sin normalización. Esto explica las huellas observadas, pero no identifica qué editor o proceso produjo esos terminadores.

| Migración | SHA-256 canónico                                                   | SHA-256 histórico                                                  |
| --------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `0008`    | `573445291db3036f37c5341c110d6017dd4979f319a0b8e5100a0637d041f1c7` | `e0f6b61692584913424c1a82200e1b334a5a1c6403fba3ac7fcc385751d04ada` |
| `0016`    | `9e610e927bf3135c35d3ceada2ecf93a92e8dfcc6d7052d9a869a55941e636ee` | `bc7df0e74fa4656962abbda0555900a026802b16cdee64c7eb8fcb6d982dac8f` |
| `0026`    | `72ab1938c268052413107378d76d52ac0fabfcb914224034e078555ba22f7eb2` | `1fb5208e2ed91be0596f80380e2f92e4458ecb2fc35fdf867d8cc9046d9aff2f` |
| `0027`    | `a9d7f1b6b24e529244e924506e8169600ea6842c38cc1bbc8e305e9c9f177f68` | `c09c9bb21af76ba7c5255f23bcd4b01e4303bac05c6a474e24e3058c2a91462a` |
| `0032`    | `c695f1d45d0bea3a6406d9db2cf9d40f93f13fd4c07fbfa54f3d1c170aa2d2ae` | `b3fe146416850a472921a6c6fe47bf4e08cc24db5c3521b2e24964af17102c51` |

La inspección de estructura se ejecutó en una transacción `REPEATABLE READ READ ONLY` contra PostgreSQL **18.7** de la copia. Las **143 tablas** previas producen exactamente la huella ya fijada por el instalador: `335a096ba92808c354b614662fa83d11c09167765eb029e06aedb91cf5a13e81`.

El ajuste del instalador reconoce dos perfiles completos y conserva los hashes del esquema previo, del esquema de conteo y del SQL `0038`, las comprobaciones de contenido y secuencias, la transacción y la protección contra instalaciones parciales. No corrige el historial almacenado ni habilita el migrador genérico.

## Instalación y verificación observadas

El instalador revisado tiene SHA-256 `484c0021dad4bb74915c73e136ded9cbf6dd48e4b80f75179701b5c2bac564da`. Se ejecutó en un entorno temporal de Vercel con Node **24.24.0**, dependencias del lockfile y pnpm **10.33.2**, usando la conexión directa explícita de la rama aislada. La conexión y las credenciales no forman parte del repositorio ni de estos reportes.

| Verificación                         | Resultado                                                                                                                               |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Preflight de sólo lectura            | Perfil histórico reconocido; esquema previo exacto; 143 tablas y 6.106 filas verificadas.                                               |
| Aplicación de `0038`                 | Salida 0; `applied: true`, `historyVerified: true`, `schemaVerified: true`, `contentPreserved: true`; 3.305 ms.                         |
| Contenido previo antes y después     | Misma huella `7238ad2ac4f598e2f095b55dfc4e006f86a3b341af1d97c43a10c17c7d32e836`; mismas 6.106 filas.                                    |
| Esquema nuevo                        | Huella `c7c4df7fa248c3b8d9b1973fa5245aa3131cf384bd16683ddee7b24ae16813c5`; las 14 tablas nuevas quedaron vacías.                        |
| Verificación posterior sin escritura | Salida 0; `pending: false`; 157 tablas y 6.106 filas. Su huella agregada incluye ahora los nombres de las 14 tablas vacías adicionales. |
| Diagnóstico privado de preparación   | Salida 0; `structurallySafe: true`, `status: provisional`; protocolo de corte sin bloqueos estructurales.                               |
| Consultas reales del módulo          | Índice, configuración y opciones disponibles para el administrador personal vigente; 81 artículos y las tres ubicaciones activas.       |
| Base de origen                       | Continúa con 38 migraciones y sin `inventory_count_branch_settings`; la instalación se aplicó únicamente a la copia.                    |

La consulta que antes fallaba con `42P01` respondió después de la instalación. En ese momento devolvió `mode: disabled`, `settingsRevision: 0`, sin apertura ni observaciones: instalar no inventa cantidades ni un control físico.

Vercel recibió `DATABASE_URL` y `DATABASE_URL_UNPOOLED` específicas para `feat/daily-inventory-control`, con destino exclusivamente `preview`. La variable compartida con producción se conservó. Las previews de otras ramas no cambian de conexión.

La primera publicación con esa conexión, `dpl_5nstTs3XqkKAcdjAU5RCboHri28H`, terminó en estado **READY** y conservó el código de aplicación del commit `b24289effdd18acf6d91d36c26402d0c0c3b08c9`. La URL es <https://kybo-backoffice-1ukger5sm-franjarmaprojects.vercel.app> y el alias de la rama es <https://kybo-backoffice-git-feat-daily-invento-1d04bd-franjarmaprojects.vercel.app>. El navegador abrió el login de Kybo tras superar la protección de deployment mediante el acceso temporal provisto por Vercel. La validación visual dentro de la sesión de la aplicación requiere el ingreso del usuario; no se fabricó una sesión para esta prueba.

El entorno temporal usado para instalar y verificar se detuvo al finalizar; la rama de Neon y la preview permanecen disponibles.

## Verificación de la corrección

La regresión se escribió antes del cambio: falló con `MIGRATION_HISTORY_HASH` en `0008` (salida 1). Después de la corrección, el archivo completo de migración aprobó **6 casos** con PGlite; **16 casos nativos** quedaron omitidos por no configurar la base local correspondiente. La aplicación real y el preflight posterior en PostgreSQL 18.7 de la copia constituyen evidencia adicional; no convierten aquellos casos omitidos en pruebas ejecutadas.

Se corrigieron cuatro tipos de resultado de PGlite detectados por TypeScript. Los cinco casos nuevos focalizados volvieron a aprobar y terminaron sin errores el typecheck completo, ESLint de los dos archivos y `git diff --check`. La revisión independiente no encontró problemas críticos ni importantes.

También se ejecutó la suite completa con las conexiones reales eliminadas del entorno y la habilitación explícita de fixtures descartables:

```sh
env -u DATABASE_URL -u DATABASE_URL_UNPOOLED -u KYBO_TEST_DATABASE_URL \
  KYBO_ALLOW_TEST_MIGRATIONS=disposable-only \
  node node_modules/vitest/vitest.mjs run --reporter=json --outputFile=full-suite.json
```

El resultado fue **1.482 casos aprobados, 0 aserciones fallidas y 147 pendientes**. El proceso terminó con salida **1** porque **12 suites no pudieron preparar su entorno**: ocho fixtures anteriores intentan finalizar `0008` sin el mapeo explícito de transición y cuatro suites de concurrencia requieren `KYBO_TEST_DATABASE_URL`. Por eso no se presenta la suite completa como aprobada. El archivo de migración del control diario aprobó sus seis casos ejecutables y omitió los 16 casos que requieren PostgreSQL nativo local.

## Configuración y piloto pendientes

La instalación no habilita una política automáticamente. El diagnóstico señala que faltan la jornada y las ubicaciones configuradas. La preview conserva **Barra, Cocina y Depósito principal** como opciones activas. Se pidió al dueño confirmar días y hora límite del control; esos parámetros no se deducen de los horarios ficticios de los tests.

El catálogo también tiene limitaciones de seguimiento, costos y recetas que deben revisarse antes de interpretar diferencias reales. La preparación estructural es provisional, no certifica recetas físicas ni prueba una sustracción. Este trabajo no crea conteos ficticios, no concilia existencias ni registra ventas, mermas o movimientos de inventario. El primer conteo supervisado y la decisión de pasar de `monitor` a `required` siguen el circuito de la guía operativa.
