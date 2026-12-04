import { requirePageActor as requireActor } from "@/modules/branches/page-context";
import { ProductionOrdersPanel } from "@/components/production/orders-panel";
import { ProductionManager } from "@/components/production/production-manager";
export default async function ProductionPage() {
  const actor = await requireActor();
  if (actor.role === "staff")
    return (
      <ProductionOrdersPanel
        actorId={actor.id}
        recipe={null}
        timeZone={actor.timeZone!}
        canManage={false}
      />
    );
  return <ProductionManager actorId={actor.id} timeZone={actor.timeZone!} />;
}
