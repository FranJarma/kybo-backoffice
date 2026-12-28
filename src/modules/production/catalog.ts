import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { branchMemberships, locations } from "@/db/branch-schema";
import { operationalUsers, user } from "@/db/auth-schema";
import { workplaceStoreAccounts } from "@/db/workplace-schema";
import { userInvitations } from "@/db/invitations-schema";
import type { Tx } from "@/db/types";
import { items } from "@/db/item-schema";
import {
  recipes,
  recipeLines,
  recipeOptions,
  recipeVersions,
} from "@/db/recipe-schema";
import { nameOrderKeySql } from "@/db/name-order";
import type { AppDb } from "@/db/client";
import type { Preparation, ProductionCatalog } from "./types";

// A shared terminal reports who made the preparation. It cannot select
// another terminal, a disabled person or a member of a different branch.
export async function preparationPeople(
  db: AppDb | Tx,
  branchId: string,
  personId?: string,
  lock = false,
) {
  const schema = await db.execute(
    sql`select to_regclass('public.user_invitations') is not null as invited`,
  );
  const people = db
    .select({ id: user.id, name: user.name })
    .from(branchMemberships)
    .innerJoin(user, eq(user.id, branchMemberships.userId))
    .innerJoin(operationalUsers, eq(operationalUsers.userId, user.id))
    .where(
      and(
        eq(branchMemberships.branchId, branchId),
        isNull(branchMemberships.revokedAt),
        eq(operationalUsers.disabled, false),
        personId ? eq(user.id, personId) : undefined,
        sql`not exists (select 1 from ${workplaceStoreAccounts} where ${workplaceStoreAccounts.userId}=${user.id})`,
        schema.rows[0]?.invited
          ? sql`not exists (select 1 from ${userInvitations} where ${userInvitations.userId}=${user.id} and ${userInvitations.activatedAt} is null)`
          : undefined,
      ),
    )
    .orderBy(nameOrderKeySql(user.name), user.id);
  return lock ? people.for("share") : people;
}

// One read for every current preparation. Team members need the quantities,
// never supplier costs, pricing or the rest of the management catalog.
export async function readPreparations(
  db: AppDb,
  branchId: string,
  shared: boolean,
): Promise<ProductionCatalog> {
  const material = alias(items, "ingredient");
  const [people, places, rows] = await Promise.all([
    shared ? preparationPeople(db, branchId) : null,
    db
      .select({ id: locations.id, name: locations.name })
      .from(locations)
      .where(
        and(eq(locations.branchId, branchId), isNull(locations.archivedAt)),
      )
      .orderBy(nameOrderKeySql(locations.name), locations.id),
    db
      .select({
        id: recipes.id,
        targetId: items.id,
        name: items.name,
        revision: recipes.revision,
        yieldQuantity: recipeVersions.yieldQuantity,
        baseUnit: recipeVersions.outputUnit,
        preparation: recipeVersions.preparation,
        lineId: recipeLines.id,
        optional: recipeLines.optional,
        option: {
          id: recipeOptions.id,
          itemId: material.id,
          name: material.name,
          quantity: recipeOptions.quantity,
          baseUnit: recipeOptions.baseUnit,
          wastePercent: recipeOptions.wastePercent,
        },
        unavailable: material.archivedAt,
        usable: material.recipeUsable,
      })
      .from(recipes)
      .innerJoin(items, eq(items.id, recipes.outputItemId))
      .innerJoin(
        recipeVersions,
        and(
          eq(recipeVersions.recipeId, recipes.id),
          eq(recipeVersions.version, recipes.revision),
        ),
      )
      .innerJoin(recipeLines, eq(recipeLines.versionId, recipeVersions.id))
      .innerJoin(recipeOptions, eq(recipeOptions.lineId, recipeLines.id))
      .innerJoin(material, eq(material.id, recipeOptions.itemId))
      .where(
        and(
          eq(recipes.kind, "preparation"),
          isNull(items.archivedAt),
          eq(items.stockTracked, true),
          eq(items.recipeUsable, true),
        ),
      )
      .orderBy(
        nameOrderKeySql(items.name),
        recipes.id,
        asc(recipeLines.position),
        asc(recipeOptions.position),
      ),
  ]);
  const active = new Map<string, Preparation>();
  for (const {
    lineId,
    optional,
    option,
    unavailable,
    usable,
    ...header
  } of rows) {
    const recipe: Preparation = active.get(header.id) ?? {
      ...header,
      lines: [],
    };
    active.set(header.id, recipe);
    if (recipe.lines.at(-1)?.id !== lineId)
      recipe.lines.push({ id: lineId, optional, options: [] });
    if (usable && !unavailable) recipe.lines.at(-1)!.options.push(option);
  }
  return { locations: places, recipes: [...active.values()], people };
}
