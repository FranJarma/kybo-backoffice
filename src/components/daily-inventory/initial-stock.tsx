"use client";
import { useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTransferQuantity } from "@/modules/transfers/quantities";
import type {
  CountDetail,
  InitialReview,
} from "@/modules/daily-inventory/types";

const endpoint = "/api/inventory/daily-controls/initial";
export function InitialStockApproval({
  detail,
  branchId,
  actorId,
  onApproved,
}: {
  detail: CountDetail;
  branchId: string;
  actorId: string;
  onApproved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<InitialReview | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const requestId = useRef("");
  const countId = detail.summary.id;
  if (detail.initialStock === "approved")
    return (
      <p
        role="status"
        className="rounded-[9px] bg-emerald-50 p-3 text-sm font-medium text-emerald-800"
      >
        Stock inicial aprobado. El historial de movimientos ya refleja el
        conteo.
      </p>
    );
  if (detail.initialStock !== "pending") return null;
  const changes = review?.rows.filter((r) => Number(r.delta) !== 0) ?? [];
  const unknown = new Set(
    changes
      .filter((r) => r.unitCost === null && Number(r.target) > 0)
      .map((r) => r.itemId),
  ).size;
  async function run(confirm: boolean) {
    if (working || (confirm && !review)) return;
    setWorking(true);
    setError("");
    const headers = { "X-Kybo-Branch-Id": branchId };
    try {
      const response = await fetch(
        confirm ? endpoint : endpoint + "?countId=" + countId,
        confirm
          ? {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify({
                actorId,
                countId,
                requestId: requestId.current,
                fingerprint: review!.fingerprint,
              }),
            }
          : { headers, cache: "no-store" },
      );
      const data = await response.json();
      if (!response.ok) {
        if (response.status < 500) setReview(null);
        throw new Error(data.error || "Revisá el control antes de continuar.");
      }
      if (confirm) {
        setOpen(false);
        onApproved();
        window.dispatchEvent(new Event("kybo:inventory-control-changed"));
      } else {
        requestId.current = crypto.randomUUID();
        setReview(data);
        setAll(false);
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "No se pudo confirmar la operación. Volvé a intentar.",
      );
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[13px] border border-line bg-white p-4">
      <div>
        <h3 className="font-bold">Stock inicial pendiente</h3>
        <p className="text-sm text-muted">
          Apertura del{" "}
          {detail.summary.businessDate.split("-").reverse().join("/")} ·{" "}
          {detail.summary.actorName}
        </p>
        {!!detail.result?.notCountedCount && (
          <p className="text-sm text-amber-800">
            Hay insumos sin contar. Completalos en la próxima apertura para
            habilitar la aprobación.
          </p>
        )}
      </div>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (working) return;
          setOpen(value);
          if (value) {
            setReview(null);
            void run(false);
          }
        }}
      >
        <DialogTrigger asChild>
          <Button disabled={!!detail.result?.notCountedCount}>
            Revisar stock inicial
          </Button>
        </DialogTrigger>
        <DialogContent
          className="flex max-h-[90dvh] flex-col gap-4 sm:max-w-3xl"
          showCloseButton={!working}
        >
          <DialogHeader>
            <DialogTitle>Revisar stock inicial</DialogTitle>
            <DialogDescription>
              Revisá cada ubicación. El saldo final conserva las ventas, compras
              y traslados posteriores al conteo. La aprobación se realiza una
              sola vez por sucursal.
            </DialogDescription>
          </DialogHeader>
          {review ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <strong>
                  {review.itemCount} insumos · {changes.length} ajustes por
                  ubicación
                </strong>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAll(!all)}
                >
                  {all ? "Solo ajustes" : "Ver todo"}
                </Button>
              </div>
              {review.recipes > 0 && (
                <p className="text-sm">
                  Se actualizarán {review.recipes} recetas para descontar un
                  vaso y una tapa de 500 ml por bebida.
                </p>
              )}
              {unknown > 0 && (
                <p className="text-sm text-amber-800">
                  Insumos con costo pendiente: {unknown}. Se conservarán las
                  cantidades sin asignar precios estimados.
                </p>
              )}
              <div className="min-h-28 overflow-auto rounded-[9px] border border-line">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Insumo y ubicación</TableHead>
                      <TableHead>Actual</TableHead>
                      <TableHead>Contado</TableHead>
                      <TableHead>Ajuste</TableHead>
                      <TableHead>Final</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(all ? review.rows : changes).map((row) => (
                      <TableRow key={row.locationId + row.itemId}>
                        <TableCell className="whitespace-normal font-medium">
                          {row.name}
                          <div className="text-xs text-muted">
                            {row.location} ·{" "}
                            {row.date.split("-").reverse().join("/")}
                          </div>
                        </TableCell>
                        <TableCell>
                          {formatTransferQuantity(row.current, row.baseUnit)}
                        </TableCell>
                        <TableCell>
                          {formatTransferQuantity(row.counted, row.baseUnit)}
                        </TableCell>
                        <TableCell
                          className={
                            Number(row.delta) < 0
                              ? "text-red-700"
                              : "text-brand"
                          }
                        >
                          {Number(row.delta) > 0 ? "+" : ""}
                          {formatTransferQuantity(row.delta, row.baseUnit)}
                        </TableCell>
                        <TableCell className="font-bold">
                          {formatTransferQuantity(row.target, row.baseUnit)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!all && !changes.length && (
                  <p className="p-3 text-sm">
                    Los saldos coinciden con el conteo.
                  </p>
                )}
              </div>
            </>
          ) : working ? (
            <p role="status">Revisando existencias…</p>
          ) : null}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={working}
              onClick={() => setOpen(false)}
            >
              Cancelar
            </Button>
            <Button disabled={working} onClick={() => void run(!!review)}>
              {review
                ? working
                  ? "Aplicando…"
                  : "Establecer como stock inicial"
                : "Volver a revisar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
