import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  privateJson,
  errorResponse,
  requestInput,
} from "@/modules/catalog/http";
import { previewCosting, saveCosting } from "@/modules/pricing/costing-service";
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await previewCosting(
        await getDb(),
        actor,
        await requestInput(request, 64000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function PUT(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await saveCosting(
        await getDb(),
        actor,
        await requestInput(request, 64000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
