import {
  countPolicyBodyLimit,
  countResponse,
} from "@/modules/inventory-counts/http";
import {
  getCountSettings,
  saveCountSettings,
} from "@/modules/inventory-counts/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return countResponse(request, "admin", ({ db, actor }) =>
    getCountSettings(db, actor),
  );
}
export async function PATCH(request: Request) {
  return countResponse(
    request,
    "admin",
    ({ db, actor, input }) => saveCountSettings(db, actor, input),
    { maxBytes: countPolicyBodyLimit },
  );
}
