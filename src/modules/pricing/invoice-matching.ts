import { AppError } from "@/lib/errors";
import { integer, SCALE, six } from "@/modules/inventory/decimal";
import { factor, localAmount, type DraftLine } from "./invoices";
import { readAmount } from "./shipments";

type Item = { id: string; name: string; unit: string };
type Vendor = { id: string; name: string };
export type Presentation = {
  supplierId: string;
  itemId: string;
  name: string;
  baseQuantity: string;
};
export type LearnedLink = {
  scope: string;
  key: string;
  itemId: string;
  unit: string;
  size?: string;
};
export type Teaching = { label: string; packs?: string; size?: string };
type Context = {
  scope: string;
  links: LearnedLink[];
  presentations: Presentation[];
};
export type EditableLine = DraftLine & {
  picked?: boolean;
  manualQuantity?: boolean;
  packs?: string;
  size?: string;
  skipLearning?: boolean;
};
export type ResolvedLine = DraftLine & {
  source: "memory" | "name" | "chosen" | "";
  suggestion: string;
  packs: string;
  size: string;
  via: string;
  measured: boolean;
  canLearn: boolean;
  presentations: Presentation[];
};

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
const words = (s: string) =>
  plain(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export function supplierScope(vendors: Vendor[], name: string, id?: string) {
  if (id) return "supplier:" + id;
  const key = plain(name);
  if (!key) return "";
  const exact = vendors.filter((v) => plain(v.name) === key);
  if (exact.length > 1) return "";
  return exact.length ? "supplier:" + exact[0].id : "vendor:" + key;
}
function scaled(text: string) {
  const n = readAmount(text, 6, true);
  return n ? integer(n) : null;
}
const display = (v: bigint) => localAmount(six(v));
function quantityFor(count: string, size: string, unit: string) {
  const n = scaled(count),
    p = scaled(size);
  if (!p || !n || n % SCALE || (unit === "unit" && p % SCALE)) return "";
  const total = (n / SCALE) * p;
  return total * factor(unit) < 10n ** 18n ? display(total) : "";
}
export function perPack(total: string, count: string, unit: string) {
  const q = scaled(total),
    n = scaled(count);
  if (!n || !q || n % SCALE || q % (n / SCALE)) return "";
  const size = display(q / (n / SCALE));
  return quantityFor(count, size, unit) ? size : "";
}
export function presentationSize(p: Presentation, unit: string) {
  const n = integer(p.baseQuantity);
  return n % factor(unit) ? "" : display(n / factor(unit));
}

// Strip only the variable purchase count and explicit price columns. Keep pack
// sizes, flavors, product codes and units in the key to avoid reusing another SKU.
export function packInfo(label: string) {
  const text = plain(label)
    .replace(/[×✕]/g, "x")
    .replace(/\s+\$?\s*\d[\d.]*,\d\d$/, "")
    .replace(/(\d)\s*x\s*(?=\d)/g, "$1 x ")
    .replace(/\bx\s*(?=\d)/g, "x ")
    .replace(/(\d)(kg|g|gr|ml|cc|lt|l|un)\b/g, "$1 $2");
  const prefix = text.match(
    /^((?:[1-9]\d{0,2}|0)(?:[,.]\d{1,3})?)\s+(?=[a-z])/,
  );
  // "2 x LCH" and "2 LCH" have the same description. Keep the x in "x 12".
  const rest = text
    .slice(prefix?.[0].length ?? 0)
    .replace(/^(?:x|un|u|unidades?)\.?\s+(?=[a-z])/, "");
  const count = prefix?.[1].replace(".", ",") ?? "";
  const direct =
    !!prefix &&
    /^(kg|kilos?|g|gr|grs|gramos?|ml|cc|l|lt|lts|litros?)\b/.test(rest);
  const packed =
    /\b(cajas?|cj|packs?|bultos?|cajon(?:es)?|sachets?|bolsas?|docenas?|paquetes?|paq)\b/.test(
      rest,
    );
  const tokens = rest.replace(/\bcajas?\b|\bcj\b/g, "caja");
  const key = tokens
    .replace(/\b(pack|bulto|sachet|bolsa|docena|paquete)s\b/g, "$1")
    .replace(/(\d)[,.](\d)/g, "$1d$2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const measures = [
    ...(direct ? text : rest).matchAll(
      /\b(\d+(?:[,.]\d+)?)\s*(kg|kilos?|g|gr|grs|gramos?|ml|cc|l|lt|lts|litros?)\b/g,
    ),
  ];
  const measurement = measures[0];
  const dimension = measurement
    ? /^(g|k)/.test(measurement[2])
      ? "g"
      : "ml"
    : "";
  const divisor =
    measurement && /^(g|gr|grs|gramos?|cc|ml)$/.test(measurement[2])
      ? 1000n
      : 1n;
  const n = measurement && scaled(measurement[1].replace(".", ","));
  const content = n && !(n % divisor) ? n / divisor : null;
  // "x 12" describes a pack; "x 500 ml" describes its volume.
  const multi = [
    ...rest.matchAll(
      /(?:\bx\s+|\b(?:cajas?|packs?|bolsas?|bultos?|cj)\s+(?:de\s+)?)\b([1-9]\d{0,3})\b(?![,.]\d|\s*(?:kg|kilos?|g|gr|grs|gramos?|ml|cc|l|lt|lts|litros?)\b)/g,
    ),
  ];
  const nested = rest.match(
    /\b(\d{1,4})\s+x\s+\d+(?:[,.]\d+)?\s*(?:kg|g|gr|ml|cc|lt|l)\b/,
  );
  const multiple =
    nested?.[1] ?? multi[0]?.[1] ?? (/\bdocenas?\b/.test(rest) ? "12" : "");
  const ambiguous =
    measures.length > 1 ||
    multi.length > 1 ||
    /\b\d+\s+x\s+\d+\s+x\s+\d+/.test(rest);
  return {
    key,
    count,
    direct,
    packed,
    multiple,
    dimension,
    content,
    ambiguous,
  };
}

export function invoiceLink(
  teach: Teaching,
  scope: string,
  line: Pick<DraftLine, "itemId" | "unit" | "quantity">,
): LearnedLink {
  const { key, direct } = packInfo(teach.label);
  const invalid = () =>
    new AppError(
      "VALIDATION",
      "Revisá la descripción y el contenido por bulto antes de guardar.",
      400,
    );
  if (!scope || !/[a-z]{2}/.test(key)) throw invalid();
  const link: LearnedLink = {
    scope,
    key,
    itemId: line.itemId,
    unit: line.unit,
  };
  if (teach.size !== undefined || teach.packs !== undefined) {
    const total = quantityFor(teach.packs ?? "", teach.size ?? "", line.unit);
    if (direct || !total || scaled(total) !== scaled(line.quantity))
      throw invalid();
    link.size = display(scaled(teach.size!)!);
  }
  return link;
}

const abbreviations: Record<string, string> = {
  lch: "leche",
  lech: "leche",
  cong: "congelada",
  frut: "fruta",
  blk: "black",
  bot: "botella",
  gaseos: "gaseosa",
  choc: "chocolate",
};
function similar(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1)
    return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    return (
      a.slice(i + Number(a.length >= b.length)) ===
      b.slice(i + Number(b.length >= a.length))
    );
  }
  return false;
}
function suggest(label: string, items: Item[]) {
  const terms = words(label)
    .split(" ")
    .map((t) => abbreviations[t] ?? t);
  const ranks = items
    .map((item) => {
      const tokens = words(item.name)
        .split(" ")
        .filter((t) => t.length >= 3 && !/^\d+$/.test(t));
      const score = tokens.reduce(
        (s, t) =>
          s +
          (terms.includes(t) ? 1 : terms.some((a) => similar(t, a)) ? 0.8 : 0),
        0,
      );
      return { id: item.id, score: score / Math.max(1, tokens.length) };
    })
    .sort((a, b) => b.score - a.score);
  return ranks[0]?.score >= 0.5 && ranks[0].score > (ranks[1]?.score ?? 0)
    ? ranks[0].id
    : "";
}

export function resolveLine(
  line: EditableLine,
  items: Item[],
  ctx: Context,
): ResolvedLine {
  const label = line.label ?? "";
  const info = packInfo(label);
  const key = " " + words(label) + " ";
  const memory =
    ctx.scope &&
    ctx.links.find((l) => l.scope === ctx.scope && l.key === info.key);
  const remembered =
    memory &&
    items.find((i) => i.id === memory.itemId && i.unit === memory.unit);
  const exact = label
    ? items.filter((i) => key.includes(" " + words(i.name) + " "))
    : [];
  const chosen = line.picked || !label;
  const candidate = chosen
    ? items.find((i) => i.id === line.itemId)
    : remembered || (exact.length === 1 ? exact[0] : undefined);
  const incompatible =
    !!candidate &&
    !!info.dimension &&
    candidate.unit !== "unit" &&
    candidate.unit !== info.dimension;
  const item = !chosen && incompatible ? undefined : candidate;
  const unit = item?.unit ?? "";
  const source = !item
    ? ""
    : chosen
      ? "chosen"
      : remembered
        ? "memory"
        : "name";
  const suggestion =
    item || !label || chosen ? "" : (candidate?.id ?? suggest(label, items));
  const presentations = item
    ? ctx.presentations.filter(
        (p) => "supplier:" + p.supplierId === ctx.scope && p.itemId === item.id,
      )
    : [];
  const measured = info.direct;
  const packs = line.packs ?? (measured ? "" : info.count);
  let size = "",
    via = "",
    quantity = "";
  if (item && !info.ambiguous && !incompatible) {
    if (measured) {
      if (info.content && unit === info.dimension)
        quantity = display(info.content);
    } else if (
      memory &&
      remembered &&
      remembered.id === item.id &&
      memory.size
    ) {
      size = memory.size;
      via = "Compra anterior";
    } else if (
      info.content &&
      unit === info.dimension &&
      (!info.packed ||
        info.multiple ||
        /\b(bolsa|sachet|paquete)\b/.test(info.key))
    ) {
      size = display(info.content * BigInt(info.multiple || "1"));
      via = "En la factura";
    } else if (info.multiple && unit === "unit") {
      size = info.multiple;
      via = "En la factura";
    } else {
      const possible = presentations.filter((p) => {
        const pattern = packInfo(p.name);
        if (
          pattern.ambiguous ||
          (pattern.dimension &&
            info.dimension &&
            (pattern.dimension !== info.dimension ||
              pattern.content !== info.content))
        )
          return false;
        if (info.multiple && info.multiple !== pattern.multiple) return false;
        if (!info.packed && !info.multiple) return false;
        const type = info.key.match(
          /\b(caja|pack|bolsa|bulto|sachet|docena|paquete)\b/,
        )?.[0];
        return type ? pattern.key.split(" ").includes(type) : !!info.multiple;
      });
      if (possible.length === 1) {
        size = presentationSize(possible[0], unit);
        via = possible[0].name;
      } else if (unit === "unit" && !info.packed && label) size = "1";
    }
  }
  if (line.size !== undefined) {
    size = line.size;
    via = "Contenido indicado";
  }
  if (line.manualQuantity || (!label && line.size === undefined)) {
    quantity = line.quantity;
    size = measured ? "" : perPack(quantity, packs, unit);
    via = "Cantidad revisada";
  } else if (!measured && item) quantity = quantityFor(packs, size, unit);
  return {
    ...line,
    itemId: item?.id ?? "",
    unit,
    quantity,
    source,
    suggestion,
    packs,
    size,
    via,
    measured,
    presentations,
    canLearn: !!ctx.scope && !!item && /[a-z]{2}/.test(info.key),
  };
}
export function teachingFor(line: ResolvedLine): Teaching | undefined {
  if (!line.label || !line.canLearn) return;
  return {
    label: line.label,
    ...(line.size && line.packs && line.quantity && !line.measured
      ? { size: line.size, packs: line.packs }
      : {}),
  };
}
