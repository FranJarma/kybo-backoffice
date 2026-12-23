import type { RecipeResult } from "./comparison";
import type { RecipeDetail } from "../recipes/types";
import { consumptionQuantity } from "../recipes/waste";
import type { Component, ConfiguredGroup } from "../modifiers/types";
import { downloadBook, type Sheet, type Row } from "@/lib/xlsx";

const num = (v?: string | null) => (v == null ? null : Number(v));
const pct = (v: string | null) => (v == null ? null : Number(v) / 100);
const unit = (value: string) => (value === "unit" ? "un." : value);
const componentRow = (
  name: string,
  group: string,
  choice: string,
  c: Component,
): Row => [
  name,
  group,
  choice,
  c.name,
  Number(c.quantity),
  unit(c.baseUnit),
  pct(c.wastePercent ?? "0.00"),
  Number(consumptionQuantity(c.quantity, c.wastePercent)),
  c.archived ? "Archivado" : "",
];
function options(product: string, groups: ConfiguredGroup[]) {
  return groups.flatMap((g) =>
    g.options
      .filter((o) => o.enabled)
      .flatMap((o) => {
        const title = o.name + (o.defaultCount ? " (predeterminada)" : "");
        return o.components.length
          ? o.components.map((c) => componentRow(product, g.name, title, c))
          : [
              [
                product,
                g.name,
                title,
                o.instruction ?? "Sin insumos",
                null,
                "",
                null,
                null,
                "",
              ] as Row,
            ];
      }),
  );
}
const composition = (rows: Row[]): Sheet => ({
  name: "Composición",
  headers: [
    "Producto",
    "Grupo",
    "Opción",
    "Insumo o instrucción",
    "Cantidad útil",
    "Unidad",
    "Merma",
    "Consumo con merma",
    "Estado",
  ],
  widths: [33, 25, 32, 42, 17, 12, 14, 23, 16],
  rows,
  percent: [6],
});
export function recipeBook(r: RecipeDetail): Sheet[] {
  const guide = r.preparation;
  const lines = r.lines.flatMap((line, i) =>
    line.options.map((o) =>
      componentRow(
        r.name,
        (line.optional ? "Opcional " : "Ingrediente ") + (i + 1),
        line.options.length > 1 ? o.name : "",
        o,
      ),
    ),
  );
  return [
    {
      name: "Ficha técnica",
      headers: ["Campo", "Detalle"],
      widths: [29, 78],
      rows: [
        ["Nombre", r.name],
        ["Versión", r.revision],
        ["Tipo", r.kind === "product" ? "Producto" : "Preparación base"],
        [
          "Rendimiento",
          r.yieldQuantity.replace(".", ",") + " " + unit(r.baseUnit),
        ],
        ["Tiempo en minutos", guide?.estimatedMinutes ?? null],
        ...(guide?.steps.length
          ? guide.steps.map((step, i) => ["Paso " + (i + 1), step])
          : [["Preparación", "Faltan los pasos"]]),
        ["Observaciones", guide?.observations ?? ""],
        ["Notas", r.notes ?? ""],
      ],
    },
    composition([...lines, ...options(r.name, r.configuration?.groups ?? [])]),
    {
      name: "Costo de inventario",
      headers: [
        "Costo del lote",
        "Costo por unidad",
        "Pendientes",
        "Referencias",
      ],
      rows: [
        [
          num(r.cost.totalCost),
          num(r.cost.unitCost),
          r.cost.missing.join(" · "),
          r.cost.referenceItems?.join(" · ") ?? "",
        ],
      ],
      widths: [24, 24, 48, 48],
      money: [0, 1],
    },
  ];
}
export function costBook(rows: RecipeResult[], scenario: string): Sheet[] {
  const costs: Sheet = {
    name: "Costos y márgenes",
    headers: [
      "Producto o combo",
      "Precio con IVA",
      "Venta sin IVA",
      "Costo de reposición",
      "Margen $",
      "Margen %",
      "Markup %",
      "IIBB",
      "Comisión",
      "Aporte $",
      "Aporte %",
      "Fijos repartidos",
      "Resultado con reparto",
      "Precio con objetivo",
      "Estado",
      "Opciones simuladas",
      "Escenario",
    ],
    widths: [
      34, 18, 18, 20, 18, 16, 16, 16, 16, 18, 16, 20, 22, 22, 45, 47, 35,
    ],
    money: [1, 2, 3, 4, 7, 8, 9, 11, 12, 13],
    percent: [5, 6, 10],
    rows: rows.map(({ product: p, recipe: r, issues, advice: a, labels }) => [
      p.name,
      num(a.price),
      num(a.netPrice),
      num(a.cost),
      num(a.grossMargin),
      pct(a.grossMarginPercent),
      pct(a.markupPercent),
      num(a.iibb),
      num(a.commission),
      num(a.contribution),
      pct(a.contributionPercent),
      num(a.overhead),
      num(a.margin),
      num(a.suggestedFinal),
      [
        ...issues,
        ...a.pending,
        ...r.missing,
        ...r.references.map((x) => "Provisorio · " + x),
      ].join("\n") || "Calculado",
      labels.join(" · "),
      scenario,
    ]),
  };
  return [
    costs,
    {
      name: "Detalle de costos",
      headers: [
        "Producto",
        "Insumo",
        "Consumo",
        "Unidad",
        "Costo unitario",
        "Costo de la línea",
        "Origen",
      ],
      rows: rows.flatMap(({ product, recipe }) =>
        recipe.lines.map((l) => [
          product.name,
          l.name,
          Number(l.quantity),
          unit(l.unit),
          num(l.unitCost),
          num(l.cost),
          (
            {
              quote: "Reposición",
              reference: "Referencia",
              preparation: "Preparación",
              inventory: "Inventario",
            } as Record<string, string>
          )[l.source] ?? "Pendiente",
        ]),
      ),
      widths: [35, 43, 18, 12, 20, 20, 22],
      money: [5],
    },
    {
      name: "Fichas técnicas",
      headers: [
        "Producto",
        "Versión",
        "Rendimiento",
        "Minutos",
        "Paso",
        "Procedimiento",
        "Observaciones",
        "Notas",
      ],
      widths: [35, 13, 16, 14, 10, 66, 44, 44],
      rows: rows.flatMap(({ product: p }) =>
        (p.guide?.steps.length
          ? p.guide.steps
          : [
              p.direct
                ? "Venta directa"
                : p.combo
                  ? "Ver componentes del combo"
                  : "Sin pasos cargados",
            ]
        ).map((s, i) => [
          p.name,
          p.recipe?.revision ?? null,
          num(p.recipe?.yieldQuantity),
          p.guide?.estimatedMinutes ?? null,
          i + 1,
          s,
          p.guide?.observations ?? "",
          p.notes ?? "",
        ]),
      ),
    },
    composition(
      rows.flatMap(({ product: p }) => [
        ...(p.recipe?.fixed ?? []).map((c) =>
          componentRow(p.name, "Base", "", c),
        ),
        ...options(p.name, p.recipe?.groups ?? []),
        ...(p.combo ?? []).flatMap((group) =>
          group.options.map(
            (o) =>
              [
                p.name,
                group.name,
                o.name,
                "Componente del combo",
                group.quantity,
                "un.",
                null,
                null,
                "",
              ] as Row,
          ),
        ),
      ]),
    ),
    {
      name: "Criterios",
      headers: ["Indicador", "Cálculo"],
      widths: [28, 82],
      rows: [
        ["Escenario", scenario],
        ["Margen $", "Venta sin IVA menos costo de reposición"],
        ["Margen %", "Margen bruto dividido por venta sin IVA"],
        ["Markup %", "Margen bruto dividido por costo de reposición"],
        ["Aporte", "Margen bruto menos IIBB y comisión"],
        [
          "Celdas vacías",
          "Faltan datos o el divisor es cero. Las opciones se muestran como alternativas.",
        ],
      ],
    },
  ];
}
export const exportCosts = (rows: RecipeResult[], scenario: string) =>
  downloadBook("Kybo-Costos-y-fichas", costBook(rows, scenario));
export const exportRecipe = (recipe: RecipeDetail) =>
  downloadBook(
    "Kybo-Ficha-" + recipe.name.replace(/[^\p{L}\d-]+/gu, "-"),
    recipeBook(recipe),
  );
