# Kybo Operations · 18 de diciembre de 2026

## Cómo retomar

Compará la rama y el commit local con [main](https://github.com/FranJarma/kybo-backoffice/tree/main), las solicitudes de cambio abiertas y el despliegue activo de Vercel. El punto de partida de esta entrega es `39df068` (PR 30). Una copia local en `ec48f87` todavía no incluye los cambios de inventario y costeo.

- [Acceso del local](https://kybo-backoffice.vercel.app/login). Conservar este enlace en los celulares. El formulario de los despliegues productivos nuevos redirige los dominios no autorizados al origen configurado. Los despliegues viejos conservan su código.
- [Vista previa de acceso e inventario](https://kybo-backoffice-git-fix-kybo-login-franjarmaprojects.vercel.app/login). Rama `fix/kybo-login`, con base de pruebas. Vercel puede pedir identificación antes de mostrar el formulario de Kybo.
- En un chat nuevo del proyecto, pedí leer este archivo, AGENTS.md y el estado actual del repositorio. Antes de hacer cambios, verificá qué versión está desplegada y qué datos siguen pendientes. Actualizá esta nota al terminar cada entrega.

## Funciones disponibles

- [Control de inventario](https://kybo-backoffice.vercel.app/operations/inventory-control?tab=today). Las encargadas registran cantidades. Los administradores revisan diferencias, el stock inicial y la reposición.
- [Frecuencias y configuración](https://kybo-backoffice.vercel.app/operations/inventory-control?tab=settings). El control diario incluye apertura y cierre. El semanal vuelve a pedirse en la apertura a los siete días del último conteo completo. Excluir conserva el historial. La apertura fija los insumos y las ubicaciones del cierre.
- [Presentaciones de compra](https://kybo-backoffice.vercel.app/inventory/presentations). En el control se agrupan capacidades equivalentes. Si hay tamaños distintos, se pueden sumar con «Otra presentación». Para el helado abierto, usar el peso neto si la tara está configurada en cero.
- [Costeo y precios](https://kybo-backoffice.vercel.app/finance/costing). Permite editar la cotización, los costos locales, el flete y el margen objetivo. Las simulaciones no publican precios.
- [Ventas de Fudo](https://kybo-backoffice.vercel.app/finance/costing?view=fudo). Los informes sirven para el análisis histórico. Guardarlos no genera ventas, movimientos de caja ni cambios de stock.

## Verificaciones operativas pendientes al 18 de diciembre

1. Conciliar la [caja](https://kybo-backoffice.vercel.app/finance/cash) del 26 de noviembre con el efectivo real antes de cerrarla.
2. Registrar la primera apertura y revisar las cantidades por ubicación antes de aprobar el stock inicial. Hacer la prueba de avisos en cada teléfono desde la campana.
3. Revisar los [gastos de diciembre](https://kybo-backoffice.vercel.app/finance/expenses?month=2026-12), los datos de IIBB y las unidades previstas. Completar los importes faltantes del pedido de Bolivia y definir el margen. Revisar los vínculos de productos de Fudo antes de guardar el primer informe.

## Cambios de esta rama

La migración aditiva `0049_daily_inventory_station` añade el alcance por ubicación. Usar el preflight de `scripts/apply-daily-inventory.ts` y verificar el historial de la base de destino antes de aplicar. La configuración específica de Kybo está en `scripts/configure-kybo-count-locations.sql`. Se ejecuta una vez por base sobre el catálogo inicial, sin conteos registrados. Si hay conteos previos, usá la configuración de la aplicación. No vuelvas a ejecutar la carga inicial del catálogo.

Se cuentan en la estación la base soft americana preparada, las perlas cocidas, el preparado de té chai y el triángulo clásico. La mezcla en polvo y la tapioca cruda conservan sus ubicaciones. Se excluye la galleta en bastón. Los huevos se pueden contar por maple de 30 y por unidad en ambos lugares.
