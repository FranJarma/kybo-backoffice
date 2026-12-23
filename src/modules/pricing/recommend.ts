import { cents, integer, roundedDivision } from "@/modules/inventory/decimal";
import type { SaleChannel } from "@/modules/sales/types";
import {
  estimateProfitability,
  type ProfitabilityData,
} from "./product-profitability";
import { paymentFee, vatBreakdown } from "./amounts";

export function percentInput(raw: string) {
  const value = raw.trim().replace(",", ".");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, digits = ""] = value.split(".");
  const pct = Number(whole) + "." + digits.padEnd(2, "0");
  return integer(pct) <= 10000n ? pct : null;
}
function rounded(value: bigint, divisor: bigint) {
  return cents(
    value < 0n
      ? -roundedDivision(-value, divisor)
      : roundedDivision(value, divisor),
  );
}
type Status = "pending" | "loss" | "review" | "keep" | "unreachable";

// Price is final (VAT included). The target applies to net sales, not to cost.
// Keep six-place costs until after testing the threshold.
export function recommendPrice(
  data: ProfitabilityData,
  channel: SaleChannel,
  fee: string | null,
  target: string | null,
) {
  const pricing = {
    ...data,
    methods: [{ id: "scenario", name: "Simulación", percent: fee }],
  };
  const estimate = estimateProfitability(pricing, channel, {});
  const {
    netPrice,
    catalogAmount: price,
    overheadAmount: overhead,
    cost,
  } = estimate;
  const method = estimate.methods[0];
  const margin = method.marginAfterOverhead;
  const rate = data.overhead?.iibbRate;
  const base = data.channels.find(
    (c) => c.id === channel && c.enabled,
  )?.finalBase;
  const vat = data.vatRate;
  const pending = [
    ...(cost === null ? ["Costo de la receta"] : []),
    ...(price === null
      ? [estimate.priceError || "Precio o recargo del canal"]
      : []),
    ...(vat === null ? ["IVA del producto"] : []),
    ...(fee === null ? ["Comisión"] : []),
    ...(overhead === null ? ["Gastos y unidades del mes"] : []),
    ...(rate == null ? ["IIBB del mes"] : []),
    ...(target === null || integer(target) >= 10000n
      ? ["Margen objetivo menor al 100 %"]
      : []),
  ];
  // Compare the selling price excluding VAT with the replacement cost.
  // Keep the cost at six decimals for both denominators.
  const baseCost = cost === null ? null : integer(cost);
  const baseSale = netPrice === null ? null : integer(netPrice) * 10000n;
  const gross =
    baseCost === null || baseSale === null ? null : baseSale - baseCost;
  const result = {
    grossMargin: gross === null ? null : rounded(gross, 10000n),
    grossMarginPercent:
      gross !== null && baseSale !== null && baseSale > 0n
        ? rounded(gross * 10000n, baseSale)
        : null,
    markupPercent:
      gross !== null && baseCost !== null && baseCost > 0n
        ? rounded(gross * 10000n, baseCost)
        : null,
    price,
    cost,
    overhead,
    margin,
    netPrice,
    commission: method.commission,
    vat: estimate.vatAmount,
    iibb: estimate.iibbAmount,
    contribution: method.marginAfterTaxes,
    contributionPercent:
      method.marginAfterTaxes !== null &&
      netPrice !== null &&
      integer(netPrice) > 0n
        ? rounded(integer(method.marginAfterTaxes) * 10000n, integer(netPrice))
        : null,
    marginPercent:
      margin !== null && netPrice !== null && integer(netPrice) > 0n
        ? rounded(integer(margin) * 10000n, integer(netPrice))
        : null,
    pending,
    status: "pending" as Status,
    floor: null as string | null,
    costLimit: null as string | null,
    saving: null as string | null,
    suggestedBase: null as string | null,
    suggestedFinal: null as string | null,
    projectedMargin: null as string | null,
  };
  if (
    !cost ||
    !base ||
    !price ||
    !netPrice ||
    !vat ||
    !overhead ||
    !rate ||
    !fee ||
    !method.commission ||
    !estimate.iibbAmount ||
    !margin
  )
    return result;
  const extra = integer(price) - integer(base);
  const total = integer(cost) + integer(overhead);
  const max = 10n ** 14n;
  const scale = 10000n;
  const step = 10000n; // $100 in cents
  const net = integer(netPrice);
  const available =
    (net - integer(method.commission) - integer(estimate.iibbAmount)) * scale -
    integer(overhead);
  function threshold(goal: bigint) {
    const factor = scale + integer(vat!);
    const divisor =
      scale * (scale - integer(rate!) - goal) - integer(fee!) * factor;
    if (divisor <= 0n) return null;
    const gross = (total * factor + divisor - 1n) / divisor;
    let amount =
      extra + (gross <= extra ? 0n : (gross - extra + step - 1n) / step) * step;
    // Check the same per-line cent rounding as a real sale.
    while (amount < max) {
      const final = cents(amount);
      const { netTotal } = vatBreakdown(final, vat!);
      const newNet = integer(netTotal);
      const fees =
        integer(paymentFee(final, fee!).commissionAmount!) +
        integer(paymentFee(netTotal, rate!).commissionAmount!);
      const profit = (newNet - fees) * scale - total;
      if (profit >= newNet * goal)
        return {
          final,
          base: cents(amount - extra),
          margin: rounded(profit, scale),
        };
      amount += step;
    }
    return null;
  }
  result.floor = threshold(0n)?.final ?? null;
  if (available < integer(cost)) result.status = "loss";
  if (target === null || integer(target) >= scale) return result;
  const goal = integer(target);
  const budget = available - net * goal;
  const gap = integer(cost) - budget;
  result.costLimit = budget < 0n ? null : cents(budget / scale);
  result.saving =
    budget < 0n ? null : cents(gap > 0n ? (gap + scale - 1n) / scale : 0n);
  const suggested = threshold(goal);
  if (!suggested) return { ...result, status: "unreachable" as const };
  const meets = gap <= 0n && net > 0n;
  result.status =
    available < integer(cost) ? "loss" : meets ? "keep" : "review";
  result.suggestedBase = meets ? base : suggested.base;
  result.suggestedFinal = meets ? price : suggested.final;
  result.projectedMargin = meets ? margin : suggested.margin;
  return result;
}
