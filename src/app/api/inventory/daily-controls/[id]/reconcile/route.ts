import { z } from "zod";
import {
  countPolicyBodyLimit,
  countResponse,
  countRouteId,
  countRouteInput,
  type CountRouteContext,
} from "@/modules/inventory-counts/http";
import {
  getCountReconciliationPreview,
  reconcileCountObservation,
} from "@/modules/inventory-counts/reconciliation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: CountRouteContext) {
  return countResponse(
    request,
    "admin",
    async ({ db, actor, query }) =>
      getCountReconciliationPreview(db, actor, {
        sessionId: countRouteId((await context.params).id),
        observationId: z.uuid().parse(query.observationId),
      }),
    { queryKeys: ["observationId"] },
  );
}
export async function POST(request: Request, context: CountRouteContext) {
  return countResponse(
    request,
    "admin",
    async ({ db, actor, input }) =>
      reconcileCountObservation(
        db,
        actor,
        countRouteInput(input, { sessionId: (await context.params).id }),
      ),
    { maxBytes: countPolicyBodyLimit },
  );
}
