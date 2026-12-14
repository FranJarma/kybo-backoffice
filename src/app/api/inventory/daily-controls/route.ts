import { getCountCaptureIndex } from "@/modules/inventory-counts/capture-queries";
import { countResponse } from "@/modules/inventory-counts/http";
import { ensureOpeningSession } from "@/modules/inventory-counts/scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(request, "capture", ({ db, actor }) =>
    getCountCaptureIndex(db, actor),
  );
}
export async function POST(request: Request) {
  return countResponse(request, "capture", ({ db, actor, input }) =>
    ensureOpeningSession(db, actor, input),
  );
}
