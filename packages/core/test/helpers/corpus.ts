import { existsSync } from "node:fs";
import { it } from "vitest";
import { testConfig } from "./testRoots.js";
import { projectPaths } from "../../src/config/paths.js";

const config = testConfig();

export const SUBJECT_ROOT = config.projectPath;
export const REFERENCE_ROOTS = config.referenceProjects;

/** A decomp checkout is "present" if the one file every engine has is there. */
export const hasProject = (root: string): boolean =>
  existsSync(projectPaths(root).layoutsJson);

/** Skips rather than fails when the subject decomp is not on this machine. */
export const itWithCorpus = it.skipIf(!hasProject(SUBJECT_ROOT));

/**
 * Loads something derived from the subject (a Project, parsed files) at module level without
 * breaking collection when the subject is absent (CI has no private subject). Absent, it returns a
 * stand-in that throws on any use, so a test that needs the subject but is not guarded with
 * itWithCorpus fails loudly instead of passing or hiding.
 */
export function subjectOnly<T extends object>(load: () => T): T {
  if (hasProject(SUBJECT_ROOT)) return load();
  return new Proxy({} as T, {
    get(_target, key) {
      if (typeof key === "symbol" || key === "then") return undefined;
      throw new Error(`The GBA subject repo is not present, so "${key}" is unavailable: guard this test with itWithCorpus`);
    },
  });
}

export const availableReferenceRoots = (): string[] => REFERENCE_ROOTS.filter(hasProject);

/**
 * A reference engine by directory name, e.g. `referenceRoot("pokefirered")`.
 * Returns undefined when that engine is not configured or not checked out,
 * so a caller can skip rather than fail.
 */
export const referenceRoot = (name: string): string | undefined =>
  REFERENCE_ROOTS.find((r) => projectPaths(r).root.split("/").pop() === name && hasProject(r));
