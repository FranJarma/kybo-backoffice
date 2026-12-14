import { getDb } from "@/db/client";
import { inventoryResponse } from "@/modules/inventory/http";
import { createInventoryService } from "@/modules/inventory/service";

export const runtime = "nodejs";
export async function GET(request: Request) {
  return inventoryResponse(null, async (actor) => {
    const q = new URL(request.url).searchParams;
    return createInventoryService(await getDb()).getStock(
      actor,
      q.get("q") ?? "",
      q.get("sort") ?? "name",
      q.get("direction") ?? "asc",
    );
  });
}
