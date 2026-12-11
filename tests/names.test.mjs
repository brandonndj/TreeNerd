// How NParks' species names are shown (public/names.js): placeholders aren't shown as names.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as names from "../public/names.js";
const { commonName, scientificName, speciesLabel, scientificSub, UNIDENTIFIED_LABEL } = names;

test("NParks' placeholder common names count as no common name", () => {
  for (const p of ["Tree", "Palm", "Unknown", "tree ", "ZZ-Native sp", "ZZ"]) assert.equal(commonName(p), null, p);
  for (const n of ["Rain Tree", "Wild Date Palm", "Sea Almond", "雨树", "Palmyra"]) assert.equal(commonName(n), n);
  assert.equal(commonName(null), null);
  assert.equal(commonName(""), null);
});

test("scientific names: 'Wild Species' is no species, 'Genus Species' is 'Genus sp.'", () => {
  assert.equal(scientificName("Wild Species"), null);
  assert.equal(scientificName("Leptospermum Species"), "Leptospermum sp.");
  assert.equal(scientificName("Samanea saman"), "Samanea saman");
  assert.equal(scientificName("Ficus species"), "Ficus sp."); // whatever the case NParks uses
  assert.equal(scientificName("Antidesma cuspidatum var. cuspidatum"), "Antidesma cuspidatum var. cuspidatum");
  assert.equal(scientificName(null), null);
});

test("the label a tree goes by", () => {
  assert.equal(speciesLabel("Rain Tree", "Samanea saman"), "Rain Tree");
  assert.equal(speciesLabel("Tree", "Knema laurina"), "Knema laurina");
  assert.equal(speciesLabel("Palm", "Averrhoa dolichocarpa"), "Averrhoa dolichocarpa"); // not a palm
  assert.equal(speciesLabel("Tree", "Horsfieldia Species"), "Horsfieldia sp.");
  assert.equal(speciesLabel(null, "Wild Species"), UNIDENTIFIED_LABEL);
  assert.equal(speciesLabel("ZZ-Native sp", "Wild Species"), UNIDENTIFIED_LABEL);
  assert.equal(speciesLabel(null, null), "Tree");
  // under the label: the scientific name, unless the label already is it
  assert.equal(scientificSub("Rain Tree", "Samanea saman"), "Samanea saman");
  assert.equal(scientificSub("Tree", "Knema laurina"), "");
  assert.equal(scientificSub("Copperleaf", "Wild Species"), "");
});

test("tree card heading: the scientific name, with the common name under it", () => {
  const { treeHeading, scientificParts } = names;
  assert.deepEqual(treeHeading("Rain Tree", "Samanea saman"), { title: "Samanea saman", scientific: true, common: "Rain Tree" });
  assert.deepEqual(treeHeading("Tree", "Horsfieldia Species"), { title: "Horsfieldia sp.", scientific: true, common: null });
  assert.deepEqual(treeHeading("Copperleaf", "Wild Species"), { title: "Copperleaf", scientific: false, common: null });
  assert.deepEqual(treeHeading(null, "Wild Species"), { title: "Species not identified", scientific: false, common: null });
  // ranks, "sp.", the hybrid sign and cultivar names aren't italic
  const roman = (n) => scientificParts(n).filter((p) => !p.italic).map((p) => p.text);
  assert.deepEqual(roman("Samanea saman"), []);
  assert.deepEqual(roman("Antidesma cuspidatum var. cuspidatum"), ["var."]);
  assert.deepEqual(roman("Azadirachta indica 'Black Leaf'"), ["'Black Leaf'"]);
  assert.deepEqual(roman("Citrus × aurantiifolia"), ["×"]);
  assert.deepEqual(roman("Horsfieldia sp."), ["sp."]);
});
