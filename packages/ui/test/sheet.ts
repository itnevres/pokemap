import { readFileSync, readdirSync } from "node:fs";

// The stylesheet is split into parts under src/styles/; src/styles/index.ts imports them in cascade order. Tests read
// the sheet through these imports so the order they assert is the order the app loads.
export const stylesDir = new URL("../src/styles/", import.meta.url);

export interface SheetPart {
  file: string;
  text: string;
}

export function sheetParts(): SheetPart[] {
  const index = readFileSync(new URL("index.ts", stylesDir), "utf8");
  return [...index.matchAll(/^import "\.\/([\w-]+\.css)";/gm)].map((m) => ({
    file: m[1]!,
    text: readFileSync(new URL(m[1]!, stylesDir), "utf8"),
  }));
}

export const sheetText = (): string => sheetParts().map((p) => p.text).join("");

export const cssFilesOnDisk = (): string[] => readdirSync(stylesDir).filter((f) => f.endsWith(".css")).sort();
