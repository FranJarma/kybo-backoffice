import { getDb } from "@/db/client";
import { operationalActor } from "@/modules/branches/http";
import {
  privateJson,
  errorResponse,
  requestInput,
} from "@/modules/catalog/http";
import {
  auditPeriod,
  documentPhoto,
  registerDocument,
  invoiceHistory,
  invoiceOptions,
} from "@/modules/pricing/invoice-service";
import { ingredientHistory } from "@/modules/pricing/price-history";
import { readConsumption } from "@/modules/pricing/consumption-service";
export async function GET(request: Request) {
  try {
    const actor = await operationalActor(request),
      db = await getDb();
    const p = new URL(request.url).searchParams;
    const from = p.get("from") ?? "",
      to = p.get("to") ?? "",
      photo = p.get("photo");
    if (photo)
      return new Response(await documentPhoto(db, actor, photo), {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Type": "image/webp",
          "X-Content-Type-Options": "nosniff",
          "Content-Disposition": 'inline; filename="comprobante.webp"',
        },
      });
    if (p.has("consumption"))
      return privateJson(await readConsumption(db, actor, from, to));
    if (p.has("ingredient"))
      return privateJson(
        await ingredientHistory(db, actor, p.get("ingredient") ?? ""),
      );
    if (p.has("options")) return privateJson(await invoiceOptions(db, actor));
    if (p.has("history"))
      return privateJson(await invoiceHistory(db, actor, from, to));
    return privateJson(await auditPeriod(db, actor, from, to));
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await operationalActor(request);
    const raw = await requestInput(request, 3500000);
    return privateJson(await registerDocument(await getDb(), actor, raw), 201);
  } catch (e) {
    return errorResponse(e);
  }
}
