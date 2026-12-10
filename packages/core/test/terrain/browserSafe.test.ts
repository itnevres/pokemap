import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The map editor imports `terrain/*` for the hover preview (Plan 14B trap 6, spec T13), so everything it imports at
// runtime ends up in the browser bundle, where `node:` modules do not exist. Modelled on world/patternsBrowserSafe.test.ts.
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");
const TERRAIN = resolve(SRC, "terrain");
const BUILTINS = ["fs", "path", "os", "crypto", "child_process", "url", "stream", "util", "zlib"];

function runtimeImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  // `import x from "y"` and `export ... from "y"`, but not `import type ...` (erased at build time).
  for (const match of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+["']([^"']+)["']/gm)) found.push(match[1]!);
  for (const match of text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) found.push(match[1]!);
  // Dynamic `import("x")` and `require("x")` also end up in the bundle graph.
  for (const match of text.matchAll(/(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push(match[1]!);
  return found;
}

describe("core/src/terrain is safe to bundle for the browser (Plan 14B T13)", () => {
  it("no file reachable from any terrain module imports a node: module or a bare Node builtin", () => {
    const seen = new Set<string>();
    const offenders: string[] = [];
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of runtimeImports(file)) {
        if (spec.startsWith("node:") || BUILTINS.includes(spec)) {
          offenders.push(`${file.slice(SRC.length)} imports ${spec}`);
        } else if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec.replace(/\.js$/, ".ts"));
          if (existsSync(target)) visit(target);
          else offenders.push(`${file.slice(SRC.length)} imports ${spec}, which does not resolve`);
        }
      }
    };
    const entries = readdirSync(TERRAIN).filter((name) => name.endsWith(".ts"));
    expect(entries).toEqual(expect.arrayContaining(["mask.ts", "model.ts", "resolve.ts"]));
    for (const name of entries) visit(resolve(TERRAIN, name));
    expect(seen.size).toBeGreaterThanOrEqual(entries.length);
    expect(offenders).toEqual([]);
  });
});
