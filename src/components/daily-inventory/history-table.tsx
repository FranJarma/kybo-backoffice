import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { money } from "@/lib/number-format";
import type {
  CountHistoryRow,
  CountPhase,
} from "@/modules/daily-inventory/types";

const formatDate = (date: string) => date.split("-").reverse().join("/");

export function CountHistoryTable({
  rows,
  canReview,
  timeZone,
  selectedId,
  reading,
  onSelect,
}: {
  rows: CountHistoryRow[];
  canReview: boolean;
  timeZone: string;
  selectedId?: string;
  reading: boolean;
  onSelect: (date: string, phase: CountPhase) => void;
}) {
  const time = new Intl.DateTimeFormat("es-AR", {
    timeZone,
    timeStyle: "short",
  });
  return (
    <div className="overflow-hidden rounded-[13px] border border-line bg-white">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Fecha</TableHead>
            <TableHead>Control</TableHead>
            <TableHead>Hora</TableHead>
            <TableHead>Registrado por</TableHead>
            {canReview && (
              <>
                <TableHead>Estado</TableHead>
                <TableHead className="text-right">Insumos faltantes</TableHead>
                <TableHead className="text-right">Insumos sobrantes</TableHead>
                <TableHead className="text-right">Faltante estimado</TableHead>
              </>
            )}
            <TableHead className="text-right">Acciones</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const comparison = row.comparison;
            const comparable = !!comparison?.comparedCount;
            const different =
              !!comparison &&
              comparison.missingCount + comparison.excessCount > 0;
            const partial = !!comparison?.uncomparedCount;
            const allCostsMissing =
              !!comparison?.missingCount &&
              comparison.missingCostCount === comparison.missingCount;
            const status = !comparison?.previousDate
              ? "Primera referencia"
              : !comparable
                ? "Sin referencia"
                : different
                  ? comparison?.outsideToleranceCount
                    ? "Fuera de tolerancia"
                    : "Dentro de tolerancia"
                  : partial
                    ? "Comparación parcial"
                    : "Sin diferencias";
            const statusClass =
              different && comparison?.outsideToleranceCount
                ? "bg-red-50 text-red-800"
                : comparable && !partial && !different
                  ? "bg-emerald-50 text-emerald-800"
                  : "bg-amber-50 text-amber-800";
            return (
              <TableRow
                key={row.id}
                data-state={row.id === selectedId ? "selected" : undefined}
              >
                <TableCell className="font-medium tabular-nums">
                  {formatDate(row.businessDate)}
                </TableCell>
                <TableCell>
                  {row.phase === "opening" ? "Apertura" : "Cierre"}
                </TableCell>
                <TableCell className="tabular-nums">
                  {time.format(new Date(row.submittedAt))}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {row.actorName}
                </TableCell>
                {canReview && (
                  <>
                    <TableCell className="whitespace-normal">
                      <span
                        className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${statusClass}`}
                      >
                        {status}
                      </span>
                      {comparison?.previousDate && (
                        <div className="mt-1 text-xs text-muted">
                          Última ref. {formatDate(comparison.previousDate)}
                          {partial && comparable
                            ? ` · ${comparison.uncomparedCount} sin referencia`
                            : ""}
                        </div>
                      )}
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${comparison?.missingCount ? "font-bold text-red-700" : ""}`}
                    >
                      {comparable ? comparison!.missingCount : "—"}
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${comparison?.excessCount ? "font-bold text-amber-800" : ""}`}
                    >
                      {comparable ? comparison!.excessCount : "—"}
                    </TableCell>
                    <TableCell
                      className={`text-right tabular-nums ${comparison?.missingCount ? "font-semibold text-red-700" : ""}`}
                    >
                      {comparable
                        ? allCostsMissing
                          ? "Sin costo"
                          : money(comparison!.estimatedLoss)
                        : "—"}
                      {!!comparison?.missingCostCount && !allCostsMissing && (
                        <div className="text-xs font-normal text-muted">
                          {comparison.missingCostCount} sin costo
                        </div>
                      )}
                    </TableCell>
                  </>
                )}
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={reading}
                    onClick={() => onSelect(row.businessDate, row.phase)}
                    aria-label={`Ver ${row.phase === "opening" ? "apertura" : "cierre"} del ${formatDate(row.businessDate)}`}
                  >
                    Ver detalle
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && (
        <p className="p-5 text-sm text-muted">No hay controles para mostrar.</p>
      )}
    </div>
  );
}
