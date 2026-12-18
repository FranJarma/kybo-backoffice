<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## UI de Kybo

- Los selectores con búsqueda (clientes, insumos y otras relaciones) deben reutilizar `src/components/ui/search-combobox.tsx` como Autocomplete. No separar un campo de búsqueda de un `<select>` ni crear ese patrón dentro de un modal.
- En la toma de pedidos, priorizar controles en línea y pocas interacciones. El usuario pidió explícitamente mantener este criterio para los cambios futuros.

## Simplicidad, rendimiento y uso eficiente de recursos

Directivas permanentes de Francisco para todas las implementaciones de Kybo (15/12/2026):

- Partir de la solicitud concreta y de los patrones del repositorio. Leer `AGENTS.md`, `DESIGN.md` y los archivos relevantes; reutilizar servicios, esquemas, permisos y componentes existentes. Evitar arquitecturas paralelas, abstracciones, configuraciones obligatorias y escenarios hipotéticos que no aporten al alcance solicitado.
- Priorizar una experiencia rápida y sencilla, especialmente en tablet. Cargar los datos necesarios de una vez, conservar formularios y resultados mientras se actualizan y evitar consultas repetidas o bloqueos de pantalla por cada interacción. Validar permisos en servidor y no enviar datos privados a roles no autorizados.
- Entregar cambios pequeños y coherentes. No modificar módulos ajenos ni crear documentación, planes, agentes o revisiones adicionales sin una necesidad concreta. Resolver decisiones rutinarias con el contexto existente; consultar al usuario solo cuando falte una decisión de negocio que cambie el resultado.
- Usar el modelo más eficiente que esté disponible y sea adecuado para la tarea cuando el entorno permita elegirlo; aumentar el esfuerzo de razonamiento o delegar únicamente si la complejidad o un riesgo concreto lo justifican. Limitar lecturas, salidas de herramientas, iteraciones y respuestas a lo necesario. No repetir verificaciones que ya tienen evidencia suficiente.
- Verificar los flujos principales, permisos y casos de datos relevantes con pruebas focalizadas, typecheck y lint según corresponda; ampliar la cobertura solo ante un riesgo concreto o requisito del repositorio. No ejecutar repetidamente la suite completa ni intentar arreglar fallas heredadas fuera de alcance. Probar la experiencia real antes de presentar una preview como terminada y comunicar brevemente las limitaciones comprobadas.
