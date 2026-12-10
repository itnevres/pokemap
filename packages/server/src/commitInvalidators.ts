/**
 * One named list of "forget this cache" hooks that a hub runs after every commit (Plan 3 E10).
 * Both hubs register the caches a wild-table write can stale here instead of each keeping its own
 * hand-written clear list, so the lists cannot drift apart again. `names()` lets a test prove that
 * each cache is registered; the freshness tests prove that clearing it matters.
 */
export interface InvalidatorList {
  /** Registers `fn` under `name`; a second registration under the same name replaces the first. */
  add(name: string, fn: () => void): void;
  /** Runs every hook in registration order, even when one throws; then rethrows the first error. */
  run(): void;
  /** The registered names, in registration order. */
  names(): string[];
}

export function createInvalidatorList(): InvalidatorList {
  const hooks = new Map<string, () => void>();
  return {
    add(name, fn) { hooks.set(name, fn); },
    run() {
      let failed = false, first: unknown;
      for (const fn of hooks.values()) {
        try { fn(); }
        catch (error) { if (!failed) { failed = true; first = error; } }
      }
      if (failed) throw first;
    },
    names: () => [...hooks.keys()],
  };
}
