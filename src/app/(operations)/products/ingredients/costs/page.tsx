import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requirePageActor } from "@/modules/branches/page-context";
import { readCosting } from "@/modules/pricing/costing-service";
import { CostingManager } from "@/components/finance/costing-manager";
export default async function IngredientCostsPage() {
  const actor = await requirePageActor();
  if (actor.role !== "admin" || actor.accountKind === "store") redirect("/");
  const snapshot = await readCosting(await getDb(), actor);
  return (
    <CostingManager
      ingredients
      key={actor.id + snapshot.branchId}
      snapshot={snapshot}
    />
  );
}
