import type { CountCatalogItem } from "./types";

// Keep the walking order of the paper sheet within each counting frequency.
const sections: [string, RegExp][] = [
  ["Leche, café y jugos", /^(leche|cafe |jugo )/],
  [
    "Helados y mezclas para soft",
    /^(helado |mezcla para helado|base de helado)/,
  ],
  ["Frutas congeladas", /^frutas congeladas/],
  [
    "Galletitas, confites y perlas",
    /^(oreo|perlas |galleta|sprinkles|rocklets)/,
  ],
  ["Sándwiches y waffles", /waffle|sandwich/],
  ["Fiambres, quesos y salchichas", /^(jamon|queso|salame|salchicha)/],
  ["Panes y medialunas", /^(pan |medialuna)/],
  ["Salsas y aderezos", /^(salsa |mayonesa|mostaza|ketchup|cheddar)/],
  ["Gaseosas en lata", /en lata$/],
  ["Gaseosas en botella", /^(pepsi|7up|mirinda|paso de los toros) .*500\s?ml/],
  ["Descartables · Vasos y tapas de 500 ml", /^(tapa para )?vaso de 500 ml$/],
  [
    "Descartables",
    /^(vaso|tapa para vaso|sorbete|descartable|cucharita|caja |sticker|cono )/,
  ],
  [
    "Té, polvos y pulpas",
    /^(matcha|te |preparado de te|taro|pulpa |syrup|chocolate en polvo)/,
  ],
  ["Otros insumos", /.*/],
];
function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function countSections(items: CountCatalogItem[], search: string) {
  const query = fold(search.trim());
  const groups = new Map<
    number,
    { title: string; items: CountCatalogItem[] }
  >();
  for (const item of items) {
    const name = fold(item.name);
    const category = sections.findIndex(([, pattern]) => pattern.test(name));
    const weekly = item.frequency === "weekly";
    const key = category + (weekly ? sections.length : 0);
    const title = (weekly ? "Semanal · " : "") + sections[category][0];
    if (!name.includes(query) && !fold(title).includes(query)) continue;
    if (!groups.has(key)) groups.set(key, { title, items: [] });
    groups.get(key)!.items.push(item);
  }
  return Array.from(groups)
    .sort(([a], [b]) => a - b)
    .map(([, group]) => group);
}
