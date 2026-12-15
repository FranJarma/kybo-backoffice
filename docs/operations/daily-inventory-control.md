# Control de Inventario Diario: preparación, instalación y piloto

## Estado y autorización

La instalación del esquema y la activación operativa son pasos separados. Esta entrega prepara un diagnóstico privado de sólo lectura y el circuito específico de la migración `0038_inventory_counts`. La instalación no crea una configuración habilitada, sesiones, observaciones, conciliaciones ni movimientos de inventario.

La implementación fue autorizada el 14 de diciembre de 2026. Al cierre de esa entrega no se había ejecutado la migración en Neon, activado una sucursal ni realizado un piloto físico. El [registro de preparación de la preview del 15 de diciembre](daily-inventory-control-preview-2026-12-15.md) documenta el diagnóstico y la instalación posterior en un entorno separado. La validación del software y el piloto físico tienen evidencias separadas. La puesta en marcha operativa requiere la revisión del commit, el entorno y la sucursal autorizados, la configuración con el dueño y un primer conteo supervisado.

El diseño y los doce criterios de aceptación están en [el diseño aprobado](../superpowers/specs/2026-12-14-daily-inventory-control-design.md). La [validación técnica](daily-inventory-control-validation.md) identifica el commit, los comandos, los resultados observados y las limitaciones de cada criterio, incluidas las fallas heredadas de pruebas cuando corresponda.

## Uso diario de la encargada

La entrada está en **Negocio → Control de Inventario Diario**. La encargada usa su cuenta personal en la sucursal correspondiente. La planilla reúne todos los insumos aplicables y sus ubicaciones, también los que todavía no tienen saldo registrado. Los filtros sirven para encontrar una fila; el avance y la validación del envío abarcan la planilla completa.

1. Abrir el control de la jornada o el recuento que administración le haya asignado. La jornada depende de la zona horaria y los horarios configurados; no se cambia la fecha histórica de las ventas.
2. Iniciar la medición de cada fila y contar el físico. **Vacío significa pendiente; cero significa que se contó y no hay unidades.** Incluir lo que sigue físicamente en el local aunque esté reservado, bloqueado o vencido. Su salida se registra por el circuito correspondiente.
3. Ingresar la cantidad en la unidad base o usar una presentación con equivalencia confirmada. Se pueden declarar envases completos más un remanente en unidad base. Una equivalencia usada en una medición enviada queda conservada con ella.
4. Agregar una nota cuando ayude a explicar la medición y declarar si hay movimientos físicos pendientes de registrar. Esta declaración no crea una recepción, una merma ni una venta.
5. Confirmar el guardado del borrador. Si se corta la conexión, lo escrito permanece en la pantalla y se puede reintentar. Si el inventario cambió desde que comenzó esa medición, la fila pide medir nuevamente; el sistema no cambia la cantidad escrita para hacerla coincidir.
6. Revalidar y enviar. El envío deja la declaración registrada con su responsable y corte. **No modifica existencias, reservas, valuación ni movimientos.** La confirmación que recibe la encargada no revela diferencias ni resultados de la investigación.

Una declaración enviada no se edita libremente. Si la encargada detecta un error, puede solicitar una corrección de sus propias filas. Administración decide si existe evidencia de una transcripción equivocada o si corresponde un nuevo recuento físico. Los recuentos pendientes de fechas anteriores siguen disponibles; no desaparecen al cambiar la jornada.

## Revisión privada del dueño

Desde el control, una cuenta personal con rol `admin` accede a la revisión y la configuración. La protección se aplica también a las páginas, los endpoints y las respuestas repetidas de una operación. Las cuentas `manager`, `staff` y compartidas no reciben este análisis. **El permiso corresponde a todos los administradores personales vigentes**, no a una persona identificada por su nombre.

La revisión distingue datos que conviene interpretar por separado:

| Dato                                              | Qué permite decidir                                                                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Cantidad declarada                                | Qué dijo haber contado la persona responsable, con su momento físico y su unidad.                                                             |
| Existencia esperada desde la observación anterior | Cuánto debería quedar después de los movimientos del intervalo, incluyendo consumos físicos vinculados a ventas.                              |
| Diferencia del período                            | Qué parte del cambio físico no explica ese intervalo.                                                                                         |
| Diferencia con el libro                           | Qué separa la observación del stock registrado y podría requerir una conciliación.                                                            |
| Mermas y consumos declarados                      | Qué pérdidas o usos ya se registraron, aunque la diferencia final sea cero.                                                                   |
| Calidad de la comparación y costo                 | Si hay información suficiente para interpretar la diferencia y si su valoración es conocida. Un costo desconocido no se representa como cero. |

El primer conteo establece una referencia: su diferencia con el libro es una **brecha inicial**, no una pérdida atribuible al día anterior. Si faltan aperturas, el siguiente análisis abarca el intervalo real entre observaciones. Una comparación provisional expone sus limitaciones; no se presenta como una confirmación de que todo está correcto.

Por ejemplo, en la secuencia ficticia usada para verificar el sistema, una referencia de 100 unidades y un consumo de 30 dejan una expectativa de 70. Declarar 65 produce una diferencia de −5. Si administración concilia esas cinco unidades y luego se consumen 20, una nueva declaración de 42 produce **−3 para el nuevo período**. La diferencia anterior de −5 sigue en el historial. Si no se hubiera conciliado, la brecha contra el libro puede acumularse, pero no se vuelve a computar la misma pérdida como si fuera nueva.

### Qué acción elegir

| Acción                                 | Uso y efecto                                                                                                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registrar revisión                     | Dejar una decisión y su motivo. Puede cuestionar una observación o registrar la investigación sin mover stock.                                                    |
| Corregir una transcripción             | Con evidencia, corregir lo que se escribió conservando el corte y la medición originales. Las comparaciones dependientes se versionan; las anteriores permanecen. |
| Solicitar recuento                     | Pedir una medición física nueva de filas seleccionadas o de un insumo agregado después del envío. Se asigna a una persona y tiene un corte nuevo.                 |
| Documentar el momento de un movimiento | Atribuir un movimiento al intervalo físico respaldado por la evidencia, sin editar el ledger. Se exige revisar información vigente.                               |
| Conciliar existencias                  | Hacer coincidir el libro con una observación que todavía es válida, mediante un ajuste administrativo separado y explícito.                                       |

La conciliación exige distribuir la cantidad por lotes y respetar las reservas. Si hay un excedente, se identifica su lote y origen; no se inventa un costo. Esta versión rechaza distribuciones que intenten compensar un aumento en un lote con una disminución en otro: se conserva lo ingresado para revisar la identificación y las cantidades. Tampoco se aplica una observación vieja si hubo cambios físicos posteriores; en ese caso corresponde un recuento. Una cantidad igual al libro se revisa sin crear un movimiento innecesario.

Las notas privadas de investigación permanecen en la revisión. El movimiento de inventario conserva un motivo público neutro. Los documentos disponibles se enlazan por sus rutas existentes y su evidencia queda visible en el detalle; no se generan enlaces a fichas que el sistema no ofrece.

Una diferencia es información para investigar: puede corresponder a una venta o recepción sin registrar, receta incorrecta, porción distinta, merma, error de conteo o faltante no explicado. El sistema conserva la evidencia para distinguir esas causas. Su utilidad depende también de la exactitud del conteo físico y del registro operativo; no atribuye automáticamente una sustracción a una persona.

## Modos de apertura

| Modo       | Conducta                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `disabled` | Estado inicial de la instalación. No impone una apertura por conteo.                                                                              |
| `monitor`  | Permite operar y muestra a administración si falta el control, incluso si nadie creó todavía una planilla. Es el modo del piloto.                 |
| `required` | Exige una apertura enviada con cobertura física completa o una excepción administrativa vigente para crear ventas, agregar comandas y abrir Caja. |

Revisar diferencias no es un requisito para que un control completo habilite la operación. Las preparaciones, entregas, cobros, cancelaciones y devoluciones de pedidos existentes continúan por sus circuitos. Una excepción tiene motivo, responsable, jornada y vencimiento; no corrige stock ni borra el incumplimiento. Un cambio de configuración invalida la excepción anterior y una nueva jornada requiere su propio control.

Mientras el control esté habilitado, una encargada no puede ejecutar ni repetir un ajuste libre de tipo conteo o ingreso manual para compensar una diferencia. Administración conserva sus acciones autorizadas. Las recepciones, mermas, producción y consumo interno mantienen sus circuitos y trazabilidad. Los permisos existentes de consulta del inventario operativo no se restringen globalmente con esta función.

## Qué hace el diagnóstico

`getInventoryCountReadiness(db, actor)` vive en `src/modules/inventory-counts/readiness.ts`. Resuelve los permisos vigentes dentro de una transacción **REPEATABLE READ READ ONLY**, mediante la autorización de sucursal compartida y sin los bloqueos de fila que PostgreSQL prohíbe en ese modo. Exige `admin` global y cuenta personal. Una manager, staff, cuenta compartida, cuenta deshabilitada, invitación pendiente o contraseña temporal vencida no obtiene el informe. El rol que aporte un formulario no determina el permiso.

El informe es información privada de administración. Una futura API debe usar el actor de la sesión del servidor y la respuesta privada correspondiente; no aceptar un `adminId` del cuerpo ni incorporar este DTO a captura, tareas operativas, RSC de manager o respuestas de replay. El CLI es una herramienta para un operador autorizado de la base y vuelve a validar la cuenta personal identificada.

El servicio no llama al constructor de revisión, porque abrir una revisión puede publicar una nueva versión de comparación. Tampoco crea un control, adquiere tokens físicos, corrige cantidades, resuelve investigaciones ni activa una política.

| Área                   | Comprobación automática                                                                                                                                                                                             | Revisión que conserva el dueño                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Catálogo               | Lee todas las páginas del alcance y todos los insumos activos, incluidos los que no tienen saldo. Conserva artículos/ubicaciones archivados con físico.                                                             | Confirmar aplicación real de cada insumo y las exclusiones motivadas. Un insumo nuevo queda incluido por defecto.                                            |
| Ubicaciones            | Presenta ubicaciones configuradas y ámbitos con saldo fuera de la configuración.                                                                                                                                    | Recorrer depósitos, barra, cocina y otras ubicaciones que correspondan al negocio. No excluir una ubicación para ocultar saldo.                              |
| Seguimiento            | Señala `stockTracked=false` y componentes sin seguimiento.                                                                                                                                                          | Decidir y ejecutar el circuito autorizado de seguimiento con una referencia válida. Se admite observación sin comparación automática.                        |
| Unidades               | Conserva unidad base, equivalencias explícitas, factores y revisiones de presentaciones; detecta unidades históricas incompatibles en composiciones vigentes.                                                       | Verificar físicamente contenido de envases y porciones. Sin equivalencia explícita, contar en unidad base. No suponer conversiones de masa a volumen.        |
| Ventas y modificadores | Inspecciona productos ofrecidos y opciones de combos, recetas/modificadores vigentes y componentes/modificadores históricos guardados en las ventas. Distingue ausencia de historial de presencia de receta actual. | Verificar cantidades, rendimiento, alternativas y modificadores con la preparación real. Una receta presente no demuestra cobertura ni cantidades correctas. |
| Envases                | Señala envases sin un consumo definido en las composiciones vigentes y consumos de artículos excluidos.                                                                                                             | Comprobar vasos, tapas, sorbetes y variantes de entrega. Registrar usos fuera de ventas por su circuito operativo.                                           |
| Preparados             | Inspecciona recetas de preparación, salida, componentes y órdenes pendientes.                                                                                                                                       | Verificar que producir consume materia prima y crea preparado, y que vender consume el preparado sin volver a descontar la materia prima.                    |
| Cumplimiento           | Expone preparación/entrega pendiente, reservas activas, cancelaciones con reservas y declaraciones de movimientos pendientes.                                                                                       | Separar físico, reserva, cobro, cancelación y devolución física. Revisar materias primas en proceso y documentación tardía.                                  |
| Costos                 | Distingue costo conocido, costo cero y valoración desconocida, incluso cuando existe físico sin fila de valoración.                                                                                                 | Corregir costos por sus circuitos. Un costo actual no sustituye el costo desconocido de una observación anterior.                                            |
| Personas               | Cuenta administradores personales y managers habilitados de la sucursal; excluye puestos compartidos y accesos no disponibles.                                                                                      | Preparar cuentas personales, responsables y relevo. Todos los admins personales vigentes tienen acceso; no se promete exclusividad de una persona.           |
| Referencia             | Cuenta ámbitos requeridos con medición enviada y ámbitos sin referencia; muestra borradores abiertos.                                                                                                               | Supervisar el primer conteo. Una referencia enviada puede ser provisional y no equivale a una investigación resuelta.                                        |
| Corte                  | Reutiliza `readCountCutoffProtocol`: secuencia, incremento, caché, ciclo, inicio, default directo y frontera registrada.                                                                                            | Verificar la disciplina del código desplegado y ausencia de escritores externos, reinicios o preasignación. La metadata no prueba estos hechos.              |

### Cómo interpretar el resultado

- **`blocker` / `status: blocked`:** estructura de corte insegura. Guardar una política `monitor` o `required` se rechaza con `COUNT_CUTOFF_UNSAFE`. La comprobación no impide deshabilitar por razón del protocolo.
- **`warning`:** configuración o evidencia incompleta que requiere revisión. No se convierte en una corrección automática ni se confunde con un fallo estructural.
- **`manual_review`:** comprobación física o del entorno que la base no puede certificar. Estos puntos permanecen visibles aunque existan recetas y costos.

`structurallySafe: true` sólo significa que la comprobación estructural pasó en ese momento. **No es aprobación de piloto ni certificación de pérdidas.** El informe conserva `status: provisional` mientras las verificaciones humanas pertenecen al circuito de puesta en marcha. Los indicadores del historial abarcan los registros almacenados de esa sucursal, sin recorte arbitrario a cien filas; no son una comparación del intervalo ni un cálculo de pérdida.

## Circuito específico de migración

Usar `scripts/apply-inventory-counts.ts`. El migrador genérico `scripts/migrate.ts` continúa deshabilitado. No utilizar `pnpm db:migrate` para instalar esta función ni cambiar SQL anteriores para que coincidan con una base.

El circuito sólo admite la posición 38, etiqueta `0038_inventory_counts`, con los 38 archivos anteriores en orden y sus marcas de tiempo exactas. Reconoce el historial canónico del checkout y un único perfil histórico completo, cuyas cinco diferencias de hash se reprodujeron mediante terminadores de línea específicos de los mismos SQL. La procedencia y los hashes están en el [registro de la preview](daily-inventory-control-preview-2026-12-15.md). No admite mezclas entre perfiles ni variantes nuevas. Los cinco archivos conservan además sus hashes canónicos fijados; no se normalizan entradas arbitrarias.

Acepta la instalación que termina en 0037 o la repetición de una 0038 ya registrada y verificada. No admite otro objetivo, saltos, historial inventado ni reparación automática de una instalación parcial. Una discrepancia fuera de los perfiles revisados, incluso de 0011, requiere investigar la instalación por separado. Ejecutar desde un checkout con finales LF, como el entorno Linux verificado. No modificar los SQL históricos ni las filas de `drizzle.__drizzle_migrations` para hacer pasar una comprobación. Reconocer un perfil histórico no omite la verificación completa de estructura, contenido, transición y secuencias.

El SQL revisado crea catorce tablas de control y tres índices aditivos en tablas anteriores. Su SHA-256 es `c410e73ef05d6f89f437d200d08504a67bbfdcf32e7afc5124ad2a59e8b0f5ee`. El script fija ese hash y verifica la estructura previa y las columnas, defaults, restricciones, índices, funciones, triggers y secuencias del nuevo módulo. El manifiesto no incluye OIDs, propietarios, archivos físicos ni estadísticas de ejecución. Una diferencia semántica requiere revisión; no se acepta sólo porque el nombre de una tabla exista.

La verificación también incluye los triggers internos que hacen cumplir las claves foráneas y otras restricciones: su función, relaciones, eventos, estado habilitado y diferimiento. Una restricción puede seguir figurando como validada aunque uno de esos triggers esté deshabilitado; el circuito rechaza esa instalación tanto en el diagnóstico como al repetir `--apply`. Cada trigger se atribuye a la tabla que declara la restricción, incluyendo los del lado referenciado aunque estén alojados en una tabla anterior. Así se verifica toda la nueva clave foránea sin confundir su instalación con una modificación de las restricciones previas. Se comparan identidades y atributos estables; se excluyen los nombres internos autogenerados `RI_ConstraintTrigger_*` y sus OIDs.

Sin `--apply`, la transacción es de sólo lectura. Con `--apply`, usa una transacción explícita, el advisory lock de migraciones existente, bloqueo del historial y bloqueos `SHARE` ordenados sobre las tablas públicas previas. Los límites son diez segundos para esperar locks, sesenta segundos por sentencia y sesenta segundos de inactividad en transacción. La instalación necesita una ventana con escritores pausados; esos bloqueos también alcanzan tablas operativas y de autenticación. No aumentar timeouts ni volver a ejecutar a ciegas frente a actividad desconocida.

El control de preservación calcula SHA-256 de **cada fila completa**, con orden estable y un cursor de mil filas por lectura, y compara el contenido previo antes/después. Las filas no salen de PostgreSQL: el cliente recibe sus hashes. Se comprueban también las secuencias anteriores. Cambiar un valor manteniendo el mismo número de filas se detecta y revierte. El ensayo incluye precisamente esa situación mediante un efecto DDL ficticio. Los huecos transaccionales de la secuencia del journal no se interpretan como alteración de stock.

Al instalar, todas las tablas nuevas deben quedar vacías. El modo por defecto es `disabled`. Repetir `--apply` en una instalación válida no reejecuta el SQL ni modifica la configuración que exista entonces. No se deshabilita ni habilita una sucursal silenciosamente al repetir el comando.

### Secuencia para el entorno autorizado

1. Identificar entorno, sucursal, versión de PostgreSQL, versión de código y responsable de la ventana. Confirmar que existe una copia recuperable mediante el circuito de la infraestructura. Conservar los reportes de preflight y la revisión independiente.
2. Proveer `DATABASE_URL` explícitamente mediante el mecanismo seguro del entorno. Los dos scripts no cargan `.env`, no seleccionan una base de respaldo y no imprimen la conexión. Las pruebas usan exclusivamente una base local vacía descartable.
3. Ejecutar la verificación de migración sin escritura:

   ```bash
   node --import tsx scripts/apply-inventory-counts.ts
   ```

4. Resolver cualquier discrepancia de historial o estructura fuera de este circuito. No fabricar filas en `drizzle.__drizzle_migrations`, modificar archivos históricos, eliminar protecciones o cambiar el hash fijado sólo para hacer pasar el reporte.
5. Después de autorizar la aplicación en ese entorno y pausar escritores, ejecutar:

   ```bash
   node --import tsx scripts/apply-inventory-counts.ts --apply
   ```

6. Conservar el resultado con `historyVerified`, `schemaVerified`, `contentPreserved`, huellas y cantidad de filas preservadas. Repetir el comando sin `--apply` para verificar el esquema instalado. Confirmar que desplegar el código no activa una sucursal por defecto.
7. Ejecutar el diagnóstico privado con la sucursal y el identificador de un administrador personal ya conocido:

   ```bash
   node --conditions=react-server --import tsx scripts/inventory-count-readiness.ts \
     --branch "$KYBO_COUNT_BRANCH_ID" --admin "$KYBO_COUNT_ADMIN_ID"
   ```

   La condición `react-server` mantiene la frontera `server-only` usada por la aplicación. El comando se ensaya con esa invocación real, no sólo importando la función desde Vitest. Su código de salida es 0 para un informe provisional generado, 2 para un bloqueo estructural y 1 ante error o acceso rechazado. Un resultado 0 no autoriza por sí solo activar la función.

La compatibilidad debe corresponder a la versión real del destino. Se ensayaron los CLI completos en PostgreSQL nativo **16.2 y 18.7**, siempre con una base local vacía y datos ficticios. También se verificó la misma función de migración en PGlite con PostgreSQL **18.3**. El destino del proyecto está configurado con PostgreSQL 18; no se ejecutó ninguna consulta sobre sus tablas reales. Los candidatos 16/17/18 sólo pasan si coinciden exactamente con el manifiesto semántico. **No se realizó un ensayo nativo en PostgreSQL 17**; esa candidatura no constituye evidencia de despliegue ni de compatibilidad probada en 17.

La única normalización entre 16 y 18 omite copias válidas y exigibles de `NOT NULL` en `pg_constraint`, porque su obligación ya se verifica mediante `pg_attribute.attnotnull`. PostgreSQL 18 agrega esas filas de catálogo. Se conservan las restricciones inválidas/no exigibles y se verifica explícitamente `conenforced` donde existe. No se ignoran otras diferencias semánticas ni se prueba compatibilidad ejecutando el circuito contra producción.

## Verificación de escritores y corte

La revisión del código de esta entrega identificó estos puntos de inserción de `stockMovements`:

| Escritor del repositorio                        | Evidencia observada                                                                        | Contrato que debe conservarse                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `src/modules/inventory/ledger.ts`               | `postMovement` adquiere `lockStock` antes de insertar.                                     | Todas las entradas/salidas que lo reutilicen conservan el mismo lock de insumo hasta el commit. |
| `src/modules/inventory/consume-reservations.ts` | El consumo adquiere `lockStock` antes de insertar movimientos.                             | Reservas, consumo y ledger se coordinan en la misma transacción.                                |
| `src/modules/production/review-result.ts`       | La revisión de resultado bloquea ingredientes y salida antes de insertar las correcciones. | No introducir una asignación de secuencia anterior al lock.                                     |

`lockStock` ordena los ámbitos y toma `FOR UPDATE` sobre `items`. El conteo usa ese mismo protocolo, `READ COMMITTED` y una lectura posterior del máximo por sucursal/insumo/ubicación. El corte no se sustituye por `created_at`, un máximo global o la fecha de cobro. La secuencia debe ascender con incremento 1, `CACHE 1`, sin ciclo, reinicio ni preasignación de valores.

Antes de habilitar el piloto, repetir la revisión sobre **el commit que realmente se desplegará**, incluidos los caminos de conciliación y cualquier integración agregada después. La búsqueda de puntos de escritura ayuda a delimitarla:

```bash
rg -n 'insert\(stockMovements\)|insert into "?stock_movements|nextval\(' src scripts
```

Revisar también procesos de importación, accesos SQL, trabajos externos y permisos del entorno. La inspección del repositorio no demuestra que no existan escritores externos ni que la secuencia nunca haya sido reiniciada. El preflight lo informa como revisión manual pendiente; no emite esa garantía a partir de catálogos PostgreSQL.

## Preparar la primera referencia y el piloto

### Configuración con el dueño

Confirmar sucursal, zona horaria, días de apertura, inicio, límite de conteo y frontera de jornada. No adivinar el horario ni cambiar la fecha histórica de las ventas. Confirmar todas las ubicaciones y todos los insumos aplicables; documentar las exclusiones. Revisar las presentaciones cerradas contra su contenido real y las cantidades de recetas, alternativas, modificadores y envases contra una preparación observada.

Preparar cuentas personales y la asignación/relevo de la apertura. Mantener el análisis privado para administración. Revisar órdenes en proceso, recepciones, mermas, traslados y consumos internos pendientes. Los datos operativos se corrigen por sus circuitos autorizados, con evidencia; el preflight no realiza esas correcciones.

### Primera apertura supervisada

Habilitar `monitor` únicamente en la sucursal autorizada, con la configuración administrativa versionada. Tomar el primer conteo físico con supervisión del dueño y declarar los movimientos que todavía no se registraron. Un artículo sin físico se escribe como cero; vacío sigue pendiente. Reservados, bloqueados y vencidos continúan siendo físicos mientras no se haya registrado su salida.

Enviar debe conservar existencias, reservas, valuación y ledger. La diferencia contra el libro del primer día es una **brecha inicial**, sin atribución a “ayer” ni a una persona. Si corresponde ajustar el libro, administración lo decide en una conciliación separada, vigente y documentada por lotes. Un envío o una revisión no autoriza automáticamente esa acción.

### Varios intervalos en monitor

Revisar intervalos completos entre observaciones, con documentos concretos y limitaciones temporales. Incluir pérdidas declaradas por merma o consumo interno aunque la diferencia final sea cero. Ensayar ventas directas, preparados, cancelaciones, devolución física y movimiento tardío. No atribuir devolución de mercadería a un simple reembolso.

Contrastar recetas y equivalencias con lo observado y calibrar tolerancias por insumo con evidencia. Conservar cada versión de política, comparación, explicación y enmienda. Un recuento posterior crea otra observación y otro corte; no demuestra por sí solo que la cifra anterior era una transcripción errónea.

### Pasar a required

Habilitar `required` después de validar el piloto y los doce criterios integrados. Comprobar altas de ventas y nuevas comandas en todos los canales, con y sin Caja. El control enviado completo o una excepción administrativa motivada permite operar; no es necesario que el dueño haya revisado las diferencias. Preparación, entrega, cobro y resolución de pedidos existentes continúan según la política aprobada, incluida la jornada posterior a medianoche.

Si hay un problema operativo, administración puede volver a `monitor` o deshabilitar mediante una nueva configuración, según el problema y la autorización del dueño. Si el protocolo de corte es inseguro, usar `disabled` mientras se resuelve. Conservar esquema, observaciones, investigaciones y ledger; este circuito no incluye una migración destructiva de reversión.

## Aceptación y puesta en marcha

La [matriz de validación técnica](daily-inventory-control-validation.md#matriz-de-los-doce-criterios) reúne las pruebas de los doce criterios en una sola referencia. Distingue servicios con datos ficticios, concurrencia real de PostgreSQL, recorridos del navegador y comprobaciones que requieren observar el local. Revisar su tabla de resultados y sus limitaciones para el commit que se propone desplegar.

La puesta en marcha mantiene tres hitos distintos:

1. **Validación del software:** revisión independiente, migración ensayada, pruebas y compilación con sus resultados documentados.
2. **Instalación autorizada:** diagnóstico del entorno, migración específica y configuración de jornada, ubicaciones, responsables y equivalencias. Instalar las tablas conserva el modo deshabilitado y no corrige existencias.
3. **Piloto físico:** primer conteo supervisado, varios intervalos en `monitor` y revisión de ventas, pérdidas declaradas y diferencias. El dueño decide el paso a `required` con esa evidencia.

Un test aprobado no acredita un conteo físico ni habilita por sí solo una sucursal.

Registrar para el cierre: commit desplegado, entorno/sucursal autorizados, versión del servidor, reporte de migración, reporte de preparación, matriz de aceptación, responsables y fecha de la configuración, primera referencia supervisada, intervalos del piloto y decisión sobre `required`. No inventar resultados donde aún falta evidencia.
