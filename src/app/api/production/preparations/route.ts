import { getDb } from "@/db/client";
import { productionResponse } from "@/modules/production/http";
import { createProductionService } from "@/modules/production/service";
export async function GET(request: Request) {
  return productionResponse(request, async (actor) =>
    createProductionService(await getDb()).preparations(actor),
  );
}
