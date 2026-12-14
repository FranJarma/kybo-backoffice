import { latinGroups, latinExpansions } from "./latin-primary-weights";

// Each primary weight gets one scalar in increasing code-point order. Choose
// the tokens from the mapped alphabet so unmapped characters cannot collide.
const tokens = Array.from(latinGroups.join("")).sort(
  (a, b) => a.codePointAt(0)! - b.codePointAt(0)!,
);
const weights = new Map<string, string>();
for (const [index, group] of latinGroups.entries()) {
  for (const letter of group) weights.set(letter, tokens[index]);
}
export const atomicLetters = [...weights.keys()].join("");
export const atomicWeights = [...weights.values()].join("");
export const expansionSpellings: Record<string, string> = {};
for (const [group, spelling] of latinExpansions) {
  const key = Array.from(spelling, (letter) => weights.get(letter)!).join("");
  for (const letter of group) {
    expansionSpellings[letter] = spelling;
    weights.set(letter, key);
  }
}
export const expansionPattern =
  "[" + Object.keys(expansionSpellings).join("") + "]";
export function latinNameKey(value: string) {
  const folded = value
    .normalize("NFD")
    .replace(/[nN]\u0303/g, "ñ")
    .replace(/[\u0300-\u036f]/g, "");
  return Array.from(folded, (letter) => weights.get(letter) ?? letter).join("");
}
