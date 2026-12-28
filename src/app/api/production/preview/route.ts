import { getDb } from "@/db/client";
import { productionResponse } from "@/modules/production/http";
import { createProductionService } from "@/modules/production/service";
export const runtime = "nodejs";
export async function POST(request: Request) {
  return productionResponse(request, async (actor, input) =>
    createProductionService(await getDb()).preview(actor, input),
  );
}
