import "server-only";
import { sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import type { Actor } from "@/lib/access";
import { AppError } from "@/lib/errors";
import { requireOperationalContext } from "@/modules/branches/context";
import {
  readCountCutoffProtocol,
  type CountCutoffProtocol,
} from "./cutoff-protocol";
import { readCountSettings } from "./settings";
import { readCountScope } from "./scope";
import type { CountScopeRow, CountSettings } from "./types";

export type CountReadinessDiagnostic = {
  code: string;
  severity: "blocker" | "warning" | "manual_review";
  message: string;
  itemId?: string;
  locationId?: string;
  productId?: string;
  recipeVersionId?: string;
  saleLineId?: string;
};
type CatalogItem = {
  itemId: string;
  code: string;
  name: string;
  class: string;
  baseUnit: string;
  active: boolean;
  stockTracked: boolean;
  purchasable: boolean;
  recipeUsable: boolean;
  unitCostKnown: boolean;
  stockValuationKnown: boolean | null;
};
type ProductCoverage = {
  productId: string;
  name: string;
  kind: string;
  mode: string | null;
  directItemId: string | null;
  recipeVersionId: string | null;
  compositionModel: string | null;
  componentOptions: number;
};
type PreparedCoverage = {
  itemId: string;
  name: string;
  recipeVersionId: string | null;
  outputUnit: string | null;
  baseUnit: string;
  componentOptions: number;
};
type HistoricalSale = {
  saleLineId: string;
  saleNumber: number;
  compositionStatus: string;
  historicalComponents: number;
  modifiers: number;
  fulfillmentPresent: boolean;
  pending: boolean;
  cancelledWithReservation: boolean;
};
export type InventoryCountReadiness = {
  branchId: string;
  generatedAt: string;
  mode: CountSettings["mode"];
  settings: CountSettings;
  /** Structural permission is NOT approval of a pilot or physical coverage. */
  structurallySafe: boolean;
  status: "blocked" | "provisional";
  protocol: CountCutoffProtocol;
  catalog: (CatalogItem & { applicable: boolean })[];
  scope: CountScopeRow[];
  locations: {
    locationId: string;
    name: string;
    active: boolean;
    configured: boolean;
  }[];
  presentations: {
    presentationId: string;
    itemId: string;
    name: string;
    factor: string;
    revision: number;
  }[];
  products: ProductCoverage[];
  preparedItems: PreparedCoverage[];
  sales: {
    totalLines: number;
    linesWithHistoricalComponents: number;
    linesWithModifiers: number;
    pendingLines: number;
  };
  roles: {
    personalAdministrators: number;
    personalBranchManagers: number;
    sharedAccountsExcluded: number;
    unavailablePersonalAccounts: number;
  };
  coverage: {
    activeItems: number;
    applicableItems: number;
    requiredScopes: number;
    baselineScopes: number;
    missingBaselineScopes: number;
    pendingProductionOrders: number;
    openDrafts: number;
  };
  diagnostics: CountReadinessDiagnostic[];
};

async function rows<T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await tx.execute(query)).rows as T[];
}
const pair = (row: { itemId: string; locationId: string }) =>
  `${row.itemId}/${row.locationId}`;
const scopeMessages: Record<string, string> = {
  archived_item_with_stock:
    "El insumo archivado conserva saldo físico y sigue incluido. Revisá su situación por el circuito de inventario.",
  archived_location_with_stock:
    "La ubicación archivada conserva saldo físico y sigue incluida.",
  unconfigured_location_with_stock:
    "Hay saldo en una ubicación fuera de la selección administrativa; el control la incluye para conservar cobertura.",
  excluded_item_with_stock:
    "Una exclusión conserva saldo físico. Resolvé el saldo antes de excluirla.",
  stock_not_tracked:
    "Se puede declarar el físico, pero este insumo no tiene comparación automática. Revisá su seguimiento y referencia inicial.",
};

/** Administrative report only. No executeCommand, session creation, token
 * acquisition or review builder: reading a review can publish evidence.
 * Shared authorization is evaluated inside this read-only snapshot, never
 * trusted from actor.role. Capture APIs must not forward this private DTO. */
export async function getInventoryCountReadiness(
  db: AppDb,
  actor: Actor,
): Promise<InventoryCountReadiness> {
  return db.transaction(
    async (tx) => {
      const ctx = await requireOperationalContext(
        tx,
        actor,
        actor.branchId ?? "",
        { lockBranch: false },
      );
      if (ctx.role !== "admin" || ctx.accountKind !== "personal")
        throw new AppError(
          "FORBIDDEN",
          "El diagnóstico requiere una cuenta personal de administrador.",
          403,
        );
      await tx.execute(sql`set local statement_timeout='60s'`);
      const settings = await readCountSettings(tx, ctx);
      const protocol = await readCountCutoffProtocol(tx);
      const { rows: scope } = await readCountScope(tx, settings);
      const required = scope.filter((row) => row.required);
      const requiredItems = new Set(required.map((row) => row.itemId));
      const diagnostics: CountReadinessDiagnostic[] = [];
      const add = (
        code: string,
        severity: CountReadinessDiagnostic["severity"],
        message: string,
        reference: Omit<
          CountReadinessDiagnostic,
          "code" | "severity" | "message"
        > = {},
      ) => diagnostics.push({ code, severity, message, ...reference });
      if (!protocol.safe)
        add(
          "cutoff_protocol_unsafe",
          "blocker",
          "La secuencia del ledger no permite un corte confiable. Revisá incremento, caché, ciclo, valor inicial y asignación directa antes de habilitar el control.",
        );
      if (settings.revision === 0)
        add(
          "settings_missing",
          "warning",
          "Falta confirmar la jornada, zona horaria y alcance con administración. La instalación permanece deshabilitada.",
        );
      if (!settings.locationIds.length)
        add(
          "locations_missing",
          "warning",
          "Seleccioná todas las ubicaciones físicas de control. Los insumos activos sin saldo también deben contarse.",
        );

      // Scope already uses complete keyset catalogue pages. These additional
      // metadata reads intentionally have no row cap, including zero-stock items.
      const catalogRows = await rows<CatalogItem>(
        tx,
        sql`
      select i.id as "itemId",i.code,i.name,i.class,i.base_unit as "baseUnit",i.archived_at is null as active,
        i.stock_tracked as "stockTracked",i.purchasable,i.recipe_usable as "recipeUsable",i.unit_cost is not null as "unitCostKnown",
        case when v.quantity>0
          or exists(select 1 from location_stock_balances b where b.item_id=i.id and b.branch_id=${ctx.branchId} and b.quantity>0)
          or exists(select 1 from lot_location_balances b join inventory_lots l on l.id=b.lot_id where l.item_id=i.id and b.branch_id=${ctx.branchId} and b.quantity>0)
          then coalesce(v.quantity>0 and v.value is not null,false) else null end as "stockValuationKnown"
      from items i left join inventory_valuations v on v.item_id=i.id and v.branch_id=${ctx.branchId}
      where i.archived_at is null or exists(select 1 from location_stock_balances b where b.item_id=i.id and b.branch_id=${ctx.branchId} and (b.quantity>0 or b.reserved>0))
        or exists(select 1 from lot_location_balances b join inventory_lots l on l.id=b.lot_id where l.item_id=i.id and b.branch_id=${ctx.branchId} and (b.quantity>0 or b.reserved>0))
      order by i.name,i.id
    `,
      );
      const catalog = catalogRows.map((item) => ({
        ...item,
        applicable:
          requiredItems.has(item.itemId) ||
          (item.active &&
            !settings.exclusions.some(
              (e) => e.itemId === item.itemId && e.locationId === null,
            ) &&
            (!settings.locationIds.length ||
              settings.locationIds.some(
                (id) =>
                  !settings.exclusions.some(
                    (e) => e.itemId === item.itemId && e.locationId === id,
                  ),
              ))),
      }));
      const locations = (
        await rows<{ locationId: string; name: string; active: boolean }>(
          tx,
          sql`
      select id as "locationId",name,archived_at is null as active from locations where branch_id=${ctx.branchId} order by name,id
    `,
        )
      ).map((location) => ({
        ...location,
        configured: settings.locationIds.includes(location.locationId),
      }));
      for (const id of settings.locationIds)
        if (
          !locations.some(
            (location) => location.locationId === id && location.active,
          )
        )
          add(
            "configured_location_unavailable",
            "warning",
            "Una ubicación configurada fue archivada o ya no está disponible. Revisá el alcance antes del conteo.",
            { locationId: id },
          );
      const presentations = await rows<
        InventoryCountReadiness["presentations"][number]
      >(
        tx,
        sql`
      select p.id as "presentationId",p.item_id as "itemId",p.name,p.base_quantity::text as factor,p.revision
      from purchase_presentations p join items i on i.id=p.item_id where p.archived_at is null and i.archived_at is null order by p.item_id,p.id
    `,
      );
      for (const item of catalog.filter((item) => item.applicable)) {
        if (!item.unitCostKnown)
          add(
            "item_cost_missing",
            "warning",
            "Falta costo de referencia; el valor desconocido se conserva como desconocido, sin convertirlo en cero.",
            { itemId: item.itemId },
          );
        if (item.stockValuationKnown === false)
          add(
            "stock_valuation_missing",
            "warning",
            "El stock existente tiene valoración desconocida. Un costo de catálogo no reemplaza el costo histórico de una observación.",
            { itemId: item.itemId },
          );
        if (
          !item.stockTracked &&
          !scope.some((row) => row.itemId === item.itemId)
        )
          add("stock_not_tracked", "warning", scopeMessages.stock_not_tracked, {
            itemId: item.itemId,
          });
        if (item.class === "unclassified")
          add(
            "item_unclassified",
            "warning",
            "Clasificá el insumo para revisar su uso y el circuito de consumo correspondiente.",
            { itemId: item.itemId },
          );
      }
      for (const row of scope)
        for (const code of row.configurationIssues)
          if (scopeMessages[code])
            add(code, "warning", scopeMessages[code], {
              itemId: row.itemId,
              locationId: row.locationId,
            });

      const products = await rows<ProductCoverage>(
        tx,
        sql`
      with offered as (
        select p.id from branch_products b join products p on p.id=b.product_id
        where b.branch_id=${ctx.branchId} and b.enabled and p.archived_at is null
      ), current_combos as (
        select distinct on(v.product_id) v.id from combo_versions v join offered o on o.id=v.product_id order by v.product_id,v.revision desc
      ), relevant as (
        select id from offered union select o.product_id from current_combos v join combo_groups g on g.version_id=v.id join combo_options o on o.group_id=g.id
      )
      select p.id as "productId",p.name,p.kind,v.mode,v.item_id as "directItemId",v.recipe_version_id as "recipeVersionId",r.composition_model as "compositionModel",
        (select count(*)::int from recipe_lines l join recipe_options o on o.line_id=l.id where l.version_id=r.id) as "componentOptions"
      from relevant x join products p on p.id=x.id left join product_fulfillments f on f.product_id=p.id
      left join product_fulfillment_versions v on v.id=f.version_id left join recipe_versions r on r.id=v.recipe_version_id order by p.name,p.id
    `,
      );
      const preparedItems = await rows<PreparedCoverage>(
        tx,
        sql`
      select i.id as "itemId",i.name,v.id as "recipeVersionId",v.output_unit as "outputUnit",i.base_unit as "baseUnit",
        (select count(*)::int from recipe_lines l join recipe_options o on o.line_id=l.id where l.version_id=v.id) as "componentOptions"
      from items i left join recipes r on r.output_item_id=i.id and r.kind='preparation'
      left join lateral (select * from recipe_versions v where v.recipe_id=r.id order by v.version desc limit 1) v on true
      where i.archived_at is null and (r.id is not null or (not i.purchasable and i.recipe_usable and i.class in ('food','beverage'))) order by i.name,i.id
    `,
      );
      const applicablePrepared = preparedItems.filter((item) =>
        catalog.some(
          (entry) => entry.itemId === item.itemId && entry.applicable,
        ),
      );
      const versionIds = [
        ...new Set(
          [
            ...products.map((p) => p.recipeVersionId),
            ...applicablePrepared.map((p) => p.recipeVersionId),
          ].filter((id): id is string => id !== null),
        ),
      ];
      type Component = {
        recipeVersionId: string;
        itemId: string;
        baseUnit: string;
        currentBaseUnit: string;
        stockTracked: boolean;
      };
      const components = versionIds.length
        ? await rows<Component>(
            tx,
            sql`
      with composition as (
        select l.version_id as version_id,o.item_id,o.base_unit from recipe_lines l join recipe_options o on o.line_id=l.id
        union all
        select r.recipe_version_id,c.item_id,c.base_unit from recipe_modifier_options r join modifier_options o on o.id=r.option_id
        join modifier_option_components c on c.option_id=o.id where r.enabled and r.mode='inherit' and o.kind='composition'
        union all
        select r.recipe_version_id,c.item_id,c.base_unit from recipe_modifier_options r join modifier_options o on o.id=r.option_id
        join recipe_modifier_option_components c on c.recipe_modifier_option_id=r.id where r.enabled and r.mode='override' and o.kind='composition'
      ) select c.version_id as "recipeVersionId",c.item_id as "itemId",c.base_unit as "baseUnit",i.base_unit as "currentBaseUnit",i.stock_tracked as "stockTracked"
      from composition c join items i on i.id=c.item_id where c.version_id in (${sql.join(
        versionIds.map((id) => sql`${id}`),
        sql`,`,
      )}) order by c.version_id,c.item_id
    `,
          )
        : [];
      for (const product of products.filter((p) => p.kind !== "combo")) {
        if (
          !product.mode ||
          (product.mode === "recipe" && !product.componentOptions)
        )
          add(
            "product_composition_missing",
            "warning",
            `Revisá la composición y el cumplimiento de «${product.name}», incluidas las opciones del combo.`,
            { productId: product.productId },
          );
        if (product.mode === "recipe" && product.compositionModel === "legacy")
          add(
            "legacy_recipe_composition",
            "warning",
            `La receta de «${product.name}» conserva un modelo histórico; verificá su uso antes del piloto.`,
            { productId: product.productId },
          );
      }
      for (const prepared of applicablePrepared) {
        if (!prepared.recipeVersionId || !prepared.componentOptions)
          add(
            "prepared_recipe_missing",
            "warning",
            `Verificá si «${prepared.name}» se produce y registrá su receta/rendimiento; no hay una preparación completa documentada.`,
            { itemId: prepared.itemId },
          );
        else if (prepared.baseUnit !== prepared.outputUnit)
          add(
            "prepared_unit_mismatch",
            "warning",
            "La unidad de salida de la preparación difiere de la unidad base del insumo. No se puede inventar una equivalencia física.",
            {
              itemId: prepared.itemId,
              recipeVersionId: prepared.recipeVersionId,
            },
          );
      }
      for (const component of components) {
        if (component.baseUnit !== component.currentBaseUnit)
          add(
            "component_unit_changed",
            "warning",
            "La unidad histórica del componente difiere de la actual. Revisá la conversión documentada; no recalcules la historia con la receta vigente.",
            {
              itemId: component.itemId,
              recipeVersionId: component.recipeVersionId,
            },
          );
        if (!component.stockTracked)
          add(
            "untracked_composition_component",
            "warning",
            "Un componente de receta o modificador no tiene seguimiento de stock y limita la explicación automática.",
            {
              itemId: component.itemId,
              recipeVersionId: component.recipeVersionId,
            },
          );
      }
      if (versionIds.length) {
        const missingModifiers = await rows<{ recipeVersionId: string }>(
          tx,
          sql`
        select r.recipe_version_id as "recipeVersionId" from recipe_modifier_options r join modifier_options o on o.id=r.option_id
        where r.enabled and o.kind='composition' and r.recipe_version_id in (${sql.join(
          versionIds.map((id) => sql`${id}`),
          sql`,`,
        )})
          and ((r.mode='inherit' and not exists(select 1 from modifier_option_components c where c.option_id=o.id))
            or (r.mode='override' and not exists(select 1 from recipe_modifier_option_components c where c.recipe_modifier_option_id=r.id)))
      `,
        );
        for (const modifier of missingModifiers)
          add(
            "modifier_composition_missing",
            "warning",
            "Un modificador de composición habilitado no conserva componentes para su modo de uso. Revisá las variantes y sus cantidades.",
            modifier,
          );
      }
      const consumedItems = new Set([
        ...components.map((c) => c.itemId),
        ...products.flatMap((p) => (p.directItemId ? [p.directItemId] : [])),
      ]);
      for (const itemId of consumedItems)
        if (!catalog.some((item) => item.itemId === itemId && item.applicable))
          add(
            "composition_item_out_of_scope",
            "warning",
            "Un insumo consumido por una venta o preparación vigente quedó fuera del alcance. Revisá su exclusión o archivado; el diagnóstico no modifica esa decisión.",
            { itemId },
          );
      for (const item of catalog.filter(
        (i) =>
          i.applicable &&
          i.class === "packaging" &&
          !consumedItems.has(i.itemId),
      ))
        add(
          "packaging_consumption_missing",
          "warning",
          `«${item.name}» no figura en las composiciones vigentes ofrecidas en la sucursal. Confirmá qué ventas lo consumen o qué salida interna lo documenta.`,
          { itemId: item.itemId },
        );

      // This audit uses persisted sale components and modifiers. It deliberately
      // does not fill gaps from a product's current recipe or calculate variance.
      const historical = await rows<HistoricalSale>(
        tx,
        sql`
      select l.id as "saleLineId",s.number as "saleNumber",l.composition_status as "compositionStatus",
        (select count(*)::int from sale_line_components c where c.sale_line_id=l.id) as "historicalComponents",
        (select count(*)::int from sale_line_modifiers m where m.sale_line_id=l.id) as modifiers,
        f.sale_line_id is not null as "fulfillmentPresent",coalesce(f.delivered+f.cancelled<f.ordered,false) as pending,
        s.status='cancelled' and exists(select 1 from reservation_allocations a where a.reservation_id=f.reservation_id and a.allocated>a.consumed+a.released) as "cancelledWithReservation"
      from sale_lines l join sale_orders o on o.id=l.order_id and o.branch_id=l.branch_id join sales s on s.id=o.sale_id and s.branch_id=l.branch_id
      left join sale_line_fulfillments f on f.sale_line_id=l.id and f.branch_id=l.branch_id
      where l.branch_id=${ctx.branchId} and l.line_kind<>'combo' order by s.number,l.id
    `,
      );
      for (const line of historical) {
        const ref = { saleLineId: line.saleLineId };
        if (
          !line.historicalComponents ||
          line.compositionStatus === "legacy_unknown"
        )
          add(
            "historical_composition_missing",
            "warning",
            `La venta ${line.saleNumber} no tiene una composición histórica completa. Una receta actual no demuestra lo consumido entonces.`,
            ref,
          );
        if (!line.fulfillmentPresent)
          add(
            "sale_fulfillment_missing",
            "warning",
            `Falta el seguimiento físico de una línea de la venta ${line.saleNumber}. Revisá su preparación o entrega.`,
            ref,
          );
        if (line.pending)
          add(
            "sale_fulfillment_pending",
            "warning",
            `La venta ${line.saleNumber} conserva preparación/entrega pendiente. Revisá qué permanece físicamente antes del conteo.`,
            ref,
          );
        if (line.cancelledWithReservation)
          add(
            "sale_cancellation_unresolved",
            "warning",
            `La venta cancelada ${line.saleNumber} conserva reservas. Una cancelación o devolución de dinero no demuestra una devolución física.`,
            ref,
          );
      }
      const [operational] = await rows<{
        pendingProductionOrders: number;
        openDrafts: number;
        pendingDeclarations: number;
        activeReservations: number;
      }>(
        tx,
        sql`
      select (select count(*)::int from production_orders where branch_id=${ctx.branchId} and state in ('planned','confirmed')) as "pendingProductionOrders",
        (select count(*)::int from inventory_count_sessions where branch_id=${ctx.branchId} and status='draft') as "openDrafts",
        (select count(*)::int from inventory_count_sessions where branch_id=${ctx.branchId} and status='submitted' and pending_movements) as "pendingDeclarations",
        (select count(*)::int from reservation_allocations where branch_id=${ctx.branchId} and allocated>consumed+released) as "activeReservations"
    `,
      );
      if (operational.pendingProductionOrders)
        add(
          "production_pending",
          "warning",
          `Hay ${operational.pendingProductionOrders} órdenes de producción pendientes. Identificá materias primas y preparados en proceso antes de comparar.`,
        );
      if (operational.activeReservations)
        add(
          "reservations_pending",
          "warning",
          `Hay ${operational.activeReservations} asignaciones de reserva pendientes. Las reservas, bloqueos y vencimientos siguen siendo físicos hasta registrar su salida.`,
        );
      if (operational.pendingDeclarations)
        add(
          "declared_movements_pending",
          "warning",
          `Hay ${operational.pendingDeclarations} controles enviados que declararon movimientos sin registrar. Revisá la evidencia temporal; este diagnóstico no resuelve esas declaraciones.`,
        );
      const baselines = new Set(
        (
          await rows<{ itemId: string; locationId: string }>(
            tx,
            sql`
      select distinct o.item_id as "itemId",o.location_id as "locationId" from inventory_count_observations o
      join inventory_count_sessions s on s.id=o.session_id and s.branch_id=o.branch_id
      where o.branch_id=${ctx.branchId} and o.kind='measurement' and s.status='submitted'
    `,
          )
        ).map(pair),
      );
      const baselineScopes = required.filter((row) =>
        baselines.has(pair(row)),
      ).length;
      if (baselineScopes < required.length || !required.length)
        add(
          "initial_baseline_pending",
          "warning",
          "Tomá el primer conteo supervisado para los ámbitos sin referencia. Conservá la brecha inicial y decidí su conciliación en una acción separada.",
        );
      const [roles] = await rows<InventoryCountReadiness["roles"]>(
        tx,
        sql`
      with eligible as (
        select u.role,m.role as membership,st.user_id is not null as shared,
          not u.disabled and not (i.user_id is not null and i.activated_at is null)
            and not coalesce(p.required and p.expires_at<=now(),false) as available
        from operational_users u left join branch_memberships m on m.user_id=u.user_id and m.branch_id=${ctx.branchId} and m.revoked_at is null
        left join workplace_store_accounts st on st.user_id=u.user_id left join user_invitations i on i.user_id=u.user_id
        left join user_password_policies p on p.user_id=u.user_id where u.role='admin' or m.user_id is not null or st.branch_id=${ctx.branchId}
      ) select count(*) filter(where available and not shared and role='admin')::int as "personalAdministrators",
        count(*) filter(where available and not shared and role<>'admin' and membership='manager')::int as "personalBranchManagers",
        count(*) filter(where shared)::int as "sharedAccountsExcluded",
        count(*) filter(where not shared and not available)::int as "unavailablePersonalAccounts" from eligible
    `,
      );
      if (!roles.personalBranchManagers)
        add(
          "personal_manager_missing",
          "warning",
          "No hay una cuenta personal de encargada habilitada en esta sucursal. Administración puede contar; prepará la cuenta personal antes de delegarlo.",
        );
      add(
        "physical_recipe_review",
        "manual_review",
        "Compará físicamente porciones, rendimientos, alternativas, modificadores y envases de cada venta. La presencia de una receta o componente no certifica cantidades ni cobertura real.",
      );
      add(
        "presentations_review",
        "manual_review",
        "Verificá el contenido y la revisión de cada presentación cerrada. Sin equivalencia explícita contá en unidad base; no conviertas masa a volumen por suposición.",
      );
      add(
        "prepared_flow_review",
        "manual_review",
        "Ensayá la producción y venta de preparados: la materia prima sale al producir y la venta consume el preparado. Revisá también limpieza, mermas, consumos internos, traslados y devoluciones físicas.",
      );
      add(
        "external_writers_review",
        "manual_review",
        "La metadata de la secuencia no demuestra la disciplina de todos los escritores. Verificá el código desplegado, integraciones, accesos SQL y ausencia de preasignación/reinicio; todos deben bloquear el insumo antes de insertar el movimiento.",
      );
      add(
        "late_movements_review",
        "manual_review",
        "Revisá compras y demás movimientos físicos aún sin registrar. La fecha de registro y una fecha de recepción sin hora no prueban el momento físico; las limitaciones requieren evidencia administrativa.",
      );
      return {
        branchId: ctx.branchId,
        generatedAt: new Date().toISOString(),
        mode: settings.mode,
        settings,
        structurallySafe: protocol.safe,
        status: protocol.safe ? "provisional" : "blocked",
        protocol,
        catalog,
        scope,
        locations,
        presentations,
        products,
        preparedItems: applicablePrepared,
        sales: {
          totalLines: historical.length,
          linesWithHistoricalComponents: historical.filter(
            (l) =>
              l.historicalComponents > 0 &&
              l.compositionStatus !== "legacy_unknown",
          ).length,
          linesWithModifiers: historical.filter((l) => l.modifiers > 0).length,
          pendingLines: historical.filter((l) => l.pending).length,
        },
        roles,
        coverage: {
          activeItems: catalog.filter((i) => i.active).length,
          applicableItems: catalog.filter((i) => i.applicable).length,
          requiredScopes: required.length,
          baselineScopes,
          missingBaselineScopes: required.length - baselineScopes,
          pendingProductionOrders: operational.pendingProductionOrders,
          openDrafts: operational.openDrafts,
        },
        diagnostics,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
