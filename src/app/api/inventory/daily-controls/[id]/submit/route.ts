import { submitCountSession } from "@/modules/inventory-counts/commands";
import {
  countResponse,
  countRouteInput,
  type CountRouteContext,
} from "@/modules/inventory-counts/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: CountRouteContext) {
  return countResponse(request, "capture", async ({ db, actor, input }) =>
    submitCountSession(
      db,
      actor,
      countRouteInput(input, { sessionId: (await context.params).id }),
    ),
  );
}
