import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The editor UI imports `world/patterns.ts` (the saved-pattern compatibility check), so everything it imports at
// runtime ends up in the browser bundle, where `node:` modules do not exist. Plan 14A 14A-6 live check: a
// `node:path` import two files down blanked the whole app while every jsdom test stayed green.
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");

function runtimeImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  // `import x from "y"` and `export ... from "y"`, but not `import type ...` (erased at build time).
  for (const match of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gm)) found.push(match[1]!);
  for (const match of text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) found.push(match[1]!);
  return found;
}

describe("world/patterns.ts is safe to bundle for the browser (Plan 14A 14A-6)", () => {
  it("no file reachable through its runtime imports imports a node: module or a bare Node builtin", () => {
    const seen = new Set<string>();
    const offenders: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of runtimeImports(file)) {
        if (spec.startsWith("node:") || ["fs", "path", "os", "crypto", "child_process", "url"].includes(spec)) {
          offenders.push(`${file.slice(SRC.length)} imports ${spec}`);
        } else if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec.replace(/\.js$/, ".ts"));
          if (existsSync(target)) visit(target);
        }
      }
    };
    visit(resolve(SRC, "world/patterns.ts"));
    expect(seen.size).toBeGreaterThan(1); // it does follow the canonicalTilesetPath import
    expect(offenders).toEqual([]);
  });
});
