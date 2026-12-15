import { z } from "zod";
import { historyRangeSchema } from "@/modules/daily-inventory/history-filters";
import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import {
  getCountHistory,
  getDailyCount,
  submitDailyCount,
  updateCountPolicies,
} from "@/modules/daily-inventory/service";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    const params = new URL(request.url).searchParams;
    if (params.has("dateFrom") || params.has("dateTo"))
      return privateJson(
        await getCountHistory(
          await getDb(),
          actor,
          historyRangeSchema.parse({
            dateFrom: params.get("dateFrom"),
            dateTo: params.get("dateTo"),
          }),
        ),
      );
    const date = z.iso.date().parse(params.get("date"));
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

export async function PATCH(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await updateCountPolicies(
        await getDb(),
        actor,
        await requestInput(request, 120000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
