import { unzipSync, strFromU8 } from "fflate";
import { parseFudoRows } from "./report";

// Payment totals describe the same sales. Keep them separate from revenue.
export async function readFudoFile(file: File) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024)
    throw new Error("Elegí un reporte .xlsx de Fudo de hasta 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let total = 0;
  const invalid = () =>
    new Error(
      "El archivo no es un reporte válido. Volvé a exportar el Excel original desde Fudo.",
    );
  const sizeError = () =>
    new Error("El informe es demasiado grande. Exportá un período más corto.");
  let files: ReturnType<typeof unzipSync>;
  try {
    files = unzipSync(bytes, {
      filter(entry) {
        if (
          !/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(
            entry.name,
          )
        )
          return false;
        total += entry.originalSize;
        if (total > 20 * 1024 * 1024) throw sizeError();
        return true;
      },
    });
  } catch {
    throw total > 20 * 1024 * 1024 ? sizeError() : invalid();
  }
  const xml = (path: string) => {
    const raw = files[path];
    if (!raw) throw invalid();
    const value = strFromU8(raw);
    if (/<!DOCTYPE|<!ENTITY/i.test(value)) throw invalid();
    const doc = new DOMParser().parseFromString(value, "application/xml");
    if (doc.querySelector("parsererror")) throw invalid();
    return doc;
  };
  const workbook = xml("xl/workbook.xml");
  if (
    ["true", "1"].includes(
      workbook.querySelector("workbookPr")?.getAttribute("date1904") ?? "",
    )
  )
    throw invalid();
  const targets = Array.from(workbook.getElementsByTagName("sheet")).filter(
    (s) =>
      ["detalle", "evolución de ventas", "evolucion de ventas"].includes(
        s.getAttribute("name")?.trim().toLowerCase() ?? "",
      ),
  );
  if (targets.length !== 1)
    throw new Error(
      "Elegí Reporte-Productos o Reporte-Ventas de Fudo, sin combinar archivos.",
    );
  const paymentSheets = Array.from(
    workbook.getElementsByTagName("sheet"),
  ).filter(
    (s) => s.getAttribute("name")?.trim().toLowerCase() === "medios de pago",
  );
  if (paymentSheets.length > 1) throw invalid();
  function sheet(target: Element) {
    const rel = target.getAttribute("r:id");
    const ref = Array.from(
      xml("xl/_rels/workbook.xml.rels").getElementsByTagName("Relationship"),
    )
      .find((r) => r.getAttribute("Id") === rel)
      ?.getAttribute("Target")
      ?.replace(/^\/?xl\//, "");
    if (!ref || !/^worksheets\/sheet\d+\.xml$/.test(ref)) throw invalid();
    const strings = files["xl/sharedStrings.xml"]
      ? Array.from(
          xml("xl/sharedStrings.xml").getElementsByTagName("si"),
          (s) => s.textContent ?? "",
        )
      : [];
    const rows = xml("xl/" + ref).getElementsByTagName("row");
    if (rows.length > 15001) throw sizeError();
    const table = Array.from(rows, (row) => {
      const cells: string[] = [];
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const letter = c.getAttribute("r")?.match(/^([A-Z])\d+$/)?.[1];
        if (!letter) continue;
        if (c.getElementsByTagName("f").length || c.getAttribute("t") === "e")
          throw invalid();
        const value = c.textContent ?? "";
        cells[letter.charCodeAt(0) - 65] =
          c.getAttribute("t") === "s" ? (strings[Number(value)] ?? "") : value;
      }
      return cells;
    });
    return table;
  }
  return parseFudoRows(
    sheet(targets[0]),
    paymentSheets.length &&
      targets[0].getAttribute("name")?.trim().toLowerCase() !== "detalle"
      ? sheet(paymentSheets[0])
      : undefined,
  );
}
