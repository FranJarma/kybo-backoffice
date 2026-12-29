import { requireManagerPage } from "@/lib/page-access";
import { ExpensesManager } from "@/components/finance/expenses-manager";
import { businessDate } from "@/modules/operations/business-date";
export default async function ExpensesPage() {
  const actor = await requireManagerPage();
  return (
    <ExpensesManager
      canRegister={actor.role === "admin" && actor.accountKind !== "store"}
      initialMonth={businessDate(new Date(), actor.timeZone!).slice(0, 7)}
    />
  );
}
