import {
  saveCountDraft,
  startCountMeasurement,
} from "@/modules/inventory-counts/commands";
import {
  countActionInput,
  countResponse,
  type CountEntryRouteContext,
} from "@/modules/inventory-counts/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: CountEntryRouteContext) {
  return countResponse(
    request,
    "capture",
    async ({ db, actor, input: raw }) => {
      const { id, entryId } = await context.params;
      const { action, input } = countActionInput(
        raw,
        { sessionId: id, entryId },
        ["start", "save"],
      );
      return action === "start"
        ? startCountMeasurement(db, actor, input)
        : saveCountDraft(db, actor, input);
    },
  );
}
