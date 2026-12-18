import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  errorResponse,
  privateJson,
  requestInput,
} from "@/modules/catalog/http";
import { getReports, saveReport } from "@/modules/fudo/service";

export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await getReports(
        await getDb(),
        actor,
        new URL(request.url).searchParams.get("id") ?? undefined,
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
