import { requirePageActor as requireActor } from "@/modules/branches/page-context";
import { PreparationBoard } from "@/components/preparation/board";
export default async function KitchenPage() {
  const actor = await requireActor();
  return <PreparationBoard actorId={actor.id} role={actor.role} />;
}
