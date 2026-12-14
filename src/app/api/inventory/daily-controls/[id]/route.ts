import { getCountCapture } from "@/modules/inventory-counts/capture-queries";
import {
  saveCountDeclaration,
  revalidateCountSession,
} from "@/modules/inventory-counts/commands";
import {
  countActionInput,
  countResponse,
  countRouteId,
  type CountRouteContext,
} from "@/modules/inventory-counts/http";
import { refreshCountScope } from "@/modules/inventory-counts/scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: CountRouteContext) {
  return countResponse(request, "capture", async ({ db, actor }) =>
    getCountCapture(db, actor, countRouteId((await context.params).id)),
  );
}
export async function PATCH(request: Request, context: CountRouteContext) {
  return countResponse(
    request,
    "capture",
    async ({ db, actor, input: raw }) => {
      const { action, input } = countActionInput(
        raw,
        { sessionId: (await context.params).id },
        ["declaration", "revalidate", "refresh_scope"],
      );
      switch (action) {
        case "declaration":
          return saveCountDeclaration(db, actor, input);
        case "revalidate":
          return revalidateCountSession(db, actor, input);
        case "refresh_scope":
          return refreshCountScope(db, actor, input);
      }
    },
  );
}
