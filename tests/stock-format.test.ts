import { expect, it } from "vitest";
import {
  stockQuantity,
  stockBaseQuantity,
} from "@/components/inventory/stock-format";
import { formatTransferQuantity } from "@/modules/transfers/quantities";

it.each([
  ["7203.846154", "ml", "7 L 204 ml"],
  ["3311.538462", "ml", "3 L 312 ml"],
  ["25.499999", "g", "25 g"],
  ["999.500000", "g", "1 kg"],
  ["1999.500000", "ml", "2 L"],
  ["1000.000000", "ml", "1 L"],
  ["1234.000000", "g", "1 kg 234 g"],
  ["-1234.500000", "g", "-1 kg 235 g"],
  ["0.004000", "ml", "<1 ml"],
  ["0.000001", "g", "<1 g"],
  ["0.000000", "ml", "0 ml"],
  ["0.000000", "g", "0 g"],
  ["1500.000000", "unit", "1.500 unid."],
  ["0.500000", "unit", "0,5 unid."],
  ["999999999999.900000", "ml", "1.000.000.000 L"],
])(
  "muestra %s %s en unidades de cocina sin perder saldos chicos",
  (n, u, label) => {
    expect(stockQuantity(n, u)).toBe(label);
  },
);
it("conserva los valores sin redondear para operar y trasladar", () => {
  expect(stockBaseQuantity("7203.846154", "ml")).toBe("7.203,846154 ml");
  expect(formatTransferQuantity("7203.846154", "ml")).toBe("7,203846154 l");
});
