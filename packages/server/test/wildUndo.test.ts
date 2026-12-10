import { describe, expect, it } from "vitest";
import { setEncounterSlot } from "@pokemap/core/edit/encounters";
import { stageWildRate } from "@pokemap/core/gbc/edit/wild";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { openProject } from "@pokemap/core/project";
import { GBC_SUBJECT_ROOT, hasGbcProject } from "@pokemap/core/test/gbc/helpers/corpus.js";
import { SUBJECT_ROOT, hasProject, subjectOnly } from "../../core/test/helpers/corpus.js";
import { createEditSessionStore, snapshotCommand, snapshotOf } from "../src/editSessions.js";
import { createGbcEditSessionStore, gbcSnapshotOf } from "../src/gbcEditSessions.js";

// Staging a wild edit only reads the project files; nothing here writes to disk.

describe.skipIf(!hasProject(SUBJECT_ROOT))("GBA encounter edits ride the undo stack", () => {
  const project = subjectOnly(() => openProject(SUBJECT_ROOT));

  /** A level change that is certainly a change (max up, or min down when max is already 100). */
  const changeFor = (slot: { minLevel: number; maxLevel: number }) => slot.maxLevel < 100
    ? { field: "max_level" as const, value: slot.maxLevel + 1 }
    : { field: "min_level" as const, value: slot.minLevel - 1 };

  function stagedEntry() {
    const group = project.encounters().groups.get("gWildMonHeaders")!;
    const entry = group.entries.find((e) => e.methods.land_mons && e.baseLabel);
    expect(entry, "the subject has a land_mons entry").toBeDefined();
    const mons = entry!.methods.land_mons!.mons;
    return { baseLabel: entry!.baseLabel!, first: changeFor(mons[0]!), second: changeFor(mons[1]!) };
  }

  it("undo clears a staged encounter edit back to undefined and clears isDirty; redo restores it", () => {
    const { session, stack } = createEditSessionStore(project).open("NewBarkTown_Lab");
    const { baseLabel, first: { field, value } } = stagedEntry();
    expect(session.encounterEdits).toBeUndefined();

    const prev = snapshotOf(session);
    setEncounterSlot(project, session, { baseLabel, method: "land_mons", slot: 0, field, value }, []);
    expect(session.encounterEdits?.edits.length).toBe(1);
    const staged = structuredClone(session.encounterEdits);
    stack.push(session, snapshotCommand("encounter edit", prev, snapshotOf(session)));
    expect(session.isDirty).toBe(true);

    stack.undo(session);
    expect(session.encounterEdits).toBeUndefined();
    expect(session.isDirty).toBe(false);

    stack.redo(session);
    expect(session.encounterEdits).toEqual(staged);
    expect(session.isDirty).toBe(true);
  });

  it("restoring an earlier snapshot brings the earlier state back exactly and leaves the later staged object unmutated", () => {
    const { session, stack } = createEditSessionStore(project).open("NewBarkTown_Lab");
    const { baseLabel, first: { field, value }, second } = stagedEntry();
    setEncounterSlot(project, session, { baseLabel, method: "land_mons", slot: 0, field, value }, []);
    const afterFirst = snapshotOf(session);
    const oneEdit = structuredClone(session.encounterEdits);

    setEncounterSlot(project, session, { baseLabel, method: "land_mons", slot: 1, field: second.field, value: second.value }, []);
    const later = session.encounterEdits!;
    const twoEdits = structuredClone(later);
    expect(later.edits.length).toBeGreaterThan(oneEdit!.edits.length);
    // staging the second edit did not rewrite what the first snapshot holds
    expect(afterFirst.encounterEdits).toEqual(oneEdit);

    stack.push(session, snapshotCommand("second", afterFirst, snapshotOf(session)));
    stack.undo(session);
    expect(session.encounterEdits).toEqual(oneEdit);
    // the object the undone command carries still holds the two-edit state, so redo is exact
    expect(later).toEqual(twoEdits);
    stack.redo(session);
    expect(session.encounterEdits).toEqual(twoEdits);
  });
});

describe.skipIf(!hasGbcProject(GBC_SUBJECT_ROOT))("GBC wild constEdits ride the undo stack", () => {
  it("undo drops a staged wild constEdits entry and clears isDirty; redo restores it", () => {
    const proj = openGbcProject(GBC_SUBJECT_ROOT);
    const grass = proj.wild().grass.find((g) => !g.swarm)!;
    const map = proj.maps.find((m) => m.constName === grass.mapConst)!;
    const { session, stack } = createGbcEditSessionStore(proj).open(map.name);
    expect(session.constEdits ?? []).toEqual([]);

    const current = parseInt(grass.rates.morn.raw, 10);
    const prev = gbcSnapshotOf(session);
    stageWildRate(proj.root, session, { file: grass.file, mapId: grass.mapConst, kind: "grass" }, { time: "morn", percent: current === 9 ? 8 : 9 });
    expect(session.constEdits).toHaveLength(1);
    expect(session.constEdits![0]!.path).toBe(grass.file);
    const staged = structuredClone(session.constEdits);
    stack.push(session, snapshotCommand("wild rate", prev, gbcSnapshotOf(session)));
    expect(session.isDirty).toBe(true);

    stack.undo(session);
    expect(session.constEdits).toEqual([]);
    expect(session.isDirty).toBe(false);

    stack.redo(session);
    expect(session.constEdits).toEqual(staged);
    expect(session.isDirty).toBe(true);
  });
});
