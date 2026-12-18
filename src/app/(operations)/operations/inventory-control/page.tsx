import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requireManagerPage } from "@/lib/page-access";
import { getDailyInventory } from "@/modules/daily-inventory/service";
import { DailyInventoryManager } from "@/components/daily-inventory/manager";

export default async function DailyInventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const actor = await requireManagerPage();
  if (actor.accountKind === "store") redirect("/sales");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value))
      value.forEach((entry) => params.append(key, entry));
    else if (value !== undefined) params.set(key, value);
  }
  const initial = await getDailyInventory(
    await getDb(),
    actor,
    new Date(),
    params,
  );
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
