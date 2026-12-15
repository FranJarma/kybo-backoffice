import { z } from "zod";
import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import {
  getDailyCount,
  submitDailyCount,
} from "@/modules/daily-inventory/service";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    const date = z.iso
      .date()
      .parse(new URL(request.url).searchParams.get("date"));
    return privateJson(await getDailyCount(await getDb(), actor, date));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await submitDailyCount(
        await getDb(),
        actor,
        await requestInput(request, 120000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
