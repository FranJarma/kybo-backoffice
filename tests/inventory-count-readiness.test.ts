import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { createDataModelTestContext } from "./helpers/data-model-database";
import { user, operationalUsers } from "@/db/auth-schema";
import { branches, branchMemberships, locations } from "@/db/branch-schema";
import { items } from "@/db/item-schema";
import { locationStockBalances } from "@/db/stock-schema";
import type { Actor } from "@/lib/access";
import { getInventoryCountReadiness } from "@/modules/inventory-counts/readiness";
import { saveCountSettings } from "@/modules/inventory-counts/settings";
import { requireOperationalContext } from "@/modules/branches/context";

vi.mock("server-only", () => ({}));
let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
const admin: Actor = {
  id: "readiness-admin",
  role: "admin",
  accountKind: "personal",
};

beforeAll(async () => {
  ctx = await createDataModelTestContext({
    attendanceAccess: true,
    passwordPolicy: true,
  });
  await account(admin.id, "admin");
}, 60000);
afterAll(async () => {
  await ctx?.close();
});

async function account(id: string, role: "admin" | "manager" | "staff") {
  await ctx.db.insert(user).values({ id, name: id, email: `${id}@test.local` });
  await ctx.db.insert(operationalUsers).values({ userId: id, role });
}
async function setup() {
  const branchId = uid(),
    locationId = uid();
  await ctx.db.insert(branches).values({
    id: branchId,
    code: `R-${branchId.toUpperCase()}`,
    name: "Preflight",
    timeZone: "UTC",
  });
  await ctx.db
    .insert(locations)
    .values({ id: locationId, branchId, code: "MAIN", name: "Depósito" });
  return { branchId, locationId, actor: { ...admin, branchId } };
}
const policy = (
  locationId: string,
  mode: "disabled" | "monitor" | "required" = "monitor",
  expectedSettingsRevision = 0,
) => ({
  requestId: uid(),
  expectedSettingsRevision,
  mode,
  timeZone: "UTC",
  effectiveFrom: "2026-12-01",
  effectiveThrough: null,
  openingWeekdays: [1, 2, 3, 4, 5, 6, 7],
  openingTime: "09:00",
  deadlineTime: "09:30",
  dayBoundary: "04:00",
  policyVersion: 1,
  locationIds: [locationId],
  exclusions: [],
  itemTolerances: [],
  reason: "Ensayo ficticio de preparación",
});
async function contents() {
  const names = [
    "items",
    "location_stock_balances",
    "lot_location_balances",
    "inventory_valuations",
    "inventory_lots",
    "stock_movements",
    "reservation_allocations",
    "stock_operations",
    "inventory_count_branch_settings",
    "inventory_count_sessions",
    "inventory_count_observations",
    "inventory_count_comparisons",
    "inventory_count_review_events",
  ];
  const result: Record<string, unknown> = {};
  for (const name of names)
    result[name] = (
      await ctx.client.query(
        `select to_jsonb(t)::text as row from ${name} t order by to_jsonb(t)::text`,
      )
    ).rows;
  return result;
}

it("reports incomplete configuration without creating settings, baselines or comparison evidence", async () => {
  const f = await setup(),
    before = await contents();
  const report = await getInventoryCountReadiness(ctx.db, f.actor);
  expect(report.mode).toBe("disabled");
  expect(report.status).toBe("provisional");
  expect(report.structurallySafe).toBe(true);
  expect(report.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "settings_missing",
        severity: "warning",
      }),
      expect.objectContaining({
        code: "locations_missing",
        severity: "warning",
      }),
      expect.objectContaining({
        code: "physical_recipe_review",
        severity: "manual_review",
      }),
      expect.objectContaining({
        code: "external_writers_review",
        severity: "manual_review",
      }),
    ]),
  );
  expect(await contents()).toEqual(before);
});

it("inspects all catalogue pages and retains untracked, excluded and archived stock scopes", async () => {
  const f = await setup(),
    prefix = uid().slice(0, 8);
  await ctx.db.insert(items).values(
    Array.from({ length: 271 }, (_, n) => ({
      code: `R-${prefix.toUpperCase()}-${n}`,
      name: `${prefix} insumo ${n}`,
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })),
  );
  const [untracked, archived, excluded] = await ctx.db
    .insert(items)
    .values([
      {
        code: `R-${uid().toUpperCase()}`,
        name: "Sin seguimiento",
        class: "packaging",
        baseUnit: "unit",
        purchasable: true,
        recipeUsable: true,
        stockTracked: false,
      },
      {
        code: `R-${uid().toUpperCase()}`,
        name: "Archivado con físico",
        class: "food",
        baseUnit: "g",
        purchasable: true,
        recipeUsable: true,
        archivedAt: new Date(),
      },
      {
        code: `R-${uid().toUpperCase()}`,
        name: "No aplica con motivo",
        class: "other",
        baseUnit: "unit",
        purchasable: true,
        recipeUsable: false,
        unitCost: "0.000000",
      },
    ])
    .returning();
  const otherLocation = uid();
  await ctx.db.insert(locations).values({
    id: otherLocation,
    branchId: f.branchId,
    code: "OLD",
    name: "Depósito archivado",
    archivedAt: new Date(),
  });
  await ctx.db.insert(locationStockBalances).values({
    itemId: archived.id,
    branchId: f.branchId,
    locationId: otherLocation,
    quantity: "1.000001",
  });
  await saveCountSettings(ctx.db, f.actor, {
    ...policy(f.locationId),
    exclusions: [
      {
        itemId: excluded.id,
        locationId: null,
        reason: "No se utiliza en esta sucursal",
      },
    ],
  });
  const supplierId = uid(),
    presentationId = uid();
  await ctx.client.query(
    "insert into suppliers(id,name) values($1,'Proveedor ficticio')",
    [supplierId],
  );
  await ctx.client.query(
    "insert into purchase_presentations(id,name,item_id,supplier_id,base_quantity,revision) values($1,'Paquete de cien',$2,$3,100,3)",
    [presentationId, untracked.id, supplierId],
  );
  const before = await contents();
  const report = await getInventoryCountReadiness(ctx.db, f.actor);
  expect(report.catalog.filter((i) => i.name.startsWith(prefix))).toHaveLength(
    271,
  );
  expect(report.catalog.find((i) => i.itemId === excluded.id)).toMatchObject({
    applicable: false,
    unitCostKnown: true,
  });
  expect(report.scope.find((row) => row.itemId === archived.id)).toMatchObject({
    locationId: otherLocation,
    required: true,
  });
  expect(
    report.scope.find((row) => row.itemId === untracked.id)?.conversions,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        factor: "100.000000",
        revision: 3,
        presentationId,
      }),
    ]),
  );
  expect(report.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "stock_not_tracked",
        itemId: untracked.id,
        severity: "warning",
      }),
      expect.objectContaining({
        code: "archived_item_with_stock",
        itemId: archived.id,
      }),
      expect.objectContaining({
        code: "initial_baseline_pending",
        severity: "warning",
      }),
    ]),
  );
  expect(report.coverage.requiredScopes).toBeGreaterThan(271);
  expect(report.coverage.baselineScopes).toBe(0);
  expect(await contents()).toEqual(before);
});

it.each(["manager", "staff"] as const)(
  "denies a live %s even when the actor claims admin",
  async (role) => {
    const f = await setup(),
      id = uid();
    await account(id, role);
    await ctx.db
      .insert(branchMemberships)
      .values({ branchId: f.branchId, userId: id, role });
    await expect(
      getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await ctx.db
      .update(branchMemberships)
      .set({ revokedAt: new Date() })
      .where(eq(branchMemberships.userId, id));
    await expect(
      getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  },
);

it("does not treat a catalogue cost as known valuation when physical stock has no valuation row", async () => {
  const f = await setup();
  const [item] = await ctx.db
    .insert(items)
    .values({
      code: `R-${uid().toUpperCase()}`,
      name: "Costo conocido, libro sin valoración",
      class: "food",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
      unitCost: "0.000000",
    })
    .returning();
  await ctx.db.insert(locationStockBalances).values({
    itemId: item.id,
    locationId: f.locationId,
    branchId: f.branchId,
    quantity: "3.000000",
  });
  const report = await getInventoryCountReadiness(ctx.db, f.actor);
  expect(
    report.catalog.find((entry) => entry.itemId === item.id),
  ).toMatchObject({ unitCostKnown: true, stockValuationKnown: false });
  expect(report.diagnostics).toContainEqual(
    expect.objectContaining({
      code: "stock_valuation_missing",
      itemId: item.id,
    }),
  );
});

it("denies disabled and shared accounts using live identity, not submitted role", async () => {
  const f = await setup(),
    id = uid();
  await account(id, "admin");
  await ctx.db
    .update(operationalUsers)
    .set({ disabled: true })
    .where(eq(operationalUsers.userId, id));
  await expect(
    getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await ctx.db
    .update(operationalUsers)
    .set({ disabled: false })
    .where(eq(operationalUsers.userId, id));
  await ctx.client.query(
    "insert into workplace_store_accounts(user_id,branch_id,created_by,enabled) values($1,$2,$3,false)",
    [id, f.branchId, admin.id],
  );
  await expect(
    getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getInventoryCountReadiness(ctx.db, { ...f.actor, accountKind: "store" }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("enforces activation, password deadline and active branch inside the read-only authorization", async () => {
  const f = await setup(),
    id = uid();
  await account(id, "admin");
  await ctx.client.query(
    "insert into user_invitations(user_id,token_hash,generation,branch_id,expires_at,created_by) values($1,$2,$3,$4,now()+interval '1 day',$5)",
    [id, uid(), uid(), f.branchId, admin.id],
  );
  await expect(
    getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await ctx.client.query(
    "update user_invitations set activated_at=now() where user_id=$1",
    [id],
  );
  await ctx.client.query(
    "insert into user_password_policies(user_id,required,credential_version,issued_by,first_login_at,expires_at) values($1,true,'fixture',$2,now()-interval '2 days',now()-interval '1 day')",
    [id, admin.id],
  );
  await expect(
    getInventoryCountReadiness(ctx.db, { ...f.actor, id }),
  ).rejects.toMatchObject({ status: 403 });
  await ctx.db
    .update(branches)
    .set({ archivedAt: new Date() })
    .where(eq(branches.id, f.branchId));
  await expect(
    getInventoryCountReadiness(ctx.db, f.actor),
  ).rejects.toMatchObject({ code: "BRANCH_UNAVAILABLE" });
});

it("uses the shared guard in a read-only snapshot while ordinary calls keep branch locking", async () => {
  const f = await setup();
  const current = await ctx.db.transaction(
    async (tx) => {
      const access = await requireOperationalContext(tx, f.actor, f.branchId, {
        lockBranch: false,
      });
      const state = await tx.execute(
        sql`select current_setting('transaction_read_only') as read_only`,
      );
      return { access, readOnly: state.rows[0].read_only };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  expect(current.readOnly).toBe("on");
  expect(current.access).toMatchObject({
    role: "admin",
    accountKind: "personal",
    branchId: f.branchId,
  });
  await expect(
    ctx.db.transaction(
      (tx) => requireOperationalContext(tx, f.actor, f.branchId),
      { accessMode: "read only" },
    ),
  ).rejects.toMatchObject({ cause: { code: "25006" } });
});

it("reports unsafe cutoff structure and refuses both enabled modes without writing policy", async () => {
  const f = await setup();
  await ctx.client.exec("alter sequence stock_movements_sequence_seq cache 2");
  try {
    const before = await contents();
    const report = await getInventoryCountReadiness(ctx.db, f.actor);
    expect(report.status).toBe("blocked");
    expect(report.structurallySafe).toBe(false);
    expect(report.protocol.issues).toContain("sequence_cache");
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "cutoff_protocol_unsafe",
        severity: "blocker",
      }),
    );
    for (const mode of ["monitor", "required"] as const)
      await expect(
        saveCountSettings(ctx.db, f.actor, policy(f.locationId, mode)),
      ).rejects.toMatchObject({ code: "COUNT_CUTOFF_UNSAFE" });
    expect(await contents()).toEqual(before);
    await expect(
      saveCountSettings(ctx.db, f.actor, policy(f.locationId, "disabled")),
    ).resolves.toMatchObject({ result: { mode: "disabled" } });
  } finally {
    await ctx.client.exec(
      "alter sequence stock_movements_sequence_seq cache 1",
    );
  }
});

it("keeps current recipe presence separate from historical and physical coverage", async () => {
  const f = await setup(),
    productId = uid(),
    recipeId = uid(),
    versionId = uid(),
    lineId = uid(),
    ingredientId = uid(),
    packagingId = uid();
  await ctx.db.insert(items).values([
    {
      id: ingredientId,
      code: `R-${uid().toUpperCase()}`,
      name: "Insumo preparado",
      class: "food",
      baseUnit: "g",
      purchasable: false,
      recipeUsable: true,
    },
    {
      id: packagingId,
      code: `R-${uid().toUpperCase()}`,
      name: "Vaso sin composición",
      class: "packaging",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    },
  ]);
  await ctx.client.query(
    "insert into products(id,name) values($1,'Bebida ficticia')",
    [productId],
  );
  await ctx.client.query(
    "insert into branch_products(branch_id,product_id,enabled) values($1,$2,true)",
    [f.branchId, productId],
  );
  await ctx.client.query(
    "insert into recipes(id,kind,product_id) values($1,'product',$2)",
    [recipeId, productId],
  );
  await ctx.client.query(
    "insert into recipe_versions(id,recipe_id,version,composition_model,output_name,output_unit,yield_quantity,actor_id) values($1,$2,1,'v2','Bebida','unit',1,$3)",
    [versionId, recipeId, admin.id],
  );
  await ctx.client.query(
    "insert into recipe_lines(id,version_id,position) values($1,$2,0)",
    [lineId, versionId],
  );
  await ctx.client.query(
    "insert into recipe_options(line_id,position,item_id,item_name,base_unit,quantity) values($1,0,$2,'Insumo preparado','g',10)",
    [lineId, ingredientId],
  );
  const fulfillmentVersionId = uid();
  await ctx.client.query(
    "insert into product_fulfillment_versions(id,product_id,version,mode,recipe_version_id) values($1,$2,1,'recipe',$3)",
    [fulfillmentVersionId, productId, versionId],
  );
  await ctx.client.query(
    "insert into product_fulfillments(product_id,version_id) values($1,$2)",
    [productId, fulfillmentVersionId],
  );
  const saleId = uid(),
    orderId = uid(),
    saleLineId = uid();
  await ctx.client.query(
    "insert into sales(id,branch_id,origin,channel,fulfillment,status,total_amount,business_date,actor_id) values($1,$2,'counter','counter','takeaway','open',1,'2026-12-14',$3)",
    [saleId, f.branchId, admin.id],
  );
  await ctx.client.query(
    "insert into sale_orders(id,branch_id,sale_id,sequence,total_amount,actor_id) values($1,$2,$3,1,1,$4)",
    [orderId, f.branchId, saleId, admin.id],
  );
  await ctx.client.query(
    "insert into sale_lines(id,branch_id,order_id,position,product_id,name,quantity,unit_price,line_total,composition_status,fulfillment_version_id,recipe_version_id) values($1,$2,$3,0,$4,'Bebida ficticia',1,1,1,'legacy_unknown',$5,$6)",
    [
      saleLineId,
      f.branchId,
      orderId,
      productId,
      fulfillmentVersionId,
      versionId,
    ],
  );
  await saveCountSettings(ctx.db, f.actor, policy(f.locationId));
  const report = await getInventoryCountReadiness(ctx.db, f.actor);
  expect(report.sales.totalLines).toBe(1);
  expect(report.sales.linesWithHistoricalComponents).toBe(0);
  expect(report.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "historical_composition_missing",
        saleLineId,
        severity: "warning",
      }),
      expect.objectContaining({
        code: "sale_fulfillment_missing",
        saleLineId,
        severity: "warning",
      }),
      expect.objectContaining({
        code: "packaging_consumption_missing",
        itemId: packagingId,
      }),
      expect.objectContaining({
        code: "prepared_recipe_missing",
        itemId: ingredientId,
      }),
      expect.objectContaining({
        code: "physical_recipe_review",
        severity: "manual_review",
      }),
    ]),
  );
  expect(report.status).toBe("provisional");
});

it("flags consumption outside the configured scope without removing the administrative exclusion", async () => {
  const f = await setup(),
    productId = uid(),
    fulfillmentVersionId = uid();
  const [item] = await ctx.db
    .insert(items)
    .values({
      code: `R-${uid().toUpperCase()}`,
      name: "Bebida excluida que se vende",
      class: "beverage",
      baseUnit: "unit",
      purchasable: true,
      recipeUsable: true,
    })
    .returning();
  await ctx.client.query(
    "insert into products(id,name) values($1,'Venta directa')",
    [productId],
  );
  await ctx.client.query(
    "insert into branch_products(branch_id,product_id,enabled) values($1,$2,true)",
    [f.branchId, productId],
  );
  await ctx.client.query(
    "insert into product_fulfillment_versions(id,product_id,version,mode,item_id,quantity) values($1,$2,1,'direct',$3,1)",
    [fulfillmentVersionId, productId, item.id],
  );
  await ctx.client.query(
    "insert into product_fulfillments(product_id,version_id) values($1,$2)",
    [productId, fulfillmentVersionId],
  );
  await saveCountSettings(ctx.db, f.actor, {
    ...policy(f.locationId),
    exclusions: [
      {
        itemId: item.id,
        locationId: null,
        reason: "Exclusión que requiere revisar la cobertura de ventas",
      },
    ],
  });
  const report = await getInventoryCountReadiness(ctx.db, f.actor);
  expect(
    report.diagnostics.find(
      (diagnostic) =>
        diagnostic.code === "composition_item_out_of_scope" &&
        diagnostic.itemId === item.id,
    ),
  ).toMatchObject({ severity: "warning" });
  expect(report.scope.find((entry) => entry.itemId === item.id)).toMatchObject({
    required: false,
  });
  expect(report.structurallySafe).toBe(true);
});

it("reports pending physical fulfillment and production without turning a cancellation into a stock return", async () => {
  const branchId = ctx.mapping.initialBranch.id,
    locationId = ctx.mapping.initialLocation.id;
  const productId = uid(),
    versionId = uid(),
    saleId = uid(),
    orderId = uid(),
    saleLineId = uid(),
    operationId = uid(),
    documentId = uid(),
    reservationId = uid();
  await ctx.client.query(
    "insert into products(id,name) values($1,'Directo pendiente')",
    [productId],
  );
  await ctx.client.query(
    "insert into branch_products(branch_id,product_id,enabled) values($1,$2,true)",
    [branchId, productId],
  );
  await ctx.client.query(
    "insert into product_fulfillment_versions(id,product_id,version,mode,item_id,quantity) values($1,$2,1,'direct',$3,1)",
    [versionId, productId, ctx.itemId],
  );
  await ctx.client.query(
    "insert into product_fulfillments(product_id,version_id) values($1,$2)",
    [productId, versionId],
  );
  await ctx.client.query(
    "insert into sales(id,branch_id,origin,channel,fulfillment,status,total_amount,business_date,actor_id) values($1,$2,'counter','counter','takeaway','cancelled',1,'2026-12-14',$3)",
    [saleId, branchId, admin.id],
  );
  await ctx.client.query(
    "insert into sale_orders(id,branch_id,sale_id,sequence,total_amount,actor_id) values($1,$2,$3,1,1,$4)",
    [orderId, branchId, saleId, admin.id],
  );
  await ctx.client.query(
    "insert into sale_lines(id,branch_id,order_id,position,product_id,name,quantity,unit_price,line_total,composition_status,fulfillment_version_id) values($1,$2,$3,0,$4,'Directo pendiente',1,1,1,'resolved',$5)",
    [saleLineId, branchId, orderId, productId, versionId],
  );
  await ctx.client.query(
    "insert into sale_line_components(sale_line_id,item_id,name,base_unit,quantity) values($1,$2,'Artículo histórico','unit',1)",
    [saleLineId, ctx.itemId],
  );
  await ctx.client.query(
    "insert into stock_operations(id,request_id,branch_id,actor_id,action,fingerprint) values($1,$2,$3,$4,'readiness-fixture','fixture')",
    [operationId, uid(), branchId, admin.id],
  );
  await ctx.client.query(
    "insert into stock_documents(id,branch_id,kind,sale_line_id) values($1,$2,'sale',$3)",
    [documentId, branchId, saleLineId],
  );
  await ctx.client.query(
    "insert into stock_reservations(id,branch_id,document_id,operation_id) values($1,$2,$3,$4)",
    [reservationId, branchId, documentId, operationId],
  );
  await ctx.client.query(
    "insert into reservation_allocations(reservation_id,branch_id,item_id,lot_id,location_id,allocated) values($1,$2,$3,$4,$5,1)",
    [reservationId, branchId, ctx.itemId, ctx.lotId, locationId],
  );
  await ctx.client.query(
    "insert into sale_line_fulfillments(sale_line_id,branch_id,version_id,document_id,reservation_id,mode,ordered) values($1,$2,$3,$4,$5,'direct',1)",
    [saleLineId, branchId, versionId, documentId, reservationId],
  );
  const recipeId = uid(),
    recipeVersionId = uid();
  await ctx.client.query(
    "insert into recipes(id,kind,output_item_id) values($1,'preparation',$2)",
    [recipeId, ctx.itemId],
  );
  await ctx.client.query(
    "insert into recipe_versions(id,recipe_id,version,composition_model,output_name,output_unit,yield_quantity,actor_id) values($1,$2,1,'v2','Preparado','unit',1,$3)",
    [recipeVersionId, recipeId, admin.id],
  );
  await ctx.client.query(
    "insert into production_orders(branch_id,location_id,recipe_version_id,output_item_id,planned_quantity,composition,state) values($1,$2,$3,$4,1,'{\"components\":[]}', 'planned')",
    [branchId, locationId, recipeVersionId, ctx.itemId],
  );
  const before = await contents();
  const report = await getInventoryCountReadiness(ctx.db, {
    ...admin,
    branchId,
  });
  expect(report.sales).toMatchObject({
    totalLines: 1,
    linesWithHistoricalComponents: 1,
    pendingLines: 1,
  });
  expect(report.coverage.pendingProductionOrders).toBe(1);
  expect(report.diagnostics).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: "sale_fulfillment_pending", saleLineId }),
      expect.objectContaining({
        code: "sale_cancellation_unresolved",
        saleLineId,
      }),
      expect.objectContaining({
        code: "production_pending",
        severity: "warning",
      }),
      expect.objectContaining({
        code: "reservations_pending",
        severity: "warning",
      }),
    ]),
  );
  expect(await contents()).toEqual(before);
});
