import { z } from "zod";
import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import {
  getCountAlerts,
  readCountAlert,
} from "@/modules/daily-inventory/service";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(await getCountAlerts(await getDb(), actor));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await operationalActor(request);
    const { countId } = z
      .object({ countId: z.uuid() })
      .strict()
      .parse(await requestInput(request, 1024));
    return privateJson(await readCountAlert(await getDb(), actor, countId));
  } catch (error) {
    return errorResponse(error);
  }
}
