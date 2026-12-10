import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseConstDefs } from "../../../src/gbc/load/asm.js";
import { parseTreemonMaps, parseTreemonSets } from "../../../src/gbc/load/encounters.js";
import { patchTreemonList, patchTreemonMap, type TreemonList } from "../../../src/gbc/write/treemonPatch.js";
import { gbcCorpusRoots } from "../helpers/corpus.js";

const roots = gbcCorpusRoots();

function setNamesOf(root: string): string[] {
  const consts = parseConstDefs(readFileSync(join(root, "constants/pokemon_data_constants.asm"), "utf8"));
  return [...consts]
    .filter(([name]) => name.startsWith("TREEMON_SET_"))
    .sort((a, b) => a[1] - b[1])
    .map(([name]) => name);
}

const LABEL = /^\.?[A-Za-z_][A-Za-z0-9_]*::?\s*(?:;.*)?$/;

/**
 * A READER-ONLY copy for enumerating rows. pret/pokecrystal's first set is
 * `TreeMonSet_None`, a label with only a comment and no lists at all;
 * `parseTreemonSets` (an existing reader, not this task's code) refuses a
 * section with no `db -1` list. Giving only such data-less sections a
 * terminator lets the reader enumerate them as zero rows while every
 * data-bearing section is left byte-identical and still parse-checked. The
 * patches themselves always run against the untouched file text.
 */
function readerText(text: string): string {
  const lines = text.split(/\r\n|\n/);
  const labels: number[] = [];
  for (const [index, line] of lines.entries()) if (LABEL.test(line)) labels.push(index);
  const groups: { start: number; end: number }[] = [];
  for (let i = 0; i < labels.length;) {
    let j = i;
    while (j + 1 < labels.length && lines.slice(labels[j]! + 1, labels[j + 1]!).every((line) => line.trim() === "")) j++;
    groups.push({ start: labels[j]!, end: j + 1 < labels.length ? labels[j + 1]! : lines.length });
    i = j + 1;
  }
  const inserts = new Set(groups
    .filter((group) => lines.slice(group.start + 1, group.end)
      .every((line) => line.trim() === "" || line.trim().startsWith(";")))
    .map((group) => group.end));
  const out: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (inserts.has(index)) out.push("\tdb -1");
    out.push(line);
  }
  if (inserts.has(lines.length)) out.push("\tdb -1");
  return out.join("\n");
}

it.skipIf(roots.length === 0)("every reference treemon set/list/row and map row has a zero-byte no-op patch", () => {
  for (const root of roots) {
    const treemonsPath = join(root, "data/wild/treemons.asm");
    const mapsPath = join(root, "data/wild/treemon_maps.asm");
    if (existsSync(treemonsPath)) {
      const text = readFileSync(treemonsPath, "utf8");
      const sets = parseTreemonSets(readerText(text), setNamesOf(root));
      for (const set of sets) {
        const lists: { list: TreemonList; records: { percent: number; species: string; level: number }[] }[] = [{ list: "common", records: set.common }];
        if (set.rare) lists.push({ list: "rare", records: set.rare });
        for (const { list, records } of lists) {
          for (const [index, record] of records.entries()) {
            expect(
              patchTreemonList(text, set.index, list, [{ index, percent: record.percent, species: record.species, level: record.level }]),
              `${root}/data/wild/treemons.asm: ${set.constName} ${list}[${index}]`,
            ).toBe(text);
          }
        }
      }
    }
    if (existsSync(mapsPath)) {
      const text = readFileSync(mapsPath, "utf8");
      const parsed = parseTreemonMaps(text);
      for (const entry of [...parsed.treemonMaps, ...parsed.rockMonMaps]) {
        const table = parsed.treemonMaps.includes(entry) ? "tree" : "rock";
        expect(patchTreemonMap(text, table, entry.mapConst, entry.setConst), `${root}/data/wild/treemon_maps.asm: ${table} ${entry.mapConst}`).toBe(text);
      }
    }
  }
});
