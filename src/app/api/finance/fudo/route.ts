import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import {
  getReports,
  getSalesPeriod,
  getSalesWeek,
  getSupplyInputs,
  saveReport,
} from "@/modules/fudo/service";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    const params = new URL(request.url).searchParams;
    if (params.get("projection") === "period")
      return privateJson(
        await getSalesPeriod(await getDb(), actor, {
          period: params.get("period") ?? "month",
          from: params.get("from") ?? undefined,
          to: params.get("to") ?? undefined,
        }),
      );
    if (params.get("projection") === "supplies")
      return privateJson(await getSupplyInputs(await getDb(), actor));
    if (params.get("projection") === "week")
      return privateJson(await getSalesWeek(await getDb(), actor));
    return privateJson(
      await getReports(await getDb(), actor, params.get("id") ?? undefined),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await saveReport(
        await getDb(),
        actor,
        await requestInput(request, 3500000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
