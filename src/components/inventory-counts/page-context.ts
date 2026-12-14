import "server-only";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { branches } from "@/db/branch-schema";
import { AppError } from "@/lib/errors";
import { requirePageActor } from "@/modules/branches/page-context";
import {
  requireCountAdministrator,
  requireCountContext,
} from "@/modules/inventory-counts/access";

export type CountPageContext = {
  actorId: string;
  branchId: string;
  branchName: string;
  timeZone: string;
  role: "admin" | "manager";
};

/** Check current server authority before returning even the client page shell. */
export async function requireCountPageContext(
  administrator = false,
): Promise<CountPageContext> {
  const actor = await requirePageActor();
  const db = await getDb();
  try {
    const context = administrator
      ? await requireCountAdministrator(db, actor)
      : await requireCountContext(db, actor);
    if (context.role !== "admin" && context.role !== "manager")
      redirect("/sales");
    const [branch] = await db
      .select({ name: branches.name })
      .from(branches)
      .where(eq(branches.id, context.branchId))
      .limit(1);
    if (!branch) redirect("/settings/branches");
    return {
      actorId: context.actorId,
      branchId: context.branchId,
      branchName: branch.name,
      timeZone: context.timeZone,
      role: context.role,
    };
  } catch (failure) {
    if (failure instanceof AppError && failure.status === 403)
      redirect("/sales");
    throw failure;
  }
}
