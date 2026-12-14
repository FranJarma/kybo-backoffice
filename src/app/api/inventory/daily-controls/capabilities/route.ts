import { countResponse } from "@/modules/inventory-counts/http";
import { getCountAdjustmentCapabilities } from "@/modules/inventory-counts/legacy-adjustments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(request, "capture", ({ db, actor }) =>
    getCountAdjustmentCapabilities(db, actor),
  );
}
