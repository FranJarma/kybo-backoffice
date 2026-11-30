"use client";
import { useId, useRef, useState } from "react";
import { ChevronDown, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldCaption } from "@/components/ui/field-caption";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { LocatorFleet } from "@/modules/pickup/types";
import { locatorSelection } from "@/modules/pickup/selection";
import { LocatorGrid } from "./locator-grid";
export function LocatorPicker({
  value,
  onChange,
  disabled,
  fleet,
  issue,
  automatic = false,
  onAutomatic,
  surfaceClassName,
  compact = false,
}: {
  value: number | null;
  onChange: (number: number | null) => void;
  disabled: boolean;
  fleet?: LocatorFleet;
  issue: string;
  automatic?: boolean;
  onAutomatic?: () => void;
  surfaceClassName?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  function closeInline() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  if (compact) {
    const label =
      value !== null
        ? `Localizador ${value}`
        : !fleet
          ? "Localizador automático"
          : "Sin localizador";
    return (
      <>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          className="pos-setup-locator-trigger"
          disabled={disabled || !fleet}
          aria-label={`${label}${automatic ? " · Automático" : ""} · Cambiar`}
          aria-expanded={open}
          aria-controls={panelId}
          aria-describedby={`${panelId}-hint`}
          onClick={() => setOpen((value) => !value)}
        >
          <Radio size={17} aria-hidden="true" />
          <span className="pos-locator-label">{label}</span>
          <span className="pos-locator-label-short" aria-hidden="true">
            {value !== null
              ? `Loc. ${value}`
              : automatic
                ? "Automático"
                : "Sin loc."}
          </span>
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
        <span id={`${panelId}-hint`} className="sr-only">
          {automatic
            ? "Asignación automática. Se confirma al guardar el pedido."
            : "Asignación manual. Se reserva al guardar el pedido."}
        </span>
        {open && (
          <section
            id={panelId}
            className="pos-setup-details pos-locator-details"
            aria-label="Localizador del pedido"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold">Localizador del pedido</h3>
              <Button type="button" variant="ghost" onClick={closeInline}>
                Listo
              </Button>
            </div>
            <p className="text-sm text-muted">
              Elegí el equipo que entregarás. Se reserva al guardar el pedido.
            </p>
            <LocatorChoices
              value={value}
              fleet={fleet}
              automatic={automatic}
              onAutomatic={
                onAutomatic
                  ? () => {
                      onAutomatic();
                      closeInline();
                    }
                  : undefined
              }
              onChange={(number) => {
                onChange(number);
                closeInline();
              }}
              disabled={disabled}
            />
          </section>
        )}
        {issue && (
          <p role="status" className="pos-setup-details text-sm text-muted">
            {issue}
          </p>
        )}
      </>
    );
  }
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs font-semibold text-brand">
        <FieldCaption
          required={
            !automatic && !!fleet && locatorSelection(fleet, null).required
          }
          optional={
            !automatic && !!fleet && !locatorSelection(fleet, null).required
          }
        >
          Localizador
        </FieldCaption>
      </p>
      <Button
        type="button"
        variant="outline"
        className={`min-h-12 w-full gap-2 whitespace-normal rounded-lg px-3 py-1 text-xs leading-5 shadow-none sm:text-sm ${value !== null ? "border-orange-300 bg-orange-50/40 hover:bg-orange-50" : "border-line bg-white"}`}
        disabled={disabled || !fleet}
        onClick={() => setOpen(true)}
      >
        <Radio className="size-5 shrink-0" aria-hidden="true" />
        <span>
          {automatic ? (
            !fleet ? (
              "Se asigna al confirmar"
            ) : value === null ? (
              "Sin localizadores disponibles"
            ) : (
              <>
                <span className="block">Localizador {value}</span>
                <span className="block text-xs font-medium">
                  Automático · Cambiar
                </span>
              </>
            )
          ) : value === null ? (
            !fleet ? (
              "Consultando localizadores…"
            ) : locatorSelection(fleet, null).required ? (
              "Elegir localizador · Obligatorio"
            ) : (
              "Sin localizador · No hay disponibles"
            )
          ) : (
            `Localizador ${value} · Cambiar`
          )}
        </span>
      </Button>
      {automatic && value !== null && (
        <p className="mt-1 text-[11px] leading-snug text-muted">
          Se confirma al guardar el pedido.
        </p>
      )}
      {issue && (
        <p
          role="status"
          className="mb-3 text-xs leading-relaxed text-muted-foreground"
        >
          {issue}
        </p>
      )}
      {open && (
        <PickerDialog
          surfaceClassName={surfaceClassName}
          value={value}
          fleet={fleet}
          issue={issue}
          automatic={automatic}
          onAutomatic={
            onAutomatic
              ? () => {
                  onAutomatic();
                  setOpen(false);
                }
              : undefined
          }
          onClose={() => setOpen(false)}
          onChange={(number) => {
            onChange(number);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}
function PickerDialog({
  value,
  fleet,
  issue,
  onClose,
  onChange,
  automatic,
  onAutomatic,
  surfaceClassName,
}: {
  value: number | null;
  fleet?: LocatorFleet;
  issue: string;
  onClose: () => void;
  onChange: (number: number | null) => void;
  automatic: boolean;
  onAutomatic?: () => void;
  surfaceClassName?: string;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-pickup-controls
        className={cn(
          "max-h-[90dvh] overflow-y-auto sm:max-w-md",
          surfaceClassName,
        )}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Radio className="size-5 shrink-0" aria-hidden="true" />
            Localizador del pedido
          </DialogTitle>
          <DialogDescription>
            Elegí el equipo que entregarás. Se reserva al guardar el pedido.
          </DialogDescription>
        </DialogHeader>
        {issue && <p className="text-sm text-muted-foreground">{issue}</p>}
        <LocatorChoices
          value={value}
          fleet={fleet}
          automatic={automatic}
          onAutomatic={onAutomatic}
          onChange={onChange}
        />
      </DialogContent>
    </Dialog>
  );
}

function LocatorChoices({
  value,
  fleet,
  automatic,
  onAutomatic,
  onChange,
  disabled = false,
}: {
  value: number | null;
  fleet?: LocatorFleet;
  automatic: boolean;
  onAutomatic?: () => void;
  onChange: (number: number | null) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {onAutomatic && (
        <Button
          type="button"
          variant="outline"
          className={`min-h-12 border-orange-300 ${automatic ? "bg-orange-50" : "bg-white"}`}
          disabled={disabled}
          onClick={onAutomatic}
        >
          <Radio className="size-4" aria-hidden="true" />
          {automatic
            ? "Mantener asignación automática"
            : "Volver a asignación automática"}
        </Button>
      )}
      <LocatorGrid
        fleet={fleet}
        requireWhenAvailable
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
      <p className="text-xs text-muted">
        {fleet && !locatorSelection(fleet, null).required
          ? "Todos están ocupados. Podés registrar este pedido sin localizador. "
          : "La selección es obligatoria mientras haya equipos disponibles. "}
        Los ocupados se liberan al confirmar su devolución.
      </p>
    </>
  );
}
