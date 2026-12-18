import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import { deviceSettings } from "@/modules/daily-inventory/push";

export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await deviceSettings(
        await getDb(),
        actor,
        await requestInput(request, 4096),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
