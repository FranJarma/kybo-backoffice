import { after } from "next/server";
import { drainInventoryPush } from "@/modules/daily-inventory/push";
import { z } from "zod";
import { consolidateWorkLocations } from "@/modules/branches/consolidate-work-locations";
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
  getSessionCatalog,
  submitDailyCount,
  updateCountPolicies,
} from "@/modules/daily-inventory/service";

export const maxDuration = 30;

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
    const phase = z
      .enum(["opening", "closing"])
      .default("opening")
      .parse(params.get("phase") ?? undefined);
    return privateJson(
      params.get("catalog") === "1"
        ? await getSessionCatalog(await getDb(), actor, date, phase)
        : await getDailyCount(await getDb(), actor, date, phase),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    const db = await getDb();
    const result = await submitDailyCount(
      db,
      actor,
      await requestInput(request, 600000),
    );
    after(async () => {
      try {
        await drainInventoryPush(db);
      } catch {
        console.error("No se pudo procesar la cola de avisos de inventario.");
      }
    });
    return privateJson(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const actor = await operationalActor(request);
    if (new URL(request.url).searchParams.get("consolidate") === "1")
      return privateJson(
        await consolidateWorkLocations(
          await getDb(),
          actor,
          await requestInput(request),
        ),
      );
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
