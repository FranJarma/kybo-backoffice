// The same directory drives browser-side and real database ordering checks.
export const foreignNames = [
  "Pablo",
  "Øscar",
  "øscar",
  "Oscar",
  "María",
  "Łukasz",
  "łukasz",
  "Lukasz",
  "Ægir",
  "Aegir",
  "Straße",
  "Strasse",
  "Ñandú",
  "Nuria",
  "Œuvre",
  "Oeuvre",
  "Þór",
  "þór",
  "Dvořák",
  "dvorak",
  "ǆep",
  "dzep",
].map((name, i) => ({
  name,
  id: `10000000-0000-4000-8000-${String(100 - i).padStart(12, "0")}`,
}));
export function expectedNameOrder(direction: "asc" | "desc" = "asc") {
  const collator = new Intl.Collator("es-AR", { sensitivity: "base" });
  return [...foreignNames]
    .sort(
      (a, b) =>
        collator.compare(a.name, b.name) * (direction === "desc" ? -1 : 1) ||
        a.id.localeCompare(b.id),
    )
    .map((row) => row.id);
}
