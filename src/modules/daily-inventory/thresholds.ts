import type { CountThresholds } from "./types";

// Initial Kybo settings, resolved only when an item has no administrator override.
export function recommendedThresholds(
  name: string,
  baseUnit: string,
): CountThresholds {
  const key = name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
  const is = (...names: string[]) => names.includes(key);
  let normal = 5,
    critical = 20;
  let limit: number | null = null;
  if (
    key.startsWith("perlas explosivas de ") ||
    is(
      "perlas de tapioca crudas",
      "perlas de tapioca cocidas",
      "jamon cocido",
      "queso tybo",
      "salame",
      "matcha en polvo azul",
      "matcha en polvo verde",
      "taro en polvo",
      "syrup de pistacho",
      "cafe cabrales",
      "te chai",
      "mezcla para helado soft americana en polvo",
      "mezcla para helado soft dulce de leche en polvo",
    )
  ) {
    normal = 2;
    critical = 5;
    if (baseUnit === "g") {
      if (
        key.startsWith("perlas explosivas de ") ||
        is("perlas de tapioca cocidas")
      )
        limit = 120;
      else if (is("perlas de tapioca crudas")) limit = 100;
      else if (is("jamon cocido", "queso tybo", "salame")) limit = 150;
      else if (is("matcha en polvo azul", "matcha en polvo verde")) limit = 10;
    }
  } else if (
    baseUnit === "unit" &&
    /^(7up|mirinda|paso de los toros|pepsi(?: max)?) (500 ml|en lata)$/.test(
      key,
    )
  ) {
    normal = 0;
    critical = 2;
    limit = 2;
  } else if (
    is(
      "vaso descartable de 500ml con tapa",
      "vaso de 500 ml",
      "tapa para vaso de 500 ml",
      "vaso de polipapel 8 oz con tapa",
      "vaso de polipapel 12 oz con tapa",
      "vaso para sundae",
      "cono para helado soft",
    )
  ) {
    normal = 1;
    critical = 3;
    if (
      baseUnit === "unit" &&
      (key.startsWith("vaso") || key.startsWith("tapa para vaso"))
    )
      limit = 3;
  } else if (
    is(
      "salchicha",
      "pan para superpancho",
      "huevo",
      "medialuna",
      "galleta en baston",
      "pan de miga (plancha)",
      "tapa de waffle comun",
      "tapa de waffle de chipa",
      "triangulo de sandwich de miga clasico preparado",
      "triangulo de sandwich de miga de salame preparado",
    )
  ) {
    normal = 0;
    critical = 5;
  } else if (
    key.startsWith("frutas congeladas para smoothie - ") ||
    is("pulpa de frutos rojos", "pulpa de maracuya", "oreo")
  ) {
    normal = 3;
    critical = 8;
  } else if (
    is(
      "helado americana",
      "helado chocolate",
      "helado dulce de leche",
      "helado frutilla",
    )
  ) {
    normal = 3;
    critical = 10;
  } else if (
    is(
      "base de helado soft americana preparada",
      "base de helado soft dulce de leche preparada",
      "preparado de te chai",
    )
  ) {
    normal = 5;
    critical = 12;
  } else if (
    is(
      "leche",
      "jugo baggio fresh de naranja",
      "harina 000",
      "fecula de mandioca",
      "manteca",
      "aceite de girasol",
      "azucar de mascabo",
      "sal fina",
      "chocolate en polvo toddy",
    )
  ) {
    normal = 5;
    critical = 15;
    if (is("leche") && baseUnit === "ml") limit = 2000;
  } else if (
    key.startsWith("salsa de ") ||
    is("ketchup", "mayonesa", "mostaza", "sprinkles para helado")
  ) {
    normal = 8;
    critical = 20;
  } else if (
    is(
      "sorbete descartable",
      "sticker kybo",
      "caja de papas fritas",
      "cucharita descartable para helado",
      "descartable para super pancho",
    )
  ) {
    normal = 3;
    critical = 10;
  }
  return {
    normalPercent: normal.toFixed(6),
    criticalPercent: critical.toFixed(6),
    criticalQuantity: limit === null ? null : limit.toFixed(6),
  };
}
