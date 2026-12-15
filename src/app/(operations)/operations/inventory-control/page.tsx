import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requireManagerPage } from "@/lib/page-access";
import { getDailyInventory } from "@/modules/daily-inventory/service";
import { DailyInventoryManager } from "@/components/daily-inventory/manager";

export default async function DailyInventoryPage() {
  const actor = await requireManagerPage();
  if (actor.accountKind === "store") redirect("/sales");
  const initial = await getDailyInventory(await getDb(), actor);
  return (
    <DailyInventoryManager
      key={`${actor.id}:${actor.branchId}`}
      initial={initial}
      actorId={actor.id}
      branchId={actor.branchId!}
      timeZone={actor.timeZone!}
    />
  );
}
