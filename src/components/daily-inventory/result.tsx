import type {
  CountResult,
  CountSeverity,
} from "@/modules/daily-inventory/types";

const labels: Record<CountSeverity, string> = {
  normal: "Normal",
  warning: "Advertencia",
  critical: "Crítico",
  uncompared: "Sin referencia",
};
const colors: Record<CountSeverity, string> = {
  normal: "bg-emerald-50 text-emerald-800",
  warning: "bg-amber-50 text-amber-800",
  critical: "bg-red-50 text-red-800",
  uncompared: "bg-surface text-muted",
};
export function SeverityBadge({ severity }: { severity: CountSeverity }) {
  return (
    <span
      className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${colors[severity]}`}
    >
      {labels[severity]}
    </span>
  );
}
export function ResultSummary({ result }: { result: CountResult | null }) {
  if (!result)
    return <span className="text-sm text-muted">Sin evaluación</span>;
  return (
    <div className="min-w-48 space-y-1">
      <SeverityBadge severity={result.severity} />
      <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs font-medium tabular-nums">
        <span className="text-emerald-800">{result.normalCount} normales</span>
        <span className="text-amber-800">
          {result.warningCount} advertencias
        </span>
        <span className="text-red-800">{result.criticalCount} críticos</span>
        {!!result.notCountedCount && (
          <span className="font-bold text-amber-800">
            {result.notCountedCount} sin contar
          </span>
        )}
        {result.uncomparedCount > (result.notCountedCount ?? 0) && (
          <span className="text-muted">
            {result.uncomparedCount - (result.notCountedCount ?? 0)} sin
            referencia
          </span>
        )}
      </div>
    </div>
  );
}
