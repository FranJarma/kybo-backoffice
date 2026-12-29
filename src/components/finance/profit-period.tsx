"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useUrlQuery } from "@/components/ui/use-query-state";
import { periods, type SalesPeriod } from "@/modules/fudo/period";
import { displayDate } from "./financial-summary";

export function useProfitRange() {
  const { query, updateQuery } = useUrlQuery();
  const key = query.get("profitPeriod") ?? "month";
  const from = query.get("profitFrom") ?? "",
    to = query.get("profitTo") ?? "";
  const period = Object.hasOwn(periods, key) ? key : "month";
  const params = new URLSearchParams({ projection: "period", period });
  if (period === "custom") {
    params.set("from", from);
    params.set("to", to);
  }
  return {
    key: params.toString(),
    period,
    from,
    to,
    apply: (value: string, start?: string, end?: string) =>
      updateQuery(
        {
          profitPeriod: value === "month" ? null : value,
          profitFrom: start ?? null,
          profitTo: end ?? null,
        },
        "replace",
      ),
  };
}

// Cache the last response for each view across tabs. Never show an earlier
// period under new dates, even if requests finish out of order.
export function useFudoData<T>(
  branchId: string,
  request: string,
  enabled: boolean,
) {
  const [state, set] = useState<{
    key: string;
    data?: T | null;
    error?: string;
  }>();
  const key = branchId + "/" + request;
  const loaded = state?.key === key;
  useEffect(() => {
    if (!enabled || loaded) return;
    const controller = new AbortController();
    fetch("/api/finance/fudo?" + request, {
      headers: { "X-Kybo-Branch-Id": branchId },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || (data !== null && !Array.isArray(data?.groups))) {
          set({
            key,
            error:
              typeof data?.error === "string"
                ? data.error
                : "No pudimos consultar los informes de Fudo.",
          });
        } else set({ key, data });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          set({ key, error: "No pudimos consultar los informes de Fudo." });
      });
    return () => controller.abort();
  }, [branchId, key, request, enabled, loaded]);
  return {
    data: loaded ? state.data : undefined,
    error: loaded ? state.error : undefined,
    retry: () => set(undefined),
  };
}

export function ProfitRange({
  range,
  data,
}: {
  range: ReturnType<typeof useProfitRange>;
  data?: SalesPeriod | null;
}) {
  const [custom, setCustom] = useState(range.period === "custom");
  const [error, setError] = useState("");
  return (
    <div className="space-y-3 rounded-[13px] border border-line bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex flex-wrap items-center gap-3 font-semibold">
          Período de análisis
          <Select
            className="form-control w-auto min-w-44"
            value={custom ? "custom" : range.period}
            onChange={(e) => {
              const value = e.target.value;
              setCustom(value === "custom");
              setError("");
              if (value !== "custom") range.apply(value);
            }}
          >
            {Object.entries(periods).map(([id, label]) => (
              <option value={id} key={id}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        {data && (
          <p className="font-medium tabular-nums" aria-live="polite">
            {displayDate(data.from)} al {displayDate(data.to)}{" "}
            <span className="text-muted">
              · {data.days} de {data.calendarDays} días con productos
            </span>
          </p>
        )}
      </div>
      {custom && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const start = String(fields.get("from")),
              end = String(fields.get("to"));
            if (
              start > end ||
              Date.parse(end) - Date.parse(start) > 365 * 86400000
            ) {
              setError(
                "La fecha inicial debe ser anterior o igual a la final. Elegí hasta 366 días.",
              );
              return;
            }
            setError("");
            range.apply("custom", start, end);
          }}
        >
          <label className="grid min-w-32 flex-1 gap-1 font-medium">
            Desde
            <Input
              type="date"
              required
              name="from"
              max={data?.today}
              defaultValue={range.from || data?.from}
            />
          </label>
          <label className="grid min-w-32 flex-1 gap-1 font-medium">
            Hasta
            <Input
              type="date"
              required
              name="to"
              max={data?.today}
              defaultValue={range.to || data?.to}
            />
          </label>
          <Button type="submit">Aplicar período</Button>
          {error && (
            <p role="alert" className="w-full text-red-800">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
