"use client";
import { useQueryState } from "@/components/ui/use-query-state";
import { queryFlag } from "@/lib/workspace-query";
import { Select } from "@/components/ui/select";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldCaption } from "@/components/ui/field-caption";
import { OperationAlert } from "@/components/ui/operation-alert";
import { useErrorFeedback } from "@/components/ui/use-error-feedback";
import {
  date,
  getJson,
  money,
  quantity,
  SearchSelect,
  today,
  useOperation,
} from "@/components/inventory/shared";
import type { ItemSourcing } from "@/modules/sourcing/service";
import type { SourcingInput } from "@/modules/sourcing/validation";
import { presentationQuantity } from "@/modules/sourcing/quantities";
import { entryUnits, baseUnit } from "@/modules/catalog/entry-units";

type Mode = "link" | "presentation" | "quote" | null;
export function ItemSuppliersTab({
  itemId,
  revision,
  actorId,
  onBusy,
}: {
  itemId: string;
  revision: number;
  actorId: string;
  onBusy: (busy: boolean) => void;
}) {
  const [data, setData] = useState<ItemSourcing | null>(null);
  const [error, setError, errorAttempt] = useErrorFeedback();
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>(null);
  const [supplierId, setSupplierId] = useState("");
  const [presentationId, setPresentationId] = useState("");
  const [editingPack, setEditingPack] = useState<
    ItemSourcing["presentations"][number] | null
  >(null);
  const [quotePack, setQuotePack] = useState<
    ItemSourcing["presentations"][number] | null
  >(null);
  const [name, setName] = useState("");
  const [units, setUnits] = useState("1");
  const [content, setContent] = useState("1");
  const [unit, setUnit] = useState<"l" | "ml" | "kg" | "g" | "unit">("ml");
  const [price, setPrice] = useState("");
  const [quotedOn, setQuotedOn] = useState(today);
  const [validUntil, setValidUntil] = useState("");
  const [leadTime, setLeadTime] = useState("");
  const [minimum, setMinimum] = useState("1");
  const [notice, setNotice] = useState("");
  const [showRemoved, setShowRemoved] = useQueryState(
    "showRemoved",
    queryFlag(),
  );
  const [changingPresentation, setChangingPresentation] = useState(false);
  const formId = useId();
  const url = `/api/items/${itemId}/suppliers`;
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getJson<ItemSourcing>(url));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No pudimos cargar los proveedores.",
      );
    } finally {
      setLoading(false);
    }
  }, [url, setError]);
  useEffect(() => {
    let live = true;
    getJson<ItemSourcing>(url)
      .then((result) => {
        if (live) {
          setData(result);
          setError("");
        }
      })
      .catch((e) => {
        if (live)
          setError(
            e instanceof Error
              ? e.message
              : "No pudimos cargar los proveedores.",
          );
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [url, revision, setError]);
  const success = useCallback(() => {
    setMode(null);
    setNotice("Guardado. El stock y su costo no cambiaron.");
    void load();
  }, [load]);
  const operation = useOperation<SourcingInput>(
    actorId,
    "item-sourcing",
    success,
  );
  useEffect(() => {
    onBusy(operation.busy || operation.uncertain || changingPresentation);
    return () => onBusy(false);
  }, [onBusy, operation.busy, operation.uncertain, changingPresentation]);
  const locked = operation.locked || loading || changingPresentation;
  const canEdit = !!data && !data.item.archived && data.item.purchasable;
  const pack = quotePack;
  async function togglePresentation(p: ItemSourcing["presentations"][number]) {
    if (locked || !canEdit || mode !== null) return;
    setChangingPresentation(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/catalog/presentations/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: p.revision, archived: !p.archived }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(
          result.error ?? "No pudimos actualizar la presentación.",
        );
      await load();
      setNotice(
        p.archived
          ? "Presentación restaurada. Ya podés volver a usarla."
          : "Presentación eliminada de las activas. Las compras y el historial se conservaron. Podés restaurarla desde Ver eliminadas.",
      );
    } catch (e) {
      await load();
      setError(
        e instanceof Error
          ? e.message
          : "No pudimos confirmar el cambio. Revisá el estado de la presentación antes de reintentar.",
      );
    } finally {
      setChangingPresentation(false);
    }
  }
  function start(next: Mode, vendor = "", packId = "") {
    setEditingPack(null);
    setMode(next);
    setSupplierId(vendor);
    setPresentationId(packId);
    setQuotePack(data?.presentations.find((p) => p.id === packId) ?? null);
    setError("");
    setNotice("");
    operation.clearError();
    setName("");
    setUnits("1");
    setContent("1");
    setUnit(
      data?.item.baseUnit === "ml"
        ? "l"
        : data?.item.baseUnit === "g"
          ? "kg"
          : "unit",
    );
    setPrice("");
    setQuotedOn(today());
    setValidUntil("");
    setLeadTime("");
    setMinimum("1");
  }
  function editPresentation(p: ItemSourcing["presentations"][number]) {
    start("presentation", p.supplierId, p.id);
    setEditingPack(p);
    setName(p.name);
    setContent(p.baseQuantity.replace(".", ","));
    setUnit(data!.item.baseUnit as typeof unit);
    requestAnimationFrame(() => {
      const form = document.getElementById(formId);
      form?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      form
        ?.querySelector<HTMLInputElement>("input")
        ?.focus({ preventScroll: true });
    });
  }
  async function savePresentation(p: ItemSourcing["presentations"][number]) {
    setChangingPresentation(true);
    try {
      const response = await fetch(`/api/catalog/presentations/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: p.revision,
          name,
          supplierId: p.supplierId,
          itemId,
          baseQuantity: presentationQuantity("1", content, unit).replace(
            ".",
            ",",
          ),
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "No pudimos guardar la presentación.");
      setMode(null);
      setEditingPack(null);
      await load();
      setNotice(
        "Presentación actualizada. Las compras y el stock no cambiaron. Si modificaste el contenido, registrá un nuevo precio.",
      );
    } catch (e) {
      await load();
      setError(
        e instanceof Error
          ? e.message
          : "No pudimos confirmar el cambio. Cancelá y revisá la presentación antes de reintentar.",
      );
    } finally {
      setChangingPresentation(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || !canEdit || !mode) return;
    setError("");
    const requestId = crypto.randomUUID();
    if (mode === "link")
      operation.submit(url, { action: mode, requestId, supplierId });
    else if (mode === "presentation") {
      try {
        presentationQuantity(units, content, unit);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Revisá el contenido.");
        return;
      }
      if (editingPack) {
        void savePresentation(editingPack);
        return;
      }
      operation.submit(url, {
        action: mode,
        requestId,
        supplierId,
        name,
        unitsPerPack: units,
        contentPerUnit: content,
        unit,
      });
    } else if (pack) {
      if (
        data?.presentations.find((p) => p.id === pack.id)?.revision !==
        pack.revision
      ) {
        setError(
          "La presentación cambió mientras cargabas el precio. Cancelá esta carga y volvé a registrar el precio para el nuevo contenido.",
        );
        return;
      }
      operation.submit(url, {
        action: mode,
        requestId,
        presentationId,
        revision: pack.revision,
        price,
        quotedOn,
        validUntil: validUntil || null,
        leadTimeDays: leadTime === "" ? null : Number(leadTime),
        minimumPacks: Number(minimum),
      });
    }
  }
  let preview = "";
  if (mode === "presentation") {
    try {
      preview = quantity(
        presentationQuantity(units, content, unit),
        data?.item.baseUnit,
      );
    } catch {
      /* An incomplete input has no preview. */
    }
  }
  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    type = "text",
    required = true,
    hint?: string,
  ) => (
    <label className="block min-w-0 space-y-2 text-sm font-medium text-brand">
      <FieldCaption required={required} optional={!required}>
        {label}
      </FieldCaption>
      <Input
        type={type}
        value={value}
        onChange={(e) => change(e.target.value)}
        onInput={
          type === "date" ? (e) => change(e.currentTarget.value) : undefined
        }
        required={required}
        inputMode={
          type === "text" && label !== "Nombre de la presentación"
            ? "decimal"
            : undefined
        }
      />
      {hint && (
        <span className="block text-xs font-normal leading-relaxed text-muted">
          {hint}
        </span>
      )}
    </label>
  );
  return (
    <div className="catalog-scroll-region min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-2 pt-2 pb-3 [scrollbar-gutter:stable]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-lg text-sm leading-relaxed text-muted">
          Vinculá todos los proveedores que venden este ingrediente. Podés
          cargar sus precios más adelante; no necesitan una cuenta en Kybo.
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={locked || !canEdit || mode !== null}
          onClick={() => start("link")}
        >
          <Plus className="size-4" /> Vincular proveedor
        </Button>
      </div>
      {loading && (
        <p role="status" className="text-sm text-muted">
          Cargando proveedores…
        </p>
      )}
      {!!data?.presentations.some((p) => p.archived) && (
        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={showRemoved}
            onChange={(e) => setShowRemoved(e.target.checked)}
          />
          Ver eliminadas
        </label>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}
      <OperationAlert
        title="No pudimos completar la operación con proveedores"
        message={error || operation.error}
        eventKey={error ? errorAttempt : operation.errorAttempt}
        tone="error"
      />
      {(error || operation.error) && !operation.uncertain && (
        <Button
          type="button"
          variant="outline"
          onClick={() => void load()}
          disabled={locked}
        >
          Recargar datos
        </Button>
      )}
      {operation.uncertain && (
        <Button
          type="button"
          variant="outline"
          disabled={operation.busy}
          onClick={operation.retry}
        >
          Reintentar el mismo envío
        </Button>
      )}
      {data && !canEdit && (
        <p className="text-sm text-muted">
          Para agregar proveedores, el ingrediente debe estar activo y marcado
          como comprado a proveedores.
        </p>
      )}
      {mode && (
        <form
          id={formId}
          onSubmit={submit}
          className="space-y-5 rounded-xl border border-blue-200 bg-blue-50/30 p-5 sm:p-6"
        >
          <h3 className="font-semibold text-brand">
            {mode === "link"
              ? "Vincular proveedor"
              : mode === "presentation"
                ? editingPack
                  ? "Editar presentación de compra"
                  : "Nueva presentación de compra"
                : `Registrar precio · ${pack?.name ?? ""}`}
          </h3>
          <fieldset
            disabled={locked}
            className="grid gap-x-6 gap-y-5 sm:grid-cols-2"
          >
            {mode === "link" ? (
              <div className="space-y-3 sm:col-span-2">
                <SearchSelect
                  entity="suppliers"
                  label="Proveedor"
                  value={supplierId}
                  onChange={setSupplierId}
                  references={{ unlinkedItemId: itemId }}
                  filter={(r) => !data?.suppliers.some((s) => s.id === r.id)}
                  required
                />
                <p className="text-xs text-muted">
                  Si aún no existe,{" "}
                  <Link
                    className="text-blue underline"
                    href="/inventory/suppliers"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    crealo en Proveedores
                  </Link>{" "}
                  y buscá su nombre aquí.
                </p>
              </div>
            ) : mode === "presentation" ? (
              <>
                <div className="sm:col-span-2">
                  {field(
                    "Nombre de la presentación",
                    name,
                    setName,
                    "text",
                    true,
                    "Por ejemplo: Caja de 12 leches de 1 litro.",
                  )}
                </div>
                {!editingPack &&
                  field(
                    "Envases por presentación",
                    units,
                    setUnits,
                    "text",
                    true,
                    "Caja de 12: ingresá 12. Envase individual: ingresá 1.",
                  )}
                {field(
                  editingPack
                    ? "Contenido total de la presentación"
                    : "Contenido de cada envase",
                  content,
                  setContent,
                )}
                {editingPack && (
                  <p className="text-sm text-muted sm:col-span-2">
                    Indicá el contenido completo de la caja, botella o paquete.
                    Las compras anteriores se conservan; si cambia el contenido,
                    deberás registrar un nuevo precio.
                  </p>
                )}
                <label className="space-y-2 text-sm font-medium text-brand">
                  <FieldCaption required>Unidad del contenido</FieldCaption>
                  <Select
                    required
                    className="form-control"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as typeof unit)}
                  >
                    {entryUnits
                      .filter((u) => baseUnit(u.value) === data?.item.baseUnit)
                      .map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                  </Select>
                </label>
                <p
                  aria-live="polite"
                  className="self-end rounded-lg bg-white p-3 text-sm text-brand"
                >
                  Contenido total:{" "}
                  <strong>{preview || "Completá las cantidades"}</strong>
                </p>
              </>
            ) : (
              <>
                {field(
                  "Precio final por presentación (ARS)",
                  price,
                  setPrice,
                  "text",
                  true,
                  "Incluí impuestos. No incluyas flete. Usá coma para decimales.",
                )}
                {field("Fecha del precio", quotedOn, setQuotedOn, "date")}
                {field(
                  "Válido hasta",
                  validUntil,
                  setValidUntil,
                  "date",
                  false,
                  "Dejá vacío si el proveedor no indicó una vigencia.",
                )}
                {field(
                  "Plazo de entrega (días)",
                  leadTime,
                  setLeadTime,
                  "number",
                  false,
                )}
                {field(
                  "Compra mínima (presentaciones)",
                  minimum,
                  setMinimum,
                  "number",
                )}
              </>
            )}
          </fieldset>
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={locked}
              onClick={() => setMode(null)}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={locked}>
              {operation.busy || changingPresentation
                ? "Guardando…"
                : mode === "link"
                  ? "Vincular"
                  : "Guardar"}
            </Button>
          </div>
        </form>
      )}
      {data && !loading && data.suppliers.length === 0 && !mode && (
        <div className="rounded-xl border border-dashed border-line px-6 py-10 text-center">
          <Truck className="mx-auto mb-3 size-7 text-blue" />
          <h3 className="font-semibold text-brand">
            ¿A quién le comprás este ingrediente?
          </h3>
          <p className="mt-2 text-sm text-muted">
            Vinculá uno o varios proveedores para organizar las presentaciones y
            comparar sus precios.
          </p>
        </div>
      )}
      {data?.suppliers.map((vendor) => (
        <section
          key={vendor.id}
          className="overflow-hidden rounded-xl border border-line"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4">
            <h3 className="font-semibold text-brand">
              {vendor.name}
              {vendor.archived && (
                <span className="ml-2 text-xs text-muted">Archivado</span>
              )}
            </h3>
            <Button
              type="button"
              variant="outline"
              disabled={locked || !canEdit || vendor.archived || mode !== null}
              onClick={() => start("presentation", vendor.id)}
            >
              <Plus className="size-4" /> Agregar presentación
            </Button>
          </div>
          <div className="divide-y divide-line">
            {!data.presentations.some(
              (p) => p.supplierId === vendor.id && !p.archived,
            ) && (
              <p className="p-4 text-sm text-muted">
                Proveedor vinculado. No hay presentaciones activas.
              </p>
            )}
            {data.presentations
              .filter(
                (p) =>
                  p.supplierId === vendor.id && (showRemoved || !p.archived),
              )
              .map((p) => (
                <div key={p.id} className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="font-medium text-brand">
                        {p.name}
                        {p.archived && " · Eliminada"}
                      </h4>
                      <p className="mt-1 text-xs text-muted">
                        {quantity(p.baseQuantity, data.item.baseUnit)} por
                        presentación
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          locked ||
                          !canEdit ||
                          p.archived ||
                          vendor.archived ||
                          mode !== null
                        }
                        aria-label={`Editar presentación ${p.name}`}
                        onClick={() => editPresentation(p)}
                      >
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          locked ||
                          !canEdit ||
                          p.archived ||
                          vendor.archived ||
                          mode !== null
                        }
                        onClick={() => start("quote", vendor.id, p.id)}
                      >
                        Registrar precio
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className={
                          p.archived
                            ? "text-blue"
                            : "text-red-700 hover:text-red-800"
                        }
                        disabled={
                          locked ||
                          !canEdit ||
                          mode !== null ||
                          (p.archived && vendor.archived)
                        }
                        aria-label={`${p.archived ? "Restaurar" : "Eliminar"} presentación ${p.name}`}
                        onClick={() => void togglePresentation(p)}
                      >
                        {p.archived ? "Restaurar" : "Eliminar presentación"}
                      </Button>
                    </div>
                  </div>
                  {p.quote ? (
                    <div className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
                      <div>
                        <p className="text-xs text-muted">
                          Precio final informado
                        </p>
                        <p className="mt-1 font-semibold text-brand">
                          {money(p.quote.price)}{" "}
                          <span className="font-normal text-muted">
                            por presentación
                          </span>
                        </p>
                        <p className="mt-1 text-blue">
                          {money(p.quote.comparison.amount)} /{" "}
                          {p.quote.comparison.unit}
                        </p>
                      </div>
                      <div className="text-xs leading-6 text-muted">
                        <p>Fecha del precio: {date(p.quote.quotedOn)}</p>
                        <p>
                          {p.quote.quotedOn > today()
                            ? "Precio con fecha futura"
                            : p.quote.validUntil
                              ? `${p.quote.validUntil < today() ? "Venció" : "Válido hasta"} el ${date(p.quote.validUntil)}`
                              : "Sin vigencia informada · confirmar con el proveedor"}
                        </p>
                        <p>
                          Mínimo: {p.quote.minimumPacks} presentación(es)
                          {p.quote.leadTimeDays !== null
                            ? ` · Entrega en ${p.quote.leadTimeDays} día(s)`
                            : " · Plazo a confirmar"}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted">
                      Sin precio para esta presentación. Podés solicitarlo al
                      proveedor y registrarlo aquí.
                    </p>
                  )}
                </div>
              ))}
          </div>
        </section>
      ))}
      {!!data?.history.length && (
        <details className="rounded-xl border border-line p-4">
          <summary className="cursor-pointer text-sm font-semibold text-brand">
            Historial de precios · últimos {data.history.length}
          </summary>
          <ul className="mt-4 divide-y divide-line">
            {data.history.map((q) => (
              <li key={q.id} className="py-3 text-sm">
                <p className="font-medium text-brand">
                  {q.supplierName} · {q.presentationName}
                </p>
                <p className="mt-1 text-muted">
                  {date(q.quotedOn)} · {money(q.price)} por{" "}
                  {quantity(q.baseQuantity, q.baseUnit)} ·{" "}
                  {money(q.comparison.amount)}/{q.comparison.unit}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs leading-relaxed text-muted">
        Precios informados en pesos, con impuestos y sin flete. La comparación
        no contempla descuentos ni costos de entrega; confirmá vigencia y
        condiciones antes de pedir. Registrar una cotización no actualiza el
        costo del inventario.
      </p>
    </div>
  );
}
