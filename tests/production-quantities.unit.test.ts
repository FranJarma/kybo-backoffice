import { expect, it } from "vitest";
import {
  suggestedConsumption,
  productionQuantity,
} from "@/modules/production/quantities";

const waffle = (quantity: string, output = "4") =>
  suggestedConsumption({ quantity, wastePercent: "2.00" }, output, "4.000000");

it("sugiere cantidades enteras sobre toda la tanda, incluida la merma de la ficha", () => {
  expect(
    [
      "1.250000",
      "50.000000",
      "25.000000",
      "80.000000",
      "2.000000",
      "20.000000",
    ].map((q) => waffle(q)),
  ).toEqual(["1", "51", "26", "82", "2", "20"]);
  expect(waffle("1.250000", "16")).toBe("5");
  expect(waffle("25.000000", "16")).toBe("102");
});

it("pide una medición manual si redondear consumiría cero, y espera una cantidad válida", () => {
  expect(waffle("1.250000", "1")).toBe("");
  for (const output of ["", "0", "-1", "4,", "2.75"])
    expect(waffle("1.250000", output)).toBe("");
  expect(
    suggestedConsumption(
      { quantity: "2.500000", wastePercent: "0.00" },
      "1",
      "1.000000",
    ),
  ).toBe("3");
});

it("muestra lo que se va a descontar y conserva la precisión de los ajustes de cocina", () => {
  expect(productionQuantity("5.000000", "unit")).toBe("5 unid.");
  expect(productionQuantity("0.000125", "g")).toBe("0,000125 g");
  expect(productionQuantity("251.500000", "ml")).toBe("251,5 ml");
  expect(productionQuantity("123456789012.123456", "g")).toBe(
    "123.456.789.012,123456 g",
  );
});
