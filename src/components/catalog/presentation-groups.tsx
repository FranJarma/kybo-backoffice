"use client";
import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SearchCombobox } from "@/components/ui/search-combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SortHeader, ariaSort, useListOrder } from "@/components/ui/list-sort";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { useQuerySearch } from "@/components/ui/use-query-search";
import { queryInteger } from "@/lib/query-state";
import { compareNames, sortByName } from "@/lib/name-order";
import {
  formatTransferAmount,
  transferEntryUnit,
} from "@/modules/transfers/quantities";
import type {
  PresentationGroup,
  PresentationUnit,
  PresentationWorkspace,
} from "@/modules/catalog/presentation-groups-types";

const endpoint = "/api/catalog/presentation-groups";
const keys = ["name", "supplierName", "baseQuantity", "members"] as const;
const unitLabel = (unit: PresentationUnit) =>
  transferEntryUnit(unit)?.symbol ?? unit;
const distinctMembers = (group: PresentationGroup) =>
  sortByName([
    ...new Map(
      group.members.map((m) => [m.itemId, { id: m.itemId, name: m.itemName }]),
    ).values(),
  ]);
const versions = (group?: PresentationGroup) =>
  group?.members.map(({ id, revision }) => ({ id, revision })) ?? [];
type Edit = {
  group?: PresentationGroup;
  name: string;
  supplierId: string;
  baseUnit: PresentationUnit | "";
  quantity: string;
  itemIds: string[];
};
function editDraft(group?: PresentationGroup): Edit {
  return {
    group,
    name: group?.name ?? "",
    supplierId: group?.supplierId ?? "",
    baseUnit: group?.baseUnit ?? "",
    quantity: group
      ? formatTransferAmount(group.baseQuantity, group.baseUnit)
      : "",
    itemIds: group ? distinctMembers(group).map((m) => m.id) : [],
  };
}

export function PresentationGroups({
  initial,
}: {
  initial: PresentationWorkspace;
}) {
  const [data, setData] = useState(initial);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { query, updateQuery } = useUrlQuery();
  const [search, setSearch, flush] = useQuerySearch("q", "offset");
  const order = useListOrder(keys);
  const archived =
    query.get("archived") === "true" || query.get("archived") === "1";
  const normalized = search.trim().toLocaleLowerCase("es-AR");
  const groups = data.groups
    .filter(
      (group) =>
        group.archived === archived &&
        (!normalized ||
          [
            group.name,
            group.supplierName,
            ...group.members.map((m) => m.itemName),
          ].some((name) =>
            name.toLocaleLowerCase("es-AR").includes(normalized),
          )),
    )
    .sort((a, b) => {
      const result =
        order.sort === "supplierName"
          ? compareNames(a.supplierName, b.supplierName)
          : order.sort === "baseQuantity"
            ? compareNames(a.baseUnit, b.baseUnit) ||
              Number(a.baseQuantity) - Number(b.baseQuantity)
            : order.sort === "members"
              ? distinctMembers(a).length - distinctMembers(b).length
              : compareNames(a.name, b.name);
      return (
        (result || compareNames(a.name, b.name) || a.key.localeCompare(b.key)) *
        (order.direction === "asc" ? 1 : -1)
      );
    });
  const pageSize = 100;
  const offset = Math.min(
    queryInteger(0, 1000000).parse(query.get("offset")),
    Math.max(0, Math.floor((groups.length - 1) / pageSize) * pageSize),
  );
  const visible = groups.slice(offset, offset + pageSize);
  function start(group?: PresentationGroup) {
    setEdit(editDraft(group));
    setError("");
    setNotice("");
  }
  async function mutate(payload: unknown) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      setEdit(null);
      setExpanded([]);
      setNotice("Presentación guardada.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No pudimos guardar los cambios.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function refresh() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      setNotice("Datos actualizados.");
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "No pudimos consultar las presentaciones.",
      );
    } finally {
      setSaving(false);
    }
  }
  const itemOptions = edit
    ? data.items.filter(
        (item) =>
          item.baseUnit === edit.baseUnit && !edit.itemIds.includes(item.id),
      )
    : [];
  const selectedItems = edit
    ? sortByName(
        edit.itemIds.map((id) => ({
          id,
          name:
            data.items.find((item) => item.id === id)?.name ??
            edit.group?.members.find((member) => member.itemId === id)
              ?.itemName ??
            id,
        })),
      )
    : [];
  return (
    <div className="space-y-5 text-brand">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Presentaciones de compra
          </h1>
          <p className="mt-1 text-sm text-muted">
            Una presentación puede asociarse a varios insumos.
          </p>
        </div>
        {data.canManage && (
          <Button onClick={() => start()} disabled={saving}>
            <Plus />
            Nueva presentación
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          className="h-11 max-w-sm bg-white"
          placeholder="Buscar presentación, proveedor o insumo…"
          aria-label="Buscar presentación"
          value={search}
          onBlur={flush}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={!archived ? "secondary" : "ghost"}
            aria-pressed={!archived}
            onClick={() => updateQuery({ archived: null, offset: null })}
          >
            Activas
          </Button>
          <Button
            variant={archived ? "secondary" : "ghost"}
            aria-pressed={archived}
            onClick={() => updateQuery({ archived: "true", offset: null })}
          >
            Archivadas
          </Button>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => void refresh()}
          >
            Actualizar
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="text-sm text-emerald-700">
          {notice}
        </p>
      )}
      {!edit && error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="overflow-hidden rounded-[13px] border border-line bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              {(
                [
                  { column: "name", label: "Presentación" },
                  { column: "supplierName", label: "Proveedor" },
                  { column: "baseQuantity", label: "Contenido" },
                  { column: "members", label: "Insumos" },
                ] as const
              ).map(({ column, label }) => (
                <TableHead key={column} aria-sort={ariaSort(column, order)}>
                  <SortHeader column={column} label={label} {...order} />
                </TableHead>
              ))}
              {data.canManage && (
                <TableHead className="text-right">Acciones</TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((group) => {
              const open = expanded.includes(group.key),
                members = distinctMembers(group);
              return (
                <Fragment key={group.key}>
                  <TableRow>
                    <TableCell className="min-w-44 whitespace-normal font-semibold">
                      {group.name}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {group.supplierName}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatTransferAmount(group.baseQuantity, group.baseUnit)}{" "}
                      {unitLabel(group.baseUnit)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={open}
                        onClick={() =>
                          setExpanded((old) =>
                            open
                              ? old.filter((key) => key !== group.key)
                              : [...old, group.key],
                          )
                        }
                      >
                        {open ? <ChevronDown /> : <ChevronRight />}
                        {members.length}{" "}
                        {members.length === 1 ? "insumo" : "insumos"}
                      </Button>
                    </TableCell>
                    {data.canManage && (
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {!archived && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={saving}
                              onClick={() => start(group)}
                            >
                              Editar
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={saving}
                            onClick={() => {
                              if (
                                window.confirm(
                                  archived
                                    ? "¿Restaurar todas las asociaciones de esta presentación?"
                                    : "¿Archivar todas las asociaciones de esta presentación? Se conservará su historial.",
                                )
                              )
                                void mutate({
                                  action: archived ? "restore" : "archive",
                                  members: versions(group),
                                });
                            }}
                          >
                            {archived ? "Restaurar" : "Archivar"}
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                  {open && (
                    <TableRow>
                      <TableCell
                        colSpan={data.canManage ? 5 : 4}
                        className="bg-surface whitespace-normal"
                      >
                        <ul className="flex flex-wrap gap-2 p-3">
                          {members.map((member) => (
                            <li
                              key={member.id}
                              className="rounded-md border border-line bg-white px-3 py-2"
                            >
                              {member.name}
                            </li>
                          ))}
                        </ul>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        {!visible.length && (
          <p className="p-5 text-sm text-muted">
            No se encontraron presentaciones.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted">
          {groups.length} presentaciones
        </span>
        {groups.length > pageSize && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={offset === 0}
              onClick={() =>
                updateQuery({ offset: String(Math.max(0, offset - pageSize)) })
              }
            >
              Anterior
            </Button>
            <Button
              variant="outline"
              disabled={offset + pageSize >= groups.length}
              onClick={() => updateQuery({ offset: String(offset + pageSize) })}
            >
              Siguiente
            </Button>
          </div>
        )}
      </div>
      <Dialog
        open={!!edit}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setEdit(null);
            setError("");
          }
        }}
      >
        {edit && (
          <DialogContent
            className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
            showCloseButton={!saving}
          >
            <DialogHeader>
              <DialogTitle>
                {edit.group ? "Editar presentación" : "Nueva presentación"}
              </DialogTitle>
              <DialogDescription>
                Los precios y el historial de cada insumo se mantienen
                independientes.
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  saving ||
                  !edit.itemIds.length ||
                  !edit.baseUnit ||
                  !edit.supplierId
                )
                  return;
                void mutate({
                  action: "save",
                  members: versions(edit.group),
                  name: edit.name,
                  supplierId: edit.supplierId,
                  baseUnit: edit.baseUnit,
                  quantity: edit.quantity,
                  itemIds: edit.itemIds,
                });
              }}
            >
              <label className="block space-y-1 text-sm font-medium">
                <span>Nombre</span>
                <Input
                  required
                  maxLength={160}
                  disabled={saving}
                  value={edit.name}
                  onChange={(event) =>
                    setEdit({ ...edit, name: event.target.value })
                  }
                />
              </label>
              <div className="space-y-1">
                <label
                  className="text-sm font-medium"
                  htmlFor="presentation-supplier"
                >
                  Proveedor
                </label>
                <SearchCombobox
                  id="presentation-supplier"
                  label="Proveedor"
                  value={edit.supplierId}
                  selectedLabel={
                    data.suppliers.find(
                      (supplier) => supplier.id === edit.supplierId,
                    )?.name ??
                    edit.group?.supplierName ??
                    ""
                  }
                  options={data.suppliers}
                  required
                  disabled={saving}
                  onSearch={() => {}}
                  onChange={(supplierId) => setEdit({ ...edit, supplierId })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-sm font-medium">
                  <span>Unidad</span>
                  <Select
                    required
                    disabled={saving || !!edit.group}
                    className="h-11 w-full rounded-[9px] border border-line px-2"
                    value={edit.baseUnit}
                    onChange={(event) =>
                      setEdit({
                        ...edit,
                        baseUnit: event.target.value as PresentationUnit | "",
                        itemIds: [],
                      })
                    }
                  >
                    <option value="">Elegir unidad</option>
                    <option value="g">Kilogramos</option>
                    <option value="ml">Litros</option>
                    <option value="unit">Unidades</option>
                  </Select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                  <span>
                    Contenido{" "}
                    {edit.baseUnit ? "(" + unitLabel(edit.baseUnit) + ")" : ""}
                  </span>
                  <Input
                    required
                    disabled={saving}
                    inputMode="decimal"
                    value={edit.quantity}
                    onChange={(event) =>
                      setEdit({ ...edit, quantity: event.target.value })
                    }
                  />
                </label>
              </div>
              <div className="space-y-2">
                <label
                  htmlFor="presentation-items"
                  className="text-sm font-semibold"
                >
                  Insumos asociados ({edit.itemIds.length})
                </label>
                <SearchCombobox
                  id="presentation-items"
                  label="Agregar insumo"
                  value=""
                  selectedLabel=""
                  options={itemOptions}
                  placeholder={
                    edit.baseUnit
                      ? "Buscar y agregar insumos…"
                      : "Primero elegí una unidad"
                  }
                  disabled={saving || !edit.baseUnit}
                  onSearch={() => {}}
                  onChange={(id) => {
                    if (id && !edit.itemIds.includes(id))
                      setEdit({ ...edit, itemIds: [...edit.itemIds, id] });
                  }}
                />
                {!!selectedItems.length && (
                  <ul className="flex flex-wrap gap-2">
                    {selectedItems.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center gap-1 rounded-md border border-line bg-surface pl-2 text-sm"
                      >
                        {item.name}
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          type="button"
                          disabled={saving}
                          aria-label={`Quitar ${item.name}`}
                          onClick={() =>
                            setEdit({
                              ...edit,
                              itemIds: edit.itemIds.filter(
                                (id) => id !== item.id,
                              ),
                            })
                          }
                        >
                          <X />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                {edit.group && (
                  <p className="text-xs text-muted">
                    Quitar un insumo archiva su asociación, sin borrar su
                    historial.
                  </p>
                )}
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => setEdit(null)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={
                    saving ||
                    !edit.itemIds.length ||
                    !edit.baseUnit ||
                    !edit.supplierId
                  }
                >
                  {saving ? "Guardando…" : "Guardar presentación"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
