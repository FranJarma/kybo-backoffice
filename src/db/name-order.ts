import { sql, type SQLWrapper } from "drizzle-orm";
import {
  atomicLetters,
  atomicWeights,
  expansionPattern,
  expansionSpellings,
} from "@/lib/latin-name-order";

const spellings = JSON.stringify(expansionSpellings);
// Reuse the browser's Latin primary weights. PostgreSQL C compares the resulting
// scalars in code-point order. Only names containing expansions (e.g. œ or ß)
// need a character scan before the common single-pass translation.
export function nameOrderKeySql(column: SQLWrapper) {
  const normalized = sql`regexp_replace(regexp_replace(normalize(${column}, NFD) collate "C", ${"[nN]\u0303"}, 'ñ','g'), ${"[\u0300-\u036f]"}, '', 'g')`;
  return sql`translate(case when ${normalized} ~ ${expansionPattern} then
  (select string_agg(coalesce(${spellings}::jsonb ->> part.letter, part.letter), '' order by part.position)
   from string_to_table(${normalized}, null) with ordinality as part(letter,position))
  else ${normalized} end, ${atomicLetters}, ${atomicWeights}) collate "C"`;
}
