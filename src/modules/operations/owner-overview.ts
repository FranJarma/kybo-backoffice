import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppDb } from "@/db/client";
import { operationalUsers } from "@/db/auth-schema";
import { branches } from "@/db/branch-schema";
import { expensePeriods } from "@/db/overhead-schema";
import { costingProfiles } from "@/db/costing-schema";
import type { Actor } from "@/lib/access";
import { paths } from "@/lib/navigation";
import { businessDate } from "./business-date";

// The page has already resolved the active branch. Recheck the administrator in the same query as the private indicators.
export async function getOwnerOverview(
  db: AppDb,
  actor: Actor,
  now = new Date(),
) {
  if (
    actor.role !== "admin" ||
    actor.accountKind === "store" ||
    !actor.branchId ||
    !actor.timeZone
  )
    return null;
  const dated = businessDate(now, actor.timeZone);
  const month = dated.slice(0, 7) + "-01";
  const branch = actor.branchId;
  const [data] = await db
    .select({
      cash: sql<
        string | null
      >`(select business_date::text from cash_sessions where branch_id=${branch} and state='open' order by opened_at desc limit 1)`,
      approved: sql<boolean>`exists(select from daily_inventory_initializations where branch_id=${branch})`,
      latest: sql<{
        day: string;
        phase: "opening" | "closing";
        unmeasured: number;
        red: number;
      } | null>`(
    select json_build_object('day',business_date,'phase',phase,'unmeasured',coalesce((result->>'notCountedCount')::int,0),'red',coalesce((result->>'criticalCount')::int,0))
    from daily_inventory_counts where branch_id=${branch}
    order by business_date desc,phase asc limit 1)`,
      subscribed: sql<boolean>`exists(select from inventory_push_devices where user_id=${actor.id})`,
      expectedUnits: expensePeriods.expectedUnits,
      rate: expensePeriods.iibbRate,
      entries: expensePeriods.entries,
      settings: sql<
        typeof costingProfiles.$inferSelect.settings | null
      >`(select settings from costing_profiles where branch_id=${branch} order by revision desc limit 1)`,
    })
    .from(operationalUsers)
    .innerJoin(
      branches,
      and(eq(branches.id, branch), isNull(branches.archivedAt)),
    )
    .leftJoin(
      expensePeriods,
      and(
        eq(expensePeriods.branchId, branches.id),
        eq(expensePeriods.month, month),
      ),
    )
    .where(
      and(
        eq(operationalUsers.userId, actor.id),
        eq(operationalUsers.role, "admin"),
        eq(operationalUsers.disabled, false),
      ),
    );
  if (!data) return null;
  const { cash, approved, latest, subscribed, settings } = data;
  return {
    dated,
    cash,
    approved,
    subscribed,
    phase: latest?.day === dated ? latest.phase : null,
    latest,
    hasBudget: !!(
      data.expectedUnits &&
      data.rate !== null &&
      data.entries?.length &&
      data.entries.every((e) => e.budget !== null)
    ),
    hasGoal: !!settings?.target,
    missing:
      settings?.shipments.reduce(
        (n, s) => n + s.lines.filter((l) => !l.amount).length,
        0,
      ) ?? 0,
  };
}
type Action = { title: string; hint: string; href: string; urgent?: boolean };
export function nextActions(
  data: NonNullable<Awaited<ReturnType<typeof getOwnerOverview>>>,
) {
  const actions: Action[] = [];
  const {
    dated,
    cash,
    approved,
    subscribed,
    phase,
    latest,
    hasBudget,
    hasGoal,
    missing,
  } = data;
  const history = paths["daily-inventory-control"] + "?tab=history";
  const today = paths["daily-inventory-control"] + "?tab=today";
  const date = (iso: string) => iso.split("-").reverse().join("/");
  if (cash && cash < dated)
    actions.push({
      title: "Caja abierta del " + date(cash),
      hint: "Revisá los movimientos y conciliá el efectivo antes de iniciar otra jornada.",
      href: paths.cash,
      urgent: true,
    });
  if (latest && (latest.red || latest.unmeasured))
    actions.push({
      title: "Revisar el control del " + date(latest.day),
      hint: latest.red + " en rojo · " + latest.unmeasured + " sin contar",
      href: history,
      urgent: true,
    });
  if (!approved) {
    const review = latest?.phase === "opening" && !latest.unmeasured;
    actions.push(
      review
        ? {
            title: "Revisar el stock inicial",
            hint: "Verificá el último conteo por ubicación y aprobalo antes del cierre.",
            href: history,
          }
        : {
            title: "Establecer el stock inicial",
            hint: "Completá una apertura en las dos ubicaciones. La aprobación queda a cargo de un administrador.",
            href: today,
          },
    );
  } else if (!phase) {
    const previous = latest?.phase === "opening";
    actions.push({
      title: previous
        ? "Revisar la apertura del " + date(latest.day)
        : "Registrar la apertura de hoy",
      hint: previous
        ? "No figura el cierre de ese día. Revisá el historial antes de la próxima apertura."
        : "Contá el stock antes de comenzar a vender.",
      href: previous ? history : today,
    });
  } else if (phase === "opening")
    actions.push({
      title: "Cierre de inventario pendiente",
      hint: "Registralo después de la última venta.",
      href: today,
    });
  if (!subscribed)
    actions.push({
      title: "Activar avisos en tu celular",
      hint: "Abrí Kybo en el dispositivo que querés registrar y probá la notificación.",
      href: "#avisos",
    });
  if (!hasBudget)
    actions.push({
      title:
        "Completar gastos de " +
        dated.slice(0, 7).split("-").reverse().join("/"),
      hint: "Revisá el presupuesto, las unidades previstas e IIBB.",
      href: paths.expenses + "?month=" + dated.slice(0, 7),
    });
  if (missing)
    actions.push({
      title: "Desglosar el pedido de Bolivia",
      hint:
        "Faltan importes en " +
        missing +
        " renglones. Los costos de referencia son provisorios.",
      href: paths.costing + "?view=imports",
    });
  if (!hasGoal)
    actions.push({
      title: "Definir el margen objetivo",
      hint: "Usalo para comparar precios sugeridos con tu carta.",
      href: paths.costing,
    });
  return actions;
}
