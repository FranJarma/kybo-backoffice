import { z } from "zod";
import { cents, roundedDivision } from "@/modules/inventory/decimal";

export const rowInput = z
  .object({
    day: z.iso.date(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[^\u0000-\u001f]+$/),
    units: z.number().int().positive().max(10000000),
    amount: z.number().int().min(0).max(100000000000),
  })
  .strict();
const pct = z
  .string()
  .regex(/^\d{1,3}([,.]\d{1,2})?$/)
  .refine((v) => Number(v.replace(",", ".")) <= 100);
export const terminalInput = z
  .object({
    since: z.iso.date(),
    rates: z.object({ qr: pct, debit: pct, credit: pct, vat: pct }).strict(),
    debitTerm: z.enum(["immediate", "2", "custom"]),
    creditTerm: z.enum(["immediate", "2", "10", "custom"]),
  })
  .strict();
export type TerminalSettings = z.infer<typeof terminalInput>;
export type TerminalRecord = { revision: number; settings: TerminalSettings };
export const referenceRates = {
  qr: "0,80",
  debit: "2,99",
  credit: "5,49",
  vat: "21",
};
export const methodNames = {
  pending: "Por identificar",
  excluded: "Fuera de Openpay",
  qr: "QR · saldo en cuenta",
  debit: "Débito",
  credit: "Crédito",
};
export const paymentInput = z
  .object({
    rows: z.array(rowInput).min(1).max(15000),
    methods: z
      .array(
        z
          .object({
            name: rowInput.shape.name,
            kind: z.enum(["pending", "excluded", "qr", "debit", "credit"]),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict()
  .refine(({ rows, methods }) => {
    const names = new Set(methods.map((m) => m.name));
    return (
      names.size === methods.length &&
      new Set(rows.map((r) => r.name)).size === names.size &&
      rows.every((r) => names.has(r.name))
    );
  });
export type Payments = z.infer<typeof paymentInput>;
type Kind = Payments["methods"][number]["kind"];
type Row = z.infer<typeof rowInput>;
function classify(label: string): Kind {
  const n = label
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(?:tarj(?:eta)? (?:de )?)?debito(?: openpay)?$/.test(n)) return "debit";
  if (/^(?:tarj(?:eta)? (?:de )?)?credito(?: openpay)?$/.test(n))
    return "credit";
  if (
    /^(?:efectivo|transferencia\b.*|pedidos ?ya|invita\b.*|mercado ?pago|mp)$/.test(
      n,
    )
  )
    return "excluded";
  if (/^qr(?: (?:dinero|saldo) en cuenta| openpay)?$/.test(n)) return "qr";
  return "pending";
}
export function defaultPayments(rows: Row[]): Payments {
  return {
    rows,
    methods: [...new Set(rows.map((r) => r.name))]
      .sort((a, b) => a.localeCompare(b, "es"))
      .map((name) => ({ name, kind: classify(name) })),
  };
}
const bps = (value: string) =>
  BigInt(Math.round(Number(value.replace(",", ".")) * 100));
const share = (amount: bigint, value: string) =>
  roundedDivision(amount * bps(value), 10000n);
type Source = { rows: Row[]; payments?: Payments | null };
// The time series is authoritative. A split ticket may count more than once
// on the payment sheet. Match money for each export over its selected days.
export function paymentSummary(
  owners: Map<string, Source>,
  config?: TerminalSettings,
) {
  const sources = new Set(owners.values());
  if (![...sources].some((s) => s.payments)) return null;
  const daily = new Map<string, number>();
  const selected = new Set<string>();
  let sales = 0,
    reported = 0,
    pending = 0,
    prior = 0,
    processed = 0,
    fee = 0n;
  let reconciled = true;
  const methods: {
    name: string;
    kind: Kind;
    amount: number;
    eligible: number;
    commission: string;
  }[] = [];
  for (const source of sources) {
    let expected = 0,
      matched = 0;
    for (const row of source.rows)
      if (owners.get(row.day) === source) {
        expected += row.amount;
        daily.set(row.day, (daily.get(row.day) ?? 0) + row.amount);
      }
    sales += expected;
    const p = source.payments;
    if (!p) {
      reconciled = false;
      continue;
    }
    const totals = new Map(
      p.methods.map((m) => [m.name, { ...m, amount: 0, eligible: 0 }]),
    );
    for (const row of p.rows)
      if (owners.get(row.day) === source) {
        matched += row.amount;
        daily.set(row.day, daily.get(row.day)! - row.amount);
        selected.add(row.day);
        const m = totals.get(row.name)!;
        m.amount += row.amount;
        if (!config || row.day < config.since) prior += row.amount;
        else if (m.kind === "pending") pending += row.amount;
        else if (m.kind !== "excluded") m.eligible += row.amount;
      }
    reported += matched;
    if (matched !== expected) reconciled = false;
    for (const m of totals.values()) {
      const commission =
        !config || m.kind === "pending" || m.kind === "excluded"
          ? 0n
          : share(BigInt(m.eligible), config.rates[m.kind]);
      processed += m.eligible;
      fee += commission;

      methods.push({ ...m, commission: cents(commission) });
    }
  }
  const vat = config ? share(fee, config.rates.vat) : 0n;
  const covered = selected.size;
  const differences = [...daily]
    .filter(([day, d]) => selected.has(day) && d !== 0)
    .map(([day, d]) => ({ day, delta: cents(BigInt(-d)) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  return {
    since: config?.since,
    sales: cents(BigInt(sales)),
    reported: cents(BigInt(reported)),
    pending: cents(BigInt(pending)),
    prior: cents(BigInt(prior)),
    processed: cents(BigInt(processed)),
    fee: cents(fee),
    vat: cents(vat),
    charge: cents(fee + vat),
    covered,
    days: owners.size,
    differences,
    methods,
    reconciled: reconciled && covered === owners.size && sales > 0,
  };
}
