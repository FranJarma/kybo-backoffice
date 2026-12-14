import { z } from "zod";
import { queryInteger } from "@/lib/query-state";
import {
  catalogContext,
  privateJson,
  errorResponse,
  requestInput,
} from "@/modules/catalog/http";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ entity: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const { actor, entity, service } = await catalogContext(
      (await context.params).entity,
    );
    const url = new URL(request.url);
    const refId = (key: string) =>
      z
        .uuid()
        .optional()
        .parse(url.searchParams.get(key) || undefined);
    return privateJson(
      await service.listRecords(
        actor,
        entity,
        url.searchParams.get("q") ?? "",
        url.searchParams.get("archived") === "1",
        url.searchParams.get("recipeUsable") === "1",
        url.searchParams.get("itemScope") ?? "",
        url.searchParams.get("class") ?? "",
        {
          itemId: refId("itemId"),
          supplierId: refId("supplierId"),
          unlinkedItemId: refId("unlinkedItemId"),
          cashOnly: url.searchParams.get("cashOnly") === "1",
          individualOnly: url.searchParams.get("kind") === "individual",
          sort: url.searchParams.get("sort"),
          direction: url.searchParams.get("direction"),
          offset: queryInteger(0, 1000000).parse(
            url.searchParams.get("offset"),
          ),
        },
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request, context: Context) {
  try {
    const { actor, entity, service } = await catalogContext(
      (await context.params).entity,
    );
    const input = await requestInput(request);
    return privateJson(
      { row: await service.createRecord(actor, entity, input) },
      201,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
