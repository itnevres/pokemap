import type { Project } from "@pokemap/core/project";
import type { GbcProject } from "@pokemap/core/gbc/project";
import type { EditSession } from "@pokemap/core/write/save";
import type { GbcEditSession } from "@pokemap/core/gbc/write/save";
import { loadGbcWildData } from "@pokemap/core/gbc/load/encounters";
import { stagedEncounters } from "@pokemap/core/edit/encounters";
import { openProject } from "@pokemap/core/project";
import { openGbcProject } from "@pokemap/core/gbc/project";
import { linkedSpecies } from "@pokemap/core/signs/linked";
import { offTableSigns, type OffTableSign } from "@pokemap/core/signs/offTable";
import type { UnrefreshedSign } from "./signRefresh.js";

/**
 * E11 (Plan 3 brief 3d-A): linked-sign refresh and the Indicator's species list must read the
 * STAGED wild table of the map's own session, not the pre-edit table still on disk -- the save
 * plan builds the refreshed sign text before anything is written, so a sign built from disk would
 * list the old species after the save. Both helpers answer the project unchanged when the session
 * holds nothing staged, so an empty session behaves exactly as before (view === current).
 */

/** A view project whose `encounters()` answers the session's staged wild_encounters.json. */
export function stagedGbaView(proj: Project, session: EditSession | undefined): Project {
  const staged = session ? stagedEncounters(session) : undefined;
  return staged ? { ...proj, encounters: () => staged } : proj;
}

/**
 * A view project whose `wild()` answers the staged `data/wild/*.asm` text (the session's
 * `constEdits`, folded over disk exactly as `loadGbcWildData` already does for the encounter
 * panel). A staged file that does not parse throws from the view's lazy `wild()`, so the error
 * reaches each caller's existing refusal path (never swallowed, never a silent disk read).
 */
export function stagedGbcWildView(proj: GbcProject, session: GbcEditSession | undefined): GbcProject {
  const edits = gbcStagedWildEdits(session);
  if (edits.length === 0) return proj;
  const overrides = new Map(edits.map(e => [e.path, e.after]));
  return { ...proj, wild: () => loadGbcWildData(proj.root, overrides) };
}

/** Only `data/wild/` entries are staged wild data: `constEdits` also carries trainer and add-event edits. */
function gbcStagedWildEdits(session: GbcEditSession | undefined) {
  return (session?.constEdits ?? []).filter(e => e.path.startsWith("data/wild/"));
}

/**
 * Brief 3d-B (spec E11 + Q5(a)): signs the refresh did NOT rewrite that name a species this map's
 * DISK wild table holds but its STAGED table dropped. `before`/`after` hold species display names
 * of everything the map can show (swarm sources included: a sign naming a swarm species is
 * on-table). Both sides are read from a project opened fresh from disk (cached wild data can be
 * stale). Nothing staged -> `[]`. Nothing is swallowed: a wild file (disk or staged) that does not
 * parse, or a species without a display name, throws, and `signPlan`'s existing error paths report it.
 */
export function gbaOffTableSigns(proj: Project, session: EditSession, unrefreshed: readonly UnrefreshedSign[]): OffTableSign[] {
  if (stagedEncounters(session) === undefined) return [];
  const disk = openProject(proj.paths.root);
  const before = new Set(linkedSpecies("gba", disk, session.mapName));
  const after = new Set(linkedSpecies("gba", stagedGbaView(openProject(proj.paths.root), session), session.mapName));
  return offTableSigns(unrefreshed, before, after);
}

export function gbcOffTableSigns(proj: GbcProject, session: GbcEditSession, unrefreshed: readonly UnrefreshedSign[]): OffTableSign[] {
  if (gbcStagedWildEdits(session).length === 0) return [];
  const opts = { includeSwarm: true };
  const before = new Set(linkedSpecies("gbc", openGbcProject(proj.root), session.mapName, opts));
  const after = new Set(linkedSpecies("gbc", stagedGbcWildView(openGbcProject(proj.root), session), session.mapName, opts));
  return offTableSigns(unrefreshed, before, after);
}
