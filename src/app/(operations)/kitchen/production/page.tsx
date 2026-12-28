import { requirePageActor as requireActor } from "@/modules/branches/page-context";
import { ProductionManager } from "@/components/production/production-manager";
export default async function ProductionPage() {
  const actor = await requireActor();
  return (
    <ProductionManager
      key={actor.branchId}
      actorId={actor.id}
      branchId={actor.branchId!}
      timeZone={actor.timeZone!}
      canManage={actor.role !== "staff"}
    />
  );
}
