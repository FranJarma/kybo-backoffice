import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import {
  approveInitialStock,
  previewInitialStock,
} from "@/modules/daily-inventory/initial-stock";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await previewInitialStock(
        await getDb(),
        actor,
        new URL(request.url).searchParams.get("countId") ?? "",
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await approveInitialStock(
        await getDb(),
        actor,
        await requestInput(request, 2048),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
