import { CountWorkspace } from "@/components/inventory-counts/count-workspace";
import { requireCountPageContext } from "@/components/inventory-counts/page-context";

export default async function DailyInventoryControlPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await requireCountPageContext();
  const query = await searchParams;
  return (
    <CountWorkspace
      {...context}
      initialSessionId={
        typeof query.sessionId === "string" ? query.sessionId : ""
      }
    />
  );
}
