import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectEngineFamily, probeEngineFamily } from "../src/family.js";
import { testConfig } from "./helpers/testRoots.js";

const roots: string[] = [];
function makeRoot(): string {
  const r = mkdtempSync(join(tmpdir(), "pokemap-family-"));
  roots.push(r);
  return r;
}
function touch(root: string, relPath: string): void {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "");
}

afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

describe("detectEngineFamily", () => {
  it("detects gba from include/fieldmap.h", () => {
    const root = makeRoot();
    touch(root, "include/fieldmap.h");
    expect(detectEngineFamily(root)).toBe("gba");
  });

  it("detects gbc from data/maps/attributes.asm + constants/map_constants.asm", () => {
    const root = makeRoot();
    touch(root, "data/maps/attributes.asm");
    touch(root, "constants/map_constants.asm");
    expect(detectEngineFamily(root)).toBe("gbc");
  });

  it("throws (not gbc) when only attributes.asm exists, without map_constants.asm", () => {
    // Kills the mutant "gbc = attributes.asm alone": both gbc markers are
    // required (AND), and this is the case where relying on OR would
    // misdetect gbc from a half-match.
    const root = makeRoot();
    touch(root, "data/maps/attributes.asm");
    expect(() => detectEngineFamily(root)).toThrow(/map_constants\.asm/);
    expect(() => detectEngineFamily(root)).toThrow(/attributes\.asm/);
  });

  it("throws naming every probed path when both families match", () => {
    const root = makeRoot();
    touch(root, "include/fieldmap.h");
    touch(root, "data/maps/attributes.asm");
    touch(root, "constants/map_constants.asm");
    expect(() => detectEngineFamily(root)).toThrow(/fieldmap\.h/);
    expect(() => detectEngineFamily(root)).toThrow(/attributes\.asm/);
    expect(() => detectEngineFamily(root)).toThrow(/map_constants\.asm/);
  });

  it("throws naming every probed path when neither family matches", () => {
    const root = makeRoot();
    expect(() => detectEngineFamily(root)).toThrow(/fieldmap\.h/);
    expect(() => detectEngineFamily(root)).toThrow(/attributes\.asm/);
    expect(() => detectEngineFamily(root)).toThrow(/map_constants\.asm/);
  });

  it("throws a distinct pokeyellow-shaped message, not gbc, for Yellow's shape", () => {
    const root = makeRoot();
    mkdirSync(join(root, "data/maps/headers"), { recursive: true });
    touch(root, "constants/map_constants.asm");
    // No data/maps/attributes.asm -- this is what distinguishes Yellow's shape.
    expect(() => detectEngineFamily(root)).toThrow(/pokeyellow/i);
    expect(() => detectEngineFamily(root)).toThrow(/Plan 8/);
  });

  // Real roots, guarded so this suite still passes on a machine without them checked out.
  const cfg = testConfig();

  it("real gba root from config.projectPath -> gba", () => {
    if (!existsSync(`${cfg.projectPath}/include/fieldmap.h`)) return;
    expect(detectEngineFamily(cfg.projectPath)).toBe("gba");
  });

  it("real gbc root from config.gbc.projectPath -> gbc", () => {
    const gbcRoot = cfg.gbc?.projectPath;
    if (!gbcRoot || !existsSync(`${gbcRoot}/data/maps/attributes.asm`)) return;
    expect(detectEngineFamily(gbcRoot)).toBe("gbc");
  });

  it("real pokeyellow root throws the Yellow message", () => {
    const yellowRoot = cfg.yellowPath;
    if (!yellowRoot) return;
    if (!existsSync(`${yellowRoot}/data/maps/headers`)) return;
    expect(() => detectEngineFamily(yellowRoot)).toThrow(/pokeyellow/i);
  });
});

describe("probeEngineFamily", () => {
  it("gba -> \"gba\"", () => {
    const root = makeRoot();
    touch(root, "include/fieldmap.h");
    expect(probeEngineFamily(root)).toBe("gba");
  });

  it("gbc -> \"gbc\"", () => {
    const root = makeRoot();
    touch(root, "data/maps/attributes.asm");
    touch(root, "constants/map_constants.asm");
    expect(probeEngineFamily(root)).toBe("gbc");
  });

  it("both families' markers -> \"unsupported\", never throws", () => {
    const root = makeRoot();
    touch(root, "include/fieldmap.h");
    touch(root, "data/maps/attributes.asm");
    touch(root, "constants/map_constants.asm");
    expect(probeEngineFamily(root)).toBe("unsupported");
  });

  it("pokeyellow shape -> \"unsupported\", never throws", () => {
    const root = makeRoot();
    mkdirSync(join(root, "data/maps/headers"), { recursive: true });
    touch(root, "constants/map_constants.asm");
    expect(probeEngineFamily(root)).toBe("unsupported");
  });

  it("only attributes.asm (half a gbc match, no map_constants.asm) -> \"unsupported\", not null", () => {
    const root = makeRoot();
    touch(root, "data/maps/attributes.asm");
    expect(probeEngineFamily(root)).toBe("unsupported");
  });

  it("empty tree -> null", () => {
    const root = makeRoot();
    expect(probeEngineFamily(root)).toBeNull();
  });

  it("nonexistent path -> null, never throws", () => {
    expect(probeEngineFamily("Z:/does/not/exist/pokemap-nope")).toBeNull();
  });
});
