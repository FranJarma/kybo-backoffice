import { foreignNames, expectedNameOrder } from "./helpers/name-order-fixture";
import { expect, it } from "vitest";
import { compareNames, sortByName } from "@/lib/name-order";
import { filterComboboxOptions } from "@/components/ui/combobox-options";
it("orders Spanish labels and breaks equivalent name ties by ID without mutating", () => {
  const rows = ["Óleo", "Ñandú", "Nuez", "Árbol", "arbol", "A\u0301rbol"].map(
    (name, i) => ({ id: String(9 - i), name }),
  );
  expect(compareNames("nube", "ñandú")).toBeLessThan(0);
  expect(compareNames("Árbol", "arbol")).toBe(0);
  expect(sortByName(rows).map((r) => r.id)).toEqual([
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
  ]);
  expect(rows[0].name).toBe("Óleo");
  for (const mode of ["local", "remote"] as const)
    expect(filterComboboxOptions(rows, "", mode)).toEqual(sortByName(rows));
});

it("follows Spanish primary collation for foreign names and ties by ID", () => {
  expect(sortByName(foreignNames).map((row) => row.id)).toEqual(
    expectedNameOrder(),
  );
});

it("keeps every Latin letter's primary weight in the pinned Spanish alphabet", () => {
  const collator = new Intl.Collator("es-AR", { sensitivity: "base" });
  const letters = [];
  for (let point = 0; point <= 0x10ffff; point++) {
    const name = String.fromCodePoint(point);
    if (/\p{Letter}/u.test(name) && /\p{Script_Extensions=Latin}/u.test(name))
      letters.push({ name, id: String(point).padStart(7, "0") });
  }
  const native = [...letters].sort(
    (a, b) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id),
  );
  expect(sortByName(letters)).toEqual(native);
});
