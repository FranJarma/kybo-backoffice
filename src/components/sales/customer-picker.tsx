"use client";
import { useEffect, useId, useRef, useState } from "react";
import { UserRound, UserRoundPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { Input } from "@/components/ui/input";
import { FieldCaption } from "@/components/ui/field-caption";
import { getJson } from "@/components/inventory/shared";
import type { SaleLookup } from "@/modules/sales/types";

export function CustomerPicker({
  id,
  name,
  email,
  issue,
  disabled,
  onChange,
  compact = false,
}: {
  id: string;
  name: string;
  email: string;
  disabled: boolean;
  issue: string;
  onChange: (id: string, name: string, email: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const expanded = !compact || open || !!issue;
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<SaleLookup["rows"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    if (compact && open) panel.current?.querySelector("input")?.focus();
  }, [compact, open]);
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    const timer = setTimeout(
      () => {
        setLoading(true);
        getJson<SaleLookup>(
          `/api/sales/lookup?kind=customers&sort=name&q=${encodeURIComponent(query)}`,
        )
          .then((result) => {
            if (live) {
              setRows(result.rows);
              setError("");
            }
          })
          .catch(() => {
            if (live)
              setError(
                "No pudimos buscar clientes. Podés escribir su nombre; lo verificaremos al guardar.",
              );
          })
          .finally(() => {
            if (live) setLoading(false);
          });
      },
      query ? 150 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, expanded]);
  return (
    <>
      {compact && (
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          className="pos-setup-customer-trigger"
          disabled={disabled}
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={
            name ? `Cliente: ${name}. Editar cliente` : "Agregar cliente"
          }
          onClick={() => setOpen((value) => !value)}
        >
          <UserRoundPlus size={17} aria-hidden="true" />
          <span>{name || "Cliente"}</span>
        </Button>
      )}
      {expanded && (
        <div
          ref={panel}
          id={panelId}
          className={
            compact ? "pos-setup-details pos-customer-details" : "min-w-0"
          }
        >
          <label
            htmlFor="pos-customer"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-brand"
          >
            <UserRound className="size-3.5" aria-hidden="true" />
            <FieldCaption optional>Cliente</FieldCaption>
          </label>
          <SearchCombobox
            createLabel="Nuevo cliente:"
            id="pos-customer"
            label="Cliente"
            value={id || (name ? "__new__" : "")}
            selectedLabel={name}
            options={rows.map((row) => ({
              id: row.id,
              name: row.name,
              description: row.email,
            }))}
            loading={loading}
            disabled={disabled}
            placeholder="Buscar cliente o escribir nombre…"
            maxLength={160}
            inputClassName={`min-h-12 bg-white text-sm ${name.trim() ? "border-orange-300 bg-orange-50/40" : "border-line"}`}
            commitOnBlur
            selectExactOnBlur={false}
            onSearch={setQuery}
            onTextChange={(text) =>
              onChange("", text, id || !text.trim() ? "" : email)
            }
            onCreate={(text) => onChange("", text, id ? "" : email)}
            onChange={(value) => {
              const selected = rows.find((row) => row.id === value);
              onChange(value, selected?.name ?? "", "");
            }}
          />
          {!id && name.trim() && (
            <div className="mt-2">
              <label
                htmlFor="pos-customer-email"
                className="mb-1 block text-xs text-muted"
              >
                <FieldCaption optional>Email del cliente</FieldCaption>
              </label>
              <Input
                id="pos-customer-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                placeholder="nombre@ejemplo.com"
                className="min-h-11 bg-white text-sm"
                value={email}
                disabled={disabled}
                aria-invalid={!!issue}
                aria-describedby={
                  issue ? "pos-customer-email-issue" : undefined
                }
                onChange={(event) => onChange("", name, event.target.value)}
              />
            </div>
          )}
          {issue && (
            <p
              id="pos-customer-email-issue"
              role="status"
              className="mt-1 text-xs text-red-600"
            >
              {issue}
            </p>
          )}
          {error && (
            <p role="status" className="mt-1 text-xs text-muted">
              {error}
            </p>
          )}
          {compact && (
            <Button
              type="button"
              variant="ghost"
              disabled={disabled || !!issue}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              Listo
            </Button>
          )}
        </div>
      )}
    </>
  );
}
