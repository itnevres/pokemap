import { afterAll, beforeAll, describe, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";
import { openGbcProject, type GbcProject } from "../../../src/gbc/project.js";
import { planNewGbcMap, type NewGbcMapPlan } from "../../../src/gbc/edit/newMap.js";
import { GBC_DIRECTIONS, gbcPlaceFromConnection, gbcReciprocal } from "../../../src/gbc/edit/connections.js";
import { buildGbcWorld } from "../../../src/gbc/world/connections.js";
import { writeFilesAtomically } from "../../../src/write/atomic.js";
import { copyGbcSubjectToTemp, GBC_SUBJECT_ROOT, hasGbcProject, itWithGbcCorpus, removeTemp } from "../helpers/corpus.js";

/** Planning only reads; every write goes to one scratch copy, put back after each test. */
let root = "";
beforeAll(() => {
  if (hasGbcProject(GBC_SUBJECT_ROOT)) root = copyGbcSubjectToTemp();
}, 120_000);
afterAll(() => {
  if (root) removeTemp(root);
}, 120_000);

function hashFiles(): Map<string, string> {
  const out = new Map<string, string>();
  for (const dir of ["maps", "constants", "data"]) {
    for (const e of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const p = join(e.parentPath, e.name);
      out.set(relative(root, p).split(sep).join("/"), createHash("sha256").update(readFileSync(p)).digest("hex"));
    }
  }
  return out;
}

function restore(plan: NewGbcMapPlan): void {
  for (const f of plan.files) {
    if (f.before) writeFileSync(f.path, f.before);
    else rmSync(f.path, { force: true });
  }
}

/** Lines of `before` that `after` no longer holds in order. */
function lostLines(before: string, after: string): string[] {
  const rest = after.split("\n");
  let at = 0;
  return before.split("\n").filter((line) => {
    const found = rest.indexOf(line, at);
    if (found < 0) return true;
    at = found + 1;
    return false;
  });
}

/** The first map with other connections but a free `dir` side. */
function pickNeighbour(proj: GbcProject, dir: string): string {
  const m = proj.maps.find((x) => x.width >= 4 && x.height >= 4 && x.connections.length > 0 && x.connections.every((c) => c.direction !== dir));
  if (!m) throw new Error(`no map with a free ${dir} side`);
  return m.name;
}

const groupOf = (proj: GbcProject, name: string): string => proj.groupNames()[proj.map(name).group - 1]!;

describe("planNewGbcMap on the GBC subject", () => {
  for (const dir of GBC_DIRECTIONS) {
    const name = `PmTest_${dir}`;
    itWithGbcCorpus(`creates a connected map on a free ${dir} side and reloads it`, () => {
      const before = openGbcProject(root);
      const conflicts = buildGbcWorld(before).conflicts;
      expect(conflicts.length).toBe(2);
      const nb = before.map(pickNeighbour(before, dir));
      const plan = planNewGbcMap(before, {
        name,
        group: groupOf(before, nb.name),
        source: { kind: "blank", width: 5, height: 4 },
        connection: { neighbour: nb.name, direction: dir, offset: 1 },
      });
      expect(plan.refusals).toEqual([]);
      expect(plan.files.length).toBe(7);

      const hashes = hashFiles();
      writeFilesAtomically(plan.files, root);
      try {
        const after = openGbcProject(root);
        const made = after.map(name);
        expect([made.width, made.height]).toEqual([5, 4]);
        expect([...readFileSync(join(root, made.blkPath))]).toEqual(Array(20).fill(nb.border));

        const world = buildGbcWorld(after);
        const nbAt = world.placements.get(nb.name)!;
        const at = world.placements.get(name)!;
        const rel = gbcPlaceFromConnection({ x: 0, y: 0, width: nb.width, height: nb.height }, { width: 5, height: 4 }, dir, 1);
        expect({ x: at.x, y: at.y }).toEqual({ x: nbAt.x + rel.x, y: nbAt.y + rel.y });
        expect(world.conflicts).toEqual(conflicts);

        const back = gbcReciprocal(dir, 1);
        expect(made.connections).toEqual([{ direction: back.direction, targetName: nb.name, targetConst: nb.constName, offset: back.offset }]);
        expect(after.map(nb.name).connections).toContainEqual({ direction: dir, targetName: name, targetConst: made.constName, offset: 1 });
        expect(after.map(nb.name).connections.length).toBe(nb.connections.length + 1);

        // Only the planned paths changed or appeared.
        const now = hashFiles();
        expect(now.size).toBe(hashes.size + 2);
        expect([...now.keys()].filter((k) => hashes.get(k) !== now.get(k)).sort())
          .toEqual(plan.files.map((f) => relative(root, f.path).split(sep).join("/")).sort());

        // Every old line survives; only the neighbour's direction set is rewritten.
        for (const f of plan.files) {
          if (!f.before) continue;
          const lost = lostLines(f.before.toString("utf8"), f.after.toString("utf8"));
          if (f.path.endsWith("attributes.asm")) {
            expect(lost.length).toBe(1);
            expect(lost[0]).toContain(`map_attributes ${nb.name},`);
          } else expect(lost).toEqual([]);
        }
      } finally {
        restore(plan);
      }
    }, 60_000);
  }

  itWithGbcCorpus("takes the subject's own header values as overrides, the music expression included", () => {
    const proj = openGbcProject(root);
    const m = proj.maps.find((x) => x.music.includes("|"))!;
    const { environment, landmark, music, phoneFlag, palette, fishGroup } = m;
    const plan = planNewGbcMap(proj, {
      name: "PmHeader",
      group: groupOf(proj, m.name),
      source: { kind: "copy", fromMap: m.name },
      header: { environment, landmark, music, phoneFlag, palette, fishGroup },
    });
    expect(plan.refusals).toEqual([]);
  }, 60_000);

  itWithGbcCorpus("generates the .asm of FuchsiaPokecenter2FBeta without its warp, under the new name", () => {
    const proj = openGbcProject(root);
    const plan = planNewGbcMap(proj, {
      name: "PmGolden",
      group: groupOf(proj, "FuchsiaPokecenter2FBeta"),
      source: { kind: "copy", fromMap: "FuchsiaPokecenter2FBeta" },
    });
    expect(plan.refusals).toEqual([]);
    const original = readFileSync(join(root, "maps/FuchsiaPokecenter2FBeta.asm"), "utf8");
    const warp = /^\twarp_event .*\r?\n/m;
    expect(original).toMatch(warp);
    const made = plan.files.find((f) => f.path.endsWith("PmGolden.asm"))!;
    expect(made.after.toString("utf8")).toBe(original.replace(warp, "").split("FuchsiaPokecenter2FBeta").join("PmGolden"));
    const blk = plan.files.find((f) => f.path.endsWith("PmGolden.blk"))!;
    expect(blk.after).toEqual(readFileSync(join(root, proj.map("FuchsiaPokecenter2FBeta").blkPath)));
    expect(existsSync(made.path)).toBe(false);
  }, 60_000);
});
