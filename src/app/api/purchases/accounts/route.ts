import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  privateJson,
  errorResponse,
  requestInput,
} from "@/modules/catalog/http";
import { recordAccountEntry } from "@/modules/inventory/supplier-actions";
import {
  supplierAccounts,
  readProof,
} from "@/modules/inventory/supplier-statement";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request),
      db = await getDb();
    const id = new URL(request.url).searchParams.get("proof");
    if (id)
      return new Response(await readProof(db, actor, id), {
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": 'inline; filename="comprobante.webp"',
        },
      });
    return privateJson(await supplierAccounts(db, actor));
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    return privateJson(
      await recordAccountEntry(
        await getDb(),
        actor,
        await requestInput(request, 3500000),
      ),
      201,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
