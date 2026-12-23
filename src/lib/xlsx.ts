import { strToU8, zipSync } from "fflate";

export type Row = (number | string | null)[];
export type Sheet = {
  name: string;
  headers: string[];
  rows: Row[];
  money?: number[];
  percent?: number[];
  widths?: number[];
};
const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const types = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
function links(data: string[][]) {
  return (
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    data
      .map(
        ([type, path], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          rel +
          "/" +
          type +
          '" Target="' +
          path +
          '"/>',
      )
      .join("") +
    "</Relationships>"
  );
}
function column(n: number): string {
  return (
    (n >= 26 ? column(Math.floor(n / 26) - 1) : "") +
    String.fromCharCode(65 + (n % 26))
  );
}
// All text, including supplier names and notes beginning with "=" or "+", is literal.
function page(s: Sheet) {
  const widths = s.headers.map(
    (h, i) => s.widths?.[i] ?? Math.max(15, Math.min(40, h.length + 5)),
  );
  const data = [s.headers, ...s.rows]
    .map((row, i) => {
      let height = 1;
      const cells = row
        .map((v, j) => {
          const key = column(j) + (i + 1);
          if (v == null) return "";
          if (typeof v === "number") {
            if (!Number.isFinite(v)) return "";
            const style = s.money?.includes(j)
              ? 2
              : s.percent?.includes(j)
                ? 3
                : 4;
            return '<c r="' + key + '" s="' + style + '"><v>' + v + "</v></c>";
          }
          height = Math.max(
            height,
            v
              .split("\n")
              .reduce(
                (t, x) =>
                  t + Math.max(1, Math.ceil(x.length / (widths[j] * 0.85))),
                0,
              ),
          );
          return (
            '<c r="' +
            key +
            '" s="' +
            (i ? 0 : 1) +
            '" t="inlineStr"><is><t xml:space="preserve">' +
            xml(v.slice(0, 32767)) +
            "</t></is></c>"
          );
        })
        .join("");
      return (
        '<row r="' +
        (i + 1) +
        '" ht="' +
        Math.min(405, 8 + height * 16) +
        '" customHeight="1">' +
        cells +
        "</row>"
      );
    })
    .join("");
  return (
    '<worksheet xmlns="' +
    ns +
    '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
    widths
      .map(
        (v, i) =>
          '<col min="' +
          (i + 1) +
          '" max="' +
          (i + 1) +
          '" width="' +
          v +
          '" customWidth="1"/>',
      )
      .join("") +
    "</cols><sheetData>" +
    data +
    '</sheetData><autoFilter ref="A1:' +
    column(widths.length - 1) +
    (s.rows.length + 1) +
    '"/></worksheet>'
  );
}
const styles =
  '<styleSheet xmlns="' +
  ns +
  '"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot; #,##0.00;[Red](&quot;$&quot; #,##0.00);&quot;$&quot; 0.00"/><numFmt numFmtId="165" formatCode="#,##0.######"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF071B42"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">' +
  [0, 0, 164, 10, 165]
    .map(
      (n, i) =>
        '<xf numFmtId="' +
        n +
        '" fontId="' +
        (i === 1 ? 1 : 0) +
        '" fillId="' +
        (i === 1 ? 2 : 0) +
        '" borderId="0" xfId="0" applyAlignment="1" applyNumberFormat="1" applyFill="1" applyFont="1"><alignment vertical="center" wrapText="1"/></xf>',
    )
    .join("") +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
export function workbook(sheets: Sheet[]) {
  const out: Record<string, Uint8Array> = {};
  function add(name: string, body: string) {
    out[name] = strToU8(declaration + body);
  }
  add(
    "[Content_Types].xml",
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' +
      types +
      'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' +
      types +
      'styles+xml"/>' +
      sheets
        .map(
          (_, i) =>
            '<Override PartName="/xl/worksheets/sheet' +
            (i + 1) +
            '.xml" ContentType="' +
            types +
            'worksheet+xml"/>',
        )
        .join("") +
      "</Types>",
  );
  add("_rels/.rels", links([["officeDocument", "xl/workbook.xml"]]));
  add(
    "xl/workbook.xml",
    '<workbook xmlns="' +
      ns +
      '" xmlns:r="' +
      rel +
      '"><sheets>' +
      sheets
        .map(
          (s, i) =>
            '<sheet name="' +
            xml(s.name) +
            '" sheetId="' +
            (i + 1) +
            '" r:id="rId' +
            (i + 1) +
            '"/>',
        )
        .join("") +
      "</sheets></workbook>",
  );
  add(
    "xl/_rels/workbook.xml.rels",
    links([
      ...sheets.map((_, i) => [
        "worksheet",
        "worksheets/sheet" + (i + 1) + ".xml",
      ]),
      ["styles", "styles.xml"],
    ]),
  );
  add("xl/styles.xml", styles);
  sheets.forEach((s, i) =>
    add("xl/worksheets/sheet" + (i + 1) + ".xml", page(s)),
  );
  return zipSync(out);
}
export function downloadBook(name: string, sheets: Sheet[]) {
  const data = new Uint8Array(workbook(sheets));
  const url = URL.createObjectURL(
    new Blob([data.buffer], { type: types + "sheet" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
