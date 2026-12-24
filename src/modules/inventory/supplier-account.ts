import { integer, cents } from "./decimal";
import type { Sheet } from "@/lib/xlsx";

export type Bill = {
  id: string;
  target: "opening" | "supplier" | "shipping";
  label: string;
  day: string;
  due: string | null;
  total: string | null;
  balance: string | null;
};
export type Credit = {
  id: string;
  label: string;
  day: string;
  available: string;
  reserved: boolean;
};
export type Movement = {
  id: string;
  day: string;
  label: string;
  detail: string;
  created: string;
  debit: string | null;
  credit: string | null;
  balance: string;
  proof: string | null;
  canAttach: boolean;
};
export type SupplierAccount = {
  id: string;
  name: string;
  archived: boolean;
  days: number | null;
  hasOpening: boolean;
  bills: Bill[];
  credits: Credit[];
  movements: Movement[];
  bought: string;
  paid: string;
  due: string;
  overdue: string;
  soon: string;
  available: string;
  net: string;
  unknown: number;
  undated: number;
};
export type AccountData = {
  branchId: string;
  today: string;
  accounts: SupplierAccount[];
  methods: { id: string; name: string; kind: string }[];
};
export function plusDays(day: string, offset: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export function urgency(day: string | null, today: string) {
  if (!day) return "undated";
  if (day < today) return "overdue";
  return day < plusDays(today, 7) ? "soon" : "later";
}
export function outstanding(a: SupplierAccount) {
  return a.bills.filter((b) => b.balance !== null && integer(b.balance) > 0n);
}
export function accountTotals(accounts: SupplierAccount[]) {
  const sum = (key: "due" | "overdue" | "soon" | "available") =>
    cents(accounts.reduce((t, a) => t + integer(a[key]), 0n));
  return {
    due: sum("due"),
    overdue: sum("overdue"),
    soon: sum("soon"),
    available: sum("available"),
    unknown: accounts.reduce((t, a) => t + a.unknown, 0),
    undated: accounts.reduce((t, a) => t + a.undated, 0),
  };
}
export type Allocation = { id: string; expected: string; amount: string };
export function allocate(bills: Bill[], amount: string): Allocation[] {
  let left = integer(amount);
  const parts: Allocation[] = [];
  for (const b of bills) {
    if (!b.balance || left <= 0n) continue;
    const due = integer(b.balance);
    if (due <= 0n) continue;
    const part = left < due ? left : due;
    parts.push({ id: b.id, expected: b.balance, amount: cents(part) });
    left -= part;
  }
  return left === 0n ? parts : [];
}
export const dateLabel = (day: string | null) =>
  day ? day.split("-").reverse().join("/") : "Sin fecha";
export function accountSheets(
  accounts: SupplierAccount[],
  today: string,
): Sheet[] {
  const num = (a: string | null) => (a === null ? null : Number(a));
  return [
    {
      name: "Proveedores",
      headers: [
        "Proveedor",
        "Compras y fletes",
        "Pagos y anticipos",
        "Por pagar",
        "Vencido",
        "Próximos 7 días",
        "A favor",
        "Saldo neto",
        "Sin importe",
        "Al día",
      ],
      widths: [34, 22, 22, 19, 18, 22, 18, 19, 16, 16],
      money: [1, 2, 3, 4, 5, 6, 7],
      rows: accounts.map((a) => [
        a.name,
        num(a.bought),
        num(a.paid),
        num(a.due),
        num(a.overdue),
        num(a.soon),
        num(a.available),
        num(a.net),
        a.unknown,
        dateLabel(today),
      ]),
    },
    {
      name: "Movimientos",
      headers: [
        "Proveedor",
        "Fecha",
        "Movimiento",
        "Detalle",
        "Debe",
        "Haber",
        "Saldo acumulado",
      ],
      widths: [32, 16, 32, 55, 19, 19, 21],
      money: [4, 5, 6],
      rows: accounts.flatMap((a) =>
        a.movements.map((m) => [
          a.name,
          dateLabel(m.day),
          m.label,
          m.detail,
          num(m.debit),
          num(m.credit),
          num(m.balance),
        ]),
      ),
    },
    {
      name: "Comprobantes",
      headers: [
        "Proveedor",
        "Concepto",
        "Fecha",
        "Vencimiento",
        "Total",
        "Pendiente",
        "Estado",
      ],
      widths: [32, 32, 16, 17, 19, 19, 22],
      money: [4, 5],
      rows: accounts.flatMap((a) =>
        a.bills.map((b) => [
          a.name,
          b.label,
          dateLabel(b.day),
          dateLabel(b.due),
          num(b.total),
          num(b.balance),
          b.balance === null
            ? "Falta importe"
            : integer(b.balance) === 0n
              ? "Cancelado"
              : b.due && b.due < today
                ? "Vencido"
                : "Pendiente",
        ]),
      ),
    },
    {
      name: "Créditos",
      headers: ["Proveedor", "Origen", "Fecha", "A favor", "Uso"],
      widths: [32, 36, 16, 18, 25],
      money: [3],
      rows: accounts.flatMap((a) =>
        a.credits.map((c) => [
          a.name,
          c.label,
          dateLabel(c.day),
          num(c.available),
          c.reserved ? "Reservado al pedido" : "Disponible",
        ]),
      ),
    },
  ];
}
