import { countResponse } from "@/modules/inventory-counts/http";
import {
  authorizeOpeningOverride,
  getCountOpeningStatus,
} from "@/modules/inventory-counts/opening-gate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(request, "admin", ({ db, actor }) =>
    getCountOpeningStatus(db, actor),
  );
}
export async function POST(request: Request) {
  return countResponse(request, "admin", ({ db, actor, input }) =>
    authorizeOpeningOverride(db, actor, input),
  );
}
