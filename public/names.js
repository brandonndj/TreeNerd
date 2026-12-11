// How species names from NParks are shown. Used by the app (public/app.js) and by the Worker's page titles
// and link previews (src/pages.ts), so both say the same. Tested in tests/names.test.mjs.
//
// NParks' records use a few placeholders where a name wasn't recorded (see docs/DECISIONS.md):
//   - common names "Tree", "Palm" and "Unknown", and internal codes starting "ZZ" (such as "ZZ-Native sp").
//     "Palm" is even given to a species that isn't a palm, so these are treated as no common name;
//   - the scientific name "Wild Species" for a tree whose species wasn't identified;
//   - "<Genus> Species" where only the genus is known, written the usual way as "<Genus> sp.".
// The records themselves (and the CSV download) keep NParks' text unchanged.

const PLACEHOLDER_COMMON = /^(tree|palm|unknown|zz\b.*)$/i;
const UNIDENTIFIED = /^wild species$/i;
export const UNIDENTIFIED_LABEL = "Species not identified";

/** A common name, or null when NParks' record holds a placeholder instead of one. */
export function commonName(common) {
  const c = typeof common === "string" ? common.trim() : "";
  return c && !PLACEHOLDER_COMMON.test(c) ? c : null;
}

/** A scientific name as shown: null for "Wild Species" (no species recorded), "Genus sp." for "Genus Species". */
export function scientificName(scientific) {
  const s = typeof scientific === "string" ? scientific.trim() : "";
  if (!s || UNIDENTIFIED.test(s)) return null;
  const genusOnly = /^(\S+) species$/i.exec(s);
  return genusOnly ? `${genusOnly[1]} sp.` : s;
}

/** The name a tree or species goes by: its common name, else its scientific name, else a plain description. */
export function speciesLabel(common, scientific) {
  return commonName(common) || scientificName(scientific) || (UNIDENTIFIED.test(String(scientific ?? "").trim()) ? UNIDENTIFIED_LABEL : "Tree");
}

/** The scientific name to show under a label, or "" when the label already is it (or there's none). */
export function scientificSub(common, scientific) {
  return commonName(common) ? scientificName(scientific) || "" : "";
}

// In a scientific name, ranks ("var.", "subsp.", "f."), "sp.", the hybrid sign and cultivar names in quotes
// aren't italicised (botanical convention): "Ficus benjamina 'Variegata'", "Antidesma cuspidatum var. cuspidatum".
const ROMAN = new Set(["var.", "subsp.", "ssp.", "f.", "sp.", "spp.", "cv.", "×", "x"]);

/** A scientific name in pieces, each marked whether it's italic. */
export function scientificParts(name) {
  const parts = [];
  for (const m of String(name ?? "").trim().matchAll(/'[^']*'?|\S+/g)) {
    const w = m[0];
    parts.push({ text: w, italic: !(ROMAN.has(w) || w.startsWith("'")) });
  }
  return parts;
}

/**
 * A tree card's heading: the scientific name (what NParks officers go by), with the common name under it.
 * Without a scientific name, the common name (or "Species not identified") is the heading.
 */
export function treeHeading(common, scientific) {
  const sci = scientificName(scientific);
  return sci ? { title: sci, scientific: true, common: commonName(common) }
    : { title: speciesLabel(common, scientific), scientific: false, common: null };
}
