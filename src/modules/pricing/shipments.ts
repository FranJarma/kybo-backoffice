import {
  cents,
  decimal,
  integer,
  roundedDivision,
  SCALE,
  six,
} from "@/modules/inventory/decimal";
import { allocateShipping } from "@/modules/inventory/shipping";
import { percentInput } from "./recommend";

export type Part = { itemId: string; quantity: string };
export type Ingredient = {
  id: string;
  name: string;
  unit: string;
  cost: string | null;
  source: string;
  pack?:
    | "cup"
    | "lid"
    | "pearls"
    | "raw"
    | "cooked"
    | "straw"
    | "iceCream"
    | "frozenFruit";
  preparation?: { yieldQuantity: string; parts: Part[] };
};
export type QuoteLine = {
  itemId: string;
  amount: string;
  currency: "BOB" | "ARS";
  quantity: string;
};
export type ImportCost =
  | { itemId: string; mode: "final"; arsPerUnit: string }
  | { itemId: "all-pearls"; mode: "box"; kgPerBox: string; freightArs: string }
  | { itemId: string; mode: "shipment" };
export const importLabels = {
  final: "Precio final con envío",
  box: "Flete por caja",
  shipment: "Flete del pedido",
  estimated: "Mayorista con flete estimado",
  wholesale: "Mayorista sin flete",
};
export type ImportSource = keyof typeof importLabels;
export type CostSettings = {
  rate: string;
  pearlsBobPerKg?: string;
  importCosts?: ImportCost[];
  estimate?: { budget: string; units: string; iibb: string };
  boxPrice: string;
  target: string;
  pedidosya: string;
  ubereats: string;
  local?: QuoteLine[];
  shipments: Shipment[];
};
export type Shipment = {
  boxes: string;
  large?: string;
  free?: string;
  freight?: string;
  domesticFreight?: string;
  otherCosts?: string;
  totalBob?: string;
  purchaseRate?: string;
  lines: QuoteLine[];
};
export function purchaseItems(items: Ingredient[]) {
  const options = items
    .filter((i) => !i.preparation && i.pack !== "lid")
    .map((i) => ({
      ...i,
      name: i.pack === "cup" ? "Vaso de 500 ml con tapa" : i.name,
    }));
  if (items.some((i) => i.pack === "pearls"))
    options.push({
      id: "all-pearls",
      name: "Perlas explosivas · todos los sabores",
      unit: "g",
      source: "missing",
      cost: null,
    });
  options.push({
    id: "bags",
    name: "Bolsas individuales para vasos",
    unit: "unit",
    source: "missing",
    cost: null,
  });
  return options.sort((a, b) => a.name.localeCompare(b.name, "es-AR"));
}
export function unitLabel(unit: string) {
  return unit === "g" ? "kg" : unit === "ml" ? "L" : "un.";
}
export function importMatches(item: Ingredient, id: string) {
  return item.id === id || (id === "all-pearls" && item.pack === "pearls");
}
export function readAmount(raw: string, scale: 2 | 6 = 2, positive = false) {
  try {
    return decimal(raw, scale, false, positive);
  } catch {
    return null;
  }
}
export function quoteShipments(settings: CostSettings, items: Ingredient[]) {
  const errors: string[] = [];
  const overrides = new Map<string, string | null>();
  const rate = readAmount(settings.rate, 6, true),
    box = readAmount(settings.boxPrice);
  const estimate = settings.estimate;
  if (
    estimate &&
    ((estimate.budget && !readAmount(estimate.budget)) ||
      (estimate.units && !/^[1-9]\d{0,8}$/.test(estimate.units)) ||
      (estimate.iibb && percentInput(estimate.iibb) === null))
  )
    errors.push(
      "Revisá los gastos, la cantidad de productos y la alícuota de IIBB de la simulación.",
    );
  if (settings.rate && !rate)
    errors.push("Revisá la cotización en pesos por boliviano.");
  if (settings.boxPrice && !box) errors.push("Revisá el envío por caja.");
  if (
    settings.target &&
    (percentInput(settings.target) === null ||
      percentInput(settings.target) === "100.00")
  )
    errors.push("El margen debe ser menor que 100 %.");
  for (const key of ["pedidosya", "ubereats"] as const)
    if (settings[key] && percentInput(settings[key]) === null)
      errors.push("Revisá la comisión del canal.");
  const convert = (bob: bigint, fx: string) =>
    roundedDivision(bob * integer(fx), SCALE);
  const unpriced = new Set<string>();
  const index = new Map(purchaseItems(items).map((i) => [i.id, i]));
  const importSources = new Map<string, ImportSource>();
  const pearls = items.filter((item) => item.pack === "pearls");
  const idsFor = (id: string) =>
    id === "all-pearls" ? pearls.map((item) => item.id) : [id];
  const shipmentIndex = new Map<string, number>();
  const used = new Set<string>(),
    duplicates = new Set<string>();
  const local = settings.local ?? [];
  const shipments = [
    ...settings.shipments,
    ...(local.length ? [{ boxes: "0", lines: local } as Shipment] : []),
  ].map((shipment, i) => {
    const prefix =
      i === settings.shipments.length
        ? "Costo local · "
        : "Envío " + (i + 1) + " · ";
    const count = (raw: string) => (/^\d{1,4}$/.test(raw) ? BigInt(raw) : null);
    const boxes = count(shipment.boxes || (shipment.freight ? "0" : "")),
      free = count(shipment.free || "0"),
      large = count(shipment.large || "0");
    const actual = readAmount(shipment.freight ?? "");
    if (
      boxes === null ||
      free === null ||
      large === null ||
      free > boxes ||
      large > boxes
    )
      errors.push(prefix + "revisá las cantidades de cajas.");
    const paid =
      boxes !== null && free !== null && free <= boxes ? boxes - free : null;
    const mainFreight = shipment.freight
      ? actual
        ? integer(actual)
        : null
      : paid === 0n
        ? 0n
        : paid !== null && box !== null
          ? paid * integer(box)
          : null;
    if (mainFreight === null)
      errors.push(prefix + "completá el flete o el costo por caja.");
    const domestic = readAmount(shipment.domesticFreight || "0"),
      extras = readAmount(shipment.otherCosts || "0");
    if (!domestic || !extras)
      errors.push(prefix + "revisá el flete nacional y los otros gastos.");
    const freight =
      mainFreight === null || !domestic || !extras
        ? null
        : mainFreight + integer(domestic) + integer(extras);
    const invoice = readAmount(shipment.totalBob ?? "", 2, true);
    const originalRate = readAmount(shipment.purchaseRate ?? "", 6, true);
    if (shipment.purchaseRate && !originalRate)
      errors.push(prefix + "revisá la cotización de compra.");
    if (
      shipment.totalBob &&
      (!invoice || !rate || shipment.lines.some((l) => l.currency !== "BOB"))
    )
      errors.push(
        prefix + "el total en Bs requiere cotización y todas las líneas en Bs.",
      );
    let assigned = 0n;
    const lines = shipment.lines.map((line) => {
      const item = index.get(line.itemId);
      if (!item) errors.push(prefix + "elegí un insumo de compra vigente.");
      const ids = idsFor(line.itemId);
      for (const id of ids) {
        if (i < settings.shipments.length) shipmentIndex.set(id, i);
        // An unpriced historical shipment line must not block a later local quote.
        if (invoice && !line.amount && local.some((l) => l.itemId === id))
          continue;
        if (used.has(id)) {
          duplicates.add(id);
          errors.push(
            prefix + "evitá repetir un insumo en las cotizaciones activas.",
          );
        }
        used.add(id);
      }
      const quantity = readAmount(line.quantity, 6, true),
        amount = readAmount(line.amount, 2, true);
      const scale = item?.unit === "unit" ? 1n : 1000n;
      const units = quantity ? integer(quantity) * scale : null;
      if (!units || (scale === 1n && units % SCALE !== 0n))
        errors.push(
          prefix +
            "revisá la cantidad de " +
            (item?.name ?? "mercadería") +
            ".",
        );
      const partial = !!invoice && !line.amount;
      if (partial) ids.forEach((id) => unpriced.add(id));
      const net =
        amount === null
          ? null
          : line.currency === "ARS"
            ? integer(amount)
            : rate === null
              ? null
              : convert(integer(amount), rate);
      if (amount && line.currency === "BOB") assigned += integer(amount);
      if (!partial && (net === null || net <= 0n))
        errors.push(
          prefix + "completá el importe y la cotización cuando corresponda.",
        );
      return {
        item,
        units,
        net,
        ids,
        partial,
        valid:
          item &&
          units !== null &&
          (scale !== 1n || units % SCALE === 0n) &&
          net !== null &&
          net > 0n,
      };
    });
    const remainder = invoice ? integer(invoice) - assigned : 0n;
    if (remainder < 0n || (remainder === 0n && lines.some((l) => l.partial)))
      errors.push(
        prefix + "los importes por insumo no coinciden con la factura.",
      );
    const subtotal = lines.reduce((a, l) => a + (l.net ?? 0n), 0n);
    const goods =
      invoice && rate
        ? convert(integer(invoice), rate)
        : lines.every((l) => l.net !== null && l.net > 0n)
          ? subtotal
          : null;
    const unassigned = goods !== null ? goods - subtotal : 0n;
    const shares =
      goods !== null &&
      goods > 0n &&
      unassigned >= 0n &&
      freight !== null &&
      lines.length
        ? allocateShipping(freight, [
            ...lines.map((l) => l.net ?? 0n),
            unassigned,
          ])
        : null;
    const historicalTotal =
      invoice && originalRate && freight !== null
        ? cents(convert(integer(invoice), originalRate) + freight)
        : null;
    return {
      historicalTotal,
      unassignedBob: remainder > 0n ? cents(remainder) : null,
      unassignedShipping:
        shares && remainder > 0n ? cents(shares[lines.length]) : null,
      goods: goods === null ? null : cents(goods),
      freight: freight === null ? null : cents(freight),
      total: goods === null || freight === null ? null : cents(goods + freight),
      lines: lines.map(({ item, units, net, valid, ids, partial }, j) => {
        const shipping = partial ? null : (shares?.[j] ?? null);
        const landed = shipping === null || !valid ? null : net! + shipping;
        const unitCost =
          landed === null
            ? null
            : roundedDivision(landed * 10000n * SCALE, units!);
        const invalid =
          unitCost === null || unitCost <= 0n || unitCost >= 10n ** 24n;
        if (unitCost !== null && invalid)
          errors.push(prefix + "el costo unitario está fuera de rango.");
        if (!partial)
          ids.forEach((id) =>
            overrides.set(id, invalid ? null : six(unitCost!)),
          );
        const perUnit = (value: bigint | null) =>
          value === null || !valid || !units || !item
            ? null
            : six(
                roundedDivision(
                  value * 10000n * SCALE * (item.unit === "unit" ? 1n : 1000n),
                  units,
                ),
              );
        return {
          goods: net === null ? null : cents(net),
          shipping: shipping === null ? null : cents(shipping),
          goodsPerUnit: perUnit(net),
          freightPerUnit: perUnit(shipping),
          perUnit: perUnit(landed),
        };
      }),
    };
  });
  // Replacement prices apply after freight allocation. They never change the
  // invoice share belonging to another ingredient, even in a mixed shipment.
  const chosen = new Map<string, ImportCost>();
  for (const cost of settings.importCosts ?? []) {
    const item = index.get(cost.itemId);
    if (!item || cost.itemId === "bags") {
      errors.push("Elegí un insumo vigente para el costo de importación.");
      continue;
    }
    for (const id of idsFor(cost.itemId)) {
      if (chosen.has(id) || local.some((line) => line.itemId === id)) {
        errors.push(
          item.name +
            " ya tiene otro costo de reposición. Dejá una sola cotización.",
        );
        duplicates.add(id);
      }
      chosen.set(id, cost);
    }
  }
  let pearlsArsPerKg: string | null = null;
  const raw = settings.pearlsBobPerKg?.trim();
  if (raw) {
    const bob = readAmount(
      /^\d+\.\d{1,2}$/.test(raw) ? raw.replace(".", ",") : raw,
      2,
      true,
    );
    const kg = bob && rate ? convert(integer(bob), rate) : 0n;
    if (kg > 0n && kg < 10n ** 14n) pearlsArsPerKg = cents(kg);
    else if (!bob || !pearls.length || pearls.some((p) => !chosen.has(p.id))) {
      errors.push(
        "Revisá el precio por kilo de las perlas y la cotización del boliviano.",
      );
    }
  }
  // A dedicated box prices the next purchase independently of mixed invoices.
  const boxCost = settings.importCosts?.find((cost) => cost.mode === "box");
  let pearlBox: {
    goods: string;
    freight: string;
    total: string;
    freightPerKg: string;
    perKg: string;
  } | null = null;
  if (boxCost) {
    const kg = readAmount(boxCost.kgPerBox, 6, true);
    const freight = boxCost.freightArs.trim()
      ? readAmount(boxCost.freightArs)
      : box;
    if (!kg || !freight || !pearlsArsPerKg || boxCost.itemId !== "all-pearls") {
      errors.push(
        "Completá el precio mayorista, la cotización, el peso y el flete de la caja de perlas.",
      );
    } else {
      const freightPerKg = roundedDivision(
        integer(freight) * SCALE,
        integer(kg),
      );
      const perKg = integer(pearlsArsPerKg) + freightPerKg;
      const goods = roundedDivision(
        integer(pearlsArsPerKg) * integer(kg),
        SCALE,
      );
      if (perKg >= 10n ** 14n)
        errors.push("El precio de las perlas está fuera de rango.");
      else
        pearlBox = {
          goods: cents(goods),
          freight,
          total: cents(goods + integer(freight)),
          freightPerKg: cents(freightPerKg),
          perKg: cents(perKg),
        };
    }
  }
  for (const item of items) {
    const id = item.id,
      cost = chosen.get(id);
    const order = shipmentIndex.get(id);
    if (cost?.mode === "box") {
      overrides.set(id, pearlBox ? six(integer(pearlBox.perKg) * 10n) : null);
      if (pearlBox) {
        unpriced.delete(id);
        importSources.set(id, "box");
      }
    } else if (cost?.mode === "final") {
      const price = readAmount(cost.arsPerUnit, 2, true);
      if (!price) {
        errors.push(
          "Ingresá un precio final positivo en pesos por " +
            unitLabel(item.unit) +
            " para " +
            index.get(cost.itemId)!.name +
            ".",
        );
        overrides.set(id, null);
        continue;
      }
      overrides.set(
        id,
        six(integer(price) * (item.unit === "unit" ? 10000n : 10n)),
      );
      unpriced.delete(id);
      importSources.set(id, "final");
    } else if (!cost && item.pack === "pearls" && pearlsArsPerKg) {
      // Preserve the old provisional wholesale setting until the admin opts in.
      overrides.set(id, six(integer(pearlsArsPerKg) * 10n));
      unpriced.add(id);
      importSources.set(id, "wholesale");
    } else if (order !== undefined && overrides.get(id) && !unpriced.has(id)) {
      importSources.set(id, "shipment");
    } else if (cost?.mode === "shipment") {
      const shipment = order === undefined ? undefined : shipments[order];
      const goods = shipment?.goods && integer(shipment.goods);
      // A partially itemized invoice has no real line price. Apply its
      // freight ratio to the known wholesale quote only as an estimate.
      if (
        item.pack === "pearls" &&
        pearlsArsPerKg &&
        unpriced.has(id) &&
        goods &&
        goods > 0n &&
        shipment?.total
      ) {
        const perKg = roundedDivision(
          integer(pearlsArsPerKg) * integer(shipment.total),
          goods,
        );
        if (perKg >= 10n ** 14n)
          errors.push("El precio de las perlas está fuera de rango.");
        overrides.set(id, six(perKg * 10n));
        importSources.set(id, "estimated");
      } else {
        errors.push(
          "Completá el importe y el flete del pedido para " +
            index.get(cost.itemId)!.name +
            ".",
        );
        overrides.set(id, null);
      }
    }
  }
  for (const l of local)
    if (overrides.get(l.itemId) && !duplicates.has(l.itemId))
      unpriced.delete(l.itemId);
  for (const id of duplicates) overrides.set(id, null);
  return {
    pearlBox,
    pearlsArsPerKg,
    importSources,
    shipments: shipments.slice(0, settings.shipments.length),
    overrides,
    unpriced,
    errors: [...new Set(errors)],
  };
}
