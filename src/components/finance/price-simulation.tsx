import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { money } from "@/lib/number-format";
import {
  trialPrice,
  type PriceScenario,
  type RecipeResult,
} from "@/modules/pricing/comparison";
import { percentInput } from "@/modules/pricing/recommend";
import { readAmount } from "@/modules/pricing/shipments";
import { CostField } from "./costing-fields";

type Draft = {
  budget?: string;
  units?: string;
  goal?: string;
  perListing?: boolean;
};
const local = (v: string | null) =>
  v === null ? "" : String(Number(v)).replace(".", ",");
const priceKey = (channel: string, row: RecipeResult) =>
  JSON.stringify([channel, row.product.id, row.advice.price, row.labels]);

// Keep price experiments separate from the cost settings and the catalog.
export function usePriceSimulation(
  pricing: PriceScenario | undefined,
  results: RecipeResult[],
) {
  const [draft, setDraft] = useState<Draft>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  if (!pricing) return null;
  const basis = pricing.overhead;
  const budget = draft.budget ?? local(basis.budgetTotal);
  const units = draft.units ?? String(basis.expectedUnits ?? "");
  const goal = draft.goal ?? local(pricing.goal);
  const scenario: PriceScenario = {
    ...pricing,
    goal: percentInput(goal),
    perListing: draft.perListing ?? pricing.perListing,
    overhead: {
      ...basis,
      budgetTotal: readAmount(budget),
      expectedUnits: /^[1-9]\d{0,8}$/.test(units) ? Number(units) : null,
    },
  };
  const rows = results.map((r) => {
    const key = priceKey(pricing.channel, r);
    const raw = prices[key];
    const price = raw?.trim() ? readAmount(raw, 2, true) : r.advice.price;
    return { ...r, advice: trialPrice(r, scenario, price) };
  });
  const originals = new Map(results.map((r) => [r.product.id, r]));
  const changed =
    Object.keys(draft).length > 0 || Object.keys(prices).length > 0;
  const error =
    scenario.overhead.budgetTotal === null
      ? "Ingresá los gastos fijos del mes en pesos."
      : scenario.overhead.expectedUnits === null
        ? "Ingresá una cantidad entera de productos mayor a cero."
        : scenario.goal === null || Number(scenario.goal) >= 100
          ? "Usá un margen objetivo desde 0 % y menor que 100 %."
          : "";
  const controls = (
    <div className="space-y-3 border-b border-line pb-3">
      <p className="text-sm text-muted">
        Probá precios sin modificar el catálogo. El Excel y las fichas mantienen
        los precios actuales.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <CostField
          label="Gastos fijos mensuales ($)"
          value={budget}
          onChange={(budget) => setDraft({ ...draft, budget })}
        />
        <CostField
          label="Productos previstos al mes"
          value={units}
          integer
          onChange={(units) => setDraft({ ...draft, units })}
        />
        <CostField
          label="Margen objetivo (%)"
          value={goal}
          onChange={(goal) => setDraft({ ...draft, goal })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={scenario.perListing}
            onChange={(e) =>
              setDraft({ ...draft, perListing: e.target.checked })
            }
          />
          Contar cada combo como un producto al repartir los gastos
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!changed}
          onClick={() => {
            setPrices({});
            setDraft({});
          }}
        >
          Restablecer simulación
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-amber-900">
          {error}
        </p>
      )}
    </div>
  );
  function priceField(row: RecipeResult) {
    const source = originals.get(row.product.id)!;
    const key = priceKey(scenario.channel, source);
    const value = prices[key] ?? "";
    const invalid = !!value.trim() && row.advice.price === null;
    return (
      <div className="ml-auto w-32 whitespace-normal">
        <Input
          className="h-11 w-full bg-white text-right tabular-nums placeholder:text-muted"
          inputMode="decimal"
          maxLength={20}
          aria-label={"Precio a probar de " + row.product.name}
          aria-invalid={invalid}
          value={value}
          placeholder={local(source.advice.price)}
          onChange={(e) => setPrices({ ...prices, [key]: e.target.value })}
        />
        <span className="mt-1 block text-xs text-muted">
          Actual {money(source.advice.price)}
        </span>
        {invalid && (
          <span className="block text-xs text-red-800">
            {source.advice.price === null
              ? "Revisá el precio y las opciones de la ficha."
              : "Ingresá un precio positivo que cubra los extras."}
          </span>
        )}
      </div>
    );
  }
  return { rows, controls, priceField, goal: scenario.goal };
}
