import { getDb } from "@/db/client";
import {
  catalogContext,
  privateJson,
  requestInput,
  errorResponse,
} from "@/modules/catalog/http";
import {
  getPresentationWorkspace,
  mutatePresentationGroup,
} from "@/modules/catalog/presentation-groups";
export async function GET() {
  try {
    const { actor } = await catalogContext("presentations");
    return privateJson(await getPresentationWorkspace(await getDb(), actor));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { actor } = await catalogContext("presentations");
    return privateJson(
      await mutatePresentationGroup(
        await getDb(),
        actor,
        await requestInput(request, 120000),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
