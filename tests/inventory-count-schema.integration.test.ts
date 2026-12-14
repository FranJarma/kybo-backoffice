import { afterAll, beforeAll, expect, it } from "vitest";
import { randomUUID as uid } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createDataModelTestContext } from "./helpers/data-model-database";

let ctx: Awaited<ReturnType<typeof createDataModelTestContext>>;
let otherBranchId: string, otherLocationId: string;
const actor = "count-schema-admin";
beforeAll(async () => {
  ctx = await createDataModelTestContext({ legacyInventoryCounts: true });
  await ctx.client.query('insert into "user"(id,name,email) values($1,$1,$2)', [
    actor,
    `${actor}@test.local`,
  ]);
}, 60000);
afterAll(async () => {
  await ctx?.close();
});

it("migration rolls back, repeats safely, and preserves the existing stock tables", async () => {
  const migration = await readFile("drizzle/0038_inventory_counts.sql", "utf8");
  const before = (
    await ctx.client.query(
      "select * from lot_location_balances order by lot_id,location_id",
    )
  ).rows;
  const baselines = (
    await ctx.client.query("select * from stock_transition_baselines")
  ).rows;
  await ctx.client.exec("begin");
  await ctx.client.exec(migration);
  await ctx.client.exec("rollback");
  expect(
    (
      await ctx.client.query(
        "select to_regclass('inventory_count_sessions') as t",
      )
    ).rows,
  ).toEqual([{ t: null }]);
  await ctx.client.exec(migration);
  await ctx.client.exec(migration);
  expect(
    (
      await ctx.client.query(
        "select * from lot_location_balances order by lot_id,location_id",
      )
    ).rows,
  ).toEqual(before);
  expect(
    (await ctx.client.query("select * from stock_transition_baselines")).rows,
  ).toEqual(baselines);
  expect(
    (await ctx.client.query("select count(*)::int as n from stock_movements"))
      .rows,
  ).toEqual([{ n: 0 }]);
  expect(
    (
      await ctx.client.query(
        "select count(*)::int as n from inventory_count_sessions",
      )
    ).rows,
  ).toEqual([{ n: 0 }]);
});

async function session(
  branchId = ctx.mapping.initialBranch.id,
  date = "2026-12-14",
  kind = "opening",
  original: string | null = null,
) {
  const id = uid();
  await ctx.client.query(
    "insert into inventory_count_sessions(id,branch_id,opening_date,kind,opening_session_id,assigned_to,created_by,settings_revision,policy_snapshot) values($1,$2,$3,$4,$5,$6,$6,1,'{}')",
    [id, branchId, date, kind, original, actor],
  );
  await ctx.client.query(
    "insert into inventory_count_manifests(session_id,branch_id,revision,settings_revision,fingerprint,rows,created_by) values($1,$2,1,1,'test','[]',$3)",
    [id, branchId, actor],
  );
  return id;
}

it("defaults settings to disabled, makes the canonical opening unique, and scopes recounts to their branch", async () => {
  const branchId = ctx.mapping.initialBranch.id;
  await ctx.client.query(
    "insert into inventory_count_branch_settings(branch_id,time_zone,updated_by) values($1,'UTC',$2)",
    [branchId, actor],
  );
  await ctx.client.query(
    "insert into inventory_count_settings_versions(branch_id,revision,policy,created_by) values($1,1,'{}',$2)",
    [branchId, actor],
  );
  expect(
    (
      await ctx.client.query(
        "select mode from inventory_count_branch_settings where branch_id=$1",
        [branchId],
      )
    ).rows,
  ).toEqual([{ mode: "disabled" }]);
  const opening = await session();
  await expect(session()).rejects.toThrow();
  expect(
    await session(branchId, "2026-12-14", "recount", opening),
  ).toBeTruthy();
  expect(
    await session(branchId, "2026-12-14", "recount", opening),
  ).toBeTruthy();
  const otherBranch = uid();
  otherBranchId = otherBranch;
  otherLocationId = uid();
  await ctx.client.query(
    "insert into branches(id,code,name,time_zone) values($1,'COUNT-B','Otra','UTC')",
    [otherBranch],
  );
  await ctx.client.query(
    "insert into locations(id,branch_id,code,name) values($1,$2,'MAIN','Otro depósito')",
    [otherLocationId, otherBranch],
  );
  await ctx.client.query(
    "insert into inventory_count_settings_versions(branch_id,revision,policy,created_by) values($1,1,'{}',$2)",
    [otherBranch, actor],
  );
  await expect(
    session(otherBranch, "2026-12-14", "recount", opening),
  ).rejects.toThrow();
});

it("enforces entry location ownership, exact zero, and immutable submitted evidence including amendments", async () => {
  const branchId = ctx.mapping.initialBranch.id;
  const sessionId = await session(branchId, "2026-12-15");
  const entryId = uid();
  const values = [
    entryId,
    sessionId,
    branchId,
    ctx.itemId,
    ctx.mapping.initialLocation.id,
  ];
  const entrySql =
    "insert into inventory_count_entries(id,session_id,branch_id,item_id,location_id,item_code,item_name,item_class,item_revision,location_name,location_revision,base_unit,conversions,manifest_revision) values($1,$2,$3,$4,$5,'TEST','Insumo','food',1,'Depósito',1,'unit','[]',1)";
  await expect(
    ctx.client.query(entrySql, [uid(), sessionId, branchId, ctx.itemId, uid()]),
  ).rejects.toThrow();
  await expect(
    ctx.client.query(entrySql, [
      uid(),
      sessionId,
      branchId,
      ctx.itemId,
      otherLocationId,
    ]),
  ).rejects.toThrow(/foreign key/i);
  await ctx.client.query(entrySql, values);
  const snapshotId = uid();
  await ctx.client.query(
    "insert into inventory_count_snapshots(id,entry_id,session_id,branch_id,item_id,location_id,token,entry_revision,manifest_revision,actor_id,cutoff_sequence,stock_snapshot,scope_fingerprint) values($1,$2,$3,$4,$5,$6,$7,1,1,$8,0,'{\"lots\":[],\"reservations\":[]}','test')",
    [
      snapshotId,
      entryId,
      sessionId,
      branchId,
      ctx.itemId,
      ctx.mapping.initialLocation.id,
      uid(),
      actor,
    ],
  );
  const observedAt = new Date("2026-12-15T10:00:00Z");
  const observationId = uid();
  const observationSql =
    'insert into inventory_count_observations(id,entry_id,session_id,branch_id,item_id,location_id,snapshot_id,manifest_revision,quantity,input_text,input_unit,conversion,measured_by,measured_at,recorded_by,cutoff_sequence) values($1,$2,$3,$4,$5,$6,$7,1,$8,$9,\'unit\',\'{"factor":"1.000000","revision":1}\',$10,$11,$10,0)';
  const observationValues = [
    observationId,
    entryId,
    sessionId,
    branchId,
    ctx.itemId,
    ctx.mapping.initialLocation.id,
    snapshotId,
    "0.000000",
    "0",
    actor,
    observedAt,
  ];
  await expect(
    ctx.client.query(observationSql, [
      uid(),
      ...observationValues.slice(1, 7),
      "-1.000000",
      ...observationValues.slice(8),
    ]),
  ).rejects.toThrow();
  await ctx.client.query(observationSql, observationValues);
  await ctx.client.query(
    "update inventory_count_sessions set status='submitted',submitted_by=$2,submitted_at=now(),pending_movements=false where id=$1",
    [sessionId, actor],
  );
  for (const mutation of [
    [
      "update inventory_count_observations set quantity=1 where id=$1",
      observationId,
    ],
    ["delete from inventory_count_observations where id=$1", observationId],
    [
      "update inventory_count_snapshots set cutoff_sequence=1 where id=$1",
      snapshotId,
    ],
    [
      "update inventory_count_entries set item_name='Modificado' where id=$1",
      entryId,
    ],
    ["delete from inventory_count_entries where id=$1", entryId],
    [
      "update inventory_count_sessions set status='draft' where id=$1",
      sessionId,
    ],
    [
      "update inventory_count_manifests set rows='[]' where session_id=$1",
      sessionId,
    ],
  ])
    await expect(
      ctx.client.query(mutation[0], [mutation[1]]),
    ).rejects.toThrow();
  const amendmentSql =
    "insert into inventory_count_observations(id,entry_id,session_id,branch_id,item_id,location_id,snapshot_id,manifest_revision,kind,version,original_observation_id,supersedes_observation_id,quantity,input_text,input_unit,conversion,measured_by,measured_at,recorded_by,cutoff_sequence,reason,evidence) values($1,$2,$3,$4,$5,$6,$7,1,'transcription_amendment',2,$8,$8,2,'2','unit','{\"factor\":\"1.000000\",\"revision\":1}',$9,$10,$9,$11,'Transcripción','Planilla original')";
  await expect(
    ctx.client.query(amendmentSql, [
      uid(),
      entryId,
      sessionId,
      branchId,
      ctx.itemId,
      ctx.mapping.initialLocation.id,
      snapshotId,
      observationId,
      actor,
      observedAt,
      1,
    ]),
  ).rejects.toThrow();
  await ctx.client.query(amendmentSql, [
    uid(),
    entryId,
    sessionId,
    branchId,
    ctx.itemId,
    ctx.mapping.initialLocation.id,
    snapshotId,
    observationId,
    actor,
    observedAt,
    0,
  ]);
  expect(
    (
      await ctx.client.query(
        "select quantity from inventory_count_observations where entry_id=$1 order by version",
        [entryId],
      )
    ).rows,
  ).toEqual([{ quantity: "0.000000" }, { quantity: "2.000000" }]);
});

type Evidence = {
  id: string;
  entry_id: string;
  session_id: string;
  branch_id: string;
  item_id: string;
  location_id: string;
};
const originalEvidence = async () =>
  (
    await ctx.client.query<Evidence>(
      "select * from inventory_count_observations where kind='measurement' order by recorded_at limit 1",
    )
  ).rows[0];
let movementId: string,
  operationId: string,
  documentId: string,
  adjustmentId: string;
it("seals comparison versions and their exact membership without coercing unknown costs to zero", async () => {
  const o = await originalEvidence();
  const comparisonId = uid();
  const comparisonSql =
    "insert into inventory_count_comparisons(id,branch_id,session_id,entry_id,item_id,location_id,observation_id,version,cutoff_end,status,observed_quantity,coverage,published_at,movement_count,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,0,'initial',0,'{}',$9,$10,$11)";
  const values = [
    comparisonId,
    o.branch_id,
    o.session_id,
    o.entry_id,
    o.item_id,
    o.location_id,
    o.id,
    1,
    new Date(),
    0,
    actor,
  ];
  await ctx.client.query(comparisonSql, values);
  expect(
    (
      await ctx.client.query(
        "select unit_cost,book_quantity,period_variance from inventory_count_comparisons where id=$1",
        [comparisonId],
      )
    ).rows,
  ).toEqual([{ unit_cost: null, book_quantity: null, period_variance: null }]);
  await expect(
    ctx.client.query(
      "update inventory_count_comparisons set observed_quantity=1 where id=$1",
      [comparisonId],
    ),
  ).rejects.toThrow(/immutable/i);
  await expect(
    ctx.client.query("delete from inventory_count_comparisons where id=$1", [
      comparisonId,
    ]),
  ).rejects.toThrow();
  await expect(
    ctx.client.query(
      "insert into inventory_count_comparison_movements(comparison_id,movement_id,branch_id,item_id,location_id,sequence,disposition) values($1,$2,$3,$4,$5,1,'physical')",
      [comparisonId, uid(), o.branch_id, o.item_id, o.location_id],
    ),
  ).rejects.toThrow(/membership is immutable/i);
  operationId = uid();
  documentId = uid();
  adjustmentId = uid();
  movementId = uid();
  await ctx.client.query(
    "insert into stock_operations(id,request_id,branch_id,actor_id,action,fingerprint) values($1,$2,$3,$4,'count-test','fixture')",
    [operationId, uid(), o.branch_id, actor],
  );
  await ctx.client.query(
    "insert into stock_adjustments(id,branch_id,actor_id,reason,kind) values($1,$2,$3,'Prueba de evidencia','count')",
    [adjustmentId, o.branch_id, actor],
  );
  await ctx.client.query(
    "insert into stock_documents(id,branch_id,kind,adjustment_id) values($1,$2,'adjustment',$3)",
    [documentId, o.branch_id, adjustmentId],
  );
  await ctx.client.query(
    "insert into stock_movements(id,branch_id,operation_id,document_id,item_id,lot_id,location_id,action,quantity) values($1,$2,$3,$4,$5,$6,$7,'count',-1)",
    [
      movementId,
      o.branch_id,
      operationId,
      documentId,
      o.item_id,
      ctx.lotId,
      o.location_id,
    ],
  );
  const draft = uid();
  await ctx.client.query(comparisonSql, [
    draft,
    ...values.slice(1, 7),
    2,
    null,
    1,
    actor,
  ]);
  await ctx.client.query(
    "insert into inventory_count_comparison_movements(comparison_id,movement_id,branch_id,item_id,location_id,sequence,disposition) select $1,id,branch_id,item_id,location_id,sequence,'physical' from stock_movements where id=$2",
    [draft, movementId],
  );
  await expect(
    ctx.client.query(
      "update inventory_count_comparisons set published_at=now() where id=$1",
      [draft],
    ),
  ).rejects.toThrow(/scoped cutoffs/i);
  await expect(
    ctx.client.query(
      "update inventory_count_comparison_movements set branch_id=$2 where comparison_id=$1",
      [draft, otherBranchId],
    ),
  ).rejects.toThrow(/foreign key/i);
});

it("retains explicit temporal attribution versions and append-only review decisions", async () => {
  const o = await originalEvidence(),
    eventId = uid(),
    attributionId = uid();
  await ctx.client.query(
    "insert into inventory_count_review_events(id,branch_id,session_id,entry_id,observation_id,operation_id,kind,actor_id,reason,evidence) values($1,$2,$3,$4,$5,$6,'movement_timing_classified',$7,'Ya estaba contado','Remito y planilla')",
    [eventId, o.branch_id, o.session_id, o.entry_id, o.id, operationId, actor],
  );
  const timingSql =
    "insert into inventory_count_movement_attributions(id,event_id,movement_id,branch_id,item_id,location_id,version,assignment,covered_observation_id) values($1,$2,$3,$4,$5,$6,1,'covered_by_observation',$7)";
  await ctx.client.query(timingSql, [
    attributionId,
    eventId,
    movementId,
    o.branch_id,
    o.item_id,
    o.location_id,
    o.id,
  ]);
  await expect(
    ctx.client.query(
      "update inventory_count_review_events set reason='Otro motivo' where id=$1",
      [eventId],
    ),
  ).rejects.toThrow(/immutable/i);
  await expect(
    ctx.client.query(
      "delete from inventory_count_movement_attributions where id=$1",
      [attributionId],
    ),
  ).rejects.toThrow(/immutable/i);
  await expect(
    ctx.client.query(timingSql, [
      uid(),
      eventId,
      movementId,
      o.branch_id,
      o.item_id,
      otherLocationId,
      o.id,
    ]),
  ).rejects.toThrow();
  const next = uid();
  await ctx.client.query(
    "insert into inventory_count_movement_attributions(id,event_id,movement_id,branch_id,item_id,location_id,version,supersedes_id,assignment,covered_observation_id) values($1,$2,$3,$4,$5,$6,2,$7,'covered_by_observation',$8)",
    [
      next,
      eventId,
      movementId,
      o.branch_id,
      o.item_id,
      o.location_id,
      attributionId,
      o.id,
    ],
  );
  expect(
    (
      await ctx.client.query(
        "select version from inventory_count_movement_attributions where movement_id=$1 order by version",
        [movementId],
      )
    ).rows,
  ).toEqual([{ version: 1 }, { version: 2 }]);
  const sameTime = new Date("2026-12-14T15:00:00Z"),
    ordered = [uid(), uid()];
  for (const id of ordered)
    await ctx.client.query(
      "insert into inventory_count_review_events(id,branch_id,session_id,operation_id,kind,actor_id,reason,created_at) values($1,$2,$3,$4,'review_recorded',$5,'Decisión explícita',$6)",
      [id, o.branch_id, o.session_id, operationId, actor, sameTime],
    );
  const sequenceRows = (
    await ctx.client.query<{ id: string; sequence: string }>(
      "select id,sequence from inventory_count_review_events where id=any($1::uuid[]) order by sequence",
      [ordered],
    )
  ).rows;
  expect(sequenceRows.map((r) => r.id)).toEqual(ordered);
  expect(
    BigInt(sequenceRows[1].sequence) > BigInt(sequenceRows[0].sequence),
  ).toBe(true);
});

it("scopes reconciliation allocations to branch/item/location and prevents duplicate or partial application", async () => {
  const o = await originalEvidence();
  const insert = async (
    id: string,
    observationId: string,
    total: string,
    allocation: string,
  ) => {
    await ctx.client.exec("begin");
    try {
      await ctx.client.query(
        "insert into inventory_count_reconciliations(id,branch_id,session_id,entry_id,item_id,location_id,observation_id,operation_id,document_id,adjustment_id,quantity,actor_id,reason) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Conciliación de prueba')",
        [
          id,
          o.branch_id,
          o.session_id,
          o.entry_id,
          o.item_id,
          o.location_id,
          observationId,
          operationId,
          documentId,
          adjustmentId,
          total,
          actor,
        ],
      );
      await ctx.client.query(
        "insert into inventory_count_reconciliation_lots(reconciliation_id,lot_id,branch_id,item_id,location_id,quantity) values($1,$2,$3,$4,$5,$6)",
        [id, ctx.lotId, o.branch_id, o.item_id, o.location_id, allocation],
      );
      await ctx.client.exec("commit");
    } catch (error) {
      await ctx.client.exec("rollback");
      throw error;
    }
  };
  await expect(insert(uid(), o.id, "-2.000000", "-1.000000")).rejects.toThrow(
    /allocation must equal/i,
  );
  expect(
    (
      await ctx.client.query(
        "select count(*)::int as n from inventory_count_reconciliations",
      )
    ).rows,
  ).toEqual([{ n: 0 }]);
  const reconciliationId = uid();
  await insert(reconciliationId, o.id, "-1.000000", "-1.000000");
  await expect(insert(uid(), o.id, "-1.000000", "-1.000000")).rejects.toThrow(
    /unique/i,
  );
  await expect(
    ctx.client.query(
      "update inventory_count_reconciliation_lots set quantity=-2 where reconciliation_id=$1",
      [reconciliationId],
    ),
  ).rejects.toThrow(/immutable/i);
  await expect(
    ctx.client.query(
      "delete from inventory_count_reconciliations where id=$1",
      [reconciliationId],
    ),
  ).rejects.toThrow(/immutable/i);
});

it("safely reapplies the additive migration after evidence exists", async () => {
  const observations = (
    await ctx.client.query(
      "select * from inventory_count_observations order by sequence",
    )
  ).rows;
  const decisions = (
    await ctx.client.query(
      "select * from inventory_count_review_events order by sequence",
    )
  ).rows;
  const stock = (
    await ctx.client.query(
      "select * from lot_location_balances order by lot_id,location_id",
    )
  ).rows;
  await ctx.client.exec(
    await readFile("drizzle/0038_inventory_counts.sql", "utf8"),
  );
  expect(
    (
      await ctx.client.query(
        "select * from inventory_count_observations order by sequence",
      )
    ).rows,
  ).toEqual(observations);
  expect(
    (
      await ctx.client.query(
        "select * from inventory_count_review_events order by sequence",
      )
    ).rows,
  ).toEqual(decisions);
  expect(
    (
      await ctx.client.query(
        "select * from lot_location_balances order by lot_id,location_id",
      )
    ).rows,
  ).toEqual(stock);
  await expect(
    ctx.client.exec("truncate inventory_count_review_events cascade"),
  ).rejects.toThrow(/immutable/i);
});
