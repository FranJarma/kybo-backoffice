import { countResponse } from "@/modules/inventory-counts/http";
import { listCountReviews } from "@/modules/inventory-counts/review-queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(
    request,
    "admin",
    ({ db, actor, query }) => listCountReviews(db, actor, query),
    { queryKeys: ["dateFrom", "dateTo", "itemId", "branchId"] },
  );
}
