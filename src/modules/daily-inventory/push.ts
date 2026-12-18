import { ECDH } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { sendNotification, type PushSubscription } from "web-push";
import { z } from "zod";
import type { AppDb } from "@/db/client";
import {
  inventoryPushDevices as devices,
  inventoryPushDeliveries as deliveries,
  dailyInventoryCounts as counts,
} from "@/db/daily-inventory-schema";
import { AppError } from "@/lib/errors";
import type { Actor } from "@/lib/access";
import { notifyOwner, notCounted, pendingInitial } from "./alerts";
import type { CountPhase } from "./types";

const key = z
  .string()
  .regex(/^[\w-]{87}$/)
  .refine((value) => {
    try {
      const point = Buffer.from(value, "base64url");
      return (
        point[0] === 4 && ECDH.convertKey(point, "prime256v1").length === 65
      );
    } catch {
      return false;
    }
  });
const config = z.object({
  publicKey: key,
  privateKey: z.string().regex(/^[\w-]{43}$/),
});
type Keys = z.infer<typeof config>;
function vapid(): Keys | null {
  try {
    return config.parse(JSON.parse(process.env.KYBO_PUSH_VAPID ?? "null"));
  } catch {
    return null;
  }
}

// Never let a client supply an arbitrary destination for a server-side request.
const endpoint = z
  .string()
  .max(2048)
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    const host = url.hostname;
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.href !== value ||
      url.pathname.length <= 1
    )
      return false;
    if (host === "fcm.googleapis.com")
      return /^\/(fcm\/send|wp)\/.+/.test(url.pathname);
    return (
      host === "updates.push.services.mozilla.com" ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com")
    );
  });
const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("enable"),
    subscription: z.object({
      endpoint,
      keys: z.object({ p256dh: key, auth: z.string().regex(/^[\w-]{22}$/) }),
    }),
  }),
  z.object({ action: z.literal("disable"), endpoint }),
  z.object({ action: z.literal("test"), endpoint }),
  z.object({ action: z.literal("status"), endpoint: endpoint.nullable() }),
]);

export async function deviceSettings(
  db: AppDb,
  actor: Actor,
  raw: unknown,
  keys = vapid(),
  send = sendInventoryPush,
) {
  if (actor.role !== "admin" || actor.accountKind === "store")
    throw new AppError(
      "FORBIDDEN",
      "Solo los administradores pueden recibir estos avisos.",
      403,
    );
  const data = input.parse(raw);
  const publicKey = keys?.publicKey ?? null;
  const own = (address: string) =>
    and(eq(devices.userId, actor.id), eq(devices.endpoint, address));
  if (data.action === "disable") {
    await db.delete(devices).where(own(data.endpoint));
    return { active: false, publicKey };
  }
  if (data.action === "status") {
    const active =
      !!data.endpoint &&
      !!(
        await db
          .select({ id: devices.id })
          .from(devices)
          .where(own(data.endpoint))
          .limit(1)
      ).length;
    return { active, publicKey };
  }
  if (!keys)
    throw new AppError(
      "UNAVAILABLE",
      "Los avisos móviles no están configurados.",
      503,
    );
  if (data.action === "test") {
    const [device] = await db
      .select()
      .from(devices)
      .where(own(data.endpoint))
      .limit(1);
    if (!device)
      throw new AppError(
        "NOT_FOUND",
        "Activá los avisos en este dispositivo.",
        404,
      );
    try {
      await send(
        {
          endpoint: device.endpoint,
          keys: { p256dh: device.p256dh, auth: device.auth },
        },
        JSON.stringify({
          id: "test",
          title: "Kybo · Aviso de prueba",
          body: "Este dispositivo puede recibir avisos de inventario.",
        }),
        keys,
      );
    } catch (error) {
      const code = (error as { statusCode?: number } | null)?.statusCode;
      if (code === 410 || code === 404) {
        await db.delete(devices).where(eq(devices.id, device.id));
        return { active: false, publicKey };
      }
      throw new AppError(
        "UNAVAILABLE",
        "No pudimos enviar el aviso de prueba.",
        503,
      );
    }
    return { active: true, publicKey };
  }
  const sub = data.subscription;
  const [saved] = await db
    .insert(devices)
    .values({ userId: actor.id, endpoint: sub.endpoint, ...sub.keys })
    .onConflictDoUpdate({
      target: devices.endpoint,
      set: sub.keys,
      setWhere: eq(devices.userId, actor.id),
    })
    .returning({ id: devices.id });
  if (!saved)
    throw new AppError(
      "DEVICE_IN_USE",
      "Este dispositivo ya está vinculado a otra cuenta. Desactivá los avisos desde esa cuenta primero.",
      409,
    );
  return { active: true, publicKey };
}

type Job = {
  count_id: string;
  device_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  attempts: number;
  date: string;
  phase: CountPhase;
  critical: number;
  missing: number;
  pending: boolean;
};
function message(job: Job) {
  const details = [
    job.pending ? "Revisá el stock inicial para aprobarlo." : "",
    job.critical
      ? job.critical === 1
        ? "1 desvío crítico."
        : job.critical + " desvíos críticos."
      : "",
    job.missing
      ? job.missing === 1
        ? "1 insumo sin contar."
        : job.missing + " insumos sin contar."
      : "",
  ].filter(Boolean);
  return JSON.stringify({
    id: job.count_id,
    date: job.date,
    phase: job.phase,
    title:
      job.phase === "closing"
        ? "Kybo · Cierre de inventario"
        : "Kybo · Apertura de inventario",
    body:
      details.join(" ") || "Control registrado. Abrí Kybo para ver el resumen.",
  });
}
export async function sendInventoryPush(
  subscription: PushSubscription,
  payload: string,
  keys: Keys,
) {
  await sendNotification(subscription, payload, {
    vapidDetails: { subject: "https://kybo-backoffice.vercel.app", ...keys },
    TTL: 3600,
    urgency: "high",
    timeout: 4000,
  });
}

export async function drainInventoryPush(
  db: AppDb,
  keys = vapid(),
  send = sendInventoryPush,
) {
  if (!keys) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    const jobs = await db.execute<Job>(sql`
   with picked as (
     select d.count_id,d.device_id from inventory_push_deliveries d
     join inventory_push_devices p on p.id=d.device_id
     join operational_users u on u.user_id=p.user_id and u.role='admin' and not u.disabled
     join ${counts} on ${counts.id}=d.count_id
     where d.sent_at is null and d.attempts<4 and d.next_attempt_at<=now() and ${notifyOwner}
     order by d.next_attempt_at limit 32 for update of d skip locked
   ), leased as (
     update inventory_push_deliveries d set attempts=attempts+1,next_attempt_at=now()+interval '40 seconds'
     from picked where d.count_id=picked.count_id and d.device_id=picked.device_id
     returning d.count_id,d.device_id,d.attempts
   )
   select l.*, p.endpoint,p.p256dh,p.auth,${counts.businessDate}::text as date,${counts.phase} as phase,
      coalesce(jsonb_array_length(${counts.criticalItems}),0) as critical,${notCounted} as missing,${pendingInitial} as pending
   from leased l join inventory_push_devices p on p.id=l.device_id
   join ${counts} on ${counts.id}=l.count_id`);
    if (!jobs.rows.length) return;
    const retry = await Promise.all(
      jobs.rows.map(async (job) => {
        const claim = and(
          eq(deliveries.countId, job.count_id),
          eq(deliveries.deviceId, job.device_id),
          eq(deliveries.attempts, job.attempts),
        );
        try {
          await send(
            {
              endpoint: job.endpoint,
              keys: { auth: job.auth, p256dh: job.p256dh },
            },
            message(job),
            keys,
          );
        } catch (error) {
          const code = (error as { statusCode?: number } | null)?.statusCode;
          if (code === 404 || code === 410) {
            await db.delete(devices).where(eq(devices.id, job.device_id));
            return false;
          }
          if (
            job.attempts < 4 &&
            (!code || code >= 500 || code === 408 || code === 429)
          ) {
            await db
              .update(deliveries)
              .set({
                nextAttemptAt: sql`now() + ${2 ** attempt} * interval '1 second'`,
              })
              .where(claim);
            return true;
          }
          await db.update(deliveries).set({ attempts: 4 }).where(claim);
          console.error(
            "No se pudo entregar un aviso de inventario.",
            code ?? "network",
          );
          return false;
        }
        await db
          .update(deliveries)
          .set({ sentAt: sql`now()` })
          .where(claim);
        return false;
      }),
    );
    if (retry.some(Boolean)) await delay(1000 * 2 ** attempt + 50);
    else if (jobs.rows.length < 32) return;
  }
}
