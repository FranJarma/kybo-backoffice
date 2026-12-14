import {
  countActionInput,
  countPolicyBodyLimit,
  countResponse,
  countRouteId,
  type CountRouteContext,
} from "@/modules/inventory-counts/http";
import { getCountReview } from "@/modules/inventory-counts/review-queries";
import {
  amendCountTranscription,
  assignCountSession,
  classifyMovementTiming,
  createRecountSession,
  recordCountReview,
} from "@/modules/inventory-counts/review-commands";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: CountRouteContext) {
  return countResponse(request, "admin", async ({ db, actor }) =>
    getCountReview(db, actor, countRouteId((await context.params).id)),
  );
}
export async function POST(request: Request, context: CountRouteContext) {
  return countResponse(
    request,
    "admin",
    async ({ db, actor, input: raw }) => {
      const { action, input } = countActionInput(
        raw,
        { sessionId: (await context.params).id },
        ["record", "assign", "amend", "recount", "timing"],
      );
      switch (action) {
        case "record":
          return recordCountReview(db, actor, input);
        case "assign":
          return assignCountSession(db, actor, input);
        case "amend":
          return amendCountTranscription(db, actor, input);
        case "recount":
          return createRecountSession(db, actor, input);
        case "timing":
          return classifyMovementTiming(db, actor, input);
      }
    },
    { maxBytes: countPolicyBodyLimit },
  );
}
