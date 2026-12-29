"use client";
import { useGuardedSelection } from "@/components/ui/use-guarded-selection";
import { workspaceRecord } from "@/lib/workspace-query";
import { useQueryState, useUrlQuery } from "@/components/ui/use-query-state";
import { queryEnum } from "@/lib/query-state";
import { useVisitedTabs } from "@/components/ui/use-visited-tabs";
import { useCallback, useState } from "react";
import Link from "next/link";
import { Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { PurchaseOrdersManager } from "./purchase-orders-manager";
import { PurchasesManager } from "./purchases-manager";
import { PurchaseNeeds } from "./purchase-needs";
import { SupplierAccounts } from "./supplier-accounts";
import type { PurchaseSeed } from "@/modules/supply-alerts/presentation";
export function PurchasesWorkspace({
  actorId,
  branchId,
  canCost = false,
  timeZone,
  initialLines,
  initialConfigurationId,
  initialNotice,
}: {
  actorId: string;
  branchId?: string;
  canCost?: boolean;
  timeZone: string;
  initialLines?: PurchaseSeed[];
  initialConfigurationId?: string;
  initialNotice?: string;
}) {
  const { query, updateQuery } = useUrlQuery();
  const order = workspaceRecord(query.get("order"));
  const requestedOrder = order === "new" ? null : order;
  const [requestedTab, setTab] = useQueryState(
      "selectedTab",
      queryEnum<string>(
        ["needs", "orders", "receipts", "accounts"],
        requestedOrder ||
          initialLines?.some((line) => line.itemId === query.get("item"))
          ? "orders"
          : "needs",
      ),
    ),
    [draft, setDraft] = useState<PurchaseSeed[] | undefined>(undefined),
    [sequence, setSequence] = useState(0),
    [busy, setBusy] = useState({
      needs: false,
      orders: false,
      receipts: false,
      accounts: false,
    });
  const locked = Object.values(busy).some(Boolean);
  const tab = useGuardedSelection(requestedTab, locked);
  const visited = useVisitedTabs(tab);
  const needsBusy = useCallback(
    (value: boolean) =>
      setBusy((old) => (old.needs === value ? old : { ...old, needs: value })),
    [],
  );
  const ordersBusy = useCallback(
    (value: boolean) =>
      setBusy((old) =>
        old.orders === value ? old : { ...old, orders: value },
      ),
    [],
  );
  const receiptsBusy = useCallback(
    (value: boolean) =>
      setBusy((old) =>
        old.receipts === value ? old : { ...old, receipts: value },
      ),
    [],
  );
  const accountBusy = useCallback(
    (value: boolean) =>
      setBusy((old) =>
        old.accounts === value ? old : { ...old, accounts: value },
      ),
    [],
  );
  const prepare = useCallback(
    (lines: PurchaseSeed[]) => {
      setDraft(lines);
      setSequence((n) => n + 1);
      updateQuery({ selectedTab: "orders", order: null, item: null });
    },
    [updateQuery],
  );
  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8 text-brand">
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Compras</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Organizá lo que falta pedir y acompañá cada entrega.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {canCost && !locked && (
            <Button variant="outline" asChild>
              <Link href="/products/ingredients/costs?view=imports">
                Pedidos de Bolivia
              </Link>
            </Button>
          )}
          {canCost && !locked && (
            <Button variant="outline" asChild>
              <Link href="/finance/costing?view=invoices">
                Facturas y gastos
              </Link>
            </Button>
          )}
          {locked ? (
            <Button variant="outline" className="min-h-12" disabled>
              <Settings2 className="size-4" />
              Configurar insumos
            </Button>
          ) : (
            <Button variant="outline" className="min-h-12" asChild>
              <Link href="/inventory/items" prefetch={false}>
                <Settings2 className="size-4" />
                Configurar insumos
              </Link>
            </Button>
          )}
          <Button
            className="min-h-12"
            disabled={locked}
            onClick={() => prepare([])}
          >
            <Plus className="size-4" />
            Nuevo pedido
          </Button>
        </div>
      </header>
      <Tabs.Root
        value={tab}
        className="space-y-6"
        onValueChange={(id) => {
          if (locked) return;
          setTab(id);
        }}
      >
        <Tabs.List
          aria-label="Compras"
          className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-2 max-sm:gap-y-0"
        >
          {[
            ["needs", "Para comprar"],
            ["orders", "Pedidos"],
            ["receipts", "Recepciones"],
            ["accounts", "Cuentas corrientes"],
          ].map(([id, label]) => (
            <Tabs.Trigger
              key={id}
              value={id}
              disabled={locked}
              className="max-sm:justify-center max-sm:whitespace-normal max-sm:text-center max-sm:text-xs"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {initialNotice && (
          <p role="status" className="rounded-lg bg-blue-50 p-4 text-sm">
            {initialNotice}
          </p>
        )}
        {visited.has("needs") && (
          <Tabs.Content
            value="needs"
            forceMount
            hidden={tab !== "needs"}
            className="space-y-6"
          >
            <PurchaseNeeds
              active={tab === "needs"}
              actorId={actorId}
              timeZone={timeZone}
              onPrepare={prepare}
              initialConfigurationId={initialConfigurationId}
              onBusy={needsBusy}
            />
          </Tabs.Content>
        )}
        {visited.has("orders") && (
          <Tabs.Content
            value="orders"
            forceMount
            hidden={tab !== "orders"}
            className="space-y-6"
          >
            <PurchaseOrdersManager
              active={tab === "orders"}
              key={`orders:${sequence}`}
              actorId={actorId}
              timeZone={timeZone}
              initialDraft={draft}
              seedLines={initialLines}
              embedded
              onBusy={ordersBusy}
            />
          </Tabs.Content>
        )}
        {visited.has("accounts") && (
          <Tabs.Content value="accounts" forceMount hidden={tab !== "accounts"}>
            <SupplierAccounts
              key={branchId}
              branchId={branchId}
              active={tab === "accounts"}
              onBusy={accountBusy}
            />
          </Tabs.Content>
        )}
        {visited.has("receipts") && (
          <Tabs.Content
            value="receipts"
            forceMount
            hidden={tab !== "receipts"}
            className="space-y-6"
          >
            <PurchasesManager
              active={tab === "receipts"}
              actorId={actorId}
              timeZone={timeZone}
              embedded
              onBusy={receiptsBusy}
            />
          </Tabs.Content>
        )}
      </Tabs.Root>
    </div>
  );
}
