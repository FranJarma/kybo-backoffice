import {
  countPolicyBodyLimit,
  countResponse,
  countRouteInput,
  type CountRouteContext,
} from "@/modules/inventory-counts/http";
import { requestCountCorrection } from "@/modules/inventory-counts/review-commands";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: CountRouteContext) {
  return countResponse(
    request,
    "capture",
    async ({ db, actor, input }) =>
      requestCountCorrection(
        db,
        actor,
        countRouteInput(input, { sessionId: (await context.params).id }),
      ),
    { maxBytes: countPolicyBodyLimit },
  );
}
