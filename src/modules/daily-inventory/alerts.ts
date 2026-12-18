import { sql } from "drizzle-orm";
import type { Tx } from "@/db/types";
import {
  dailyInventoryCounts as counts,
  inventoryInitializations,
} from "@/db/daily-inventory-schema";

export const latestOpening = sql<boolean>`${counts.phase}='opening' and not exists (
  select 1 from daily_inventory_counts n where n.branch_id=${counts.branchId}
    and (n.business_date>${counts.businessDate} or (n.business_date=${counts.businessDate} and n.phase='closing'))
)`;
export const notCounted = sql<number>`coalesce((${counts.result}->>'notCountedCount')::int,0)`;
export const pendingInitial = sql<boolean>`(${latestOpening} and ${notCounted}=0 and not exists (
  select 1 from ${inventoryInitializations} where branch_id=${counts.branchId}
))`;
export const notifyOwner = sql<boolean>`(${counts.phase}='closing' or ${counts.criticalItems} is not null or ${notCounted}>0 or ${pendingInitial})`;

// Save the subscriptions that were eligible at commit time. Provider calls run
// after commit and check authorization again before each attempt.
export async function queueInventoryAlerts(tx: Tx, countId: string) {
  await tx.execute(sql`insert into inventory_push_deliveries(count_id,device_id)
    select ${counts.id},d.id from ${counts}
    cross join inventory_push_devices d
    join operational_users u on u.user_id=d.user_id and u.role='admin' and not u.disabled
    where ${counts.id}=${countId} and ${notifyOwner}
    on conflict do nothing`);
}
