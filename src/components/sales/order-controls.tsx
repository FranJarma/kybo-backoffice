"use client";
import { Select } from "@/components/ui/select";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  Armchair,
  Bike,
  ChevronDown,
  ShoppingBag,
  Store,
  Utensils,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import type { SaleChannel, SaleOrigin, TableView } from "@/modules/sales/types";
import { Control, selectClass } from "./shared";

export function OrderControls({
  origin,
  fulfillment,
  locked,
  originLocked,
  onOriginChange,
  onFulfillmentChange,
  actions,
  details,
}: {
  origin: SaleOrigin;
  fulfillment: string;
  locked: boolean;
  originLocked: boolean;
  onOriginChange: (origin: SaleOrigin) => void;
  onFulfillmentChange: (value: string) => void;
  actions: ReactNode;
  details?: ReactNode;
}) {
  const forms =
    origin === "delivery"
      ? [
          { value: "delivery", label: "Envío", icon: Bike },
          { value: "pickup", label: "Retiro en el local", icon: ShoppingBag },
        ]
      : origin === "table"
        ? [{ value: "dine_in", label: "En el local", icon: Utensils }]
        : [
            { value: "takeaway", label: "Para llevar", icon: ShoppingBag },
            { value: "dine_in", label: "En el local", icon: Utensils },
          ];
  const origins = [
    { value: "counter", label: "Mostrador", icon: Store },
    { value: "table", label: "Mesa", icon: Armchair },
    { value: "delivery", label: "Delivery", icon: Bike },
  ] as const;
  const OriginIcon = origins.find((item) => item.value === origin)!.icon;
  const FulfillmentIcon =
    forms.find((item) => item.value === fulfillment)?.icon ?? ShoppingBag;
  return (
    <section data-pos-order-setup className="pos-order-setup">
      <fieldset className="pos-setup-choice">
        <legend className="sr-only">Lugar de consumo</legend>
        <label className="pos-setup-select pos-setup-origin">
          <OriginIcon size={17} aria-hidden="true" />
          <Select
            aria-label="Lugar de consumo"
            value={origin}
            disabled={locked || originLocked}
            onChange={(event) =>
              onOriginChange(event.target.value as SaleOrigin)
            }
          >
            {origins.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </fieldset>
      <fieldset className="pos-setup-choice">
        <legend className="sr-only">Forma de consumo</legend>
        <label className="pos-setup-select">
          <FulfillmentIcon size={17} aria-hidden="true" />
          <Select
            aria-label="Forma de consumo"
            value={fulfillment}
            disabled={locked || origin === "table"}
            onChange={(event) => onFulfillmentChange(event.target.value)}
          >
            {forms.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
          <ChevronDown size={14} aria-hidden="true" />
        </label>
      </fieldset>
      {actions}
      {details}
    </section>
  );
}

export function OrderFulfillmentFields({
  origin,
  fulfillment,
  channel,
  externalId,
  tableId,
  tables,
  selectedTable,
  locked,
  originLocked,
  onChannelChange,
  onExternalIdChange,
  onTableChange,
  onOpenAccount,
}: {
  origin: SaleOrigin;
  fulfillment: string;
  channel: SaleChannel;
  externalId: string;
  tableId: string;
  tables: TableView[];
  selectedTable?: TableView;
  locked: boolean;
  originLocked: boolean;
  onChannelChange: (channel: SaleChannel) => void;
  onExternalIdChange: (externalId: string) => void;
  onTableChange: (tableId: string) => void;
  onOpenAccount: (saleId: string) => void;
}) {
  if (origin === "counter" && fulfillment !== "dine_in") return null;

  const requiresTable = origin === "table";
  const accountId = requiresTable ? selectedTable?.saleId : null;
  return (
    <div className="col-span-full grid gap-x-3 gap-y-2 border-t border-line pt-2 sm:grid-cols-2">
      {origin === "delivery" ? (
        <>
          <Control label="Plataforma" required>
            <Select
              required
              value={channel}
              disabled={locked || originLocked}
              className={selectClass}
              onChange={(event) =>
                onChannelChange(event.target.value as SaleChannel)
              }
            >
              <option value="pedidosya">PedidosYa</option>
              <option value="ubereats">Uber Eats</option>
            </Select>
          </Control>
          <Control label="Número del pedido externo" required>
            <Input
              required
              value={externalId}
              disabled={locked}
              maxLength={80}
              placeholder="Ej. 2280061098"
              onChange={(event) => onExternalIdChange(event.target.value)}
            />
          </Control>
        </>
      ) : (
        <Control
          label={requiresTable ? "Mesa" : "Mesa de consumo"}
          required={requiresTable}
          optional={!requiresTable}
        >
          <Select
            required={requiresTable}
            className={selectClass}
            disabled={locked || (requiresTable && originLocked)}
            value={tableId}
            onChange={(event) => onTableChange(event.target.value)}
          >
            <option value="">
              {requiresTable ? "Seleccionar mesa" : "Sin mesa asociada"}
            </option>
            {tables.map((table) => (
              <option key={table.id} value={table.id}>
                {table.name}
                {requiresTable && table.saleId ? " · Cuenta abierta" : ""}
              </option>
            ))}
          </Select>
        </Control>
      )}
      {accountId && (
        <p className="text-sm text-amber-800 sm:col-span-2">
          Esta mesa ya tiene una cuenta.{" "}
          <Link
            className="inline-flex min-h-11 min-w-11 items-center rounded-sm font-bold underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            href={`/sales?account=${accountId}`}
            onClick={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              )
                return;

              event.preventDefault();
              onOpenAccount(accountId);
            }}
          >
            Abrir venta #{selectedTable?.saleNumber}
          </Link>
        </p>
      )}
    </div>
  );
}
