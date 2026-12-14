import { CountClientError } from "./capture-state";

/** Neutral identity check shared by capture and owner clients. No review DTOs. */
export async function assertCountIdentity(
  actorId: string,
  branchId: string,
  role: "admin" | "manager",
  signal?: AbortSignal,
) {
  try {
    const session = await fetch("/api/auth/get-session", {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
    if (!session.ok)
      throw new CountClientError(
        session.status === 401 || session.status === 403
          ? "forbidden"
          : "unavailable",
      );
    const account = await session.json();
    if (account?.user?.id !== actorId) throw new CountClientError("forbidden");
    const response = await fetch("/api/branches/current", {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
    if (!response.ok)
      throw new CountClientError(
        [401, 403, 404].includes(response.status) ? "forbidden" : "unavailable",
      );
    const current = await response.json();
    if (current?.branch?.id !== branchId || current?.role !== role)
      throw new CountClientError("forbidden");
  } catch (error) {
    if (error instanceof CountClientError) throw error;
    throw new CountClientError("offline");
  }
}
