import { countResponse } from "@/modules/inventory-counts/http";
import { getCountOptions } from "@/modules/inventory-counts/options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(request, "admin", ({ db, actor }) =>
    getCountOptions(db, actor),
  );
}
