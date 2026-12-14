import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import {
  inventoryCountEntries as entries,
  inventoryCountSessions as sessions,
  inventoryCountSnapshots as snapshots,
} from "@/db/inventory-count-schema";
import { inventoryLots } from "@/db/inventory-schema";
import {
  inventoryValuations,
  locationStockBalances,
  lotLocationBalances,
} from "@/db/stock-schema";
import {
  reservationAllocations,
  stockReservations,
} from "@/db/reservation-schema";
import type { OperationalContext } from "@/modules/operations/types";
import { lockStock } from "@/modules/inventory/locking";
import {
  integer,
  roundedDivision,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import { AppError } from "@/lib/errors";
import { assertCountSessionOwner } from "./access";
import { lockCountSettings, readCountSettings } from "./settings";
import { assertCurrentCountManifest, readCountScope } from "./scope";
import { deriveCountSchedule } from "./schedule";
import { assertCountCutoffProtocol } from "./cutoff-protocol";
import type { CountScopeRow, CountSettings, CountStockSnapshot } from "./types";

export type CountEntry = typeof entries.$inferSelect;
export type CountSession = typeof sessions.$inferSelect;
export type CountSnapshot = typeof snapshots.$inferSelect;
export type CountStockState = {
  cutoffSequence: bigint;
  scopeFingerprint: string;
  stockSnapshot: CountStockSnapshot;
};
const pairKey = (row: { itemId: string; locationId: string }) =>
  `${row.itemId}/${row.locationId}`;

/** Settings → session → ordered count rows, always before any inventory lock. */
export async function lockCountCapture(
  tx: Tx,
  ctx: OperationalContext,
  sessionId: string,
  expectedRevision?: number,
) {
  await lockCountSettings(tx, ctx.branchId);
  const [session] = await tx
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.branchId, ctx.branchId)))
    .for("update");
  if (!session)
    throw new AppError(
      "NOT_FOUND",
      "El control no está disponible en esta sucursal.",
      404,
    );
  assertCountSessionOwner(ctx, session);
  if (
    session.status !== "draft" ||
    (expectedRevision !== undefined && session.revision !== expectedRevision)
  )
    throw new AppError(
      "COUNT_SESSION_CHANGED",
      "El control cambió o ya está cerrado. Actualizá antes de continuar.",
      409,
    );
  const rows = await tx
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.sessionId, session.id),
        eq(entries.branchId, ctx.branchId),
      ),
    )
    .orderBy(asc(entries.id))
    .for("update");
  return { session, entries: rows };
}

function scopeFingerprint(
  row: CountScopeRow | undefined,
  settings: CountSettings,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        scope: row ?? null,
        physicalSchedule: {
          timeZone: settings.timeZone,
          dayBoundary: settings.dayBoundary,
          policyVersion: settings.policyVersion,
        },
      }),
    )
    .digest("hex");
}

/** Policy edits cannot backdate a measurement into a different opening day. */
export async function isCurrentCountDay(
  tx: Tx,
  ctx: OperationalContext,
  session: CountSession,
): Promise<boolean> {
  const settings = await readCountSettings(tx, ctx);
  return (
    deriveCountSchedule(settings, new Date()).openingDate ===
    session.openingDate
  );
}

/** Caller has locked count rows. One ordered stock lock, then NEW statements.
 * No document row locks: sale/production writers acquire those before stock. */
export async function readCountStockStates(
  tx: Tx,
  ctx: OperationalContext,
  selected: readonly CountEntry[],
  retained: readonly CountEntry[] = selected,
): Promise<Map<string, CountStockState>> {
  await assertCountCutoffProtocol(tx);
  await lockStock(tx, ctx, [...selected], true, { initializeMissing: false });
  if (!selected.length) return new Map();
  // READ COMMITTED obtains a fresh statement snapshot after a preceding writer
  // has committed/rolled back while we were waiting for its item lock.
  const cutoffs = await tx.execute(sql`
    select item_id as "itemId",location_id as "locationId",max(sequence)::text as cutoff
    from stock_movements where branch_id=${ctx.branchId}::uuid and (${sql.join(
      selected.map(
        (row) =>
          sql`(item_id=${row.itemId}::uuid and location_id=${row.locationId}::uuid)`,
      ),
      sql` or `,
    )})
    group by item_id,location_id
  `);
  const byCutoff = new Map(
    (
      cutoffs.rows as { itemId: string; locationId: string; cutoff: string }[]
    ).map((row) => [pairKey(row), BigInt(row.cutoff)]),
  );
  const lotRows = await tx
    .select({
      itemId: inventoryLots.itemId,
      locationId: lotLocationBalances.locationId,
      lotId: inventoryLots.id,
      lotRevision: inventoryLots.revision,
      lotBlocked: inventoryLots.blocked,
      locationRevision: lotLocationBalances.revision,
      locationBlocked: lotLocationBalances.blocked,
      quantity: lotLocationBalances.quantity,
      reserved: lotLocationBalances.reserved,
    })
    .from(lotLocationBalances)
    .innerJoin(inventoryLots, eq(inventoryLots.id, lotLocationBalances.lotId))
    .where(
      and(
        eq(lotLocationBalances.branchId, ctx.branchId),
        or(
          ...selected.map((row) =>
            and(
              eq(inventoryLots.itemId, row.itemId),
              eq(lotLocationBalances.locationId, row.locationId),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(inventoryLots.id), asc(lotLocationBalances.locationId));
  // count_reservation_scope indexes this full history. Settled membership and
  // counters are deliberately included to detect a reserve → release ABA.
  const allocationRows = await tx
    .select({
      itemId: reservationAllocations.itemId,
      locationId: reservationAllocations.locationId,
      allocationId: reservationAllocations.id,
      reservationId: reservationAllocations.reservationId,
      lotId: reservationAllocations.lotId,
      state: stockReservations.state,
      allocated: reservationAllocations.allocated,
      consumed: reservationAllocations.consumed,
      released: reservationAllocations.released,
    })
    .from(reservationAllocations)
    .innerJoin(
      stockReservations,
      and(
        eq(stockReservations.id, reservationAllocations.reservationId),
        eq(stockReservations.branchId, reservationAllocations.branchId),
      ),
    )
    .where(
      and(
        eq(reservationAllocations.branchId, ctx.branchId),
        or(
          ...selected.map((row) =>
            and(
              eq(reservationAllocations.itemId, row.itemId),
              eq(reservationAllocations.locationId, row.locationId),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(reservationAllocations.id));
  const balances = await tx
    .select()
    .from(locationStockBalances)
    .where(
      and(
        eq(locationStockBalances.branchId, ctx.branchId),
        or(
          ...selected.map((row) =>
            and(
              eq(locationStockBalances.itemId, row.itemId),
              eq(locationStockBalances.locationId, row.locationId),
            ),
          ),
        ),
      ),
    );
  const valuations = await tx
    .select()
    .from(inventoryValuations)
    .where(
      and(
        eq(inventoryValuations.branchId, ctx.branchId),
        inArray(inventoryValuations.itemId, [
          ...new Set(selected.map((row) => row.itemId)),
        ]),
      ),
    );
  const settings = await readCountSettings(tx, ctx);
  const scope = await readCountScope(tx, settings, [...retained]);
  const byScope = new Map(scope.rows.map((row) => [pairKey(row), row]));
  const capturedAt = new Date().toISOString();
  return new Map(
    selected.map((entry) => {
      const key = pairKey(entry),
        balance = balances.find((row) => pairKey(row) === key);
      const valuation = valuations.find((row) => row.itemId === entry.itemId);
      const unitCost =
        valuation?.value !== null &&
        valuation?.value !== undefined &&
        integer(valuation.quantity) > 0n
          ? six(
              roundedDivision(
                integer(valuation.value) * SCALE,
                integer(valuation.quantity),
              ),
            )
          : null;
      return [
        entry.id,
        {
          cutoffSequence: byCutoff.get(key) ?? 0n,
          scopeFingerprint: scopeFingerprint(byScope.get(key), settings),
          stockSnapshot: {
            version: 1,
            locationBalance: balance
              ? { quantity: balance.quantity, reserved: balance.reserved }
              : null,
            valuation: {
              quantity: valuation?.quantity ?? "0.000000",
              value: valuation?.value ?? null,
              unitCost,
              method:
                unitCost === null ? "unknown" : "weighted_average_at_cutoff",
              asOf: capturedAt,
            },
            lots: lotRows
              .filter((row) => pairKey(row) === key)
              .map((lot) => ({
                lotId: lot.lotId,
                lotRevision: lot.lotRevision,
                lotBlocked: lot.lotBlocked,
                locationRevision: lot.locationRevision,
                locationBlocked: lot.locationBlocked,
                quantity: lot.quantity,
                reserved: lot.reserved,
              })),
            reservations: allocationRows
              .filter((row) => pairKey(row) === key)
              .map((allocation) => ({
                allocationId: allocation.allocationId,
                reservationId: allocation.reservationId,
                lotId: allocation.lotId,
                state: allocation.state,
                allocated: allocation.allocated,
                consumed: allocation.consumed,
                released: allocation.released,
              })),
          },
        } satisfies CountStockState,
      ];
    }),
  );
}

export function countSnapshotMatches(
  snapshot: CountSnapshot,
  current: CountStockState,
  now = new Date(),
): boolean {
  // Valuation is historical evidence, not a per-location physical version. A
  // different location's cost change must not invalidate this measured scope.
  // JSONB normalizes object key order; equality must not depend on the driver's
  // object insertion order. Arrays preserve the explicitly ordered membership.
  const physical = (stock: CountStockSnapshot) => [
    stock.locationBalance
      ? [stock.locationBalance.quantity, stock.locationBalance.reserved]
      : null,
    stock.lots.map((lot) => [
      lot.lotId,
      lot.lotRevision,
      lot.lotBlocked,
      lot.locationRevision,
      lot.locationBlocked,
      lot.quantity,
      lot.reserved,
    ]),
    stock.reservations.map((allocation) => [
      allocation.allocationId,
      allocation.reservationId,
      allocation.lotId,
      allocation.state,
      allocation.allocated,
      allocation.consumed,
      allocation.released,
    ]),
  ];
  return (
    (!snapshot.expiresAt || snapshot.expiresAt > now) &&
    snapshot.cutoffSequence === current.cutoffSequence &&
    snapshot.scopeFingerprint === current.scopeFingerprint &&
    JSON.stringify(physical(snapshot.stockSnapshot)) ===
      JSON.stringify(physical(current.stockSnapshot))
  );
}

export type CountMeasurementStart = {
  entryId: string;
  stockToken: string;
  revision: number;
  sessionRevision: number;
};
/** Server-domain entry point. A token is random, never a hash of quantities. */
export async function startCountEntry(
  tx: Tx,
  ctx: OperationalContext,
  entryId: string,
  expected?: {
    sessionId: string;
    expectedRevision: number;
    expectedSessionRevision: number;
  },
): Promise<CountMeasurementStart> {
  const [identity] = await tx
    .select({ sessionId: entries.sessionId })
    .from(entries)
    .where(and(eq(entries.id, entryId), eq(entries.branchId, ctx.branchId)));
  if (!identity || (expected && expected.sessionId !== identity.sessionId))
    throw new AppError(
      "NOT_FOUND",
      "La fila no está disponible en este control.",
      404,
    );
  const locked = await lockCountCapture(
    tx,
    ctx,
    identity.sessionId,
    expected?.expectedSessionRevision,
  );
  const entry = locked.entries.find((row) => row.id === entryId)!;
  if (expected && entry.revision !== expected.expectedRevision)
    throw new AppError(
      "COUNT_ENTRY_CHANGED",
      "La fila cambió. Actualizá antes de medir.",
      409,
    );
  const schedule = deriveCountSchedule(
    locked.session.policySnapshot,
    new Date(),
  );
  if (schedule.openingDate !== locked.session.openingDate || !schedule.endsAt)
    throw new AppError(
      "COUNT_MEASUREMENT_EXPIRED",
      "La jornada de esta medición terminó. Abrí el control vigente.",
      409,
    );
  const states = await readCountStockStates(tx, ctx, [entry], locked.entries);
  await assertCurrentCountManifest(
    tx,
    ctx.branchId,
    locked.session.id,
    locked.session.manifestRevision,
  );
  const stockToken = randomBytes(32).toString("base64url"),
    capturedAt = new Date();
  const state = states.get(entry.id)!;
  await tx.insert(snapshots).values({
    entryId: entry.id,
    sessionId: entry.sessionId,
    branchId: ctx.branchId,
    itemId: entry.itemId,
    locationId: entry.locationId,
    token: stockToken,
    entryRevision: entry.revision,
    manifestRevision: locked.session.manifestRevision,
    actorId: ctx.actorId,
    ...state,
    capturedAt,
    expiresAt: new Date(schedule.endsAt),
  });
  // currentSnapshotId binds a SAVED measurement. Issuing a token never replaces
  // that pointer or adopts old typed text as a newly measured quantity.
  return {
    entryId: entry.id,
    stockToken,
    revision: entry.revision,
    sessionRevision: locked.session.revision,
  };
}
