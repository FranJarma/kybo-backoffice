import { latinNameKey as nameOrderKey } from "./latin-name-order";
export { nameOrderKey };

// Unicode scalar order matches PostgreSQL's UTF-8 C collation, including
// supplementary characters, which JavaScript represents with surrogate pairs.
function compareText(a: string, b: string) {
  for (let i = 0; i < Math.min(a.length, b.length);) {
    const left = a.codePointAt(i)!;
    const right = b.codePointAt(i)!;
    if (left !== right) return left - right;
    i += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}
export function compareNames(a: string, b: string) {
  return compareText(nameOrderKey(a), nameOrderKey(b));
}
export function sortByName<T extends { name: string; id?: string }>(
  rows: readonly T[],
): T[];
export function sortByName<T>(
  rows: readonly T[],
  getName: (row: T) => string,
  getId?: (row: T) => string,
): T[];
export function sortByName<T>(
  rows: readonly T[],
  getName = (row: T) => (row as { name: string }).name,
  getId = (row: T) => (row as { id?: string }).id ?? "",
) {
  return rows
    .map((row) => ({ row, key: nameOrderKey(getName(row)), id: getId(row) }))
    .sort((a, b) => compareText(a.key, b.key) || compareText(a.id, b.id))
    .map(({ row }) => row);
}
