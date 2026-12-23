import { expect, it } from "vitest";
import {
  readInvoiceText,
  reconcileAdjustments,
} from "@/modules/pricing/scan-invoice";
import {
  resolveLine,
  supplierScope,
  invoiceLink,
  packInfo,
} from "@/modules/pricing/invoice-matching";

const milk = { id: "m", name: "Leche", unit: "ml" };
const fruit = { id: "f", name: "Fruta congelada", unit: "g" };
const bottle = { id: "p", name: "Pepsi Max 500 ml", unit: "unit" };
const items = [milk, fruit, bottle];
const vendors = [
  { id: "v", name: "Cosalta" },
  { id: "w", name: "Otro" },
];
const scope = supplierScope(vendors, "COSÁLTA");
const context = { scope, links: [], presentations: [] };
const line = (label: string) => ({
  label,
  itemId: "",
  unit: "",
  quantity: "",
  amount: "100",
});
it("aprende el contenido confirmado por bulto y recalcula cantidades, nunca precios ni cantidades anteriores", () => {
  const label = "2 LCH COSALTA ENT X12";
  const link = invoiceLink({ label, packs: "2", size: "12" }, scope, {
    itemId: "m",
    unit: "ml",
    quantity: "24",
  });
  const ctx = { ...context, links: [link] };
  expect(
    resolveLine(line("3 LCH. COSALTA ENT x 12"), items, ctx),
  ).toMatchObject({
    itemId: "m",
    quantity: "36",
    amount: "100",
    source: "memory",
  });
  expect(resolveLine(line("3 LCH COSALTA ENT X6"), items, ctx).itemId).toBe("");
  const columns = readInvoiceText(
    "LCH COSALTA ENT X12 3 21.000,00 63.000,00",
    items,
  );
  expect(resolveLine(columns.lines[0], items, ctx)).toMatchObject({
    quantity: "36",
    amount: "63000,00",
    source: "memory",
  });
  expect(
    resolveLine(line("3 x LCH COSALTA ENT X12"), items, ctx),
  ).toMatchObject({ quantity: "36", source: "memory" });
  const mismatch = readInvoiceText(
    "LCH COSALTA ENT X12 3 21.000,00 65.000,00",
    items,
  );
  expect(resolveLine(mismatch.lines[0], items, ctx).quantity).toBe("");
  expect(
    resolveLine(line(label), items, {
      ...ctx,
      scope: supplierScope(vendors, "Otro"),
    }).itemId,
  ).toBe("");
  expect(resolveLine(line(label), [], ctx).itemId).toBe("");
  expect(resolveLine(line(label), [{ ...milk, unit: "g" }], ctx).itemId).toBe(
    "",
  );
  expect(resolveLine(line("LCH COSALTA ENT X12"), items, ctx).quantity).toBe(
    "",
  );
  expect(() =>
    invoiceLink({ label, packs: "2", size: "12" }, scope, {
      itemId: "m",
      unit: "ml",
      quantity: "12",
    }),
  ).toThrow();
});
it("resuelve presentaciones del proveedor sin adivinar otras cajas ni cruzar proveedores", () => {
  const presentation = {
    supplierId: "v",
    itemId: "m",
    name: "Caja x 12",
    baseQuantity: "12000.000000",
  };
  const ctx = { ...context, presentations: [presentation] };
  expect(resolveLine(line("2 cajas de Leche x 12"), items, ctx)).toMatchObject({
    itemId: "m",
    quantity: "24",
  });
  expect(resolveLine(line("2 cajas de Leche x 6"), items, ctx).quantity).toBe(
    "",
  );
  expect(
    resolveLine(line("2 cajas de Leche x 12"), items, {
      ...ctx,
      scope: "supplier:w",
    }).quantity,
  ).toBe("");
  expect(
    resolveLine(line("2 cajas de leche"), items, {
      ...ctx,
      presentations: [
        presentation,
        { ...presentation, name: "Caja x 6", baseQuantity: "6000.000000" },
      ],
    }).quantity,
  ).toBe("");
  expect(resolveLine(line("1 caja de leche"), items, context).quantity).toBe(
    "",
  );
  expect(resolveLine(line("1 L Leche"), items, ctx).quantity).toBe("1");
  expect(
    resolveLine(line("2 cajas de leche 500 ml"), items, {
      ...context,
      presentations: [{ ...presentation, name: "Caja x12 de 1L" }],
    }).quantity,
  ).toBe("");
});
it.each([
  ["2 cajas de leche x 12 x 1 L", "24"],
  ["2 packs de leche 6x500ml", "6"],
  ["2 x 500 g Fruta congelada", "1"],
  ["2 bolsas de 750 g Fruta congelada", "1,5"],
  ["1,25 kg Fruta congelada", "1,25"],
  ["500 g Fruta congelada", "0,5"],
  ["2 Pepsi Max 500 ml", "2"],
  ["2 packs Pepsi Max 500 ml x6", "12"],
  ["2 Leche x 12", ""],
  ["2 kg Leche", ""],
  ["2 cajas de Leche 1L", ""],
  ["001234 Leche 1L", ""],
])("interpreta %s sin mezclar unidades", (label, quantity) => {
  expect(resolveLine(line(label), items, context).quantity).toBe(quantity);
});
it("una coincidencia dudosa se propone y requiere elección. Los pesos variables se vuelven a leer", () => {
  expect(
    resolveLine(line("2 LCH COSALTA ENT X12"), items, context),
  ).toMatchObject({ itemId: "", suggestion: "m" });
  expect(resolveLine(line("2 L Lecbe"), items, context)).toMatchObject({
    itemId: "",
    suggestion: "m",
  });
  expect(
    resolveLine(line("2 L Leche"), [milk, { ...milk, id: "m2" }], context)
      .itemId,
  ).toBe("");
  const link = invoiceLink({ label: "2,5 kg FRUT CONG" }, scope, {
    itemId: "f",
    unit: "g",
    quantity: "2,5",
  });
  expect(
    resolveLine(line("3,25 kg FRUT CONG"), items, {
      ...context,
      links: [link],
    }),
  ).toMatchObject({ quantity: "3,25", source: "memory" });
  expect(packInfo("2 LCH COSALTA X12 1.690,00").key).toBe(
    packInfo("3 LCH COSALTA X12 2.000,00").key,
  );
});
it("distingue descuentos e impuestos del total y evita volver a sumar IVA incluido", () => {
  const info = readInvoiceText(
    "Cosalta\n2 L Leche 2.000,00\n1 kg Fruta congelada 1.000,00\nDescuento -300,00\nIVA 21% 567,00\nEnvío 100,00\nTOTAL 3.367,00",
    items,
  );
  expect(info.lines).toHaveLength(2);
  expect(info.adjustments).toHaveLength(2);
  expect(
    reconcileAdjustments(info.lines, info.adjustments, "100", "3367"),
  ).toEqual(["2178", "1089"]);
  expect(
    reconcileAdjustments(info.lines, info.adjustments, "100", "3100"),
  ).toBeNull();
  expect(
    reconcileAdjustments(info.lines, info.adjustments, "100", "3400"),
  ).toBeNull();
});
