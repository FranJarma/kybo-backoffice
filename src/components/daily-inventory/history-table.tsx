import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ResultSummary } from "./result";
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
            <TableHead>Resultado</TableHead>
            {canReview && (
              <>
                <TableHead className="text-right">Insumos faltantes</TableHead>
                <TableHead className="text-right">Insumos sobrantes</TableHead>
                <TableHead className="text-right">Faltante estimado</TableHead>
              </>
            )}
            {canReview && (
              <TableHead className="text-right">Acciones</TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const comparison = row.comparison;
            const comparable = !!comparison?.comparedCount;
            const allCostsMissing =
              !!comparison?.missingCount &&
              comparison.missingCostCount === comparison.missingCount;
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
                <TableCell className="whitespace-normal">
                  <ResultSummary result={row.result} />
                  {!!comparison?.possibleTransferCount && (
                    <p className="text-xs font-semibold text-amber-800">
                      {comparison.possibleTransferCount} posibles traslados no
                      registrados
                    </p>
                  )}
                </TableCell>
                {canReview && (
                  <>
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
                {canReview && (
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
                )}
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
