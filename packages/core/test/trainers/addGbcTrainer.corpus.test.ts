import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { addGbcTrainer, type AddGbcTrainerRequest } from "../../src/trainers/addGbcTrainer.js";
import { checkPositions, readGbcClassBlocks, readGbcGroups } from "../../src/trainers/gbcTrainers.js";
import { gbcCorpusRoots, gbcRootLabel } from "../gbc/helpers/corpus.js";

// Read-only over PerfPlus and pret/pokecrystal (D22, D29): the patch is a pure function, nothing is written.
// Pins measured 2026-12-06 with an independent script: both have 67 classes after TRAINER_NONE; a class can be a
// source when at least one of its trainers has a plain NORMAL/MOVES/ITEM/ITEM_MOVES header. PerfPlus: 21 gym/elite
// classes are all TRAINERTYPE_VARIABLE (no source) and POKEMON_PROF is empty, so 45; pret: only POKEMON_PROF is empty, so 66.
const PINS = { subject: { patched: 45, skipped: 22 }, pret: { patched: 66, skipped: 1 } } as const;

const roots = gbcCorpusRoots();
const lines = (text: string): string[] => text.split(/\r?\n/);
const isSubsequence = (small: string[], big: string[]): boolean => {
  let i = 0;
  for (const line of big) if (i < small.length && small[i] === line) i++;
  return i === small.length;
};

describe.skipIf(roots.length === 0)("addGbcTrainer over the corpus (read-only)", () => {
  for (const root of roots) {
    const label = gbcRootLabel(root);
    const files: Record<string, string> = {};
    for (const name of readdirSync(join(root, "constants")).filter((n) => n.endsWith(".asm"))) {
      files[`constants/${name}`] = readFileSync(join(root, "constants", name), "utf8");
    }
    files["data/trainers/parties.asm"] = readFileSync(join(root, "data/trainers/parties.asm"), "utf8");
    files["data/trainers/party_pointers.asm"] = readFileSync(join(root, "data/trainers/party_pointers.asm"), "utf8");
    const blocks = readGbcClassBlocks(files["constants/trainer_constants.asm"]!).filter((b) => b.className !== "TRAINER_NONE");
    const groups = readGbcGroups(files["data/trainers/parties.asm"]!);

    it(`${label}: every class with a supported trainer takes a new trainer; positions stay consistent`, () => {
      let patched = 0;
      let skipped = 0;
      blocks.forEach((block, classIndex) => {
        const sourceIndex = groups[classIndex]!.trainers.findIndex((t) => t.kind !== null && t.unsupported === undefined);
        if (sourceIndex < 0) { skipped++; return; }
        const source = groups[classIndex]!.trainers[sourceIndex]!;
        const first = source.members[0]!;
        const request: AddGbcTrainerRequest = {
          from: `${block.className},${block.consts[sourceIndex]!.name}`,
          constant: `ZZNEW_${block.className}`,
          name: "NEWBIE",
          party: [{
            level: 5, species: first.species,
            ...(first.item !== undefined ? { item: first.item } : {}),
            ...(first.moves !== undefined ? { moves: first.moves } : {}),
          }],
        };
        const res = addGbcTrainer(files, request);
        if (!res.ok) throw new Error(`${request.from}: ${res.code} ${res.message}`);
        patched++;
        const [constEdit, partyEdit] = res.edits as [typeof res.edits[0], typeof res.edits[0]];
        expect(constEdit.before).toBe(files["constants/trainer_constants.asm"]);
        expect(partyEdit.before).toBe(files["data/trainers/parties.asm"]);
        expect(isSubsequence(lines(constEdit.before), lines(constEdit.after))).toBe(true);
        expect(lines(constEdit.after).length - lines(constEdit.before).length).toBe(1);
        expect(isSubsequence(lines(partyEdit.before), lines(partyEdit.after))).toBe(true);
        expect(lines(partyEdit.after).length - lines(partyEdit.before).length).toBe(5);
        const newBlocks = readGbcClassBlocks(constEdit.after);
        const newGroups = readGbcGroups(partyEdit.after);
        const bad = checkPositions(newBlocks, newGroups).filter((c) => !c.ok);
        expect(bad.map((c) => `${c.className}: ${c.reason}`)).toEqual([]);
        const newBlock = newBlocks.find((b) => b.className === block.className)!;
        expect(newBlock.consts.at(-1)!.name).toBe(request.constant);
        const added = newGroups[classIndex]!.trainers.at(-1)!;
        expect(added.name).toBe("NEWBIE");
        expect(added.kind).toBe(source.kind);
        expect(added.typeText).toBe(source.typeText);
        expect(added.members).toHaveLength(1);
        // every other group is untouched
        expect(newGroups.map((g) => g.trainers.length))
          .toEqual(groups.map((g, i) => g.trainers.length + (i === classIndex ? 1 : 0)));
      });
      expect({ patched, skipped }).toEqual(PINS[label]);
    });

    it(`${label}: an unknown source and (PerfPlus) a VARIABLE source are refused`, () => {
      const emptyClass = blocks.findIndex((b) => b.consts.length === 0);
      expect(emptyClass).toBeGreaterThanOrEqual(0);
      const res = addGbcTrainer(files, { from: `${blocks[emptyClass]!.className},NOPE`, constant: "ZZNEW", name: "X", party: [{ level: 5, species: "RATTATA" }] });
      expect(res.ok).toBe(false);
      if (label === "subject") {
        const variable = groups.flatMap((g, i) => g.trainers.map((t, j) => ({ t, i, j }))).find(({ t }) => t.typeText.includes("VARIABLE"))!;
        const res2 = addGbcTrainer(files, { from: `${blocks[variable.i]!.className},${blocks[variable.i]!.consts[variable.j]!.name}`, constant: "ZZNEW", name: "X", party: [{ level: 5, species: "RATTATA" }] });
        expect(res2.ok).toBe(false);
        if (!res2.ok) expect(res2.code).toBe("SOURCE_UNSUPPORTED");
      }
    });
  }
});
