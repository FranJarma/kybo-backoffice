import "server-only";
import { sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import type { Tx } from "@/db/types";
import { AppError } from "@/lib/errors";

export type CountCutoffProtocol = {
  safe: boolean;
  sequenceName: string | null;
  increment: string | null;
  cache: string | null;
  cycle: boolean | null;
  start: string | null;
  minimum: string | null;
  directDefault: boolean;
  lastValue: string | null;
  maximumRecorded: string | null;
  issues: string[];
};

/** Read-only structural preflight, independent of capture/settings imports.
 * Writer lock discipline and absence of external/preallocated writes also need
 * the operational/code audit; catalogue metadata alone cannot prove those. */
export async function readCountCutoffProtocol(
  db: AppDb | Tx,
): Promise<CountCutoffProtocol> {
  const result = await db.execute(sql`
    select s.seqrelid::regclass::text as "sequenceName",
      s.seqincrement::text as increment,s.seqcache::text as cache,s.seqcycle as cycle,
      s.seqstart::text as start,s.seqmin::text as minimum,
      pg_get_expr(d.adbin,d.adrelid)=format('nextval(%L::regclass)',s.seqrelid::regclass::text) as "directDefault",
      p.last_value::text as "lastValue",
      (select max(sequence)::text from stock_movements) as "maximumRecorded"
    from pg_sequence s join pg_class c on c.oid=s.seqrelid
    join pg_namespace n on n.oid=c.relnamespace
    join pg_sequences p on p.schemaname=n.nspname and p.sequencename=c.relname
    join pg_attribute a on a.attrelid='stock_movements'::regclass and a.attname='sequence'
    join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where s.seqrelid=pg_get_serial_sequence('stock_movements','sequence')::regclass
  `);
  const row = result.rows[0] as
    undefined | Omit<CountCutoffProtocol, "safe" | "issues">;
  const issues: string[] = [];
  if (!row) issues.push("sequence_missing");
  else {
    if (row.increment !== "1") issues.push("sequence_increment");
    if (row.cache !== "1") issues.push("sequence_cache");
    if (row.cycle) issues.push("sequence_cycle");
    if (row.start !== "1" || row.minimum !== "1") issues.push("sequence_start");
    if (!row.directDefault) issues.push("sequence_default");
    if (
      row.maximumRecorded !== null &&
      (row.lastValue === null ||
        BigInt(row.lastValue) < BigInt(row.maximumRecorded))
    )
      issues.push("sequence_reset_or_explicit_values");
  }
  return {
    sequenceName: row?.sequenceName ?? null,
    increment: row?.increment ?? null,
    cache: row?.cache ?? null,
    cycle: row?.cycle ?? null,
    start: row?.start ?? null,
    minimum: row?.minimum ?? null,
    directDefault: row?.directDefault ?? false,
    lastValue: row?.lastValue ?? null,
    maximumRecorded: row?.maximumRecorded ?? null,
    safe: issues.length === 0,
    issues,
  };
}

/** Refuse an unsafe transaction/sequence; timestamps never replace the cutoff. */
export async function assertCountCutoffProtocol(tx: Tx): Promise<void> {
  const isolation = await tx.execute(
    sql`select current_setting('transaction_isolation') as isolation`,
  );
  const protocol = await readCountCutoffProtocol(tx);
  if (isolation.rows[0]?.isolation !== "read committed" || !protocol.safe)
    throw new AppError(
      "COUNT_CUTOFF_UNSAFE",
      "Administración debe verificar el protocolo de inventario antes de continuar el control.",
      409,
    );
}
