import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// The stylesheet is split into parts under src/styles/; src/styles/index.ts imports them in cascade order. Tests read
// the sheet through these imports so the order they assert is the order the app loads. Path from the working
// directory (the repo root, or packages/ui), not import.meta.url: jsdom test files do not get a file: URL.
export const stylesDir = [resolve(process.cwd(), "packages/ui/src/styles"), resolve(process.cwd(), "src/styles")].find((d) => existsSync(d))!;

export interface SheetPart {
  file: string;
  text: string;
}

export function sheetParts(): SheetPart[] {
  const index = readFileSync(join(stylesDir, "index.ts"), "utf8");
  return [...index.matchAll(/^import "\.\/([\w-]+\.css)";/gm)].map((m) => ({
    file: m[1]!,
    text: readFileSync(join(stylesDir, m[1]!), "utf8"),
  }));
}

export const sheetText = (): string => sheetParts().map((p) => p.text).join("");

export const cssFilesOnDisk = (): string[] => readdirSync(stylesDir).filter((f) => f.endsWith(".css")).sort();
